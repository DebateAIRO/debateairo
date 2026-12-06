import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  type Argon2AuditPriority,
  type AuditContextHasher,
  type CryptoEnvelope
} from "@debateai/crypto";
import { guardedAuthorityQuery } from "./staff-access.js";
import type { AuthSourceContext } from "./identity.js";
import { withMailLocale } from "./mail-locale.js";
import { crossAccount } from "./account-context.js";

export interface LoginIdentityRecord {
  readonly userId: string;
  readonly ownerRef: string;
  readonly auditToken: string;
  readonly passwordHash: string;
  readonly factorId: string;
  readonly secretCiphertext: CryptoEnvelope;
  readonly lastAcceptedStep: number | null;
}

export interface LoginContinuationIdentity extends Omit<LoginIdentityRecord,"factorId"|"secretCiphertext"|"passwordHash"> {
  readonly factorId: string|null;
  readonly secretCiphertext: CryptoEnvelope|null;
  readonly passwordHash:string|null;
  readonly availableMethods?: readonly ("passkey"|"totp"|"recovery_code"|"email_code")[];
}

export interface LoginChallengeRecord extends LoginContinuationIdentity {
  readonly firstStep?:"PASSWORD"|"PROVIDER";
  readonly socialConfiguration?:string;
  readonly socialCookieHash?:string;
  readonly challengeId: string;
  readonly challengeTokenHash: string;
  readonly bindingHash: string;
  readonly expiresAt: Date;
  readonly consumedAt: Date | null;
}

export interface SessionAuthenticationRecord {
  readonly sessionId: string;
  readonly userId: string;
  readonly ownerRef: string;
  readonly csrfTokenHash: string;
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly idleExpiresAt: Date;
  readonly absoluteExpiresAt: Date;
  readonly lastMfaAt: Date;
}

export interface SessionListRecord {
  readonly sessionId: string;
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly idleExpiresAt: Date;
  readonly absoluteExpiresAt: Date;
  readonly lastMfaAt: Date;
}

type PreparedAuditContext = Readonly<{
  ipArgon2id: string;
  userAgentArgon2id: string;
  requestId: string;
}>;

function normalized(value: unknown, maximumLength: number): string {
  const text = typeof value === "string" ? value.trim() : "";
  return (text === "" ? "unknown" : text).slice(0, maximumLength);
}

function assertOpaqueAuditToken(value: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new TypeError("AUDIT_TOKEN_MUST_BE_RANDOM_UUID_V4");
  }
}

function assertCredentialHash(value: string): void {
  if (!/^sha256:[0-9a-f]{64}$/.test(value)) throw new TypeError("SESSION_CREDENTIAL_HASH_INVALID");
}

function versionedAuditDigest(value: string): string {
  if (!/^[0-9a-f]{64}$/.test(value)) throw new TypeError("AUDIT_CONTEXT_DIGEST_INVALID");
  return `argon2id-audit:v1:${value}`;
}

export class PostgresSessionRepository {
  async assertSessionCurrent(input: Readonly<{userId:string;sessionId:string;tokenHash:string}>,signal?:AbortSignal):Promise<boolean> {
    assertCredentialHash(input.tokenHash);
    const result=await guardedAuthorityQuery<{current:boolean}>(this.pool,
      'SELECT identity.assert_session_current($1,$2,$3) AS current',[input.userId,input.sessionId,input.tokenHash],signal);
    return result.rows[0]?.current===true;
  }

  async readAccountSecurityHold(userId: string): Promise<boolean> {
    const result = await this.pool.query<{ held: boolean }>(
      'SELECT identity.read_account_security_hold($1) AS held', [userId]
    );
    return result.rows[0]?.held !== false;
  }

  constructor(
    private readonly pool: Pool,
    private readonly auditContext: AuditContextHasher
  ) {}

  private async prepareAuditContext(
    source: AuthSourceContext,
    priority: Argon2AuditPriority = "ordinary"
  ): Promise<PreparedAuditContext> {
    const ip = normalized(source?.ip, 64);
    const userAgent = normalized(source?.userAgent, 256);
    // Both memory-hard reductions complete before pool.connect(), BEGIN, row
    // locks, or the audit advisory lock. This is the identity repository law.
    // K09/NV-42: only login success steps pass "login" (reserved audit capacity).
    const ipArgon2id = versionedAuditDigest(await this.auditContext.hashSourceIp(ip, priority));
    const userAgentArgon2id = versionedAuditDigest(
      await this.auditContext.hashUserAgent(userAgent, priority)
    );
    return Object.freeze({
      ipArgon2id,
      userAgentArgon2id,
      requestId: normalized(source?.requestId, 128)
    });
  }

