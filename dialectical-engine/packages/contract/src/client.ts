import { ContractHttpError, type ContractErrorCode, type ContractWaitingRefusal } from "./http-error.js";
import { DigBriefResponseSchema, type DigBriefRequest, type DigBriefResponse } from "./dig-brief.js";
import { AskClarifyResponseSchema, RunContinueRefusedSchema, RunContinueRequestSchema, RunContinuedSchema, type AskClarifyRequest, type AskClarifyResponse, type RunContinued, type RunContinueRefused } from "./web.js";
// V4 start step, Task 57f: Continue on a failed debate: its two refusals, answered as data.
import { RunCancelRequestSchema, RunCancelledSchema, RunNotCancelledSchema, RunNotContinuedSchema, type RunCancelled, type RunNotCancelled, type RunNotContinued } from "./web.js";
import { FinishedMailRequestSchema, FinishedMailResponseSchema, type FinishedMailResponse } from "./failed-tasks.js";
// Upvotes on public debates (spec 2026-11-26): the press's request and answer, and the own-votes read.
import { OwnPublicDebateSchema, OwnPublicVotesSchema, PublicVoteAnswerSchema, PublicVoteRequestSchema, type OwnPublicDebate, type OwnPublicVotes, type PublicVoteAnswer } from "./web.js";
import { OwnerPublicChangesSchema, READS_CARDS_QUERY, type OwnerPublicChanges } from "./web.js";
// A person's private copy of a public debate: the offer, their copy's state and its debate, its one Delete and a dig's Try again.
import { PrivateCopyDeleteAnswerSchema, PrivateCopyDeleteRequestSchema, PrivateCopyOfferSchema, PrivateCopyPageSchema, PrivateCopyRetryAnswerSchema,
  type PrivateCopyDeleteAnswer, type PrivateCopyOffer, type PrivateCopyPage, type PrivateCopyRetryAnswer } from "./web.js";
import { PrivateCopyDebateSchema, type PrivateCopyDebate } from "./index.js";
import { READS_AIS_WAIT_QUERY } from "./index.js";
// Migration 0250: the one check on the person's own dig of a public debate, and their version for a re-check.
import { DigCheckVersionAcceptedSchema, DigCheckVersionRefusedSchema, DigCheckVersionRequestSchema, OwnDigCheckSchema, type DigCheckVersionAccepted,
  type DigCheckVersionRefused, type DigCheckVersionRequest, type OwnDigCheck } from "./web.js";
// The list of the signed-in person's private copies of public debates, for "My questions".
import { PrivateCopyListSchema, type PrivateCopyList } from "./web.js";
// A dig on several linked cards is refused with the card that is not free.
import { PublicCardPlaceSchema } from "./web.js";
import { ModerationStatementsSchema, type ModerationStatements, InvestigationCloseRequestSchema, PublicDebateRefusedSchema, PublicReportAcceptedSchema, PublicFlagAnswerSchema, PublicFlagRequestSchema, type PublicFlagAnswer, type PublicFlagRequest, PublicFlagToTeamSchema, PublicFlagToTeamRequestSchema, PublicFlagToTeamAnswerSchema, type PublicFlagToTeam, type PublicFlagToTeamRequest, type PublicFlagToTeamAnswer, PublicReportRequestSchema, ResearchedAddRequestSchema, ResearchedAddedSchema, ResearchedRefusedSchema, type PublicDebateRefused, type PublicReportAccepted, type ResearchedAddRequest, type ResearchedAdded, type ResearchedRefused } from "./web.js";
import {
  InvestigationReopenRequestSchema, InvestigationReopenedSchema, InvestigationReportAcceptedSchema, InvestigationReportsSchema,
  InvestigationReportWritingSchema, type InvestigationReopened, type InvestigationReportAccepted, type InvestigationReports,
  type InvestigationReportWriting
} from "./investigation-report.js";
import {
  ReadingLevelStateSchema, ReadingLevelSaveRequestSchema, LastVisitSchema, LastVisitRecordRequestSchema, LastVisitRecordedSchema,
  DigLinksSchema, DigLinkRecordRequestSchema, DigLinkRecordedSchema,
  type AccountReadingLevel, type ReadingLevelState, type LastVisit, type LastVisitRecorded, type VisitItems,
  type DigLinks, type DigLinkRecordRequest, type DigLinkRecorded, type DigLinkMode
} from "./account-memory.js";
import { RunCallsSchema, type RunCalls } from "./run-calls.js";
// V4 start step, Task 39e: the questions not started yet (saved questions spec 2026-11-04 §3.14).
import {
  SavedQuestionCreateSchema, SavedQuestionListSchema, SavedQuestionReadSchema, SavedQuestionSaveSchema, SavedQuestionWrittenSchema,
  type SavedQuestionDoc, type SavedQuestionList, type SavedQuestionRead, type SavedQuestionWritten
} from "./saved-questions.js";
import { PublicationReviewAskRequestSchema, PublicationReviewAskResponseSchema, PublicationReviewStateSchema,
  type PublicationReviewState } from "./publication-review.js";
import { SocialStepUpStatusResponseSchema,type SocialStepUpStatusResponse,type CompleteSocialStepUpRequest } from './index.js';
import { SocialLoginStatusResponseSchema, type SocialLoginStatusResponse, AuthProvidersResponseSchema, BeginSocialLoginResponseSchema, SocialSignupStatusResponseSchema, CompleteSocialSignupResponseSchema, SocialLinksResponseSchema, type AuthProvidersResponse, type SocialSignupStatusResponse, type CompleteSocialSignupRequest, type CompleteSocialSignupResponse, type SocialLinksResponse } from './social-auth.js';
import {ConsumerRecoveryProofResponseSchema,RecoveryEnrollmentOptionsResponseSchema,OnboardingRequirementsResponseSchema,
 type ConsumerRecoveryProveRequest,type ConsumerRecoveryProofResponse,type RecoveryEnrollmentBeginRequest,type RecoveryEnrollmentCompleteRequest,type RecoveryEnrollmentOptionsResponse,type PendingOnboardingStatusRequest,type PendingOnboardingCompleteRequest,type RecoveryEvidenceStatusRequest,type RecoveryEvidenceCompleteRequest,type OnboardingRequirementsResponse} from './consumer-auth.js';
import {AuthMethodsResponseSchema,RecoveryCodesResponseSchema,MfaRecoveryPendingResponseSchema,MfaRecoveryPendingCancelledSchema,EmailCodesResponseSchema,ImproveSettingSchema,NewPasskeysResponseSchema,PasskeyNotYetTrustedSchema,EmailConfirmCodeSentResponseSchema,type AuthMethodsResponse,type MfaRecoveryPendingResponse,type EmailCodesResponse,type ImproveSetting,type NewPasskeysResponse,type EmailConfirmAuthorization,type EmailConfirmCodeSentResponse} from "./index.js";
import {EmailSignInCodeSentResponseSchema,type EmailSignInCodeSentResponse} from "./consumer-auth.js";
import {LoginBeginResponseSchema,RememberedDevicesResponseSchema,ForgottenRememberedDevicesResponseSchema,type LoginBeginResponse,type RememberedDevicesResponse,type ForgottenRememberedDevicesResponse} from "./consumer-auth.js";
import type {ConsumerAuthenticationCredential} from "./consumer-auth.js";
import type { StepUpAuthorizationRequest, StepUpResponse } from "./index.js";
import type { AnswerLength, DepthMode, Scrutiny } from "./index.js";
import {PasskeyRegistrationOptionsResponseSchema, PasskeyAuthenticationOptionsResponseSchema, PasskeyEnrollmentResponseSchema,
 type BeginPasskeyEnrollmentRequest,type CompletePasskeyEnrollmentRequest,type BeginPasskeyLoginRequest,type CompletePasskeyLoginRequest,
 type PasskeyRegistrationOptionsResponse,type PasskeyAuthenticationOptionsResponse,type PasskeyEnrollmentResponse} from './consumer-auth.js';
import {
  AuthenticationResponseSchema, BeginTotpEnrollmentRequestSchema, CompleteTotpEnrollmentRequestSchema, TotpEnrollmentOptionsResponseSchema, TotpEnrollmentResponseSchema, LoginContinuationResponseSchema,
  type BeginTotpEnrollmentRequest, type CompleteTotpEnrollmentRequest, type TotpEnrollmentOptionsResponse, type TotpEnrollmentResponse, type LoginContinuationResponse,
  REGISTRATION_PUBLIC_MESSAGE,
  RESEND_VERIFICATION_PUBLIC_MESSAGE,
  RegisterRequestSchema,
  ResendVerificationRequestSchema,
  RegistrationVerificationAckSchema,
  ResendVerificationAckSchema,
  type RegisterRequest,
  type ResendVerificationRequest,
  type VerificationAck,
  type AuthenticationResponse,
  AccountEmailSchema,
  AccountPhoneProfileSchema,PhoneProfileRevealSchema,PhoneProfileRevealRequestSchema,PhoneProfileUpdateRequestSchema,
  RecoveryEmailSettingsSchema,RecoveryEmailRequestSchema,RecoveryEmailRemoveRequestSchema,
  type AccountPhoneProfile,type PhoneProfileReveal,type RecoveryEmailSettings,
  AccountErasureCancelRequestSchema,
  AgeCheckResultSchema,
  AgeConfirmationStatusSchema,
  SENSITIVE_DATA_NOTICE_VERSION,
  SensitiveDataConsentStatusSchema,
  type SensitiveDataConsentStatus,
  type AgeCheckResult,
  type AgeConfirmationStatus,
  LegalStatusResponseSchema,
  type LegalAcceptRequest,
  type LegalStatusResponse,
  GeoAvailabilityResponseSchema,
  type GeoAvailabilityResponse,
  PublicAiProvidersResponseSchema,
  type PublicAiProvidersResponse,
  EmailChangeCancelledSchema,
  EmailChangeConfirmedSchema,
  EmailChangeLinkRequestSchema,
  EmailChangePendingSchema,
  EmailChangeRequestSchema,
  AccountErasureCancelledSchema,
  AccountErasureStatusSchema,
  AnswerSchema,
  AnswerIndexSchema,
  AnswerStorySchema,
  AnswerDisclosureSchema,
  DebateMapViewSchema,
  AskAcceptedSchema,
  AskAlreadyWaitingSchema,
  QuestionNotStartedSchema,
  QuestionLanguageChoiceNeededSchema,
  type AskSubmitOutcome,
  AskRoomResponseSchema,
  BillingCancelLinkAcceptedSchema,
  BillingCardChangeResponseSchema,
  BillingCardChangeRequestSchema,
  BillingCardDetailsResponseSchema,
  BillingPlansResponseSchema,
  BillingQuoteRequestSchema,
  BillingQuoteResponseSchema,
  BillingCheckoutPendingErrorSchema,
  BillingCheckoutRequestSchema,
  BillingCheckoutResponseSchema,
  BillingChargeStatusResponseSchema,
  BillingInvoicesResponseSchema,
  BillingSubscriptionResponseSchema,
  BillingUpgradeQuoteResponseSchema,
  BillingUpgradePendingErrorSchema,
  BillingUpgradeRequestSchema,
  BillingUpgradeResponseSchema,
  BillingUsageResponseSchema,
  BillingWithdrawResponseSchema,
  DeploymentSchema,
  DataExportDownloadRequestSchema,
  DataExportRequestSchema,
  DataExportStatusSchema,
  ExecutionLedgerDigestSchema,
  InspectionSchema,
  InvestigationAcceptedSchema,
  NodeSchema,
  PrivateDebateErasureStatusSchema,
  DebateDeletionSchema,
  type DebateDeletion,
  PublicationTransitionSchema,
  PublishRunResponseSchema,
  PublishWaitCancelledSchema,
  type PublishWaitCancelled,
  PublishRequestStateSchema,
  type PublishRequestState,
  CleanedVersionShownSchema,
  type CleanedVersionShown,
  CleanedVersionAnswerPressSchema,
  type CleanedVersionAnswerPress,
  CleanedVersionAnswerSaidSchema,
  type CleanedVersionAnswerSaid,
  type PublishWaiting,
  PublicationContentRefusalSchema,
  RunVisibilitySchema,
  type RunVisibility,
  type PublicationRefusalStatement,
  PublicDebateListSchema,
  PublicDebateSchema,
  RunEventSchema,
  RunProjectionSchema,
  RemovalNoticeTakeSchema,
  RevokeAllSessionsSchema,
  SessionListSchema,
  SessionSchema,
  StepUpResponseSchema,
  type Answer,
  type AnswerIndex,
  type AnswerStory,
  type AccountEmail,
  type AnswerDisclosure,
  type DebateMapView,
  type AskAccepted,
  type AskRequest,
  type AskRoomResponse,
  type BillingCardChangeResponse,
  type BillingCardChangeRequest,
  type BillingCardDetailsResponse,
  type BillingPlansResponse,
  type BillingQuoteRequest,
  type BillingQuoteResponse,
  type BillingCheckoutPendingResponse,
  type BillingCheckoutRequest,
  type BillingCheckoutResponse,
  type BillingChargeStatusResponse,
  type BillingUpgradePendingResponse,
  type BillingCurrency,
  type BillingInvoicesResponse,
  type BillingSubscriptionResponse,
  type BillingUpgradeQuoteResponse,
  type BillingUpgradeResponse,
  type BillingUsageResponse,
  type BillingWithdrawResponse,
  type Deployment,
  type DataExportStatus,
  type EmailChangePending,
  type ExecutionLedgerDigest,
  type Inspection,
  type InvestigationAccepted,
  type InvestigationRequest,
  type Node,
  type PlanTier,
  type PublicDebate,
  type PublicDebateList,
  type RemovalNoticeTake,
  type RunEvent,
  type RunProjection,
  type Session,
  type SessionList
} from "./index.js";
import type { DeclaredRegion } from "@debateai/kernel";
import {
  StartCheckEventSchema, StartCheckRequestSchema, StartCombineRequestSchema, StartCombineResponseSchema, StartFitRequestSchema,
  StartFitResponseSchema, StartListsEventSchema, StartListsRequestSchema, StartMergeEventSchema, StartMergeRequestSchema, type StartCheckEvent,
  type StartCheckRequest, type StartCombineRequest, type StartCombineResponse, type StartFitRequest, type StartFitResponse, type StartListsEvent,
  type StartListsRequest, type StartMergeRequest, type StartMergeResponse
} from "./start-paths.js";

