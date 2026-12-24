import type { Pool } from "pg";
import type { StaffContext } from "@debateai/kernel";
import { guardedAuthorityQuery } from "./staff-access.js";

/**
 * Failed debates and digs on the Team page, and Reopen (migration 0257), through its definers only. Ids, codes, counts and times
 * pass here; never a word of a debate, a page or a reply, and no address but sealed.
 *  - The team (the API's billing role, through the staff doors, each asking its door before and after): the list (`readList`), one
 *    debate's facts before a press (`readReopenFacts`) and the press (`reopen`).
 *  - The person (the request login inside the person's own request): the "email me when it has finished" tick (`wish`, `read`).
 *  - The API's sweeps (the cross-account marker, outside any request): the presses waiting for room, the tick's mail, the support
 *    email of each failure and the twelve months' retire.
 * Migration 0261: the team's End of a debate or a dig that cannot be continued (`end`), the ends by themselves (`endWaiting`) and the
 * email that it cannot be continued (`claimEnded`); each debate's facts carry its end.
 * Migration 0268: the AI turns the runner skipped because our own code failed on them while the debate went on (`readSkippedTurns`,
 * behind the list's own rule), and their twelve months' retire beside the failure rows'. A skipped turn is never a failed debate.
 */
export type FailedTaskFailure = Readonly<{
  failure_no: number; work_item_id: string; failed_at: string; outcome: "PARKED" | "FAILED" | "NOT_RECORDED"; code: string;
  step: string | null; path_ref: string | null; call_site_key: string | null; place: string;
  mail_state: "QUEUED" | "SENT" | "FAILED" | "SKIPPED" | null;
  mail_skipped_reason: "BEFORE_STEP" | "SET_ASIDE" | "NOT_OURS" | "NOT_RECORDED" | "TOO_OLD" | null;
}>;
export type TeamReopenState = "REOPENED" | "WAITING" | "DROPPED";
export type TeamReopenDropped = "GONE" | "ACCOUNT" | "NOT_FAILED" | "NOT_CONTINUABLE" | "NOT_OURS";
export type TeamReopenRow = Readonly<{
  press_no: number; work_item_id: string; pressed_at: string; staff_id: string; state: TeamReopenState; reopen_no: number | null;
  reopened_at: string | null; room_expected_at: string | null; dropped_reason: TeamReopenDropped | null;
}>;
/** 0261: why a debate or dig was ended: one of the team's five reasons, or the site's own two. */
export type FailedRunEndReason = "NO_FIX" | "RECORD_BROKEN" | "MODEL_GONE" | "SETTINGS_GONE" | "TEAM_DECISION" | "FIFTH_REOPEN_FAILED" | "WAITED_A_YEAR";
/** 0261: a debate's end: when, by whom (a member of the team, or by itself with no member), and its reason. */
export type FailedRunEnd = Readonly<{
  ended_at: string; ended_by: "TEAM" | "FIFTH_REOPEN" | "YEAR"; staff_id: string | null; reason: FailedRunEndReason;
}>;
/** Where one debate or dig stands for the team (0257's core.failed_run_facts_internal). `owner_ref` only where the API needs the room. */
export type FailedRunFacts = Readonly<{
  run_id: string; debate_run_id: string; dig: boolean; erased: boolean; account: "ACTIVE" | "CLOSING" | "CLOSED";
  work_item_id: string; state: "OPEN" | "DONE" | "FAILED"; terminal_reason: string | null; failed_at: string | null;
  texts_kept_until: string | null; content_live: boolean; waived: boolean; settled: boolean; paused: boolean; reopened: boolean;
  failed_continues: number; team_presses: number; reopens: readonly TeamReopenRow[]; finished_mail: boolean;
  /** 0261: its end (null: not ended; absent: read by a database before 0261). */
  end?: FailedRunEnd | null;
}>;
export type FailedRunFactsWithOwner = FailedRunFacts & Readonly<{ owner_ref: string | null }>;
export type FailedTaskListed = FailedRunFacts & Readonly<{ newest_failure_at: string; failures: readonly FailedTaskFailure[] }>;
export type FailedTaskList = Readonly<{ items: readonly FailedTaskListed[]; may_press: boolean }>;

