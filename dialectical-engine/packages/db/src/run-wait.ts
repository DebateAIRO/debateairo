import type { Pool, PoolClient } from "pg";
import { crossAccount } from "./account-context.js";

/**
 * Budget spec 2026-09-28 §2.7 (migration 0083) — THE WAITING LINE.
 *
 * `core.run_wait` / `core.run_wait_start` / `core.run_wait_reason` are
 * append-only and content-free; the line is read through `core.run_in_line_v`
 * (migration 0294: 0123's `core.run_waiting_v` with the runs that are back in it),
 * which derives "still waiting" (no start, or back in line since; no FAILED job, content still live,
 * owner's account still active, not superseded by a re-admitted run: 0123 §4),
 * the run's owner (its latest ownership event) and why it waits (its latest
 * reason), so no owner is ever stored beside a wait.
 */
export type WaitingRunRef = Readonly<{ runId: string; waitingSince: Date; waitsForAis?: AisWait }>;

/**
 * Migration 0294: a waiting run that waits for AIs. BUSY: too few companies' AIs could be reached, or their gates had no room left for it.
 * ONE_COMPANY: one company's could, and the person chose to wait for the others. Beside it the run keeps a PERSON reason of 0083's whose
 * next look is ahead, so it holds nobody back, whichever release reads the line.
 */
export type AisWait = "BUSY" | "ONE_COMPANY";
/** How many runs wait for AIs, of how many people, and for how long the oldest does since it began to; null when none does. */
export type AisWaitCounts = Readonly<{ debates: number; digs: number; people: number; oldestSeconds: number | null }>;

/**
 * Why a run waits (budget spec §2.3 rule 1). SITE: the site's day, or the line
 * ahead of it. PERSON: its own person's window is full; `personRecheckAt` is the
 * earliest instant that block can lift by itself. Side-by-side spec §9, §13
 * (0123 §5): SITE_BUSY, the site runs as many debates as its runners take;
 * SWITCHING, a release switch is under way. Every reason but PERSON is
 * site-like to the readers below (`IS DISTINCT FROM 'PERSON'`), so such a run
 * keeps its place in line and the waker still reads it; area C decides when
 * each is written.
 */
export type WaitReason =
  | Readonly<{ waitsFor: "SITE"; personRecheckAt: null }>
  | Readonly<{ waitsFor: "PERSON"; personRecheckAt: Date }>
  | Readonly<{ waitsFor: "SITE_BUSY"; personRecheckAt: null }>
  | Readonly<{ waitsFor: "SWITCHING"; personRecheckAt: null }>;

/** The reasons that carry no recheck instant (0083's run_wait_reason_names_its_recheck). */
const SITE_LIKE_REASONS: ReadonlySet<unknown> = new Set(["SITE", "SITE_BUSY", "SWITCHING"]);

/** Where one page of the waker's read ended, in the line's own order: (waiting_since, run_id). */
export type WaitingRunCursor = Readonly<{ waitingSince: Date; runId: string }>;

export type WaitingRun = Readonly<{
  runId: string;
  waitingSince: Date;
  /**
   * Side-by-side spec §1, §4 (plan C task C10): the release that admitted the run (`core.run.release_key`, `legacy`
   * before 0123), or the one it was last moved to (0143: only a run that started once and is back in line was). A waker
   * of another release re-admits it under its own release instead of starting it (C11, O3).
   */
  releaseKey: string;
  /**
   * Side-by-side spec §13 (S10): the settings version the run was admitted on (`core.run.register_version`). The room
   * estimates it, and holds it when it starts, with that version's estimator. Always read by this repository; optional
   * in the type only so a hand-built run (tests) keeps the room's own estimator.
   */
  registerVersion?: number;
  /** Exactly one of these is non-null: the owner for an account's run, the legacy asker id otherwise. */
  ownerRef: string | null;
  legacyAskerId: string | null;
  /** The settings class the run was asked with (its estimate at start). */
  planTier: "free" | "premium" | null;
  compositionBudgetTier: "low" | "medium" | "high";
  depth: number;
  /** The number of models on its panel (B2 counts models on both sides). */
  makerCount: number;
  /** Its latest reason; all three null only for a row written before any reason. */
  waitsFor: WaitReason["waitsFor"] | null;
  personRecheckAt: Date | null;
  reasonAt: Date | null;
  /** Migration 0294: it waits for AIs; absent for every other wait. */
  waitsForAis?: AisWait;
  /**
   * Migration 0294: it started once, asked no AI, and is back in line. It has its hold, and its funding, since then; it starts as it stands
   * or not at all, for no other run may take its place.
   */
  backInLine?: true;
  /**
   * Debate shape (spec 2026-10-12 §3.6): the run's stored shape settings and receipt plan, raw — present only for a
   * run asked under the register's debateShapePolicy row. Read carefully by the estimate (`waitingShapeClassOf`).
   * V4 start step, Task 37: with the receipt's paths (`paths`, a path debate's); a run whose receipt names none has no
   * `paths` member at all, so its settings read exactly as before the start step.
   */
  shapeSettings?: Readonly<Record<string, unknown>>;
}>;

