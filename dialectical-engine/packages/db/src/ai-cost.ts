import type { Pool, QueryResultRow } from "pg";
import type { StaffContext } from "@debateai/kernel";

/**
 * The Owner's AI cost page on the Team page: the spend ledger's charges added up by the database's staff doors,
 * staff.read_ai_cost_v2 (a span of days), staff.read_ai_cost_debate_v2 (one debate, asked by the id of the debate, of one
 * of its digs or of its public page), each with what the site paid of those charges (0267), and staff.read_expected_comparison
 * (what the debates were expected to take, 0243).
 * Each asks TEAM_GRANT inside the database. Run on the API's billing role, as the
 * failed steps' list is. Ids, codes, counts and amounts only. The answers come back as the database wrote them; the
 * API arranges them (`@debateai/budget`'s buildAiCostPage and buildAiCostDebate) and checks them against the contract.
 */
/** How long one of the two reads may run before the database stops it. */
export const AI_COST_READ_TIMEOUT_MS = 10_000 as const;

/**
 * One read in its own transaction, stopped by the database after `AI_COST_READ_TIMEOUT_MS`. The staff checks' own
 * deadline is well under a second, because each answers one narrow question; the Owner's reports (these two, and the
 * AI problems' read) add up a span of the whole ledger, which takes seconds once the ledger is large, so they carry
 * their own limit and leave that one as it is. The limit is set for this transaction only, so the connection goes back
 * to the pool unchanged.
 */
export async function reportQuery<T extends QueryResultRow>(pool: Pool, sql: string, values: readonly unknown[]): Promise<T | undefined> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL statement_timeout='${AI_COST_READ_TIMEOUT_MS}ms'`);
    const result = await client.query<T>(sql, [...values]);
    await client.query("COMMIT");
    return result.rows[0];
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export class PostgresAiCostRepository {
  constructor(private readonly pool: Pool) {}

  /** The last `days` UTC days, with at most `limit` of the dearest debates, and what the site paid (0267). */
  async readSpan(context: StaffContext, tokenHash: string, days: number, limit: number): Promise<unknown> {
    return (await reportQuery<{ cost: unknown }>(this.pool, "SELECT staff.read_ai_cost_v2($1::jsonb,$2,$3,$4) AS cost",
      [context, tokenHash, days, limit]))?.cost ?? null;
  }

  /** One debate's charges and what the site paid of them (0267); null when the id names no debate, dig or public page. */
  async readDebate(context: StaffContext, tokenHash: string, ref: string): Promise<unknown> {
    return (await reportQuery<{ cost: unknown }>(this.pool, "SELECT staff.read_ai_cost_debate_v2($1::jsonb,$2,$3::uuid) AS cost",
      [context, tokenHash, ref]))?.cost ?? null;
  }

  /**
   * What the debates whose expected figure was stored in the last `days` UTC days were expected to take and took, at most `limit`
   * listed (0243's door, TEAM_GRANT asked inside the database before and after).
   */
  async readExpectedComparison(context: StaffContext, tokenHash: string, days: number, limit: number): Promise<unknown> {
    return (await reportQuery<{ comparison: unknown }>(this.pool, "SELECT staff.read_expected_comparison($1::jsonb,$2,$3,$4) AS comparison",
      [context, tokenHash, days, limit]))?.comparison ?? null;
  }
}
