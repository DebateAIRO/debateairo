import type { Pool } from "pg";
import type { StaffContext, TeamAlarmFact, TeamAlarmSink } from "@debateai/kernel";

/**
 * Team alarms as rows (migration 0258). packages/kernel `teamAlarm` writes each alarm line to the journal and then hands the same line
 * to the process's sink. The sink here keeps it as a row of core.team_alarm, so the Team page can list it:
 *  - `createTeamAlarmRowWriter` is that sink, one per process (the runner on its own login, the API on its system login, both the
 *    cross-account marker that may run core.record_team_alarm). The sink only puts the line in a bounded queue and returns; one write
 *    at a time drains the queue in the background. A row it cannot keep is dropped and counted under its reason (`TeamAlarmRowsDropped`);
 *    the counts go out as one journal line (`DEBATEAI_TEAM_ALARM_ROWS`) at most once a minute. Nothing here can slow or fail the work
 *    that raised the alarm, and the journal line was written before the sink was handed anything. When the process stops, `close` stops
 *    taking lines and writes what waits, for a short while at most, before the pool is closed.
 *  - `startTeamAlarmRetirement` deletes the rows older than 90 days, once an hour, on the runner.
 *  - `PostgresTeamAlarmsStaffRepository` is the Team page's read, through 0258's door on the API's billing role.
 * The facts are the journal line's own, which `teamAlarmLine` already holds to codes, ids, whole numbers and yes or no.
 */

/** Which process wrote a row. */
export type TeamAlarmSource = "RUNNER" | "API";
/** How many lines may wait for their write: past it a line is dropped and counted. */
const TEAM_ALARM_QUEUE_LIMIT = 1000;
/** The most a row's facts may hold, as the database's own check measures them (the stored jsonb's text). */
const FACTS_MAX_BYTES = 2048;
/** How long `close` waits for the lines still queued before it drops them, unless told otherwise. */
const CLOSE_WITHIN_MS = 2_000;
/** How often the dropped rows' counts may go to the journal. */
const DROPPED_REPORT_EVERY_MS = 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const ALARM_NAME = /^[A-Z][A-Z0-9_]{0,95}$/u;

/**
 * The rows a writer could not keep since its last report, by reason: `full` its queue held 1,000 lines already; `tooLarge` the facts are
 * over 2 KiB as the database measures them; `closed` the process was stopping (the writer closed with the line still queued, or the
 * pool was closed under it); `invalid` the database refused the row's facts (22023, which the line's own rules should make impossible);
 * `database` any other failure of the write (the database unreachable, the step not applied, the grant missing).
 */
export type TeamAlarmRowsDropped = Readonly<{ full: number; tooLarge: number; closed: number; invalid: number; database: number }>;
export type TeamAlarmRowWriter = Readonly<{
  /** The sink to install with packages/kernel `setTeamAlarmSink`. */
  sink: TeamAlarmSink;
  /** Resolves once every line handed in so far has been written or dropped. */
  drained(): Promise<void>;
  /** The rows dropped since the last report, not yet reported. */
  dropped(): TeamAlarmRowsDropped;
  /** Stops taking lines and reports what was dropped; lines already queued are still written. */
  stop(): void;
  /**
   * Stops taking lines, waits for the queued ones to be written for `withinMs` at most (2 seconds unless told), drops and counts what is
   * left as `closed`, and reports. Resolves within that time whatever the database does, so a stopping process never hangs on it.
   */
  close(withinMs?: number): Promise<void>;
}>;
/** The facts' size as the database's check reads it: the jsonb text, which writes a space after each colon and each comma. */
export function teamAlarmFactsBytes(facts: Readonly<Record<string, TeamAlarmFact>>): number {
  const names = Object.keys(facts).length;
  return Buffer.byteLength(JSON.stringify(facts), "utf8") + (names === 0 ? 0 : 2 * names - 1);
}
type Row = Readonly<{ alarm: string; runId: string | null; facts: Readonly<Record<string, TeamAlarmFact>> }>;

/** The row a line makes: its alarm's name, the run its facts name when that is an id, and the facts without the line's kind and name. */
export function teamAlarmRowOf(line: Readonly<Record<string, TeamAlarmFact>>): Row | null {
  const alarm = line.alarm;
  if (typeof alarm !== "string" || !ALARM_NAME.test(alarm)) return null;
  const facts: Record<string, TeamAlarmFact> = {};
  for (const [name, value] of Object.entries(line)) if (name !== "kind" && name !== "alarm") facts[name] = value;
  const runId = typeof facts.runId === "string" && UUID.test(facts.runId) ? facts.runId.toLowerCase() : null;
  return Object.freeze({ alarm, runId, facts: Object.freeze(facts) });
}

