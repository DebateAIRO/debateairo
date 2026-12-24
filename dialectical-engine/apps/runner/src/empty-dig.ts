import {
  PostgresDigModelRunnerRepository, PostgresDigPicksRunnerRepository, PostgresPathResultsRepository, PostgresPublicDebateRunnerRepository,
  PostgresPublicTreeRunnerRepository, PostgresTreeUpdateRunnerRepository, type PathClimbNext, type PathLineEntry, type Pool
} from "@debateai/db";
import { readArguedDigs, type ArguedDig } from "./path-climb-sources.js";
import { callWaiverAlarm, waiveRedoneCalls } from "./run-replay.js";

/**
 * A DIG IN WHICH ITS PERSON RECEIVED NOTHING TAKES NOTHING FROM THEIR QUOTA. One look at stored facts, by a sweep, rather than a call at
 * each place where a dig ends: it reaches a dig under the question, under a path, a card or an open point, on the person's own debate, on
 * a public page and on their private copy, and finds a give-back that failed again at its next pass.
 *
 *  - ENDED: the dig's own debate is done, and nothing more is written for it (0153's `dig_is_settled`, or on a private copy its end mark
 *    with no round open). A dig whose own debate failed is not this: its Continue is the rule there.
 *  - NOTHING RECEIVED: every stored path of the dig is FAILED, no finished text of the dig stands on any line (its own rewrite, a level
 *    above it, a private copy), and no finished main answer names it. A FAILED row is no text.
 *  - GIVEN BACK: every charged attempt of the dig's run, its web searches included, through 0165's call waiver: the person's windows no
 *    longer count them, the rows stand and the site's own day still counts them (the money was spent). The database keeps each attempt
 *    once, so nothing is ever given back twice.
 *
 * A fact that cannot be read is not known, and then nothing is given back at that pass. A first debate keeps no picks and is never touched.
 * Not covered: the small calls before Start (they name no run of their own) and a dig from before the paths (no stored answers so far).
 */
export type EmptyDigPorts = Readonly<{
  /** The digs whose paths were argued since `since`, no AI call of theirs since `before`, and not among `looked` (`digKeyOf`), oldest first. */
  list(since: Date, before: Date, limit: number, looked: readonly string[]): Promise<readonly ArguedDig[]>;
  isDig(runId: string): Promise<boolean>;
  ended(runId: string): Promise<boolean>;
  /** The state of each stored path of the dig. */
  pathStates(runId: string): Promise<readonly string[]>;
  /** Whether a finished text of the dig stands anywhere; null: not known. */
  textStands(runId: string): Promise<boolean | null>;
  chargedAttempts(runId: string): Promise<readonly string[]>;
  /** At most 1,000 ids at once (0165). */
  waive(runId: string, attemptIds: readonly string[]): Promise<number>;
  log(event: string, detail: Record<string, unknown>): void;
}>;

export const EMPTY_DIG_SWEEP_DEFAULTS = Object.freeze({ staleMs: 20 * 60_000, windowMs: 3 * 24 * 60 * 60_000, limit: 200, everyMs: 5 * 60_000 });
const WAIVED_AT_ONCE = 1_000;
/** Far above any real chain of digs: a chain that does not end is not read as "no text". */
const MOST_LEVELS = 64;

const same = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase();
const finished = (state: string): boolean => state === "READY" || state === "READY_WITH_RESERVATION";
const codeOf = (error: unknown): string => {
  const code = typeof error === "object" && error !== null ? (error as { readonly code?: unknown }).code : undefined;
  return typeof code === "string" && /^[0-9A-Z_]{1,64}$/u.test(code) ? code : "UNTYPED";
};