/** 0268: one skipped turn as the team's door lists it, with the debate it belongs to and whether its run is a dig of it. */
export type SkippedTurnListed = Readonly<{
  run_id: string; skip_no: number; work_item_id: string; skipped_at: string; outcome: "TURN_SKIPPED"; cause: "IN_TURN" | "NOT_SAVED";
  step: "MAKER_POSITION" | "EXPANSION" | "REVIEW"; code: string; path_ref: string | null; call_site_key: string; place: string;
  debate_run_id: string; dig: boolean;
}>;

export type FailedRunReopenOutcome = "REOPENED" | "WAITING" | "ALREADY" | "RUNNING" | "NOT_FAILED" | "NOT_CONTINUABLE" | "CHANGED"
  | "CAN_CONTINUE" | "USED_UP" | "BULK_FULL" | "SWITCHING" | "ENDED";
export type FailedRunReopened = Readonly<{
  outcome: FailedRunReopenOutcome; press_no: number | null; reopen_no: number | null; why: "GONE" | "ACCOUNT" | "NOT_CONTINUABLE" | null;
}>;
/** 0261's core.end_failed_run_internal: what one End did. */
export type FailedRunEndOutcome = "ENDED" | "ALREADY" | "ALREADY_ENDED" | "RUNNING" | "NOT_FAILED" | "CHANGED" | "NOT_CONTINUABLE" | "CAN_CONTINUE";
export type FailedRunEnded = Readonly<{ outcome: FailedRunEndOutcome; why: "NOT_OURS" | "GONE" | "ACCOUNT" | "NOT_CONTINUABLE" | null }>;
/** 0261: one debate or dig the sweep ended by itself (its team alarm row was written with it). */
export type FailedRunEndedByItself = Readonly<{ run_id: string; ended_by: "FIFTH_REOPEN" | "YEAR"; reason: "FIFTH_REOPEN_FAILED" | "WAITED_A_YEAR" }>;
/** The release a press moves an older release's debate to, as the person's Continue does (apps/api/src/month-pause.ts). */
export type FailedRunDestination = Readonly<{ releaseKey: string; registerVersion: number }> | null;

/**
 * A time as the database's jsonb writes it ("2027-01-11T10:20:50.799561+00:00") in the one form every reader takes, the ISO instant in
 * UTC ("2027-01-11T10:20:50.799Z"): the emails' date fields accept no other, and the page and the API read it the same way.
 */
function instant(value: string): string {
  return new Date(value).toISOString();
}
const instantOrNull = (value: string | null): string | null => value == null ? value : instant(value);

function reopenRowOf(row: TeamReopenRow): TeamReopenRow {
  return { ...row, pressed_at: instant(row.pressed_at), reopened_at: instantOrNull(row.reopened_at), room_expected_at: instantOrNull(row.room_expected_at) };
}

/** One debate's facts with every time in the ISO form. */
function factsOf<T extends FailedRunFacts>(facts: T): T {
  return { ...facts, failed_at: instantOrNull(facts.failed_at), texts_kept_until: instantOrNull(facts.texts_kept_until),
    reopens: (facts.reopens ?? []).map(reopenRowOf), end: facts.end == null ? null : { ...facts.end, ended_at: instant(facts.end.ended_at) } };
}

/** One listed debate with every time in the ISO form; one whose failures are all past twelve months lists none. */
function listedOf(item: FailedTaskListed): FailedTaskListed {
  return { ...factsOf(item), newest_failure_at: instant(item.newest_failure_at),
    failures: (item.failures ?? []).map((failure) => ({ ...failure, failed_at: instant(failure.failed_at) })) };
}