export function createTeamAlarmRowWriter(input: Readonly<{
  pool: Pick<Pool, "query"> & Partial<Pick<Pool, "ending" | "ended">>;
  source: TeamAlarmSource;
  limit?: number;
  /** Where the dropped rows' counts are written: the process's journal. */
  log?: (line: Readonly<Record<string, unknown>>) => void;
  now?: () => number;
}>): TeamAlarmRowWriter {
  const limit = input.limit ?? TEAM_ALARM_QUEUE_LIMIT;
  const log = input.log ?? ((line) => console.warn(JSON.stringify(line)));
  const now = input.now ?? Date.now;
  const queue: Row[] = [];
  const waiters: (() => void)[] = [];
  let draining = false;
  let stopped = false;
  let lastReport = Number.NEGATIVE_INFINITY;
  const none = () => ({ full: 0, tooLarge: 0, closed: 0, invalid: 0, database: 0 });
  let counts = none();
  /** Whether the pool was closed: a write refused then was lost to the process stopping, not to the database. */
  const poolClosed = (): boolean => input.pool.ending === true || input.pool.ended === true;

  const report = (force: boolean): void => {
    if (counts.full + counts.tooLarge + counts.closed + counts.invalid + counts.database === 0) return;
    if (!force && now() - lastReport < DROPPED_REPORT_EVERY_MS) return;
    lastReport = now();
    const line = { kind: "DEBATEAI_TEAM_ALARM_ROWS", event: "DROPPED", source: input.source, ...counts };
    counts = none();
    try { log(line); } catch { /* Nothing: the counts are lost, never the work. */ }
  };
  const settle = (): void => {
    for (const waiter of waiters.splice(0)) waiter();
  };
  const drain = async (): Promise<void> => {
    if (draining) return;
    draining = true;
    try {
      for (let row = queue.shift(); row !== undefined; row = queue.shift()) {
        try {
          await input.pool.query("SELECT core.record_team_alarm($1, $2::uuid, $3::jsonb, $4) AS outcome",
            [row.alarm, row.runId, JSON.stringify(row.facts), input.source]);
        } catch (error) {
          if (poolClosed()) counts.closed += 1;
          else if ((error as { code?: unknown } | null)?.code === "22023") counts.invalid += 1;
          else counts.database += 1;
        }
      }
    } finally {
      draining = false;
      report(false);
      settle();
    }
  };

  const sink: TeamAlarmSink = (line) => {
    if (stopped) return;
    const row = teamAlarmRowOf(line);
    if (row === null) return;
    if (teamAlarmFactsBytes(row.facts) > FACTS_MAX_BYTES) { counts.tooLarge += 1; return; }
    if (queue.length >= limit) { counts.full += 1; return; }
    queue.push(row);
    // Never on the caller's turn: the write starts after the work that raised the alarm has gone on.
    if (!draining) setImmediate(() => { void drain(); });
  };

  return Object.freeze({
    sink,
    drained: () => queue.length === 0 && !draining ? Promise.resolve() : new Promise<void>((resolve) => {
      waiters.push(resolve);
      if (!draining) setImmediate(() => { void drain(); });
    }),
    dropped: () => Object.freeze({ ...counts }),
    stop: () => { stopped = true; report(true); },
    close: async (withinMs = CLOSE_WITHIN_MS) => {
      stopped = true;
      if (queue.length > 0 || draining) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          new Promise<void>((resolve) => { waiters.push(resolve); if (!draining) setImmediate(() => { void drain(); }); }),
          new Promise<void>((resolve) => { timer = setTimeout(resolve, withinMs); })
        ]);
        if (timer !== undefined) clearTimeout(timer);
      }
      // Lines the time did not reach are dropped; a write still under way ends as it ends (a closed pool counts it as `closed`).
      counts.closed += queue.splice(0).length;
      report(true);
    }
  });
}

/** Deletes the alarm rows older than 90 days, at most `limit` a call (core.retire_team_alarms). How many went. */
export async function retireTeamAlarms(pool: Pick<Pool, "query">, limit = 5000): Promise<number> {
  const result = await pool.query<{ retired: number }>("SELECT core.retire_team_alarms($1) AS retired", [limit]);
  return result.rows[0]?.retired ?? 0;
}

