// apps/runner/src/own-error-skip.ts
/**
 * AN ERROR OF OUR OWN IN ONE AI'S TURN SKIPS THAT AI, NEVER THE WHOLE DEBATE.
 *
 * Plain words: in the main steps of a debate (the first answers, the support and attack replies, the reviewer), a check
 * or a step of our own code that fails while one AI's turn is being prepared, sent or read used to end the whole debate,
 * even when every other AI answered well. The owner's rule: treat it like an AI that could not answer. That AI is skipped
 * for that step, exactly as the step already skips an AI that could not be reached (its reply is given up and disclosed as
 * a halted branch, its point's review is given up, a path's first answer drops its path), the debate goes on, and the team
 * is alarmed (ONE_AI_SKIPPED_OWN_ERROR), because a skip is always a fault of ours to fix.
 *
 * WHICH ERRORS QUALIFY (`ownErrorSkipsOneAi`, the one place this is decided). A typed error of ours (`TypedDomainError`) that
 * belongs to ONE turn. Everything below keeps its own path, exactly as before:
 *  - a vendor's failure (`ProviderCallFailedError`): the backup, the cooldown hold, the final retry and the halt already
 *    apply to it;
 *  - a reply that could not be used (a refusal after the gateway's repairs, a parse or schema failure): the owner's
 *    earlier rulings decide those (a reply is given up, a first answer goes to a spare, a review to another reviewer);
 *  - the money and quota stops: the month wall and its pause, every ceiling, the day, the person's allowance, a team
 *    grant that is gone, a step's tries used up, and money bookkeeping that failed. Skipping one would spend or hide money
 *    the debate's limits were set to guard;
 *  - a stop that ends this copy of the debate or sets it aside: the claim lost, the time limit, a retiring release, a
 *    stopped call lane, a hand-over between two wordings, the debate erased;
 *  - the content lease, the database pool, the database or the release fence: they fail the whole run, never one turn.
 *    An untyped error (a database driver's, a TypeError, a crash) never qualifies either: it is not a check of ours;
 *  - a setting that could not be read, sealed or configured: it is the same for every AI of the step by construction;
 *  - any error that carries one of the above as its cause.
 * Any other typed error of ours qualifies, including one written after this list: a new stop, money refusal or run-wide failure
 * must be added below by name, or it would skip one AI's turn instead of stopping the debate.
 *
 * WHEN EVERY AI OF A STEP IS SKIPPED. Nothing in the step is left to go on with, so the debate stops as it always did, on
 * the first of those errors in the order the serial debate would have met them (`createOwnErrorSkipBook`). No turn is ever
 * asked again for an error of ours: no hold, no final retry and no backup member, since our code would refuse that turn
 * again and a reply already paid for would be paid twice. The owner's earlier ruling (a seat moves to its runner-up only
 * after a vendor's failure) says the same.
 *
 * REPLAY. A skip writes the record the step already writes for an AI that could not answer (the `ledger.could_not_do` row
 * and the answer's mark) and nothing new. A retry or a Continue replays every recorded call from the record (run-replay.ts):
 * the same turn meets the same error at the same place, so it is skipped again, and a reply already paid for is read from
 * the record, never bought again. A fix uploaded in between lets that turn go through instead, with nothing paid twice.
 */
import { TypedDomainError, isRunLevelSpendStop, teamAlarm } from "@debateai/kernel";
import { JudgeContentRefusedError, NodeReviewContentRefusedError } from "@debateai/judgement";
import { ProviderCallFailedError, ProviderContentUnacceptedError } from "@debateai/providers";
import { RUN_PATH_SET_REFUSALS, RUN_STOPS_NOT_OURS } from "@debateai/battery";
import { CALL_LANE_HELD_BACK, CALL_LANE_STOPPED } from "./call-scheduler.js";
import { failurePlaceOf, typedFailureCodeOf } from "./failure-site.js";
import { RUN_MONTH_PAUSED } from "./month-pause.js";
import { RUN_HANDOVER_IMPOSSIBLE } from "./run-replay.js";

/** The team alarm of one AI's turn skipped for an error of ours. */
export const ONE_AI_SKIPPED_OWN_ERROR = "ONE_AI_SKIPPED_OWN_ERROR" as const;