/**
 * V4 start step, Task 10: the step before Start's live-event frames, read as `streamEvents` reads a run's: frames end at
 * a blank line (LF or CRLF), comment lines (":") are ignored, a frame without data is dropped, and the text after the
 * last blank line is handed back as `rest` (a frame cut across chunks). A frame's name is its `event:` line
 * ("message" without one); its data is the `data:` lines joined, read as JSON (anything else is an invalid response).
 */
export function parseStartStepFrames(text: string): Readonly<{ events: readonly Readonly<{ event: string; data: unknown }>[]; rest: string }> {
  const frames = text.split(/\r?\n\r?\n/u);
  const rest = frames.pop() ?? "";
  const events: Readonly<{ event: string; data: unknown }>[] = [];
  for (const frame of frames) {
    const lines = frame.split(/\r?\n/u).filter((line) => !line.startsWith(":"));
    const data = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
    if (data.length === 0) continue;
    const named = lines.find((line) => line.startsWith("event:"));
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch (error) {
      throw new ContractHttpError("INVALID_RESPONSE", 200, error instanceof Error ? error.message : "Invalid event response");
    }
    events.push(Object.freeze({ event: named === undefined ? "message" : named.slice(6).trim(), data: parsed }));
  }
  return Object.freeze({ events: Object.freeze(events), rest });
}

export { ContractHttpError, type ContractErrorCode, type ContractWaitingRefusal } from "./http-error.js";

function codeForStatus(status: number): ContractErrorCode {
  if (status === 400) return "MALFORMED_REQUEST";
  if (status === 401) return "SESSION_REQUIRED";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 422) return "UNPROCESSABLE";
  if (status === 429) return "RATE_LIMITED";
  return "SERVER_FAILURE";
}

async function contractErrorForResponse(response: Response): Promise<ContractHttpError> {
  let serverCode: string | null = null;
  let serverMessage: string | null = null;
  let statement: PublicationRefusalStatement | null = null;
  let waiting: ContractWaitingRefusal | null = null;
  let questionNotStarted: import("./question-check.js").QuestionNotStarted | null = null;
  let passkeyTrustedFrom: string | null = null;
  let takenCard: string | null = null;
  try {
    const candidate: unknown = await response.json();
    if (response.status === 409) {
      const refusal = PublicationContentRefusalSchema.safeParse(candidate);
      if (refusal.success) statement = refusal.data.statement;
    }
    if (typeof candidate === "object" && candidate !== null) {
      const body = candidate as Record<string, unknown>;
      serverCode = typeof body.error === "string" && body.error.trim().length > 0 ? body.error : null;
      serverMessage = typeof body.message === "string" && body.message.trim().length > 0 ? body.message : null;
      const refusal = response.status === 422 ? AskAlreadyWaitingSchema.safeParse(body) : null;
      if (refusal?.success === true) {
        waiting = Object.freeze({
          runRef: refusal.data.run_ref,
          waitsUntil: refusal.data.waits_until,
          ...(refusal.data.waits_for === undefined ? {} : { waitsFor: refusal.data.waits_for })
        });
      }
      const newPasskey = response.status === 409 ? PasskeyNotYetTrustedSchema.safeParse(body) : null;
      if (newPasskey?.success === true) passkeyTrustedFrom = newPasskey.data.trusted_from;
      const card = response.status === 409 ? PublicCardPlaceSchema.safeParse(body.card) : null;
      if (card?.success === true) takenCard = card.data;
      const questionRefusal = response.status === 422 ? QuestionNotStartedSchema.safeParse(body) : null;
      if (questionRefusal?.success === true) {
        questionNotStarted = Object.freeze({ kind: questionRefusal.data.kind, screen: questionRefusal.data.screen,
          emergencyNumber: questionRefusal.data.emergency_number,
          ...(questionRefusal.data.alternative === undefined ? {} : { alternative: questionRefusal.data.alternative }),
          ...(questionRefusal.data.typed_texts === undefined ? {} : { typedTexts: Object.freeze(questionRefusal.data.typed_texts.map((typed) =>
            Object.freeze({ ref: typed.ref, ...(typed.rewrite === undefined ? {} : { rewrite: typed.rewrite }) }))) }) });
      }
    }
  } catch {
    // A non-JSON failure still retains its transport status below.
  }
  const detail = serverCode !== null && serverMessage !== null
    ? `${serverCode}: ${serverMessage}`
    : serverCode ?? serverMessage ?? `Contract request failed with ${response.status}`;
  return new ContractHttpError(
    codeForStatus(response.status), response.status, detail, serverCode, statement, waiting,
    retryAfterMs(response.headers.get("retry-after")), questionNotStarted, passkeyTrustedFrom, takenCard
  );
}

/**
 * `Retry-After` as milliseconds: delay-seconds or an HTTP date (RFC 9110 §10.2.3). Null when the header
 * is absent or names no usable wait (zero, negative, fractional, a date already past, unreadable), so the
 * caller keeps its own floor rather than reading a zero wait.
 */
function retryAfterMs(header: string | null): number | null {
  if (header === null) return null;
  const value = header.trim();
  if (/^\d{1,9}$/u.test(value)) {
    const seconds = Number(value);
    return seconds > 0 ? seconds * 1_000 : null;
  }
  // An HTTP date opens with a day or month name; a signed or fractional number is not one.
  if (!/^[A-Za-z]/u.test(value)) return null;
  const at = Date.parse(value);
  if (Number.isNaN(at)) return null;
  const wait = at - Date.now();
  return wait > 0 ? wait : null;
}

/** The API's refusal of a request whose security code (the readable session cookie, sent back as a header) is not the session's own. */
const CSRF_REFUSED = "CSRF_VALIDATION_FAILED";

/**
 * The requests that renew a refused security code by themselves. The code can go out of date behind an open page (a
 * confirmation in another tab gives the session a new one), which is nothing the person can act on, so these are sent
 * once more with the browser's current code, never a third time. A repeat cannot do the action twice: the API gives this refusal
 * in the check that runs before the route's own work, so nothing was read, taken or stored by the first send
 * (tests/unit/csrf-renewal.test.ts holds each of these routes to that). No other request is ever repeated.
 */
const RENEWED_REQUESTS: ReadonlyArray<Readonly<{ method: "POST" | "DELETE"; path: RegExp }>> = Object.freeze([
  { method: "POST", path: /^\/v1\/runs\/[^/]+\/publish$/u },
  { method: "DELETE", path: /^\/v1\/debates\/[^/]+$/u },
  { method: "DELETE", path: /^\/v1\/account\/private-copies\/[^/]+$/u },
  { method: "POST", path: /^\/v1\/runs\/[^/]+\/dig-check$/u },
  // The confirmation the first three ask for.
  { method: "POST", path: /^\/v1\/auth\/step-up$/u },
  { method: "POST", path: /^\/v1\/auth\/step-up\/email-code\/(?:send|complete)$/u },
  { method: "POST", path: /^\/v1\/auth\/passkeys\/step-up\/(?:options|complete)$/u }
]);

function renewsItsCode(method: string | undefined, path: string): boolean {
  return RENEWED_REQUESTS.some((request) => request.method === method && request.path.test(path));
}

async function refusedForItsCode(response: Response): Promise<boolean> {
  if (response.status !== 403) return false;
  const body: unknown = await response.clone().json().catch(() => null);
  return typeof body === "object" && body !== null && (body as { error?: unknown }).error === CSRF_REFUSED;
}

async function requestJson<T>(
  baseUrl: string,
  fetchImplementation: typeof fetch,
  path: string,
  schema: { parse(value: unknown): T },
  init: RequestInit = {},
  auth: ContractClientAuth,
  expectedStatus?: number,
  /** A documented refusal the caller reads as data (P8c: 409 CHECKOUT_PENDING); `null` keeps the error. */
  recover?: (status: number, body: unknown) => T | null
): Promise<T> {
  const mutating = init.method !== undefined && !["GET", "HEAD"].includes(init.method.toUpperCase());
  const currentCode = (): string | null => (mutating ? auth.csrfToken?.() ?? browserCsrfToken() : null);
  const send = async (csrf: string | null, to: string = path, request: RequestInit = init): Promise<Response> => {
    try {
      const headers = new Headers(request.headers);
      if (auth.cookieHeader !== undefined) headers.set("cookie", auth.cookieHeader);
      if (auth.userAgent !== undefined) headers.set("user-agent", auth.userAgent);
      if (auth.forwardedFor !== undefined) headers.set("x-forwarded-for", auth.forwardedFor);
      if (csrf !== null) headers.set("x-csrf-token", csrf);
      if (request.body !== undefined) headers.set("content-type", "application/json");
      return await fetchImplementation(new URL(to, baseUrl), {
        ...request,
        headers,
        cache: "no-store",
        credentials: "same-origin" as const
      });
    } catch (error) {
      throw new ContractHttpError("NETWORK_FAILURE", 0, error instanceof Error ? error.message : "Network failure");
    }
  };
  /** Whether the server says this browser's sign-in is over; an answer that could not be had is not that. */
  const sessionHasEnded = async (): Promise<boolean> =>
    send(null, "/v1/session", {}).then((answer) => answer.status === 401, () => false);
  const code = currentCode();
  let response = await send(code);
  if (renewsItsCode(init.method, path) && await refusedForItsCode(response)) {
    const renewed = currentCode();
    if (renewed !== null && renewed !== code) response = await send(renewed);
    // Still refused: an ended sign-in when the browser holds no code any more, or when the server says so. With a session the server still
    // takes, the refusal has another cause (the API gives the same one for a request from an address it does not allow), which signing in
    // cannot cure: it stays the refusal it is.
    if (await refusedForItsCode(response) && (renewed === null || await sessionHasEnded())) {
      throw new ContractHttpError("SESSION_REQUIRED", response.status, CSRF_REFUSED, CSRF_REFUSED);
    }
  }
  if (!response.ok) {
    if (recover !== undefined) {
      // A clone, so the error path below still reads the body when the hook declines.
      const body: unknown = await response.clone().json().catch(() => null);
      const recovered = recover(response.status, body);
      if (recovered !== null) return recovered;
    }
    throw await contractErrorForResponse(response);
  }
  if (expectedStatus !== undefined && response.status !== expectedStatus) {
    throw new ContractHttpError(
      "INVALID_RESPONSE",
      response.status,
      `Expected contract response status ${expectedStatus}, received ${response.status}`
    );
  }
  try {
    return schema.parse(await response.json());
  } catch (error) {
    throw new ContractHttpError("INVALID_RESPONSE", response.status, error instanceof Error ? error.message : "Invalid response");
  }
}

async function requestNoContent(
  baseUrl: string,
  fetchImplementation: typeof fetch,
  path: string,
  init: RequestInit,
  auth: ContractClientAuth
): Promise<void> {
  let response: Response;
  try {
    const headers = new Headers(init.headers);
    if (auth.cookieHeader !== undefined) headers.set("cookie", auth.cookieHeader);
    if (auth.userAgent !== undefined) headers.set("user-agent", auth.userAgent);
    if (auth.forwardedFor !== undefined) headers.set("x-forwarded-for", auth.forwardedFor);
    const csrf = auth.csrfToken?.() ?? browserCsrfToken();
    if (csrf !== null) headers.set("x-csrf-token", csrf);
    if (init.body !== undefined) headers.set("content-type", "application/json");
    response = await fetchImplementation(new URL(path, baseUrl), {
      ...init,
      headers,
      cache: "no-store",
      credentials: "same-origin" as const
    });
  } catch (error) {
    throw new ContractHttpError("NETWORK_FAILURE", 0, error instanceof Error ? error.message : "Network failure");
  }
  if (!response.ok) throw await contractErrorForResponse(response);
  if (response.status !== 204) {
    throw new ContractHttpError("INVALID_RESPONSE", response.status, "Expected an empty session mutation response");
  }
}

export type ContractClientAuth = Readonly<{
    mode: "cookie";
    /** Server-side rendering only; browser code relies on the cookie jar. */
    cookieHeader?: string;
    /** Server-side rendering only; preserves the browser UA used to bind the session. */
    userAgent?: string;
    /** Server-side rendering only; the visitor address the UI edge vouched for, so per-source
     * budgets and the audit source see the visitor rather than the SSR hop (DL3-F1). */
    forwardedFor?: string;
    csrfToken?: () => string | null;
  }>;

