import type { Pool } from "pg";
import type { AuditContextHasher, CryptoEnvelope } from "@debateai/crypto";
import { TypedDomainError, type SecurityReceipt, type StaffContext, type StaffProof } from "@debateai/kernel";
import type { AuthSourceContext } from "./identity.js";
import { ProfileTransactions, type ProfileSession } from "./account-profile.js";
import type { StaffAlertIntent } from "./staff-access.js";

/**
 * Reading the AIs' work to help us improve (migration 0235), through its definers only.
 *  - `PostgresImproveSettingRepository` runs on the API's authorization pool: the signed-in person's own "Help us improve", on
 *    unless they turned it off, and whether Settings shows it. The database checks the session's current token on every call.
 *  - `PostgresAiWorkReadRepository` runs on the API's billing role: the team's doors. An opening is checked and written down (the
 *    opening's row, the staff audit row and its alert) before the sealed reply is handed back; the database holds no key and never
 *    opens it. The confirmation asks every check again after the API opened the seal. The Owner's list of who may read AI work,
 *    and the Owner's change of it under a key proof.
 * Nothing here logs, caches or keeps a reply.
 */

/** The person's setting: on or off, since when it is off, and whether Settings shows it. */
export type ImproveSettingState = Readonly<{ state: "on" | "off"; offSince: string | null; shown: boolean }>;
/** Why an opening was refused; nothing was opened and nothing written. */
export type AiWorkReadRefusal = "NOT_OFFERED" | "NOT_AI_WORK" | "ACCOUNT_CLOSED" | "CHANGED_HANDS" | "DEBATE_GONE" | "TURNED_OFF" | "EXPIRED";
/** What allowed an opening: asked on Free, a public debate's report call, or a paid-plan debate with the person's setting on. */
export type AiWorkBasis = "FREE" | "PUBLIC_REPORT" | "PAID";
/** The technical facts kept beside a reply: codes, ids, counts and times, never a word of the reply. */
export type AiWorkFacts = Readonly<{
  parseStatus: "PARSED" | "UNPARSED" | "PARSE_FAILED" | "SCHEMA_FAILED";
  failureClass: string | null; finishReason: string | null; limit: number | null; thinkingTokens: number | null; issues: readonly string[] | null;
  site: string | null; model: string | null; outcome: string | null; level: string | null; startedAt: string | null; finishedAt: string | null;
}>;
/** An opening the database allowed and wrote down: the debate's run and the sealed reply (or, for a reply stored before sealing, its text). */
export type AiWorkOpened = Readonly<{
  outcome: "OPEN"; basis: AiWorkBasis; runId: string; openedAt: string; sealed: CryptoEnvelope | null; plain: string | null; facts: AiWorkFacts;
}>;
export type AiWorkOpenResult = AiWorkOpened | Readonly<{ outcome: AiWorkReadRefusal }>;
/** One member on the Owner's list: since when they may read AI work, or null. */
export type AiWorkReaderMember = Readonly<{ staffId: string; pseudonym: string; since: string | null }>;

