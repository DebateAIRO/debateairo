import type { Pool, PoolClient } from "pg";
import type { CryptoEnvelope } from "@debateai/crypto";

/**
 * A failure says what and where (migration 0254), on the runner's pool (the cross-account marker, debateai_rls_all_accounts):
 * - `core.run_failure`: one row per failure of a run's work, written by packages/battery's WorkItemRepository in the transaction
 *   that parks the work item or records it FAILED (`RUN_FAILURE_INSERT`, inside a savepoint, so it never stops them).
 * - `identity.refused_prompt`: a prompt our own check refused before it was sent, sealed under the debate's key with the carrier
 *   below and bound to its prompt id. The first five of a run keep the prompt; later ones up to 200 the code and the call-site key;
 *   past 200 nothing. It goes with the debate's page texts (`wipe`, from the passage sweep) and with the debate (its attestation
 *   secret's cascade). Never a record of the AI calls: ledger.call_prompt keeps none of it.
 * - `core.run_turn_skip` (migration 0267): one row per AI turn the runner skipped because our own code failed on it, while the debate
 *   went on (`recordTurnSkip`). It is not a failure of the debate: no reader of `core.run_failure` reads it.
 * Ids, codes, keys and positions only in plain columns: the prompt itself stands only sealed.
 */
type Executor = Pick<Pool, "query"> | PoolClient;

export const REFUSED_PROMPT_CARRIER = "identity.refused_prompt" as const;
/** The first this many refused prompts of a run keep the prompt itself. */
export const REFUSED_PROMPTS_KEPT = 5 as const;

/** What happened after a failure of a run's work: parked for its one retry, recorded FAILED, or neither took. */
export type RunFailureOutcome = "PARKED" | "FAILED" | "NOT_RECORDED";

/** One failure's facts as 0254's core.run_failure keeps them. */
export type RunFailureFacts = Readonly<{
  code: string;
  step: string | null;
  pathRef: string | null;
  callSiteKey: string | null;
  /** `file:line function` frames of our own code, at most 8, together at most 2 KiB. */
  place: readonly string[];
  /** The refused prompt kept for this failure, by its own id (a number would be reused after the sweep took the run's prompts). */
  refusedPromptId: string | null;
}>;

/** core.record_run_failure's call, with the values in this order: run, work item, outcome, then `runFailureValues`. */
export const RUN_FAILURE_INSERT = "SELECT core.record_run_failure($1,$2,$3,$4,$5,$6,$7,$8,$9) AS failure_no" as const;

export function runFailureValues(runId: string, workItemId: string, outcome: RunFailureOutcome, facts: RunFailureFacts): unknown[] {
  return [runId, workItemId, outcome, facts.code, facts.step, facts.pathRef, facts.callSiteKey, facts.place.join("\n"), facts.refusedPromptId];
}

/** 0267: the step a skipped turn was in. */
export type RunTurnSkipStep = "MAKER_POSITION" | "EXPANSION" | "REVIEW";
/** 0267: IN_TURN, our code failed while the turn was prepared, sent or read; NOT_SAVED, the AI answered and our code could not file it. */
export type RunTurnSkipCause = "IN_TURN" | "NOT_SAVED";

export type RefusedPromptOutcome = Readonly<{ outcome: "STORED" | "COUNTED" | "FULL" | "NOT_LIVE"; refusalNo: number | null; promptId: string | null }>;
export type SealedRefusedPrompt = Readonly<{ envelope: CryptoEnvelope; attestation: Buffer }>;

export class PostgresRunFailureRepository {
  constructor(private readonly pool: Executor) {}

  /** Whether a refused prompt of the run would be kept whole (PROMPT), only counted (COUNT), or not at all (FULL, NOT_LIVE). */
  async refusedPromptRoom(runId: string): Promise<"PROMPT" | "COUNT" | "FULL" | "NOT_LIVE"> {
    return (await this.pool.query<{ room: "PROMPT" | "COUNT" | "FULL" | "NOT_LIVE" }>(
      "SELECT identity.read_refused_prompt_room($1) AS room", [runId])).rows[0]!.room;
  }

  /** One refused prompt, sealed under the run's key and bound to `promptId`, or (`sealed` null) its code and call only. */
  async recordRefusedPrompt(input: Readonly<{ runId: string; promptId: string; code: string; callSiteKey: string; sealed: SealedRefusedPrompt | null }>):
    Promise<RefusedPromptOutcome> {
    const row = (await this.pool.query<{ answer: { outcome: RefusedPromptOutcome["outcome"]; refusal_no: number | null; prompt_id: string | null } }>(
      "SELECT identity.record_refused_prompt($1,$2,$3,$4,$5::jsonb,$6) AS answer",
      [input.runId, input.promptId, input.code, input.callSiteKey, input.sealed === null ? null : JSON.stringify(input.sealed.envelope),
        input.sealed?.attestation ?? null])).rows[0]!.answer;
    return Object.freeze({ outcome: row.outcome, refusalNo: row.refusal_no, promptId: row.prompt_id });
  }

  /**
   * 0267: one skipped turn of a run (the debate went on without it), with the turn's call-site key, the error's code and the place in our
   * program (`file:line function` frames, at most 8, together at most 2 KiB). The new row's number, or null when that turn already has its
   * row (a retry or a Continue that meets the same skip again). A work item of another run is refused (22023 RUN_TURN_SKIP_INPUT_INVALID).
   */
  async recordTurnSkip(input: Readonly<{ runId: string; workItemId: string; step: RunTurnSkipStep; cause: RunTurnSkipCause; code: string;
    pathRef: string | null; callSiteKey: string; place: readonly string[] }>): Promise<number | null> {
    return (await this.pool.query<{ skip_no: number | null }>("SELECT core.record_run_turn_skip($1,$2,$3,$4,$5,$6,$7,$8) AS skip_no",
      [input.runId, input.workItemId, input.step, input.cause, input.code, input.pathRef, input.callSiteKey, input.place.join("\n")])).rows[0]!.skip_no;
  }

  /**
   * The refused prompts of at most `limit` debates on which nothing runs, or that are no live private debate: the list, then one call per
   * run, so each run's lock is held only for its own statement. How many rows went.
   */
  async wipeRefusedPrompts(limit = 100): Promise<number> {
    const runs = (await this.pool.query<{ runs: string[] }>("SELECT identity.read_debates_holding_refused_prompts($1) AS runs", [limit])).rows[0]!.runs;
    let wiped = 0;
    for (const runId of runs) {
      wiped += (await this.pool.query<{ wiped: number }>("SELECT identity.wipe_refused_prompts($1) AS wiped", [runId])).rows[0]!.wiped;
    }
    return wiped;
  }
}
