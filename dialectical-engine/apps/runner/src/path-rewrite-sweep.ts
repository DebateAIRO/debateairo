import type { UnwrittenPathRewrite } from "@debateai/db";
import { leaseWhile, passOfRound, writtenWhile, type ProgramClaim } from "./path-climb.js";
import {
  rewriteThePath, type PathRewriteDig, type PathRewriteRoles, type PathRewriteRunnerSettings,
  type PathRewriteStoredInput, type StepLease
} from "./path-rewrite.js";

/**
 * THE PATH REWRITE'S SWEEP (dig-model revision task W3-7). A dig's rewrite runs after its run settled, in the runner's
 * memory; a runner that stops mid-rewrite leaves the dig's turn without a row, and every later dig of that path waits on
 * it. Every few minutes, and once at boot, this sweep reads 0135's list (identity.read_unwritten_path_rewrites): the
 * settled digs whose rewrite has no row and that have not moved since the cut-off (no turn taken since their material was
 * stored, or a turn at the FRONT of its path's line since then). For each one this process is not already writing, it
 * runs the rewrite again from the store alone (path-rewrite.ts `rewriteThePath`): the same picks, the same parent text on
 * the same base, the same stored dig paths and work item, so the same prompts are sent and every call the stopped runner
 * already got answered is replayed from the record, free (`replayBookOf`); a call it never got answered is bought once.
 *
 * Reads that fail are tried again on a later pass; once a dig has waited past `giveUpMs`, its turn is ended FAILED (the
 * path keeps its text), so no path waits for ever on one dig whose material cannot be read. The members it may call are
 * the runner's configured ones (the story writer's boot resolver), never another run's; every call names the dig's own
 * run, so its money is the dig's (PATH_REWRITE, never walled). Never rejects; logs codes and ids only.
 *
 * A pass writes at most `limit` digs, and the passes after it go on behind them (path-climb.ts `passOfRound`): a dig that waits for its
 * next try, or whose material cannot be read, never keeps the ones behind it from their turn.
 */

export type PathRewriteSweepSettings = Readonly<{
  rewrite: PathRewriteRunnerSettings;
  /** 0135's list (PostgresDigPicksRunnerRepository.readUnwritten). */
  list: (before: Date, limit: number) => Promise<readonly UnwrittenPathRewrite[]>;
  /** The runner's configured members: the writer's and checker's refs, and the backups in the configured order. */
  roles: PathRewriteRoles;
  /** How long a dig must have stood still before the sweep takes it (default 20 minutes: longer than any rewrite runs). */
  staleMs?: number;
  /** How long a dig whose material cannot be read is tried again before its turn ends FAILED (default 6 hours). */
  giveUpMs?: number;
  /** At most this many digs worked on per pass (default 20); one that waits for its next try is not counted. */
  limit?: number;
  /**
   * V4 start step, Task 57l: before a dig's calls, the dig is mapped to the settings version it owns now (run-settings.ts `runVersionMapper`):
   * this process may never have claimed it (a restart). Task 57o: today's version if its own is refused (57o-fix: the owners' switched-on
   * version; if refused too, the release's own). A dig whose version could not be
   * mapped (a database failure) is skipped and logged, nothing sent, and asked again on a later pass. Absent: as before. Task 57p: a dig
   * given up (its FAILED row, no call) is mapped too, so its row notes a version (0169); a failure there is logged and the row written all the same.
   */
  mapRun?: (runId: string) => Promise<void>;
  /**
   * Which of two runner programs writes a dig (program-claim.ts `ProgramClaim`): each is taken only under this program's claim on it. One
   * another program holds is left for a later pass. Absent (tests, one program alone): this one writes.
   */
  claim?: ProgramClaim;
  now?: () => Date;
}>;

/** `listMost`: the most digs the database lists in one read. */
export const PATH_REWRITE_SWEEP_DEFAULTS = Object.freeze({ staleMs: 20 * 60_000, giveUpMs: 6 * 60 * 60_000, limit: 20,
  everyMs: 5 * 60_000, listMost: 500 });

const BARE_STEP = <T>(use: () => Promise<T>): Promise<T> => use();
const CODE = /^[0-9A-Z_]{1,64}$/u;
function codeOf(error: unknown): string {
  const code = typeof error === "object" && error !== null ? (error as { readonly code?: unknown }).code : undefined;
  if (typeof code === "string" && CODE.test(code)) return code;
  return error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,63}$/u.test(error.name) ? error.name : "UNTYPED";
}

export type PathRewriteSweepPass = Readonly<{ listed: number; rewritten: number; skipped: number }>;