/** One dig looked at. RECEIVED: charged as before. NOT_ENDED: looked at again. FAILED: a read or a write failed; the next pass tries again. */
export async function giveBackEmptyDig(ports: EmptyDigPorts, runId: string): Promise<"GIVEN_BACK" | "NOT_ENDED" | "RECEIVED" | "FAILED"> {
  let attempts: readonly string[];
  try {
    if (!await ports.isDig(runId) || !await ports.ended(runId)) return "NOT_ENDED";
    const states = await ports.pathStates(runId);
    if (states.length === 0 || states.some((state) => state !== "FAILED")) return "RECEIVED";
    const stands = await ports.textStands(runId);
    if (stands === null) {
      ports.log("EMPTY_DIG_UNREAD", { runId, code: "TEXT_NOT_KNOWN" });
      return "FAILED";
    }
    if (stands) return "RECEIVED";
    attempts = [...new Set(await ports.chargedAttempts(runId))];
  } catch (error) {
    ports.log("EMPTY_DIG_UNREAD", { runId, code: codeOf(error) });
    return "FAILED";
  }
  try {
    let waived = 0;
    for (let at = 0; at < attempts.length; at += WAIVED_AT_ONCE) waived += await ports.waive(runId, attempts.slice(at, at + WAIVED_AT_ONCE));
    ports.log("EMPTY_DIG_GIVEN_BACK", { runId, attempts: attempts.length, waived });
    return "GIVEN_BACK";
  } catch (error) {
    callWaiverAlarm("CALL_WAIVER_NOT_WRITTEN", { runId, subjectItemId: "empty-dig" }, error, attempts.length);
    return "FAILED";
  }
}

/** A dig as one pass remembers it: by its last AI call too, so a dig tried again later is looked at again. */
export const digKeyOf = (dig: ArguedDig): string => `${dig.runId.toLowerCase()}@${dig.lastAt}`;

type SweepOptions = Readonly<{ mapRun?: (runId: string) => Promise<void>; now?: () => Date; staleMs?: number; windowMs?: number; limit?: number }>;

/** One pass; how many digs were given back. `looked`: the process's memory between passes, each dig decided and when it last called. */
export async function sweepEmptyDigs(ports: EmptyDigPorts & SweepOptions, looked: Map<string, number> = new Map()): Promise<number> {
  const now = (ports.now ?? (() => new Date()))().getTime();
  const since = now - (ports.windowMs ?? EMPTY_DIG_SWEEP_DEFAULTS.windowMs);
  for (const [key, at] of looked) if (at < since) looked.delete(key);
  let listed: readonly ArguedDig[];
  try {
    listed = await ports.list(new Date(since), new Date(now - (ports.staleMs ?? EMPTY_DIG_SWEEP_DEFAULTS.staleMs)),
      ports.limit ?? EMPTY_DIG_SWEEP_DEFAULTS.limit, [...looked.keys()]);
  } catch (error) {
    ports.log("EMPTY_DIG_SWEEP_UNREAD", { code: codeOf(error) });
    return 0;
  }
  let given = 0;
  for (const dig of listed) {
    // As the other sweeps do for a run this process never claimed. No AI is called here, so a run that cannot be mapped is looked at all the same.
    await ports.mapRun?.(dig.runId).catch((error: unknown) => { ports.log("EMPTY_DIG_UNMAPPED", { runId: dig.runId, code: codeOf(error) }); });
    const outcome = await giveBackEmptyDig(ports, dig.runId);
    if (outcome === "GIVEN_BACK") given += 1;
    if (outcome === "GIVEN_BACK" || outcome === "RECEIVED") looked.set(digKeyOf(dig), Math.max(Date.parse(dig.lastAt) || now, since));
  }
  return given;
}

/** The sweep at boot and every `everyMs` (default 5 minutes), one pass at a time; none while `paused()` (a retiring release). */
export function startEmptyDigSweep(settings: EmptyDigPorts & SweepOptions & Readonly<{ everyMs?: number; paused?: () => boolean }>):
  Readonly<{ stop: () => void; idle: () => Promise<void> }> {
  let running: Promise<unknown> = Promise.resolve();
  let busy = false;
  const looked = new Map<string, number>();
  const pass = (): void => {
    if (busy || settings.paused?.() === true) return;
    busy = true;
    running = sweepEmptyDigs(settings, looked).catch(() => undefined).finally(() => { busy = false; });
  };
  pass();
  const timer = setInterval(pass, settings.everyMs ?? EMPTY_DIG_SWEEP_DEFAULTS.everyMs);
  timer.unref?.();
  return Object.freeze({ stop: () => { clearInterval(timer); }, idle: () => running.then(() => undefined) });
}

/** What this sweep is told of a dig kept on a private copy, by the runner's own branch for such digs: yes, no or not known, never the copy or a text of it. */
export type CopyDigFacts = Readonly<{
  isDig(runId: string): Promise<boolean>;
  /** Its end mark stands, its copy is not deleted and no round is open; null: no dig of a copy. */
  ended(runId: string): Promise<boolean | null>;
  /** Whether a finished text of a copy's dig stands on its copy; null: not known. */
  textStands(runId: string): Promise<boolean | null>;
}>;

