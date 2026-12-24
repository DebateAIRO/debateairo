import type { Pool } from "pg";

/** Content-free facts for one publication check attempt (SPEC-v2 R10). */
export type PublicationCheckRecordRow = Readonly<{
  run_id: string;
  /** When the attempt began, by the caller's clock; a stored row carries the database's own time (`record`). */
  attempted_at: Date | string;
  outcome: "ALLOW" | "BLOCK" | "UNSURE" | "UNAVAILABLE";
  failure_cause:
    | "JUDGE_TRANSPORT_FAILED"
    | "JUDGE_HTTP_STATUS"
    | "JUDGE_DEADLINE"
    | "JUDGE_ANSWER_NOT_JSON"
    | "JUDGE_ANSWER_SCHEMA"
    | "JUDGE_ANSWER_UNKNOWN_PART"
    | "JUDGE_DOOR_REFUSED"
    | "JUDGE_NOT_CONFIGURED"
    | null;
  /** Rules 1 and 2 of the content rule; 3, the check's own, personal details of a private person. */
  rules: readonly (1 | 2 | 3)[];
  part_kinds: readonly ("QUESTION" | "SUMMARY" | "ARGUMENTS" | "REVIEWS" | "STORY")[];
  ground: "TERMS" | "TERMS_AND_POSSIBLY_ILLEGAL" | "PERSONAL_DATA" | null;
  judge_provider_ref: string | null;
  judge_model_id: string | null;
  policy_version: string;
  judge_call_count: number;
}>;

export class PostgresPublicationCheckRecordRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  /**
   * One attempt's row, at the database's own time: what reads it (0206's reasons of a refused dig) asks which check came before a mark that
   * carries the database's time, and the clock of the machine that asked may be ahead of it.
   */
  async record(row: PublicationCheckRecordRow): Promise<void> {
    await this.pool.query(`
      INSERT INTO serve.publication_check_record (
        run_id, attempted_at, outcome, failure_cause, rules, part_kinds, ground,
        judge_provider_ref, judge_model_id, policy_version, judge_call_count
      ) VALUES ($1,clock_timestamp(),$2,$3,$4,$5,$6,$7,$8,$9,$10)
    `, [
      row.run_id, row.outcome, row.failure_cause, row.rules,
      row.part_kinds, row.ground, row.judge_provider_ref, row.judge_model_id,
      row.policy_version, row.judge_call_count
    ]);
  }
}
