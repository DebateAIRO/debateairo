import type { Pool } from "pg";

/**
 * The report by email (migration 0198), through its definers only.
 *  - `PostgresReportMailWishRepository.wish` runs on the API's request pool under the person's own session, where the
 *    database asks whose connection it is: the press of "Write my report" keeps the person's tick with the version it
 *    started or joined.
 *  - `PostgresReportMailSweepRepository` is the cross-account marker's alone, so it is called outside any request, where the
 *    API's pool reaches its system login: it claims the wishes whose version is ready, reads one under its claim and settles it.
 * Ids, a language and outcomes only: no address leaves here but sealed, and no report text is read here.
 */
export class PostgresReportMailWishRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  /**
   * Keeps the wish for the version the press answered: publication null names the private closing of the run's investigation,
   * otherwise the public report with that number on that publication. True when a wish now stands for it (a second press keeps
   * the first one's); false when the version is not one this account's press could have started.
   */
  async wish(input: Readonly<{ ownerRef: string; runId: string; publicationRef: string | null; reportVersion: number; mailLocale: string }>): Promise<boolean> {
    const result = await this.pool.query<{ value: unknown }>(
      "SELECT identity.wish_report_mail($1::uuid,$2::uuid,$3::uuid,$4::integer,$5::text) AS value",
      [input.ownerRef, input.runId, input.publicationRef, input.reportVersion, input.mailLocale]);
    return result.rows[0]?.value === true;
  }
}

export type ReportMailClaim = Readonly<{ wishId: string; claimToken: string; attempts: number }>;
/** What the sweep may know of one claimed wish: the account (active), the debate pressed, the public page's link and the mail language. */
export type ReportMailWish = Readonly<{
  userId: string; ownerRef: string; runId: string; publicationRef: string | null; mailLocale: string; emailCiphertext: unknown;
}>;
export type ReportMailOutcome = "SENT" | "RETRY" | "DROPPED";
/** How a wish stands after its try: settled SENT or DROPPED, waiting for its next try, or given up after the last one. */
export type ReportMailSettled = "SENT" | "RETRY" | "GAVE_UP" | "DROPPED";

/** The mail sweep's three steps (the cross-account marker; the API's system login outside any request). */
export class PostgresReportMailSweepRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  /** Settles the wishes whose version will never be written, then claims at most `limit` ready ones for 15 minutes. */
  async claim(limit: number): Promise<readonly ReportMailClaim[]> {
    const result = await this.pool.query<{ wish_id: string; claim_token: string; attempts: number }>(
      "SELECT wish_id, claim_token, attempts FROM identity.claim_report_mail_wishes($1::integer)", [limit]);
    return Object.freeze(result.rows.map((row) => Object.freeze({ wishId: row.wish_id, claimToken: row.claim_token, attempts: row.attempts })));
  }

  /** Null: the claim ran out, or the account is not active now. */
  async read(claim: ReportMailClaim): Promise<ReportMailWish | null> {
    return (await this.pool.query<{ value: ReportMailWish | null }>(
      "SELECT identity.read_report_mail_wish($1::uuid,$2::uuid) AS value", [claim.wishId, claim.claimToken])).rows[0]?.value ?? null;
  }

  /** Null: the claim was no longer live, and nothing changed. */
  async complete(claim: ReportMailClaim, outcome: ReportMailOutcome): Promise<ReportMailSettled | null> {
    const value = (await this.pool.query<{ value: unknown }>(
      "SELECT identity.complete_report_mail_wish($1::uuid,$2::uuid,$3::text) AS value", [claim.wishId, claim.claimToken, outcome])).rows[0]?.value;
    return value === "SENT" || value === "RETRY" || value === "GAVE_UP" || value === "DROPPED" ? value : null;
  }
}