/** The runner's catch-all for a typed code that is not on the runtime list (index.ts UNRECOGNIZED_DOMAIN_CODE). */
const UNLISTED_CODE = "UNRECOGNIZED_DOMAIN_ERROR";

/** The main steps whose turns may be skipped, named as their `ledger.could_not_do` halt records name them. */
export type OwnErrorSkipStep = "MAKER_POSITION" | "EXPANSION" | "REVIEW";

/**
 * The codes that keep their own path, by name. Each group is one of the module comment's reasons; the lists the rest of the
 * program already keeps (the run-level spend stops, the stops that are not ours, a path set's final refusals) are read beside it.
 */
const STAYS_AS_IT_IS: ReadonlySet<string> = new Set([
  // The month wall's pause, the ceilings, a team grant, a step's tries used up (beside RUN_STOPS_NOT_OURS).
  RUN_MONTH_PAUSED, "RUN_CEILING_BELOW_ONE_CALL", "STORY_COST_ENVELOPE_REACHED", "STORY_DAILY_CEILING_INSUFFICIENT",
  "INTERNAL_ALLOWANCE_UNAVAILABLE", "INTERNAL_PROVIDER_SETTLEMENT_UNCERTAIN", "INTERNAL_PROVIDER_FRAME_INVALID",
  "RUN_FUNDING_BASIS_CONFLICT", "RUN_FUNDING_BASIS_INVALID",
  // A stop that ends this copy or sets the debate aside.
  "RUNNER_CLAIM_LOST", "RUNNER_TIME_LIMIT_REACHED", "RUNNER_RETIRING", RUN_HANDOVER_IMPOSSIBLE, CALL_LANE_STOPPED, CALL_LANE_HELD_BACK,
  // The content lease, the database, the run itself, the release fence.
  "DATABASE_POOL_FAILED", "DATABASE_AHEAD_NOT_ACCEPTED", "CONTENT_CIPHER_UNAVAILABLE", "CONTENT_CIPHERTEXT_ENVELOPE_MISSING",
  "RUN_FROZEN_HEAD_READ_FAILED", "RUN_NOT_FOUND", "RUN_HOLD_RECORDER_UNRESOLVED", "RUN_SETTINGS_VERSION_DRIFT",
  "RUN_SETTINGS_VERSION_UNKNOWN", "MADE_BY_NEWER_RELEASE",
  // A reply that could not be used, and a maker asked to grade its own work (the review's own rule, which travels as before).
  "PROVIDER_CONTENT_UNACCEPTED", "PROVIDER_STRUCTURE_UNREPAIRED", "COMPARING_JUDGE_REPLY_REFUSED", "PRODUCER_GRADING_FORBIDDEN"
]);

/** Whole families of the same reasons, by the start of their codes: money bookkeeping, the lease, the release fence, a ceiling row. */
const STAYS_BY_PREFIX: readonly string[] = Object.freeze([
  "MODEL_SPEND_", "COST_ENVELOPE_", "INTERNAL_FUNDING_", "INTERNAL_ALLOWANCE_", "CONTENT_LEASE_", "RELEASE_", "STRUCTURAL_CEILING_"
]);

/** By the end of their codes: a reply that could not be read, and a setting that could not be read, sealed or configured. */
const STAYS_BY_SUFFIX: readonly string[] = Object.freeze([
  "_PARSE_FAILURE", "_SCHEMA_FAILURE", "_UNRESOLVED", "_UNSEALED", "_UNCONFIGURED", "_PROVENANCE_MISSING"
]);

/** How deep a cause is read: three levels, as the answer's backup rule reads its stops (answer-backups.ts). */
const CAUSE_DEPTH = 3;

/** A database driver's error, by its five-character state (as failure-site.ts `logCodeOf` reads one). */
const DATABASE_STATE = /^[0-9A-Z]{5}$/u;

