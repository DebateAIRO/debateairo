import type { Pool } from "pg";
import { TypedDomainError, type SecurityReceipt, type StaffContext, type StaffProof } from "@debateai/kernel";
import type { StaffAlertIntent } from "./staff-access.js";

/**
 * Reading the help chat's saved conversations on the Team page (migration 0252), through its staff doors only, on the API's
 * billing role (as the AI work's doors). The list holds no words. An opening is checked and written in the staff audit trail before
 * the database hands back the sealed turns and the conversation's wrapped key; the database holds no usable key and never opens
 * them: the API does, under the support master key. The confirmation asks again after the API opened them. The Owner's list of
 * who may read help chats, and the Owner's change of it under a key proof.
 * Nothing here logs, caches or keeps a word of a conversation.
 */

/** One conversation on the list: no text, no key. */
export type HelpChatListedRow = Readonly<{
  id: string; reference: string; startedAt: string; lastMessageAt: string; language: string; signedIn: boolean; turns: number;
}>;
/** One page of the list; `nextBefore` is the database's own instant, passed back as it came (null on the last page). */
export type HelpChatListPage = Readonly<{ conversations: readonly HelpChatListedRow[]; nextBefore: string | null }>;
/** One sealed turn as 0252's door hands it out: the ciphertext as hex, never opened here. */
export type HelpChatSealedTurnRow = Readonly<{
  turn_id: string; seq: number; role: "person" | "helper"; outcome: string; at: string; content: string;
}>;
/** An opening the database allowed and wrote down: the conversation's facts, its wrapped key (hex) and its sealed turns. */
export type HelpChatOpened = Readonly<{
  outcome: "OPEN"; openedAt: string; id: string; reference: string; language: string; signedIn: boolean; startedAt: string;
  lastMessageAt: string; wrappedKey: string; turns: readonly HelpChatSealedTurnRow[];
}>;
export type HelpChatOpenResult = HelpChatOpened | Readonly<{ outcome: "NOT_FOUND" }>;
/** After the API opened the turns: still allowed (OPEN), deleted meanwhile (GONE), or the opening took too long (EXPIRED). */
export type HelpChatConfirmation = "OPEN" | "GONE" | "EXPIRED";
/** One member on the Owner's list: since when they may read help chats, or null. */
export type HelpChatReaderMember = Readonly<{ staffId: string; pseudonym: string; since: string | null }>;
/** The Owner's change of who may read help chats: the member, which change, the operation, the proof and the alert. */
export type HelpChatReaderChange = Readonly<{
  actor: StaffContext; proof: StaffProof; intent: "HELP_CHAT_READER_GIVE" | "HELP_CHAT_READER_TAKE_BACK"; targetStaffId: string;
  operationId: string; alertIntent: StaffAlertIntent;
}>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const REFERENCE = /^[0-9A-F]{8}$/u;
const LANGUAGE = /^[a-z]{2,3}$/u;
const OUTCOME = /^[A-Z][A-Z_]{1,39}$/u;
const HEX = /^(?:[0-9a-f]{2})+$/u;
/** A moment as PostgreSQL writes a timestamptz in JSON, kept byte for byte where it is a page's cursor. */
const DATABASE_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u;
const invalid = (code: string): never => { throw new TypeError(code); };
const instant = (value: unknown, code: string): string => {
  if (typeof value !== "string" || !DATABASE_INSTANT.test(value)) return invalid(code);
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? invalid(code) : at.toISOString();
};
const record = (value: unknown, code: string): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : invalid(code);
const count = (value: unknown, code: string, min: number): number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= 400 ? value : invalid(code);

/** The facts every row of the list and an opening share, held to their shape. */
function factsOf(row: Record<string, unknown>, code: string) {
  if (typeof row.id !== "string" || !UUID.test(row.id) || typeof row.reference !== "string" || !REFERENCE.test(row.reference)
    || row.reference !== row.id.slice(0, 8).toUpperCase() || typeof row.language !== "string" || !LANGUAGE.test(row.language)
    || typeof row.signed_in !== "boolean") invalid(code);
  return { id: row.id as string, reference: row.reference as string, language: row.language as string, signedIn: row.signed_in as boolean,
    startedAt: instant(row.started_at, code), lastMessageAt: instant(row.last_message_at, code) };
}

function sealedTurnOf(value: unknown): HelpChatSealedTurnRow {
  const code = "HELP_CHAT_ANSWER_INVALID";
  const turn = record(value, code);
  if (typeof turn.turn_id !== "string" || !UUID.test(turn.turn_id) || (turn.role !== "person" && turn.role !== "helper")
    || typeof turn.outcome !== "string" || !OUTCOME.test(turn.outcome) || typeof turn.content !== "string" || !HEX.test(turn.content)) invalid(code);
  return Object.freeze({ turn_id: turn.turn_id as string, seq: count(turn.seq, code, 1), role: turn.role as "person" | "helper",
    outcome: turn.outcome as string, at: instant(turn.at, code), content: turn.content as string });
}

/** The database's opening, held to its shape; anything else is the server's fault. */
export function helpChatOpenedOf(value: unknown): HelpChatOpenResult {
  const code = "HELP_CHAT_ANSWER_INVALID";
  const row = record(value, code);
  if (row.outcome === "NOT_FOUND") return Object.freeze({ outcome: "NOT_FOUND" });
  if (row.outcome !== "OPEN" || typeof row.wrapped_key !== "string" || !HEX.test(row.wrapped_key) || !Array.isArray(row.turns)) return invalid(code);
  const turns = Object.freeze((row.turns as unknown[]).map(sealedTurnOf));
  if (turns.some((turn, at) => turn.seq !== at + 1)) invalid(code);
  return Object.freeze({ outcome: "OPEN", openedAt: instant(row.openedAt, code), ...factsOf(row, code), wrappedKey: row.wrapped_key as string, turns });
}

