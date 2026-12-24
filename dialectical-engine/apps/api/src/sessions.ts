import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type {
  AuthSourceContext,
  EmailCodeChallenge,
  EmailCodeLoginResult,
  EmailCodeRequestResult,
  EmailCodeSessionMaterial,
  EmailConfirmAuthorization,
  EmailConfirmRequestResult,
  EmailConfirmResult,
  ForgetRememberedDevicesReason,
  LoginChallengeRecord,
  RememberDeviceResult,
  RememberedDeviceLoginResult,
  ProfileSession,
  LoginIdentityRecord,
  StaffPrerequisiteProducer,
  PostgresAuthenticationRiskSignalRepository,
  PostgresSessionRepository
} from "@debateai/db";
import type { Session } from "@debateai/contract";
import type { AuthPolicy, MfaPolicy, SessionPolicy } from "@debateai/register";
import {
  Argon2InfrastructureError,
  createEmailBlindIndex,
  decrypt,
  encrypt,
  generateVerificationToken,
  hashPassword,
  hashToken,
  matchTotpStep,
  normalizeEmailForBlindIndex,
  normalizeRecoveryCode,
  recoveryCodeSlot,
  verifyPassword,
  verifyRecoveryCode,
  type AeadAad,
  type Argon2Executor,
  type CryptoEnvelope,
  type ReadableUserDekStore,
  type TokenKind
} from "@debateai/crypto";
import { AuthFlowError, consumerPasswordUsable, storedArgon2EnvelopeNotOverPolicy } from "./registration.js";
import { MfaVerificationLimiter, rateLimitSourceScope } from "./mfa.js";

import { staffTokenHash } from "./staff/access.js";

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface AuthenticatedSession {
  readonly session: Session;
  readonly userId: string;
  readonly ownerRef: string;
  readonly tokenHash: string;
  readonly csrfTokenHash: string;
  readonly authKind: "cookie";
}

export interface SessionSummary {
  readonly session_id: string;
  readonly created_at: string;
  readonly last_seen_at: string;
  readonly idle_expires_at: string;
  readonly absolute_expires_at: string;
  readonly last_mfa_at: string;
  readonly current: boolean;
}

export type LoginResult = Readonly<{
  status: "authenticated";
  sessionToken: string;
  csrfToken: string;
  session: Session;
}>;

/** Internal producer for verified consumer methods. Raw bearers never cross the HTTP projection. */
export interface ConsumerSessionMaterial {
  readonly sessionId:string; readonly sessionToken:string; readonly sessionTokenHash:string;
  readonly csrfToken:string; readonly csrfTokenHash:string; readonly bindingHash:string;
  readonly sessionBindingContext:Readonly<{user_agent_hash:string}>; readonly occurredAt:Date;
  readonly idleExpiresAt:Date; readonly absoluteExpiresAt:Date;
}
export type ConsumerCeremonyOperation = 'ENROLLMENT_BEGIN' | 'ENROLLMENT_COMPLETE' | 'LOGIN_BEGIN' | 'LOGIN_COMPLETE' | 'STEP_UP_BEGIN' | 'STEP_UP_COMPLETE' | 'SECURITY_CODES' | 'AUTH_METHOD_REMOVE' | 'PASSKEY_AFTER_SIGN_IN' | 'EMAIL_CODES_SWITCH' | 'IMPROVE_SETTING_ON' | 'NEW_PASSKEY_DECISION' | 'EMAIL_CONFIRM_SEND' | 'EMAIL_CONFIRM_COMPLETE' | 'RECOVERY_PROVE' | 'RECOVERY_BEGIN' | 'RECOVERY_COMPLETE' | 'ONBOARDING_STATUS' | 'ONBOARDING_COMPLETE' | 'SOCIAL_BEGIN' | 'SOCIAL_CALLBACK' | 'SOCIAL_SIGNUP';
export interface ConsumerCeremonyAdmission {
  readonly retentionKey:string;
  readonly challengeCapacity:number;
  readonly challengesPerScope:number;
}
export interface ConsumerSessionProducer {
  admit(operation:ConsumerCeremonyOperation,scope:string,source:AuthSourceContext):Promise<ConsumerCeremonyAdmission>;
  bindingHash(source:AuthSourceContext):string;
  socialBindings?():Promise<readonly string[]>;
  passwordUsable?(hash:string|null):boolean;
  prepare(source:AuthSourceContext):ConsumerSessionMaterial;
  committed(material:ConsumerSessionMaterial, identity:Readonly<{userId:string;ownerRef:string}>, source:AuthSourceContext):Promise<LoginResult>;
}

export type StaffPrerequisiteRequest = Readonly<{session: AuthenticatedSession; password: string; code: string}> & (
  Readonly<{purpose: "KEY_PREREGISTRATION"}> | Readonly<{purpose: "OWNER_POSSESSION"; commandId: string; commandNonce: string}>
);
export type StaffPrerequisiteResult = Readonly<{sessionToken: string; csrfToken: string; prerequisiteHandle: string; expiresAt: Date}>;

