import type { PerplexitySearchPort, ProviderSendEnd, TokenCounter } from "@debateai/providers";
import type { WebSearchCostSeam } from "@debateai/budget";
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
 * alone leaves a minute more. A call still open past it is cut: no person pays it, and its possible bill is written as every call's that
 * was sent and never answered, which the site's day and the owner's cost page count.
 *
 * A second signal is the person asking again: what is open is cut at once, in the same way. Signals within `secondSignalMs` of the first are
 * one key press (a parent process hands its child the signal too).
 *
 * The last line says what became of the AI calls that were on their way, not only that none is left: how many are recorded, how many could
 * not be written, how many were cut and how many of those the cost page shows.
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
  secondSignalMs: 1_000,
  /** How long the calls that are cut may take to be written as never answered, and `beforeEnd` after them. */
  cutMs: 5 * 1_000
});

export type RunnerAskedStopTiming = Readonly<{ [Name in keyof typeof RUNNER_ASKED_STOP_TIMING]: number }>;

export type RunnerAskedStop = Readonly<{
  /** Asks this process to end; a second ask, later than `secondSignalMs`, ends it at once. */
  ask(): void;
  asked(): boolean;
  /** Before anything is sent: goes on, or, once the stop was asked for, waits until the process ends (`leave` is called first). */
  beforeSend(leave?: () => void): Promise<void>;
  /**
   * THE LAST FETCH before a request leaves this process, whoever asks: once the stop was asked for, nothing goes through it any more.
   * What reaches it then waits until the process ends, and is not waited for if its look is counted (`holdingFetch`).
   */
  heldFetch(wire: typeof fetch): typeof fetch;
  /**
   * The fetch of a look at an AI, held as `beforeSend` holds a send: one cut on its way would count against the company's gate. Its requests
   * carry `leave` to `heldFetch`, so a look that waits for its turn at a gate in between is held there too, and no longer waited for.
   */
  holdingFetch(input: Readonly<{ fetchImplementation: typeof fetch }>, leave: () => void): Readonly<{ fetchImplementation: typeof fetch }>;
  /** A look at an AI through `send`: counted among the calls on their way until it ended, however long that takes, and held as above. */
  look<T>(send: typeof fetch, ask: (send: typeof fetch) => Promise<T>): Promise<T>;
  /**
   * A company's own free count of a prompt, waited for, and none asked after the stop. `INSIDE_A_CALL`: asked by the gateway of the AI calls,
   * whose call then leaves it (`SendHeldError`), as before any send; `BY_ITSELF`: its caller waits until the process ends.
   */
  heldCount(count: TokenCounter | undefined, asked: "INSIDE_A_CALL" | "BY_ITSELF"): TokenCounter | undefined;
  /** Aborted when this process waits no longer for the calls on their way. */
  readonly cut: AbortSignal;
  /** How a send of an AI call ended (`ProviderSendWatch.ended`). */
  sendEnded(how: ProviderSendEnd): void;
  /** What is written of a search after its answer: waited for, and counted as recorded or not. */
  written<T>(write: () => Promise<T>): Promise<T>;
  /** `port`, each search counted among the calls on their way until it ended, and none sent once the stop was asked for. */
  countedSearches(port: PerplexitySearchPort): PerplexitySearchPort;
  /** `running` while no stop was asked for; once one was, it settles only when this process may end, however `running` ended. */
  untilEnded<T>(running: Promise<T>): Promise<T | undefined>;
}>;

type StopClock = Readonly<{ now(): number; wait(ms: number): Promise<void> }>;

/** Leaves the gateway of a call whose next send is not made; it never leaves `countModelCalls`. */
export class SendHeldError extends Error {
  constructor() { super("RUNNER_SEND_HELD"); this.name = "SendHeldError"; }
}

const KIND = "DEBATEAI_RUNNER_STOP";
const FOREVER = new Promise<never>(() => undefined);

