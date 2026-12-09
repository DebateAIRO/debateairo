import type { Pool, PoolClient } from "pg";
import type { StaffContext } from "@debateai/kernel";
import { guardedAuthorityQuery } from "./staff-access.js";
import type { PublicReportUnwritten } from "./public-tree.js";
import type { UnreportedClosing } from "./investigation-reports.js";

/**
 * Late, not lost (migration 0242), through its definers only. A story or a report whose writers all failed on our side is kept as
 * late and tried again; ids, codes and times pass here, and for a story its own material, sealed by the caller under the debate's
 * key (carrier `LATE_WORK_CARRIER`, bound to the story's answer id) and handed back sealed. The stored final state is the truth: an
 * item whose story or report is stored reads as over whatever its row still says.
 *  - The runner (outside any request: the cross-account marker): the first failure (`open`), the late stories and reports to act on
 *    (`readStoriesDue`, `readReportsDue`), each try before it calls any AI (`takeTry`), a try the gates had no room for (`wait`), a try
 *    that failed (`recordFailure`), the item's end (`end`) and the retention (`retire`).
 *  - The person's pages (the request login inside the owner's own request): the debate's items still late (`readOwn`), their own
 *    reports on a public page still late (`readOwnPublicReports`).
 *  - The team (the API's billing role through the staff doors): the list (`readList`) and "Try again" (`press`).
 *  - The team's email (the API's system login outside any request): `claimMail`, `completeMail`.
 */
type Executor = Pick<Pool, "query"> | PoolClient;

/** The carrier a late story's material is sealed under (packages/crypto CONTENT_CARRIERS), bound to the story's answer id. */
export const LATE_WORK_CARRIER = "identity.late_work" as const;

export type LateWorkKind = "STORY" | "REPORT" | "PUBLIC_REPORT";
export type LateWorkState = "RETRYING" | "GIVEN_UP" | "FINISHED" | "ENDED";
/** Why an item ended (0242's end reasons). */
export type LateWorkEndReason = "WRITTEN" | "FAILED_STORED" | "GONE" | "REOPENED" | "EXPIRED" | "UNREADABLE" | "WRITTEN_AGAIN";
/** Why its tries stopped: the day was over, the same failure twice at the same step, or no later try could help (money). */
export type LateWorkGivenUpReason = "DAY" | "REPEATED" | "FINAL";
/** A sealed value and its attestation, as the caller sealed it under the run's key (packages/db index.ts, the attested seal). */
export type LateWorkSealed = Readonly<{ envelope: unknown; attestation: Buffer }>;

export type LateWorkOpen = Readonly<{
  kind: LateWorkKind; itemId: string; runId: string; failureCode: string;
  /** Where the try stopped, in the runner's own short words (`[a-z0-9][a-z0-9:._-]{0,63}`). */
  step: string;
  /** The subject the first write's calls name; each later try's is `<baseSubject>:try-<n>`. */
  baseSubject: string;
  /** A story's answer version; null otherwise. */
  answerVersion: number | null;
  /** A report's closing; null for a story. */
  investigationId: string | null; reportVersion: number | null;
  /** A story's material, sealed; null for a report. */
  material: LateWorkSealed | null;
}>;
export type LateWorkOpened = "OPENED" | "ALREADY" | "CLOSED" | "NOT_LIVE";

export type LateStoryDue = Readonly<{ item_id: string; run_id: string; answer_version: number; round: number; tries: number; content: unknown }>;
/** A late public report to act on, as 0147's list gives it, with its item id. */
export type LatePublicReportDue = PublicReportUnwritten & Readonly<{ item_id: string }>;
export type LateWorkTry = Readonly<{
  outcome: "NONE" | "SETTLED" | "PAUSED" | "END_FAILED" | "EXPIRED" | "TAKEN" | "NOT_DUE" | "NO_ROOM" | LateWorkState;
  round: number | null; tries: number | null;
  /** The last failure's code and the step it stopped at. */
  lastFailureCode: string | null;
  lastFailureStep: string | null;
  /**
   * This try's take time when TAKEN, else the last try's (null when none was ever taken), as the database wrote it (microseconds kept:
   * it goes back unchanged to `markSiteSettled`).
   */
  lastTakenAt: string | null;
}>;
/** A late item whose handover is still owed, with the take time its handover marks up to. */
export type LateWorkSiteOwed = Readonly<{ kind: LateWorkKind; item_id: string; run_id: string; base_subject: string; last_taken_at: string }>;