export interface SessionApplication {
  stepUpStaffPrerequisite?(input: StaffPrerequisiteRequest, source: AuthSourceContext, signal?: AbortSignal): Promise<StaffPrerequisiteResult>;
  /** Non-refreshing current generation/expiry/hold check. Missing implementations deny streaming. */
  assertCurrent?(session:AuthenticatedSession,signal?:AbortSignal):Promise<void>;
  authenticate(sessionToken: string, source: AuthSourceContext): Promise<AuthenticatedSession | null>;
  authenticateErasureStatus?(sessionToken:string,source:AuthSourceContext):
    Promise<AuthenticatedSession|null>;
  verifyCsrf(session: AuthenticatedSession, suppliedToken: string): boolean;
  /**
   * `proof` (TURNSTILE_LOGIN_REQUIRED) runs after the per-source budget and before the
   * per-account budget and the password check; whatever it throws is the answer.
   */
  beginLogin(input: Readonly<{ email: string; password: string }>, source: AuthSourceContext, proof?: () => Promise<void>): Promise<Readonly<{
    status: "mfa_required";
    challengeToken: string;
    availableMethods?: readonly ("passkey"|"totp"|"recovery_code"|"email_code")[];
  }>>;
  completeLogin(input: Readonly<{ challengeToken: string; code: string }>, source: AuthSourceContext): Promise<LoginResult>;
  /**
   * After the password: a 6-digit code to the account's sign-in address (database step 0200). When it ends and when another
   * may be asked for; AUTH_CREDENTIALS_INVALID for a sign-in that may not have one, MFA_RATE_LIMITED for a limit.
   */
  sendEmailCode?(input: Readonly<{ challengeToken: string }>, source: AuthSourceContext): Promise<Readonly<{ expiresAt: Date; resendAfter: Date | null }>>;
  /** Finishes that sign-in with the typed code; a wrong code is AUTH_CREDENTIALS_INVALID, a code out of tries MFA_RATE_LIMITED. */
  completeEmailCodeLogin?(input: Readonly<{ challengeToken: string; code: string }>, source: AuthSourceContext): Promise<LoginResult>;
  /**
   * A signed-in session asks for a code to the sign-in address to confirm one everyday action (database step 0201). When it
   * ends and when another may be asked for; AUTH_CREDENTIALS_INVALID when codes are off or not offered, MFA_RATE_LIMITED for
   * a limit. The session is not rotated.
   */
  sendEmailConfirmCode?(input: Readonly<{ session: AuthenticatedSession; authorization: EmailConfirmAuthorization }>, source: AuthSourceContext): Promise<Readonly<{ expiresAt: Date; resendAfter: Date | null }>>;
  /**
   * The typed code: the single-use grant for the action it was asked for, bound to the session and its current token. A wrong
   * code is AUTH_CREDENTIALS_INVALID, a code out of tries MFA_RATE_LIMITED. The session's last full sign-in proof stays.
   */
  completeEmailConfirmCode?(input: Readonly<{ session: AuthenticatedSession; code: string }>, source: AuthSourceContext): Promise<Readonly<{ authorization: EmailConfirmAuthorization; grantToken: string; grantExpiresAt: Date }>>;
  logout(session: AuthenticatedSession, source: AuthSourceContext): Promise<boolean>;
  listSessions(session: AuthenticatedSession): Promise<readonly SessionSummary[]>;
  revokeSession(session: AuthenticatedSession, sessionId: string, source: AuthSourceContext): Promise<boolean>;
  revokeAllSessions(session: AuthenticatedSession, source: AuthSourceContext): Promise<number>;
  /**
   * Remember this device (database step 0208). After beginLogin, on a browser that sent a device token: the sign-in finished
   * without its second step, or null when the token does not stand for this account (any reason), and the sign-in goes on.
   */
  finishOnRememberedDevice?(input: Readonly<{ challengeToken: string; deviceToken: string }>, source: AuthSourceContext): Promise<LoginResult | null>;
  /**
   * Right after a sign-in by a password and an authenticator or emailed code: a new device token for this browser and when it
   * ends, or null when the session may not remember one. `replacesDeviceToken`: the browser's earlier token, if any.
   */
  rememberDevice?(input: Readonly<{ result: LoginResult; replacesDeviceToken: string | null }>, source: AuthSourceContext): Promise<Readonly<{ deviceToken: string; expiresAt: Date }> | null>;
  /** Forgets every remembered device of the signed-in account; how many there were. */
  forgetRememberedDevices?(session: AuthenticatedSession, reason: ForgetRememberedDevicesReason, source: AuthSourceContext): Promise<number>;
  /** How many devices the signed-in account has remembered and not yet ended. */
  countRememberedDevices?(session: AuthenticatedSession): Promise<number>;
  /** Age gate (8k): "required" until an existing account answers its one-time check. */
  readAgeConfirmation?(session: AuthenticatedSession): Promise<"required" | "confirmed">;
  /**
   * Age gate (8k): records the one-time check. `refused` has already revoked every session
   * of the account and frozen it; `SESSION_NOT_FOUND` means this session was not live.
   */
  confirmAccountAge?(
    session: AuthenticatedSession,
    input: Readonly<{ passed: boolean; minAgeApplied: number; countryCode: string | null; ruleVersion: string }>,
    source: AuthSourceContext
  ): Promise<"passed" | "refused" | "SESSION_NOT_FOUND">;
  /**
   * Sensitive-data consent (V, 2026-09-29): "required" until the account agrees, once, to
   * the processing of sensitive information in its own questions. No debate starts before. V4 start step, Task 56: only the
   * account is read, so the carry-on asks it for a person with no live sign-in, as POST /v1/asks asks it.
   */
  readSensitiveDataConsent?(session: Pick<AuthenticatedSession, "userId">): Promise<"required" | "given">;
  /** Records that agreement; `SESSION_NOT_FOUND` means this session was not live. */
  recordSensitiveDataConsent?(
    session: AuthenticatedSession,
    input: Readonly<{ noticeVersion: string; locale: string }>
  ): Promise<"given" | "SESSION_NOT_FOUND">;
  stepUp(input: Readonly<{
    session: AuthenticatedSession;
    password: string;
    code: string;
    authorization?:
      | Readonly<{
        action: "PUBLISH" | "DELETE_PRIVATE_DEBATE";
        targetRunId: string;
      }>
      | Readonly<{ action: "DELETE_ACCOUNT" | "CHANGE_EMAIL" | "WITHDRAW_SUBSCRIPTION" | "READ_PHONE_PROFILE" | "CHANGE_PHONE_PROFILE" | "CHANGE_RECOVERY_EMAIL" | "ADD_PASSKEY" | "ADD_TOTP" | "REGENERATE_RECOVERY_CODES" | "EXPORT_DATA" | "ENABLE_EMAIL_CODES" }>
      | Readonly<{action:"REMOVE_AUTH_METHOD"|"TRUST_PASSKEY";targetFactorId:string}>
      | Readonly<{action:"LINK_PROVIDER"|"UNLINK_PROVIDER";targetProvider:"google"}>;
  }>, source: AuthSourceContext): Promise<Readonly<{
    sessionToken: string;
    csrfToken: string;
    grantToken?: string;
    grantExpiresAt?: Date;
  }>>;
}

type SessionRepository = Partial<Pick<PostgresSessionRepository,"assertSessionCurrent">> & Pick<PostgresSessionRepository,
  | "authenticateSession"
  | "authenticateAccountErasureStatusSession"
  | "confirmAccountAge"
  | "readAgeCheckOutcome"
  | "readSensitiveDataConsent"
  | "recordSensitiveDataConsent"
  | "completeRecoveryLogin"
  | "completeTotpLogin"
  // NV-04: required, not optional — a repository without them must not skip the durable TOTP budget.
  | "admitTotpLoginAttempt"
  | "clearTotpLoginLockout"
  | "createLoginChallenge"
  | "findLoginIdentity"
  | "listActiveSessions"
  | "readLoginChallenge"
  | "readRecoveryCodeForLogin"
  | "readStepUpIdentity"
  | "recordLoginFailure"
  | "recordStepUpFailure"
  | "revokeAllSessions"
  | "revokeSession"
  | "rotateAfterStepUp"
>;
type SessionRiskSignals=Pick<PostgresAuthenticationRiskSignalRepository,"recordForSession">;
/** Remember this device's steps in the database (PostgresRememberedDeviceRepository, step 0208). */
export interface RememberedDeviceRepository {
  remember(input: Readonly<{ sessionId: string; tokenHash: string; deviceId: string; deviceTokenHash: string; replacesTokenHash: string | null }>, source: AuthSourceContext): Promise<RememberDeviceResult>;
  completeLogin(input: Readonly<{ challengeHash: string; bindingHash: string; deviceTokenHash: string; material: EmailCodeSessionMaterial }>, source: AuthSourceContext): Promise<RememberedDeviceLoginResult>;
  forget(session: ProfileSession, reason: ForgetRememberedDevicesReason, source: AuthSourceContext): Promise<number>;
  count(session: ProfileSession): Promise<number | null>;
}
/** The emailed code's steps in the database (PostgresEmailSignInRepository, step 0200). */
export interface EmailCodeRepository {
  readChallenge(challengeHash: string, bindingHash: string): Promise<EmailCodeChallenge | null>;
  requestCode(input: Readonly<{ challengeHash: string; bindingHash: string; codeId: string; mailId: string; codeHash: string; envelope: CryptoEnvelope }>, source: AuthSourceContext): Promise<EmailCodeRequestResult>;
  completeLogin(input: Readonly<{ challengeHash: string; bindingHash: string; codeHash: string; material: EmailCodeSessionMaterial }>, source: AuthSourceContext): Promise<EmailCodeLoginResult>;
}
/** Where an emailed code is sealed: the code's mail row, under the account's own key. */
export function emailSignInCodeAad(userId: string, codeId: string): AeadAad {
  return ["identity", "email_sign_in_mail.payload_ciphertext", codeId, "run:none", userId, `user-dek:${userId}`, "1"];
}
/** The emailed confirmation code's steps in the database (PostgresEmailSignInRepository, step 0201). */
export interface EmailConfirmCodeRepository {
  readConfirmCode(session: ProfileSession): Promise<Readonly<{ codeId: string }> | null>;
  requestConfirmCode(input: ProfileSession & Readonly<{ authorization: EmailConfirmAuthorization; codeId: string; codeHash: string; envelope: CryptoEnvelope }>, source: AuthSourceContext): Promise<EmailConfirmRequestResult>;
  completeConfirmCode(input: ProfileSession & Readonly<{ codeId: string; codeHash: string; grantHash: string }>, source: AuthSourceContext): Promise<EmailConfirmResult>;
}
/** Where a confirmation code is sealed: its own row, under the account's own key. */
export function emailConfirmCodeAad(userId: string, codeId: string): AeadAad {
  return ["identity", "email_confirm_code.payload_ciphertext", codeId, "run:none", userId, `user-dek:${userId}`, "1"];
}

function asAuthFailure(error: unknown): unknown {
  return error instanceof Argon2InfrastructureError
    ? new AuthFlowError("AUTH_TEMPORARILY_UNAVAILABLE", { cause: error })
    : error;
}

function sessionFor(ownerRef: string, sessionId: string): Session {
  return Object.freeze({
    asker_id: `owner:${ownerRef}`,
    session_id: sessionId,
    caller_scope: "ASKER" as const,
    ownership_provenance: "server_session" as const,
    provisional_identity_model: false as const
  });
}

function safeTokenHash(kind: TokenKind, token: string): string | null {
  if (!TOKEN_PATTERN.test(token)) return null;
  try {
    return hashToken(kind, token);
  } catch {
    return null;
  }
}

/** The hash a sign-in's token is looked up by; null for what cannot be a token. */
export const sessionTokenHash = (sessionToken: string): string | null => safeTokenHash("session", sessionToken);

