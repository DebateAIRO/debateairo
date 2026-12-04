import type { Pool } from "pg";
import type { AuditContextHasher } from "@debateai/crypto";
import type { AuthSourceContext } from "./identity.js";
import { ProfileTransactions, type ProfileSession } from "./account-profile.js";
import type { EmailCodeSessionMaterial } from "./email-sign-in-code.js";

/**
 * Remember this device (migration 0208), through its definers only, on the API's authorization pool. A remembered browser
 * holds a device token in its own cookie; only the token's keyed hash reaches the database. The database decides every
 * refusal and every limit (30 days, 10 per account, only right after a password and an authenticator or emailed code).
 */
export type RememberDeviceResult =
  | Readonly<{ status: "REMEMBERED"; expiresAt: string }>
  | Readonly<{ status: "INVALID" }>;
export type RememberedDeviceLoginResult =
  | Readonly<{ status: "SIGNED_IN"; userId: string; ownerRef: string; sessionId: string }>
  | Readonly<{ status: "INVALID" }>;
/** Why every remembered device of an account is forgotten: from Settings, or before every session is signed out. */
export type ForgetRememberedDevicesReason = "FORGOTTEN" | "SIGNED_OUT_EVERYWHERE";

const HASH = /^sha256:[0-9a-f]{64}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const refused = (error: unknown): boolean =>
  typeof error === "object" && error !== null && /^(?:REMEMBERED_DEVICE_INVALID|CONSUMER_SECURITY_INVALID)$/u.test(String((error as { message?: unknown }).message ?? ""));

export class PostgresRememberedDeviceRepository {
  private readonly transactions: ProfileTransactions;
  constructor(private readonly pool: Pool, audit: AuditContextHasher) { this.transactions = new ProfileTransactions(pool, audit); }

  /**
   * Remembers this browser for the session just signed in (by its id and token hash). `replacesTokenHash`: the browser's
   * earlier device token's hash, which is forgotten if it is this account's. INVALID with nothing written otherwise.
   */
  async remember(input: Readonly<{ sessionId: string; tokenHash: string; deviceId: string; deviceTokenHash: string; replacesTokenHash: string | null }>,
    source: AuthSourceContext): Promise<RememberDeviceResult> {
    if (!UUID.test(input.sessionId) || !UUID.test(input.deviceId) || !HASH.test(input.tokenHash) || !HASH.test(input.deviceTokenHash)
      || (input.replacesTokenHash !== null && !HASH.test(input.replacesTokenHash))) return Object.freeze({ status: "INVALID" as const });
    return await this.transactions.audited(source, async (client, context) =>
      (await client.query<{ value: RememberDeviceResult }>("SELECT identity.remember_device($1,$2) AS value", [input, context])).rows[0]!.value, "login");
  }

  /**
   * Finishes a password sign-in on a remembered browser: spends the sign-in and makes the session in one transaction, with
   * its sign-in step (the second step the device was remembered with). INVALID with nothing written otherwise; the sign-in
   * then goes on to its second step.
   */
  async completeLogin(input: Readonly<{ challengeHash: string; bindingHash: string; deviceTokenHash: string; material: EmailCodeSessionMaterial }>,
    source: AuthSourceContext): Promise<RememberedDeviceLoginResult> {
    if (!HASH.test(input.challengeHash) || !HASH.test(input.bindingHash) || !HASH.test(input.deviceTokenHash)) return Object.freeze({ status: "INVALID" as const });
    try {
      return await this.transactions.audited(source, async (client, context) =>
        (await client.query<{ value: RememberedDeviceLoginResult }>("SELECT identity.complete_remembered_device_login($1,$2) AS value", [input, context])).rows[0]!.value, "login");
    } catch (error) {
      if (refused(error)) return Object.freeze({ status: "INVALID" as const });
      throw error;
    }
  }

  /** Forgets every remembered device of the signed-in account; how many there were. */
  async forget(session: ProfileSession, reason: ForgetRememberedDevicesReason, source: AuthSourceContext): Promise<number> {
    const value = await this.transactions.audited(source, async (client, context) =>
      (await client.query<{ value: { forgotten: unknown } }>("SELECT identity.forget_remembered_devices($1,$2) AS value", [{ ...session, reason }, context])).rows[0]!.value);
    if (typeof value.forgotten !== "number" || !Number.isSafeInteger(value.forgotten) || value.forgotten < 0) throw new TypeError("REMEMBERED_DEVICE_COUNT_INVALID");
    return value.forgotten;
  }

  /** How many devices the signed-in account has remembered and not yet ended; null when the session is not current. */
  async count(session: ProfileSession): Promise<number | null> {
    const value = (await this.pool.query<{ value: { remembered: unknown } | null }>("SELECT identity.read_remembered_devices($1) AS value", [session])).rows[0]?.value ?? null;
    if (value === null) return null;
    const remembered = Number(value.remembered);
    if (!Number.isSafeInteger(remembered) || remembered < 0) throw new TypeError("REMEMBERED_DEVICE_COUNT_INVALID");
    return remembered;
  }
}