/** One item still late, as the debate's own page reads it. */
export type LateWorkOwnItem = Readonly<{
  kind: LateWorkKind; item_id: string; answer_version: number | null; investigation_id: string | null; report_version: number | null;
  state: "RETRYING" | "GIVEN_UP";
}>;
/** One of the person's own reports on a public page still late. */
export type LateWorkOwnPublicReport = Readonly<{ report_version: number; state: "RETRYING" | "GIVEN_UP" }>;

/** One item as the team's list shows it: ids, codes, counts and times; never the account or the material. */
export type LateWorkListed = Readonly<{
  kind: LateWorkKind; item_id: string; run_id: string; answer_version: number | null; investigation_id: string | null;
  report_version: number | null; first_failed_at: string; round: number; tries: number; last_tried_at: string;
  last_failure_code: string; last_failure_step: string; next_try_at: string; state: LateWorkState; state_at: string;
  given_up_reason: LateWorkGivenUpReason | null; end_reason: LateWorkEndReason | null; pressed_at: string | null;
  /** The staff member who pressed "Try again" last (the Owner or a member given "may read AI work"); null when nobody pressed. */
  pressed_by: string | null;
  mail_state: "QUEUED" | "SENT" | "FAILED" | null;
}>;
export type LateWorkList = Readonly<{ items: readonly LateWorkListed[]; may_press: boolean }>;
/** What the site took over on some runs of one debate for late repeats (a later try's calls at a step an earlier one had paid for). */
export type LateWorkSiteShare = Readonly<{ site: Readonly<{ charge_micros: number; charges: number }> }>;
export type LateWorkPressed = Readonly<{
  outcome: "PRESSED" | "ALREADY" | "NOT_FOUND" | "NOT_LIVE" | "NOT_STUCK" | "MATERIAL_GONE" | "MONEY_USED"; round: number | null;
}>;

/** One claimed email, for one round that gave up: ids and codes only. */
export type LateWorkMailClaim = Readonly<{
  kind: LateWorkKind; item_id: string; run_id: string; answer_version: number | null; investigation_id: string | null;
  report_version: number | null; round: number; tries: number; last_failure_code: string; last_failure_step: string;
  given_up_reason: LateWorkGivenUpReason; claim: string;
}>;

/** The runner's (the cross-account marker). */
export class PostgresLateWorkRunnerRepository {
  constructor(private readonly pool: Executor) {}

  /** The first failure of an item: OPENED, ALREADY (late now), CLOSED (it was late and is over: store as before) or NOT_LIVE. */
  async open(input: LateWorkOpen): Promise<LateWorkOpened> {
    return (await this.pool.query<{ outcome: LateWorkOpened }>(
      "SELECT identity.open_late_work($1,$2::uuid,$3::uuid,$4,$5::uuid,$6,$7,$8,$9,$10::jsonb,$11) AS outcome",
      [input.kind, input.itemId, input.runId, input.answerVersion, input.investigationId, input.reportVersion, input.failureCode, input.step, input.baseSubject,
        input.material === null ? null : JSON.stringify(input.material.envelope), input.material?.attestation ?? null])).rows[0]!.outcome;
  }

  /** The late stories to act on (a next try due, or given up 30 days ago), oldest first, each with its material as sealed. */
  async readStoriesDue(limit: number): Promise<readonly LateStoryDue[]> {
    return (await this.pool.query<{ due: LateStoryDue[] }>("SELECT identity.read_late_stories_due($1) AS due", [limit])).rows[0]!.due;
  }