type WaitingRow = {
  run_id: string;
  waiting_since: Date;
  release_key: string;
  register_version: number;
  owner_ref: string | null;
  legacy_asker_id: string | null;
  plan_tier: "free" | "premium" | null;
  composition_budget_tier: "low" | "medium" | "high";
  depth: number;
  maker_count: number;
  waits_for: WaitReason["waitsFor"] | null;
  person_recheck_at: Date | null;
  reason_at: Date | null;
  waits_for_ais: AisWait | null;
  back_in_line: boolean;
  shape_settings: Record<string, unknown> | null;
};

const WAITING_COLUMNS = `run_id, waiting_since, owner_ref::text AS owner_ref, legacy_asker_id,
  plan_tier, composition_budget_tier, depth, maker_count, waits_for, person_recheck_at, reason_at,
  core.run_waits_for_ais(run_id) AS waits_for_ais, core.run_is_back_in_line(run_id) AS back_in_line,
  (SELECT CASE WHEN shape_run.depth_params ? 'depthMode' THEN jsonb_build_object(
      'depthMode', shape_run.depth_params->'depthMode', 'scrutiny', shape_run.depth_params->'scrutiny',
      'answerLength', shape_run.depth_params->'answerLength', 'plan', shape_run.envelope_basis->'shape'->'plan')
      || jsonb_strip_nulls(jsonb_build_object('paths', shape_run.envelope_basis->'shape'->'paths')) END
   FROM core.run AS shape_run WHERE shape_run.run_id = line.run_id) AS shape_settings,
  identity.run_release_now(line.run_id) AS release_key,
  identity.run_settings_version_now(line.run_id)::integer AS register_version`;

function waitingRun(row: WaitingRow): WaitingRun {
  return Object.freeze({
    runId: row.run_id,
    waitingSince: row.waiting_since,
    releaseKey: row.release_key,
    registerVersion: row.register_version,
    ownerRef: row.owner_ref,
    legacyAskerId: row.legacy_asker_id,
    planTier: row.plan_tier,
    compositionBudgetTier: row.composition_budget_tier,
    depth: row.depth,
    makerCount: row.maker_count,
    waitsFor: row.waits_for,
    personRecheckAt: row.person_recheck_at,
    reasonAt: row.reason_at,
    ...(row.waits_for_ais === null ? {} : { waitsForAis: row.waits_for_ais }),
    ...(row.back_in_line === true ? { backInLine: true as const } : {}),
    ...(row.shape_settings === null ? {} : { shapeSettings: Object.freeze({ ...row.shape_settings }) })
  });
}

function waitingRef(row: Readonly<{ run_id: string; waiting_since: Date; waits_for_ais: AisWait | null }>): WaitingRunRef {
  return Object.freeze({ runId: row.run_id, waitingSince: row.waiting_since, ...(row.waits_for_ais === null ? {} : { waitsForAis: row.waits_for_ais }) });
}

/**
 * Budget spec §2.3 rule 1 — A PERSON REASON THAT MAY BE STALE: its recheck
 * instant has passed, or an entitlement event the room did not measure the run
 * with is now in force (recorded after the reason — both database clocks — or
 * taking effect after the instant it was measured at — both process clocks).
 * `line` is `core.run_in_line_v`, `$1` is now. B7b's waker reads the same words.
 */
