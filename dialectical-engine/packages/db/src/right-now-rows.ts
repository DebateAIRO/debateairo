import type { Pool } from "pg";
import type { StaffContext } from "@debateai/kernel";

/**
 * The counts of each minute as rows (migration 0276): what the site writes once a minute for "What is going on right now", and the reads
 * the Team page and the alarm emails are made from. `PostgresRightNowRepository` is the writer's side, on the API's system login;
 * `PostgresRightNowStaffRepository` is the Team page's, through the database's own door on the API's billing role. Counts, states, codes,
 * shares and moments only: no debate, no person and no amount of money can be written or read here.
 */
export type RightNowWaitingRow = Readonly<{ reason: string; debates: number; digs: number; people: number; oldest_seconds: number | null }>;
/** The calls that ended in one minute at one gate. */
export type RightNowCallsRow = Readonly<{ minute: string; gate: string; answered: number; timed_out: number; refused: number; failed: number }>;
/** One gate's state in one minute, as `core.right_now_gate` keeps it. */
export type RightNowGateRow = Readonly<{
  gate: string; day: string; status: string; status_since: string | null; seen_at: string | null; stop_reason: string | null; may_reopen: boolean;
  used_share: number | null; at_limit: boolean; near_limit: boolean; early_minutes: number; calls_today: number | null; calls_max: number | null; calls_out: number | null; unbilled_refusals: number | null;
  models: readonly string[]; usual_seconds: number | null; now_seconds: number | null; check_at: string | null; check_answered: boolean | null; check_why: string | null;
}>;
export type RightNowPreviousGate = Pick<RightNowGateRow, "gate" | "day" | "status" | "status_since" | "seen_at" | "used_share" | "at_limit" | "early_minutes" | "usual_seconds" | "models">;
/** What the database itself knows at a minute. */
export type RightNowMeasured = Readonly<{
  waiting: readonly RightNowWaitingRow[];
  running: number;
  calls: readonly RightNowCallsRow[];
  /** The first minute whose calls were read to its beginning. */
  complete_from: string;
  /** The gates whose newest failure of the last two minutes came back at once and with no reply, as a gate's own refusal does. */
  turned_away: readonly Readonly<{ gate: string; at: string }>[];
  seconds: readonly Readonly<{ gate: string; seconds: number }>[];
  checks: readonly Readonly<{ gate: string; at: string; answered: boolean; code: string | null }>[];
  previous: Readonly<{ minute: string; release_key: string; release_since: string | null; gates: readonly RightNowPreviousGate[] }> | null;
}>;
/** One minute to write. */
export type RightNowCounts = Readonly<{
  release_key: string; release_since: string | null; running: number | null; places: number | null;
  waiting: readonly RightNowWaitingRow[]; gates: readonly RightNowGateRow[]; calls: readonly RightNowCallsRow[];
}>;
export type RightNowReadGate = RightNowGateRow & Readonly<{
  passed_80_at: string | null; reached_at: string | null; days_at_limit: number; hour_ago: Readonly<{ at: string; used_share: number }> | null;
  /** Of a gate at its limit: the calls since it reached it. */
  since_limit: Readonly<{ answered: number; not_answered: number }> | null;
}>;
/** The counts as the page and the alarm emails need them. */
export type RightNowFacts = Readonly<{
  as_of: string | null; day: string; day_start: string;
  minute: Readonly<{ running: number | null; places: number | null; release_since: string | null }> | null;
  waiting: readonly RightNowWaitingRow[];
  line: readonly Readonly<{ minute: string; waiting: number }>[];
  /** The minutes that differ from the minute counted `before` them: the line began or emptied, another release counts, or minutes are missing. */
  line_changes: readonly Readonly<{ minute: string; before: string; waits: boolean; waits_changed: boolean; release_changed: boolean }>[];
  gates: readonly RightNowReadGate[];
  /** `first`: the first row read of a gate, a starting point and no change. */
  gate_changes: readonly Readonly<{ minute: string; gate: string; status: string; stop_reason: string | null; first: boolean }>[];
  calls: readonly (RightNowCallsRow & Readonly<{ gate_said: "GATE_STOPPED" | "AT_LIMIT" | null }>)[];
  mails: readonly Readonly<{ kind: string; gate: string | null; at: string }>[];
}>;

