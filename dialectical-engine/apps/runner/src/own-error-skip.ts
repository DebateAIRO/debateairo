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
 * WHEN EVERY AI OF A STEP IS SKIPPED. No turn is ever asked again for an error of ours: no hold, no final retry and no backup
 * member, since our code would refuse that turn again (the owner's earlier ruling: a seat moves to its runner-up only after a
 * vendor's failure). When the same error meets every AI of a step, nothing of that step is left to go on with, and the debate
 * stops as it always did, on the first of those errors in the order the serial debate would have met them
 * (`createOwnErrorSkipBook`), under that error's own code. A step counts as "every AI skipped" only when every turn of it that
 * ended so far ended in a skip of ours: one turn that answered, or that ended any other way (a vendor's halt, a refused reply, a
 * review given up, a spend stop), means the step is not stopped for our error, as it would not be for an AI that could not answer.
 *  - EARLY, so a debate meeting one error everywhere does not go on paying for turns that will all be skipped: as soon as the
 *    skipped turns, all of one code, cover the step (`stopEarly`): every seat the step asks (its support-and-attack seats for the
 *    replies, its reviewer seats for the reviews), a seat that sits out included, has had a turn skipped, or every turn of the
 *    step's whole first round was skipped (the replies to the first answers; the reviews of the first answers), a turn under a
 *    first answer that dropped included. A seat that could not answer, or a turn that was never asked, has no skip of ours, so
 *    such a step never stops early: one AI was not met by our error. The second rule is for a step whose seats are not all
 *    asked in its first round (a path debate's replies, whose writers are chosen per leg). The turns are read IN THE SERIAL
 *    ORDER, never in the order the calls ended: a skip counts only once every turn of the step before it has ended, so a debate
 *    whose calls run together, and a copy that replays it, decide exactly as one call at a time does. The lane is stopped at once.
 *  - LATE, once the arguing is over, for a step whose skips never covered it (`stopWhenEveryTurnSkipped`), with the same rule.
 * Neither stops a debate whose arguing a spend stop or too few members ended: the turns left unasked are that stop's.
 * The first answers never stop here: the first one is never skipped, so that step always has an answer.
 *
 * REPLAY. A skip writes the record the step already writes for an AI that could not answer (the `ledger.could_not_do` row
 * and the answer's mark), and two things of its own (below, "Who carries the call"): the turn's row on the team's list and the
 * site's waiver of the turn's charged attempts. A retry or a Continue replays from the record every call whose last attempt was
 * answered OK (run-replay.ts): the same turn meets the same error at the same place, so it is skipped again (and the step
 * stopped again at the same turn, in a debate whose calls run one at a time), and a reply our code failed on after it came
 * back OK is read from the record, never bought again; its row and its waiver are not written twice. But an error our gateway
 * raises after a billed send, before the attempt is recorded OK (PROVIDER_USAGE_INVALID, PROVIDER_THINKING_LEVEL_CHANGED),
 * leaves that attempt FAILED, so each resumed copy buys that one attempt again; each such attempt is waived too, so the site pays
 * for it, never the person. A fix uploaded in between lets the turn go through.
 *
 * AN ANSWER OUR CODE CANNOT SAVE (`saveFailureSkipsOneTurn`). The same rule reaches past the turn, to the save that files an answered
 * turn into the debate (its point, its marks, its review). The AI has answered and its reply is on record, so the cause decides:
 *  - a cause that passes (the connection lost, a time-out, a lock or a deadlock, the database out of resources or stopped, any error
 *    with no database state, and every stop and run-wide code kept above) keeps its old path: the debate stops for its one automatic
 *    retry, then Continue, and each copy replays the paid answer from the record, free of charge;
 *  - a cause that repeats (the database refuses the row: its data and integrity classes, 22 and 23; a typed error of ours that is not
 *    kept above) would refuse the same answer on every copy, so that one turn is left out exactly as a turn skipped above is: the same
 *    halt record and mark, the same alarm, nothing asked below it, a point already written for it set aside, and the step's book told.
 * A typed error at a save that says the run's own state is broken (`SAVE_STOPS`), not this answer, stops the debate as before.
 * A debate's first answer and the final answer are never left out: there the debate still stops, under the real cause.
 *
 * WHO CARRIES THE CALL. A turn skipped or left out by our fault is the site's: its paid attempts (with its panel's, and those of replies
 * already paid under it and dropped) are handed to the site through the per-call waiver, written once per attempt however often a copy
 * meets the skip again. Each skipped turn also gets one row on the team's list of failures (core.run_turn_skip), which is no failure of
 * the debate.
 */
import { TypedDomainError, isRunLevelSpendStop, teamAlarm } from "@debateai/kernel";
import { JudgeContentRefusedError, NodeReviewContentRefusedError } from "@debateai/judgement";
import { ProviderCallFailedError, ProviderContentUnacceptedError } from "@debateai/providers";
import { RUN_PATH_SET_REFUSALS, RUN_STOPS_NOT_OURS } from "@debateai/battery";
import { RUN_BACK_IN_LINE } from "./back-in-line.js";
import { CALL_LANE_HELD_BACK, CALL_LANE_STOPPED } from "./call-scheduler.js";
import { failurePlaceOf, typedFailureCodeOf } from "./failure-site.js";
import { PLANNED_STOP_CODES } from "./planned-stops.js";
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
  // The planned stops (the month wall's pause), the ceilings, a team grant, a step's tries used up (beside RUN_STOPS_NOT_OURS).
  ...PLANNED_STOP_CODES, "RUN_CEILING_BELOW_ONE_CALL", "STORY_COST_ENVELOPE_REACHED", "STORY_DAILY_CEILING_INSUFFICIENT",
  "INTERNAL_ALLOWANCE_UNAVAILABLE", "INTERNAL_PROVIDER_SETTLEMENT_UNCERTAIN", "INTERNAL_PROVIDER_FRAME_INVALID",
  "RUN_FUNDING_BASIS_CONFLICT", "RUN_FUNDING_BASIS_INVALID",
  // A stop that ends this copy or sets the debate aside.
  "RUNNER_CLAIM_LOST", "RUNNER_TIME_LIMIT_REACHED", "RUNNER_RETIRING", RUN_HANDOVER_IMPOSSIBLE, RUN_BACK_IN_LINE,
  CALL_LANE_STOPPED, CALL_LANE_HELD_BACK,
  // The content lease, the database, the run itself, the release fence.
  "DATABASE_POOL_FAILED", "DATABASE_AHEAD_NOT_ACCEPTED", "CONTENT_CIPHER_UNAVAILABLE", "CONTENT_CIPHERTEXT_ENVELOPE_MISSING",
  "RUN_FROZEN_HEAD_READ_FAILED", "RUN_NOT_FOUND", "RUN_HOLD_RECORDER_UNRESOLVED", "RUN_SETTINGS_VERSION_DRIFT",
  "RUN_SETTINGS_VERSION_UNKNOWN", "MADE_BY_NEWER_RELEASE",
  // Nobody could write the debate's answer: the whole debate stops, and is tried again or carried on.
  "END_GAME_WRITE_FAILED",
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

/** Database states that pass: the connection (08), a transaction rollback such as a deadlock (40), resources (53), a stop (57), the system (58). */
const PASSING_STATE_CLASSES: ReadonlySet<string> = new Set(["08", "40", "53", "57", "58"]);
/** Single passing states of other classes: a lock that could not be had at once. */
const PASSING_STATES: ReadonlySet<string> = new Set(["55P03"]);
/** Database states that repeat on every copy: the row's data (22) and the schema's integrity rules (23). */
const REPEATING_STATE_CLASSES: ReadonlySet<string> = new Set(["22", "23"]);

/**
 * Typed errors of the save's writers that say the run's own state is broken, not this one answer: the graph's writer is another run's,
 * the point's parent is gone from the graph, an edge has no target or its row was refused (its database state is not kept), a pending
 * slot holds another child, a review's edge is no unmeasured edge of this run. Every turn after it would meet the same state, so the
 * debate stops as before. The others the writers throw are about this one answer and leave its turn out: a point's structure
 * (GRAPH_ROOT_STRUCTURE_INVALID, GRAPH_CHILD_STRUCTURE_INVALID), an edge that would close a cycle (GRAPH_CYCLE_WRITE_REJECTED) and a
 * review's measured number out of range (EDGE_BEARING_OUT_OF_RANGE).
 */
export const SAVE_STOPS: ReadonlySet<string> = new Set([
  "GRAPH_RUN_MISMATCH", "GRAPH_PARENT_NOT_FOUND", "EDGE_TARGET_MISSING", "EDGE_INTEGRITY_ERROR", "SPAWN_SLOT_IDENTITY_CONFLICT",
  "EDGE_MEASUREMENT_REFUSED"
]);

/**
 * Whether a failure while an answered turn is saved leaves out that one turn (the module comment, "An answer our code cannot save"): a
 * database state of the data or integrity classes, or a typed error of ours that would skip a turn. Everything else travels as before.
 */
export function saveFailureSkipsOneTurn(error: unknown): boolean {
  if (error instanceof TypedDomainError) return !SAVE_STOPS.has(error.code) && ownErrorSkipsOneAi(error);
  const code = typeof error === "object" && error !== null ? (error as Readonly<{ code?: unknown }>).code : undefined;
  if (typeof code !== "string" || !DATABASE_STATE.test(code)) return false;
  if (PASSING_STATES.has(code) || PASSING_STATE_CLASSES.has(code.slice(0, 2))) return false;
  return REPEATING_STATE_CLASSES.has(code.slice(0, 2));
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
  /** The recorded code, when the caller knows it better than the typed list does (a database state of an answer not saved). */
  code?: string;
  /** Present when the AI answered and our code could not save the answer. */
  saved?: false;
}>;

/**
 * The one alarm line of a skip: the code (only a code on the runtime list, else the runner's catch-all), the step, the call
 * site, the AI and its seat, the run, and the first place in our program the error came from (a file and a line). Never the
 * error's message, which can hold a person's words, a page's text or an AI's reply.
 */
export function alarmOwnErrorSkip(error: unknown, facts: OwnErrorSkipFacts): void {
  const place = failurePlaceOf(error)[0]?.split(" ")[0] ?? null;
  teamAlarm(ONE_AI_SKIPPED_OWN_ERROR, {
    code: facts.code ?? typedFailureCodeOf(error) ?? UNLISTED_CODE,
    step: facts.step,
    runId: facts.runId,
    callSiteKey: facts.callSiteKey,
    providerRef: facts.providerRef,
    role: facts.role,
    seatIndex: facts.seatIndex,
    place,
    ...(facts.saved === false ? { saved: false } : {})
  });
}

/** A chain step's place in the serial debate's order, compared item by item (index.ts `ChainRank`). */
type Rank = readonly number[];

/**
 * A failure's code, as the step's "same error" test compares them: a typed error's own code, else a database state's class (an answer
 * not saved); none for anything else.
 */
function codeOf(error: unknown): string | null {
  if (error instanceof TypedDomainError) return error.code;
  const code = typeof error === "object" && error !== null ? (error as Readonly<{ code?: unknown }>).code : undefined;
  return typeof code === "string" && DATABASE_STATE.test(code) ? `SQLSTATE_CLASS_${code.slice(0, 2)}` : null;
}

function compareRanks(left: Rank, right: Rank): number {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? -1) - (right[index] ?? -1);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** How a turn of a main step ended, other than a skip of ours. */
export type OwnErrorTurnEnd = "ANSWERED" | "OTHER";

/** One turn skipped for an error of ours: its error, its seat's place (`seatPlaceOf`) and its chain's rank in the serial order. */
export type OwnErrorTurnSkip = Readonly<{ error: unknown; seat: string; rank: Rank }>;

/** How one turn of a main step ended: answered, skipped for an error of ours, or ended another way. */
export type OwnErrorTurnRecord =
  | Readonly<{ kind: OwnErrorTurnEnd }>
  | (Readonly<{ kind: "SKIPPED" }> & OwnErrorTurnSkip);

/**
 * What covers a step for the early stop, all of it fixed when the run is claimed: every seat the step asks (each by
 * `seatPlaceOf`), and how many turns its whole first round plans (0: never covered that way). Nothing is left out for a seat that
 * sits out or a first answer that dropped: such a seat, or such a first-round turn, never has a skip of ours, so the step cannot
 * stop early, and only the end-of-arguing rule (every turn that ended, ended in a skip of ours) can stop it.
 */
export type OwnErrorStepCover = Readonly<{ seats: readonly string[]; firstRoundTurns: number }>;

/** A seat's key in the book: its role and the index the assignment pinned. */
export function seatPlaceOf(seat: Readonly<{ role: string; pinnedSeatIndex: number }>): string {
  return `${seat.role}#${String(seat.pinnedSeatIndex)}`;
}

export type OwnErrorSkipBook = Readonly<{
  /**
   * One turn skipped: its step, its place in the serial order (none in the serial engine's own loops), its error, the seat it
   * was asked of, and whether it is a turn of the step's first round.
   */
  note(step: OwnErrorSkipStep, rank: Rank, error: unknown, seat: string, firstRound?: boolean): void;
  /** One turn of a main step that ended without a skip of ours: it answered, or it ended another way. */
  ended(step: OwnErrorSkipStep, end: OwnErrorTurnEnd): void;
  /** A turn told as ended (it answered) whose answer our code then could not save: it is taken back before it is noted as skipped. */
  unanswered(step: OwnErrorSkipStep): void;
  /** How many turns were skipped in a step. */
  skipped(step: OwnErrorSkipStep): number;
  /**
   * The early stop: the step's first error, once every turn of it kept so far was skipped, all of them for one and the same code
   * (different codes are different faults, not one error that meets every AI), and the skips cover the step; else null. The book
   * must be told the turns in the serial order (the runner keeps them so), so the answer never depends on which call ended first.
   */
  stopEarly(step: OwnErrorSkipStep, cover: OwnErrorStepCover): Readonly<{ error: unknown }> | null;
  /** Once the arguing is over: the first error of a step whose every ended turn was a skip of ours; else null. */
  stopWhenEveryTurnSkipped(): Readonly<{ error: unknown }> | null;
  /** Whether this error was thrown as a step's stop, so a step's own catch lets it travel as it is. */
  isStop(error: unknown): boolean;
}>;

/** The errors thrown as a step's stop, by object (each is one run's own error object, so runs never share one). */
const STEP_STOPS = new WeakSet<object>();

/**
 * Whether this error was thrown as a main step's stop for an error of ours met by every AI of the step: a step's own catch
 * (the review's `reviewFailureOutcome`) lets it travel as it is, so the debate ends under its own code.
 */
export function isOwnErrorStepStop(error: unknown): boolean {
  return typeof error === "object" && error !== null && STEP_STOPS.has(error);
}

/** One run's skips, kept in memory for the life of this copy of the debate: a resumed copy meets its skips again. */
export function createOwnErrorSkipBook(): OwnErrorSkipBook {
  type Skip = {
    readonly step: OwnErrorSkipStep; readonly rank: Rank; readonly order: number; readonly error: unknown; readonly seat: string;
    readonly firstRound: boolean;
  };
  const skips: Skip[] = [];
  const others = new Map<OwnErrorSkipStep, number>();
  const firstOf = (candidates: readonly Skip[]): Readonly<{ error: unknown }> | null => {
    const first = [...candidates].sort((left, right) => compareRanks(left.rank, right.rank) || left.order - right.order)[0];
    if (first === undefined) return null;
    if (typeof first.error === "object" && first.error !== null) STEP_STOPS.add(first.error);
    return Object.freeze({ error: first.error });
  };
  /** Every turn of the step that ended so far was a skip of ours, and there was at least one. */
  const onlySkips = (step: OwnErrorSkipStep): readonly Skip[] =>
    (others.get(step) ?? 0) > 0 ? [] : skips.filter((skip) => skip.step === step);
  return Object.freeze({
    note: (step: OwnErrorSkipStep, rank: Rank, error: unknown, seat: string, firstRound = false): void => {
      skips.push(Object.freeze({ step, rank: Object.freeze([...rank]), order: skips.length, error, seat, firstRound }));
    },
    ended: (step: OwnErrorSkipStep, _end: OwnErrorTurnEnd): void => {
      others.set(step, (others.get(step) ?? 0) + 1);
    },
    unanswered: (step: OwnErrorSkipStep): void => {
      const count = others.get(step) ?? 0;
      if (count > 0) others.set(step, count - 1);
    },
    skipped: (step: OwnErrorSkipStep): number => skips.filter((skip) => skip.step === step).length,
    stopEarly: (step: OwnErrorSkipStep, cover: OwnErrorStepCover) => {
      const stepSkips = onlySkips(step);
      if (stepSkips.length === 0 || new Set(stepSkips.map((skip) => codeOf(skip.error))).size !== 1) return null;
      const seatsSkipped = new Set(stepSkips.map((skip) => skip.seat));
      const covered = (cover.seats.length > 0 && cover.seats.every((seat) => seatsSkipped.has(seat)))
        || (cover.firstRoundTurns > 0 && stepSkips.filter((skip) => skip.firstRound).length === cover.firstRoundTurns);
      return covered ? firstOf(stepSkips) : null;
    },
    stopWhenEveryTurnSkipped: () => firstOf((["MAKER_POSITION", "EXPANSION", "REVIEW"] as const).flatMap(onlySkips)),
    isStop: isOwnErrorStepStop
  });
}
