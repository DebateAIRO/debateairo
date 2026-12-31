import type { Pool } from "pg";
import { withWriteTransaction } from "@debateai/db";
import { recordReasonFailure } from "@debateai/battery";
import { PREVIEW_ACCOUNT_RUNS_SQL, PREVIEW_TEAM_ONLY, PREVIEW_TEAM_RUNS_SQL } from "@debateai/providers";

/**
 * Step 1 (GAP-RUNNER, 2026-10-09) — THE TEAM RULE AT THE RUNNER'S START.
 *
 * On the private preview only the team may start debates. The API refuses everyone else at
 * the route (403 PREVIEW_TEAM_ONLY) and its waker records an outsider's existing run FAILED
 * (RUN_SETUP_FAILED:PREVIEW_TEAM_ONLY). The runner's own start-up re-dispatches every READY or
 * lapsed-CLAIMED job without asking the API, and the job system may still hold an older
 * dispatch for any open job. So, BEFORE this process registers its worker, every claimable job
 * (READY, or CLAIMED with a lapsed claim: exactly what `claimById` takes) whose run no team
 * member owns is recorded FAILED with that same reason. A FAILED job is never claimable, so no
 * later dispatch can run it. The write is guarded on the same claimable condition, so it never
 * overwrites a job that went DONE or FAILED (and the reason the API wrote) in between.
 *
 * An outsider's job with a LIVE claim refuses the start instead of being failed: a live claim
 * means some runner is executing that job right now, and failing it underneath would race that
 * runner's own settle or failure write. The operator finds that runner first; once the claim
 * lapses the next start fails the job here. A team member's live claim is left alone.
 *
 * Off the preview nothing is read and nothing changes. On the preview with no team listed the
 * runner refuses to start: the API then starts nothing for anyone, so the runner has no work it
 * may do, and refusing fails nothing (the API's own rule for an empty team). A refusal it
 * cannot record also refuses the start. Ids and codes only in every line. With asks open
 * (PREVIEW_ASKS_OPEN_TO) the API admits any signed-in account, so here an outsider's job is one no
 * account owns (a legacy asker's) and no team is needed; everything else is the same.
 *
 * Side-by-side spec §3: the gate is per release. Its store is built with this runner's RELEASE_KEY and reads, fails,
 * refuses on and counts only jobs of runs stamped with that key. Another release's jobs are that release's runner's
 * business: an outsider's live claim there never refuses this start, its claimable job is never failed here (its own
 * runner's gate fails it), and its backlog never fills this release's 100-job cap.
 *
 * A debate paused at its person's month limit is left out once no runner holds it (identity.run_work_is_parked, the rule the
 * site's places use): nothing can claim it until the person continues it, so it is no work of this start. It fills no place under
 * the cap, however many weeks and however many debates that is, or enough paused people would keep the runner from starting at
 * all; and an outsider's stays as it is, with its paid work kept. While a runner still holds it, its last calls may be out: it is
 * read like any other claim. Continued, it is ordinary open work again.
 */
export const PREVIEW_TEAM_ONLY_REASON = `RUN_SETUP_FAILED:${PREVIEW_TEAM_ONLY}` as const;
/** The same bound as the start-up re-dispatch (`runner-startup-reconciliation.ts`). */
const OPEN_RUN_WORK_LIMIT = 100;

export class RunnerPreviewTeamGateError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "RunnerPreviewTeamGateError";
  }
}

export type OpenRunWork = Readonly<{ runId: string; workItemId: string; claimLive: boolean }>;

export type RunnerPreviewTeamGateInput = Readonly<{
  previewConfigured: boolean;
  /**
   * PREVIEW_ASKS_OPEN_TO set: the API's open rule instead of the team's. Only a job no account owns (a legacy asker's)
   * is an outsider's, and no team is needed; every other step below is the same.
   */
  asksOpen?: true;
  teamUserIds: readonly string[] | undefined;
  work: Readonly<{
    listOpenRunWork(limit: number): Promise<readonly OpenRunWork[]>;
    /** True only when the job was still claimable (READY or lapsed claim) and is now FAILED. */
    failClaimable(input: Readonly<{ runId: string; workItemId: string; reason: string }>): Promise<boolean>;
  }>;
  teamRuns(runIds: readonly string[], teamUserIds: readonly string[]): Promise<ReadonlySet<string>>;
  /** The ids of the runs any account owns (PREVIEW_ACCOUNT_RUNS_SQL); read only with `asksOpen`. */
  accountRuns?(runIds: readonly string[]): Promise<ReadonlySet<string>>;
  log(line: Readonly<Record<string, string | number>>): void;
}>;