/** The team's (the API's billing role, through 0257's doors). */
export class PostgresFailedTasksStaffRepository {
  constructor(private readonly pool: Pool) {}

  /** The last `days` UTC days (1 to 30), and every debate waiting for a Reopen or for room. `offered`: IMPROVE_READING_OFFERED. */
  async readList(context: StaffContext, tokenHash: string, days: number, offered: boolean): Promise<FailedTaskList> {
    const list = (await guardedAuthorityQuery<{ list: FailedTaskList }>(this.pool, "SELECT staff.read_failed_tasks($1::jsonb,$2,$3,$4) AS list",
      [context, tokenHash, days, offered])).rows[0]!.list;
    return { ...list, items: list.items.map(listedOf) };
  }

  /**
   * 0267: the set-up failures whose email the day's share holds back today (QUEUED, not claimed today, the share of 5 used), under the
   * list's own rule; at most 500, newest first. Empty while the share has room.
   */
  async readSetupMailHeld(context: StaffContext, tokenHash: string, offered: boolean): Promise<readonly Readonly<{ run_id: string; failure_no: number }>[]> {
    return (await guardedAuthorityQuery<{ held: { run_id: string; failure_no: number }[] }>(this.pool,
      "SELECT staff.read_setup_mail_held($1::jsonb,$2,$3) AS held", [context, tokenHash, offered])).rows[0]!.held;
  }

  /**
   * 0268: the turns skipped in the last `days` UTC days (1 to 30), newest first, at most 500, under the list's own rule (`offered`:
   * IMPROVE_READING_OFFERED).
   */
  async readSkippedTurns(context: StaffContext, tokenHash: string, days: number, offered: boolean): Promise<readonly SkippedTurnListed[]> {
    const read = (await guardedAuthorityQuery<{ read: { items: SkippedTurnListed[] } }>(this.pool,
      "SELECT staff.read_skipped_turns($1::jsonb,$2,$3,$4) AS read", [context, tokenHash, days, offered])).rows[0]!.read;
    return read.items.map((item) => ({ ...item, skipped_at: instant(item.skipped_at) }));
  }

  /** One debate's facts before a press, with its owner for the room check (never shown); null for a run with no work item. */
  async readReopenFacts(context: StaffContext, tokenHash: string, runId: string, offered: boolean): Promise<FailedRunFactsWithOwner | null> {
    const facts = (await guardedAuthorityQuery<{ facts: FailedRunFactsWithOwner | null }>(this.pool,
      "SELECT staff.read_failed_run_reopen($1::jsonb,$2,$3::uuid,$4) AS facts", [context, tokenHash, runId, offered])).rows[0]?.facts ?? null;
    return facts === null ? null : factsOf(facts);
  }

  /**
   * The press: re-opened now (or waiting for room, `wait`), under `seenReason`, the terminal reason the API judged; its audit row,
   * naming who pressed, is written in the same transaction. `bulk`: one of "Reopen all"'s presses, at most 20 in a minute together.
   */
  async reopen(input: Readonly<{ context: StaffContext; tokenHash: string; runId: string; seenReason: string; operationId: string; alert: unknown;
    offered: boolean; wait: boolean; roomExpectedAt: Date | null; destination: FailedRunDestination; bulk?: boolean }>): Promise<FailedRunReopened> {
    return (await this.pool.query<{ pressed: FailedRunReopened }>(
      "SELECT staff.reopen_failed_run($1::jsonb,$2,$3::uuid,$4,$5::uuid,$6::jsonb,$7,$8,$9::timestamptz,$10,$11::bigint,$12) AS pressed",
      [input.context, input.tokenHash, input.runId, input.seenReason, input.operationId, input.alert === null ? null : JSON.stringify(input.alert),
        input.offered, input.wait, input.roomExpectedAt, input.destination?.releaseKey ?? null, input.destination?.registerVersion ?? null,
        input.bulk === true]))
      .rows[0]!.pressed;
  }