function browserCsrfToken(): string | null {
  if (typeof document === "undefined") return null;
  const raw = document.cookie;
  if (/[\r\n\0]/.test(raw)) return null;
  const values = raw.split(";").flatMap((member) => {
    const index = member.indexOf("=");
    if (index < 1 || member.slice(0, index).trim() !== "__Host-debateai-csrf") return [];
    const value = member.slice(index + 1).trim();
    return [value];
  });
  return values.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(values[0]!) ? values[0]! : null;
}

const RECOVERY_START_PUBLIC_MESSAGE =
  "If this account can be recovered, instructions will arrive through an eligible channel." as const;

function exactPublicMessageSchema<const Message extends string>(message: Message): {
  parse(value: unknown): Readonly<{ message: Message }>;
} {
  return Object.freeze({
    parse(value: unknown) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new TypeError("Invalid public auth response");
      }
      const row = value as Record<string, unknown>;
      if (Object.keys(row).length !== 1 || row.message !== message) {
        throw new TypeError("Invalid public auth response");
      }
      return Object.freeze({ message });
    }
  });
}

const RecoveryStartPublicResponseSchema = exactPublicMessageSchema(RECOVERY_START_PUBLIC_MESSAGE);

/** R22 W5-1: "Write my report" refused because a finished report version stands (the page offers "Keep digging"). */
export const INVESTIGATION_CLOSED = "INVESTIGATION_CLOSED" as const;
export type InvestigationClosedRefusal = Readonly<{ error: typeof INVESTIGATION_CLOSED; message: typeof INVESTIGATION_CLOSED }>;