  /** The late closings to act on (a next try due, or given up and not stored yet), oldest first, as 0136's list gives them. */
  async readReportsDue(limit: number): Promise<readonly UnreportedClosing[]> {
    const due = (await this.pool.query<{ due: Array<{ investigation_id: string; report_version: number; root_run_id: string; closed_at: string }> }>(
      "SELECT identity.read_late_reports_due('REPORT',$1) AS due", [limit])).rows[0]!.due;
    return Object.freeze(due.map((row) => Object.freeze({ investigationId: row.investigation_id, reportVersion: row.report_version,
      rootRunId: row.root_run_id, closedAt: row.closed_at })));
  }

  /** The late public reports to act on, oldest first, as 0147's list gives them. */
  async readPublicReportsDue(limit: number): Promise<readonly LatePublicReportDue[]> {
    return (await this.pool.query<{ due: LatePublicReportDue[] }>("SELECT identity.read_late_reports_due('PUBLIC_REPORT',$1) AS due", [limit]))
      .rows[0]!.due;
  }

  /** Before a try calls any AI; nothing is counted here. NONE when the item is not late: a first write goes on as before. */
  async takeTry(kind: LateWorkKind, itemId: string): Promise<LateWorkTry> {
    const taken = (await this.pool.query<{ taken: { outcome: LateWorkTry["outcome"]; round?: number; tries?: number; last_failure_code?: string;
      last_failure_step?: string; last_taken_at?: string | null } }>("SELECT identity.take_late_work_try($1,$2::uuid) AS taken", [kind, itemId]))
      .rows[0]!.taken;
    return Object.freeze({ outcome: taken.outcome, round: taken.round ?? null, tries: taken.tries ?? null,
      lastFailureCode: taken.last_failure_code ?? null, lastFailureStep: taken.last_failure_step ?? null,
      lastTakenAt: typeof taken.last_taken_at === "string" ? taken.last_taken_at : null });
  }

  /** A taken try that did not run (the gates had no room, or it failed before it began): it waits, nothing is counted, its hold ends. */
  async wait(kind: LateWorkKind, itemId: string): Promise<"WAITING" | "NOT_LATE"> {
    return (await this.pool.query<{ outcome: "WAITING" | "NOT_LATE" }>("SELECT identity.wait_late_work_try($1,$2::uuid) AS outcome", [kind, itemId]))
      .rows[0]!.outcome;
  }

  /**
   * A try that failed at `step`: RETRYING, GIVEN_UP (the day is over; `final`: no later try can help; `repeatEnds` and the same code at
   * the same step as the try before), or NOT_LATE.
   */
  async recordFailure(kind: LateWorkKind, itemId: string, failure: Readonly<{ code: string; step: string; final: boolean; repeatEnds: boolean }>)
    : Promise<"RETRYING" | "GIVEN_UP" | "NOT_LATE"> {
    return (await this.pool.query<{ outcome: "RETRYING" | "GIVEN_UP" | "NOT_LATE" }>(
      "SELECT identity.record_late_work_failure($1,$2::uuid,$3,$4,$5,$6) AS outcome",
      [kind, itemId, failure.code, failure.step, failure.final, failure.repeatEnds])).rows[0]!.outcome;
  }