/** One pass. `reached`: the digs that had their turn in the round of passes under way, the process's memory (`startPathRewriteSweep`). */
export async function sweepPathRewrites(settings: PathRewriteSweepSettings, reached: Set<string> = new Set()): Promise<PathRewriteSweepPass> {
  const rewrite = settings.rewrite;
  const log = (event: string, detail: Record<string, unknown>): void => {
    try { void Promise.resolve(rewrite.log?.(event, detail)).catch(() => undefined); } catch { /* a failing sink costs nothing */ }
  };
  const now = (settings.now ?? (() => new Date()))();
  const staleMs = settings.staleMs ?? PATH_REWRITE_SWEEP_DEFAULTS.staleMs;
  const giveUpMs = settings.giveUpMs ?? PATH_REWRITE_SWEEP_DEFAULTS.giveUpMs;
  let listed: readonly UnwrittenPathRewrite[];
  try {
    listed = await settings.list(new Date(now.getTime() - staleMs), PATH_REWRITE_SWEEP_DEFAULTS.listMost);
  } catch (error) {
    log("PATH_REWRITE_SWEEP_UNREAD", { code: codeOf(error) });
    return Object.freeze({ listed: 0, rewritten: 0, skipped: 0 });
  }
  let rewritten = 0;
  let skipped = 0;
  /** One dig's turn: false when it needs none now. */
  const take = async (open: UnwrittenPathRewrite): Promise<boolean> => {
    // A dig whose rewrite was kept for a later try waits its turn: each try after a failed one comes after a growing wait. An attempt
    // just opened (0197: no turn yet) starts at once, whoever opened it.
    if (open.pathSeq !== null && rewrite.delays?.due(open.runId, now.getTime()) === false) { skipped += 1; return false; }
    const release = rewrite.inFlight === undefined ? () => undefined : rewrite.inFlight.begin(open.runId);
    if (release === null) { skipped += 1; return false; }
    /** The dig's whole turn; true once it had it. */
    const turn = async (own: PathRewriteRunnerSettings, lease: StepLease): Promise<true> => {
      const givenUp = now.getTime() - Date.parse(open.since) >= giveUpMs;
      let dig: PathRewriteDig | null = null;
      let stored: PathRewriteStoredInput | null = null;
      let failureCode: string | null = null;
      try {
        dig = await rewrite.sources.digOf(open.runId);
        stored = rewrite.sources.storedInputOf === undefined ? null : await rewrite.sources.storedInputOf(open.runId);
        if (dig === null || stored === null) failureCode = "PATH_REWRITE_INPUT_UNREAD";
      } catch (error) {
        log("PATH_REWRITE_SWEEP_DIG_UNREAD", { runId: open.runId, code: codeOf(error), givenUp });
        if (!givenUp) { skipped += 1; return true; }
        failureCode = "PATH_REWRITE_INPUT_UNREAD";
      }
      if (failureCode !== null && !givenUp) { skipped += 1; return true; }
      // Task 57l: calls follow only from readable material; the dig's own version first (Task 57o: today's if its own is refused), or a
      // database failure leaves it for a later pass.
      // Task 57p: a dig given up (no call follows) is mapped too, so its FAILED row notes the settings version it would have run under
      // (0169); if that fails, the row is still written (nothing waits behind it), noting none.
      if (settings.mapRun !== undefined) {
        try {
          await settings.mapRun(open.runId);
        } catch (error) {
          log("PATH_REWRITE_SWEEP_UNMAPPED", { runId: open.runId, code: codeOf(error) });
          if (failureCode === null) {
            skipped += 1;
            return true;
          }
        }
      }
      log("PATH_REWRITE_SWEEP_RESUMED", { runId: open.runId, pathSeq: open.pathSeq,
        failureCode });
      await rewriteThePath(own, Object.freeze({
        digRunId: open.runId, parentRunId: open.parentRunId, positionRef: open.positionRef,
        dig: failureCode === null ? dig : null, workItemId: stored?.workItemId ?? open.runId,
        digPaths: failureCode === null ? stored!.digPaths : null, roles: settings.roles, lease, failureCode
      }), log);
      rewritten += 1;
      return true;
    };
    try {
      const had = settings.claim === undefined ? await turn(rewrite, BARE_STEP) : await settings.claim(open.runId, (mine) => turn({ ...rewrite,
        turns: writtenWhile(rewrite.turns, mine, ["recordRewrite"]),
        ...(rewrite.line === undefined ? {} : { line: writtenWhile(rewrite.line, mine, ["recordRewriteInLine", "recordRewriteAttempt"]) }) }, leaseWhile(mine)));
      if (had === null) skipped += 1;
    } catch (error) {
      log("PATH_REWRITE_SWEEP_NOT_RECORDED", { runId: open.runId, code: codeOf(error) });
      skipped += 1;
    } finally {
      release();
    }
    return true;
  };
  await passOfRound(listed, (open) => open.runId, reached, settings.limit ?? PATH_REWRITE_SWEEP_DEFAULTS.limit, take);
  return Object.freeze({ listed: listed.length, rewritten, skipped });
}

/**
 * The sweep at boot and every `everyMs` (default 5 minutes), one pass at a time; none while `paused()` (a retiring
 * release claims nothing new). `stop()` ends the timer; a pass in flight finishes.
 */
export function startPathRewriteSweep(settings: PathRewriteSweepSettings & Readonly<{ everyMs?: number; paused?: () => boolean }>)
  : Readonly<{ stop: () => void; idle: () => Promise<void> }> {
  let running: Promise<unknown> = Promise.resolve();
  let busy = false;
  const reached = new Set<string>();
  const pass = (): void => {
    if (busy || settings.paused?.() === true) return;
    busy = true;
    running = sweepPathRewrites(settings, reached).catch(() => undefined).finally(() => { busy = false; });
  };
  pass();
  const timer = setInterval(pass, settings.everyMs ?? PATH_REWRITE_SWEEP_DEFAULTS.everyMs);
  timer.unref?.();
  return Object.freeze({ stop: () => { clearInterval(timer); }, idle: () => running.then(() => undefined) });
}
