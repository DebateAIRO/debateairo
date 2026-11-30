import type { Pool } from "pg";
import type { AuditContextHasher, CryptoEnvelope } from "@debateai/crypto";
import type { AuthSourceContext } from "./identity.js";
import { ProfileTransactions, type ProfileSession } from "./account-profile.js";

/**
 * Sign in with an emailed code (migration 0200), through its definers only.
 *  - `PostgresEmailSignInRepository` runs on the API's authorization pool: the code steps of a person who typed the right
 *    password (no session yet), and the switch of a signed-in person. The database decides every limit and refusal.
 *  - `PostgresEmailSignInMailRepository` is the cross-account marker's, called outside any request (the API's timer and
 *    the trigger after a code is asked for): it leases one mail, settles it, and sweeps what is no longer needed.
 * No code leaves here but as its keyed hash or sealed under the account's own key.
 */
export type EmailCodeChallenge = Readonly<{ userId: string; challengeId: string; auditToken: string }>;
export type EmailCodeRequestResult =
  | Readonly<{ status: "SENT"; expiresAt: string; resendAfter: string | null }>
  | Readonly<{ status: "LIMITED" }>
  | Readonly<{ status: "INVALID" }>;
export type EmailCodeLoginResult =
  | Readonly<{ status: "SIGNED_IN"; userId: string; ownerRef: string; sessionId: string }>
  | Readonly<{ status: "WRONG" | "TOO_MANY_TRIES" | "INVALID" }>;
/** Whether an account may sign in with an emailed code: on, switched off, or never offered (no password, staff). */
export type EmailCodeState = "on" | "off" | "not_offered";
export type EmailCodeSessionMaterial = Readonly<{
  sessionId: string; sessionTokenHash: string; csrfTokenHash: string;
  sessionBindingContext: Readonly<Record<string, string>>; idleExpiresAt: Date; absoluteExpiresAt: Date;
}>;

const HASH = /^sha256:[0-9a-f]{64}$/u;
const HEX32 = /^[0-9a-f]{64}$/u;
const STATES: readonly EmailCodeState[] = ["on", "off", "not_offered"];
const refused = (error: unknown): boolean =>
  typeof error === "object" && error !== null && /^(?:EMAIL_CODE_INVALID|CONSUMER_SECURITY_INVALID)$/u.test(String((error as { message?: unknown }).message ?? ""));

export class PostgresEmailSignInRepository {
  private readonly transactions: ProfileTransactions;
  constructor(private readonly pool: Pool, audit: AuditContextHasher) { this.transactions = new ProfileTransactions(pool, audit); }

  /** The sign-in a code may finish: a live password sign-in bound to this browser, of an account with emailed codes on; null otherwise. */
  async readChallenge(challengeHash: string, bindingHash: string): Promise<EmailCodeChallenge | null> {
    if (!HASH.test(challengeHash) || !HASH.test(bindingHash)) return null;
    const result = await this.pool.query<{ value: EmailCodeChallenge | null }>("SELECT identity.read_email_code_challenge($1) AS value", [{ challengeHash, bindingHash }]);
    return result.rows[0]?.value ?? null;
  }

  /**
   * Records a new code (its keyed hash) and queues its mail (the code sealed under the account's key). SENT with when the
   * code ends and when another may be asked for (null: no more for this sign-in), LIMITED by one of the database's limits,
   * INVALID when the sign-in may not have a code; nothing is written then.
   */
  async requestCode(input: Readonly<{ challengeHash: string; bindingHash: string; codeId: string; mailId: string; codeHash: string; envelope: CryptoEnvelope }>,
    source: AuthSourceContext): Promise<EmailCodeRequestResult> {
    if (!HEX32.test(input.codeHash)) throw new TypeError("EMAIL_CODE_HASH_INVALID");
    try {
      return await this.transactions.audited(source, async (client, context) =>
        (await client.query<{ value: EmailCodeRequestResult }>("SELECT identity.request_email_sign_in_code($1,$2) AS value", [input, context])).rows[0]!.value);
    } catch (error) {
      if (refused(error)) return Object.freeze({ status: "INVALID" as const });
      throw error;
    }
  }