  /** The item was written (FINISHED) or is over (ENDED, with why); its material goes. The stored state decides FINISHED. */
  async end(kind: LateWorkKind, itemId: string, outcome: "FINISHED" | "ENDED", reason: LateWorkEndReason): Promise<"RECORDED" | "NOT_LATE"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "NOT_LATE" }>(
      "SELECT identity.end_late_work($1,$2::uuid,$3,$4) AS outcome", [kind, itemId, outcome, reason])).rows[0]!.outcome;
  }

  /** The items whose share of calls the site is still owed and on which no try runs now, oldest first (1 to 50). */
  async readSiteOwed(limit: number): Promise<readonly LateWorkSiteOwed[]> {
    return (await this.pool.query<{ owed: LateWorkSiteOwed[] }>("SELECT identity.read_late_work_site_owed($1) AS owed", [limit])).rows[0]!.owed;
  }

  /**
   * The site was handed the item's share of the calls of every try taken up to `upTo`: the take time read BEFORE the handover began
   * (`LateWorkTry.lastTakenAt` after a try's calls, `LateWorkSiteOwed.last_taken_at` in the sweep), never "now".
   */
  async markSiteSettled(kind: LateWorkKind, itemId: string, upTo: string): Promise<"RECORDED" | "NOT_FOUND"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "NOT_FOUND" }>(
      "SELECT identity.mark_late_work_site_settled($1,$2::uuid,$3::timestamptz) AS outcome", [kind, itemId, upTo])).rows[0]!.outcome;
  }

  /** The retention, at most `limit` rows a call: ended rows 30 days on, and a given-up report's row. How many changed. */
  async retire(limit: number): Promise<number> {
    return (await this.pool.query<{ changed: number }>("SELECT identity.retire_late_work($1) AS changed", [limit])).rows[0]!.changed;
  }
}

/** The person's pages (the request login inside the owner's own request). */
export class PostgresLateWorkOwnerRepository {
  constructor(private readonly pool: Executor) {}

  /** The debate's items still late; empty when it has none or it is not this owner's to ask. */
  async readOwn(ownerRef: string, runId: string): Promise<readonly LateWorkOwnItem[]> {
    return (await this.pool.query<{ late: LateWorkOwnItem[] | null }>(
      "SELECT identity.read_own_late_work($1::uuid,$2::uuid) AS late", [ownerRef, runId])).rows[0]?.late ?? [];
  }

  /** The person's own reports on one public page still late, newest first; empty for anyone else. */
  async readOwnPublicReports(ownerRef: string, publicationRef: string): Promise<readonly LateWorkOwnPublicReport[]> {
    return (await this.pool.query<{ late: LateWorkOwnPublicReport[] | null }>(
      "SELECT identity.read_own_late_public_reports($1::uuid,$2::uuid) AS late", [ownerRef, publicationRef])).rows[0]?.late ?? [];
  }
}

/** The team's (the API's billing role, through 0242's doors, each asking its door before and after). */
export class PostgresLateWorkStaffRepository {
  constructor(private readonly pool: Pool) {}

  /** The last `days` UTC days (1 to 30) and every item still late. `offered` is the server's IMPROVE_READING_OFFERED. */
  async readList(context: StaffContext, tokenHash: string, days: number, offered: boolean): Promise<LateWorkList> {
    return (await guardedAuthorityQuery<{ list: LateWorkList }>(this.pool, "SELECT staff.read_late_work($1::jsonb,$2,$3,$4) AS list",
      [context, tokenHash, days, offered])).rows[0]!.list;
  }

  /**
   * "Try again": the Owner, or a member given "may read AI work" while `offered` (the server's IMPROVE_READING_OFFERED), with the
   * independent alert; its audit row, naming who pressed, is written in the same transaction.
   */
  async press(input: Readonly<{ context: StaffContext; tokenHash: string; kind: LateWorkKind; itemId: string; operationId: string;
    alert: unknown; offered: boolean }>): Promise<LateWorkPressed> {
    return (await this.pool.query<{ pressed: LateWorkPressed }>("SELECT staff.press_late_work($1::jsonb,$2,$3,$4::uuid,$5::uuid,$6::jsonb,$7) AS pressed",
      [input.context, input.tokenHash, input.kind, input.itemId, input.operationId, input.alert === null ? null : JSON.stringify(input.alert), input.offered]))
      .rows[0]!.pressed;
  }