const PERSON_BLOCK_MAY_HAVE_LIFTED = `(line.person_recheck_at <= $1
  OR EXISTS (
    SELECT 1 FROM billing.entitlement_event AS event
    WHERE event.owner_ref = line.owner_ref
      AND event.effective_at <= $1
      AND (event.recorded_at > line.reason_recorded_at OR event.effective_at > line.reason_at)
  ))`;

/**
 * Migration 0279: what became of a waiting dig's place while it waited. OPEN: it may start (a private dig always is; its own debate takes
 * it along when it is deleted). UNDER_REVIEW: the team hid the public debate, now or since put back. NOT_PUBLIC: the public debate was
 * deleted or taken back, or the person's private copy of it is closed for good or deleted. PARENT_GONE: a review hid what a dig on a
 * private copy stands on.
 */
export type WaitingDigPlace = "OPEN" | "UNDER_REVIEW" | "NOT_PUBLIC" | "PARENT_GONE";

/** Migration 0279's start of a waiting run in the current release: STARTED, or nothing was written. */
export type WaitingStartInRelease = "STARTED" | "NOT_WAITING" | "NOT_CURRENT" | "VERSION_NOT_PASSED" | "VERSION_FIXED";

const WAITING_DIG_PLACES: ReadonlySet<unknown> = new Set(["OPEN", "UNDER_REVIEW", "NOT_PUBLIC", "PARENT_GONE"]);
const WAITING_STARTS: ReadonlySet<unknown> = new Set(["STARTED", "NOT_WAITING", "NOT_CURRENT", "VERSION_NOT_PASSED", "VERSION_FIXED"]);

/**
 * Migration 0293: what a person's Cancel of a waiting run came to. CANCELLED: it never starts (a second press says the same). STARTED: the
 * start came first, nothing was written. CLOSED: it was closed for another reason before it started. NOT_FOUND: no such run of this person.
 */
export type WaitingRunCancelOutcome = "CANCELLED" | "STARTED" | "CLOSED" | "NOT_FOUND";
/** `questionKept`: the question the run was started from is back among the person's questions not started yet. */
export type WaitingRunCancel = Readonly<{ outcome: WaitingRunCancelOutcome; questionKept: boolean }>;

const WAITING_CANCELS: ReadonlySet<unknown> = new Set(["CANCELLED", "STARTED", "CLOSED", "NOT_FOUND"]);