/** The database's list, held to its shape; the cursor is kept as the database wrote it, so the next page starts exactly there. */
export function helpChatListOf(value: unknown): HelpChatListPage {
  const code = "HELP_CHAT_LIST_INVALID";
  const page = record(value, code);
  if (!Array.isArray(page.conversations)) return invalid(code);
  const next = page.next_before ?? null;
  if (next !== null && (typeof next !== "string" || !DATABASE_INSTANT.test(next) || Number.isNaN(new Date(next).getTime()))) invalid(code);
  return Object.freeze({
    conversations: Object.freeze((page.conversations as unknown[]).map((item) => {
      const row = record(item, code);
      return Object.freeze({ ...factsOf(row, code), turns: count(row.turns, code, 0) });
    })),
    nextBefore: next as string | null
  });
}

export class PostgresHelpChatReadRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  /** The list, for the Owner or a reader: newest last message first, before `before`, at most `limit`, by reference. */
  async list(input: Readonly<{ context: StaffContext; tokenHash: string; before: string | null; limit: number; reference: string | null }>): Promise<HelpChatListPage> {
    const value = (await this.pool.query<{ value: unknown }>("SELECT staff.read_help_chats($1::jsonb,$2,$3::timestamptz,$4,$5) AS value",
      [input.context, input.tokenHash, input.before, input.limit, input.reference])).rows[0]?.value;
    return helpChatListOf(value);
  }

  /**
   * One opening by the Owner or a reader: the database's checks, then the audit row with its alert, then the sealed turns and the
   * wrapped key. A conversation that is not there (or past its 12 months) writes nothing and hands back nothing sealed.
   */
  async open(input: Readonly<{ context: StaffContext; tokenHash: string; conversationId: string; operationId: string; alert: unknown }>): Promise<HelpChatOpenResult> {
    if (!UUID.test(input.conversationId) || !UUID.test(input.operationId)) invalid("HELP_CHAT_INPUT_INVALID");
    const value = (await this.pool.query<{ value: unknown }>("SELECT staff.open_help_chat($1::jsonb,$2,$3::uuid,$4::uuid,$5::jsonb) AS value",
      [input.context, input.tokenHash, input.conversationId, input.operationId, input.alert === null ? null : JSON.stringify(input.alert)])).rows[0]?.value;
    const opened = helpChatOpenedOf(value);
    if (opened.outcome === "OPEN" && opened.id !== input.conversationId) invalid("HELP_CHAT_ANSWER_INVALID");
    return opened;
  }

  /** After the API opened the turns: OPEN, or why they must not be shown. */
  async confirm(input: Readonly<{ context: StaffContext; tokenHash: string; conversationId: string; operationId: string }>): Promise<HelpChatConfirmation> {
    const value = (await this.pool.query<{ value: { outcome?: unknown } | null }>("SELECT staff.confirm_help_chat($1::jsonb,$2,$3::uuid,$4::uuid) AS value",
      [input.context, input.tokenHash, input.conversationId, input.operationId])).rows[0]?.value?.outcome;
    if (value === "OPEN" || value === "GONE" || value === "EXPIRED") return value;
    return invalid("HELP_CHAT_ANSWER_INVALID");
  }

  /** The Owner's list: every active member but the Owner, with since when they may read help chats. */
  async readReaders(context: StaffContext, tokenHash: string): Promise<readonly HelpChatReaderMember[]> {
    const value = (await this.pool.query<{ value: { members?: unknown } | null }>("SELECT staff.read_help_chat_readers($1::jsonb,$2) AS value", [context, tokenHash])).rows[0]?.value;
    const members = value?.members;
    if (!Array.isArray(members)) return invalid("HELP_CHAT_READERS_INVALID");
    return Object.freeze(members.map((member: unknown) => {
      const row = record(member, "HELP_CHAT_READERS_INVALID");
      if (typeof row.staff_id !== "string" || !UUID.test(row.staff_id) || typeof row.pseudonym !== "string") return invalid("HELP_CHAT_READERS_INVALID");
      return Object.freeze({ staffId: row.staff_id, pseudonym: row.pseudonym,
        since: row.since === null || row.since === undefined ? null : instant(row.since, "HELP_CHAT_READERS_INVALID") });
    }));
  }

  /** The Owner's one door. Its refusals keep their own messages (STAFF_PROOF_INVALID, HELP_CHAT_READER_ALREADY, ...). */
  async change(input: HelpChatReaderChange): Promise<SecurityReceipt> {
    const command = { intent: input.intent, targetId: input.targetStaffId, operationId: input.operationId };
    const value = (await this.pool.query<{ value: { operationId?: unknown; outcome?: unknown; recordedAt?: unknown } | null }>(
      "SELECT staff.change_help_chat_reader($1::jsonb,$2::uuid,$3::jsonb,$4::jsonb,$5::jsonb) AS value",
      [input.actor, input.proof.proofId, input.proof.binding, command, input.alertIntent])).rows[0]?.value;
    const refusal = () => new TypedDomainError("HELP_CHAT_READER_UNAVAILABLE", "The change of who may read help chats could not be recorded");
    if (value === null || value === undefined || value.operationId !== input.operationId || value.outcome !== "COMPLETED") throw refusal();
    const recordedAt = new Date(typeof value.recordedAt === "string" ? value.recordedAt : Number.NaN);
    if (!Number.isFinite(recordedAt.getTime())) throw refusal();
    return Object.freeze({ operationId: input.operationId, outcome: "COMPLETED", recordedAt });
  }
}