  private async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT identity.begin_runtime_audit_attempt()");
      const result = await operation(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async appendAudit(client: PoolClient, prepared: PreparedAuditContext, input: Readonly<{
    actorToken: string;
    eventType: string;
    targetType: string;
    targetId: string;
    occurredAt: Date;
    decision: "ALLOW" | "DENY";
    success: boolean;
    justification: string | null;
  }>): Promise<void> {
    assertOpaqueAuditToken(input.actorToken);
    const source = JSON.stringify({ ipArgon2id: prepared.ipArgon2id,
      userAgentArgon2id: prepared.userAgentArgon2id });
    if (input.eventType === "identity.login.failed" && input.decision === "DENY"
      && !input.success && input.justification !== null) {
      await client.query("SELECT identity.audit_login_failed($1,$2::jsonb,$3)",
        [input.actorToken,source,input.justification]);
      return;
    }
    if (input.eventType === "identity.session.step_up" && input.decision === "DENY"
      && !input.success && input.justification !== null) {
      await client.query("SELECT identity.audit_session_step_up_denied($1,$2::jsonb,$3)",
        [input.actorToken,source,input.justification]);
      return;
    }
    throw new TypeError("AUDIT_OPERATION_CAPABILITY_REQUIRED");
  }

  async findLoginIdentity(emailBlindIndex: Buffer): Promise<LoginContinuationIdentity | null> {
    // 0200: the reader that also offers an emailed code, and admits an account whose only way in is one.
    const result=await this.pool.query<{value:LoginContinuationIdentity|null}>("SELECT identity.read_secure_login_identity_v2($1) AS value",[emailBlindIndex]);
    return result.rows[0]?.value??null;
  }

  async createLoginChallenge(input: Readonly<{
    identity: LoginContinuationIdentity;
    challengeId: string;
    challengeTokenHash: string;
    bindingHash: string;
    occurredAt: Date;
    expiresAt: Date;
    source: AuthSourceContext;
  }>): Promise<boolean> {
    assertCredentialHash(input.challengeTokenHash);
    assertCredentialHash(input.bindingHash);
    const prepared = await this.prepareAuditContext(input.source, "login");
    return this.transaction(async (client) => {
      const result = await client.query<{ valid: boolean }>(`
        SELECT identity.create_login_challenge_v2(
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb
        ) AS valid
      `, [input.identity.userId,input.identity.ownerRef,input.identity.passwordHash,
        input.identity.factorId,input.challengeId,input.challengeTokenHash,input.bindingHash,
        input.occurredAt,input.expiresAt,JSON.stringify({
          ipArgon2id: prepared.ipArgon2id,userAgentArgon2id: prepared.userAgentArgon2id
        })]);
      return result.rows[0]?.valid === true;
    });
  }

  async recordLoginFailure(input: Readonly<{
    actorToken?: string;
    occurredAt: Date;
    source: AuthSourceContext;
    reason: "AUTH_CREDENTIALS_INVALID" | "AUTH_MFA_INVALID" | "AUTH_RATE_LIMITED";
  }>): Promise<void> {
    const prepared = await this.prepareAuditContext(input.source);
    await this.transaction((client) => this.appendAudit(client, prepared, {
      actorToken: input.actorToken ?? randomUUID(),
      eventType: "identity.login.failed",
      targetType: "identity.login_attempt",
      targetId: randomUUID(),
      occurredAt: input.occurredAt,
      decision: "DENY",
      success: false,
      justification: input.reason
    }));
  }

  async recordStepUpFailure(input: Readonly<{
    actorToken?: string;
    sessionId: string;
    occurredAt: Date;
    source: AuthSourceContext;
    reason: "AUTH_CREDENTIALS_INVALID" | "AUTH_RATE_LIMITED";
  }>): Promise<void> {
    const prepared = await this.prepareAuditContext(input.source);
    await this.transaction((client) => this.appendAudit(client, prepared, {
      actorToken: input.actorToken ?? randomUUID(),
      eventType: "identity.session.step_up",
      targetType: "identity.session",
      targetId: input.sessionId,
      occurredAt: input.occurredAt,
      decision: "DENY",
      success: false,
      justification: input.reason
    }));
  }

  async readLoginChallenge(challengeTokenHash:string):Promise<LoginChallengeRecord|null> {
    assertCredentialHash(challengeTokenHash);
    const result=await this.pool.query<{value:(Omit<LoginChallengeRecord,"expiresAt"|"consumedAt">&{expiresAt:string;consumedAt:string|null})|null}>("SELECT identity.read_secure_login_challenge($1) AS value",[challengeTokenHash]);
    const row=result.rows[0]?.value;
    return row==null?null:Object.freeze({...row,expiresAt:new Date(row.expiresAt),consumedAt:row.consumedAt===null?null:new Date(row.consumedAt)});
  }

  async completeTotpLogin(input: Readonly<{
    challenge: LoginChallengeRecord;
    acceptedStep: number;
    bindingHash: string;
    sessionId: string;
    sessionTokenHash: string;
    csrfTokenHash: string;
    sessionBindingContext: Readonly<Record<string, string>>;
    occurredAt: Date;
    idleExpiresAt: Date;
    absoluteExpiresAt: Date;
    source: AuthSourceContext;
    admittedProviders?:readonly string[];
    browserHash?:string;
    recoveryCodeHash?:string;
  }>): Promise<boolean> {
    assertCredentialHash(input.bindingHash);
    assertCredentialHash(input.sessionTokenHash);
    assertCredentialHash(input.csrfTokenHash);
    const prepared = await this.prepareAuditContext(input.source, "login");
    return this.transaction(async (client) => {
      if(input.challenge.firstStep==='PROVIDER') {
        const p={userId:input.challenge.userId,ownerRef:input.challenge.ownerRef,passwordHash:input.challenge.passwordHash,
          challengeId:input.challenge.challengeId,challengeHash:input.challenge.challengeTokenHash,factorId:input.challenge.factorId,secretCiphertext:input.challenge.secretCiphertext,
          bindingHash:input.bindingHash,browserHash:input.browserHash,admittedProviders:input.admittedProviders,
          material:{sessionId:input.sessionId,sessionTokenHash:input.sessionTokenHash,csrfTokenHash:input.csrfTokenHash,sessionBindingContext:input.sessionBindingContext,idleExpiresAt:input.idleExpiresAt,absoluteExpiresAt:input.absoluteExpiresAt},
          acceptedStep:input.acceptedStep};
        return (await client.query('SELECT identity.complete_social_login_v2($1,$2) valid',[p,{ipArgon2id:prepared.ipArgon2id,userAgentArgon2id:prepared.userAgentArgon2id}])).rows[0]?.valid===true;
      }
      const result = await client.query<{ valid: boolean }>(`
        SELECT identity.complete_totp_login_v2(
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16::jsonb
        ) AS valid
      `, [input.challenge.userId,input.challenge.ownerRef,input.challenge.passwordHash,
        input.challenge.factorId,input.challenge.challengeId,input.challenge.challengeTokenHash,
        input.bindingHash,input.acceptedStep,input.sessionId,input.sessionTokenHash,
        input.csrfTokenHash,JSON.stringify(input.sessionBindingContext),input.occurredAt,
        input.idleExpiresAt,input.absoluteExpiresAt,JSON.stringify({
          ipArgon2id: prepared.ipArgon2id,userAgentArgon2id: prepared.userAgentArgon2id
        })]);
      return result.rows[0]?.valid === true;
    });
  }

  /**
   * NV-04: charge one login TOTP attempt to the (account, factor) budget before the code is checked
   * (identity.totp_login_admit, 0178 [NV-04]). PostgreSQL errors propagate unchanged; the service maps a 23503
   * (the account removed after its challenge was read).
   */
  async admitTotpLoginAttempt(input: Readonly<{
    userId: string;
    factorId: string;
    maxAttempts: number;
    baseLockMs: number;
    maxLockMs: number;
  }>): Promise<Readonly<{ admitted: boolean; retryAfterMs: number }>> {
    const result = await this.pool.query<{ admitted: unknown; retry_after_ms: unknown }>(
      "SELECT admitted,retry_after_ms FROM identity.totp_login_admit($1,$2,$3,$4,$5)",
      [input.userId, input.factorId, input.maxAttempts, input.baseLockMs, input.maxLockMs]
    );
    const row = result.rows.length === 1 ? result.rows[0] : undefined;
    // bigint arrives as a string.
    const raw = row?.retry_after_ms;
    const retryAfterMs = typeof raw === "string" || typeof raw === "number" ? Number(raw) : Number.NaN;
    if (row === undefined || typeof row.admitted !== "boolean" || !Number.isSafeInteger(retryAfterMs) || retryAfterMs < 0) {
      throw new TypeError("TOTP_LOGIN_ADMIT_INVALID");
    }
    return Object.freeze({ admitted: row.admitted, retryAfterMs });
  }

  /** NV-04: after a committed TOTP success, clear the round's count; the escalation level and a live cooldown stay. */
  async clearTotpLoginLockout(input: Readonly<{ userId: string; factorId: string }>): Promise<void> {
    await this.pool.query("SELECT identity.totp_login_clear($1,$2)", [input.userId, input.factorId]);
  }

  async readRecoveryCodeForLogin(challengeTokenHash: string, slot: number): Promise<Readonly<{
    challenge: LoginChallengeRecord;
    recoveryCodeId: string;
    codeHash: string;
    codeSlot: number;
  }> | null> {
    return crossAccount("X18a", async () => {
      const challenge = await this.readLoginChallenge(challengeTokenHash);
      if (challenge === null) return null;
      const result = await this.pool.query<{
        recovery_code_id: string;
        code_hash: string;
        code_slot: number;
      }>(`
        SELECT recovery_code_id,code_hash,code_slot
        FROM identity.recovery_code
        WHERE user_id=$1 AND code_slot=$2 AND consumed_at IS NULL AND revoked_at IS NULL
      `, [challenge.userId, slot]);
      const row = result.rows[0];
      return row === undefined ? null : Object.freeze({
        challenge,
        recoveryCodeId: row.recovery_code_id,
        codeHash: row.code_hash,
        codeSlot: Number(row.code_slot)
      });
    });
  }

  async completeRecoveryLogin(input: Readonly<{
    challenge: LoginChallengeRecord;
    recoveryCodeId: string;
    bindingHash: string;
    sessionId: string;
    sessionTokenHash: string;
    csrfTokenHash: string;
    sessionBindingContext: Readonly<Record<string, string>>;
    occurredAt: Date;
    idleExpiresAt: Date;
    absoluteExpiresAt: Date;
    source: AuthSourceContext;
    admittedProviders?:readonly string[];
    browserHash?:string;
    recoveryCodeHash?:string;
  }>): Promise<boolean> {
    const prepared = await this.prepareAuditContext(input.source, "login");
    // C07.5 (R-11, R-14, D-56): both branches write a RECOVERY_CODE_USED row, so the request's mail language is set in the
    // same transaction, on the same connection, before the audit attempt is begun and the write runs.
    return withMailLocale(this.pool, input.source.mailLocale ?? "en", async (client) => {
      await client.query("SELECT identity.begin_runtime_audit_attempt()");
      if(input.challenge.firstStep==='PROVIDER') {
        const p={userId:input.challenge.userId,ownerRef:input.challenge.ownerRef,passwordHash:input.challenge.passwordHash,
          challengeId:input.challenge.challengeId,challengeHash:input.challenge.challengeTokenHash,factorId:input.challenge.factorId,secretCiphertext:input.challenge.secretCiphertext,
          bindingHash:input.bindingHash,browserHash:input.browserHash,admittedProviders:input.admittedProviders,
          material:{sessionId:input.sessionId,sessionTokenHash:input.sessionTokenHash,csrfTokenHash:input.csrfTokenHash,sessionBindingContext:input.sessionBindingContext,idleExpiresAt:input.idleExpiresAt,absoluteExpiresAt:input.absoluteExpiresAt},
          recoveryCodeId:input.recoveryCodeId,recoveryCodeHash:input.recoveryCodeHash};
        return (await client.query('SELECT identity.complete_social_login_v2($1,$2) valid',[p,{ipArgon2id:prepared.ipArgon2id,userAgentArgon2id:prepared.userAgentArgon2id}])).rows[0]?.valid===true;
      }
      const result = await client.query<{ valid: boolean }>(`
        SELECT identity.complete_recovery_login_v2(
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17::jsonb
        ) AS valid
      `, [input.challenge.userId,input.challenge.ownerRef,input.challenge.passwordHash,
        input.challenge.factorId,input.challenge.challengeId,input.challenge.challengeTokenHash,
        input.bindingHash,input.recoveryCodeId,null,input.sessionId,
        input.sessionTokenHash,input.csrfTokenHash,JSON.stringify(input.sessionBindingContext),
        input.occurredAt,input.idleExpiresAt,input.absoluteExpiresAt,JSON.stringify({
          ipArgon2id: prepared.ipArgon2id,userAgentArgon2id: prepared.userAgentArgon2id
        })]);
      return result.rows[0]?.valid === true;
    });
  }

  /**
   * The session of a signed-in request (0231): its token's hash, not revoked, its idle and absolute ends ahead, the account
   * active and not held, checked on every request. The idle end slides forward and the last use moves at most once a minute:
   * a session used within the minute is answered from its stored row, without a lock or a write, so the many requests of one
   * page do not wait for one another. The browser's User-Agent line is not compared: it changes on its own (a phone's
   * "Desktop site", a browser update), and a session must not end for that.
   */
  async authenticateSession(input: Readonly<{
    tokenHash: string;
    occurredAt: Date;
    idleExpiresAt: Date;
  }>): Promise<SessionAuthenticationRecord | null> {
    assertCredentialHash(input.tokenHash);
    const result = await this.pool.query<{
      session_id: string; user_id: string; owner_ref: string; csrf_token_hash: string;
      created_at: Date; last_seen_at: Date; idle_expires_at: Date;
      absolute_expires_at: Date; last_mfa_at: Date;
    }>("SELECT * FROM identity.authenticate_session_t9_v3($1,$2,$3)", [
      input.tokenHash,input.occurredAt,input.idleExpiresAt
    ]);
    const row = result.rows[0];
    return row === undefined ? null : Object.freeze({
      sessionId: row.session_id,
      userId: row.user_id,
      ownerRef: row.owner_ref,
      csrfTokenHash: row.csrf_token_hash,
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at,
      idleExpiresAt: row.idle_expires_at,
      absoluteExpiresAt: row.absolute_expires_at,
      lastMfaAt: row.last_mfa_at
    });
  }

  /** The status page's session while the account waits to be deleted (0203): as authenticateSession, no User-Agent comparison. */
  async authenticateAccountErasureStatusSession(input: Readonly<{
    tokenHash: string;
    occurredAt: Date;
  }>): Promise<SessionAuthenticationRecord | null> {
    assertCredentialHash(input.tokenHash);
    const result=await this.pool.query<{
      session_id:string;user_id:string;owner_ref:string;csrf_token_hash:string;
      created_at:Date;last_seen_at:Date;idle_expires_at:Date;
      absolute_expires_at:Date;last_mfa_at:Date;
    }>(
      "SELECT * FROM identity.authenticate_account_erasure_status_session_v2($1,$2)",
      [input.tokenHash,input.occurredAt]
    );
    const row=result.rows[0];
    return row===undefined ? null : Object.freeze({
      sessionId:row.session_id,userId:row.user_id,ownerRef:row.owner_ref,
      csrfTokenHash:row.csrf_token_hash,createdAt:row.created_at,
      lastSeenAt:row.last_seen_at,idleExpiresAt:row.idle_expires_at,
      absoluteExpiresAt:row.absolute_expires_at,lastMfaAt:row.last_mfa_at
    });
  }

  async listActiveSessions(userId: string, occurredAt: Date): Promise<readonly SessionListRecord[]> {
    const result = await this.pool.query<{
      session_id: string; created_at: Date; last_seen_at: Date;
      idle_expires_at: Date; absolute_expires_at: Date; last_mfa_at: Date;
    }>(`
      SELECT session_id,created_at,last_seen_at,LEAST(idle_expires_at,absolute_expires_at,created_at+interval '720 hours') AS idle_expires_at,LEAST(absolute_expires_at,created_at+interval '720 hours') AS absolute_expires_at,last_mfa_at
      FROM identity.session
      WHERE user_id=$1 AND revoked_at IS NULL AND idle_expires_at>clock_timestamp() AND LEAST(absolute_expires_at,created_at+interval '720 hours')>clock_timestamp()
      ORDER BY last_seen_at DESC,session_id
    `, [userId]);
    return Object.freeze(result.rows.map((row) => Object.freeze({
      sessionId: row.session_id,
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at,
      idleExpiresAt: row.idle_expires_at,
      absoluteExpiresAt: row.absolute_expires_at,
      lastMfaAt: row.last_mfa_at
    })));
  }

  async revokeSession(input: Readonly<{
    userId: string;
    sessionId: string;
    occurredAt: Date;
    source: AuthSourceContext;
  }>): Promise<boolean> {
    const prepared = await this.prepareAuditContext(input.source);
    return this.transaction(async (client) => {
      const result = await client.query<{ valid: boolean }>(`
        SELECT identity.revoke_session_with_audit($1,$2,$3,$4::jsonb) AS valid
      `, [input.userId,input.sessionId,input.occurredAt,JSON.stringify({
        ipArgon2id: prepared.ipArgon2id,userAgentArgon2id: prepared.userAgentArgon2id
      })]);
      return result.rows[0]?.valid === true;
    });
  }

  async revokeAllSessions(input: Readonly<{
    userId: string;
    initiatingSessionId: string;
    occurredAt: Date;
    source: AuthSourceContext;
  }>): Promise<number> {
    const prepared = await this.prepareAuditContext(input.source);
    return this.transaction(async (client) => {
      const result = await client.query<{ count: number }>(`
        SELECT identity.revoke_all_sessions_with_audit($1,$2,$3,$4::jsonb) AS count
      `, [input.userId,input.initiatingSessionId,input.occurredAt,JSON.stringify({
        ipArgon2id: prepared.ipArgon2id,userAgentArgon2id: prepared.userAgentArgon2id
      })]);
      return Number(result.rows[0]?.count ?? 0);
    });
  }

  /** The account's age record: "required" until the one-time check has been answered. */
  async readAgeCheckOutcome(userId: string): Promise<"required" | "passed" | "refused"> {
    const result = await this.pool.query<{ outcome: "required" | "passed" | "refused" }>(
      "SELECT identity.read_age_check_outcome($1) AS outcome",
      [userId]
    );
    const outcome = result.rows[0]?.outcome;
    if (outcome !== "required" && outcome !== "passed" && outcome !== "refused") {
      throw new Error("AGE_CHECK_OUTCOME_INVALID");
    }
    return outcome;
  }

  /**
   * Records the one-time age check of an existing account from a session it owns. A refusal
   * revokes every session of the account and freezes it, in the same transaction.
   */
  async confirmAccountAge(input: Readonly<{
    userId: string;
    sessionId: string;
    passed: boolean;
    minAgeApplied: number;
    countryCode: string | null;
    ruleVersion: string;
    occurredAt: Date;
    source: AuthSourceContext;
  }>): Promise<"passed" | "refused" | "SESSION_NOT_FOUND"> {
    const prepared = await this.prepareAuditContext(input.source);
    return this.transaction(async (client) => {
      const result = await client.query<{ outcome: "passed" | "refused" | "SESSION_NOT_FOUND" }>(`
        SELECT identity.confirm_account_age_with_audit($1,$2,$3,$4::smallint,$5,$6,$7,$8::jsonb) AS outcome
      `, [input.userId, input.sessionId, input.passed, input.minAgeApplied, input.countryCode,
        input.ruleVersion, input.occurredAt, JSON.stringify({
          ipArgon2id: prepared.ipArgon2id, userAgentArgon2id: prepared.userAgentArgon2id
        })]);
      const outcome = result.rows[0]?.outcome;
      if (outcome !== "passed" && outcome !== "refused" && outcome !== "SESSION_NOT_FOUND") {
        throw new Error("AGE_CHECK_OUTCOME_INVALID");
      }
      return outcome;
    });
  }

  /** Sensitive-data consent: true once the account has agreed (it starts no debate before). */
  async readSensitiveDataConsent(userId: string): Promise<boolean> {
    const result = await this.pool.query<{ given: boolean }>(
      "SELECT identity.read_sensitive_data_consent($1) AS given",
      [userId]
    );
    const given = result.rows[0]?.given;
    if (typeof given !== "boolean") throw new Error("SENSITIVE_DATA_CONSENT_READ_INVALID");
    return given;
  }

  /** Records the consent from a live session the account owns; the first agreement stands. */
  async recordSensitiveDataConsent(input: Readonly<{
    userId: string;
    sessionId: string;
    noticeVersion: string;
    locale: string;
    occurredAt: Date;
  }>): Promise<"given" | "SESSION_NOT_FOUND"> {
    const result = await this.pool.query<{ outcome: "given" | "SESSION_NOT_FOUND" }>(
      "SELECT identity.record_sensitive_data_consent($1,$2,$3,$4,$5) AS outcome",
      [input.userId, input.sessionId, input.noticeVersion, input.locale, input.occurredAt]
    );
    const outcome = result.rows[0]?.outcome;
    if (outcome !== "given" && outcome !== "SESSION_NOT_FOUND") {
      throw new Error("SENSITIVE_DATA_CONSENT_OUTCOME_INVALID");
    }
    return outcome;
  }

  async readStepUpIdentity(userId: string): Promise<LoginIdentityRecord | null> {
    const result = await this.pool.query<{
      user_id: string; owner_ref: string; audit_token: string; password_hash: string;
      mfa_factor_id: string; secret_ciphertext: CryptoEnvelope; last_accepted_step: string | number | null;
    }>(`
      SELECT u.user_id,u.owner_ref,u.audit_token,u.password_hash,f.mfa_factor_id,
        f.secret_ciphertext,f.last_accepted_step
      FROM identity."user" u
      JOIN LATERAL (
        SELECT mfa_factor_id,secret_ciphertext,last_accepted_step
        FROM identity.mfa_factor
        WHERE user_id=u.user_id AND factor_type='totp' AND state='active'
        ORDER BY created_at DESC,mfa_factor_id DESC LIMIT 1
      ) f ON true
      WHERE u.user_id=$1 AND u.state='active' AND NOT identity.read_account_security_hold(u.user_id)
    `, [userId]);
    const row = result.rows[0];
    return row === undefined ? null : Object.freeze({
      userId: row.user_id, ownerRef: row.owner_ref,
      auditToken: row.audit_token, passwordHash: row.password_hash,
      factorId: row.mfa_factor_id, secretCiphertext: row.secret_ciphertext,
      lastAcceptedStep: row.last_accepted_step === null ? null : Number(row.last_accepted_step)
    });
  }

  async rotateAfterStepUp(input: Readonly<{
    identity: LoginIdentityRecord;
    currentSessionId: string;
    currentTokenHash: string;
    acceptedStep: number;
    replacementTokenHash: string;
    replacementCsrfHash: string;
    bindingContext: Readonly<Record<string, string>>;
    occurredAt: Date;
    idleExpiresAt: Date;
    source: AuthSourceContext;
    grant?: Readonly<{
      grantId: string;
      grantTokenHash: string;
      action: "PUBLISH" | "UNPUBLISH" | "DELETE_PRIVATE_DEBATE";
      targetRunId: string;
      expiresAt: Date;
    }> | Readonly<{
      grantId: string;
      grantTokenHash: string;
      action: "DELETE_ACCOUNT" | "CHANGE_EMAIL" | "WITHDRAW_SUBSCRIPTION" | "READ_PHONE_PROFILE" | "CHANGE_PHONE_PROFILE" | "CHANGE_RECOVERY_EMAIL" | "ADD_PASSKEY" | "ADD_TOTP" | "REGENERATE_RECOVERY_CODES" | "EXPORT_DATA" | "REMOVE_AUTH_METHOD" | "LINK_PROVIDER" | "UNLINK_PROVIDER" | "ENABLE_EMAIL_CODES" | "TRUST_PASSKEY";
      targetFactorId?:string; targetProvider?:"google"|"apple"|"facebook"|"x";
      expiresAt: Date;
    }>;
  }>): Promise<boolean> {
    if (input.grant !== undefined) assertCredentialHash(input.grant.grantTokenHash);
    const prepared = await this.prepareAuditContext(input.source);
    return this.transaction(async (client) => {
      // 0200: the permission to switch emailed codes back on is kept in its own table, beside the step-up grants.
      if(input.grant!==undefined && input.grant.action==="ENABLE_EMAIL_CODES") {
        const result=await client.query<{valid:boolean}>('SELECT identity.rotate_email_codes_step_up($1,$2) AS valid', [{
          userId:input.identity.userId,ownerRef:input.identity.ownerRef,passwordHash:input.identity.passwordHash,factorId:input.identity.factorId,acceptedStep:input.acceptedStep,
          sessionId:input.currentSessionId,tokenHash:input.currentTokenHash,replacementTokenHash:input.replacementTokenHash,replacementCsrfHash:input.replacementCsrfHash,bindingContext:input.bindingContext,idleExpiresAt:input.idleExpiresAt,
          grantHash:input.grant.grantTokenHash
        },JSON.stringify({ipArgon2id:prepared.ipArgon2id,userAgentArgon2id:prepared.userAgentArgon2id})]);
        return result.rows[0]?.valid===true;
      }
      // 0201: the permission to say "It was me" for one new passkey is kept in its own table too.
      if(input.grant!==undefined && input.grant.action==="TRUST_PASSKEY" && "targetFactorId" in input.grant) {
        const result=await client.query<{valid:boolean}>('SELECT identity.rotate_passkey_trust_step_up($1,$2) AS valid', [{
          userId:input.identity.userId,ownerRef:input.identity.ownerRef,passwordHash:input.identity.passwordHash,factorId:input.identity.factorId,acceptedStep:input.acceptedStep,
          sessionId:input.currentSessionId,tokenHash:input.currentTokenHash,replacementTokenHash:input.replacementTokenHash,replacementCsrfHash:input.replacementCsrfHash,bindingContext:input.bindingContext,idleExpiresAt:input.idleExpiresAt,
          grantHash:input.grant.grantTokenHash,targetFactorId:input.grant.targetFactorId
        },JSON.stringify({ipArgon2id:prepared.ipArgon2id,userAgentArgon2id:prepared.userAgentArgon2id})]);
        return result.rows[0]?.valid===true;
      }
      if(input.grant!==undefined && ["REMOVE_AUTH_METHOD","REGENERATE_RECOVERY_CODES","LINK_PROVIDER","UNLINK_PROVIDER"].includes(input.grant.action)) {
        const g=input.grant;
        const result=await client.query<{valid:boolean}>('SELECT identity.rotate_consumer_totp_step_up($1,$2) AS valid', [{
          userId:input.identity.userId,ownerRef:input.identity.ownerRef,passwordHash:input.identity.passwordHash,factorId:input.identity.factorId,acceptedStep:input.acceptedStep,
          sessionId:input.currentSessionId,tokenHash:input.currentTokenHash,replacementTokenHash:input.replacementTokenHash,replacementCsrfHash:input.replacementCsrfHash,bindingContext:input.bindingContext,idleExpiresAt:input.idleExpiresAt,
          grantHash:g.grantTokenHash,expiresAt:g.expiresAt,authorization:{action:g.action,...('targetFactorId' in g?{target_factor_id:g.targetFactorId}:{}),...('targetProvider' in g?{target_provider:g.targetProvider}:{})}
        },JSON.stringify({ipArgon2id:prepared.ipArgon2id,userAgentArgon2id:prepared.userAgentArgon2id})]);
        return result.rows[0]?.valid===true;
      }
      const rotated = await client.query<{ valid: boolean }>(`
        SELECT identity.rotate_session_after_step_up_with_audit(
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,$17::jsonb
        ) AS valid
      `, [
        input.identity.userId,
        input.identity.ownerRef,
        input.identity.passwordHash,
        input.identity.factorId,
        input.acceptedStep,
        input.currentSessionId,
        input.currentTokenHash,
        input.replacementTokenHash,
        input.replacementCsrfHash,
        JSON.stringify(input.bindingContext),
        input.idleExpiresAt,
        input.grant?.grantId ?? null,
        input.grant?.grantTokenHash ?? null,
        input.grant?.action ?? null,
        input.grant !== undefined && "targetRunId" in input.grant
          ? input.grant.targetRunId : null,
        input.grant?.expiresAt ?? null,
        JSON.stringify({ ipArgon2id: prepared.ipArgon2id,
          userAgentArgon2id: prepared.userAgentArgon2id })
      ]);
      return rotated.rows[0]?.valid === true;
    });
  }
}