export interface ContractClient {
  register(input: RegisterRequest): Promise<VerificationAck>;
  resendVerification(input: ResendVerificationRequest): Promise<VerificationAck>;
  /** `turnstileToken`: the widget proof, required by the server only under TURNSTILE_RECOVERY_REQUIRED. */
  startRecovery(email: string, turnstileToken?: string): Promise<Readonly<{
    message: typeof RECOVERY_START_PUBLIC_MESSAGE;
  }>>;
  beginSocialStepUp(provider:'google',authorization:StepUpAuthorizationRequest):Promise<{authorization_url:string}>;
  socialStepUpStatus(continuationToken:string):Promise<SocialStepUpStatusResponse>;
  beginSocialStepUpPasskey(continuationToken:string):Promise<PasskeyAuthenticationOptionsResponse>;
  completeSocialStepUp(input:CompleteSocialStepUpRequest):Promise<StepUpResponse>;
  authProviders():Promise<AuthProvidersResponse>;
  beginSocialLogin(provider:'google',input?:{next?:'/'|'/new'|'/settings'|'/settings/security'|'/account'}):Promise<{authorization_url:string}>;
  socialLoginStatus(continuationToken:string):Promise<SocialLoginStatusResponse>;
  socialSignupStatus(input:{continuation_token:string}):Promise<SocialSignupStatusResponse>;
  completeSocialSignup(input:CompleteSocialSignupRequest):Promise<CompleteSocialSignupResponse>;
  linkedSocialProviders():Promise<SocialLinksResponse>;
  beginSocialLink(provider:'google',grant:string):Promise<{authorization_url:string}>;
  unlinkSocialProvider(provider:'google',grant:string):Promise<void>;
  beginPasskeyEnrollment(input:BeginPasskeyEnrollmentRequest):Promise<PasskeyRegistrationOptionsResponse>;
  completePasskeyEnrollment(input:CompletePasskeyEnrollmentRequest):Promise<PasskeyEnrollmentResponse>;
  beginPasskeyLogin(input?:BeginPasskeyLoginRequest):Promise<PasskeyAuthenticationOptionsResponse>;
  completePasskeyLogin(input:CompletePasskeyLoginRequest):Promise<AuthenticationResponse>;
  beginTotpEnrollment(input:BeginTotpEnrollmentRequest):Promise<TotpEnrollmentOptionsResponse>;
  completeTotpEnrollment(input:CompleteTotpEnrollmentRequest):Promise<TotpEnrollmentResponse>;
  /** `turnstileToken`: the sign-in widget proof, required by the server only under TURNSTILE_LOGIN_REQUIRED. */
  /** The second step, or (on a browser remembered for this account, 0208) the session itself. */
  beginLogin(email: string, password: string, turnstileToken?: string): Promise<LoginBeginResponse>;
  /** `rememberDevice`: the person ticked "Remember this device" (honoured for an authenticator code only). */
  completeLogin(challengeToken: string, code: string, rememberDevice?: boolean): Promise<AuthenticationResponse>;
  /**
   * After beginLogin offered `email_code`: emails a 6-digit code to the account's sign-in address and answers when it
   * ends and when another may be asked for. A new code ends the one before.
   */
  sendEmailSignInCode(challengeToken: string): Promise<EmailSignInCodeSentResponse>;
  /** The six digits the person typed (EMAIL_SIGN_IN_CODE_PATTERN); signs in as completeLogin does. */
  completeEmailSignInCode(challengeToken: string, code: string, rememberDevice?: boolean): Promise<AuthenticationResponse>;
  logout(): Promise<void>;
  listSessions(): Promise<SessionList>;
  revokeSession(sessionId: string): Promise<void>;
  revokeAllSessions(): Promise<{ revoked: number }>;
  /** Remember this device (0208): how many browsers the account has remembered, and forget them all. */
  readRememberedDevices(): Promise<RememberedDevicesResponse>;
  forgetRememberedDevices(): Promise<ForgottenRememberedDevicesResponse>;
  /** Existing accounts without an age record answer `required` (the one-time 8k interstitial). */
  readAgeConfirmation(): Promise<AgeConfirmationStatus>;
  /** Sends the ticked "I am 18 or over." box; the account's age check is then recorded as passed. */
  confirmAge(): Promise<AgeCheckResult>;
  /** `required` until the account agrees, once, before its first debate. */
  readSensitiveDataConsent(): Promise<SensitiveDataConsentStatus>;
  /** Agrees to the current sensitive-data notice, shown in `locale`. */
  giveSensitiveDataConsent(locale: string): Promise<SensitiveDataConsentStatus>;
  recoveryProve(input:ConsumerRecoveryProveRequest):Promise<ConsumerRecoveryProofResponse>;
  beginRecoveryEnrollment(input:RecoveryEnrollmentBeginRequest):Promise<RecoveryEnrollmentOptionsResponse>;
  completeRecoveryEnrollment(input:RecoveryEnrollmentCompleteRequest):Promise<AuthenticationResponse>;
  pendingOnboardingStatus(input:PendingOnboardingStatusRequest):Promise<OnboardingRequirementsResponse>;
  completePendingOnboarding(input:PendingOnboardingCompleteRequest):Promise<void>;
  recoveryEnrollmentStatus(input:RecoveryEvidenceStatusRequest):Promise<OnboardingRequirementsResponse>;
  completeRecoveryEvidence(input:RecoveryEvidenceCompleteRequest):Promise<void>;
  authMethods():Promise<AuthMethodsResponse>;
  pendingMfaRecovery():Promise<MfaRecoveryPendingResponse>;
  cancelPendingMfaRecovery():Promise<{status:"cancelled"}>;
  removeAuthMethod(factorId:string,grant:string):Promise<void>;
  regenerateRecoveryCodes(grant:string):Promise<{codes:string[]}>;
  beginPasskeyStepUp(authorization:StepUpAuthorizationRequest):Promise<PasskeyAuthenticationOptionsResponse>;
  completePasskeyStepUp(input:{challenge_handle:string;credential:ConsumerAuthenticationCredential}):Promise<StepUpResponse>;
  /**
   * Within PASSKEY_AFTER_SIGN_IN_WINDOW_SECONDS of the session's last full sign-in, a single-use ADD_PASSKEY grant for
   * beginPasskeyEnrollment({ step_up_grant }) without a second check. Refused (AUTH_CREDENTIALS_INVALID) once the window has passed.
   */
  passkeyGrantAfterSignIn():Promise<StepUpResponse>;
  /** Settings → Security, "Never sign me in with an emailed code": the session alone switches emailed codes off. */
  switchOffEmailCodes():Promise<EmailCodesResponse>;
  /** Switches them back on with the single-use ENABLE_EMAIL_CODES grant of a passkey, or password and authenticator code, confirmation. */
  switchOnEmailCodes(grant:string):Promise<EmailCodesResponse>;
  /**
   * Settings, "Help us improve" (0235): on unless the person turned it off; whether Settings shows it. `{ offered: false }` while the
   * server does not offer the reading. Off always works; on only while it is offered.
   */
  readImproveSetting():Promise<ImproveSetting>;
  turnOffImproveSetting():Promise<ImproveSetting>;
  turnOnImproveSetting():Promise<ImproveSetting>;
  /**
   * The account's new passkeys that this session did not add, and what this session may do about them: light enough for
   * every page, for the "a new passkey was added" notice.
   */
  readNewPasskeys():Promise<NewPasskeysResponse>;
  /** "It was me": the new passkey is trusted from now. `grant`: a TRUST_PASSKEY grant for it when the actions say "after_confirmation". */
  trustNewPasskey(factorId:string,grant?:string):Promise<void>;
  /** "Remove it": the new passkey is removed and the sessions it let in end. `grant`: a REMOVE_AUTH_METHOD grant for it when needed. */
  removeNewPasskey(factorId:string,grant?:string):Promise<void>;
  /** Emails a code to the sign-in address to confirm one everyday action (EVERYDAY_CONFIRMATION_ACTIONS). */
  sendEmailConfirmCode(authorization:EmailConfirmAuthorization):Promise<EmailConfirmCodeSentResponse>;
  /** The six digits: answers a StepUpResponse whose grant is for the action the code was asked for. */
  completeEmailConfirmCode(code:string):Promise<StepUpResponse>;
  stepUp(password:string,code:string,authorization?:StepUpAuthorizationRequest):Promise<StepUpResponse>;
  requestDataExport(stepUpGrant: string, locale: string): Promise<DataExportStatus>;
  readDataExportStatus(): Promise<DataExportStatus>;
  downloadDataExport(token: string): Promise<{ bytes: ArrayBuffer; filename: string }>;
  /** One page of the public list; with `languages` (each a language's first subtag, or `und`), only the debates in them. */
  readPublicDebates(limit: number, offset: number, languages?: readonly string[]): Promise<PublicDebateList>;
  readPublicDebate(publicationRef: string): Promise<PublicDebate>;
  /** Security review F2: `dig` is true for a dig, which is never published (absent from an API before 0171). */
  readRunVisibility(runId: string): Promise<RunVisibility>;
  /** For the owner of a public debate: the paths digs added from its cards and whether its report is older, as the page shows them. */
  readOwnerPublicChanges(runId: string): Promise<OwnerPublicChanges>;
  /** Migration 0250: the check on the person's own dig of a public debate, its rounds and the newest refusal's offer; 404 for any other run. */
  readOwnDigCheck(runId: string): Promise<OwnDigCheck>;
  /**
   * Migration 0250: the person's version for a re-check (202). A text of their own that code refuses (400 DIG_CHECK_VERSION_INVALID) comes back
   * as data, with the text and the reason when the server names them; every other refusal throws, with the server's code.
   */
  sendDigCheckVersion(runId: string, version: DigCheckVersionRequest): Promise<DigCheckVersionAccepted | DigCheckVersionRefused>;
  /**
   * Published (201: the two visibility fields), or kept as a wait because a check could not run (202, migration 0237: it goes public by
   * itself when its checks pass; a second press while it waits answers the same).
   */
  publishRun(runId: string, stepUpGrant: string, cleanedVersion?: string | null): Promise<{ state: "PRIVATE" | "PUBLISHED"; public_ref: string | null } | PublishWaiting>;
  /** Where the owner's latest Make public stands (migration 0296). */
  readPublishRequest(runId: string): Promise<PublishRequestState>;
  /** The version of the owner's debate that can go public (migration 0301), and their answer to it. The answer alone publishes nothing. */
  readCleanedVersion(runId: string): Promise<CleanedVersionShown>;
  answerCleanedVersion(runId: string, press: CleanedVersionAnswerPress): Promise<CleanedVersionAnswerSaid>;
  /** Stops a Make public the site has not finished: CANCELLED, or NOT_WAITING when none was open. */
  cancelPublishWait(runId: string): Promise<PublishWaitCancelled>;
  requestPublicationReview(runId: string, stepUpGrant: string): Promise<{ state: "UNDER_REVIEW" }>;
  readPublicationReview(runId: string): Promise<PublicationReviewState>;
  scheduleAccountErasure(stepUpGrant:string):Promise<{
    status:"SCHEDULED"|"DUE"|"PROCESSING";execute_at:string;cancellation_ref:string;
  }>;
  readAccountErasure():Promise<
    | { status:"NONE" }
    | { status:"SCHEDULED"|"DUE"|"PROCESSING";execute_at:string;cancellation_ref:string }
  >;
  cancelAccountErasure(cancellationRef:string):Promise<{ status:"CANCELLED" }>;
  /** How far the deletion of the person's own debate is; a debate nobody asked to delete answers 404. */
  readDebateDeletion(runId: string): Promise<DebateDeletion>;
  deletePrivateDebate(runId:string,stepUpGrant:string):Promise<{
    status:"CLEANED"|"PENDING";
  }>;
  /** Paid plans L4: the documents this person must accept again before the page shows. */
  getLegalStatus(locale: string): Promise<LegalStatusResponse>;
  acceptLegal(input: LegalAcceptRequest): Promise<void>;
  /** Paid plans G3a: whether this address may sign up, pay, and sign in and use the support assistant — booleans, never the country. */
  getGeoAvailability(): Promise<GeoAvailabilityResponse>;
  /** Addition D24: the companies the API's declared provider targets reach (public, the same for every caller). */
  readPublicAiProviders(): Promise<PublicAiProvidersResponse>;
  readAccountEmail(): Promise<AccountEmail>;
  phoneProfile():Promise<AccountPhoneProfile>;
  revealPhoneProfile(grantToken:string):Promise<PhoneProfileReveal>;
  updatePhoneProfile(input:Readonly<{phone:string;grantToken:string}>):Promise<AccountPhoneProfile>;
  recoveryEmail():Promise<RecoveryEmailSettings>;
  requestRecoveryEmail(input:Readonly<{email:string;grantToken:string}>):Promise<RecoveryEmailSettings>;
  confirmRecoveryEmail(input:Readonly<{token:string}>):Promise<{status:"CONFIRMED"}>;
  removeRecoveryEmail(input:Readonly<{grantToken:string}>):Promise<void>;
  requestEmailChange(newEmail: string, stepUpGrant: string): Promise<EmailChangePending>;
  resendEmailChange(): Promise<EmailChangePending>;
  cancelEmailChange(): Promise<void>;
  confirmEmailChange(token: string): Promise<{ status: "CONFIRMED" }>;
  cancelEmailChangeByLink(token: string): Promise<{ status: "CANCELLED" }>;
  submitAsk(input: AskRequest): Promise<AskAccepted>;
  /** Question language (spec 2026-10-13, D1): the same POST /v1/asks, with a valid real-mix offer (409) read as data. */
  submitAskOrLanguageChoice(input: AskRequest): Promise<AskSubmitOutcome>;
  /** Decision 29: the clarifying questions for step 2. `signal` lets the page stop waiting. */
  clarifyAsk(input: AskClarifyRequest, signal?: AbortSignal): Promise<AskClarifyResponse>;
  /** The dig brief: what a dig of one point will try to settle, written before it starts (./dig-brief.ts). */
  digBrief(input: DigBriefRequest, signal?: AbortSignal): Promise<DigBriefResponse>;
  /**
   * Budget spec §2.7: the room this ask would find — a word, never a figure. Debate shape (M4): the three shape
   * fields go on the query only when given, so today's query is unchanged.
   */
  getAskRoom(input: Readonly<{
    plan_tier: PlanTier;
    composition_budget_tier: "low" | "medium" | "high";
    depth: number;
    depth_mode?: DepthMode;
    scrutiny?: Scrutiny;
    answer_length?: AnswerLength;
    /** Plan 2026-10-30 W1-6 (Q14): a dig's room read, so the answer says the dig's share of today; only when given. */
    dig_parent?: string;
    /** A dig on a public page: the page (and the dig it digs under), in place of `dig_parent`. */
    dig_public_ref?: string;
    dig_public_under?: string;
    dig_mode?: DigLinkMode;
    dig_picks?: number;
    /** The person asked for a thing: the share counts the calls that give it. A new question's read only; only when given. */
    wants_thing?: "1";
  }>): Promise<AskRoomResponse>;
  /** Paid-plans spec §1.2 (U1): the person's windows as whole percentages; 404 when billing is off. */
  getBillingUsage(): Promise<BillingUsageResponse>;
  /** Paid-plans spec §2.5.3: the public plans list; 404 when billing is off. */
  /** With no place, the connection's country. */
  getBillingPlans(place?: Readonly<{ country?: string }>): Promise<BillingPlansResponse>;
  createBillingQuote(input: BillingQuoteRequest): Promise<BillingQuoteResponse>;
  /** A payment already on its way for the open checkout resolves as `{state: "PENDING", charge_ref}` (409 CHECKOUT_PENDING). */
  startBillingCheckout(input: BillingCheckoutRequest): Promise<BillingCheckoutResponse | BillingCheckoutPendingResponse>;
  getBillingCharge(chargeRef: string): Promise<BillingChargeStatusResponse>;
  getBillingSubscription(): Promise<BillingSubscriptionResponse>;
  getBillingInvoices(): Promise<BillingInvoicesResponse>;
  /** `shown`: the lower plan's monthly price before tax, as the confirmation showed it to the person. */
  downgradeSubscription(planId: "PLUS" | "PRO", shown: Readonly<{ netPrice: string; currency: BillingCurrency }>): Promise<void>;
  cancelSubscription(): Promise<void>;
  revokeSubscriptionCancel(): Promise<void>;
  /** P12c: the prorated upgrade price with tax and the new plan's recurring total; spend it with `upgradeSubscription`. */
  quoteSubscriptionUpgrade(planId: "PRO" | "MAX"): Promise<BillingUpgradeQuoteResponse>;
  /** N12: NETOPIA's page for the prorated total; one paid or on its way resolves `{state: "PENDING", charge_ref}` (409). */
  upgradeSubscription(
    planId: "PRO" | "MAX", quoteRef: string,
    agreement: Readonly<{ locale: string; renewal_terms: Readonly<{ version: string; sha256: string }> }>
  ): Promise<BillingUpgradeResponse | BillingUpgradePendingResponse>;
  /** P12d: withdraw within the 14 days, as the signed-in session (no step-up); `refund` null = the owner settles it. */
  withdrawSubscription(): Promise<BillingWithdrawResponse>;
  /** N13 (spec §2.11): the stored billing details the card page pre-fills (country and region read-only). */
  getBillingCardDetails(): Promise<BillingCardDetailsResponse>;
  /** N13: NETOPIA's 0 check for the corrected details and the agreement; the browser goes to `redirect_url`. */
  startCardChange(input: BillingCardChangeRequest): Promise<BillingCardChangeResponse>;
  /** P13 (A25): always `{status: "ACCEPTED"}`; a link reaches the billing address only if there is a plan to cancel. */
  requestCancelLink(email: string): Promise<{ status: "ACCEPTED" }>;
  /**
   * P13: spends the emailed link's token once; 404 CANCEL_LINK_INVALID when it is unknown, spent or expired; 409
   * NOTHING_TO_CANCEL (W10) when the token was good but its plan had nothing left to cancel.
   */
  cancelByToken(token: string): Promise<void>;
  readSession(): Promise<Session>;
  readDeployment(): Promise<Deployment>;
  /**
   * A page of the caller's own debates. `digLinks`: also say for every row whether it is a dig, by the account's dig links
   * (`dug_from` named or null), for a list that places digs under their questions; other lists leave it out and the server
   * does not read those links.
   */
  readAnswerIndex(limit: number, offset: number, options?: Readonly<{ digLinks?: boolean }>): Promise<AnswerIndex>;
  readAnswer(answerId: string, version?: number): Promise<Answer>;
  readRunAnswer(runId: string): Promise<Answer>;
  takeRemovalNotice(): Promise<RemovalNoticeTake>;
  /** V4 account memory (N7): the reading level kept in the account (null until first chosen). */
  readReadingLevel(): Promise<ReadingLevelState>;
  saveReadingLevel(level: AccountReadingLevel): Promise<ReadingLevelState>;
  /**
   * V4 start step, Task 39e: the questions not started yet, the newest first (at most 20), with their titles and the day each was saved.
   * The first and later saves send the document exactly as given (checked with SavedQuestionDocSchema.safeParse, never replaced by the
   * parse, whose words() would trim signed text); Pick up answers the stored document as is. Delete answers nothing (204).
   */
  listSavedQuestions(): Promise<SavedQuestionList>;
  createSavedQuestion(doc: SavedQuestionDoc): Promise<SavedQuestionWritten>;
  saveSavedQuestion(id: string, revision: number, doc: SavedQuestionDoc): Promise<SavedQuestionWritten>;
  readSavedQuestion(id: string): Promise<SavedQuestionRead>;
  deleteSavedQuestion(id: string): Promise<void>;
  /** Undo of that Delete. It answers nothing (204), or 404 when the question is gone. */
  keepSavedQuestion(id: string): Promise<void>;
  /** V4 account memory (N7): what this debate's map showed when the person last looked (both null before a first visit). */
  readLastVisit(runId: string): Promise<LastVisit>;
  recordLastVisit(runId: string, items: VisitItems): Promise<LastVisitRecorded>;
  /** V4 account memory (N11): the dig this debate came from, and the digs made from it. */
  readDigLinks(runId: string): Promise<DigLinks>;
  recordDigLink(parentRunId: string, link: DigLinkRecordRequest): Promise<DigLinkRecorded>;
  /** How many AI calls the debate's paths made, and what for: counts only (./run-calls.ts). */
  readRunCalls(runId: string): Promise<RunCalls>;
  /**
   * R22 W3-8 (the money rule): Continue on a debate paused at the month wall. Pressed while the month has no room it is
   * refused and nothing changes: the 409 RUN_PAUSED_UNTIL_RESET body is answered as data, with its `until`. V4 start step, Task 57f: the
   * same route continues the person's own FAILED debate where it stopped; a failed debate it cannot continue (409 RUN_NOT_CONTINUABLE) and
   * one with no room left for the rest (409 RUN_CONTINUE_NO_ROOM) are answered as data too, nothing changed.
   */
  continueRun(runId: string): Promise<RunContinued | RunContinueRefused | RunNotContinued>;
  /** Migration 0293: takes back a debate or a dig that waits. Already started, or closed before: the 409's own state, as data. */
  cancelRun(runId: string): Promise<RunCancelled | RunNotCancelled>;
  /** Migration 0257: ticks or unticks "Email me when it has finished" on the person's own debate or dig that no longer offers Continue. */
  setFinishedMail(runId: string, on: boolean): Promise<FinishedMailResponse>;
  /** R22 W5-1: the investigation the debate is in and its report versions, oldest first. */
  readInvestigation(runId: string): Promise<InvestigationReports>;
  /**
   * R22 W5-1: "Write my report" (202, the version being written). Once a finished version stands the 409
   * INVESTIGATION_CLOSED is answered as data: the page then offers "Keep digging".
   */
  /** `emailReport`: the person ticked "Email me the report"; absent or false sends the body as before. */
  writeReport(runId: string, options?: Readonly<{ emailReport?: boolean }>): Promise<InvestigationReportAccepted | InvestigationClosedRefusal>;
  /** R22 W5-1: "Keep digging". While a version is being written the 409 INVESTIGATION_REPORT_WRITING is answered as data. */
  reopenInvestigation(runId: string): Promise<InvestigationReopened | InvestigationReportWriting>;
  /** W4-4: "Add to researched" (202, READING; the same page again: the same). Its refusals (409) are answered as data. */
  addToResearched(runId: string, request: ResearchedAddRequest): Promise<ResearchedAdded | ResearchedRefused>;
  /** Decision 13: "Write a report" on a public page. A 409 comes back as data (nothing started); a 404 and the rest throw. */
  writePublicReport(publicationRef: string): Promise<PublicReportAccepted | PublicDebateRefused>;
  flagPublicDebate(publicationRef: string, body: PublicFlagRequest): Promise<PublicFlagAnswer>;
  /** A stopped report: how many the person may still send straight to the team today, and the press that sends one (0304). */
  readFlagToTeam(publicationRef: string): Promise<PublicFlagToTeam>;
  sendFlagToTeam(publicationRef: string, body: PublicFlagToTeamRequest): Promise<PublicFlagToTeamAnswer>;
  /**
   * Upvotes: cast (PUT) and withdraw (DELETE) the signed-in account's vote on a public debate. Each is safe to repeat and answers
   * where the account stands and the count now. A debate that is not public now is a 404; it and every other refusal throw.
   */
  castPublicVote(publicationRef: string): Promise<PublicVoteAnswer>;
  withdrawPublicVote(publicationRef: string): Promise<PublicVoteAnswer>;
  /** Which of these public debates (1 to 100) the signed-in account upvotes now. A GET, so the server-drawn home page can ask it. */
  readOwnPublicVotes(publicationRefs: readonly string[]): Promise<OwnPublicVotes>;
  /** Whether the public debate at this reference is the signed-in person's own, and which of their debates it is (null: not theirs, or no such page). */
  readOwnPublicDebate(publicationRef: string): Promise<OwnPublicDebate>;
  /** Whether the signed-in person may keep a dig on a public debate private (404 while the site does not offer private copies). */
  readPrivateCopyOffer(): Promise<PrivateCopyOffer>;
  /** What the signed-in person keeps private on one public debate: 404 when nothing (or while private copies are not offered). */
  readPrivateCopy(publicationRef: string): Promise<PrivateCopyPage>;
  /** Their private copy read as a debate; 409 PRIVATE_COPY_UNDER_REVIEW while the public debate is under review. */
  readPrivateCopyDebate(publicationRef: string): Promise<PrivateCopyDebate>;
  /** The copy's one Delete under a DELETE_PRIVATE_DEBATE grant: every answer of the route (200, 202, 404, 409) comes back as data. */
  deletePrivateCopy(publicationRef: string, stepUpGrant: string): Promise<PrivateCopyDeleteAnswer>;
  /** A dig of the copy tried again: 202 REOPENED, or why not (409), as data. */
  retryPrivateCopyDig(publicationRef: string, runId: string): Promise<PrivateCopyRetryAnswer>;
  /** 0157 (D1): the signed-in person's own statements of reasons, newest first. */
  readModerationStatements(): Promise<ModerationStatements>;
  /** The signed-in person's private copies of public debates, newest activity first (404 while the site does not offer private copies). */
  readPrivateCopies(): Promise<PrivateCopyList>;
  readRun(runId: string): Promise<RunProjection>;
  readInspection(answerId: string, version?: number): Promise<Inspection>;
  readLedgerDigest(answerId: string): Promise<ExecutionLedgerDigest>;
  readAnswerStory(answerId: string): Promise<AnswerStory>;
  readAnswerDisclosure(answerId: string): Promise<AnswerDisclosure>;
  /** Debate shape P2c: the owner's map view of an answer (404 when the run had no map choice). */
  readAnswerMapView(answerId: string): Promise<DebateMapView>;
  readNode(answerId: string, nodeId: string): Promise<Node>;
  recordInvestigation(answerId: string, gapRef: string, input: InvestigationRequest): Promise<InvestigationAccepted>;
  unlinkMemory(answerId: string): Promise<{ memory_link_id: string; state: "UNLINKED" }>;
  readEvents(runId: string): Promise<readonly RunEvent[]>;
  streamEvents(runId: string, consume: (event: RunEvent) => void, signal?: AbortSignal): Promise<void>;
  /**
   * Intent first (plan 2026-12-21, Task 5): the check at Next, as a stream of events (POST /v1/asks/paths/check): the signed check, the
   * language offer, the refusal or none, then its end. It writes no list.
   */
  startPathCheck(input: StartCheckRequest, onEvent: (event: StartCheckEvent) => void, signal: AbortSignal): Promise<void>;
  /** V4 start step, Task 10: the lists before Start, as a stream of events (POST /v1/asks/paths/lists). */
  startPathLists(input: StartListsRequest, onEvent: (event: StartListsEvent) => void, signal: AbortSignal): Promise<void>;
  /** The merge of the lists into a menu (POST /v1/asks/paths/merge): its menu, or why there is none. */
  startPathMerge(input: StartMergeRequest, signal?: AbortSignal): Promise<StartMergeResponse>;
  /** One question for several points (POST /v1/asks/paths/combine). */
  startPathCombine(input: StartCombineRequest, signal?: AbortSignal): Promise<StartCombineResponse>;
  /** Which chosen path the person's own point of view fits inside (POST /v1/asks/paths/fit). */
  startPathFit(input: StartFitRequest, signal?: AbortSignal): Promise<StartFitResponse>;
}