/** Runs `retireTeamAlarms` once an hour (the first a minute after start); a failed pass is one journal line and waits for the next. */
export function startTeamAlarmRetirement(pool: Pick<Pool, "query">, options: Readonly<{ everyMs?: number; log?: (line: Readonly<Record<string, unknown>>) => void }> = {})
  : Readonly<{ stop(): void }> {
  const log = options.log ?? ((line) => console.warn(JSON.stringify(line)));
  const pass = async (): Promise<void> => {
    try {
      await retireTeamAlarms(pool);
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      log({ kind: "DEBATEAI_TEAM_ALARM_ROWS", event: "RETIRE_FAILED", sqlstate: typeof code === "string" && /^[0-9A-Z]{5}$/u.test(code) ? code : "UNKNOWN" });
    }
  };
  const first = setTimeout(() => { void pass(); }, 60_000);
  const timer = setInterval(() => { void pass(); }, options.everyMs ?? 3_600_000);
  first.unref?.();
  timer.unref?.();
  return Object.freeze({ stop: () => { clearTimeout(first); clearInterval(timer); } });
}

/** One listed alarm: when, its name, its run, the facts as written (a member's without amounts of money), which process wrote it. */
export type TeamAlarmListed = Readonly<{ at: string; alarm: string; runId: string | null; source: TeamAlarmSource; facts: Readonly<Record<string, TeamAlarmFact>> }>;
/** The alarms of one UTC day past their cap: counted, not listed. */
export type TeamAlarmCounted = Readonly<{ day: string; alarm: string; count: number }>;
export type TeamAlarmsPage = Readonly<{ alarms: readonly TeamAlarmListed[]; counted: readonly TeamAlarmCounted[]; money: boolean }>;

const invalid = (): never => { throw new TypeError("TEAM_ALARMS_ANSWER_INVALID"); };
const fact = (value: unknown): TeamAlarmFact =>
  value === null || typeof value === "boolean" || (typeof value === "number" && Number.isSafeInteger(value)) || typeof value === "string" ? value as TeamAlarmFact : invalid();

/** The door's answer, held to its shape; anything else is the server's fault. */
export function teamAlarmsPageOf(value: unknown): TeamAlarmsPage {
  const page = value as { alarms?: unknown; counted?: unknown; money?: unknown } | null;
  if (page === null || typeof page !== "object" || !Array.isArray(page.alarms) || !Array.isArray(page.counted) || typeof page.money !== "boolean") return invalid();
  const instant = (at: unknown): string => { const time = new Date(typeof at === "string" ? at : Number.NaN); return Number.isNaN(time.getTime()) ? invalid() : time.toISOString(); };
  return Object.freeze({
    money: page.money,
    alarms: Object.freeze(page.alarms.map((item: Record<string, unknown>) => {
      if (item === null || typeof item !== "object" || typeof item.alarm !== "string" || (item.source !== "RUNNER" && item.source !== "API")
        || (item.run_id !== null && (typeof item.run_id !== "string" || !UUID.test(item.run_id)))
        || item.facts === null || typeof item.facts !== "object" || Array.isArray(item.facts)) return invalid();
      return Object.freeze({ at: instant(item.at), alarm: item.alarm, runId: item.run_id as string | null, source: item.source,
        facts: Object.freeze(Object.fromEntries(Object.entries(item.facts as Record<string, unknown>).map(([name, value]) => [name, fact(value)]))) });
    })),
    counted: Object.freeze(page.counted.map((item: Record<string, unknown>) => {
      if (item === null || typeof item !== "object" || typeof item.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(item.day) || typeof item.alarm !== "string"
        || typeof item.count !== "number" || !Number.isSafeInteger(item.count) || item.count < 1) return invalid();
      return Object.freeze({ day: item.day, alarm: item.alarm, count: item.count });
    }))
  });
}

export class PostgresTeamAlarmsStaffRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  /** The alarms of the last `days` UTC days, through 0258's door: the Owner always; a member allowed to read AI work while offered. */
  async read(context: StaffContext, tokenHash: string, days: number, offered: boolean): Promise<TeamAlarmsPage> {
    const value = (await this.pool.query<{ page: unknown }>("SELECT staff.read_team_alarms($1::jsonb, $2, $3, $4) AS page",
      [context, tokenHash, days, offered])).rows[0]?.page;
    return teamAlarmsPageOf(value);
  }
}
