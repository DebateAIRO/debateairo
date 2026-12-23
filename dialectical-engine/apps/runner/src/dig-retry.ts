/**
 * How a paid dig's result that failed on our side is tried again (path-climb.ts's levels and main answer, public-contribution.ts's check,
 * path-rewrite.ts's private rewrite): which failures a later try can get past, the growing wait between tries in this process, the
 * subject each try asks under, and when a failure becomes final. A leaf module, so each of those may import it.
 */

/**
 * How a dig's result that failed on our side is tried again: the first wait after a failed try, doubling up to the longest,
 * and how long after its turn was taken the failure becomes final.
 */
export const DIG_RESULT_RETRY = Object.freeze({ firstWaitMs: 5 * 60_000, longestWaitMs: 2 * 60 * 60_000, giveUpMs: 24 * 60 * 60_000 });

/**
 * The failures on our side a later try can get past: an input not read yet (a private dig's own paths or picks too), a role or a
 * provider out, an unusable reply, a crash.
 */
const RETRIABLE_FAILURES: ReadonlySet<string> = new Set(["INPUT_UNREAD", "PARENT_UNREAD", "DIG_UNREAD", "DIG_PATHS_UNREAD", "ROLE_UNAVAILABLE",
  "UNEXPECTED_ERROR", "CHECK_UNAVAILABLE", "TRANSPORT_DEATH", "WRITE_REJECTED"]);

/** Staff changed the page after this dig's own material was made: its main answer is not written from that material any more. */
export const MAIN_ANSWER_PAGE_REVIEWED = "MAIN_ANSWER_PAGE_REVIEWED" as const;
/** The debate's answer is an end game and this dig's copy of the page, made by the release before, holds none of it. */
export const MAIN_ANSWER_COPY_OUTDATED = "MAIN_ANSWER_COPY_OUTDATED" as const;
const NOT_WRITTEN_FROM: ReadonlySet<string> = new Set([MAIN_ANSWER_PAGE_REVIEWED, MAIN_ANSWER_COPY_OUTDATED]);
/**
 * The code a main answer whose writing threw `code` ends under: the two above are final at once, under their own name, since no later try
 * reads other material; anything else is an unexpected error of ours, tried again.
 */
export function thrownMainAnswerCode(code: string): string {
  return NOT_WRITTEN_FROM.has(code) ? code : "MAIN_ANSWER_UNEXPECTED_ERROR";
}

/** Whether a level's or a main-answer version's failure code is ours and may pass on a later try (never a money stop). */
export function retriableOnOurSide(failureCode: string): boolean {
  const match = /^(?:PATH_REWRITE|MAIN_ANSWER)_([A-Z_]+)$/u.exec(failureCode);
  return match !== null && RETRIABLE_FAILURES.has(match[1]!);
}

/**
 * Each try of a delayed dig in this process: when the last one failed, and how long until the next is due. A process that
 * restarts tries once at once, then waits again. Pure memory: the stored rows keep the clock that makes a failure final.
 */
export type DelayedDigs = Readonly<{
  /** A try of `digRunId` failed on our side at `now` (ms): the wait until the next one. */
  failed: (digRunId: string, now: number) => number;
  /** Whether a try of `digRunId` is due at `now`: always, unless one failed here and its wait has not passed. */
  due: (digRunId: string, now: number) => boolean;
  /** When this process first saw a try of `digRunId` fail, or null. */
  since: (digRunId: string) => number | null;
  /** A try of `digRunId` got through: it waits for nothing. */
  cleared: (digRunId: string) => void;
}>;

export function delayedDigs(retry: Readonly<{ firstWaitMs: number; longestWaitMs: number }> = DIG_RESULT_RETRY): DelayedDigs {
  const held = new Map<string, { first: number; last: number; wait: number }>();
  return Object.freeze({
    failed: (digRunId: string, now: number) => {
      const key = digRunId.toLowerCase();
      const before = held.get(key);
      const wait = before === undefined ? retry.firstWaitMs : Math.min(before.wait * 2, retry.longestWaitMs);
      held.set(key, { first: before?.first ?? now, last: now, wait });
      return wait;
    },
    due: (digRunId: string, now: number) => {
      const entry = held.get(digRunId.toLowerCase());
      return entry === undefined || now - entry.last >= entry.wait;
    },
    since: (digRunId: string) => held.get(digRunId.toLowerCase())?.first ?? null,
    cleared: (digRunId: string) => { held.delete(digRunId.toLowerCase()); }
  });
}

/**
 * The subject a new try of a step is asked under: the step's own the first time it is asked, then `<subject>:try-<n>`, so each try
 * has its own call allowance (a call site's attempts are counted per subject) while the replay book reads every earlier try's
 * calls. `earlier`: the subjects the dig's run already has calls under for this step.
 */
export function trySubjectOf(base: string, earlier: readonly string[]): string {
  if (!earlier.includes(base)) return base;
  let next = 2;
  while (earlier.includes(`${base}:try-${String(next)}`)) next += 1;
  return `${base}:try-${String(next)}`;
}

/**
 * Whether a failure is kept for a later try: one on our side, while `giveUpMs` has not passed since `sinceMs` (when the step's turn was
 * taken). A final failure of ours, or one no later try can get past (the material too large, the stored input holding no path), is
 * logged as needing a person; a money stop is not.
 */
export function failureIsDelayed(failureCode: string, sinceMs: number, nowMs: number, giveUpMs: number,
  log: (event: string, detail: Record<string, unknown>) => void, detail: Record<string, unknown>): boolean {
  const ours = retriableOnOurSide(failureCode);
  if (ours && nowMs - sinceMs < giveUpMs) return true;
  if (ours || /_(?:MATERIAL|DOSSIER)_TOO_LARGE$|^(?:PATH_REWRITE|MAIN_ANSWER)_INPUT_EMPTY$/u.test(failureCode)) {
    log("DIG_RESULT_NEEDS_A_PERSON", { ...detail, failureCode, givenUp: ours });
  }
  return false;
}