function validInstant(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

export class RunWaitRepository {
  constructor(private readonly pool: Pool) {}

  /** The run takes its place in line, in the room decision's locked transaction. */
  async enterWait(client: Pick<PoolClient, "query">, runId: string, at: Date): Promise<void> {
    await client.query("INSERT INTO core.run_wait (run_id, waiting_since) VALUES ($1, $2)", [runId, at]);
  }

  /**
   * Why it waits, appended in the transaction that decided it (the ask's WAIT)
   * or found it changed (the waker). `at` is the instant the room measured at.
   */
  async recordReason(
    client: Pick<PoolClient, "query">,
    runId: string,
    reason: WaitReason & Readonly<{ at: Date }>
  ): Promise<void> {
    const person = reason?.waitsFor === "PERSON";
    if ((!SITE_LIKE_REASONS.has(reason?.waitsFor) && !person) || !validInstant(reason.at)
      || (person ? !validInstant(reason.personRecheckAt) : reason.personRecheckAt !== null)) {
      throw new TypeError("RUN_WAIT_REASON_INVALID");
    }
    await client.query(
      `INSERT INTO core.run_wait_reason (reason_id, run_id, evaluated_at, waits_for, person_recheck_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4)`,
      [runId, reason.at, reason.waitsFor, reason.personRecheckAt]
    );
  }

  /**
   * Migration 0294: the run waits for AIs from `at` on, or (REACHED) is found to wait for them no more and waits for what `recordReason` last
   * said. False, and nothing written, when it says so already or the run waits no more.
   */
  async recordAisWait(client: Pick<PoolClient, "query">, runId: string, waitsFor: AisWait | "REACHED", at: Date): Promise<boolean> {
    if ((waitsFor !== "BUSY" && waitsFor !== "ONE_COMPANY" && waitsFor !== "REACHED") || !validInstant(at)) throw new TypeError("RUN_AIS_WAIT_INVALID");
    const result = await client.query<{ written: boolean }>("SELECT core.record_run_ais_wait($1, $2, $3) AS written", [runId, waitsFor, at]);
    return result.rows[0]?.written === true;
  }

  /** The waker started it, in the same locked transaction as its hold. */
  async markStarted(client: Pick<PoolClient, "query">, runId: string, at: Date): Promise<void> {
    await client.query("INSERT INTO core.run_wait_start (run_id, started_at) VALUES ($1, $2)", [runId, at]);
  }

  /**
   * Migration 0279: the waker starts a run another release admitted, on the same run: its move to `toReleaseKey` (0143's record) and its
   * start in line are one statement, both or neither, in the locked transaction that opens its hold and queues its first job.
   */
  async startInRelease(client: Pick<PoolClient, "query">, input: Readonly<{
    runId: string; at: Date; toReleaseKey: string; toRegisterVersion: number;
  }>): Promise<WaitingStartInRelease> {
    const outcome = (await client.query<{ outcome: unknown }>(
      "SELECT identity.start_waiting_run_in_release($1,$2,$3,$4) AS outcome",
      [input.runId, input.at, input.toReleaseKey, input.toRegisterVersion]
    )).rows[0]?.outcome;
    if (!WAITING_STARTS.has(outcome)) throw new TypeError("RUN_WAIT_START_OUTCOME_INVALID");
    return outcome as WaitingStartInRelease;
  }

  /**
   * Migration 0294, the runner's: a run this worker just picked up, and asked no AI for yet, goes back in line and waits for AIs; its job is
   * gone. False, and nothing written, when it may not (`core.return_run_to_line` says when).
   */
  async returnToLine(input: Readonly<{ runId: string; workItemId: string; workerId: string; at: Date }>): Promise<boolean> {
    if (!validInstant(input.at)) throw new TypeError("RUN_WAIT_INSTANT_INVALID");
    const result = await this.pool.query<{ returned: boolean }>("SELECT core.return_run_to_line($1,$2,$3,$4) AS returned",
      [input.runId, input.workItemId, input.workerId, input.at]);
    return result.rows[0]?.returned === true;
  }

  /**
   * Migration 0294: a run that is back in line starts again, where it stands or, with `to`, moved to that release first as `startInRelease`
   * moves one. Its hold is the one it was first started with.
   */
  async startReturned(client: Pick<PoolClient, "query">, input: Readonly<{
    runId: string; at: Date; to: Readonly<{ releaseKey: string; registerVersion: number }> | null;
  }>): Promise<WaitingStartInRelease> {
    const outcome = (await client.query<{ outcome: unknown }>("SELECT core.start_returned_run($1,$2,$3,$4) AS outcome",
      [input.runId, input.at, input.to?.releaseKey ?? null, input.to?.registerVersion ?? null])).rows[0]?.outcome;
    if (!WAITING_STARTS.has(outcome)) throw new TypeError("RUN_WAIT_START_OUTCOME_INVALID");
    return outcome as WaitingStartInRelease;
  }

  /**
   * Migration 0294: how many runs that started from the line are still out: started, started again, or admitted again as a new run, in the last quarter of an
   * hour, their first job not ended, and no AI call on record yet. Such a run may still find its AIs away. Read under the lock of every
   * start, on the system login.
   */
  async startsOut(client: Pick<PoolClient, "query">, now: Date): Promise<number> {
    if (!validInstant(now)) throw new TypeError("RUN_WAIT_INSTANT_INVALID");
    const result = await client.query<{ out: number }>(
      `SELECT count(*)::integer AS out FROM (
         SELECT started.run_id FROM core.run_wait_start AS started WHERE started.started_at > $1::timestamptz - interval '15 minutes'
         UNION SELECT again.run_id FROM core.runs_restarted_since($1::timestamptz - interval '15 minutes') AS again(run_id)
         UNION SELECT moved.new_run_id FROM core.run_supersession AS moved WHERE moved.recorded_at > clock_timestamp() - interval '15 minutes'
       ) AS begun
       WHERE EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = begun.run_id AND work.state IN ('READY','CLAIMED'))
         AND NOT EXISTS (SELECT 1 FROM ledger.ledger_entry AS entry WHERE entry.run_id = begun.run_id AND entry.action_kind = 'MODEL_CALL')
         AND NOT EXISTS (SELECT 1 FROM ledger.call_prompt AS prompt WHERE prompt.run_id = begun.run_id)`, [now]);
    const out = result.rows[0]?.out;
    if (!Number.isSafeInteger(out)) throw new TypeError("RUN_WAIT_STARTS_OUT_INVALID");
    return out as number;
  }

  /** Migration 0279: a waiting dig's place, now; null for a run that is no dig. */
  async readWaitingDig(executor: Pick<PoolClient, "query">, runId: string): Promise<WaitingDigPlace | null> {
    const place = (await executor.query<{ place: unknown }>("SELECT identity.read_waiting_dig($1) AS place", [runId])).rows[0]?.place ?? null;
    if (place !== null && !WAITING_DIG_PLACES.has(place)) throw new TypeError("RUN_WAIT_DIG_PLACE_INVALID");
    return place as WaitingDigPlace | null;
  }

  /**
   * Migration 0293, and 0294 for a run that is back in line: the person takes back their own waiting run. The database excludes it with every start of the run (the person's lock of a
   * spend decision, which a start holds), so exactly one of the two happens, whichever release starts it.
   */
  async cancel(ownerRef: string, runId: string): Promise<WaitingRunCancel> {
    const answer = (await this.pool.query<{ answer: Readonly<{ outcome?: unknown; question_kept?: unknown }> | null }>(
      "SELECT identity.take_back_waiting_run($1,$2) AS answer", [ownerRef, runId])).rows[0]?.answer;
    if (!WAITING_CANCELS.has(answer?.outcome) || typeof answer?.question_kept !== "boolean") throw new TypeError("RUN_WAIT_CANCEL_OUTCOME_INVALID");
    return Object.freeze({ outcome: answer.outcome as WaitingRunCancelOutcome, questionKept: answer.question_kept });
  }

  /**
   * Migration 0294: the kept question a run was started from stays kept, away from the ones not started, also when the run started at once: it
   * may still go back in line before it asks an AI. GONE: nothing to keep.
   */
  async holdQuestion(ownerRef: string, savedQuestionId: string, runId: string): Promise<"HELD" | "GONE"> {
    const outcome = (await this.pool.query<{ outcome: unknown }>(
      "SELECT identity.hold_run_question($1,$2,$3) AS outcome", [ownerRef, savedQuestionId, runId])).rows[0]?.outcome;
    if (outcome !== "HELD" && outcome !== "GONE") throw new TypeError("RUN_WAIT_QUESTION_OUTCOME_INVALID");
    return outcome;
  }

  /** Migration 0294: the person's kept questions whose run waits, or has started and whose removal is still to come. */
  async questionsAway(ownerRef: string): Promise<ReadonlySet<string>> {
    const ids = (await this.pool.query<{ ids: unknown }>("SELECT identity.read_away_questions($1) AS ids", [ownerRef])).rows[0]?.ids;
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) throw new TypeError("RUN_WAIT_QUESTION_ROW_INVALID");
    return new Set(ids as string[]);
  }

  /** Migration 0294: every active account's kept questions whose run can go back in line no more, oldest first. Outside any request only. */
  async servedQuestions(limit: number): Promise<ReadonlyArray<Readonly<{ ownerRef: string; savedQuestionId: string }>>> {
    const rows = (await this.pool.query<{ rows: unknown }>("SELECT identity.read_served_questions($1) AS rows", [limit])).rows[0]?.rows;
    if (!Array.isArray(rows)) throw new TypeError("RUN_WAIT_QUESTION_ROW_INVALID");
    return Object.freeze(rows.map((row: Readonly<Record<string, unknown>>) => {
      if (typeof row?.owner_ref !== "string" || typeof row.saved_question_id !== "string") throw new TypeError("RUN_WAIT_QUESTION_ROW_INVALID");
      return Object.freeze({ ownerRef: row.owner_ref, savedQuestionId: row.saved_question_id });
    }));
  }

  /** Asked by a start under the person's own lock. A run whose person has asked to delete it never starts, also while it is still in line. */
  async isWaiting(executor: Pick<PoolClient, "query">, runId: string): Promise<boolean> {
    const result = await executor.query<{ waiting: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM core.run_in_line_v WHERE run_id = $1) AND NOT debate_deletion.is_leaving($1) AS waiting", [runId]
    );
    return result.rows[0]?.waiting === true;
  }

  async waitingForOwner(ownerRef: string): Promise<ReadonlyArray<WaitingRunRef>> {
    const result = await this.pool.query<{ run_id: string; waiting_since: Date; waits_for_ais: AisWait | null }>(
      `SELECT run_id, waiting_since, core.run_waits_for_ais(run_id) AS waits_for_ais FROM core.run_in_line_v
       WHERE owner_ref = $1::uuid ORDER BY waiting_since, run_id`,
      [ownerRef]
    );
    return Object.freeze(result.rows.map(waitingRef));
  }

  async waitingForLegacyAsker(legacyAskerId: string): Promise<ReadonlyArray<WaitingRunRef>> {
    const result = await this.pool.query<{ run_id: string; waiting_since: Date; waits_for_ais: AisWait | null }>(
      `SELECT run_id, waiting_since, core.run_waits_for_ais(run_id) AS waits_for_ais FROM core.run_in_line_v
       WHERE legacy_asker_id = $1 ORDER BY waiting_since, run_id`,
      [legacyAskerId]
    );
    return Object.freeze(result.rows.map(waitingRef));
  }

  async oldestWaiting(limit: number): Promise<ReadonlyArray<WaitingRun>> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000) throw new TypeError("RUN_WAIT_LIMIT_INVALID");
    const result = await this.pool.query<WaitingRow>(
      `SELECT ${WAITING_COLUMNS} FROM core.run_in_line_v AS line ORDER BY waiting_since, run_id LIMIT $1`, [limit]
    );
    return Object.freeze(result.rows.map(waitingRun));
  }

  async readWaiting(runId: string): Promise<WaitingRun | null> {
    const result = await this.pool.query<WaitingRow>(
      `SELECT ${WAITING_COLUMNS} FROM core.run_in_line_v AS line WHERE run_id = $1`, [runId]
    );
    const row = result.rows[0];
    return row === undefined ? null : waitingRun(row);
  }

  /** How many runs wait (B6b's boot refuses a hosted register without the band while any does). */
  async countWaiting(): Promise<number> {
    const result = await this.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM core.run_in_line_v"
    );
    return Number(result.rows[0]?.count ?? "0");
  }

  /**
   * Budget spec §2.3 rule 1 (B6a) — DOES ANY WAITING RUN HOLD A NEW QUESTION
   * BACK? One statement, whatever the line's length. Yes for a run that waits for
   * the site (or has no reason yet: the careful side), and for a run recorded as
   * waiting for its own person whose block may have lifted, until the waker
   * measures it again. A run whose own person is still full holds nobody back, and
   * neither does one that waits for AIs (0294), whatever its next look.
   */
  async siteLineBlocking(now: Date): Promise<boolean> {
    return crossAccount("X22", async () => {
      const result = await this.pool.query<{ blocking: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM core.run_in_line_v AS line
           WHERE (line.waits_for IS DISTINCT FROM 'PERSON' OR ${PERSON_BLOCK_MAY_HAVE_LIFTED})
             AND core.run_waits_for_ais(line.run_id) IS NULL
             AND NOT EXISTS (SELECT 1 FROM billing.run_charge_scope AS funding WHERE funding.run_id=line.run_id AND funding.funding_kind='INTERNAL'
               AND billing.read_internal_run_state(line.run_id)='HELD')
         ) AS blocking`,
        [now]
      );
      return result.rows[0]?.blocking === true;
    });
  }

  /**
   * Budget spec §2.7 / §2.3 rule 1 (B7b) — THE RUNS WORTH TRYING THIS TICK,
   * oldest first, after `after` (a keyset cursor, never a fixed window): every
   * run waiting for the site (or with no reason yet), and a run recorded as
   * waiting for its own person only when that block may have lifted (the shared
   * predicate), when its reason is over an hour old — the backstop for a change
   * no event marks, such as a paid plan lapsing past its paid-through instant —
   * or while the process has not yet swept the whole line once (`everyPerson`:
   * a new register version arrives as a restart). A run whose own person is still
   * full is never read, however many wait. A run that waits for AIs (0294) is
   * `aisCandidates`' to read; with `waitsForAis` (nobody looks at the AIs) it is
   * read here, whatever its next look.
   */
  async wakeCandidates(input: Readonly<{
    now: Date;
    after: WaitingRunCursor | null;
    limit: number;
    everyPerson: boolean;
    waitsForAis?: boolean;
  }>): Promise<ReadonlyArray<WaitingRun>> {
    if (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 1_000) {
      throw new TypeError("RUN_WAIT_LIMIT_INVALID");
    }
    const result = await this.pool.query<WaitingRow>(
      `SELECT ${WAITING_COLUMNS} FROM core.run_in_line_v AS line
       WHERE ($2::timestamptz IS NULL OR (line.waiting_since, line.run_id) > ($2::timestamptz, $3::uuid))
         AND (line.waits_for IS DISTINCT FROM 'PERSON'
           OR $4::boolean
           OR line.reason_at <= $1::timestamptz - interval '1 hour'
           OR core.run_waits_for_ais(line.run_id) IS NOT NULL
           OR ${PERSON_BLOCK_MAY_HAVE_LIFTED})
         AND ($6::boolean OR core.run_waits_for_ais(line.run_id) IS NULL)
       ORDER BY line.waiting_since, line.run_id
       LIMIT $5`,
      [input.now, input.after?.waitingSince ?? null, input.after?.runId ?? null, input.everyPerson, input.limit, input.waitsForAis === true]
    );
    return Object.freeze(result.rows.map(waitingRun));
  }

  /** Migration 0294: one page of the runs that wait for AIs, oldest first, after `after`. */
  async aisCandidates(input: Readonly<{ after: WaitingRunCursor | null; limit: number }>): Promise<ReadonlyArray<WaitingRun>> {
    if (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 1_000) throw new TypeError("RUN_WAIT_LIMIT_INVALID");
    const result = await this.pool.query<WaitingRow>(
      `SELECT ${WAITING_COLUMNS} FROM core.run_in_line_v AS line
       WHERE ($1::timestamptz IS NULL OR (line.waiting_since, line.run_id) > ($1::timestamptz, $2::uuid))
         AND core.run_waits_for_ais(line.run_id) IS NOT NULL
       ORDER BY line.waiting_since, line.run_id
       LIMIT $3`,
      [input.after?.waitingSince ?? null, input.after?.runId ?? null, input.limit]
    );
    return Object.freeze(result.rows.map(waitingRun));
  }

  /** Migration 0294: which of these runs are back in line now; inside a request, only the caller's own. */
  async backInLine(runIds: readonly string[]): Promise<ReadonlySet<string>> {
    if (runIds.length === 0) return new Set();
    const result = await this.pool.query<{ run_id: string }>(
      "SELECT asked.run_id::text AS run_id FROM unnest($1::uuid[]) AS asked(run_id) WHERE core.run_is_back_in_line(asked.run_id)", [runIds]);
    return new Set(result.rows.map((row) => row.run_id));
  }

  /** Migration 0294: when an AI's checks began to fail, its first ABSENT one after its last HEALTHY one; null when none did since. */
  async absentSince(providerRef: string): Promise<Date | null> {
    return (await this.pool.query<{ since: Date | null }>("SELECT core.provider_absent_since($1) AS since", [providerRef])).rows[0]?.since ?? null;
  }

  /** Migration 0294: how many wait for AIs at `at`, for the team's counts. */
  async countWaitingForAis(at: Date): Promise<AisWaitCounts> {
    const row = (await this.pool.query<{ debates: number; digs: number; people: number; oldest_seconds: number | null }>(
      "SELECT debates, digs, people, oldest_seconds FROM core.count_ais_wait($1)", [at])).rows[0];
    if (row === undefined) throw new TypeError("RUN_AIS_WAIT_COUNT_MISSING");
    return Object.freeze({ debates: row.debates, digs: row.digs, people: row.people, oldestSeconds: row.oldest_seconds });
  }
}