const REFUSALS: readonly AiWorkReadRefusal[] = ["NOT_OFFERED", "NOT_AI_WORK", "ACCOUNT_CLOSED", "CHANGED_HANDS", "DEBATE_GONE", "TURNED_OFF", "EXPIRED"];
const BASES: readonly string[] = ["FREE", "PUBLIC_REPORT", "PAID"];
const PARSE_STATUSES: readonly string[] = ["PARSED", "UNPARSED", "PARSE_FAILED", "SCHEMA_FAILED"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const invalid = (code: string): never => { throw new TypeError(code); };
const instant = (value: unknown, code: string): string | null => {
  if (value === null || value === undefined) return null;
  const at = new Date(value as string);
  return Number.isNaN(at.getTime()) ? invalid(code) : at.toISOString();
};
const text = (value: unknown, code: string): string | null => value === null || value === undefined ? null : typeof value === "string" ? value : invalid(code);
const whole = (value: unknown, code: string): number | null =>
  value === null || value === undefined ? null : typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid(code);

/** The database's state, held to its shape; anything else is the server's fault. */
export function improveSettingStateOf(value: unknown): ImproveSettingState {
  const row = value as Record<string, unknown> | null;
  if (row === null || typeof row !== "object" || (row.state !== "on" && row.state !== "off") || typeof row.shown !== "boolean") invalid("IMPROVE_SETTING_STATE_INVALID");
  const offSince = instant(row!.offSince, "IMPROVE_SETTING_STATE_INVALID");
  if ((row!.state === "off") !== (offSince !== null)) invalid("IMPROVE_SETTING_STATE_INVALID");
  return Object.freeze({ state: row!.state as "on" | "off", offSince, shown: row!.shown as boolean });
}

function factsOf(value: unknown): AiWorkFacts {
  const code = "AI_WORK_ANSWER_INVALID";
  const row = value as Record<string, unknown> | null;
  if (row === null || typeof row !== "object" || !PARSE_STATUSES.includes(row.parseStatus as string)) invalid(code);
  const issues = row!.issues ?? null;
  if (issues !== null && (!Array.isArray(issues) || !issues.every((entry) => typeof entry === "string"))) invalid(code);
  return Object.freeze({
    parseStatus: row!.parseStatus as AiWorkFacts["parseStatus"], failureClass: text(row!.failureClass, code), finishReason: text(row!.finishReason, code),
    limit: whole(row!.limit, code), thinkingTokens: whole(row!.thinkingTokens, code), issues: issues === null ? null : Object.freeze([...(issues as string[])]),
    site: text(row!.site, code), model: text(row!.model, code), outcome: text(row!.outcome, code), level: text(row!.level, code),
    startedAt: instant(row!.startedAt, code), finishedAt: instant(row!.finishedAt, code)
  });
}

export class PostgresImproveSettingRepository {
  private readonly transactions: ProfileTransactions;
  constructor(private readonly pool: Pool, audit: AuditContextHasher) { this.transactions = new ProfileTransactions(pool, audit); }

  /** The signed-in person's setting. */
  async read(session: ProfileSession): Promise<ImproveSettingState> {
    const result = await this.pool.query<{ value: unknown }>("SELECT identity.read_improve_setting($1) AS value", [session]);
    return improveSettingStateOf(result.rows[0]?.value);
  }

  /** Off, always. The state after. */
  async turnOff(session: ProfileSession, source: AuthSourceContext): Promise<ImproveSettingState> {
    return improveSettingStateOf(await this.transactions.audited(source, async (client, context) =>
      (await client.query<{ value: unknown }>("SELECT identity.turn_off_improve_setting($1,$2) AS value", [session, context])).rows[0]!.value));
  }

  /** Back on, by the person's own request, while the server offers the reading; the database refuses otherwise. The state after. */
  async turnOn(session: ProfileSession, offered: boolean, source: AuthSourceContext): Promise<ImproveSettingState> {
    return improveSettingStateOf(await this.transactions.audited(source, async (client, context) =>
      (await client.query<{ value: unknown }>("SELECT identity.turn_on_improve_setting($1,$2) AS value", [{ ...session, offered }, context])).rows[0]!.value));
  }
}

/** The Owner's change of who may read AI work: the member, which change, the operation, the proof and the alert. */
export type AiWorkReaderChange = Readonly<{
  actor: StaffContext; proof: StaffProof; intent: "AI_WORK_READER_GIVE" | "AI_WORK_READER_TAKE_BACK"; targetStaffId: string; operationId: string;
  alertIntent: StaffAlertIntent;
}>;

export class PostgresAiWorkReadRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  /**
   * One opening by the Owner or a reader: the database's checks, then the opening's row and the audit row with its alert, then the
   * sealed reply and its facts. A refusal writes nothing and hands back nothing sealed.
   */
  async open(input: Readonly<{ context: StaffContext; tokenHash: string; artifactId: string; operationId: string; alert: unknown; offered: boolean }>): Promise<AiWorkOpenResult> {
    if (!UUID.test(input.artifactId) || !UUID.test(input.operationId)) invalid("AI_WORK_INPUT_INVALID");
    const value = (await this.pool.query<{ opened: Record<string, unknown> }>(
      "SELECT staff.open_ai_work($1::jsonb,$2,$3::uuid,$4::uuid,$5::jsonb,$6) AS opened",
      [input.context, input.tokenHash, input.artifactId, input.operationId, input.alert === null ? null : JSON.stringify(input.alert), input.offered])).rows[0]?.opened;
    if (value === undefined || value === null) return invalid("AI_WORK_ANSWER_INVALID");
    if (REFUSALS.includes(value.outcome as AiWorkReadRefusal)) return Object.freeze({ outcome: value.outcome as AiWorkReadRefusal });
    const sealed = value.sealed ?? null;
    const plain = value.plain ?? null;
    const openedAt = instant(value.openedAt, "AI_WORK_ANSWER_INVALID");
    if (value.outcome !== "OPEN" || !BASES.includes(value.basis as string) || typeof value.runId !== "string" || !UUID.test(value.runId) || openedAt === null
      || (sealed === null) === (plain === null) || (plain !== null && typeof plain !== "string") || (sealed !== null && typeof sealed !== "object")) invalid("AI_WORK_ANSWER_INVALID");
    return Object.freeze({ outcome: "OPEN", basis: value.basis as AiWorkBasis, runId: value.runId as string, openedAt: openedAt!,
      sealed: sealed as CryptoEnvelope | null, plain: plain as string | null, facts: factsOf(value.facts) });
  }

  /** After the seal was opened, every check asked again: OPEN, or why the reply must not be shown. */
  async confirm(input: Readonly<{ context: StaffContext; tokenHash: string; operationId: string; offered: boolean }>): Promise<"OPEN" | AiWorkReadRefusal> {
    const value = (await this.pool.query<{ confirmed: { outcome?: unknown } }>("SELECT staff.confirm_ai_work($1::jsonb,$2,$3::uuid,$4) AS confirmed",
      [input.context, input.tokenHash, input.operationId, input.offered])).rows[0]?.confirmed?.outcome;
    if (value === "OPEN" || REFUSALS.includes(value as AiWorkReadRefusal)) return value as "OPEN" | AiWorkReadRefusal;
    return invalid("AI_WORK_ANSWER_INVALID");
  }

  /** The Owner's list: every active member but the Owner, with since when they may read AI work. */
  async readReaders(context: StaffContext, tokenHash: string): Promise<readonly AiWorkReaderMember[]> {
    const value = (await this.pool.query<{ value: { members?: unknown } | null }>("SELECT staff.read_ai_work_readers($1::jsonb,$2) AS value", [context, tokenHash])).rows[0]?.value;
    const members = value?.members;
    if (!Array.isArray(members)) return invalid("AI_WORK_READERS_INVALID");
    return Object.freeze(members.map((member: Record<string, unknown>) => {
      if (member === null || typeof member !== "object" || typeof member.staff_id !== "string" || !UUID.test(member.staff_id)
        || typeof member.pseudonym !== "string") return invalid("AI_WORK_READERS_INVALID");
      return Object.freeze({ staffId: member.staff_id, pseudonym: member.pseudonym, since: instant(member.since, "AI_WORK_READERS_INVALID") });
    }));
  }

  /** The Owner's one door. Its refusals keep their own messages (STAFF_PROOF_INVALID, AI_WORK_READER_ALREADY, ...). */
  async change(input: AiWorkReaderChange): Promise<SecurityReceipt> {
    const command = { intent: input.intent, targetId: input.targetStaffId, operationId: input.operationId };
    const value = (await this.pool.query<{ value: { operationId?: unknown; outcome?: unknown; recordedAt?: unknown } | null }>(
      "SELECT staff.change_ai_work_reader($1::jsonb,$2::uuid,$3::jsonb,$4::jsonb,$5::jsonb) AS value",
      [input.actor, input.proof.proofId, input.proof.binding, command, input.alertIntent])).rows[0]?.value;
    const refusal = () => new TypedDomainError("AI_WORK_READER_UNAVAILABLE", "The change of who may read AI work could not be recorded");
    if (value === null || value === undefined || value.operationId !== input.operationId || value.outcome !== "COMPLETED") throw refusal();
    const recordedAt = new Date(typeof value.recordedAt === "string" ? value.recordedAt : Number.NaN);
    if (!Number.isFinite(recordedAt.getTime())) throw refusal();
    return Object.freeze({ operationId: input.operationId, outcome: "COMPLETED", recordedAt });
  }
}