const UnlinkSchema = { parse(value: unknown) {
  if (typeof value !== "object" || value === null) throw new TypeError("Invalid unlink response");
  const row = value as Record<string, unknown>;
  if (typeof row.memory_link_id !== "string" || row.state !== "UNLINKED") throw new TypeError("Invalid unlink response");
  return { memory_link_id: row.memory_link_id, state: "UNLINKED" as const };
} };

export function createContractClient(
  baseUrl: string,
  fetchImplementation: typeof fetch = fetch,
  auth: ContractClientAuth = { mode: "cookie" }
): ContractClient {
  const root = new URL(baseUrl);
  const versionQuery = (version?: number) => version === undefined ? "" : `?version=${encodeURIComponent(String(version))}`;
  const request = <T>(
    path: string,
    schema: { parse(value: unknown): T },
    init: RequestInit = {},
    expectedStatus?: number
  ) => requestJson(root.href, fetchImplementation, path, schema, init, auth, expectedStatus);
  async function register(input: RegisterRequest): Promise<VerificationAck> {
    return request("/v1/auth/register", RegistrationVerificationAckSchema,
      {method:"POST",body:JSON.stringify(RegisterRequestSchema.parse(input))},202);
  }
  async function resendVerification(input: ResendVerificationRequest): Promise<VerificationAck> {
    return request("/v1/auth/resend-verification", ResendVerificationAckSchema,
      { method: "POST", body: JSON.stringify(ResendVerificationRequestSchema.parse(input)) }, 202);
  }
  const eventResponse = async (runId: string, signal?: AbortSignal): Promise<Response> => {
    let response: Response;
    try {
      const headers = new Headers();
      if (auth.cookieHeader !== undefined) headers.set("cookie", auth.cookieHeader);
      if (auth.userAgent !== undefined) headers.set("user-agent", auth.userAgent);
      if (auth.forwardedFor !== undefined) headers.set("x-forwarded-for", auth.forwardedFor);
      response = await fetchImplementation(new URL(`/v1/runs/${encodeURIComponent(runId)}/events`, root), {
        headers,
        cache: "no-store",
        credentials: "same-origin" as const,
        ...(signal === undefined ? {} : { signal })
      });
    } catch (error) {
      if (signal?.aborted === true) throw error;
      throw new ContractHttpError("NETWORK_FAILURE", 0, error instanceof Error ? error.message : "Network failure");
    }
    if (!response.ok) throw await contractErrorForResponse(response);
    return response;
  };
  /**
   * V4 start step, Task 10: POST `body` to `path` as an event stream (with the CSRF pair, as every POST), reading each
   * frame as it arrives and handing its parsed event to `consume`; a refusal is the contract's error for its status.
   */
  const startStepStream = async <E>(path: string, body: unknown, schema: { parse(value: unknown): E }, consume: (event: E) => void,
    signal?: AbortSignal): Promise<void> => {
    let response: Response;
    try {
      const headers = new Headers({ accept: "text/event-stream", "content-type": "application/json" });
      if (auth.cookieHeader !== undefined) headers.set("cookie", auth.cookieHeader);
      if (auth.userAgent !== undefined) headers.set("user-agent", auth.userAgent);
      if (auth.forwardedFor !== undefined) headers.set("x-forwarded-for", auth.forwardedFor);
      const csrf = auth.csrfToken?.() ?? browserCsrfToken();
      if (csrf !== null) headers.set("x-csrf-token", csrf);
      response = await fetchImplementation(new URL(path, root), { method: "POST", body: JSON.stringify(body), headers,
        cache: "no-store", credentials: "same-origin" as const, ...(signal === undefined ? {} : { signal }) });
    } catch (error) {
      if (signal?.aborted === true) throw error;
      throw new ContractHttpError("NETWORK_FAILURE", 0, error instanceof Error ? error.message : "Network failure");
    }
    if (!response.ok) throw await contractErrorForResponse(response);
    if (response.body === null) throw new ContractHttpError("INVALID_RESPONSE", response.status, "Event stream has no body");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const hand = (events: readonly Readonly<{ event: string; data: unknown }>[]) => {
      for (const one of events) {
        let parsed: E;
        try {
          parsed = schema.parse(one);
        } catch (error) {
          throw new ContractHttpError("INVALID_RESPONSE", 200, error instanceof Error ? error.message : "Invalid event response");
        }
        consume(parsed);
      }
    };
    while (true) {
      const chunk = await reader.read();
      buffer += decoder.decode(chunk.value, { stream: !chunk.done });
      const read = parseStartStepFrames(buffer);
      buffer = read.rest;
      hand(read.events);
      if (chunk.done) break;
    }
    hand(parseStartStepFrames(`${buffer}\n\n`).events);
  };
  const parseFrame = (frame: string): RunEvent | null => {
    const data = frame.split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (data.length === 0) return null;
    try {
      return RunEventSchema.parse(JSON.parse(data));
    } catch (error) {
      throw new ContractHttpError("INVALID_RESPONSE", 200, error instanceof Error ? error.message : "Invalid event response");
    }
  };
  return Object.freeze({
    startPathCheck: (input: StartCheckRequest, onEvent: (event: StartCheckEvent) => void, signal: AbortSignal) =>
      startStepStream("/v1/asks/paths/check", StartCheckRequestSchema.parse(input), StartCheckEventSchema, onEvent, signal),
    startPathLists: (input: StartListsRequest, onEvent: (event: StartListsEvent) => void, signal: AbortSignal) =>
      startStepStream("/v1/asks/paths/lists", StartListsRequestSchema.parse(input), StartListsEventSchema, onEvent, signal),
    async startPathMerge(input: StartMergeRequest, signal?: AbortSignal): Promise<StartMergeResponse> {
      let answer: StartMergeResponse | null = null;
      await startStepStream("/v1/asks/paths/merge", StartMergeRequestSchema.parse(input), StartMergeEventSchema, (event) => {
        if (answer !== null) return;
        if (event.event === "menu") answer = { source: event.data.source, menu: event.data.menu };
        else if (event.event === "none") answer = { source: "NONE", reason: event.data.reason };
      }, signal);
      if (answer === null) throw new ContractHttpError("INVALID_RESPONSE", 200, "The merge stream ended without a menu or a reason");
      return answer;
    },
    startPathCombine: (input: StartCombineRequest, signal?: AbortSignal) => request("/v1/asks/paths/combine", StartCombineResponseSchema,
      { method: "POST", body: JSON.stringify(StartCombineRequestSchema.parse(input)), ...(signal === undefined ? {} : { signal }) }),
    startPathFit: (input: StartFitRequest, signal?: AbortSignal) => request("/v1/asks/paths/fit", StartFitResponseSchema,
      { method: "POST", body: JSON.stringify(StartFitRequestSchema.parse(input)), ...(signal === undefined ? {} : { signal }) }),
    register,
    readAgeConfirmation: () => request("/v1/auth/age-confirmation", AgeConfirmationStatusSchema),
    confirmAge: () => request(
      "/v1/auth/age-confirmation",
      AgeCheckResultSchema,
      { method: "POST", body: JSON.stringify({ age_confirmed: true }) }
    ),
    readSensitiveDataConsent: () => request("/v1/account/sensitive-data-consent", SensitiveDataConsentStatusSchema),
    giveSensitiveDataConsent: (locale: string) => request(
      "/v1/account/sensitive-data-consent",
      SensitiveDataConsentStatusSchema,
      { method: "POST", body: JSON.stringify({ notice_version: SENSITIVE_DATA_NOTICE_VERSION, locale }) }
    ),
    resendVerification,
    startRecovery: (email: string, turnstileToken?: string) => request(
      "/v1/auth/recovery/start",
      RecoveryStartPublicResponseSchema,
      { method: "POST", body: JSON.stringify({ email, ...(turnstileToken === undefined ? {} : { turnstile_token: turnstileToken }) }) },
      202
    ),
    beginTotpEnrollment:(input:BeginTotpEnrollmentRequest)=>request('/v1/auth/mfa/totp/begin',TotpEnrollmentOptionsResponseSchema,{method:'POST',body:JSON.stringify(BeginTotpEnrollmentRequestSchema.parse(input))}),
    completeTotpEnrollment:(input:CompleteTotpEnrollmentRequest)=>request('/v1/auth/mfa/totp/verify',TotpEnrollmentResponseSchema,{method:'POST',body:JSON.stringify(CompleteTotpEnrollmentRequestSchema.parse(input))}),
    // The proof is sent only when the sign-in widget gave one (TURNSTILE_LOGIN_REQUIRED, 2026-10-09).
    beginLogin:(email:string,password:string,turnstileToken?:string)=>request('/v1/auth/login',LoginBeginResponseSchema,{method:'POST',body:JSON.stringify({email,password,...(turnstileToken===undefined?{}:{turnstile_token:turnstileToken})})}),
    completeLogin: (challengeToken: string, code: string, rememberDevice?: boolean) => request(
      "/v1/auth/login", AuthenticationResponseSchema,
      { method: "POST", body: JSON.stringify({ challenge_token: challengeToken, code, ...(rememberDevice === true ? { remember_device: true } : {}) }) }
    ),
    sendEmailSignInCode:(challengeToken:string)=>request('/v1/auth/login/email-code/send',EmailSignInCodeSentResponseSchema,{method:'POST',body:JSON.stringify({challenge_token:challengeToken})}),
    completeEmailSignInCode:(challengeToken:string,code:string,rememberDevice?:boolean)=>request('/v1/auth/login/email-code/complete',AuthenticationResponseSchema,{method:'POST',body:JSON.stringify({challenge_token:challengeToken,code,...(rememberDevice===true?{remember_device:true}:{})})}),
    async logout() {
      let response: Response;
      const headers = new Headers();
      if (auth.cookieHeader !== undefined) headers.set("cookie", auth.cookieHeader);
      if (auth.userAgent !== undefined) headers.set("user-agent", auth.userAgent);
      if (auth.forwardedFor !== undefined) headers.set("x-forwarded-for", auth.forwardedFor);
      const csrf = auth.csrfToken?.() ?? browserCsrfToken();
      if (csrf !== null) headers.set("x-csrf-token", csrf);
      try {
        response = await fetchImplementation(new URL("/v1/auth/logout", root), {
          method: "POST", headers, cache: "no-store",
          credentials: "same-origin" as const
        });
      } catch (error) {
        throw new ContractHttpError("NETWORK_FAILURE", 0, error instanceof Error ? error.message : "Network failure");
      }
      if (!response.ok) throw await contractErrorForResponse(response);
    },
    beginSocialStepUp:(provider:'google',authorization:StepUpAuthorizationRequest)=>request(`/v1/account/social/${provider}/step-up/begin`,BeginSocialLoginResponseSchema,{method:'POST',body:JSON.stringify({authorization,next:'/settings/security'})}),
    socialStepUpStatus:(continuationToken:string)=>request('/v1/account/social/step-up/status',SocialStepUpStatusResponseSchema,{method:'POST',body:JSON.stringify({continuation_token:continuationToken})}),
    beginSocialStepUpPasskey:(continuationToken:string)=>request('/v1/account/social/step-up/passkey-options',PasskeyAuthenticationOptionsResponseSchema,{method:'POST',body:JSON.stringify({continuation_token:continuationToken})}),
    completeSocialStepUp:(input:CompleteSocialStepUpRequest)=>request('/v1/account/social/step-up/complete',StepUpResponseSchema,{method:'POST',body:JSON.stringify(input)}),
    authProviders:()=>request('/v1/auth/providers',AuthProvidersResponseSchema),
    beginSocialLogin:(provider:"google",input:{next?:"/"|"/new"|"/settings"|"/settings/security"|"/account"}={})=>request(`/v1/auth/social/${provider}/begin`,BeginSocialLoginResponseSchema,{method:'POST',body:JSON.stringify(input)}),
    socialLoginStatus:(continuationToken:string)=>request('/v1/auth/social/login/status',SocialLoginStatusResponseSchema,{method:'POST',body:JSON.stringify({continuation_token:continuationToken})}),
    socialSignupStatus:(input:{continuation_token:string})=>request('/v1/auth/social/signup/status',SocialSignupStatusResponseSchema,{method:'POST',body:JSON.stringify(input)}),
    completeSocialSignup:(input:CompleteSocialSignupRequest)=>request('/v1/auth/social/signup/complete',CompleteSocialSignupResponseSchema,{method:'POST',body:JSON.stringify(input)}),
    linkedSocialProviders:()=>request('/v1/account/social-providers',SocialLinksResponseSchema),
    beginSocialLink:(provider:"google",grant:string)=>request(`/v1/account/social/${provider}/link`,BeginSocialLoginResponseSchema,{method:'POST',body:JSON.stringify({step_up_grant:grant,next:'/settings/security'})}),
    unlinkSocialProvider:(provider:"google",grant:string)=>requestNoContent(root.href,fetchImplementation,'/v1/account/social/unlink',{method:'POST',body:JSON.stringify({provider,step_up_grant:grant})},auth),
    beginPasskeyEnrollment:(input:BeginPasskeyEnrollmentRequest)=>request('/v1/auth/passkeys/enrollment/options',PasskeyRegistrationOptionsResponseSchema,{method:'POST',body:JSON.stringify(input)}),
    completePasskeyEnrollment:(input:CompletePasskeyEnrollmentRequest)=>request('/v1/auth/passkeys/enrollment/complete',PasskeyEnrollmentResponseSchema,{method:'POST',body:JSON.stringify(input)}),
    beginPasskeyLogin:(input:BeginPasskeyLoginRequest={})=>request('/v1/auth/passkeys/login/options',PasskeyAuthenticationOptionsResponseSchema,{method:'POST',body:JSON.stringify(input)}),
    completePasskeyLogin:(input:CompletePasskeyLoginRequest)=>request('/v1/auth/passkeys/login/complete',AuthenticationResponseSchema,{method:'POST',body:JSON.stringify(input)}),
    listSessions: () => request("/v1/auth/sessions", SessionListSchema),
    revokeSession: (sessionId: string) => requestNoContent(
      root.href,
      fetchImplementation,
      `/v1/auth/sessions/${encodeURIComponent(sessionId)}`,
      { method: "DELETE" },
      auth
    ),
    revokeAllSessions: () => request(
      "/v1/auth/sessions", RevokeAllSessionsSchema, { method: "DELETE" }
    ),
    readRememberedDevices: () => request("/v1/auth/remembered-devices", RememberedDevicesResponseSchema),
    forgetRememberedDevices: () => request("/v1/auth/remembered-devices", ForgottenRememberedDevicesResponseSchema, { method: "DELETE" }),
    recoveryProve:(input:ConsumerRecoveryProveRequest)=>request('/v1/auth/recovery/prove',ConsumerRecoveryProofResponseSchema,{method:'POST',body:JSON.stringify(input)}),
    beginRecoveryEnrollment:(input:RecoveryEnrollmentBeginRequest)=>request('/v1/auth/recovery/enrollment/options',RecoveryEnrollmentOptionsResponseSchema,{method:'POST',body:JSON.stringify(input)}),
    completeRecoveryEnrollment:(input:RecoveryEnrollmentCompleteRequest)=>request('/v1/auth/recovery/enrollment/complete',AuthenticationResponseSchema,{method:'POST',body:JSON.stringify(input)}),
    pendingOnboardingStatus:(input:PendingOnboardingStatusRequest)=>request('/v1/auth/onboarding/status',OnboardingRequirementsResponseSchema,{method:'POST',body:JSON.stringify(input)}),
    completePendingOnboarding:(input:PendingOnboardingCompleteRequest)=>requestNoContent(root.href,fetchImplementation,'/v1/auth/onboarding/complete',{method:'POST',body:JSON.stringify(input)},auth),
    recoveryEnrollmentStatus:(input:RecoveryEvidenceStatusRequest)=>request('/v1/auth/recovery/enrollment/status',OnboardingRequirementsResponseSchema,{method:'POST',body:JSON.stringify(input)}),
    completeRecoveryEvidence:(input:RecoveryEvidenceCompleteRequest)=>requestNoContent(root.href,fetchImplementation,'/v1/auth/recovery/enrollment/complete-evidence',{method:'POST',body:JSON.stringify(input)},auth),
    authMethods:()=>request('/v1/account/auth-methods',AuthMethodsResponseSchema),
    pendingMfaRecovery:()=>request('/v1/account/mfa-recovery',MfaRecoveryPendingResponseSchema),
    cancelPendingMfaRecovery:()=>request('/v1/account/mfa-recovery/cancel',MfaRecoveryPendingCancelledSchema,{method:'POST',body:'{}'}),
    removeAuthMethod:(factorId:string,grant:string)=>requestNoContent(root.href,fetchImplementation,'/v1/account/auth-methods/remove',{method:'POST',body:JSON.stringify({factor_id:factorId,step_up_grant:grant})},auth),
    regenerateRecoveryCodes:(grant:string)=>request('/v1/account/recovery-codes/regenerate',RecoveryCodesResponseSchema,{method:'POST',body:JSON.stringify({step_up_grant:grant})}),
    beginPasskeyStepUp:(authorization:StepUpAuthorizationRequest)=>request('/v1/auth/passkeys/step-up/options',PasskeyAuthenticationOptionsResponseSchema,{method:'POST',body:JSON.stringify({authorization})}),
    completePasskeyStepUp:(input:{challenge_handle:string;credential:ConsumerAuthenticationCredential})=>request('/v1/auth/passkeys/step-up/complete',StepUpResponseSchema,{method:'POST',body:JSON.stringify(input)}),
    passkeyGrantAfterSignIn:()=>request('/v1/auth/passkeys/after-sign-in',StepUpResponseSchema,{method:'POST',body:'{}'}),
    switchOffEmailCodes:()=>request('/v1/account/email-codes/off',EmailCodesResponseSchema,{method:'POST',body:'{}'}),
    switchOnEmailCodes:(grant:string)=>request('/v1/account/email-codes/on',EmailCodesResponseSchema,{method:'POST',body:JSON.stringify({step_up_grant:grant})}),
    readImproveSetting:()=>request('/v1/account/help-improve',ImproveSettingSchema),
    turnOffImproveSetting:()=>request('/v1/account/help-improve/off',ImproveSettingSchema,{method:'POST',body:'{}'}),
    turnOnImproveSetting:()=>request('/v1/account/help-improve/on',ImproveSettingSchema,{method:'POST',body:'{}'}),
    readNewPasskeys:()=>request('/v1/account/new-passkeys',NewPasskeysResponseSchema),
    trustNewPasskey:(factorId:string,grant?:string)=>requestNoContent(root.href,fetchImplementation,'/v1/account/new-passkeys/trust',{method:'POST',body:JSON.stringify({factor_id:factorId,...(grant===undefined?{}:{step_up_grant:grant})})},auth),
    removeNewPasskey:(factorId:string,grant?:string)=>requestNoContent(root.href,fetchImplementation,'/v1/account/new-passkeys/remove',{method:'POST',body:JSON.stringify({factor_id:factorId,...(grant===undefined?{}:{step_up_grant:grant})})},auth),
    sendEmailConfirmCode:(authorization:EmailConfirmAuthorization)=>request('/v1/auth/step-up/email-code/send',EmailConfirmCodeSentResponseSchema,{method:'POST',body:JSON.stringify({authorization})}),
    completeEmailConfirmCode:(code:string)=>request('/v1/auth/step-up/email-code/complete',StepUpResponseSchema,{method:'POST',body:JSON.stringify({code})}),
    stepUp: (password: string, code: string, authorization?:StepUpAuthorizationRequest) => request(
      "/v1/auth/step-up", StepUpResponseSchema,
      { method: "POST", body: JSON.stringify({
          password,
          code,
          ...(authorization === undefined ? {} : { authorization })
        }) }
    ),
    requestDataExport: (stepUpGrant: string, locale: string) => request(
      "/v1/account/export", DataExportStatusSchema,
      { method: "POST", body: JSON.stringify(DataExportRequestSchema.parse({ step_up_grant: stepUpGrant, locale })) }
    ),
    readDataExportStatus: () => request("/v1/account/export", DataExportStatusSchema),
    async downloadDataExport(token: string) {
      const body = JSON.stringify(DataExportDownloadRequestSchema.parse({ token }));
      const headers = new Headers({ "content-type": "application/json" });
      if (auth.cookieHeader !== undefined) headers.set("cookie", auth.cookieHeader);
      if (auth.userAgent !== undefined) headers.set("user-agent", auth.userAgent);
      if (auth.forwardedFor !== undefined) headers.set("x-forwarded-for", auth.forwardedFor);
      const csrf = auth.csrfToken?.() ?? browserCsrfToken();
      if (csrf !== null) headers.set("x-csrf-token", csrf);
      let response: Response;
      try {
        response = await fetchImplementation(new URL("/v1/account/export/download", root), {
          method: "POST", headers, body, cache: "no-store", credentials: "same-origin"
        });
      } catch (error) {
        throw new ContractHttpError("NETWORK_FAILURE", 0, error instanceof Error ? error.message : "Network failure");
      }
      if (!response.ok) throw await contractErrorForResponse(response);
      const disposition = response.headers.get("content-disposition") ?? "";
      const filename = /^attachment;\s*filename="(dialectical-engine-export-\d{4}-\d{2}-\d{2}\.zip)"$/i.exec(disposition)?.[1];
      if (filename === undefined) throw new ContractHttpError("INVALID_RESPONSE", response.status, "Invalid export filename");
      try {
        return { bytes: await response.arrayBuffer(), filename };
      } catch (error) {
        throw new ContractHttpError("INVALID_RESPONSE", response.status, error instanceof Error ? error.message : "Invalid export body");
      }
    },
    readPublicDebates: (limit: number, offset: number, languages?: readonly string[]) => request(
      `/v1/public/debates?limit=${encodeURIComponent(String(limit))}&offset=${encodeURIComponent(String(offset))}`
        + (languages === undefined ? "" : `&languages=${encodeURIComponent(languages.join(","))}`),
      PublicDebateListSchema
    ),
    readPublicDebate: (publicationRef: string) => request(
      `/v1/public/debates/${encodeURIComponent(publicationRef)}?${READS_CARDS_QUERY}=1`,
      PublicDebateSchema
    ),
    readRunVisibility: (runId: string) => request(
      `/v1/runs/${encodeURIComponent(runId)}/visibility`,
      RunVisibilitySchema
    ),
    readOwnerPublicChanges: (runId: string) => request(`/v1/runs/${encodeURIComponent(runId)}/public-changes?${READS_CARDS_QUERY}=1`, OwnerPublicChangesSchema),
    readOwnDigCheck: (runId: string) => request(`/v1/runs/${encodeURIComponent(runId)}/dig-check`, OwnDigCheckSchema),
    sendDigCheckVersion: (runId: string, version: DigCheckVersionRequest) => requestJson<DigCheckVersionAccepted | DigCheckVersionRefused>(
      root.href, fetchImplementation, `/v1/runs/${encodeURIComponent(runId)}/dig-check`, DigCheckVersionAcceptedSchema,
      { method: "POST", body: JSON.stringify(DigCheckVersionRequestSchema.parse(version)) }, auth, 202,
      (status, body) => {
        if (status !== 400) return null;
        const refused = DigCheckVersionRefusedSchema.safeParse(body);
        return refused.success ? refused.data : null;
      }
    ),
    publishRun: (runId: string, stepUpGrant: string, cleanedVersion?: string | null) => request(
      `/v1/runs/${encodeURIComponent(runId)}/publish`,
      PublishRunResponseSchema,
      { method: "POST", body: JSON.stringify({
          step_up_grant: stepUpGrant,
          warning_acknowledged: true,
          ...(cleanedVersion === undefined ? {} : { cleaned_version: cleanedVersion })
        }) }
    ),
    readPublishRequest: (runId: string) => request(`/v1/runs/${encodeURIComponent(runId)}/publish-request`, PublishRequestStateSchema),
    readCleanedVersion: (runId: string) => request(`/v1/runs/${encodeURIComponent(runId)}/cleaned-version`, CleanedVersionShownSchema),
    answerCleanedVersion: (runId: string, press: CleanedVersionAnswerPress) => request(`/v1/runs/${encodeURIComponent(runId)}/cleaned-version/answer`,
      CleanedVersionAnswerSaidSchema, { method: "POST", body: JSON.stringify(CleanedVersionAnswerPressSchema.parse(press)) }),
    cancelPublishWait: (runId: string) => request(
      `/v1/runs/${encodeURIComponent(runId)}/publish-wait/cancel`,
      PublishWaitCancelledSchema,
      { method: "POST", body: "{}" }
    ),
    requestPublicationReview: (runId: string, stepUpGrant: string) => request(
      `/v1/runs/${encodeURIComponent(runId)}/publication-review`,
      PublicationReviewAskResponseSchema,
      { method: "POST", body: JSON.stringify(PublicationReviewAskRequestSchema.parse({
        step_up_grant: stepUpGrant, team_read_acknowledged: true
      })) }
    ),
    readPublicationReview: (runId: string) => request(
      `/v1/runs/${encodeURIComponent(runId)}/publication-review`,
      PublicationReviewStateSchema
    ),
    scheduleAccountErasure:(stepUpGrant:string)=>request(
      "/v1/account",AccountErasureStatusSchema,
      { method:"DELETE",body:JSON.stringify({
          confirmation:"DELETE MY ACCOUNT",step_up_grant:stepUpGrant
        }) }
    ).then((status)=>{
      if (status.status==="NONE") throw new ContractHttpError(
        "INVALID_RESPONSE",200,"Scheduled deletion returned NONE"
      );
      return status;
    }),
    readAccountErasure:()=>request(
      "/v1/account/erasure",AccountErasureStatusSchema
    ),
    phoneProfile:()=>request("/v1/account/profile",AccountPhoneProfileSchema),
    revealPhoneProfile:(grantToken:string)=>request("/v1/account/profile/reveal",PhoneProfileRevealSchema,{method:"POST",body:JSON.stringify(PhoneProfileRevealRequestSchema.parse({step_up_grant:grantToken}))}),
    updatePhoneProfile:(input:Readonly<{phone:string;grantToken:string}>)=>request("/v1/account/profile",AccountPhoneProfileSchema,{method:"POST",body:JSON.stringify(PhoneProfileUpdateRequestSchema.parse({phone:input.phone,step_up_grant:input.grantToken}))}),
    recoveryEmail:()=>request("/v1/account/recovery-email",RecoveryEmailSettingsSchema),
    requestRecoveryEmail:(input:Readonly<{email:string;grantToken:string}>)=>request("/v1/account/recovery-email",RecoveryEmailSettingsSchema,{method:"POST",body:JSON.stringify(RecoveryEmailRequestSchema.parse({email:input.email,step_up_grant:input.grantToken}))},202),
    confirmRecoveryEmail:(input:Readonly<{token:string}>)=>request("/v1/account/recovery-email/confirm",EmailChangeConfirmedSchema,{method:"POST",body:JSON.stringify(EmailChangeLinkRequestSchema.parse(input))}),
    removeRecoveryEmail:(input:Readonly<{grantToken:string}>)=>requestNoContent(root.href,fetchImplementation,"/v1/account/recovery-email",{method:"DELETE",body:JSON.stringify(RecoveryEmailRemoveRequestSchema.parse({step_up_grant:input.grantToken}))},auth),
    readAccountEmail: () => request("/v1/account/email", AccountEmailSchema),
    requestEmailChange: (newEmail: string, stepUpGrant: string) => request(
      "/v1/account/email/change", EmailChangePendingSchema,
      { method: "POST", body: JSON.stringify(EmailChangeRequestSchema.parse({
          new_email: newEmail, step_up_grant: stepUpGrant
        })) }
    ),
    resendEmailChange: () => request(
      "/v1/account/email/change/resend", EmailChangePendingSchema, { method: "POST", body: "{}" }
    ),
    cancelEmailChange: () => requestNoContent(
      root.href, fetchImplementation, "/v1/account/email/change", { method: "DELETE" }, auth
    ),
    confirmEmailChange: (token: string) => request(
      "/v1/account/email/change/confirm", EmailChangeConfirmedSchema,
      { method: "POST", body: JSON.stringify(EmailChangeLinkRequestSchema.parse({ token })) }
    ),
    cancelEmailChangeByLink: (token: string) => request(
      "/v1/account/email/change/cancel", EmailChangeCancelledSchema,
      { method: "POST", body: JSON.stringify(EmailChangeLinkRequestSchema.parse({ token })) }
    ),
    cancelAccountErasure:(cancellationRef:string)=>request(
      "/v1/account/erasure/cancel",AccountErasureCancelledSchema,
      { method:"POST",body:JSON.stringify(AccountErasureCancelRequestSchema.parse({
          cancellation_ref:cancellationRef
        })) }
    ),
    readDebateDeletion: (runId: string) => request(`/v1/debates/${encodeURIComponent(runId)}/deletion`, DebateDeletionSchema),
    deletePrivateDebate:(runId:string,stepUpGrant:string)=>request(
      `/v1/debates/${encodeURIComponent(runId)}`,PrivateDebateErasureStatusSchema,
      { method:"DELETE",body:JSON.stringify({ step_up_grant:stepUpGrant }) }
    ),
    getLegalStatus: (locale: string) => request(
      `/v1/account/legal-status?locale=${encodeURIComponent(locale)}`,
      LegalStatusResponseSchema
    ),
    acceptLegal: (input: LegalAcceptRequest) => requestNoContent(
      root.href, fetchImplementation, "/v1/account/legal-accept",
      { method: "POST", body: JSON.stringify(input) }, auth
    ),
    getGeoAvailability: () => request("/v1/geo/availability", GeoAvailabilityResponseSchema),
    readPublicAiProviders: () => request("/v1/public/ai-providers", PublicAiProvidersResponseSchema),
    submitAsk: (input: AskRequest) => request("/v1/asks", AskAcceptedSchema, { method: "POST", body: JSON.stringify(input) }),
    clarifyAsk: (input: AskClarifyRequest, signal?: AbortSignal) => request("/v1/asks/clarify", AskClarifyResponseSchema,
      { method: "POST", body: JSON.stringify(input), ...(signal === undefined ? {} : { signal }) }),
    digBrief: (input: DigBriefRequest, signal?: AbortSignal) => request("/v1/asks/dig-brief", DigBriefResponseSchema,
      { method: "POST", body: JSON.stringify(input), ...(signal === undefined ? {} : { signal }) }),
    submitAskOrLanguageChoice: (input: AskRequest) => requestJson<AskSubmitOutcome>(
      root.href, fetchImplementation, "/v1/asks",
      AskAcceptedSchema.transform((accepted): AskSubmitOutcome => Object.freeze({ kind: "ACCEPTED" as const, accepted })),
      { method: "POST", body: JSON.stringify(input) }, auth, undefined,
      (status, body) => {
        if (status !== 409) return null;
        const parsed = QuestionLanguageChoiceNeededSchema.safeParse(body);
        return parsed.success ? Object.freeze({ kind: "LANGUAGE_CHOICE_NEEDED" as const, offer: parsed.data.offer }) : null;
      }
    ),
    getAskRoom: (input: Readonly<{
      plan_tier: PlanTier;
      composition_budget_tier: "low" | "medium" | "high";
      depth: number;
      depth_mode?: DepthMode;
      scrutiny?: Scrutiny;
      answer_length?: AnswerLength;
      dig_parent?: string;
      dig_public_ref?: string;
      dig_public_under?: string;
      dig_mode?: DigLinkMode;
      dig_picks?: number;
      wants_thing?: "1";
    }>) => request(`/v1/asks/room?${new URLSearchParams({
      plan_tier: input.plan_tier,
      composition_budget_tier: input.composition_budget_tier,
      depth: String(input.depth),
      ...(input.depth_mode === undefined ? {} : { depth_mode: input.depth_mode }),
      ...(input.scrutiny === undefined ? {} : { scrutiny: input.scrutiny }),
      ...(input.answer_length === undefined ? {} : { answer_length: input.answer_length }),
      ...(input.dig_parent === undefined ? {} : { dig_parent: input.dig_parent }),
      ...(input.dig_public_ref === undefined ? {} : { dig_public_ref: input.dig_public_ref }),
      ...(input.dig_public_under === undefined ? {} : { dig_public_under: input.dig_public_under }),
      ...(input.dig_mode === undefined ? {} : { dig_mode: input.dig_mode }),
      ...(input.dig_picks === undefined ? {} : { dig_picks: String(input.dig_picks) }),
      ...(input.wants_thing === undefined ? {} : { wants_thing: input.wants_thing })
    }).toString()}`, AskRoomResponseSchema),
    getBillingUsage: () => request("/v1/billing/usage", BillingUsageResponseSchema),
    getBillingPlans: (place?: Readonly<{ country?: string }>) => {
      const query = new URLSearchParams();
      if (place?.country !== undefined) query.set("country", place.country);
      const search = query.toString();
      return request(`/v1/billing/plans${search === "" ? "" : `?${search}`}`, BillingPlansResponseSchema);
    },
    createBillingQuote: (input: BillingQuoteRequest) => request(
      "/v1/billing/quote", BillingQuoteResponseSchema,
      { method: "POST", body: JSON.stringify(BillingQuoteRequestSchema.parse(input)) }
    ),
    startBillingCheckout: (input: BillingCheckoutRequest) => requestJson<BillingCheckoutResponse | BillingCheckoutPendingResponse>(
      root.href, fetchImplementation, "/v1/billing/checkout", BillingCheckoutResponseSchema,
      { method: "POST", body: JSON.stringify(BillingCheckoutRequestSchema.parse(input)) }, auth, undefined,
      (status, body) => {
        if (status !== 409) return null;
        const pending = BillingCheckoutPendingErrorSchema.safeParse(body);
        return pending.success ? Object.freeze({ state: "PENDING" as const, charge_ref: pending.data.charge_ref }) : null;
      }
    ),
    getBillingCharge: (chargeRef: string) => request(
      `/v1/billing/charges/${encodeURIComponent(chargeRef)}`, BillingChargeStatusResponseSchema
    ),
    getBillingSubscription: () => request("/v1/billing/subscription", BillingSubscriptionResponseSchema),
    getBillingInvoices: () => request("/v1/billing/invoices", BillingInvoicesResponseSchema),
    downgradeSubscription: (planId: "PLUS" | "PRO", shown: Readonly<{ netPrice: string; currency: BillingCurrency }>) => requestNoContent(
      root.href, fetchImplementation, "/v1/billing/subscription/downgrade",
      {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ plan_id: planId, net_price: shown.netPrice, currency: shown.currency })
      },
      auth
    ),
    cancelSubscription: () => requestNoContent(
      root.href, fetchImplementation, "/v1/billing/subscription/cancel", { method: "POST" }, auth
    ),
    revokeSubscriptionCancel: () => requestNoContent(
      root.href, fetchImplementation, "/v1/billing/subscription/cancel-revoke", { method: "POST" }, auth
    ),
    quoteSubscriptionUpgrade: (planId: "PRO" | "MAX") => request(
      "/v1/billing/subscription/upgrade-quote", BillingUpgradeQuoteResponseSchema,
      { method: "POST", body: JSON.stringify({ plan_id: planId }) }
    ),
    upgradeSubscription: (
      planId: "PRO" | "MAX", quoteRef: string,
      agreement: Readonly<{ locale: string; renewal_terms: Readonly<{ version: string; sha256: string }> }>
    ) => requestJson<BillingUpgradeResponse | BillingUpgradePendingResponse>(
      root.href, fetchImplementation, "/v1/billing/subscription/upgrade", BillingUpgradeResponseSchema,
      {
        method: "POST",
        body: JSON.stringify(BillingUpgradeRequestSchema.parse({
          plan_id: planId, quote_ref: quoteRef, locale: agreement.locale, renewal_terms: agreement.renewal_terms
        }))
      }, auth, undefined,
      (status, body) => {
        if (status !== 409) return null;
        const pending = BillingUpgradePendingErrorSchema.safeParse(body);
        return pending.success ? Object.freeze({ state: "PENDING" as const, charge_ref: pending.data.charge_ref }) : null;
      }
    ),
    withdrawSubscription: () => request(
      "/v1/billing/subscription/withdraw", BillingWithdrawResponseSchema,
      { method: "POST", body: JSON.stringify({}) }
    ),
    getBillingCardDetails: () => request("/v1/billing/subscription/card", BillingCardDetailsResponseSchema),
    startCardChange: (input: BillingCardChangeRequest) => request(
      "/v1/billing/subscription/card", BillingCardChangeResponseSchema,
      { method: "POST", body: JSON.stringify(BillingCardChangeRequestSchema.parse(input)) }
    ),
    requestCancelLink: (email: string) => request(
      "/v1/billing/cancel-link", BillingCancelLinkAcceptedSchema,
      { method: "POST", body: JSON.stringify({ email }) }, 202
    ),
    cancelByToken: (token: string) => requestNoContent(
      root.href, fetchImplementation, "/v1/billing/cancel-by-token",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) }, auth
    ),
    readSession: () => request("/v1/session", SessionSchema),
    readDeployment: () => request("/v1/deployment", DeploymentSchema),
    readAnswerIndex: (limit: number, offset: number, options?: Readonly<{ digLinks?: boolean }>) => request(
      `/v1/answers?limit=${encodeURIComponent(String(limit))}&offset=${encodeURIComponent(String(offset))}${options?.digLinks === true ? "&dig_links=1" : ""}`,
      AnswerIndexSchema),
    readAnswer: (answerId: string, version?: number) => request(`/v1/answers/${encodeURIComponent(answerId)}${versionQuery(version)}`, AnswerSchema),
    readRunAnswer: (runId: string) => request(`/v1/runs/${encodeURIComponent(runId)}/answer`, AnswerSchema),
    takeRemovalNotice: () => request("/v1/account/removal-notice/take", RemovalNoticeTakeSchema, { method: "POST" }),
    readReadingLevel: () => request("/v1/account/reading-level", ReadingLevelStateSchema),
    saveReadingLevel: (level: AccountReadingLevel) => request("/v1/account/reading-level", ReadingLevelStateSchema,
      { method: "POST", body: JSON.stringify(ReadingLevelSaveRequestSchema.parse({ reading_level: level })) }),
    // V4 start step, Task 39e: the raw document goes out as given; the parse is a check only.
    listSavedQuestions: () => request("/v1/account/saved-questions", SavedQuestionListSchema),
    createSavedQuestion: (doc: SavedQuestionDoc) => {
      const checked = SavedQuestionCreateSchema.safeParse({ doc });
      if (!checked.success) return Promise.reject(checked.error);
      return request("/v1/account/saved-questions", SavedQuestionWrittenSchema, { method: "POST", body: JSON.stringify({ doc }) }, 201);
    },
    saveSavedQuestion: (id: string, revision: number, doc: SavedQuestionDoc) => {
      const checked = SavedQuestionSaveSchema.safeParse({ revision, doc });
      if (!checked.success) return Promise.reject(checked.error);
      return request(`/v1/account/saved-questions/${encodeURIComponent(id)}`, SavedQuestionWrittenSchema,
        { method: "PUT", body: JSON.stringify({ revision, doc }) });
    },
    readSavedQuestion: (id: string) => request(`/v1/account/saved-questions/${encodeURIComponent(id)}`, SavedQuestionReadSchema),
    keepSavedQuestion: (id: string) => requestNoContent(root.href, fetchImplementation, `/v1/account/saved-questions/${encodeURIComponent(id)}/keep`,
      { method: "POST", body: "{}" }, auth),
    deleteSavedQuestion: (id: string) => requestNoContent(root.href, fetchImplementation, `/v1/account/saved-questions/${encodeURIComponent(id)}`,
      { method: "DELETE" }, auth),
    readLastVisit: (runId: string) => request(`/v1/runs/${encodeURIComponent(runId)}/last-visit`, LastVisitSchema),
    recordLastVisit: (runId: string, items: VisitItems) => request(`/v1/runs/${encodeURIComponent(runId)}/last-visit`, LastVisitRecordedSchema,
      { method: "POST", body: JSON.stringify(LastVisitRecordRequestSchema.parse({ items })) }),
    readDigLinks: (runId: string) => request(`/v1/runs/${encodeURIComponent(runId)}/dig-links`, DigLinksSchema),
    readRunCalls: (runId: string) => request(`/v1/runs/${encodeURIComponent(runId)}/calls`, RunCallsSchema),
    recordDigLink: (parentRunId: string, link: DigLinkRecordRequest) => request(`/v1/runs/${encodeURIComponent(parentRunId)}/dig-links`, DigLinkRecordedSchema,
      { method: "POST", body: JSON.stringify(DigLinkRecordRequestSchema.parse(link)) }),
    continueRun: (runId: string) => requestJson<RunContinued | RunContinueRefused | RunNotContinued>(
      root.href, fetchImplementation, `/v1/runs/${encodeURIComponent(runId)}/continue`, RunContinuedSchema,
      { method: "POST", body: JSON.stringify(RunContinueRequestSchema.parse({})) }, auth, undefined,
      (status, body) => {
        if (status !== 409) return null;
        const refused = RunContinueRefusedSchema.safeParse(body);
        if (refused.success) return refused.data;
        const notContinued = RunNotContinuedSchema.safeParse(body);
        return notContinued.success ? notContinued.data : null;
      }
    ),
    cancelRun: (runId: string) => requestJson<RunCancelled | RunNotCancelled>(
      root.href, fetchImplementation, `/v1/runs/${encodeURIComponent(runId)}/cancel`, RunCancelledSchema,
      { method: "POST", body: JSON.stringify(RunCancelRequestSchema.parse({})) }, auth, undefined,
      (status, body) => {
        if (status !== 409) return null;
        const refused = RunNotCancelledSchema.safeParse(body);
        return refused.success ? refused.data : null;
      }
    ),
    setFinishedMail: (runId: string, on: boolean) => request(`/v1/runs/${encodeURIComponent(runId)}/finished-mail`,
      FinishedMailResponseSchema, { method: "POST", body: JSON.stringify(FinishedMailRequestSchema.parse({ on })) }),
    readInvestigation: (runId: string) => request(`/v1/runs/${encodeURIComponent(runId)}/investigation`, InvestigationReportsSchema),
    writeReport: (runId: string, options?: Readonly<{ emailReport?: boolean }>) => requestJson<InvestigationReportAccepted | InvestigationClosedRefusal>(
      root.href, fetchImplementation, `/v1/runs/${encodeURIComponent(runId)}/report`, InvestigationReportAcceptedSchema,
      { method: "POST", body: JSON.stringify(InvestigationCloseRequestSchema.parse(options?.emailReport === true ? { email_report: true } : {})) }, auth, 202,
      (status, body) => status === 409 && typeof body === "object" && body !== null
        && (body as { error?: unknown }).error === INVESTIGATION_CLOSED
        ? Object.freeze({ error: INVESTIGATION_CLOSED, message: INVESTIGATION_CLOSED }) : null
    ),
    addToResearched: (runId: string, request: ResearchedAddRequest) => requestJson<ResearchedAdded | ResearchedRefused>(
      root.href, fetchImplementation, `/v1/runs/${encodeURIComponent(runId)}/researched`, ResearchedAddedSchema,
      { method: "POST", body: JSON.stringify(ResearchedAddRequestSchema.parse(request)) }, auth, 202,
      (status, body) => {
        if (status !== 409) return null;
        const refused = ResearchedRefusedSchema.safeParse(body);
        return refused.success ? refused.data : null;
      }
    ),
    flagPublicDebate: (publicationRef: string, body: PublicFlagRequest) => requestJson<PublicFlagAnswer>(
      root.href, fetchImplementation, `/v1/public/debates/${encodeURIComponent(publicationRef)}/flag`, PublicFlagAnswerSchema,
      { method: "POST", body: JSON.stringify(PublicFlagRequestSchema.parse(body)) }, auth
    ),
    readFlagToTeam: (publicationRef: string) => requestJson<PublicFlagToTeam>(
      root.href, fetchImplementation, `/v1/public/debates/${encodeURIComponent(publicationRef)}/flag/team`, PublicFlagToTeamSchema, {}, auth
    ),
    sendFlagToTeam: (publicationRef: string, body: PublicFlagToTeamRequest) => requestJson<PublicFlagToTeamAnswer>(
      root.href, fetchImplementation, `/v1/public/debates/${encodeURIComponent(publicationRef)}/flag/team`, PublicFlagToTeamAnswerSchema,
      { method: "POST", body: JSON.stringify(PublicFlagToTeamRequestSchema.parse(body)) }, auth
    ),
    castPublicVote: (publicationRef: string) => request(
      `/v1/public/debates/${encodeURIComponent(publicationRef)}/vote`, PublicVoteAnswerSchema,
      { method: "PUT", body: JSON.stringify(PublicVoteRequestSchema.parse({})) }
    ),
    withdrawPublicVote: (publicationRef: string) => request(
      `/v1/public/debates/${encodeURIComponent(publicationRef)}/vote`, PublicVoteAnswerSchema, { method: "DELETE" }
    ),
    readOwnPublicVotes: (publicationRefs: readonly string[]) => request(
      `/v1/account/public-debate-votes?${new URLSearchParams({ refs: publicationRefs.join(",") }).toString()}`, OwnPublicVotesSchema
    ),
    readOwnPublicDebate: (publicationRef: string) => request(`/v1/account/own-public-debates/${encodeURIComponent(publicationRef)}`, OwnPublicDebateSchema),
    readPrivateCopyOffer: () => request("/v1/account/private-copy-offer", PrivateCopyOfferSchema),
    readPrivateCopy: (publicationRef: string) => request(`/v1/account/private-copies/${encodeURIComponent(publicationRef)}`, PrivateCopyPageSchema),
    readPrivateCopyDebate: (publicationRef: string) => request(`/v1/account/private-copies/${encodeURIComponent(publicationRef)}/debate`, PrivateCopyDebateSchema),
    deletePrivateCopy: (publicationRef: string, stepUpGrant: string) => requestJson<PrivateCopyDeleteAnswer>(
      root.href, fetchImplementation, `/v1/account/private-copies/${encodeURIComponent(publicationRef)}`, PrivateCopyDeleteAnswerSchema,
      { method: "DELETE", body: JSON.stringify(PrivateCopyDeleteRequestSchema.parse({ step_up_grant: stepUpGrant })) }, auth, undefined,
      (status, body) => {
        if (status !== 404 && status !== 409) return null;
        const answered = PrivateCopyDeleteAnswerSchema.safeParse(body);
        return answered.success ? answered.data : null;
      }
    ),
    retryPrivateCopyDig: (publicationRef: string, runId: string) => requestJson<PrivateCopyRetryAnswer>(
      root.href, fetchImplementation, `/v1/account/private-copies/${encodeURIComponent(publicationRef)}/digs/${encodeURIComponent(runId)}/retry`,
      PrivateCopyRetryAnswerSchema, { method: "POST" }, auth, undefined,
      (status, body) => {
        if (status !== 409) return null;
        const answered = PrivateCopyRetryAnswerSchema.safeParse(body);
        return answered.success ? answered.data : null;
      }
    ),
    readModerationStatements: () => request("/v1/account/moderation-statements", ModerationStatementsSchema),
    readPrivateCopies: () => request("/v1/account/private-copies", PrivateCopyListSchema),
    writePublicReport: (publicationRef: string) => requestJson<PublicReportAccepted | PublicDebateRefused>(
      root.href, fetchImplementation, `/v1/public/debates/${encodeURIComponent(publicationRef)}/report`, PublicReportAcceptedSchema,
      { method: "POST", body: JSON.stringify(PublicReportRequestSchema.parse({})) }, auth, 202,
      (status, body) => {
        if (status !== 409) return null;
        const refused = PublicDebateRefusedSchema.safeParse(body);
        return refused.success ? refused.data : null;
      }
    ),
    reopenInvestigation: (runId: string) => requestJson<InvestigationReopened | InvestigationReportWriting>(
      root.href, fetchImplementation, `/v1/runs/${encodeURIComponent(runId)}/reopen`, InvestigationReopenedSchema,
      { method: "POST", body: JSON.stringify(InvestigationReopenRequestSchema.parse({})) }, auth, undefined,
      (status, body) => {
        if (status !== 409) return null;
        const writing = InvestigationReportWritingSchema.safeParse(body);
        return writing.success ? writing.data : null;
      }
    ),
    readRun: (runId: string) => request(`/v1/runs/${encodeURIComponent(runId)}?${READS_AIS_WAIT_QUERY}=1`, RunProjectionSchema),
    readInspection: (answerId: string, version?: number) => request(`/v1/answers/${encodeURIComponent(answerId)}/inspection${versionQuery(version)}`, InspectionSchema),
    readLedgerDigest: (answerId: string) => request(`/v1/answers/${encodeURIComponent(answerId)}/ledger-digest`, ExecutionLedgerDigestSchema),
    readAnswerStory: (answerId: string) => request(`/v1/answers/${encodeURIComponent(answerId)}/story`, AnswerStorySchema),
    readAnswerDisclosure: (answerId: string) => request(`/v1/answers/${encodeURIComponent(answerId)}/disclosure`, AnswerDisclosureSchema),
    readAnswerMapView: (answerId: string) => request(`/v1/answers/${encodeURIComponent(answerId)}/map`, DebateMapViewSchema),
    readNode: (answerId: string, nodeId: string) => request(`/v1/answers/${encodeURIComponent(answerId)}/nodes/${encodeURIComponent(nodeId)}`, NodeSchema),
    recordInvestigation: (answerId: string, gapRef: string, input: InvestigationRequest) => request(`/v1/answers/${encodeURIComponent(answerId)}/investigations/${encodeURIComponent(gapRef)}`, InvestigationAcceptedSchema, { method: "POST", body: JSON.stringify(input) }),
    unlinkMemory: (answerId: string) => request(`/v1/answers/${encodeURIComponent(answerId)}/memory-link/unlink`, UnlinkSchema, { method: "POST" }),
    async readEvents(runId: string) {
      const response = await eventResponse(runId);
      const text = await response.text();
      return Object.freeze(text.split(/\r?\n\r?\n+/).flatMap((frame) => {
        const event = parseFrame(frame);
        return event === null ? [] : [event];
      }));
    },
    async streamEvents(runId: string, consume: (event: RunEvent) => void, signal?: AbortSignal) {
      const response = await eventResponse(runId, signal);
      if (response.body === null) throw new ContractHttpError("INVALID_RESPONSE", response.status, "Event stream has no body");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const chunk = await reader.read();
        buffer += decoder.decode(chunk.value, { stream: !chunk.done });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          const event = parseFrame(frame);
          if (event !== null) consume(event);
        }
        if (chunk.done) break;
      }
      const finalEvent = parseFrame(buffer);
      if (finalEvent !== null) consume(finalEvent);
    }
  });
}

export { createPasswordResetClient } from "./password-reset.js";
export { createMfaRecoveryClient, createBackupEmailClient, createRecoveryPermitClient } from "./mfa-recovery.js";