  /** The Owner's alone: what the site took over on these runs of one debate for late repeats (1 to 600 runs). */
  async readSiteShare(context: StaffContext, tokenHash: string, runIds: readonly string[]): Promise<LateWorkSiteShare> {
    return (await guardedAuthorityQuery<{ share: LateWorkSiteShare }>(this.pool, "SELECT staff.read_site_share($1::jsonb,$2,$3::uuid[]) AS share",
      [context, tokenHash, [...runIds]])).rows[0]!.share;
  }
}

/** A late story the API may grant room to now (0242's list), with what the estimate prices one write of it by. */
export type LateWorkRoomDue = Readonly<{ item_id: string; run_id: string; envelope_basis: unknown; discovered_panel: unknown;
  composition_budget_tier: unknown; register_version: number }>;

/**
 * One grant's own transaction, opened before the admission lock is taken, so the lock never waits for a connection. `grant` runs the
 * grant and commits it; the database stops each of its statements after `LATE_WORK_GRANT.statementMs`. `close` returns the connection,
 * and a grant not committed by then is never committed.
 */
export type LateWorkRoomGrant = Readonly<{ grant: (itemId: string) => Promise<"GRANTED" | "NOT_DUE">; close: () => void }>;
export const LATE_WORK_GRANT = Object.freeze({ statementMs: 1_000 });

/** The API's grant of room for late stories' tries (its system login outside any request). */
export class PostgresLateWorkRoomRepository {
  constructor(private readonly pool: Pick<Pool, "query" | "connect">) {}

  async readRoomDue(limit: number): Promise<readonly LateWorkRoomDue[]> {
    return (await this.pool.query<{ due: LateWorkRoomDue[] }>("SELECT identity.read_late_work_room_due($1) AS due", [limit])).rows[0]!.due;
  }

  /** GRANTED: the room is held from now for two minutes or until the try is taken; NOT_DUE: the story is not on the list now. */
  async openGrant(): Promise<LateWorkRoomGrant> {
    const client = await this.pool.connect();
    let done = false;
    const close = (error?: Error): void => {
      if (done) return;
      done = true;
      client.release(error);
    };
    try {
      await client.query("BEGIN");
      await client.query(`SET LOCAL statement_timeout = '${String(LATE_WORK_GRANT.statementMs)}ms'`);
    } catch (error) {
      close(error instanceof Error ? error : new Error("LATE_WORK_GRANT_UNOPENED"));
      throw error;
    }
    return Object.freeze({
      grant: async (itemId: string) => {
        if (done) throw new TypeError("LATE_WORK_GRANT_CLOSED");
        try {
          const outcome = (await client.query<{ outcome: "GRANTED" | "NOT_DUE" }>(
            "SELECT identity.grant_late_work_room('STORY',$1::uuid) AS outcome", [itemId])).rows[0]!.outcome;
          await client.query("COMMIT");
          close();
          return outcome;
        } catch (error) {
          // A connection whose grant or COMMIT failed is destroyed, never reused with the transaction possibly open.
          close(error instanceof Error ? error : new Error("LATE_WORK_GRANT_FAILED"));
          throw error;
        }
      },
      // Not committed: the connection is destroyed, so its transaction ends without the grant.
      close: () => { close(done ? undefined : new Error("LATE_WORK_GRANT_ABANDONED")); }
    });
  }
}

/** The team's email (the API's system login outside any request). */
export class PostgresLateWorkMailRepository {
  constructor(private readonly pool: Executor) {}

  async claimMail(limit: number): Promise<readonly LateWorkMailClaim[]> {
    return (await this.pool.query<{ claimed: LateWorkMailClaim[] }>("SELECT identity.claim_late_work_mail($1) AS claimed", [limit])).rows[0]!.claimed;
  }

  async completeMail(kind: LateWorkKind, itemId: string, claim: string, sent: boolean): Promise<"RECORDED" | "NOT_CLAIMED"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "NOT_CLAIMED" }>(
      "SELECT identity.complete_late_work_mail($1,$2::uuid,$3::uuid,$4) AS outcome", [kind, itemId, claim, sent])).rows[0]!.outcome;
  }
}