/** The facts in PostgreSQL, on the runner's pool. `copies`: given while private copies are offered; without it no copy is read, and a copy's dig is never "ended" here. */
export function postgresEmptyDigPorts(pool: Pool, options: Readonly<{ copies?: CopyDigFacts; log: EmptyDigPorts["log"] }>): EmptyDigPorts {
  const { copies } = options;
  const picks = new PostgresDigPicksRunnerRepository(pool);
  const results = new PostgresPathResultsRepository(pool);
  const tree = new PostgresTreeUpdateRunnerRepository(pool);
  const publicTree = new PostgresPublicTreeRunnerRepository(pool);
  const publicDebates = new PostgresPublicDebateRunnerRepository(pool);
  const digModel = new PostgresDigModelRunnerRepository(pool);

  /** The dig's rows on the line of every debate above it, by the readers of its own lane; null: a line that cannot be read. */
  const onLinesAbove = async (runId: string, next: (run: string) => Promise<PathClimbNext | null>,
    line: (run: string) => Promise<readonly PathLineEntry[] | null>): Promise<Readonly<{ stands: boolean; rootRunId: string }> | null> => {
    let at = await next(runId);
    if (at === null) return null;
    const rootRunId = at.root_run_id;
    for (let level = 0; level < MOST_LEVELS; level += 1) {
      const entries = await line(at.parent_run_id);
      if (entries === null) return null;
      if (entries.some((entry) => same(entry.run_id, runId) && finished(entry.state))) return { stands: true, rootRunId };
      if (same(at.parent_run_id, rootRunId)) return { stands: false, rootRunId };
      at = await next(at.parent_run_id);
      if (at === null) return null;
    }
    return null;
  };

  return Object.freeze({
    list: (since: Date, before: Date, limit: number, looked: readonly string[]) => readArguedDigs(pool, since, before, limit, looked),
    isDig: async (runId: string) => (await picks.read(runId)) !== null,
    ended: async (runId: string) => {
      const facts = (await pool.query<{ done: boolean | null; settled: boolean }>(
        `SELECT (SELECT bool_and(item.state = 'DONE') FROM core.work_item AS item WHERE item.run_id = $1) AS done, identity.dig_is_settled($1) AS settled`,
        [runId])).rows[0];
      if (facts?.done !== true) return false;
      return (copies === undefined ? null : await copies.ended(runId)) ?? facts.settled;
    },
    pathStates: async (runId: string) => [...(await results.readPathOutcomes(runId)).values()].map((outcome) => outcome.state),
    textStands: async (runId: string) => {
      if (copies !== undefined && await copies.isDig(runId)) return copies.textStands(runId);
      const isPublic = (await publicDebates.readContribution(runId)) !== null;
      if (!isPublic) {
        const own = await digModel.readPathRewrites(runId);
        if (own === null) return null;
        if (own.own !== null && finished(own.own.state)) return true;
      }
      // A page that closed meanwhile has no public line any more; the debate's own line still says what stands on it.
      const above = isPublic
        ? await onLinesAbove(runId, (run) => publicTree.readClimbNext(run), async (run) => (await publicTree.readLine(run)) ?? tree.readLine(run))
        : await onLinesAbove(runId, (run) => tree.readClimbNext(run), (run) => tree.readLine(run));
      if (above === null) return null;
      if (above.stands) return true;
      const live = await tree.readMainAnswers(above.rootRunId);
      const gone = isPublic ? await publicTree.readGoneAnswers(above.rootRunId) : [];
      if (live === null && !isPublic) return null;
      return [...(live ?? []), ...gone].some((version) => same(version.trigger_run_id, runId) && finished(version.outcome));
    },
    chargedAttempts: async (runId: string) => (await pool.query<{ attempt_id: string }>(
      `SELECT DISTINCT spend.attempt_id::text AS attempt_id FROM ledger.model_spend AS spend
        WHERE spend.run_id = $1 AND spend.charge_micros > 0 AND spend.attempt_id IS NOT NULL ORDER BY 1`, [runId])).rows.map((row) => row.attempt_id),
    waive: (runId: string, attemptIds: readonly string[]) => waiveRedoneCalls(pool, runId, attemptIds),
    log: options.log
  });
}
