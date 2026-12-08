import type { Pool } from "pg";
import type { StaffContext } from "@debateai/kernel";
import { reportQuery } from "./ai-cost.js";

/**
 * The AI problems page on the Team page (migration 0234): the AI calls of a span of days that were cut off, refused by their
 * step's check or not answered, the backups asked, how each ended, and the tasks that ended failed, read through the
 * database's staff door staff.read_ai_problems_v2 (0235), which lets in the Owner, and a member who may read AI work while the
 * server offers the reading, with no charge in a member's answer. Run on the
 * API's billing role, as the AI cost reads are, in its own transaction under the same time limit (`reportQuery`). Ids, codes, counts,
 * amounts and times only. The answer comes back as the database wrote it; the API arranges it (`@debateai/budget`'s
 * buildAiProblemsPage) and checks it against the contract.
 */
export class PostgresAiProblemsRepository {
  constructor(private readonly pool: Pool) {}

  /**
   * The last `days` UTC days (1 to 30). `offered` is the server's IMPROVE_READING_OFFERED: a reader is refused while it is off. A
   * reader's answer carries no charge (`money` false); the Owner's carries them all (`money` true).
   */
  async readSpan(context: StaffContext, tokenHash: string, days: number, offered: boolean): Promise<unknown> {
    return (await reportQuery<{ problems: unknown }>(this.pool, "SELECT staff.read_ai_problems_v2($1::jsonb,$2,$3,$4) AS problems",
      [context, tokenHash, days, offered]))?.problems ?? null;
  }
}
