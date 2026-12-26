import type { PerplexitySearchPort } from "@debateai/providers";
import type { ModelCallCounter, RunnerRetirementSignal, TaskExecutionCounter } from "./runner-retirement.js";

/**
 * HOW THE RUNNER ENDS WHEN SOMEONE ASKS IT TO (SIGTERM from systemd, Ctrl-C).
 *
 * An AI call is recorded in several steps: the exact prompt before it leaves, then the reply, its charge and the call's record. A process
 * that ends in between loses the answer, or leaves a charge with no record of what it paid for. So on the signal the runner:
 *   1. claims nothing more (`stopClaims`) and starts no further call of a debate (`stopCalls`);
 *   2. sends nothing more, whoever asks: a debate, a later try inside a call that is already running, the work after a debate (its story,
 *      a report, a climb, a contribution's check), a web search, a check whether an AI can be reached. Such a send WAITS, and the process
 *      ends under it. It is not refused, because most of that later work would write a refusal down as a failure of the AI. A process that
 *      ends before a send is what all of it is built to go on from: the next copy reads the calls already answered and asks the rest;
 *   3. waits until every call already sent has ended and is recorded, `limitMs` at most, and only then ends.
 *
 * The limit is longer than the longest call: 21 minutes for its answer, and one resend a minute after a refusal that cost nothing, which
 * alone leaves a minute more. A call still open past it is cut, and the last line says how many.
 *
 * A second signal is the person asking again: the process ends at once. Signals within `secondSignalMs` of the first are one key press
 * (a parent process hands its child the signal too).
 *
 * Nothing here reads the database: a stop asked for while the database is away ends as any other.
 */
export const RUNNER_ASKED_STOP_TIMING = Object.freeze({
  /** The longest wait for the calls already sent. The longer unit limits of an upload are reckoned from this one figure. */
  limitMs: 1_380 * 1_000,
  /** How often it looks, and how often it says what it waits for. */
  checkMs: 500,
  sayMs: 10 * 1_000,
  /** After the last call ended: how long nothing may be on its way, so what follows a call (a search's charge and its row) is written. */
  quietMs: 2 * 1_000,
  /** And how long a debate's task may take to end by itself. A copy that was stopped waits ten seconds for its saves. */
  tasksMs: 15 * 1_000,
  secondSignalMs: 1_000
});

export type RunnerAskedStopTiming = Readonly<{ [Name in keyof typeof RUNNER_ASKED_STOP_TIMING]: number }>;

export type RunnerAskedStop = Readonly<{
  /** Asks this process to end; a second ask, later than `secondSignalMs`, ends it at once. */
  ask(): void;
  asked(): boolean;
  /** Before anything is sent: goes on, or, once the stop was asked for, waits until the process ends (`leave` is called first). */
  beforeSend(leave?: () => void): Promise<void>;
  /** The fetch of a look at an AI, held as `beforeSend` holds a send: one cut on its way would count against the company's gate. */
  holdingFetch(input: Readonly<{ fetchImplementation: typeof fetch }>, leave: () => void): Readonly<{ fetchImplementation: typeof fetch }>;
  /** `port`, each search counted among the calls on their way until it ended, and none sent once the stop was asked for. */
  countedSearches(port: PerplexitySearchPort): PerplexitySearchPort;
  /** `running` while no stop was asked for; once one was, it settles only when this process may end, however `running` ended. */
  untilEnded<T>(running: Promise<T>): Promise<T | undefined>;
}>;

type StopClock = Readonly<{ now(): number; wait(ms: number): Promise<void> }>;

const KIND = "DEBATEAI_RUNNER_STOP";
const FOREVER = new Promise<never>(() => undefined);

