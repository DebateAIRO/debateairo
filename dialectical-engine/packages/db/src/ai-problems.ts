import type { Pool } from "pg";
import type { StaffContext } from "@debateai/kernel";
import { reportQuery } from "./ai-cost.js";

/**
 * The AI problems page on the Team page (migration 0234): the AI calls of a span of days that were cut off, refused by their
 * step's check or not answered, the backups asked, how each ended, and the tasks that ended failed, read through the
 * database's staff door staff.read_ai_problems_v3 (0240: 0235's door to the next version of the read, whose backup rule also knows
 * a path debate's backup writer, a runner-up after a key with no seat suffix and a contribution check's second maker), which lets
 * in the Owner, and a member who may read AI work while the server offers the reading, with no charge in a member's answer. Run on the
 * API's billing role, as the AI cost reads are, in its own transaction under the same time limit (`reportQuery`). Ids, codes, counts,
 * amounts and times only. The answer comes back as the database wrote it; the API arranges it (`@debateai/budget`'s
 * buildAiProblemsPage) and checks it against the contract. Beside it, every AI call of one debate (migration 0236, read through
 * 0240's staff.read_debate_ai_calls_v3: 0238's, which adds what each call wrote to the vendor's prompt cache, with those backups
 * marked too), behind the same door rule, arranged by buildAiCallsPage.
 */
export class PostgresAiProblemsRepository {
  constructor(private readonly pool: Pool) {}

  /**
   * The last `days` UTC days (1 to 30). `offered` is the server's IMPROVE_READING_OFFERED: a reader is refused while it is off. A
   * reader's answer carries no charge (`money` false); the Owner's carries them all (`money` true).
   */
  async readSpan(context: StaffContext, tokenHash: string, days: number, offered: boolean): Promise<unknown> {
    return (await reportQuery<{ problems: unknown }>(this.pool, "SELECT staff.read_ai_problems_v3($1::jsonb,$2,$3,$4) AS problems",
      [context, tokenHash, days, offered]))?.problems ?? null;
  }

  /**
   * Every AI call of one debate's tree (migration 0236), through the same door rule: the debate named by its own id, a dig's or its
   * public page's; the next 500 calls in the order they ended after the call `after` names (null for the first page); with
   * `problems`, the problem calls only. Null when the id names no debate. A reader's answer carries no charge (`money` false).
   * Each call also says what it wrote to the vendor's prompt cache (0238), and its backups are marked by 0240's rule (0240's door;
   * the earlier doors stay for the release before).
   */
  async readDebateCalls(context: StaffContext, tokenHash: string, ref: string, after: number | null, problems: boolean, offered: boolean): Promise<unknown> {
    return (await reportQuery<{ calls: unknown }>(this.pool, "SELECT staff.read_debate_ai_calls_v3($1::jsonb,$2,$3::uuid,$4::bigint,$5,$6) AS calls",
      [context, tokenHash, ref, after, problems, offered]))?.calls ?? null;
  }
}