  /**
   * 0261: "End: cannot be continued", under `seenReason`, the terminal reason the API judged, with the API's lists of stops that are not
   * ours, and one of the team's five reasons. The end, the run's give-back (0123's waiver) and its audit row naming who pressed are
   * written in the same transaction.
   */
  async end(input: Readonly<{ context: StaffContext; tokenHash: string; runId: string; seenReason: string; notOurs: readonly string[]; reason: string;
    operationId: string; alert: unknown; offered: boolean }>): Promise<FailedRunEnded> {
    return (await this.pool.query<{ ended: FailedRunEnded }>(
      "SELECT staff.end_failed_run($1::jsonb,$2,$3::uuid,$4,$5::text[],$6,$7::uuid,$8::jsonb,$9) AS ended",
      [input.context, input.tokenHash, input.runId, input.seenReason, [...input.notOurs], input.reason, input.operationId,
        input.alert === null ? null : JSON.stringify(input.alert), input.offered])).rows[0]!.ended;
  }
}

/** One press waiting for room, with its debate's facts (its owner in them, for the room check only). */
export type WaitingReopen = Readonly<{ run_id: string; press_no: number; facts: FailedRunFactsWithOwner }>;
export type WaitingReopenTaken = Readonly<{ outcome: "REOPENED" | "WAITING" | "DROPPED" | "NOT_WAITING"; why: TeamReopenDropped | null }>;

/** The sweep of presses waiting for room (the API's system login outside any request). */
export class PostgresWaitingReopenRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  /** The presses waiting, oldest first (1 to 50); a waiting press whose debate can no longer be re-opened is dropped first. */
  async readWaiting(limit: number): Promise<readonly WaitingReopen[]> {
    return (await this.pool.query<{ waiting: WaitingReopen[] }>("SELECT core.read_waiting_reopens($1) AS waiting", [limit])).rows[0]!.waiting
      .map((waiting) => ({ ...waiting, facts: factsOf(waiting.facts) }));
  }

  /** Room was found: the re-open, with the same checks as the press. */
  async take(runId: string, pressNo: number, seenReason: string, destination: FailedRunDestination): Promise<WaitingReopenTaken> {
    return (await this.pool.query<{ taken: WaitingReopenTaken }>("SELECT core.take_waiting_reopen($1::uuid,$2,$3,$4,$5::bigint) AS taken",
      [runId, pressNo, seenReason, destination?.releaseKey ?? null, destination?.registerVersion ?? null])).rows[0]!.taken;
  }

  /** The API's rule found its stop is not ours any more: the press is dropped. */
  async drop(runId: string, pressNo: number): Promise<"DROPPED" | "NOT_WAITING"> {
    return (await this.pool.query<{ outcome: "DROPPED" | "NOT_WAITING" }>("SELECT core.drop_waiting_reopen($1::uuid,$2) AS outcome",
      [runId, pressNo])).rows[0]!.outcome;
  }

  /**
   * 0261: the waits that end by themselves (a fifth team Reopen that failed; failure records 12 months old while it still waits), at most
   * `limit` (1 to 100), each ended exactly as a press would with no member, its team alarm row written with it; `notOurs`: the API's lists
   * of stops that are not ours.
   */
  async endWaiting(limit: number, notOurs: readonly string[]): Promise<readonly FailedRunEndedByItself[]> {
    return (await this.pool.query<{ ended: FailedRunEndedByItself[] }>("SELECT core.end_waiting_runs($1,$2::text[]) AS ended",
      [limit, [...notOurs]])).rows[0]!.ended;
  }
}

export type FinishedMailWished = "ON" | "OFF" | "NOT_FAILED" | "NOT_OWNED";
export type WaitingMailWished = "ON" | "OFF" | "NOT_WAITING" | "NOT_OWNED";