export function createRunnerAskedStop(input: Readonly<{
  signal: Pick<RunnerRetirementSignal, "stopClaims" | "stopCalls">;
  /** Every model call and every search of this process that is on its way (`countModelCalls`, `countedSearches`, the probes). */
  calls: ModelCallCounter;
  executions: Pick<TaskExecutionCounter, "count">;
  log(line: Readonly<Record<string, string | number>>): void;
  /** Ends the process, called once, when nothing is on its way any more (or the limit has passed, or a second signal came). */
  end(): void;
  timing?: RunnerAskedStopTiming;
  clock?: StopClock;
}>): RunnerAskedStop {
  const timing = input.timing ?? RUNNER_ASKED_STOP_TIMING;
  // Never unref'd: this wait is what keeps the process up under the calls it waits for.
  const clock: StopClock = input.clock ?? Object.freeze({
    now: () => performance.now(),
    wait: (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); })
  });
  let askedAt: number | null = null;
  let over = false;
  let settleEnded: () => void = () => undefined;
  const ended = new Promise<void>((resolve) => { settleEnded = resolve; });
  /** A line never changes the stop. */
  const say = (event: string, detail: Readonly<Record<string, number>>): void => {
    try { input.log(Object.freeze({ kind: KIND, event, ...detail })); } catch { /* best effort */ }
  };
  const finish = (cut: number): void => {
    if (over) return;
    over = true;
    if (cut > 0) say("RUNNER_STOP_CALLS_CUT", { calls: cut });
    else say("RUNNER_STOP_CALLS_RECORDED", { calls: 0 });
    settleEnded();
    input.end();
  };
  const settle = async (startedAt: number): Promise<void> => {
    let quietSince: number | null = null;
    let saidAt: number | null = null;
    for (;;) {
      if (over) return;
      const now = clock.now();
      const calls = input.calls.count();
      if (calls > 0) quietSince = null;
      else quietSince ??= now;
      const quiet = quietSince === null ? -1 : now - quietSince;
      if (quiet >= timing.quietMs && (input.executions.count() === 0 || quiet >= timing.tasksMs)) return finish(0);
      if (now - startedAt >= timing.limitMs) return finish(calls);
      if (saidAt === null || now - saidAt >= timing.sayMs) {
        saidAt = now;
        say("RUNNER_STOPPING", { calls, tasks: input.executions.count() });
      }
      await clock.wait(timing.checkMs);
    }
  };
  const beforeSend = async (leave?: () => void): Promise<void> => {
    if (askedAt === null) return;
    leave?.();
    await FOREVER;
  };
  return Object.freeze({
    ask(): void {
      const now = clock.now();
      if (askedAt !== null) {
        if (now - askedAt >= timing.secondSignalMs) finish(input.calls.count());
        return;
      }
      askedAt = now;
      input.signal.stopClaims();
      input.signal.stopCalls();
      void settle(now);
    },
    asked: () => askedAt !== null,
    beforeSend,
    holdingFetch: ({ fetchImplementation }, leave) => Object.freeze({
      fetchImplementation: async (...request: Parameters<typeof fetch>) => {
        await beforeSend(leave);
        return fetchImplementation(...request);
      }
    }),
    countedSearches: (port: PerplexitySearchPort): PerplexitySearchPort => Object.freeze({
      async search(request, signal) {
        await beforeSend();
        const leave = input.calls.enter();
        try {
          return await port.search(request, signal);
        } finally {
          leave();
        }
      }
    } satisfies PerplexitySearchPort),
    async untilEnded<T>(running: Promise<T>): Promise<T | undefined> {
      return Promise.race([
        running.then(async (value) => {
          if (askedAt !== null) await ended;
          return value;
        }, async (error: unknown) => {
          // The worker's own end, or its failure, during a stop that was asked for is part of that stop.
          if (askedAt === null) throw error;
          await ended;
          return undefined;
        }),
        ended.then(() => undefined)
      ]);
    }
  });
}

/** The web search settings with their port counted and held (`countedSearches`); a runner with no search port is unchanged. */
export function withCountedSearches<T extends Readonly<{ search: PerplexitySearchPort | null }>>(settings: T,
  stop: Pick<RunnerAskedStop, "countedSearches">): T {
  return settings.search === null ? settings : Object.freeze({ ...settings, search: stop.countedSearches(settings.search) });
}