function staysAsItIs(error: unknown, depth: number): boolean {
  if (error === null || error === undefined) return false;
  if (error instanceof ProviderCallFailedError || error instanceof ProviderContentUnacceptedError
    || error instanceof JudgeContentRefusedError || error instanceof NodeReviewContentRefusedError) return true;
  if (isRunLevelSpendStop(error)) return true;
  const code = (error as Readonly<{ code?: unknown }>).code;
  // A database failure our own error carries as its cause is still the database's: it is never one turn's.
  if (!(error instanceof TypedDomainError) && typeof code === "string" && DATABASE_STATE.test(code)) return true;
  if (typeof code === "string" && (STAYS_AS_IT_IS.has(code) || RUN_STOPS_NOT_OURS.has(code) || RUN_PATH_SET_REFUSALS.has(code)
    || STAYS_BY_PREFIX.some((prefix) => code.startsWith(prefix)) || STAYS_BY_SUFFIX.some((suffix) => code.endsWith(suffix)))) {
    return true;
  }
  if (depth >= CAUSE_DEPTH || typeof error !== "object") return false;
  let cause: unknown;
  try {
    cause = (error as Readonly<{ cause?: unknown }>).cause;
  } catch {
    return false;
  }
  return staysAsItIs(cause, depth + 1);
}

/** Whether an error met in ONE AI's turn of a main step skips that AI (the module comment says which and why). */
export function ownErrorSkipsOneAi(error: unknown): boolean {
  return error instanceof TypedDomainError && !staysAsItIs(error, 0);
}

/** Where the skipped turn was: the step, its call site, the AI asked (as the seat book names it), and the run. */
export type OwnErrorSkipFacts = Readonly<{
  runId: string;
  step: OwnErrorSkipStep;
  callSiteKey: string;
  providerRef: string | null;
  role: string | null;
  seatIndex: number | null;
}>;

/**
 * The one alarm line of a skip: the code (only a code on the runtime list, else the runner's catch-all), the step, the call
 * site, the AI and its seat, the run, and the first place in our program the error came from (a file and a line). Never the
 * error's message, which can hold a person's words, a page's text or an AI's reply.
 */
export function alarmOwnErrorSkip(error: unknown, facts: OwnErrorSkipFacts): void {
  const place = failurePlaceOf(error)[0]?.split(" ")[0] ?? null;
  teamAlarm(ONE_AI_SKIPPED_OWN_ERROR, {
    code: typedFailureCodeOf(error) ?? UNLISTED_CODE,
    step: facts.step,
    runId: facts.runId,
    callSiteKey: facts.callSiteKey,
    providerRef: facts.providerRef,
    role: facts.role,
    seatIndex: facts.seatIndex,
    place
  });
}

/** A chain step's place in the serial debate's order, compared item by item (index.ts `ChainRank`). */
type Rank = readonly number[];

function compareRanks(left: Rank, right: Rank): number {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? -1) - (right[index] ?? -1);
    if (difference !== 0) return difference;
  }
  return 0;
}

export type OwnErrorSkipBook = Readonly<{
  /** One turn skipped: its step, its place in the serial order (none in the serial engine's own loops) and its error. */
  note(step: OwnErrorSkipStep, rank: Rank, error: unknown): void;
  /** How many turns were skipped in a step (for a test and for the team's line). */
  skipped(step: OwnErrorSkipStep): number;
  /**
   * Once the arguing is over: the error to end the debate with when a step had a turn skipped and none answered (the first
   * in the serial order, then in the order they were met), else null. `answered` is each step's count of turns that answered.
   */
  stopWhenNoneAnswered(answered: Readonly<Record<OwnErrorSkipStep, number>>): Readonly<{ error: unknown }> | null;
}>;

/** One run's skips, kept in memory for the life of this copy of the debate: a resumed copy meets its skips again. */
export function createOwnErrorSkipBook(): OwnErrorSkipBook {
  const skips: { readonly step: OwnErrorSkipStep; readonly rank: Rank; readonly order: number; readonly error: unknown }[] = [];
  return Object.freeze({
    note: (step: OwnErrorSkipStep, rank: Rank, error: unknown): void => {
      skips.push(Object.freeze({ step, rank: Object.freeze([...rank]), order: skips.length, error }));
    },
    skipped: (step: OwnErrorSkipStep): number => skips.filter((skip) => skip.step === step).length,
    stopWhenNoneAnswered: (answered: Readonly<Record<OwnErrorSkipStep, number>>) => {
      const first = skips.filter((skip) => answered[skip.step] === 0)
        .sort((left, right) => compareRanks(left.rank, right.rank) || left.order - right.order)[0];
      return first === undefined ? null : Object.freeze({ error: first.error });
    }
  });
}