/** The signed-in person of a session row. */
export function authenticatedSessionOf(
  record: Readonly<{ sessionId: string; userId: string; ownerRef: string; csrfTokenHash: string }>, tokenHash: string
): AuthenticatedSession {
  return Object.freeze({ session: sessionFor(record.ownerRef, record.sessionId), userId: record.userId, ownerRef: record.ownerRef,
    tokenHash, csrfTokenHash: record.csrfTokenHash, authKind: "cookie" as const });
}

/**
 * The two purpose labels. Written out in full so a reader — and the source
 * invariant in tests/unit/session-key-derivation.test.ts — can see exactly
 * which key each HMAC below is under.
 */
const SESSION_BINDING_KDF_LABEL = "debateai:kdf:session-binding:v1" as const;
const LOGIN_RATE_KDF_LABEL = "debateai:kdf:login-rate:v1" as const;
/** The key of an emailed sign-in code's hash: a code has a million values, so its hash is keyed and never leaves the API's key. */
const EMAIL_SIGN_IN_CODE_KDF_LABEL = "debateai:kdf:email-sign-in-code:v1" as const;
type SessionKdfLabel = typeof SESSION_BINDING_KDF_LABEL | typeof LOGIN_RATE_KDF_LABEL | typeof EMAIL_SIGN_IN_CODE_KDF_LABEL;

/**
 * HMAC-SHA-256(root, label) — one independent 32-byte key
 * per purpose, so the root secret is never itself an HMAC key and a purpose key
 * cannot be run backwards to the root. The label is the whole message: it is
 * fixed-length and unambiguous, so no length prefix is needed.
 */
function deriveSessionPurposeKey(root: Uint8Array, label: SessionKdfLabel): Buffer {
  return createHmac("sha256", root).update(label, "utf8").digest();
}

/**
 * Auth API hardening 2026-10-09: every route family keeps its account counters
 * in its own table, so a flood on one family (say, enrollment ceremonies)
 * cannot evict the counters of another (password sign-in). The per-source
 * budget stays one table shared by every family.
 */
type SessionRateFamily = "password-login" | "passkey-login" | "social" | "recovery" | "enrollment" | "account-security";
const CEREMONY_RATE_FAMILY: Readonly<Record<ConsumerCeremonyOperation, SessionRateFamily>> = Object.freeze({
  LOGIN_BEGIN: "passkey-login", LOGIN_COMPLETE: "passkey-login",
  SOCIAL_BEGIN: "social", SOCIAL_CALLBACK: "social", SOCIAL_SIGNUP: "social",
  RECOVERY_PROVE: "recovery", RECOVERY_BEGIN: "recovery", RECOVERY_COMPLETE: "recovery",
  ENROLLMENT_BEGIN: "enrollment", ENROLLMENT_COMPLETE: "enrollment",
  ONBOARDING_STATUS: "enrollment", ONBOARDING_COMPLETE: "enrollment",
  STEP_UP_BEGIN: "account-security", STEP_UP_COMPLETE: "account-security",
  SECURITY_CODES: "account-security", AUTH_METHOD_REMOVE: "account-security",
  // The ADD_PASSKEY grant right after a sign-in (0199): counted with the confirmations it stands in for.
  PASSKEY_AFTER_SIGN_IN: "account-security",
  // Switching emailed sign-in codes off or on in Settings (0200).
  EMAIL_CODES_SWITCH: "account-security",
  // Turning "Help us improve" back on in Settings (0235); turning it off asks no budget.
  IMPROVE_SETTING_ON: "account-security",
  // "It was me" and "Remove it" for a new passkey, and the emailed code that confirms an everyday action (0201).
  NEW_PASSKEY_DECISION: "account-security",
  EMAIL_CONFIRM_SEND: "account-security", EMAIL_CONFIRM_COMPLETE: "account-security"
});

/**
 * NV-04: the longest single cooldown of the durable login TOTP budget (identity.totp_login_admit, 0178 [NV-04]).
 * Rounds of `verificationLimits.perEnrollment` attempts; each completed round raises the factor's level, and its
 * cooldown is `temporaryLockMs` doubled per level up to this cap, so no lock is permanent.
 */
const TOTP_LOGIN_MAX_LOCK_MS = 86_400_000;

function sameHash(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, "utf8");
  const rightBytes = Buffer.from(right, "utf8");
  return leftBytes.byteLength === rightBytes.byteLength && timingSafeEqual(leftBytes, rightBytes);
}

export class SessionService implements SessionApplication {
  private readonly limiter: MfaVerificationLimiter;

  private constructor(private readonly dependencies: Readonly<{
    repository: SessionRepository;
    staffPrerequisites?: StaffPrerequisiteProducer;
    riskSignals:SessionRiskSignals;
    onRiskSignalFailure:(error:unknown)=>void;
    onTotpLockoutClearFailure?:(error:unknown)=>void;
    dekStore: ReadableUserDekStore;
    argon2: Argon2Executor;
    authPolicy: AuthPolicy;
    mfaPolicy: MfaPolicy;
    sessionPolicy: SessionPolicy;
    blindIndexKey: Uint8Array;
    socialProviderBindings?: () => Promise<readonly string[]>;
    emailCodes?: Readonly<{ repository: EmailCodeRepository; onQueued?: () => void }>;
    emailConfirmCodes?: Readonly<{ repository: EmailConfirmCodeRepository; onQueued?: () => void }>;
    rememberedDevices?: RememberedDeviceRepository;
    sessionBindingKey: Buffer;
    loginRateKey: Buffer;
    emailCodeKey: Buffer;
    dummyPasswordHash: string;
    clock?: () => Date;
  }>) {
    this.limiter = new MfaVerificationLimiter(dependencies.mfaPolicy.verificationLimits);
  }

  static async create(dependencies: Readonly<{
    repository: SessionRepository;
    staffPrerequisites?: StaffPrerequisiteProducer;
    riskSignals:SessionRiskSignals;
    onRiskSignalFailure:(error:unknown)=>void;
    onTotpLockoutClearFailure?:(error:unknown)=>void;
    dekStore: ReadableUserDekStore;
    argon2: Argon2Executor;
    authPolicy: AuthPolicy;
    mfaPolicy: MfaPolicy;
    sessionPolicy: SessionPolicy;
    blindIndexKey: Uint8Array;
    socialProviderBindings?: () => Promise<readonly string[]>;
    /** Sign in with an emailed code (0200): its database steps, and what to wake so its mail goes out at once. */
    emailCodes?: Readonly<{ repository: EmailCodeRepository; onQueued?: () => void }>;
    /** Confirm an everyday action with an emailed code (0201): its database steps, and what to wake for its mail. */
    emailConfirmCodes?: Readonly<{ repository: EmailConfirmCodeRepository; onQueued?: () => void }>;
    /** Remember this device (0208): its database steps. Without it no browser is remembered and none is recognised. */
    rememberedDevices?: RememberedDeviceRepository;
    bindingKey?: Uint8Array;
    dummyPasswordHash?: string;
    clock?: () => Date;
  }>): Promise<SessionService> {
    let generated: string | undefined;
    if (dependencies.dummyPasswordHash === undefined) {
      const dummy = randomBytes(32).toString("base64url");
      generated = await hashPassword(dependencies.argon2, dummy, dependencies.authPolicy.password.argon2id);
    }
    const rootKey = dependencies.bindingKey === undefined
      ? Buffer.from(dependencies.blindIndexKey)
      : Buffer.from(dependencies.bindingKey);
    if (rootKey.byteLength < 32) {
      rootKey.fill(0);
      throw new TypeError("SESSION_BINDING_KEY_INVALID");
    }
    // L2-F5: the raw root secret is the email blind-index key by default, so
    // keying the session HMACs with it directly made one 32-byte secret serve
    // three purposes: rotating the blind index silently invalidated every
    // session binding and login challenge, and vice versa. Each purpose now
    // gets its own key, derived so the root never appears as an HMAC key.
    const sessionBindingKey = deriveSessionPurposeKey(rootKey, SESSION_BINDING_KDF_LABEL);
    const loginRateKey = deriveSessionPurposeKey(rootKey, LOGIN_RATE_KDF_LABEL);
    const emailCodeKey = deriveSessionPurposeKey(rootKey, EMAIL_SIGN_IN_CODE_KDF_LABEL);
    rootKey.fill(0);
    return new SessionService(Object.freeze({
      ...dependencies,
      sessionBindingKey,
      loginRateKey,
      emailCodeKey,
      dummyPasswordHash: dependencies.dummyPasswordHash ?? generated!
    }));
  }

  private now(): Date {
    return new Date((this.dependencies.clock?.() ?? new Date()).getTime());
  }