export function createRunnerAskedStop(input: Readonly<{
  signal: Pick<RunnerRetirementSignal, "stopClaims" | "stopCalls">;
  /** Every model call and every search of this process that is on its way (`countModelCalls`, `countedSearches`, the probes). */
  calls: ModelCallCounter;
  executions: Pick<TaskExecutionCounter, "count">;
  log(line: Readonly<Record<string, string | number>>): void;
  /** What is still to be written before the process ends; it gets `cutMs`, and its failure changes nothing. */
  beforeEnd?: () => Promise<unknown>;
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
  let cutting = false;
  const cut = new AbortController();
  /** The sends that ended since the stop was asked for. */
  const ends: Record<ProviderSendEnd, number> = { RECORDED: 0, NOT_WRITTEN: 0, CUT_CHARGED: 0, CUT: 0 };
  /** The requests of the looks, with what takes each look out of the count. */
  const leaves = new WeakMap<object, () => void>();
  let settleEnded: () => void = () => undefined;
  const ended = new Promise<void>((resolve) => { settleEnded = resolve; });
  /** A line never changes the stop. */
  const say = (event: string, detail: Readonly<Record<string, number>>): void => {
    try { input.log(Object.freeze({ kind: KIND, event, ...detail })); } catch { /* best effort */ }
  };
  /** Reached once: by the wait, which ends with it, or by the cut, which ends the wait. */
  const finish = async (): Promise<void> => {
    over = true;
    const calls = ends.CUT + ends.CUT_CHARGED + input.calls.count();
    say(calls > 0 ? "RUNNER_STOP_CALLS_CUT" : ends.NOT_WRITTEN > 0 ? "RUNNER_STOP_CALLS_NOT_WRITTEN" : "RUNNER_STOP_CALLS_RECORDED",
      { calls, recorded: ends.RECORDED, notWritten: ends.NOT_WRITTEN, onCostPage: ends.CUT_CHARGED });
    // Written if it can be, and never what keeps the process up (its database may be the reason it ends).
    if (input.beforeEnd !== undefined) await Promise.race([input.beforeEnd().catch(() => undefined), clock.wait(timing.cutMs)]);
    settleEnded();
    input.end();
  };
  const cutWhatIsOpen = async (): Promise<void> => {
    if (cutting || over) return;
    cutting = true;
    cut.abort(new DOMException("The runner was asked to end", "AbortError"));
    const until = clock.now() + timing.cutMs;
    while (input.calls.count() > 0 && clock.now() < until) await clock.wait(Math.min(timing.checkMs, 100));
    await finish();
  };
  const settle = async (startedAt: number): Promise<void> => {
    let quietSince: number | null = null;
    let saidAt: number | null = null;
    for (;;) {
      if (over || cutting) return;
      const now = clock.now();
      const calls = input.calls.count();
      if (calls > 0) quietSince = null;
      else quietSince ??= now;
      const quiet = quietSince === null ? -1 : now - quietSince;
      if (quiet >= timing.quietMs && (input.executions.count() === 0 || quiet >= timing.tasksMs)) return finish();
      if (now - startedAt >= timing.limitMs) return cutWhatIsOpen();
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
  const sendEnded = (how: ProviderSendEnd): void => { if (askedAt !== null) ends[how] += 1; };
  const holdingFetch: RunnerAskedStop["holdingFetch"] = ({ fetchImplementation }, leave) => Object.freeze({
    fetchImplementation: async (...[address, init]: Parameters<typeof fetch>) => {
      await beforeSend(leave);
      const request = init ?? {};
      leaves.set(request, leave);
      return fetchImplementation(address, request);
    }
  });
  const counted = async <T>(work: (leave: () => void) => Promise<T>): Promise<T> => {
    const leave = input.calls.enter();
    try {
      return await work(leave);
    } finally {
      leave();
    }
  };
  return Object.freeze({
    ask(): void {
      const now = clock.now();
      if (askedAt !== null) {
        if (now - askedAt >= timing.secondSignalMs) void cutWhatIsOpen();
        return;
      }
      askedAt = now;
      input.signal.stopClaims();
      input.signal.stopCalls();
      void settle(now);
    },
    asked: () => askedAt !== null,
    beforeSend,
    cut: cut.signal,
    sendEnded,
    written: <T>(write: () => Promise<T>): Promise<T> => counted(async () => {
      try {
        const done = await write();
        sendEnded("RECORDED");
        return done;
      } catch (error) {
        sendEnded("NOT_WRITTEN");
        throw error;
      }
    }),
    heldFetch: (wire: typeof fetch): typeof fetch => ((...request: Parameters<typeof fetch>) => askedAt === null ? wire(...request)
      : beforeSend(request[1] === undefined ? undefined : leaves.get(request[1])).then(() => FOREVER)) as typeof fetch,
    holdingFetch,
    look: <T>(send: typeof fetch, ask: (send: typeof fetch) => Promise<T>): Promise<T> =>
      counted((leave) => ask(holdingFetch({ fetchImplementation: send }, leave).fetchImplementation)),
    heldCount: (count: TokenCounter | undefined, asked: "INSIDE_A_CALL" | "BY_ITSELF"): TokenCounter | undefined => count === undefined ? undefined
      : async (...request) => {
        const held = async (): Promise<void> => {
          if (askedAt === null) return;
          if (asked === "INSIDE_A_CALL") throw new SendHeldError();
          await beforeSend();
        };
        await held();
        const counting = await counted(() => count(...request));
        await held();
        return counting;
      },
    countedSearches: (port: PerplexitySearchPort): PerplexitySearchPort => Object.freeze({
      async search(request, signal) {
        await beforeSend();
        return counted(() => port.search(request, signal));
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

/**
 * The web search settings with their port counted and held (`countedSearches`), and the write of a search's charge, which follows it, waited for
 * and told of in the last line; a runner with no search port is unchanged.
 */
export function withCountedSearches<T extends Readonly<{
  search: PerplexitySearchPort | null; searchSeamOf?: ((runId: string) => WebSearchCostSeam) | null;
}>>(settings: T, stop: Pick<RunnerAskedStop, "countedSearches" | "written">): T {
  const seamOf = settings.searchSeamOf;
  return settings.search === null ? settings : Object.freeze({ ...settings, search: stop.countedSearches(settings.search),
    ...(seamOf === undefined || seamOf === null ? {} : { searchSeamOf: (runId: string): WebSearchCostSeam => {
      const seam = seamOf(runId);
      return Object.freeze({ ...seam, recordSearch: (observed: Parameters<WebSearchCostSeam["recordSearch"]>[0]) => stop.written(() => seam.recordSearch(observed)) });
    } }) });
}
