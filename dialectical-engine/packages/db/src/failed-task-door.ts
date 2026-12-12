import type { Pool } from "pg";
import type { CryptoEnvelope } from "@debateai/crypto";
import type { StaffContext } from "@debateai/kernel";

/**
 * The door to a failed task's content (migration 0257), through its definers only, on the API's billing role. The Owner, or a member
 * the Owner allowed to read AI work while the server offers the reading, first reads what a failed debate or dig holds (ids and kinds,
 * not audited), then opens one item at a time: the database checks, writes the opening's row and the staff audit row with its alert,
 * and only then hands back the sealed item, which it cannot open; the API opens it under the debate's own key and asks the database
 * every check again (`confirm`) before it shows anything. Nothing here logs, caches or keeps an item's content.
 */

/** What a task's state allows: OPEN (failed on our side within the 30 days), TURNED_OFF (its person turned "Help us improve" off),
 * NOT_FAILED (not failed now, failed too long ago or before its failures were recorded, or no such task), GONE (erased, key gone, account
 * closed or closing, or in other hands). */
export type FailedTaskState = "OPEN" | "TURNED_OFF" | "NOT_FAILED" | "GONE";
/** The kinds of item a failed task holds that the door opens. */
export type FailedTaskItemKind = "PROMPT" | "REPLY" | "PAGE" | "REFUSED_PROMPT";
export const FAILED_TASK_ITEM_KINDS: readonly FailedTaskItemKind[] = Object.freeze(["PROMPT", "REPLY", "PAGE", "REFUSED_PROMPT"]);
/** Why an opening was refused; nothing was opened and nothing written (EXPIRED only at the confirmation). NOT_OURS: the database
 * judged the stop not ours (0256's core.run_stop_is_ours, the API's rule restated). */
export type FailedTaskRefusal = "NOT_OFFERED" | "GONE" | "NOT_FAILED" | "NOT_OURS" | "NOT_FOUND" | "TURNED_OFF" | "EXPIRED";

export type FailedTaskCall = Readonly<{ attemptId: string; at: string | null; site: string | null; model: string | null; outcome: string | null;
  prompt: boolean; replyRef: string | null }>;
export type FailedTaskPage = Readonly<{ pageId: string; at: string; chars: number | null; quotes: number }>;
export type FailedTaskRefusedPrompt = Readonly<{ promptId: string; refusalNo: number; at: string; code: string; site: string; kept: boolean }>;
/** What a failed task holds, by ids and kinds, with the door's state; while the state is not OPEN or TURNED_OFF the lists are empty. */
export type FailedTaskHoldings = Readonly<{
  runId: string; state: FailedTaskState; offered: boolean; workItemId: string | null; failedAt: string | null; holdsUntil: string | null;
  terminalReason: string | null; failures: number; callsTotal: number; calls: readonly FailedTaskCall[]; pages: readonly FailedTaskPage[];
  refusedPrompts: readonly FailedTaskRefusedPrompt[];
}>;
/** The facts the database keeps beside an item: codes, ids, counts and times, never a word of it. */
export type FailedTaskFacts = Readonly<{ site: string | null; model: string | null; outcome: string | null; code: string | null; at: string | null;
  chars: number | null; parseStatus: string | null }>;
/** A page's quote, sealed: its id (the carrier's key), its label and the envelope. */
export type FailedTaskSealedQuote = Readonly<{ extractId: string; label: string; sealed: CryptoEnvelope }>;
/** An opening the database allowed and wrote down: the run, the item and its sealed value (or, stored before sealing, its text). */
export type FailedTaskOpened = Readonly<{
  outcome: "OPEN"; runId: string; kind: FailedTaskItemKind; itemId: string; openedAt: string; sealed: CryptoEnvelope | null; plain: string | null;
  quotes: readonly FailedTaskSealedQuote[]; facts: FailedTaskFacts;
}>;
export type FailedTaskOpenResult = FailedTaskOpened | Readonly<{ outcome: Exclude<FailedTaskRefusal, "EXPIRED"> }>;