  private bindingHash(source: AuthSourceContext): string {
    const userAgent = typeof source?.userAgent === "string" && source.userAgent.trim() !== ""
      ? source.userAgent.trim().slice(0, 256) : "unknown";
    return `sha256:${createHmac("sha256", this.dependencies.sessionBindingKey)
      .update("debateai:session-user-agent:v1\0", "utf8")
      .update(userAgent, "utf8").digest("hex")}`;
  }

  private challengeRateKey(input: string): string {
    return createHmac("sha256", this.dependencies.loginRateKey)
      .update("debateai:login-rate-key:v1\0", "utf8").update(input, "utf8").digest("hex");
  }

  /** One IPv4 address or one IPv6 /64: the unit every per-source budget and scope counts. */
  private sourceIp(source: AuthSourceContext): string {
    const ip = typeof source?.ip === "string" ? source.ip.trim() : "";
    return rateLimitSourceScope((ip === "" ? "unknown" : ip).slice(0, 64));
  }

  private async requireRateBudget(key: string, source: AuthSourceContext, now: Date, family: SessionRateFamily,
    proof?: () => Promise<void>): Promise<void> {
    // Source first (a spray across many accounts meets one ceiling), then the proof, then the
    // account: a caller without a proof never spends the account's budget, so bots cannot use
    // the temporary lock to keep its owner out.
    const sourceDecision = this.limiter.decideSource(this.sourceIp(source), now);
    if (sourceDecision.allowed && proof !== undefined) await proof();
    const decision = sourceDecision.allowed ? this.limiter.decideAccount(key, now, family) : sourceDecision;
    if (decision.allowed) return;
    if (decision.auditRefusal) {
      await this.dependencies.repository.recordLoginFailure({
        occurredAt: now, source, reason: "AUTH_RATE_LIMITED"
      });
    }
    throw new AuthFlowError("MFA_RATE_LIMITED");
  }

  async assertCurrent(session:AuthenticatedSession,signal?:AbortSignal):Promise<void> {
    try {
      if(session.authKind!=="cookie" || this.dependencies.repository.assertSessionCurrent===undefined
        || !await this.dependencies.repository.assertSessionCurrent({userId:session.userId,sessionId:session.session.session_id,tokenHash:session.tokenHash},signal)) {
        throw new Error("SESSION_REQUIRED");
      }
    // The cause tells a check that could not be made from a session that is gone (`isAuthorityFault`); it is never answered.
    } catch (error) {throw new Error("SESSION_REQUIRED",{cause:error});}
  }

  /**
   * The signed-in person of a request, from the session cookie alone. `source` is not compared: the browser's User-Agent line
   * changes on its own (a phone's "Desktop site", a browser update), and that must not sign anyone out. The two steps of a
   * sign-in or a confirmation are still tied to one browser line by their own challenge rows.
   */
  async authenticate(sessionToken: string, _source: AuthSourceContext): Promise<AuthenticatedSession | null> {
    const tokenHash = safeTokenHash("session", sessionToken);
    if (tokenHash === null) return null;
    const now = this.now();
    const record = await this.dependencies.repository.authenticateSession({
      tokenHash,
      occurredAt: now,
      idleExpiresAt: new Date(now.getTime() + Math.min(this.dependencies.sessionPolicy.idleTtlMs,1209600000))
    });
    return record === null ? null : Object.freeze({
      session: sessionFor(record.ownerRef, record.sessionId),
      userId: record.userId,
      ownerRef: record.ownerRef,
      tokenHash,
      csrfTokenHash: record.csrfTokenHash,
      authKind: "cookie" as const
    });
  }

  async authenticateErasureStatus(
    sessionToken:string,_source:AuthSourceContext
  ):Promise<AuthenticatedSession|null> {
    const tokenHash=safeTokenHash("session", sessionToken);
    if (tokenHash===null) return null;
    const record=await this.dependencies.repository.authenticateAccountErasureStatusSession({
      tokenHash,occurredAt:this.now()
    });
    return record===null ? null : Object.freeze({
      session:sessionFor(record.ownerRef,record.sessionId),userId:record.userId,
      ownerRef:record.ownerRef,tokenHash,csrfTokenHash:record.csrfTokenHash,
      authKind:"cookie" as const
    });
  }

  verifyCsrf(session: AuthenticatedSession, suppliedToken: string): boolean {
    const suppliedHash = safeTokenHash("csrf", suppliedToken);
    return suppliedHash !== null && sameHash(suppliedHash, session.csrfTokenHash);
  }

  async beginLogin(
    input: Readonly<{ email: string; password: string }>,
    source: AuthSourceContext,
    proof?: () => Promise<void>
  ): Promise<Readonly<{ status: "mfa_required"; challengeToken: string; availableMethods:readonly ("passkey"|"totp"|"recovery_code"|"email_code")[] }>> {
    const now = this.now();
    let normalizedEmail = "";
    try {
      normalizedEmail = normalizeEmailForBlindIndex(input.email);
    } catch {
      // Keep the same one-Argon verification shape with the process dummy.
    }
    const rateKey = this.challengeRateKey(normalizedEmail || "invalid-email");
    await this.requireRateBudget(rateKey, source, now, "password-login", proof);
    try {
      const identity = normalizedEmail === "" ? null : await this.dependencies.repository.findLoginIdentity(
        createEmailBlindIndex(this.dependencies.blindIndexKey, normalizedEmail)
      );
      const passwordHash = identity?.passwordHash ?? this.dependencies.dummyPasswordHash;
      // V-22. A stored envelope over twice the password policy never reaches
      // Argon2 — but the attempt keeps its one-Argon shape, because the process
      // dummy (minted at exactly the sealed cost) is verified in its place.
      // Skipping the work instead would answer a planted account faster than a
      // wrong password.
      const envelopeAdmitted = storedArgon2EnvelopeNotOverPolicy(
        passwordHash, this.dependencies.authPolicy.password.argon2id, "password"
      );
      const verified = await verifyPassword(
        this.dependencies.argon2,
        envelopeAdmitted ? passwordHash : this.dependencies.dummyPasswordHash,
        input.password
      ) && envelopeAdmitted;
      if (!verified || identity === null || identity.passwordHash === null) {
        await this.dependencies.repository.recordLoginFailure({
          ...(identity === null ? {} : { actorToken: identity.auditToken }),
          occurredAt: now, source, reason: "AUTH_CREDENTIALS_INVALID"
        });
        throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
      }
      const challengeToken = generateVerificationToken();
      const challengeTokenHash = hashToken("login-challenge", challengeToken);
      const created = await this.dependencies.repository.createLoginChallenge({
        identity,
        challengeId: randomUUID(),
        challengeTokenHash,
        bindingHash: this.bindingHash(source),
        occurredAt: now,
        expiresAt: new Date(now.getTime() + this.dependencies.sessionPolicy.loginChallengeTtlMs),
        source
      });
      if (!created) throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
      return Object.freeze({ status: "mfa_required" as const, challengeToken, availableMethods:identity.availableMethods??["totp" as const] });
    } catch (error) {
      throw asAuthFailure(error);
    }
  }

  private sessionMaterial(now: Date): Readonly<{
    sessionId: string;
    sessionToken: string;
    sessionTokenHash: string;
    csrfToken: string;
    csrfTokenHash: string;
    idleExpiresAt: Date;
    absoluteExpiresAt: Date;
  }> {
    const sessionToken = generateVerificationToken();
    const csrfToken = generateVerificationToken();
    return Object.freeze({
      sessionId: randomUUID(),
      sessionToken,
      sessionTokenHash: hashToken("session", sessionToken),
      csrfToken,
      csrfTokenHash: hashToken("csrf", csrfToken),
      idleExpiresAt: new Date(now.getTime() + Math.min(this.dependencies.sessionPolicy.idleTtlMs,1209600000)),
      absoluteExpiresAt: new Date(now.getTime() + Math.min(this.dependencies.sessionPolicy.absoluteTtlMs,2592000000))
    });
  }

