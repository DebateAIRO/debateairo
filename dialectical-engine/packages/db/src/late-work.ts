import type { Pool, PoolClient } from "pg";
import type { StaffContext } from "@debateai/kernel";
import { guardedAuthorityQuery } from "./staff-access.js";

/**
 * Late, not lost (migration 0242), through its definers only. A story or a report whose writers all failed on our side is kept as
 * late and tried again; ids, codes and times pass here, and for a story its own material, sealed by the caller under the debate's
 * key (carrier `LATE_WORK_CARRIER`, bound to the story's answer id) and handed back sealed.
 *  - The runner (outside any request: the cross-account marker): the first failure (`open`), the late stories due (`readStoriesDue`),
 *    each try before it calls any AI (`takeTry`), a try that failed (`recordFailure`) and the item's end (`end`).
 *  - The person's page (the request login inside the owner's own request): the debate's items still late (`readOwn`).
 *  - The team (the API's billing role through the staff doors): the list (`readList`) and "Try again" (`press`).
 *  - The team's email (the API's system login outside any request): `claimMail`, `completeMail`.
 */
type Executor = Pick<Pool, "query"> | PoolClient;

/** The carrier a late story's material is sealed under (packages/crypto CONTENT_CARRIERS), bound to the story's answer id. */
export const LATE_WORK_CARRIER = "identity.late_work" as const;

export type LateWorkKind = "STORY" | "REPORT" | "PUBLIC_REPORT";
export type LateWorkState = "RETRYING" | "GIVEN_UP" | "FINISHED" | "ENDED";
/** A sealed value and its attestation, as the caller sealed it under the run's key (packages/db index.ts, the attested seal). */
export type LateWorkSealed = Readonly<{ envelope: unknown; attestation: Buffer }>;

export type LateWorkOpen = Readonly<{
  kind: LateWorkKind; itemId: string; runId: string; failureCode: string;
  /** A story's answer version; null otherwise. */
  answerVersion: number | null;
  /** A report's closing; null for a story. */
  investigationId: string | null; reportVersion: number | null;
  /** A story's material, sealed; null for a report. */
  material: LateWorkSealed | null;
}>;

export type LateStoryDue = Readonly<{ item_id: string; run_id: string; answer_version: number; round: number; tries: number; content: unknown }>;
export type LateWorkTry = Readonly<{
  outcome: "NONE" | "TAKEN" | "NOT_DUE" | LateWorkState;
  round: number | null; tries: number | null;
  /** The last failure's code, once the item is over (given up, finished or ended). */
  lastFailureCode: string | null;
}>;

/** One item still late, as the debate's own page reads it. */
export type LateWorkOwnItem = Readonly<{
  kind: LateWorkKind; item_id: string; answer_version: number | null; investigation_id: string | null; report_version: number | null;
  state: "RETRYING" | "GIVEN_UP";
}>;

/** One item as the team's list shows it: ids, codes, counts and times; never the account or the material. */
export type LateWorkListed = Readonly<{
  kind: LateWorkKind; item_id: string; run_id: string; answer_version: number | null; investigation_id: string | null;
  report_version: number | null; first_failed_at: string; round: number; tries: number; last_tried_at: string;
  last_failure_code: string; next_try_at: string; state: LateWorkState; state_at: string; pressed_at: string | null;
  mail_state: "QUEUED" | "SENT" | "FAILED" | null;
}>;
export type LateWorkList = Readonly<{ items: readonly LateWorkListed[]; may_press: boolean }>;
export type LateWorkPressed = Readonly<{ outcome: "PRESSED" | "ALREADY" | "NOT_FOUND" | "NOT_LIVE" | "NOT_STUCK"; round: number | null }>;

/** One claimed email: ids and codes only. */
export type LateWorkMailClaim = Readonly<{
  kind: LateWorkKind; item_id: string; run_id: string; answer_version: number | null; investigation_id: string | null;
  report_version: number | null; round: number; tries: number; last_failure_code: string; claim: string;
}>;

/** The runner's (the cross-account marker). */
export class PostgresLateWorkRunnerRepository {
  constructor(private readonly pool: Executor) {}