const answered = <T>(value: unknown): T => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TypeError("RIGHT_NOW_ANSWER_INVALID");
  return value as T;
};

export class PostgresRightNowRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async #one<T>(sql: string, values: readonly unknown[]): Promise<T> {
    return (await this.pool.query<{ value: T }>(sql, [...values])).rows[0]!.value;
  }

  /** What the database knows at `minute`: `gates` names the gate each AI's calls go through, `searchGate` the web search's. Reads only. */
  async measure(minute: Date, gates: Readonly<Record<string, string>>, searchGate: string | null, since: Date, rows: number): Promise<RightNowMeasured> {
    return answered(await this.#one("SELECT core.right_now_measure($1, $2::jsonb, $3, $4, $5) AS value", [minute, JSON.stringify(gates), searchGate, since, rows]));
  }

  /** How long an answer of each gate's AIs usually takes, over the last 7 days among the newest `rows` of the call record. Reads only. */
  usual(at: Date, gates: Readonly<Record<string, string>>, rows: number): Promise<readonly Readonly<{ gate: string; seconds: number }>[]> {
    return this.#one("SELECT core.right_now_usual($1, $2::jsonb, $3) AS value", [at, JSON.stringify(gates), rows]);
  }

  /** Writes one minute whole. False: another writer already wrote it, and nothing was written here. */
  record(minute: Date, counts: RightNowCounts): Promise<boolean> {
    return this.#one("SELECT core.right_now_record($1, $2::jsonb) AS value", [minute, JSON.stringify(counts)]);
  }

  /** Whether this caller may send the early email of `gate` for `day`: true at most once, and again, some minutes later, only after a try known to have failed. */
  claimEarlyMail(gate: string, day: string, at: Date): Promise<boolean> {
    return this.#one("SELECT core.right_now_mail_step('CLAIM', 'EARLY', $1, $2::date, $3) AS value", [gate, day, at]);
  }

  /** How the claimed early email ended. */
  settleEarlyMail(gate: string, day: string, sent: boolean, at: Date): Promise<boolean> {
    return this.#one("SELECT core.right_now_mail_step($1, 'EARLY', $2, $3::date, $4) AS value", [sent ? "SENT" : "FAILED", gate, day, at]);
  }

  /** Writes down that another alarm email went out, so that the page's list of the day shows it. */
  noteMail(kind: "TEN_MINUTES" | "ONE_HOUR" | "DAILY" | "ALL_CLEAR", at: Date): Promise<boolean> {
    return this.#one("SELECT core.right_now_mail_step('NOTE', $1, NULL, ($2::timestamptz AT TIME ZONE 'Europe/Bucharest')::date, $2::timestamptz) AS value", [kind, at]);
  }

  /** Removes everything older than 30 days before `now`. How many minutes went. */
  retire(now: Date): Promise<number> {
    return this.#one("SELECT core.right_now_retire($1) AS value", [now]);
  }

  /** The counts for an alarm email, from `from` (at most 26 hours back) to `now`. */
  async read(now: Date, from: Date): Promise<RightNowFacts> {
    return answered(await this.#one("SELECT core.right_now_read_internal($1, $2) AS value", [now, from]));
  }
}

export class PostgresRightNowStaffRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  /** The counts for the Team page, through the door that asks whether the reader is a current member of the team, before and after. */
  async read(context: StaffContext, tokenHash: string, now: Date): Promise<RightNowFacts> {
    return answered((await this.pool.query<{ value: unknown }>("SELECT staff.read_right_now($1::jsonb, $2, $3) AS value", [context, tokenHash, now])).rows[0]?.value);
  }
}