  /** Construct only from the fully initialized service so every method shares token/KDF policy. */
  consumerProducer():ConsumerSessionProducer {
    return Object.freeze({
      admit:async(operation:ConsumerCeremonyOperation,scope:string,source:AuthSourceContext)=>{
        await this.requireRateBudget(this.challengeRateKey(`consumer:${operation}:${scope==='discoverable'?`${scope}:${this.sourceIp(source)}`:scope}`),source,this.now(),CEREMONY_RATE_FAMILY[operation]);
        return Object.freeze({retentionKey:`sha256:${this.challengeRateKey(`consumer:retention:${this.sourceIp(source)}`)}`,
          challengeCapacity:this.dependencies.mfaPolicy.verificationLimits.capacity,
          challengesPerScope:this.dependencies.mfaPolicy.verificationLimits.perEnrollment});
      },
      bindingHash:(source:AuthSourceContext)=>this.bindingHash(source),
      passwordUsable:(hash:string|null)=>consumerPasswordUsable(hash,this.dependencies.authPolicy),
      socialBindings:()=>this.dependencies.socialProviderBindings?.() ?? Promise.resolve([]),
      prepare:(source:AuthSourceContext)=>{
        const now=this.now(), bindingHash=this.bindingHash(source);
        const material=this.sessionMaterial(now);
        // Preserve shorter selected lifetimes within the consumer maximums.
        const absoluteExpiresAt=new Date(Math.min(material.absoluteExpiresAt.getTime(),now.getTime()+2592000000));
        const idleExpiresAt=new Date(Math.min(material.idleExpiresAt.getTime(),now.getTime()+1209600000,absoluteExpiresAt.getTime()));
        return Object.freeze({...material,absoluteExpiresAt,idleExpiresAt,bindingHash,sessionBindingContext:Object.freeze({user_agent_hash:bindingHash}),occurredAt:now});
      },
      committed:async (material:ConsumerSessionMaterial,identity:Readonly<{userId:string;ownerRef:string}>,source:AuthSourceContext)=>{
        try {
          const recorded=await this.dependencies.riskSignals.recordForSession({tokenHash:material.sessionTokenHash,bindingHash:material.bindingHash,kind:"LOGIN_SUCCESS",source});
          if(recorded!=="recorded") throw new TypeError("LOGIN_RISK_SIGNAL_SCOPE_UNRESOLVED");
        } catch(error){this.dependencies.onRiskSignalFailure(error);}
        return Object.freeze({status:"authenticated" as const,sessionToken:material.sessionToken,csrfToken:material.csrfToken,session:sessionFor(identity.ownerRef,material.sessionId)});
      }
    });
  }

  private async totpStep(challenge: LoginChallengeRecord, code: string, now: Date): Promise<number | null> {
    if(challenge.factorId===null || challenge.secretCiphertext===null) return null;
    let dek: Buffer | undefined;
    let secret: Buffer | undefined;
    try {
      dek = await this.dependencies.dekStore.load(challenge.userId);
      secret = decrypt(dek, challenge.secretCiphertext, [
        "identity", "mfa_factor.secret_ciphertext", challenge.factorId,
        "run:none", challenge.userId, `user-dek:${challenge.userId}`, "1"
      ]);
      const matched = matchTotpStep(
        secret,
        code,
        Math.floor(now.getTime() / (this.dependencies.mfaPolicy.totp.periodSeconds * 1_000)),
        challenge.lastAcceptedStep
      );
      return matched.status === "accepted" ? matched.step : null;
    } finally {
      secret?.fill(0);
      dek?.fill(0);
    }
  }

  async completeLogin(
    input: Readonly<{ challengeToken: string; code: string }>,
    source: AuthSourceContext
  ): Promise<LoginResult> {
    const now = this.now();
    const challengeTokenHash = safeTokenHash("login-challenge", input.challengeToken);
    const rateKey = this.challengeRateKey(challengeTokenHash ?? "invalid-challenge");
    await this.requireRateBudget(rateKey, source, now, "password-login");
    try {
      const challenge = challengeTokenHash === null ? null
        : await this.dependencies.repository.readLoginChallenge(challengeTokenHash);
      const bindingHash = this.bindingHash(source);
      if (challenge === null || challenge.consumedAt !== null
        || challenge.expiresAt.getTime() <= now.getTime()
        || !sameHash(challenge.bindingHash, bindingHash)) {
        await this.dependencies.repository.recordLoginFailure({
          ...(challenge === null ? {} : { actorToken: challenge.auditToken }),
          occurredAt: now, source, reason: "AUTH_MFA_INVALID"
        });
        throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
      }
      const admittedProviders=challenge.firstStep==='PROVIDER'?await this.dependencies.socialProviderBindings?.()??[]:[];
      if(challenge.firstStep==='PROVIDER' && (!challenge.socialConfiguration || !admittedProviders.includes(challenge.socialConfiguration) || !source.socialBrowserHash || challenge.socialCookieHash!==source.socialBrowserHash)) throw new AuthFlowError('AUTH_CREDENTIALS_INVALID');
      const socialAuthority={admittedProviders,...(source.socialBrowserHash===undefined?{}:{browserHash:source.socialBrowserHash})};
      const material = this.sessionMaterial(now);
      const context = Object.freeze({ user_agent_hash: bindingHash });
      let completed = false;
      // NV-04: set only when this attempt was charged to the account's TOTP budgets, so only a TOTP success clears them.
      let totpFactorId: string | null = null;
      let totpAccountKey: string | null = null;
      if (/^\d{6}$/.test(input.code)) {
        // NV-04: a TOTP guess is budgeted per account and factor, across challenges, sources and processes, and is
        // charged BEFORE the DEK is loaded or the code compared, so a parallel burst cannot pass the bound. A
        // challenge with no TOTP factor can never succeed (totpStep answers null) and never meets the counters.
        if (challenge.factorId !== null) {
          const factorId = challenge.factorId;
          // Layer 2, in-process: one key per account across challenges and sources. It also counts attempts refused
          // during a durable cooldown, so it can hold a refusal up to temporaryLockMs past one (review r3 M8).
          const accountKey = this.challengeRateKey(`login-mfa:${challenge.userId}`);
          const accountDecision = this.limiter.decideAccount(accountKey, now, "password-login");
          if (!accountDecision.allowed) {
            if (accountDecision.auditRefusal) {
              await this.dependencies.repository.recordLoginFailure({
                actorToken: challenge.auditToken, occurredAt: now, source, reason: "AUTH_RATE_LIMITED"
              });
            }
            throw new AuthFlowError("MFA_RATE_LIMITED");
          }
          // Layer 1, durable (identity.totp_login_admit, 0178 [NV-04]): rounds of perEnrollment attempts, an
          // escalation level a success keeps, cooldowns from temporaryLockMs doubling to TOTP_LOGIN_MAX_LOCK_MS.
          const limits = this.dependencies.mfaPolicy.verificationLimits;
          let admission: Readonly<{ admitted: boolean; retryAfterMs: number }>;
          try {
            admission = await this.dependencies.repository.admitTotpLoginAttempt({
              userId: challenge.userId, factorId,
              maxAttempts: limits.perEnrollment, baseLockMs: limits.temporaryLockMs, maxLockMs: TOTP_LOGIN_MAX_LOCK_MS
            });
          } catch (error) {
            // 23503: the account was removed after the challenge was read (an erasure race); it can no longer sign in.
            if (typeof error === "object" && error !== null && (error as { code?: unknown }).code === "23503") {
              throw new AuthFlowError("AUTH_CREDENTIALS_INVALID", { cause: error });
            }
            throw error;
          }
          if (!admission.admitted) {
            await this.dependencies.repository.recordLoginFailure({
              actorToken: challenge.auditToken, occurredAt: now, source, reason: "AUTH_RATE_LIMITED"
            });
            throw new AuthFlowError("MFA_RATE_LIMITED");
          }
          totpFactorId = factorId;
          totpAccountKey = accountKey;
        }
        const acceptedStep = await this.totpStep(challenge, input.code, now);
        completed = acceptedStep !== null && await this.dependencies.repository.completeTotpLogin({
          ...socialAuthority,challenge,
          acceptedStep,
          bindingHash,
          sessionId: material.sessionId,
          sessionTokenHash: material.sessionTokenHash,
          csrfTokenHash: material.csrfTokenHash,
          sessionBindingContext: context,
          occurredAt: now,
          idleExpiresAt: material.idleExpiresAt,
          absoluteExpiresAt: material.absoluteExpiresAt,
          source
        });
      } else {
        let recoveryCode = "";
        try { recoveryCode = normalizeRecoveryCode(input.code); } catch { /* generic rejection below */ }
        const record = recoveryCode === "" ? null : await this.dependencies.repository.readRecoveryCodeForLogin(
          challengeTokenHash!, recoveryCodeSlot(recoveryCode)
        );
        const verified = record !== null
          // V-22: twice the MFA recovery-code policy, derived from that policy.
          && storedArgon2EnvelopeNotOverPolicy(
            record.codeHash, this.dependencies.mfaPolicy.recoveryCodes.argon2id, "recovery-code"
          )
          && await verifyRecoveryCode(this.dependencies.argon2, record.codeHash, recoveryCode);
        // Design note 2026-10-09 item 3: the used code is consumed and never refilled.
        if (verified && record !== null) {
          completed = await this.dependencies.repository.completeRecoveryLogin({
            ...socialAuthority,recoveryCodeHash:record.codeHash,challenge,
            recoveryCodeId: record.recoveryCodeId,
            bindingHash,
            sessionId: material.sessionId,
            sessionTokenHash: material.sessionTokenHash,
            csrfTokenHash: material.csrfTokenHash,
            sessionBindingContext: context,
            occurredAt: now,
            idleExpiresAt: material.idleExpiresAt,
            absoluteExpiresAt: material.absoluteExpiresAt,
            source
          });
        }
      }
      if (!completed) {
        await this.dependencies.repository.recordLoginFailure({
          actorToken: challenge.auditToken, occurredAt: now, source, reason: "AUTH_MFA_INVALID"
        });
        throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
      }
      this.limiter.clearEnrollment(rateKey, "password-login");
      if (totpFactorId !== null) {
        // NV-04: a TOTP success clears the round's count (the durable level stays). The session is already
        // committed, so a failed clear is reported, never turned into an error: it leaves the round's charges,
        // which only shortens the next round (and restarts the level's quiet-day clock, review r3 M5).
        if (totpAccountKey !== null) this.limiter.clearEnrollment(totpAccountKey, "password-login");
        try {
          await this.dependencies.repository.clearTotpLoginLockout({ userId: challenge.userId, factorId: totpFactorId });
        } catch (error) {
          this.dependencies.onTotpLockoutClearFailure?.(error);
        }
      }
      const result=await this.consumerProducer().committed({...material,bindingHash,sessionBindingContext:context,occurredAt:now},challenge,source);
      return Object.freeze(result);
    } catch (error) {
      throw asAuthFailure(error);
    }
  }