const STATES: readonly string[] = ["OPEN", "TURNED_OFF", "NOT_FAILED", "GONE"];
const OPEN_REFUSALS: readonly string[] = ["NOT_OFFERED", "GONE", "NOT_FAILED", "NOT_OURS", "NOT_FOUND", "TURNED_OFF"];
const CONFIRM_REFUSALS: readonly string[] = ["NOT_OFFERED", "GONE", "NOT_FAILED", "NOT_OURS", "TURNED_OFF", "EXPIRED"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const invalid = (): never => { throw new TypeError("FAILED_TASK_ANSWER_INVALID"); };
const id = (value: unknown): string => typeof value === "string" && UUID.test(value) ? value : invalid();
const idOrNull = (value: unknown): string | null => value === null || value === undefined ? null : id(value);
const instant = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const at = new Date(typeof value === "string" ? value : Number.NaN);
  return Number.isNaN(at.getTime()) ? invalid() : at.toISOString();
};
const required = (value: unknown): string => instant(value) ?? invalid();
const text = (value: unknown): string | null => value === null || value === undefined ? null : typeof value === "string" ? value : invalid();
const count = (value: unknown): number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value
  : typeof value === "string" && /^[0-9]{1,15}$/u.test(value) ? Number(value) : invalid();
const list = (value: unknown): readonly Record<string, unknown>[] => Array.isArray(value) && value.every((item) => item !== null && typeof item === "object")
  ? value as Record<string, unknown>[] : invalid();
const envelope = (value: unknown): CryptoEnvelope => value !== null && typeof value === "object" && !Array.isArray(value) ? value as CryptoEnvelope : invalid();

/** The list door's answer, held to its shape; anything else is the server's fault. */
export function failedTaskHoldingsOf(value: unknown): FailedTaskHoldings {
  const row = value as Record<string, unknown> | null;
  if (row === null || typeof row !== "object" || !STATES.includes(row.state as string) || typeof row.offered !== "boolean") return invalid();
  return Object.freeze({
    runId: id(row.run_id), state: row.state as FailedTaskState, offered: row.offered, workItemId: idOrNull(row.work_item_id),
    failedAt: instant(row.failed_at), holdsUntil: instant(row.holds_until), terminalReason: text(row.terminal_reason), failures: count(row.failures),
    callsTotal: count(row.calls_total),
    calls: Object.freeze(list(row.calls).map((call) => Object.freeze({ attemptId: id(call.attempt_id), at: instant(call.at), site: text(call.site),
      model: text(call.model), outcome: text(call.outcome), prompt: call.prompt === true, replyRef: idOrNull(call.reply_ref) }))),
    pages: Object.freeze(list(row.pages).map((page) => Object.freeze({ pageId: id(page.page_id), at: required(page.at),
      chars: page.chars === null || page.chars === undefined ? null : count(page.chars), quotes: count(page.quotes) }))),
    refusedPrompts: Object.freeze(list(row.refused_prompts).map((refused) => Object.freeze({ promptId: id(refused.prompt_id),
      refusalNo: count(refused.refusal_no), at: required(refused.at), code: text(refused.code) ?? invalid(), site: text(refused.site) ?? invalid(),
      kept: refused.kept === true })))
  });
}

function factsOf(value: unknown): FailedTaskFacts {
  const row = (value ?? {}) as Record<string, unknown>;
  if (typeof row !== "object" || Array.isArray(row)) return invalid();
  return Object.freeze({ site: text(row.site), model: text(row.model), outcome: text(row.outcome), code: text(row.code), at: instant(row.at),
    chars: row.chars === null || row.chars === undefined ? null : count(row.chars), parseStatus: text(row.parseStatus) });
}

export class PostgresFailedTaskDoorRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  /** What a failed task holds, by ids and kinds, with the door's state. Not audited: it opens nothing. */
  async list(input: Readonly<{ context: StaffContext; tokenHash: string; runId: string; offered: boolean }>): Promise<FailedTaskHoldings> {
    if (!UUID.test(input.runId)) throw new TypeError("FAILED_TASK_INPUT_INVALID");
    const value = (await this.pool.query<{ holdings: unknown }>("SELECT staff.list_failed_task_content($1::jsonb, $2, $3::uuid, $4) AS holdings",
      [input.context, input.tokenHash, input.runId, input.offered])).rows[0]?.holdings;
    return failedTaskHoldingsOf(value);
  }

  /**
   * One opening: the database's checks (the stop's reason must still be `reason`, the one the API judged ours, and ours by the database's
   * own copy of the rule with `notOurs`, the API's lists of stops that are not ours), then the opening's row and the audit row with its
   * alert, then the sealed item. A refusal writes nothing and hands back nothing sealed.
   */
  async open(input: Readonly<{ context: StaffContext; tokenHash: string; runId: string; kind: FailedTaskItemKind; itemId: string; reason: string;
    operationId: string; alert: unknown; offered: boolean; notOurs: readonly string[] }>): Promise<FailedTaskOpenResult> {
    if (!UUID.test(input.runId) || !UUID.test(input.itemId) || !UUID.test(input.operationId) || !FAILED_TASK_ITEM_KINDS.includes(input.kind)) {
      throw new TypeError("FAILED_TASK_INPUT_INVALID");
    }
    const value = (await this.pool.query<{ opened: Record<string, unknown> | null }>(
      "SELECT staff.open_failed_task($1::jsonb, $2, $3::uuid, $4, $5::uuid, $6, $7::uuid, $8::jsonb, $9, $10::text[]) AS opened",
      [input.context, input.tokenHash, input.runId, input.kind, input.itemId, input.reason, input.operationId,
        input.alert === null ? null : JSON.stringify(input.alert), input.offered, [...input.notOurs]])).rows[0]?.opened;
    if (value === undefined || value === null) return invalid();
    if (OPEN_REFUSALS.includes(value.outcome as string)) return Object.freeze({ outcome: value.outcome as Exclude<FailedTaskRefusal, "EXPIRED"> });
    const sealed = value.sealed ?? null;
    const plain = value.plain ?? null;
    if (value.outcome !== "OPEN" || value.kind !== input.kind || id(value.itemId) !== input.itemId || id(value.runId) !== input.runId
      || (sealed === null) === (plain === null) || (plain !== null && typeof plain !== "string")) return invalid();
    return Object.freeze({
      outcome: "OPEN", runId: input.runId, kind: input.kind, itemId: input.itemId, openedAt: required(value.openedAt),
      sealed: sealed === null ? null : envelope(sealed), plain: plain as string | null,
      quotes: Object.freeze(list(value.quotes ?? []).map((quote) => Object.freeze({ extractId: id(quote.extractId), label: text(quote.label) ?? invalid(),
        sealed: envelope(quote.sealed) }))),
      facts: factsOf(value.facts)
    });
  }

  /** After the seal was opened, every check asked again (the stop's rule with `notOurs` too): OPEN, or why the item must not be shown. */
  async confirm(input: Readonly<{ context: StaffContext; tokenHash: string; operationId: string; offered: boolean; notOurs: readonly string[] }>)
    : Promise<"OPEN" | FailedTaskRefusal> {
    const value = (await this.pool.query<{ confirmed: { outcome?: unknown } | null }>(
      "SELECT staff.confirm_failed_task($1::jsonb, $2, $3::uuid, $4, $5::text[]) AS confirmed",
      [input.context, input.tokenHash, input.operationId, input.offered, [...input.notOurs]])).rows[0]?.confirmed?.outcome;
    if (value === "OPEN" || CONFIRM_REFUSALS.includes(value as string)) return value as "OPEN" | FailedTaskRefusal;
    return invalid();
  }
}
