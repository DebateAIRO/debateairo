import type { Pool, PoolClient } from "pg";
import type { StaffContext } from "@debateai/kernel";
import { guardedAuthorityQuery } from "./staff-access.js";

/**
 * A dig's last step and its later attempts (migration 0196). A public dig's write-back (its rewrite, the check, the climb above it and
 * the main answer) that ended in a failure on our side may be tried again, at most three attempts in all: by the runner's sweep once after
 * a new release (`PostgresDigAttemptRunnerRepository`, the cross-account marker's), or by the Owner on the Team page
 * (`PostgresFailedDigStepsRepository`, the API's billing role, through 0196's two staff doors). Ids, codes, models and times only.
 * Migration 0197: a private dig's rewrite (step REWRITE) has the same three attempts, opened and listed beside the public ones.
 */
type Executor = Pick<Pool, "query"> | PoolClient;

export type DigAttemptStep = "CONTRIBUTION" | "CLIMB" | "REWRITE";
export type DigAttemptOpened = Readonly<{ outcome: "OPENED" | "ALREADY" | "NOT_FOUND" | "NO_ATTEMPT_LEFT" | "NOT_FAILED"; attempt: number | null }>;
export type DigAttemptRead = Readonly<{
  attempt: number; step: DigAttemptStep; opened_by: "SWEEP" | "STAFF"; release_key: string | null; writer_ref: string | null; checker_ref: string | null;
  opened_at: string; ended_at: string | null; end_outcome: "FINISHED" | "FAILED" | null;
}>;
export type DigAttemptCandidate = Readonly<{
  dig_run_id: string; kind: DigAttemptStep; failed_at: string; failure_code: string | null; debate_failed: boolean; attempts: number; this_release: boolean;
}>;

/** The runner's (debateai_rls_all_accounts). */
export class PostgresDigAttemptRunnerRepository {
  constructor(private readonly pool: Executor) {}

  async open(input: Readonly<{ runId: string; step: DigAttemptStep; releaseKey: string }>): Promise<DigAttemptOpened> {
    // 0197: a private dig's rewrite has its own opener; the rows and the limit are 0196's.
    if (input.step === "REWRITE") {
      return (await this.pool.query<{ opened: DigAttemptOpened }>("SELECT identity.open_private_dig_attempt($1,'SWEEP',$2,NULL,NULL,NULL,NULL) AS opened",
        [input.runId, input.releaseKey])).rows[0]!.opened;
    }
    return (await this.pool.query<{ opened: DigAttemptOpened }>("SELECT identity.open_dig_attempt($1,$2,'SWEEP',$3,NULL,NULL,NULL,NULL) AS opened",
      [input.runId, input.step, input.releaseKey])).rows[0]!.opened;
  }

  async read(runId: string): Promise<readonly DigAttemptRead[]> {
    return (await this.pool.query<{ attempts: DigAttemptRead[] }>("SELECT identity.read_dig_attempts($1) AS attempts", [runId])).rows[0]!.attempts;
  }

  async recordEnd(runId: string, attempt: number, outcome: "FINISHED" | "FAILED"): Promise<"RECORDED" | "ALREADY" | "NOT_FOUND"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_FOUND" }>("SELECT identity.record_dig_attempt_end($1,$2,$3) AS outcome",
      [runId, attempt, outcome])).rows[0]!.outcome;
  }

  async readCandidates(since: Date, releaseKey: string, limit = 100): Promise<readonly DigAttemptCandidate[]> {
    const row = (await this.pool.query<{ listed: DigAttemptCandidate[]; private_listed: DigAttemptCandidate[] }>(
      "SELECT identity.read_dig_attempt_candidates($1,$2,$3) AS listed, identity.read_private_dig_attempt_candidates($1,$2,$3) AS private_listed",
      [since, releaseKey, limit])).rows[0]!;
    // Public and private digs, oldest failure first (0197's list beside 0196's).
    return [...row.listed, ...row.private_listed].sort((one, other) => Date.parse(one.failed_at) - Date.parse(other.failed_at)).slice(0, limit);
  }

  async readOpenClimbs(limit = 50): Promise<readonly Readonly<{ dig_run_id: string; attempt: number }>[]> {
    return (await this.pool.query<{ open: { dig_run_id: string; attempt: number }[] }>("SELECT identity.read_open_climb_attempts($1) AS open", [limit])).rows[0]!.open;
  }
}

/** One dig's last step as the Team page lists it (0196's identity.failed_dig_steps; 0197's private ones marked `private`, with no publication). */
export type FailedDigStep = Readonly<{
  private?: true | undefined; dig_run_id: string; debate_run_id: string; publication_ref: string | null; position_ref: string | null; pseudonym: string | null; contributed_at: string;
  outcome: "ALLOWED" | "REFUSED" | "UNAVAILABLE" | null; checked_at: string | null;
  levels: readonly Readonly<{ update_id: string; step: number; attempt: number; taken_at: string; outcome: string; failure_code: string | null;
    recorded_at: string | null; rounds: number | null; writer: string | null; checker: string | null }>[];
  answers: readonly Readonly<{ update_id: string; outcome: string; failure_code: string | null; recorded_at: string }>[];
  attempts: readonly DigAttemptRead[];
  failed_calls: readonly Readonly<{ call_site_key: string; subject: string; model: string; outcome: string; finished_at: string; reply_ref: string | null;
    parse_status: string | null; maker: string | null }>[];
  charged: Readonly<Record<string, number>>;
  panel: readonly string[];
}>;

/** The Owner's (the API's billing role, through 0196's staff doors, each asking TEAM_GRANT before and after). */
export class PostgresFailedDigStepsRepository {
  constructor(private readonly pool: Pool) {}

  async readList(context: StaffContext, tokenHash: string, days = 30, limit = 100): Promise<readonly FailedDigStep[]> {
    return (await guardedAuthorityQuery<{ steps: FailedDigStep[] }>(this.pool, "SELECT staff.read_failed_dig_steps($1::jsonb,$2,$3,$4) AS steps",
      [context, tokenHash, days, limit])).rows[0]!.steps;
  }

  async retry(input: Readonly<{ context: StaffContext; tokenHash: string; runId: string; step: DigAttemptStep; operationId: string;
    writerRef: string | null; checkerRef: string | null; alert: unknown }>): Promise<DigAttemptOpened> {
    return (await this.pool.query<{ opened: DigAttemptOpened }>("SELECT staff.open_dig_retry($1::jsonb,$2,$3,$4,$5,$6,$7,$8::jsonb) AS opened",
      [input.context, input.tokenHash, input.runId, input.step, input.operationId, input.writerRef, input.checkerRef,
        input.alert === null ? null : JSON.stringify(input.alert)])).rows[0]!.opened;
  }
}