  /** The keyed hash of an emailed code, tied to its sign-in: 64 hex digits, all the database ever sees of the code. */
  private emailCodeHash(challengeId: string, code: string): string {
    return createHmac("sha256", this.dependencies.emailCodeKey)
      .update("debateai:email-sign-in-code:v1\0", "utf8").update(challengeId, "utf8").update("\0", "utf8").update(code, "utf8").digest("hex");
  }

  async sendEmailCode(input: Readonly<{ challengeToken: string }>, source: AuthSourceContext): Promise<Readonly<{ expiresAt: Date; resendAfter: Date | null }>> {
    const emailCodes = this.dependencies.emailCodes;
    if (emailCodes === undefined) throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
    const now = this.now();
    const challengeTokenHash = safeTokenHash("login-challenge", input.challengeToken);
    await this.requireRateBudget(this.challengeRateKey(`email-code-send:${challengeTokenHash ?? "invalid-challenge"}`), source, now, "password-login");
    try {
      const bindingHash = this.bindingHash(source);
      const challenge = challengeTokenHash === null ? null : await emailCodes.repository.readChallenge(challengeTokenHash, bindingHash);
      if (challenge === null || challengeTokenHash === null) {
        await this.dependencies.repository.recordLoginFailure({ occurredAt: now, source, reason: "AUTH_MFA_INVALID" });
        throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
      }
      // Six uniform digits from the system's cryptographic generator; leading zeros are kept.
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      const codeId = randomUUID();
      let dek: Buffer | undefined, plain: Buffer | undefined, envelope: CryptoEnvelope;
      try {
        dek = await this.dependencies.dekStore.load(challenge.userId);
        plain = Buffer.from(JSON.stringify({ code }), "utf8");
        envelope = encrypt(dek, plain, emailSignInCodeAad(challenge.userId, codeId));
      } finally { plain?.fill(0); dek?.fill(0); }
      const result = await emailCodes.repository.requestCode({ challengeHash: challengeTokenHash, bindingHash, codeId, mailId: randomUUID(),
        codeHash: this.emailCodeHash(challenge.challengeId, code), envelope }, source);
      if (result.status !== "SENT") {
        await this.dependencies.repository.recordLoginFailure({ actorToken: challenge.auditToken, occurredAt: now, source,
          reason: result.status === "LIMITED" ? "AUTH_RATE_LIMITED" : "AUTH_MFA_INVALID" });
        throw new AuthFlowError(result.status === "LIMITED" ? "MFA_RATE_LIMITED" : "AUTH_CREDENTIALS_INVALID");
      }
      // The mail goes out now; the worker's timer only catches what this wake-up missed.
      try { emailCodes.onQueued?.(); } catch { /* The timer sends it. */ }
      return Object.freeze({ expiresAt: new Date(result.expiresAt), resendAfter: result.resendAfter === null ? null : new Date(result.resendAfter) });
    } catch (error) {
      throw asAuthFailure(error);
    }
  }

  async completeEmailCodeLogin(input: Readonly<{ challengeToken: string; code: string }>, source: AuthSourceContext): Promise<LoginResult> {
    const emailCodes = this.dependencies.emailCodes;
    if (emailCodes === undefined) throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
    const now = this.now();
    const challengeTokenHash = safeTokenHash("login-challenge", input.challengeToken);
    // The same per-challenge budget as completeLogin: every second step of one sign-in shares it.
    const rateKey = this.challengeRateKey(challengeTokenHash ?? "invalid-challenge");
    await this.requireRateBudget(rateKey, source, now, "password-login");
    try {
      const bindingHash = this.bindingHash(source);
      const challenge = challengeTokenHash === null || !/^\d{6}$/u.test(input.code) ? null
        : await emailCodes.repository.readChallenge(challengeTokenHash, bindingHash);
      if (challenge === null || challengeTokenHash === null) {
        await this.dependencies.repository.recordLoginFailure({ occurredAt: now, source, reason: "AUTH_MFA_INVALID" });
        throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
      }
      const material = this.sessionMaterial(now);
      const context = Object.freeze({ user_agent_hash: bindingHash });
      // The database counts the try before it compares, under the code's lock, so a burst of tries cannot pass five.
      const result = await emailCodes.repository.completeLogin({ challengeHash: challengeTokenHash, bindingHash,
        codeHash: this.emailCodeHash(challenge.challengeId, input.code),
        material: { sessionId: material.sessionId, sessionTokenHash: material.sessionTokenHash, csrfTokenHash: material.csrfTokenHash,
          sessionBindingContext: context, idleExpiresAt: material.idleExpiresAt, absoluteExpiresAt: material.absoluteExpiresAt } }, source);
      if (result.status !== "SIGNED_IN") {
        await this.dependencies.repository.recordLoginFailure({ actorToken: challenge.auditToken, occurredAt: now, source,
          reason: result.status === "TOO_MANY_TRIES" ? "AUTH_RATE_LIMITED" : "AUTH_MFA_INVALID" });
        throw new AuthFlowError(result.status === "TOO_MANY_TRIES" ? "MFA_RATE_LIMITED" : "AUTH_CREDENTIALS_INVALID");
      }
      this.limiter.clearEnrollment(rateKey, "password-login");
      // Wakes the worker for the "new sign-in" notices.
      try { emailCodes.onQueued?.(); } catch { /* The timer sends them. */ }
      return Object.freeze(await this.consumerProducer().committed({ ...material, bindingHash, sessionBindingContext: context, occurredAt: now },
        { userId: result.userId, ownerRef: result.ownerRef }, source));
    } catch (error) {
      throw asAuthFailure(error);
    }
  }

  /**
   * The keyed hash of an emailed confirmation code, tied to that code's own row: 64 hex digits, all the database ever sees of
   * it. The same key as the sign-in codes', under its own label, so neither hash can stand for the other.
   */
  private emailConfirmCodeHash(codeId: string, code: string): string {
    return createHmac("sha256", this.dependencies.emailCodeKey)
      .update("debateai:email-confirm-code:v1\0", "utf8").update(codeId, "utf8").update("\0", "utf8").update(code, "utf8").digest("hex");
  }

