import type { Pool } from "pg";
import type { AuditContextHasher, CryptoEnvelope } from "@debateai/crypto";
import type { StaffContext } from "@debateai/kernel";
import type { AuthSourceContext } from "./identity.js";
import { ProfileTransactions, type ProfileSession } from "./account-profile.js";

/**
 * Reading a problem reply with the person's consent (migration 0235), through its definers only.
 *  - `PostgresReplyReadingRepository` runs on the API's authorization pool: the signed-in person's own "Help us fix problems"
 *    setting, off unless they turn it on, and how many times the team opened a reply of their debates. The database checks the
 *    session's current token on every call.
 *  - `PostgresReplyReadRepository` runs on the API's billing role: the Owner's two doors behind TEAM_GRANT. An opening is checked and
 *    written down (the person's record, the staff audit row and its alert) before the sealed reply is handed back; the database holds
 *    no key and never opens it. The confirmation asks every check again after the API opened the seal.
 * Nothing here logs, caches or keeps a reply.
 */

/** The person's switch and the count of openings of their debates' replies. */
export type ReplyReadingState = Readonly<{ state: "on" | "off"; onSince: string | null; reads: number; lastReadAt: string | null }>;
/** Why an opening was refused; nothing was opened and nothing written. */
export type ReplyReadRefusal = "NOT_OFFERED" | "NOT_A_PROBLEM" | "NOT_THEIRS" | "ACCOUNT_CLOSED" | "NOT_ALLOWED" | "DEBATE_GONE";
/** An opening the database allowed and wrote down: the debate's run and the sealed reply (or, for a reply stored before sealing, its text). */
export type ReplyReadOpened = Readonly<{
  outcome: "OPEN"; runId: string; readAt: string; sealed: CryptoEnvelope | null; plain: string | null;
  parseStatus: "PARSED" | "UNPARSED" | "PARSE_FAILED" | "SCHEMA_FAILED";
}>;
export type ReplyReadOpenResult = ReplyReadOpened | Readonly<{ outcome: ReplyReadRefusal }>;

const REFUSALS: readonly ReplyReadRefusal[] = ["NOT_OFFERED", "NOT_A_PROBLEM", "NOT_THEIRS", "ACCOUNT_CLOSED", "NOT_ALLOWED", "DEBATE_GONE"];
const PARSE_STATUSES: readonly string[] = ["PARSED", "UNPARSED", "PARSE_FAILED", "SCHEMA_FAILED"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const instant = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const at = new Date(value as string);
  if (Number.isNaN(at.getTime())) throw new TypeError("REPLY_READING_STATE_INVALID");
  return at.toISOString();
};

/** The database's state, held to its shape; anything else is the server's fault. */
export function replyReadingStateOf(value: unknown): ReplyReadingState {
  const row = value as Record<string, unknown> | null;
  if (row === null || typeof row !== "object" || (row.state !== "on" && row.state !== "off")
    || typeof row.reads !== "number" || !Number.isSafeInteger(row.reads) || row.reads < 0) throw new TypeError("REPLY_READING_STATE_INVALID");
  return Object.freeze({ state: row.state, onSince: row.state === "on" ? instant(row.onSince) : null, reads: row.reads, lastReadAt: instant(row.lastReadAt) });
}

export class PostgresReplyReadingRepository {
  private readonly transactions: ProfileTransactions;
  constructor(private readonly pool: Pool, audit: AuditContextHasher) { this.transactions = new ProfileTransactions(pool, audit); }

  /** The signed-in person's switch and count. */
  async read(session: ProfileSession): Promise<ReplyReadingState> {
    const result = await this.pool.query<{ value: unknown }>("SELECT identity.read_reply_reading($1) AS value", [session]);
    return replyReadingStateOf(result.rows[0]?.value);
  }

  /** On, by the person's own request, while the server offers the switch; the database refuses otherwise. The state after. */
  async switchOn(session: ProfileSession, offered: boolean, source: AuthSourceContext): Promise<ReplyReadingState> {
    return replyReadingStateOf(await this.transactions.audited(source, async (client, context) =>
      (await client.query<{ value: unknown }>("SELECT identity.switch_on_reply_reading($1,$2) AS value", [{ ...session, offered }, context])).rows[0]!.value));
  }

  /** Off, always. The state after. */
  async switchOff(session: ProfileSession, source: AuthSourceContext): Promise<ReplyReadingState> {
    return replyReadingStateOf(await this.transactions.audited(source, async (client, context) =>
      (await client.query<{ value: unknown }>("SELECT identity.switch_off_reply_reading($1,$2) AS value", [session, context])).rows[0]!.value));
  }
}

export class PostgresReplyReadRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  /**
   * One opening by the Owner: the database's checks, then the person's record and the audit row with its alert, then the sealed
   * reply. A refusal writes nothing and hands back nothing sealed.
   */
  async open(input: Readonly<{ context: StaffContext; tokenHash: string; artifactId: string; reason: string; operationId: string;
    alert: unknown; offered: boolean }>): Promise<ReplyReadOpenResult> {
    if (!UUID.test(input.artifactId) || !UUID.test(input.operationId)) throw new TypeError("REPLY_READ_INPUT_INVALID");
    const value = (await this.pool.query<{ opened: Record<string, unknown> }>(
      "SELECT staff.open_reply_read($1::jsonb,$2,$3::uuid,$4,$5::uuid,$6::jsonb,$7) AS opened",
      [input.context, input.tokenHash, input.artifactId, input.reason, input.operationId,
        input.alert === null ? null : JSON.stringify(input.alert), input.offered])).rows[0]?.opened;
    if (value === undefined || value === null) throw new TypeError("REPLY_READ_ANSWER_INVALID");
    if (REFUSALS.includes(value.outcome as ReplyReadRefusal)) return Object.freeze({ outcome: value.outcome as ReplyReadRefusal });
    const sealed = value.sealed ?? null;
    const plain = value.plain ?? null;
    if (value.outcome !== "OPEN" || typeof value.runId !== "string" || !UUID.test(value.runId) || instant(value.readAt) === null
      || !PARSE_STATUSES.includes(value.parseStatus as string) || (sealed === null) === (plain === null)
      || (plain !== null && typeof plain !== "string") || (sealed !== null && typeof sealed !== "object")) throw new TypeError("REPLY_READ_ANSWER_INVALID");
    return Object.freeze({ outcome: "OPEN", runId: value.runId, readAt: instant(value.readAt)!, sealed: sealed as CryptoEnvelope | null,
      plain: plain as string | null, parseStatus: value.parseStatus as ReplyReadOpened["parseStatus"] });
  }

  /** After the seal was opened, every check asked again: OPEN, or why the reply must not be shown. */
  async confirm(input: Readonly<{ context: StaffContext; tokenHash: string; operationId: string; offered: boolean }>): Promise<"OPEN" | ReplyReadRefusal> {
    const value = (await this.pool.query<{ confirmed: { outcome?: unknown } }>("SELECT staff.confirm_reply_read($1::jsonb,$2,$3::uuid,$4) AS confirmed",
      [input.context, input.tokenHash, input.operationId, input.offered])).rows[0]?.confirmed?.outcome;
    if (value === "OPEN" || REFUSALS.includes(value as ReplyReadRefusal)) return value as "OPEN" | ReplyReadRefusal;
    throw new TypeError("REPLY_READ_ANSWER_INVALID");
  }
}