  /**
   * Counts the try, compares the code's keyed hash and, when it matches, spends the code and the sign-in and makes the
   * session in one transaction, with its sign-in step (EMAIL_CODE) and the "new sign-in" notices. A wrong try is kept.
   */
  async completeLogin(input: Readonly<{ challengeHash: string; bindingHash: string; codeHash: string; material: EmailCodeSessionMaterial }>,
    source: AuthSourceContext): Promise<EmailCodeLoginResult> {
    if (!HEX32.test(input.codeHash)) throw new TypeError("EMAIL_CODE_HASH_INVALID");
    try {
      return await this.transactions.audited(source, async (client, context) =>
        (await client.query<{ value: EmailCodeLoginResult }>("SELECT identity.complete_email_code_login($1,$2) AS value", [input, context])).rows[0]!.value, "login");
    } catch (error) {
      if (refused(error)) return Object.freeze({ status: "INVALID" as const });
      throw error;
    }
  }

  /** Emailed codes off for the signed-in account; any code not yet used stops working. The state after. */
  async switchOff(session: ProfileSession, source: AuthSourceContext): Promise<EmailCodeState> {
    return this.state(await this.transactions.audited(source, async (client, context) =>
      (await client.query<{ value: { emailCodes: unknown } }>("SELECT identity.switch_off_email_codes($1,$2) AS value", [session, context])).rows[0]!.value.emailCodes));
  }

  /** Emailed codes on again, spending the session's single-use ENABLE_EMAIL_CODES permission. The state after. */
  async switchOn(session: ProfileSession, grantHash: string, source: AuthSourceContext): Promise<EmailCodeState> {
    if (!HASH.test(grantHash)) throw new TypeError("EMAIL_CODE_GRANT_INVALID");
    return this.state(await this.transactions.audited(source, async (client, context) =>
      (await client.query<{ value: { emailCodes: unknown } }>("SELECT identity.switch_on_email_codes($1,$2) AS value", [{ ...session, grantHash }, context])).rows[0]!.value.emailCodes));
  }

  private state(value: unknown): EmailCodeState {
    if (!STATES.includes(value as EmailCodeState)) throw new TypeError("EMAIL_CODE_STATE_INVALID");
    return value as EmailCodeState;
  }
}

/** One leased mail: the code to the sign-in address, or the "new sign-in" notice to one verified address. */
export type EmailSignInMailClaim = Readonly<{
  mailId: string; leaseId: string; userId: string; kind: "CODE" | "NEW_SIGN_IN"; codeId: string | null; channelId: string;
  channelType: "email" | "recovery_email"; addressCiphertext: CryptoEnvelope; payload: CryptoEnvelope | null;
  happenedAt: string; expiresAt: string | null; mailLocale: string;
}>;

/** The mail worker's three steps (the cross-account marker; the API's system login outside any request). */
export class PostgresEmailSignInMailRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  /** The next mail to send, leased for `leaseMs`, or null. Mails that can no longer be sent are given up on the way. */
  async claim(leaseMs: number): Promise<EmailSignInMailClaim | null> {
    const value = (await this.pool.query<{ value: (Omit<EmailSignInMailClaim, "mailLocale"> & { mail_locale: string }) | null }>(
      "SELECT identity.claim_email_sign_in_mail($1::integer) AS value", [leaseMs])).rows[0]?.value ?? null;
    if (value === null) return null;
    const { mail_locale: mailLocale, ...rest } = value;
    return Object.freeze({ ...rest, mailLocale });
  }

  /** Sent, or to be tried again after `retryMs`, or given up once `max` tries are spent. False when the lease was no longer live. */
  async finish(claim: Pick<EmailSignInMailClaim, "mailId" | "leaseId">, sent: boolean, retryMs: number, max: number): Promise<boolean> {
    return (await this.pool.query<{ value: boolean }>("SELECT identity.finish_email_sign_in_mail($1,$2,$3,$4,$5) AS value",
      [claim.mailId, claim.leaseId, sent, retryMs, max])).rows[0]?.value === true;
  }

  /** Erases the sealed copy of codes no longer usable and removes rows past their 24 hours. How many rows it removed. */
  async prune(batch: number): Promise<number> {
    return Number((await this.pool.query<{ value: number }>("SELECT identity.prune_email_sign_in($1::integer) AS value", [batch])).rows[0]?.value ?? 0);
  }
}