  /** The first failure of an item: OPENED, ALREADY (late already, nothing changes) or NOT_LIVE (nothing is kept). */
  async open(input: LateWorkOpen): Promise<"OPENED" | "ALREADY" | "NOT_LIVE"> {
    return (await this.pool.query<{ outcome: "OPENED" | "ALREADY" | "NOT_LIVE" }>(
      "SELECT identity.open_late_work($1,$2::uuid,$3::uuid,$4,$5::uuid,$6,$7,$8::jsonb,$9) AS outcome",
      [input.kind, input.itemId, input.runId, input.answerVersion, input.investigationId, input.reportVersion, input.failureCode,
        input.material === null ? null : JSON.stringify(input.material.envelope), input.material?.attestation ?? null])).rows[0]!.outcome;
  }

  /** The late stories whose next try may start, oldest first, each with its material as sealed. */
  async readStoriesDue(limit: number): Promise<readonly LateStoryDue[]> {
    return (await this.pool.query<{ due: LateStoryDue[] }>("SELECT identity.read_late_stories_due($1) AS due", [limit])).rows[0]!.due;
  }

  /** Before a try calls any AI. NONE when the item is not late: a first write goes on as before. */
  async takeTry(kind: LateWorkKind, itemId: string): Promise<LateWorkTry> {
    const taken = (await this.pool.query<{ taken: { outcome: LateWorkTry["outcome"]; round?: number; tries?: number; last_failure_code?: string } }>(
      "SELECT identity.take_late_work_try($1,$2::uuid) AS taken", [kind, itemId])).rows[0]!.taken;
    return Object.freeze({ outcome: taken.outcome, round: taken.round ?? null, tries: taken.tries ?? null,
      lastFailureCode: taken.last_failure_code ?? null });
  }

  /** A try that failed: RETRYING, GIVEN_UP (the day is over, or `final`: no later try can help), or NOT_LATE. */
  async recordFailure(kind: LateWorkKind, itemId: string, failureCode: string, final: boolean): Promise<"RETRYING" | "GIVEN_UP" | "NOT_LATE"> {
    return (await this.pool.query<{ outcome: "RETRYING" | "GIVEN_UP" | "NOT_LATE" }>(
      "SELECT identity.record_late_work_failure($1,$2::uuid,$3,$4) AS outcome", [kind, itemId, failureCode, final])).rows[0]!.outcome;
  }

  /** The item was written (FINISHED) or can no longer be (ENDED); its material goes. */
  async end(kind: LateWorkKind, itemId: string, outcome: "FINISHED" | "ENDED"): Promise<"RECORDED" | "NOT_LATE"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "NOT_LATE" }>(
      "SELECT identity.end_late_work($1,$2::uuid,$3) AS outcome", [kind, itemId, outcome])).rows[0]!.outcome;
  }
}

/** The person's page (the request login inside the owner's own request). */
export class PostgresLateWorkOwnerRepository {
  constructor(private readonly pool: Executor) {}

  /** The debate's items still late; empty when it has none or it is not this owner's to ask. */
  async readOwn(ownerRef: string, runId: string): Promise<readonly LateWorkOwnItem[]> {
    return (await this.pool.query<{ late: LateWorkOwnItem[] | null }>(
      "SELECT identity.read_own_late_work($1::uuid,$2::uuid) AS late", [ownerRef, runId])).rows[0]?.late ?? [];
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

  /** "Try again": the Owner only, with the independent alert; its audit row is written in the same transaction. */
  async press(input: Readonly<{ context: StaffContext; tokenHash: string; kind: LateWorkKind; itemId: string; operationId: string;
    alert: unknown }>): Promise<LateWorkPressed> {
    return (await this.pool.query<{ pressed: LateWorkPressed }>("SELECT staff.press_late_work($1::jsonb,$2,$3,$4::uuid,$5::uuid,$6::jsonb) AS pressed",
      [input.context, input.tokenHash, input.kind, input.itemId, input.operationId, input.alert === null ? null : JSON.stringify(input.alert)]))
      .rows[0]!.pressed;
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
