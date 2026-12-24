/**
 * WHAT WAS MADE BEFORE START, GIVEN TO THE DEBATE IT WAS MADE FOR. Every small call before Start is charged at once and names its question or
 * its dig box (a try, signing.ts). Start gives the calls of its tries to the new debate, so that they come back if the site stops it.
 *
 * Two of them would be missed by Start alone:
 *  · A debate whose setup failed after its run was made: the page gets an error, and the calls were still for that debate. Whoever makes the
 *    run says so on the error (`startFailedWithRun`), and the route gives the calls to it before it answers.
 *  · A call still running at Start (a list writer, a clarifying question nobody waited for): its charge is written after the calls were given.
 *    So a call says when it begins (`making`), and once its charge is written the calls are given again to the Start that came meanwhile. A
 *    call begun after that Start is not its own and is left alone.
 *
 * A third belongs to it under another name: a page that was loaded again names its dig box by a new id, and is given the brief its first id
 * paid for. Whoever hands it out says so (`reused`), and the Start of the new id takes the calls of the first one too, unless a debate that
 * still counts them has them already.
 *
 * The book of Starts is this process's memory. While an upload runs, a call the process before began and a Start the new one made do not meet:
 * that call stays counted. Giving never fails a Start and never a call: what could not be given stays counted, with one line that names
 * the debate and no person or word.
 */
export type BeforeStartLinks = Readonly<{
  /** At Start, once the run is made: resolved when every try's calls are given, or could not be. */
  started(input: Readonly<{ ownerRef: string; tryRefs: readonly string[]; runId: string }>): Promise<void>;
  /** Paid work for this try begins: what it returns is to be called each time a charge of it is written. */
  making(tryRef: string): () => Promise<void>;
  /** `tryRef` was given what the calls of `paidBy` had made: its Start takes them too. */
  reused(tryRef: string, paidBy: string): void;
}>;

/** How often one giving is tried (two Starts of one question at once may turn one away), the waits between, and how many tries are remembered. */
export const BEFORE_START_GIVING = Object.freeze({ waitsMs: Object.freeze([100, 400]), tries: 5_000 });

type Start = Readonly<{ no: number; ownerRef: string; runId: string }>;
/**
 * What a paid call before Start is made for: the question's or dig box's try, or null when the page named none. Every such call's reader asks for
 * it by this name, so a call that says nothing of it does not compile: its cost would stay counted when we stop the debate it was made for.
 */
export type MadeFor = Readonly<{ tryRef: string | null }>;

type Give = (input: Readonly<{ ownerRef: string; tryRef: string; runId: string }>) => Promise<number>;

export function createBeforeStartLinks(deps: Readonly<{
  /** Gives a try's calls on the connection of the request that starts. */
  give: Give;
  /** The same with no request left: a call may end after its person signed out. */
  giveLate: Give;
  report(line: Readonly<{ event: string; run_id: string }>): void;
  wait?: (ms: number) => Promise<void>;
}>): BeforeStartLinks {
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
  const starts = new Map<string, readonly Start[]>();
  const paidByOthers = new Map<string, readonly string[]>();
  let no = 0;
  const giving = async (give: Give, tryRef: string, start: Start): Promise<void> => {
    for (let at = 0; ; at += 1) {
      try {
        await give({ ownerRef: start.ownerRef, tryRef, runId: start.runId });
        return;
      } catch {
        const pause = BEFORE_START_GIVING.waitsMs[at];
        if (pause === undefined) {
          deps.report({ event: "api.start_step.try_link_failed", run_id: start.runId });
          return;
        }
        await wait(pause);
      }
    }
  };
  return Object.freeze({
    async started({ ownerRef, tryRefs, runId }): Promise<void> {
      no += 1;
      const start: Start = Object.freeze({ no, ownerRef, runId });
      const named = [...new Set(tryRefs.flatMap((tryRef) => [tryRef, ...(paidByOthers.get(tryRef) ?? [])]))];
      // Written in the book first: a charge recorded from here on finds this Start, and one recorded before is there to be given.
      for (const tryRef of named) {
        const before = starts.get(tryRef) ?? [];
        starts.delete(tryRef);
        starts.set(tryRef, Object.freeze([...before, start]));
      }
      while (starts.size > BEFORE_START_GIVING.tries) starts.delete(starts.keys().next().value!);
      for (const tryRef of named) await giving(deps.give, tryRef, start);
    },
    reused(tryRef: string, paidBy: string): void {
      const known = paidByOthers.get(tryRef) ?? [];
      if (tryRef === paidBy || known.includes(paidBy)) return;
      paidByOthers.delete(tryRef);
      paidByOthers.set(tryRef, Object.freeze([...known, paidBy]));
      while (paidByOthers.size > BEFORE_START_GIVING.tries) paidByOthers.delete(paidByOthers.keys().next().value!);
    },
    making(tryRef: string): () => Promise<void> {
      const began = no;
      return async () => {
        const start = starts.get(tryRef)?.find((one) => one.no > began);
        if (start !== undefined) await giving(deps.giveLate, tryRef, start);
      };
    }
  });
}

const failedWithRun = new WeakMap<object, string>();

/** The error of a Start whose run was already made, marked with that run; the error itself is unchanged. */
export function startFailedWithRun<E>(error: E, runId: string | undefined): E {
  if (runId !== undefined && typeof error === "object" && error !== null) failedWithRun.set(error, runId);
  return error;
}

/** The run a failed Start had made; null when it had made none. */
export function runOfFailedStart(error: unknown): string | null {
  return typeof error === "object" && error !== null ? failedWithRun.get(error) ?? null : null;
}