export async function refusePreviewOutsiderWork(
  input: RunnerPreviewTeamGateInput
): Promise<Readonly<{ checked: number; refused: number }>> {
  if (!input.previewConfigured) return Object.freeze({ checked: 0, refused: 0 });
  const refuse = (code: string): never => {
    input.log(Object.freeze({ kind: "DEBATEAI_RUNNER_STARTUP", event: "PREVIEW_TEAM_GATE_REFUSED", code }));
    throw new RunnerPreviewTeamGateError(code);
  };
  const team = input.teamUserIds ?? [];
  // The open rule needs its own read: without it the start is refused, never run with no rule at all.
  if (input.asksOpen === true) {
    if (input.accountRuns === undefined) return refuse("RUNNER_PREVIEW_ACCOUNT_RULE_UNSET");
  } else if (team.length === 0) return refuse("RUNNER_PREVIEW_TEAM_UNSET");
  const open = await input.work.listOpenRunWork(OPEN_RUN_WORK_LIMIT + 1);
  if (open.length > OPEN_RUN_WORK_LIMIT) return refuse("RUNNER_STARTUP_BACKLOG_SATURATED");
  if (open.length === 0) return Object.freeze({ checked: 0, refused: 0 });
  const runIds = [...new Set(open.map((item) => item.runId))];
  const owned = input.asksOpen === true && input.accountRuns !== undefined
    ? await input.accountRuns(runIds) : await input.teamRuns(runIds, team);
  const outsiders = open.filter((item) => !owned.has(item.runId));
  // Checked before any write, so a refused start changes nothing.
  if (outsiders.some((item) => item.claimLive)) return refuse("RUNNER_PREVIEW_OUTSIDER_CLAIM_LIVE");
  let refused = 0;
  for (const item of outsiders) {
    const recorded = await input.work.failClaimable({
      runId: item.runId, workItemId: item.workItemId, reason: PREVIEW_TEAM_ONLY_REASON
    });
    if (!recorded) return refuse("RUNNER_PREVIEW_TEAM_REFUSAL_UNRECORDED");
    refused += 1;
    input.log(Object.freeze({ kind: "DEBATEAI_RUNNER_STARTUP", event: "PREVIEW_TEAM_ONLY", runId: item.runId }));
  }
  return Object.freeze({ checked: open.length, refused });
}

/**
 * The gate's reads and one write on the runner's own pool, over `releaseKey`'s runs only (spec §3). The owner read is
 * the team's, or with asks open any account's.
 */
export function postgresRunnerPreviewTeamGateStore(
  pool: Pool, releaseKey: string
): Pick<RunnerPreviewTeamGateInput, "work" | "teamRuns"> & Required<Pick<RunnerPreviewTeamGateInput, "accountRuns">> {
  return Object.freeze({
    work: Object.freeze({
      async listOpenRunWork(limit: number): Promise<readonly OpenRunWork[]> {
        const list = (left = "") => pool.query<{ work_item_id: string; run_id: string; claim_live: boolean }>(
          `SELECT item.work_item_id, item.run_id,
                  (item.state = 'CLAIMED' AND item.claim_deadline > clock_timestamp()) AS claim_live
           FROM core.work_item AS item
           JOIN core.run AS run ON run.run_id = item.run_id AND identity.run_release_now(run.run_id) = $2
           WHERE item.run_id IS NOT NULL AND item.state IN ('READY', 'CLAIMED')${left}
           ORDER BY item.created_at_seq, item.work_item_id
           LIMIT $1`,
          [limit, releaseKey]
        );
        // With nothing open nothing more is asked: only a login that sees every account's jobs may ask which of them are paused.
        const result = (await list()).rows.length === 0 ? { rows: [] } : await list(`
             AND NOT identity.run_work_is_parked(item.run_id, item.state, item.claim_deadline)`);
        return Object.freeze(result.rows.map((row) => Object.freeze({
          runId: row.run_id, workItemId: row.work_item_id, claimLive: row.claim_live === true
        })));
      },
      async failClaimable(failure: Readonly<{ runId: string; workItemId: string; reason: string }>): Promise<boolean> {
        // `recordTerminalFailure`'s write, narrowed to exactly what `claimById` could still take, of this release only; dated as
        // it dates a failure (0253's failed_at: the item is READY or CLAIMED here, so always now).
        const result = await withWriteTransaction(pool, (client) => client.query(
          `UPDATE core.work_item
           SET state = 'FAILED', claimed_by = NULL, claim_deadline = NULL, terminal_reason = $3, failed_at = clock_timestamp()
           WHERE work_item_id = $1 AND run_id = $2 AND settled_attempt_id IS NULL
             AND (state = 'READY' OR (state = 'CLAIMED' AND claim_deadline <= clock_timestamp()))
             AND identity.run_release_now($2) = $4`,
          [failure.workItemId, failure.runId, failure.reason, releaseKey]
        ));
        // 0254: the failure's row, on its own statement right after (it never changes the FAILED).
        if (result.rowCount === 1) await recordReasonFailure(pool, failure.runId, failure.workItemId, failure.reason);
        return result.rowCount === 1;
      }
    }),
    async teamRuns(runIds: readonly string[], teamUserIds: readonly string[]): Promise<ReadonlySet<string>> {
      const result = await pool.query<{ run_id: string }>(PREVIEW_TEAM_RUNS_SQL, [[...runIds], [...teamUserIds]]);
      return new Set(result.rows.map((row) => row.run_id));
    },
    async accountRuns(runIds: readonly string[]): Promise<ReadonlySet<string>> {
      const result = await pool.query<{ run_id: string }>(PREVIEW_ACCOUNT_RUNS_SQL, [[...runIds]]);
      return new Set(result.rows.map((row) => row.run_id));
    }
  });
}