/** The person's tick (the request login inside the person's own request, where the database asks whose connection it is). */
export class PostgresFinishedMailWishRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async wish(input: Readonly<{ ownerRef: string; runId: string; mailLocale: string; on: boolean }>): Promise<FinishedMailWished> {
    return (await this.pool.query<{ value: FinishedMailWished }>("SELECT identity.wish_finished_mail($1::uuid,$2::uuid,$3::text,$4) AS value",
      [input.ownerRef, input.runId, input.mailLocale, input.on])).rows[0]!.value;
  }

  /** Migration 0300: the same tick on a debate or dig that waits for AIs, or has started since its page looked. */
  async wishWaiting(input: Readonly<{ ownerRef: string; runId: string; mailLocale: string; on: boolean }>): Promise<WaitingMailWished> {
    return (await this.pool.query<{ value: WaitingMailWished }>("SELECT identity.wish_waiting_mail($1::uuid,$2::uuid,$3::text,$4) AS value",
      [input.ownerRef, input.runId, input.mailLocale, input.on])).rows[0]!.value;
  }

  /** Whether a tick waits on the person's own debate or dig (false for anyone else's). */
  async read(ownerRef: string, runId: string): Promise<boolean> {
    return (await this.pool.query<{ value: boolean | null }>("SELECT identity.read_finished_mail_wish($1::uuid,$2::uuid) AS value",
      [ownerRef, runId])).rows[0]?.value === true;
  }
}

export type FinishedMailClaim = Readonly<{ wishId: string; claimToken: string; attempts: number }>;
/** Migration 0300: a claimed tick of a debate or dig that was closed before it started; `code`: what stands after RUN_SETUP_FAILED:. */
export type UnstartedMailClaim = FinishedMailClaim & Readonly<{ code: string; isDig: boolean }>;
/** What the mail sweep may know of one claimed tick: the account (active), the debate or dig, the debate its link leads to, the language. */
export type FinishedMailWish = Readonly<{
  userId: string; ownerRef: string; runId: string; debateRunId: string; dig: boolean; mailLocale: string; emailCiphertext: unknown;
}>;
export type FinishedMailOutcome = "SENT" | "RETRY" | "DROPPED";
export type FinishedMailSettled = "SENT" | "RETRY" | "GAVE_UP" | "DROPPED";

/** The tick's mail sweep (the cross-account marker; the API's system login outside any request). */
export class PostgresFinishedMailSweepRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async claim(limit: number): Promise<readonly FinishedMailClaim[]> {
    const rows = (await this.pool.query<{ wish_id: string; claim_token: string; attempts: number }>(
      "SELECT wish_id::text, claim_token::text, attempts FROM identity.claim_finished_mails($1)", [limit])).rows;
    return Object.freeze(rows.map((row) => Object.freeze({ wishId: row.wish_id, claimToken: row.claim_token, attempts: row.attempts })));
  }

  /** 0261: the ticks of debates and digs that were ended, claimed the same way; read and settled by `read` and `complete`. */
  async claimEnded(limit: number): Promise<readonly FinishedMailClaim[]> {
    const rows = (await this.pool.query<{ wish_id: string; claim_token: string; attempts: number }>(
      "SELECT wish_id::text, claim_token::text, attempts FROM identity.claim_ended_mails($1)", [limit])).rows;
    return Object.freeze(rows.map((row) => Object.freeze({ wishId: row.wish_id, claimToken: row.claim_token, attempts: row.attempts })));
  }

  /**
   * Migration 0300: the ticks whose debate was closed before it started. First each tick goes along with a debate that was admitted again as
   * another run, and one whose person took the debate back is dropped.
   */
  async claimUnstarted(limit: number): Promise<readonly UnstartedMailClaim[]> {
    await this.pool.query("SELECT identity.follow_waiting_mails()");
    const rows = (await this.pool.query<{ wish_id: string; claim_token: string; attempts: number; code: string; is_dig: boolean }>(
      "SELECT wish_id::text, claim_token::text, attempts, code, is_dig FROM identity.claim_unstarted_mails($1)", [limit])).rows;
    return Object.freeze(rows.map((row) => Object.freeze({ wishId: row.wish_id, claimToken: row.claim_token, attempts: row.attempts,
      code: row.code, isDig: row.is_dig })));
  }

  async read(claim: FinishedMailClaim): Promise<FinishedMailWish | null> {
    return (await this.pool.query<{ value: FinishedMailWish | null }>("SELECT identity.read_finished_mail($1::uuid,$2::uuid) AS value",
      [claim.wishId, claim.claimToken])).rows[0]?.value ?? null;
  }

  async complete(claim: FinishedMailClaim, outcome: FinishedMailOutcome): Promise<FinishedMailSettled | null> {
    return (await this.pool.query<{ value: FinishedMailSettled | null }>("SELECT identity.complete_finished_mail($1::uuid,$2::uuid,$3) AS value",
      [claim.wishId, claim.claimToken, outcome])).rows[0]?.value ?? null;
  }
}