  async sendEmailConfirmCode(input: Readonly<{ session: AuthenticatedSession; authorization: EmailConfirmAuthorization }>, source: AuthSourceContext): Promise<Readonly<{ expiresAt: Date; resendAfter: Date | null }>> {
    const confirmCodes = this.dependencies.emailConfirmCodes;
    if (confirmCodes === undefined || input.session.authKind !== "cookie") throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
    await this.consumerProducer().admit("EMAIL_CONFIRM_SEND", input.session.userId, source);
    try {
      // Six uniform digits from the system's cryptographic generator; leading zeros are kept.
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      const codeId = randomUUID(), userId = input.session.userId;
      let dek: Buffer | undefined, plain: Buffer | undefined, envelope: CryptoEnvelope;
      try {
        dek = await this.dependencies.dekStore.load(userId);
        plain = Buffer.from(JSON.stringify({ code }), "utf8");
        envelope = encrypt(dek, plain, emailConfirmCodeAad(userId, codeId));
      } finally { plain?.fill(0); dek?.fill(0); }
      const result = await confirmCodes.repository.requestConfirmCode({ userId, sessionId: input.session.session.session_id, tokenHash: input.session.tokenHash,
        authorization: input.authorization, codeId, codeHash: this.emailConfirmCodeHash(codeId, code), envelope }, source);
      if (result.status !== "SENT") throw new AuthFlowError(result.status === "LIMITED" ? "MFA_RATE_LIMITED" : "AUTH_CREDENTIALS_INVALID");
      // The mail goes out now; the worker's timer only catches what this wake-up missed.
      try { confirmCodes.onQueued?.(); } catch { /* The timer sends it. */ }
      return Object.freeze({ expiresAt: new Date(result.expiresAt), resendAfter: result.resendAfter === null ? null : new Date(result.resendAfter) });
    } catch (error) {
      throw asAuthFailure(error);
    }
  }

  async completeEmailConfirmCode(input: Readonly<{ session: AuthenticatedSession; code: string }>, source: AuthSourceContext): Promise<Readonly<{ authorization: EmailConfirmAuthorization; grantToken: string; grantExpiresAt: Date }>> {
    const confirmCodes = this.dependencies.emailConfirmCodes;
    if (confirmCodes === undefined || input.session.authKind !== "cookie") throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
    await this.consumerProducer().admit("EMAIL_CONFIRM_COMPLETE", input.session.userId, source);
    try {
      const session = { userId: input.session.userId, sessionId: input.session.session.session_id, tokenHash: input.session.tokenHash };
      const open = /^\d{6}$/u.test(input.code) ? await confirmCodes.repository.readConfirmCode(session) : null;
      if (open === null) throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
      const grantToken = generateVerificationToken();
      // The database counts the try before it compares, under the code's lock, so a burst of tries cannot pass five.
      const result = await confirmCodes.repository.completeConfirmCode({ ...session, codeId: open.codeId,
        codeHash: this.emailConfirmCodeHash(open.codeId, input.code), grantHash: hashToken("step-up-grant", grantToken) }, source);
      if (result.status !== "CONFIRMED") throw new AuthFlowError(result.status === "TOO_MANY_TRIES" ? "MFA_RATE_LIMITED" : "AUTH_CREDENTIALS_INVALID");
      return Object.freeze({ authorization: result.authorization, grantToken, grantExpiresAt: new Date(result.expiresAt) });
    } catch (error) {
      throw asAuthFailure(error);
    }
  }

  async logout(session: AuthenticatedSession, source: AuthSourceContext): Promise<boolean> {
    return this.dependencies.repository.revokeSession({
      userId: session.userId,
      sessionId: session.session.session_id,
      occurredAt: this.now(),
      source
    });
  }

  async listSessions(session: AuthenticatedSession): Promise<readonly SessionSummary[]> {
    const rows = await this.dependencies.repository.listActiveSessions(session.userId, this.now());
    return Object.freeze(rows.map((row) => Object.freeze({
      session_id: row.sessionId,
      created_at: row.createdAt.toISOString(),
      last_seen_at: row.lastSeenAt.toISOString(),
      idle_expires_at: row.idleExpiresAt.toISOString(),
      absolute_expires_at: row.absoluteExpiresAt.toISOString(),
      last_mfa_at: row.lastMfaAt.toISOString(),
      current: row.sessionId === session.session.session_id
    })));
  }

  async finishOnRememberedDevice(input: Readonly<{ challengeToken: string; deviceToken: string }>, source: AuthSourceContext): Promise<LoginResult | null> {
    const devices = this.dependencies.rememberedDevices;
    const challengeHash = safeTokenHash("login-challenge", input.challengeToken);
    const deviceTokenHash = safeTokenHash("remembered-device", input.deviceToken);
    if (devices === undefined || challengeHash === null || deviceTokenHash === null) return null;
    const now = this.now();
    const bindingHash = this.bindingHash(source);
    const material = this.sessionMaterial(now);
    const context = Object.freeze({ user_agent_hash: bindingHash });
    const result = await devices.completeLogin({ challengeHash, bindingHash, deviceTokenHash,
      material: { sessionId: material.sessionId, sessionTokenHash: material.sessionTokenHash, csrfTokenHash: material.csrfTokenHash,
        sessionBindingContext: context, idleExpiresAt: material.idleExpiresAt, absoluteExpiresAt: material.absoluteExpiresAt } }, source);
    if (result.status !== "SIGNED_IN") return null;
    this.limiter.clearEnrollment(this.challengeRateKey(challengeHash), "password-login");
    return Object.freeze(await this.consumerProducer().committed({ ...material, bindingHash, sessionBindingContext: context, occurredAt: now },
      { userId: result.userId, ownerRef: result.ownerRef }, source));
  }

  async rememberDevice(input: Readonly<{ result: LoginResult; replacesDeviceToken: string | null }>, source: AuthSourceContext): Promise<Readonly<{ deviceToken: string; expiresAt: Date }> | null> {
    const devices = this.dependencies.rememberedDevices;
    const tokenHash = safeTokenHash("session", input.result.sessionToken);
    if (devices === undefined || tokenHash === null) return null;
    const deviceToken = generateVerificationToken();
    const remembered = await devices.remember({ sessionId: input.result.session.session_id, tokenHash, deviceId: randomUUID(),
      deviceTokenHash: hashToken("remembered-device", deviceToken),
      replacesTokenHash: input.replacesDeviceToken === null ? null : safeTokenHash("remembered-device", input.replacesDeviceToken) }, source);
    return remembered.status === "REMEMBERED" ? Object.freeze({ deviceToken, expiresAt: new Date(remembered.expiresAt) }) : null;
  }

  async forgetRememberedDevices(session: AuthenticatedSession, reason: ForgetRememberedDevicesReason, source: AuthSourceContext): Promise<number> {
    const devices = this.dependencies.rememberedDevices;
    if (devices === undefined) return 0;
    return devices.forget({ userId: session.userId, sessionId: session.session.session_id, tokenHash: session.tokenHash }, reason, source);
  }

  async countRememberedDevices(session: AuthenticatedSession): Promise<number> {
    const devices = this.dependencies.rememberedDevices;
    if (devices === undefined) return 0;
    const count = await devices.count({ userId: session.userId, sessionId: session.session.session_id, tokenHash: session.tokenHash });
    if (count === null) throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
    return count;
  }

  revokeSession(session: AuthenticatedSession, sessionId: string, source: AuthSourceContext): Promise<boolean> {
    return this.dependencies.repository.revokeSession({
      userId: session.userId, sessionId, occurredAt: this.now(), source
    });
  }

  async revokeAllSessions(session: AuthenticatedSession, source: AuthSourceContext): Promise<number> {
    // "Sign out everywhere" also forgets every remembered device (0208), first, while this session is still current.
    await this.forgetRememberedDevices(session, "SIGNED_OUT_EVERYWHERE", source);
    return this.dependencies.repository.revokeAllSessions({
      userId: session.userId,
      initiatingSessionId: session.session.session_id,
      occurredAt: this.now(),
      source
    });
  }

  async readAgeConfirmation(session: AuthenticatedSession): Promise<"required" | "confirmed"> {
    const outcome = await this.dependencies.repository.readAgeCheckOutcome(session.userId);
    return outcome === "required" ? "required" : "confirmed";
  }

  confirmAccountAge(
    session: AuthenticatedSession,
    input: Readonly<{ passed: boolean; minAgeApplied: number; countryCode: string | null; ruleVersion: string }>,
    source: AuthSourceContext
  ): Promise<"passed" | "refused" | "SESSION_NOT_FOUND"> {
    return this.dependencies.repository.confirmAccountAge({
      userId: session.userId,
      sessionId: session.session.session_id,
      ...input,
      occurredAt: this.now(),
      source
    });
  }

  async readSensitiveDataConsent(session: Pick<AuthenticatedSession, "userId">): Promise<"required" | "given"> {
    return await this.dependencies.repository.readSensitiveDataConsent(session.userId) ? "given" : "required";
  }

