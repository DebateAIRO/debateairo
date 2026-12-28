import type { Pool } from "@debateai/db";
import { OWNER_SPEND_SOURCES } from "@debateai/budget";
import { teamAlarm } from "@debateai/kernel";
import { callWaiverAlarm, waiveRedoneCalls } from "./run-replay.js";

/**
 * THE CHARGE OF A CALL NOBODY RECORDED.
 *
 * An answered AI call is written in this order: its exact prompt before it leaves, the reply, its charge, its record. A copy of a debate
 * whose process ended between the last two leaves a charge with no record. The next copy finds no answer for that step and buys the call
 * again, so the person would pay twice for one answer. Our own stop made that charge useless, so the site takes it: every copy asks here
 * before it reads what the earlier ones did.
 *
 * Only a charge that is certainly such a call is taken:
 *   - its prompt is recorded, which the gateway of the AI calls alone does. A web search and the check of a finished answer also leave a
 *     charge with no call record, by design, and are never taken;
 *   - the call has no record under any outcome. A refused or unanswered try has one, and stays whose it was;
 *   - it is older than `ORPHAN_CHARGES.ageSeconds`, the time a call of another step of the same debate may still need for its record. A copy
 *     that starts sooner after the stop waits for that age, or for the record: it may be the last copy, and nothing would look again;
 *   - the person's own month would count it. A report someone wrote on another person's public debate is counted from a record of its own,
 *     which this take-over does not reach.
 *
 * A person cannot bring it about: nothing they send ends the runner's process, and deleting or cancelling a debate leaves no later copy.
 * The charge is handed over by the one door every other such charge uses, so the person's month and the debate's own ceilings leave it
 * out, and the site's day and the owner's cost page keep it as paid by the site.
 */
export const ORPHAN_CHARGES = Object.freeze({
  /** A younger charge is waited for. */
  ageSeconds: 30,
  /** How often it is looked at meanwhile. */
  lookMs: 1_000,
  /** More charges than this taken over in one UTC day by one process: calls lose their record for a reason that is not a stop. */
  alarmOver: 20
});

/** Reads the record of an attempt's usable answer, for a gateway about to write it again (`answerRecordOf`). */
export function answerRecordReader(pool: Pick<Pool, "query">) {
  return async ({ runId, attemptId }: Readonly<{ runId: string | null; attemptId: string }>): Promise<string | null> => {
    const written = await pool.query<{ ledger_entry_id: string }>(
      `SELECT ledger_entry_id::text FROM ledger.ledger_entry
        WHERE run_id = $1 AND attempt_id = $2 AND action_kind = 'MODEL_CALL' AND outcome = 'OK' LIMIT 1`, [runId, attemptId]);
    return written.rows[0]?.ledger_entry_id ?? null;
  };
}

/** One hand-over takes at most this many attempts (`ledger.record_call_waiver`). */
const ATTEMPTS_PER_HAND_OVER = 1_000;

export type OrphanChargeDay = { day: string; taken: number; alarmed: boolean };
const today: OrphanChargeDay = { day: "", taken: 0, alarmed: false };

/**
 * The attempts of `runId` whose charge nobody recorded. The charges too young to tell at the first look are looked at again until each has its
 * record or its age; those that calls made meanwhile leave are not waited for, so this ends within `ageSeconds` and one look.
 */
async function orphansOf(pool: Pick<Pool, "query">, runId: string, wait: (ms: number) => Promise<void>): Promise<string[]> {
  let young: ReadonlySet<string> | null = null;
  for (let looks = 0; ; looks += 1) {
    const { rows } = await pool.query<{ attempt_id: string; old: boolean }>(
      `SELECT spend.attempt_id::text AS attempt_id, bool_and(spend.recorded_at < clock_timestamp() - make_interval(secs => $3)) AS old
         FROM ledger.model_spend AS spend
        WHERE spend.run_id = $1 AND spend.charge_micros > 0 AND spend.attempt_id IS NOT NULL AND spend.spend_source = ANY ($2::text[])
          AND EXISTS (SELECT 1 FROM ledger.call_prompt AS prompt WHERE prompt.run_id = spend.run_id AND prompt.attempt_id = spend.attempt_id)
          AND NOT EXISTS (SELECT 1 FROM ledger.ledger_entry AS entry WHERE entry.run_id = spend.run_id AND entry.attempt_id = spend.attempt_id)
          AND NOT (spend.attempt_id = ANY ((SELECT ledger.call_waived_attempts_of_run($1))::uuid[]))
        GROUP BY spend.attempt_id`,
      [runId, [...OWNER_SPEND_SOURCES], ORPHAN_CHARGES.ageSeconds]);
    const waitedFor: ReadonlySet<string> = young ??= new Set(rows.filter((row) => !row.old).map((row) => row.attempt_id));
    if (looks * ORPHAN_CHARGES.lookMs >= ORPHAN_CHARGES.ageSeconds * 1_000 || !rows.some((row) => !row.old && waitedFor.has(row.attempt_id))) {
      return rows.filter((row) => row.old).map((row) => row.attempt_id);
    }
    await wait(ORPHAN_CHARGES.lookMs);
  }
}

/**
 * Hands the site every charge of `runId` that has no call record. How many were taken now. It never throws: a debate goes on whatever
 * happens here, and a hand-over that could not be written raises the alarm every other one does.
 */
export async function takeOverOrphanCharges(pool: Pick<Pool, "query">, runId: string,
  counted: OrphanChargeDay = today, now: () => Date = () => new Date(),
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); })): Promise<number> {
  let taken = 0;
  let found = 0;
  try {
    const attempts = await orphansOf(pool, runId, wait);
    found = attempts.length;
    for (let at = 0; at < attempts.length; at += ATTEMPTS_PER_HAND_OVER) {
      taken += await waiveRedoneCalls(pool, runId, attempts.slice(at, at + ATTEMPTS_PER_HAND_OVER));
    }
  } catch (error) {
    callWaiverAlarm("CALL_WAIVER_NOT_WRITTEN", { runId, subjectItemId: "orphan-charges" }, error, found);
  }
  if (taken === 0) return 0;
  console.warn(JSON.stringify({ kind: "DEBATEAI_ORPHAN_CHARGES", event: "TAKEN_BY_THE_SITE", runId, calls: taken }));
  const day = now().toISOString().slice(0, 10);
  if (counted.day !== day) Object.assign(counted, { day, taken: 0, alarmed: false });
  counted.taken += taken;
  if (counted.taken > ORPHAN_CHARGES.alarmOver && !counted.alarmed) {
    counted.alarmed = true;
    teamAlarm("ORPHAN_CHARGES_MANY", { runId, calls: counted.taken });
  }
  return taken;
}