/** One claimed support email, for one failure row: ids, codes and the place, and its debate's facts (no owner). */
export type RunFailureMailClaim = Readonly<{
  run_id: string; failure_no: number; claim: string; work_item_id: string; failed_at: string; outcome: "PARKED" | "FAILED" | "NOT_RECORDED";
  code: string; step: string | null; path_ref: string | null; call_site_key: string | null; place: string; facts: FailedRunFacts | null;
}>;

/** The support email and the twelve months (the cross-account marker; the API's system login outside any request). */
export class PostgresRunFailureMailRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  /**
   * `notOurs`: the codes of stops that are not ours (the API's own lists: the walls and the path lists refused for good), never mailed.
   * `setupFaults` (0267): the set-up codes (after RUN_SETUP_FAILED:) that are a fault of ours, mailed too; absent, 0257's claim, which
   * mails no set-up failure.
   */
  async claim(limit: number, notOurs: readonly string[], setupFaults?: readonly string[]): Promise<readonly RunFailureMailClaim[]> {
    const claimed = setupFaults === undefined
      ? await this.pool.query<{ claimed: RunFailureMailClaim[] }>("SELECT core.claim_run_failure_mails($1,$2::text[]) AS claimed", [limit, [...notOurs]])
      : await this.pool.query<{ claimed: RunFailureMailClaim[] }>("SELECT core.claim_run_failure_mails_v2($1,$2::text[],$3::text[]) AS claimed",
        [limit, [...notOurs], [...setupFaults]]);
    return claimed.rows[0]!.claimed
      .map((claim) => ({ ...claim, failed_at: instant(claim.failed_at), facts: claim.facts === null ? null : factsOf(claim.facts) }));
  }

  /** Sent, not sent (tried again after 2, 4, 8 … minutes, at most eight tries), or skipped by the API's own rule. */
  async complete(claim: Pick<RunFailureMailClaim, "run_id" | "failure_no" | "claim">, result: "SENT" | "NOT_SENT" | "SKIPPED"): Promise<"RECORDED" | "NOT_CLAIMED"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "NOT_CLAIMED" }>("SELECT core.complete_run_failure_mail($1::uuid,$2,$3::uuid,$4,$5) AS outcome",
      [claim.run_id, claim.failure_no, claim.claim, result === "SENT", result === "SKIPPED"])).rows[0]!.outcome;
  }

  /**
   * Failure rows older than 12 months (and their emails), team presses as old, and (0268) skipped turns as old: at most `limit` of each a
   * call. How many went.
   */
  async retire(limit: number): Promise<number> {
    const failures = (await this.pool.query<{ retired: number }>("SELECT core.retire_run_failures($1) AS retired", [limit])).rows[0]!.retired;
    const skips = (await this.pool.query<{ retired: number }>("SELECT core.retire_run_turn_skips($1) AS retired", [limit])).rows[0]!.retired;
    return failures + skips;
  }
}
