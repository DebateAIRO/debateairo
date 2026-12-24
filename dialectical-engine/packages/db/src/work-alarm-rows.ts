import type { Pool } from "pg";

/**
 * The team's alarms about work that waits too long (migration 0298): one look at what waits, the one email to send now and how it ended,
 * and the waiting line's own counts. The database decides which level is raised and who sends its email, so two releases side by side
 * raise and send it once. All on the API's system login. Kinds, levels, counts, moments and a debate's id only.
 */
export type WorkAlarmLevel = "TEN_MINUTES" | "ONE_HOUR" | "DAILY" | "ALL_CLEAR";
/** After how long a wait the first and the loud level are raised, how often it is said again after that, and how long nothing may wait before it is over. */
export type WorkAlarmTimes = Readonly<{ firstMinutes: number; loudMinutes: number; againMinutes: number; quietMinutes: number }>;
export type WorkAlarmLook = Readonly<{ kind: string; at: Date; items: number; oldestSince: Date | null; runId: string | null; times: WorkAlarmTimes }>;
/** `raised`: the level this look raised, or none. `closed`: this look ended the spell. */
export type WorkAlarmSeen = Readonly<{ raised: WorkAlarmLevel | null; closed: boolean }>;
/** The line an alarm is about, as the looks saw it: from when its first one began to wait to the newest look that found one, and the most at once. */
export type WorkAlarmLine = Readonly<{ from: Date; to: Date; most: number }>;
export type WorkAlarmClaim = Readonly<{ claimId: string; level: WorkAlarmLevel; line: WorkAlarmLine }>;
/** What waits in line for one reason that is not its own person's: busy AIs, or the site itself (`SITE`, `SITE_BUSY`, `SWITCHING`, `NONE`, `OTHER`).
 * `peopleInAll`: over every reason of the site's together, each person once; the same on each of those rows. */
export type WaitingLineCount = Readonly<{ reason: string; debates: number; digs: number; people: number; peopleInAll: number; oldestSince: Date; runId: string | null }>;

const LEVELS: ReadonlySet<unknown> = new Set(["TEN_MINUTES", "ONE_HOUR", "DAILY", "ALL_CLEAR"]);
const invalid = (): never => { throw new TypeError("WORK_ALARM_ANSWER_INVALID"); };
const levelOf = (value: unknown): WorkAlarmLevel => LEVELS.has(value) ? value as WorkAlarmLevel : invalid();
const wholeOf = (value: unknown): number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid();
const textOf = (value: unknown): string => typeof value === "string" ? value : invalid();
const instantOf = (value: unknown): Date => { const at = new Date(textOf(value)); return Number.isNaN(at.getTime()) ? invalid() : at; };
const minutes = (count: number): string => `${String(count)} minutes`;

export class PostgresWorkAlarmRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async #one(sql: string, values: readonly unknown[]): Promise<Record<string, unknown> | null> {
    const value = (await this.pool.query<{ value: unknown }>(sql, [...values])).rows[0]?.value ?? null;
    return value === null || typeof value === "object" ? value as Record<string, unknown> | null : invalid();
  }

  /** What waits in line at `at` for anything but its own person, by reason. Reads only. */
  async waitingLine(at: Date): Promise<readonly WaitingLineCount[]> {
    const rows: unknown = await this.#one("SELECT core.read_waiting_line_counts($1) AS value", [at]);
    if (!Array.isArray(rows)) return invalid();
    return Object.freeze(rows.map((row: Record<string, unknown>) => Object.freeze({ reason: textOf(row.reason), debates: wholeOf(row.debates),
      digs: wholeOf(row.digs), people: wholeOf(row.people), peopleInAll: wholeOf(row.people_in_all), oldestSince: instantOf(row.oldest_since), runId: row.run_id === null ? null : textOf(row.run_id) })));
  }

  /** One look at a kind of waiting work: at most one caller of the same moment is told that a level was raised. */
  async look(input: WorkAlarmLook): Promise<WorkAlarmSeen> {
    const { firstMinutes, loudMinutes, againMinutes, quietMinutes } = input.times;
    const seen = await this.#one("SELECT core.work_alarm_look($1,$2,$3,$4,$5::uuid,$6::interval,$7::interval,$8::interval,$9::interval) AS value",
      [input.kind, input.at, input.items, input.oldestSince, input.runId, minutes(firstMinutes), minutes(loudMinutes), minutes(againMinutes), minutes(quietMinutes)]);
    if (seen === null || typeof seen.closed !== "boolean") return invalid();
    return Object.freeze({ raised: seen.raised === null ? null : levelOf(seen.raised), closed: seen.closed });
  }

  /** The one email of `kind` this caller must send now, or none. */
  async claim(kind: string, at: Date): Promise<WorkAlarmClaim | null> {
    const claim = await this.#one("SELECT core.claim_work_alarm_notice($1,$2) AS value", [kind, at]);
    return claim === null ? null : Object.freeze({ claimId: textOf(claim.claim_id), level: levelOf(claim.level),
      line: Object.freeze({ from: instantOf(claim.line_from), to: instantOf(claim.line_to), most: wholeOf(claim.items_most) }) });
  }

  /** How the claimed email ended. */
  async settle(claimId: string, at: Date, sent: boolean): Promise<void> {
    await this.pool.query("SELECT core.settle_work_alarm_notice($1::uuid,$2,$3)", [claimId, at, sent]);
  }
}