  recordSensitiveDataConsent(
    session: AuthenticatedSession,
    input: Readonly<{ noticeVersion: string; locale: string }>
  ): Promise<"given" | "SESSION_NOT_FOUND"> {
    return this.dependencies.repository.recordSensitiveDataConsent({
      userId: session.userId,
      sessionId: session.session.session_id,
      ...input,
      occurredAt: this.now()
    });
  }

  async stepUp(input: Readonly<{
    session: AuthenticatedSession;
    password: string;
    code: string;
    authorization?:
      | Readonly<{
        action: "PUBLISH" | "DELETE_PRIVATE_DEBATE";
        targetRunId: string;
      }>
      | Readonly<{ action: "DELETE_ACCOUNT" | "CHANGE_EMAIL" | "WITHDRAW_SUBSCRIPTION" | "READ_PHONE_PROFILE" | "CHANGE_PHONE_PROFILE" | "CHANGE_RECOVERY_EMAIL" | "ADD_PASSKEY" | "ADD_TOTP" | "REGENERATE_RECOVERY_CODES" | "EXPORT_DATA" | "ENABLE_EMAIL_CODES" }>
      | Readonly<{action:"REMOVE_AUTH_METHOD"|"TRUST_PASSKEY";targetFactorId:string}>
      | Readonly<{action:"LINK_PROVIDER"|"UNLINK_PROVIDER";targetProvider:"google"}>;
  }>, source: AuthSourceContext): Promise<Readonly<{
    sessionToken: string;
    csrfToken: string;
    grantToken?: string;
    grantExpiresAt?: Date;
  }>> {
    return this.freshStepUp(input, source);
  }

  async stepUpStaffPrerequisite(input: StaffPrerequisiteRequest, source: AuthSourceContext, signal?: AbortSignal): Promise<StaffPrerequisiteResult> {
    if (this.dependencies.staffPrerequisites === undefined) throw new Error("STAFF_UNAVAILABLE");
    const result = await this.freshStepUp(input, source, input, signal);
    if (result.prerequisiteHandle === undefined || result.expiresAt === undefined) throw new Error("STAFF_UNAVAILABLE");
    return {sessionToken: result.sessionToken, csrfToken: result.csrfToken,
      prerequisiteHandle: result.prerequisiteHandle, expiresAt: result.expiresAt};
  }

  private async freshStepUp(input: Parameters<SessionApplication["stepUp"]>[0], source: AuthSourceContext,
    prerequisite?: StaffPrerequisiteRequest, signal?: AbortSignal): Promise<Awaited<ReturnType<SessionApplication["stepUp"]>> & Partial<StaffPrerequisiteResult>> {
    const now = this.now();
    let identity: LoginIdentityRecord | null = null;
    let rotationAttempted = false;
    try {
      identity = await this.dependencies.repository.readStepUpIdentity(input.session.userId);
      const rateKey = this.challengeRateKey(`step-up:${input.session.userId}`);
      const decision = this.limiter.decide(rateKey, this.sourceIp(source), now, "account-security");
      if (!decision.allowed) {
        if (decision.auditRefusal) {
          await this.dependencies.repository.recordStepUpFailure({
            ...(identity === null ? {} : { actorToken: identity.auditToken }),
            sessionId: input.session.session.session_id,
            occurredAt: now,
            source,
            reason: "AUTH_RATE_LIMITED"
          });
        }
        throw new AuthFlowError("MFA_RATE_LIMITED");
      }
      // V-22, as in beginLogin: the password policy governs this record, and a
      // refused envelope is replaced by the dummy rather than skipped, so the
      // step-up keeps the same shape it has for a wrong password.
      const envelopeAdmitted = identity !== null && storedArgon2EnvelopeNotOverPolicy(
        identity.passwordHash, this.dependencies.authPolicy.password.argon2id, "password"
      );
      const passwordVerified = identity !== null
        && await verifyPassword(
          this.dependencies.argon2,
          envelopeAdmitted ? identity.passwordHash : this.dependencies.dummyPasswordHash,
          input.password
        )
        && envelopeAdmitted;
      if (!passwordVerified || identity === null) throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
      const challenge: LoginChallengeRecord = Object.freeze({
        ...identity,
        challengeId: randomUUID(),
        challengeTokenHash: hashToken("login-challenge", generateVerificationToken()),
        bindingHash: this.bindingHash(source),
        expiresAt: now,
        consumedAt: null
      });
      const acceptedStep = await this.totpStep(challenge, input.code, now);
      if (acceptedStep === null) throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
      if (signal?.aborted) throw new Error("STAFF_UNAVAILABLE");
      const replacementToken = generateVerificationToken();
      const replacementCsrf = generateVerificationToken();
      const grantToken = input.authorization === undefined
        ? undefined : generateVerificationToken();
      const grantExpiresAt = input.authorization === undefined
        ? undefined
        : new Date(now.getTime() + this.dependencies.sessionPolicy.stepUpFreshnessMs);
      rotationAttempted = true;
      const prerequisiteHandle = prerequisite === undefined ? undefined : generateVerificationToken();
      const prerequisiteResult = prerequisite === undefined || prerequisiteHandle === undefined ? undefined
        : await this.dependencies.staffPrerequisites!.complete({
          identity: {userId: identity.userId, ownerRef: identity.ownerRef, passwordHash: identity.passwordHash, factorId: identity.factorId},
          currentSessionId: input.session.session.session_id, currentTokenHash: input.session.tokenHash, acceptedStep,
          replacementTokenHash: hashToken("session", replacementToken), replacementCsrfHash: hashToken("csrf", replacementCsrf),
          bindingContext: Object.freeze({user_agent_hash: this.bindingHash(source)}), source,
          handleHash: staffTokenHash(prerequisiteHandle)!,
          ...(prerequisite.purpose === "KEY_PREREGISTRATION" ? {purpose: "KEY_PREREGISTRATION" as const}
            : {purpose: "OWNER_POSSESSION" as const, commandId: prerequisite.commandId, nonceHash: staffTokenHash(prerequisite.commandNonce)!})
        }, signal);
      if (signal?.aborted) throw new Error("STAFF_UNAVAILABLE");
      const rotated = prerequisite === undefined ? await this.dependencies.repository.rotateAfterStepUp({
        identity,
        currentSessionId: input.session.session.session_id,
        currentTokenHash: input.session.tokenHash,
        acceptedStep,
        replacementTokenHash: hashToken("session", replacementToken),
        replacementCsrfHash: hashToken("csrf", replacementCsrf),
        bindingContext: Object.freeze({ user_agent_hash: this.bindingHash(source) }),
        occurredAt: now,
        idleExpiresAt: new Date(now.getTime() + Math.min(this.dependencies.sessionPolicy.idleTtlMs,1209600000)),
        source,
        ...(input.authorization === undefined || grantToken === undefined || grantExpiresAt === undefined
          ? {}
          : { grant: !("targetRunId" in input.authorization)
              ? {
                  grantId: randomUUID(),
                  grantTokenHash: hashToken("step-up-grant", grantToken),
                  action: input.authorization.action,
                  ...("targetFactorId" in input.authorization ? {targetFactorId:input.authorization.targetFactorId} : {}),
                  ...("targetProvider" in input.authorization ? {targetProvider:input.authorization.targetProvider} : {}),
                  expiresAt: grantExpiresAt
                }
              : {
                  grantId: randomUUID(),
                  grantTokenHash: hashToken("step-up-grant", grantToken),
                  action: input.authorization.action,
                  targetRunId: input.authorization.targetRunId,
                  expiresAt: grantExpiresAt
                } })
      }) : true;
      if (!rotated) throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
      this.limiter.clearEnrollment(rateKey, "account-security");
      return Object.freeze({
        sessionToken: replacementToken,
        csrfToken: replacementCsrf,
        ...(prerequisiteHandle === undefined || prerequisiteResult === undefined ? {} : {prerequisiteHandle, expiresAt: prerequisiteResult.expiresAt}),
        ...(grantToken === undefined || grantExpiresAt === undefined
          ? {}
          : { grantToken, grantExpiresAt })
      });
    } catch (error) {
      if (!rotationAttempted && error instanceof AuthFlowError
        && error.code === "AUTH_CREDENTIALS_INVALID") {
        await this.dependencies.repository.recordStepUpFailure({
          ...(identity === null ? {} : { actorToken: identity.auditToken }),
          sessionId: input.session.session.session_id,
          occurredAt: now,
          source,
          reason: "AUTH_CREDENTIALS_INVALID"
        });
      }
      throw asAuthFailure(error);
    }
  }
}
