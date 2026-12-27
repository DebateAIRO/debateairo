import { STORY_NOT_CHECKED_RESERVATION, type MakerLineage, type StoryBody } from "@debateai/contract";
import { DAILY_COST_ENVELOPE_REACHED, PERSON_ALLOWANCE_REACHED, RUN_COST_ENVELOPE_MONEY_REACHED } from "@debateai/budget";
import { TypedDomainError } from "@debateai/kernel";
import { ProviderCallFailedError, ProviderContentUnacceptedError } from "@debateai/providers";
import { STORY_CHECKER_OVER_LINE, storyCheckerBackupSignalOf, type StoryCheckerBackupSignal } from "./backup.js";
import type { StoryCheckerVerdict } from "./validate.js";

/**
 * THE WRITE-AND-CHECK LOOP (spec §6). Each round the storyteller writes (its
 * call already ran the deterministic checks as its content classifier), then
 * the checker judges. Satisfied: READY. Rounds used up while the checker still
 * objects: READY_WITH_RESERVATION, carrying the last objection verbatim.
 *
 * It NEVER throws for what a provider, a budget or a dependency does. A failure
 * after an earlier round produced a checked-but-objected draft keeps that draft
 * as READY_WITH_RESERVATION with its objection (spec §6); with no such draft it
 * is a FAILED outcome with a code and a cause, so the caller can store it and
 * the site stops waiting. It throws only on a programming error (fewer than one
 * round, or a round count that is not an integer).
 *
 * Story v4 (R1d, spec §7.2 items 7-8; `input.v4`): only a MISLEADING problem starts another round. A verdict that is
 * not satisfied but not misleading is a wording note: the draft is served READY with no reservation, and the note stays
 * in the round record for the owner. A misleading round hands the next its own draft (`priorDraft`) and the problem,
 * so the storyteller revises what it wrote; misleading on the last round is READY_WITH_RESERVATION. `firstRound` lets
 * a second loop (the backup storyteller) number its rounds after the first loop's; the last round is at most 8, the
 * story call-site keys' range.
 *
 * W3-5 (dig-model revision): the loop is generic in the draft it carries (`B`, the story's body by default), so the path
 * rewrite (./path-rewrite.ts) reuses these rounds, this fallback and these failure codes for its own draft.
 *
 * THE BACKUP CHECKER (`backupChecker`, optional). When the checker's own call cannot be completed — one of the backup writer's
 * four signals (a call that ended cut off at its output limit always counts as out of room here), or its call site already spent
 * by an earlier copy of the run (`storyCheckerBackupSignalOf`) — the loop asks the
 * wrapper for one model of another company than the draft's writer's and the failed checker's. That model runs the same check of
 * the same draft, and every later round of this loop is checked by it too, never by the checker that failed. When that backup's
 * own call cannot be completed either (again one of those signals), the loop asks the wrapper again, naming every checker that
 * failed in this loop (`failedRefs`), so each remaining model of another company is asked in turn, never one that already failed.
 * A checker that answered (an objection included), a money stop, a stopped run or anything unknown asks for no backup. When no
 * company is left, the loop stops exactly as it does today, with the last failure. Without the dependency, nothing changes.
 *
 * A CHECK ON RECORD (`checkerOnRecord`, optional). An earlier copy of the run may have had this very draft checked by a backup. That
 * backup is asked for this draft alone, before anybody else, so its check is read back. It says nothing of who can check now: the next
 * draft goes to whoever would have checked this one without the record.
 *
 * A DRAFT SERVED NOT CHECKED (`notCheckedWhen`, optional; the owner's rule: a check of ours must not end work a person paid for).
 * "Never asked" holds for a draft, not for one call: only when, in this round, every checker call that failed was one the caller names
 * (the size line on the checker's packet, which holds the draft, before any reply), so no checker replied about the draft and none
 * failed for any other reason (money, a member that sits out, an unusable reply). Before such a draft is served unchecked, a backup
 * checker whose vendor counts the packet itself is asked (`backupChecker` with `counted`, signal OVER_LINE), when the line-up has one
 * of another company: an estimate may keep the draft from a checker that a real count lets through. When none is left and the loop
 * would otherwise end FAILED (no earlier checked draft to keep), the draft just written and paid for is served
 * READY_WITH_RESERVATION, marked `notChecked`, with `STORY_NOT_CHECKED_RESERVATION` as its reservation and the check that could not
 * be made as its `laterFailure`. In no other case is an unchecked draft served: a checker that answered (an objection included) is
 * read as always, an earlier objected draft is kept as always, and a round in which a checker was reached ends as it always did.
 */

export const STORY_LOOP_FAILURE_CODES = Object.freeze({
  writeRejected: "STORY_WRITE_REJECTED",
  transportDeath: "STORY_TRANSPORT_DEATH",
  checkUnavailable: "STORY_CHECK_UNAVAILABLE",
  envelopeExhausted: "STORY_ENVELOPE_EXHAUSTED",
  unexpected: "STORY_UNEXPECTED_ERROR"
} as const);

/** The story money seam's refusal (the story gateway's own envelope, spec §8). */
const STORY_COST_ENVELOPE_REACHED = "STORY_COST_ENVELOPE_REACHED";
/** The attempt-allowance refusal the gateway wrapper throws (`apps/runner/src/index.ts`). */
const STORY_CALL_BUDGET_EXHAUSTED = "CALL_BUDGET_EXHAUSTED";
/** A dependency resolved to something that is not the result its contract promises. */
const STORY_DEPENDENCY_RESULT_INVALID = "STORY_DEPENDENCY_RESULT_INVALID";
/** The cause of an unsatisfied verdict without an objection (the name the verdict parser uses). */
const STORY_CHECKER_OBJECTION_REQUIRED = "STORY_CHECKER_OBJECTION_REQUIRED";
/** The cause when what was thrown carries no code-shaped code or name. */
const STORY_CAUSE_UNKNOWN = "UNKNOWN";
/** A cause is a typed code or an error class name, never a message or model text. */
const STORY_CAUSE_SHAPE = /^[A-Za-z][A-Za-z0-9_]{0,95}$/u;

/** The reservation of a draft served not checked (`notCheckedWhen`): a code, never a checker's words (@debateai/contract). */
export { STORY_NOT_CHECKED_RESERVATION };

/** The last round a story call-site key names (`STORY:STORYTELLER:1` to `:8`; the register caps the rounds at 8). */
const STORY_LOOP_LAST_ROUND = 8;

/** The loop's last round (`STORY_LOOP_LAST_ROUND`), for the writer's backup loop (Task 17 review 2): one number, one place. */
export function storyLoopLastRound(): number {
  return STORY_LOOP_LAST_ROUND;
}

/** `STORY:STORYTELLER:{round}` or `STORY:CHECKER:{round}`: the only call sites the story gateway accepts. */
export function storyCallSiteKey(role: "STORYTELLER" | "CHECKER", round: number): string {
  return `STORY:${role}:${String(round)}`;
}

export interface StoryCallRecord {
  readonly artifactRef: string;
  readonly callSiteKey: string;
  readonly lineage: MakerLineage;
}

/** What the loop reads of a checker's verdict (the story's carries its criteria too; the path rewrite's does not). */
export type StoryLoopVerdict = Pick<StoryCheckerVerdict, "satisfied" | "objection" | "misleading">;

export interface StoryLoopDependencies<B = StoryBody> {
  /**
   * `priorDraft` (story v4): the draft the checker found misleading, which this round revises as the model's own turn
   * (`buildStoryRevisionPrompt`). Always null under v3, and in a loop's first round.
   */
  writeStory(input: {
    readonly round: number;
    readonly priorObjection: string | null;
    readonly priorDraft: B | null;
  }): Promise<StoryCallRecord & { readonly body: B }>;
  checkStory(input: { readonly round: number; readonly candidate: B }): Promise<StoryCallRecord & { readonly verdict: StoryLoopVerdict }>;
  /**
   * The backup checker for a draft written by `writerRef` (its record's provider ref), after the checker's call ended with
   * `signal`: one model of another company and its check of the same draft at the backup checker's call site; null when no
   * company is left. `failedRefs`: the backup checkers whose own calls already failed in this loop (absent when none did), which
   * the wrapper must not name again. Absent: no backup checker, the loop as it always was.
   */
  readonly backupChecker?: (input: Readonly<{
    round: number; writerRef: string; signal: StoryCheckerBackupSignal; failedRefs?: readonly string[];
    /** Only a checker whose vendor counts the packet itself (signal OVER_LINE: the 100K line kept the draft from the checker). */
    counted?: true;
  }>) => StoryLoopBackupChecker<B> | null;
  /** The backup checker whose check of this very draft is on record from an earlier copy of the run, or null. */
  readonly checkerOnRecord?: (input: { readonly round: number; readonly candidate: B }) => StoryLoopBackupChecker<B> | null;
}

/** A backup checker as the loop calls it: its provider ref, and its check, the same as the planned checker's. */
export type StoryLoopBackupChecker<B = StoryBody> = Readonly<{
  providerRef: string;
  check: StoryLoopDependencies<B>["checkStory"];
}>;

export interface StoryRoundRecord {
  readonly round: number;
  readonly writer: StoryCallRecord;
  /** The call whose verdict this round has: the planned checker's, or the backup checker's on a round a backup checked. */
  readonly checker: StoryCallRecord | null;
  readonly satisfied: boolean;
  readonly objection: string | null;
  /** Story v4 only, on a round whose checker answered: whether the objection named a misleading problem. */
  readonly misleading?: boolean;
  /** Only on a round a backup checker checked: why the planned checker's call could not be completed. */
  readonly checkerBackup?: Readonly<{ signal: StoryCheckerBackupSignal }>;
}

/** A later round's failure, when the loop kept an earlier checked draft instead (spec §6). */
export interface StoryLaterFailure {
  readonly failureCode: string;
  /** Same shape as a FAILED outcome's cause: a typed code or a class name, never model text. */
  readonly cause: string;
}

export type StoryLoopOutcome<B = StoryBody> =
  | {
    readonly outcome: "READY" | "READY_WITH_RESERVATION";
    readonly body: B;
    readonly reservation: string | null;
    /**
     * The round whose draft is served, and whose writer and checker made it.
     * Under the earlier-draft fallback this is that earlier round, not the last
     * one run, so the stored lineage names the models that wrote and judged the
     * story the reader sees.
     */
    readonly servedRound: number;
    /** Set when a later round failed and the earlier draft was kept, and on a draft served not checked (the check that could not be made). */
    readonly laterFailure: StoryLaterFailure | null;
    /** Set only on a draft served with no check at all (`notCheckedWhen`): its round has no checker. */
    readonly notChecked?: true;
    readonly rounds: readonly StoryRoundRecord[];
  }
  | {
    readonly outcome: "FAILED";
    readonly failureCode: string;
    /** The caught error's typed code, else its class name, else "UNKNOWN". Never a message or model text. */
    readonly cause: string;
    readonly rounds: readonly StoryRoundRecord[];
  };

function storyCallRecord(record: StoryCallRecord): StoryCallRecord {
  return Object.freeze({ artifactRef: record.artifactRef, callSiteKey: record.callSiteKey, lineage: record.lineage });
}

function isStoryCallRecord(value: unknown): value is StoryCallRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as { readonly artifactRef?: unknown; readonly callSiteKey?: unknown; readonly lineage?: unknown };
  return typeof record.artifactRef === "string"
    && typeof record.callSiteKey === "string"
    && typeof record.lineage === "object" && record.lineage !== null;
}

function isWrittenStory<B>(value: unknown): value is StoryCallRecord & { readonly body: B } {
  if (!isStoryCallRecord(value)) return false;
  const body = (value as { readonly body?: unknown }).body;
  return typeof body === "object" && body !== null;
}

function isCheckedStory(value: unknown): value is StoryCallRecord & { readonly verdict: StoryLoopVerdict } {
  if (!isStoryCallRecord(value)) return false;
  const verdict = (value as { readonly verdict?: unknown }).verdict;
  if (typeof verdict !== "object" || verdict === null) return false;
  const { satisfied, objection, misleading } = verdict as {
    readonly satisfied?: unknown; readonly objection?: unknown; readonly misleading?: unknown
  };
  return typeof satisfied === "boolean" && (objection === null || typeof objection === "string")
    && (misleading === undefined || typeof misleading === "boolean");
}

function dependencyResultInvalid(dependency: "writeStory" | "checkStory"): TypedDomainError {
  return new TypedDomainError(STORY_DEPENDENCY_RESULT_INVALID, `The story loop's ${dependency} resolved to a malformed result`);
}

/** What was thrown, as a stored cause: its typed code, else its class name, else UNKNOWN; never its message. */
export function storyFailureCause(error: unknown): string {
  const named = error instanceof TypedDomainError ? error.code : error instanceof Error ? error.name : null;
  return typeof named === "string" && STORY_CAUSE_SHAPE.test(named) ? named : STORY_CAUSE_UNKNOWN;
}

/** Which named failure a thrown error is. The order matters: both provider errors are TypedDomainErrors. */
export function storyFailureCode(error: unknown, stage: "WRITE" | "CHECK"): string {
  if (error instanceof ProviderContentUnacceptedError) {
    return stage === "WRITE" ? STORY_LOOP_FAILURE_CODES.writeRejected : STORY_LOOP_FAILURE_CODES.checkUnavailable;
  }
  if (error instanceof ProviderCallFailedError) return STORY_LOOP_FAILURE_CODES.transportDeath;
  // The money stops: the story's own envelope and attempt allowance, the run's money, and the
  // shared walls of the day (the private preview's team pot answers with it) and of the owner's
  // allowance windows. Each is the envelope speaking, never an unexpected error.
  if (error instanceof TypedDomainError
    && (error.code === STORY_COST_ENVELOPE_REACHED
      || error.code === STORY_CALL_BUDGET_EXHAUSTED
      || error.code === RUN_COST_ENVELOPE_MONEY_REACHED
      || error.code === DAILY_COST_ENVELOPE_REACHED
      || error.code === PERSON_ALLOWANCE_REACHED)) {
    return STORY_LOOP_FAILURE_CODES.envelopeExhausted;
  }
  return STORY_LOOP_FAILURE_CODES.unexpected;
}

export async function runStoryLoop<B = StoryBody>(
  input: {
    readonly maxRounds: number; readonly v4?: true; readonly firstRound?: number;
    /** Whether a checker's failed call failed because a check of ours could not let it be asked (see "A DRAFT SERVED NOT CHECKED"). */
    readonly notCheckedWhen?: (error: unknown) => boolean;
  },
  deps: StoryLoopDependencies<B>
): Promise<StoryLoopOutcome<B>> {
  if (!Number.isInteger(input.maxRounds) || input.maxRounds < 1) {
    throw new TypedDomainError("STORY_LOOP_ROUNDS_INVALID", `The story loop needs at least one round, not ${String(input.maxRounds)}`);
  }
  const firstRound = input.firstRound ?? 1;
  const lastRound = firstRound + input.maxRounds - 1;
  if (!Number.isInteger(firstRound) || firstRound < 1 || lastRound > STORY_LOOP_LAST_ROUND) {
    throw new TypedDomainError(
      "STORY_LOOP_ROUNDS_INVALID",
      `The story loop's rounds lie within 1 to ${String(STORY_LOOP_LAST_ROUND)}, not ${String(firstRound)} to ${String(lastRound)}`
    );
  }
  const v4 = input.v4 === true;
  const rounds: StoryRoundRecord[] = [];
  let priorObjection: string | null = null;
  let priorDraft: B | null = null;
  type ObjectedDraft = { readonly round: number; readonly body: B; readonly objection: string };
  let lastUnsatisfied: ObjectedDraft | null = null;
  const reserved = (draft: ObjectedDraft, laterFailure: StoryLaterFailure | null): StoryLoopOutcome<B> =>
    Object.freeze({
      outcome: "READY_WITH_RESERVATION" as const,
      body: draft.body,
      reservation: draft.objection,
      servedRound: draft.round,
      laterFailure,
      rounds: Object.freeze([...rounds])
    });
  /** A failure keeps the latest checked-but-objected draft when one exists (spec §6); otherwise it is FAILED. */
  const stopped = (failureCode: string, cause: string): StoryLoopOutcome<B> => {
    const earlierDraft = lastUnsatisfied;
    if (earlierDraft !== null) return reserved(earlierDraft, Object.freeze({ failureCode, cause }));
    return Object.freeze({ outcome: "FAILED" as const, failureCode, cause, rounds: Object.freeze([...rounds]) });
  };
  const ready = (round: number, body: B): StoryLoopOutcome<B> => Object.freeze({
    outcome: "READY" as const,
    body,
    reservation: null,
    servedRound: round,
    laterFailure: null,
    rounds: Object.freeze([...rounds])
  });

  /** The caller's rule for a check of ours that kept the checker from being asked; a rule that throws is no such check. */
  const notCheckedWhen = (error: unknown): boolean => {
    try {
      return input.notCheckedWhen?.(error) === true;
    } catch {
      return false;
    }
  };
  /** This round's draft, written and paid for, served with no check (see "A DRAFT SERVED NOT CHECKED"). */
  const notChecked = (round: number, body: B, error: unknown): StoryLoopOutcome<B> => Object.freeze({
    outcome: "READY_WITH_RESERVATION" as const,
    body,
    reservation: STORY_NOT_CHECKED_RESERVATION,
    servedRound: round,
    laterFailure: Object.freeze({ failureCode: STORY_LOOP_FAILURE_CODES.checkUnavailable, cause: storyFailureCause(error) }),
    notChecked: true as const,
    rounds: Object.freeze([...rounds])
  });

  type TakenBackup = Readonly<{ checker: StoryLoopBackupChecker<B>; signal: StoryCheckerBackupSignal }>;
  /** The backup checker this loop has turned to, and why: once set, it checks every later round of this loop. */
  let backup: TakenBackup | null = null;
  /** The backup checkers whose own calls failed in this loop: never asked again. */
  const failedRefs: string[] = [];
  /** One check, its result read inside the guarded region, so a malformed result is a named failure, never a TypeError. */
  const checkOnce = async (check: StoryLoopDependencies<B>["checkStory"], round: number, candidate: B)
    : Promise<StoryCallRecord & { readonly verdict: StoryLoopVerdict }> => {
    const checked: unknown = await check({ round, candidate });
    if (!isCheckedStory(checked)) throw dependencyResultInvalid("checkStory");
    return checked;
  };
  /**
   * The next backup checker after a checker's call failed with `error`, or null: no signal (a call the line kept from the draft asks
   * only for a backup that counts the packet itself), no dependency, or no company left. A pick that names a checker that already
   * failed here is no backup either, so the asking always ends.
   */
  const backupAfter = (error: unknown, round: number, writer: StoryCallRecord): TakenBackup | null => {
    const failedWith = storyCheckerBackupSignalOf(error);
    // A checker the line kept from the draft gives no signal: a backup whose vendor counts the packet itself may still take it.
    const overLine = failedWith === null && notCheckedWhen(error);
    const signal: StoryCheckerBackupSignal | null = failedWith ?? (overLine ? STORY_CHECKER_OVER_LINE : null);
    if (signal === null || deps.backupChecker === undefined) return null;
    let checker: StoryLoopBackupChecker<B> | null;
    try {
      checker = deps.backupChecker({ round, writerRef: writer.lineage.provider_ref, signal,
        ...(failedRefs.length === 0 ? {} : { failedRefs: Object.freeze([...failedRefs]) }), ...(overLine ? { counted: true as const } : {}) });
    } catch {
      // A defect in the wrapper's pick costs no more than having no backup: the loop never throws for a dependency.
      return null;
    }
    return checker === null || typeof checker?.providerRef !== "string" || typeof checker.check !== "function"
      || failedRefs.includes(checker.providerRef) ? null : Object.freeze({ checker, signal });
  };

  /** Whose check of this draft is on record, or null; a defect in reading the record costs no more than having none. */
  const onRecord = (round: number, candidate: B): TakenBackup | null => {
    try {
      const checker = deps.checkerOnRecord?.({ round, candidate }) ?? null;
      return checker === null ? null : Object.freeze({ checker, signal: "SPENT_EARLIER" as const });
    } catch {
      return null;
    }
  };

  for (let round = firstRound; round <= lastRound; round += 1) {
    // Every read of a dependency's result stays inside its guarded region, so a
    // malformed result becomes a named failure instead of a thrown TypeError.
    let writer: StoryCallRecord;
    let body: B;
    try {
      const written: unknown = await deps.writeStory({ round, priorObjection, priorDraft });
      if (!isWrittenStory<B>(written)) throw dependencyResultInvalid("writeStory");
      writer = storyCallRecord(written);
      body = written.body;
    } catch (error) {
      return stopped(storyFailureCode(error, "WRITE"), storyFailureCause(error));
    }

    let checked: StoryCallRecord & { readonly verdict: StoryLoopVerdict } | null = null;
    /**
     * Whether a checker of this round was reached about this draft: a call failed for anything but the caller's "never asked" (it
     * replied, perhaps in a broken form, or a try was refused for money, sat out, timed out...). Then the draft is never served unchecked.
     */
    let checkerReached = false;
    // Who checks without the record, kept for the next draft.
    const checksNext: TakenBackup | null = backup;
    let readBack = onRecord(round, body);
    if (readBack !== null) backup = readBack;
    // The checker of this round, then each backup in turn while a call cannot be completed and another company is left.
    while (checked === null) {
      try {
        checked = await checkOnce(backup === null ? deps.checkStory : backup.checker.check, round, body);
      } catch (error) {
        if (readBack !== null && storyCheckerBackupSignalOf(error) !== null) {
          // The check on record could not be read back: the draft is checked as if there were none.
          readBack = null;
          backup = checksNext;
          continue;
        }
        if (backup !== null) failedRefs.push(backup.checker.providerRef);
        if (!notCheckedWhen(error)) checkerReached = true;
        const taken: TakenBackup | null = backupAfter(error, round, writer);
        if (taken === null) {
          rounds.push(Object.freeze({ round, writer, checker: null, satisfied: false, objection: null }));
          if (lastUnsatisfied === null && !checkerReached && notCheckedWhen(error)) return notChecked(round, body, error);
          return stopped(storyFailureCode(error, "CHECK"), storyFailureCause(error));
        }
        backup = taken;
      }
    }
    const checker = storyCallRecord(checked);
    const { satisfied, objection } = checked.verdict;
    const misleading = checked.verdict.misleading === true;
    rounds.push(Object.freeze({
      round, writer, checker, satisfied, objection, ...(v4 ? { misleading } : {}),
      ...(backup === null ? {} : { checkerBackup: Object.freeze({ signal: backup.signal }) })
    }));
    if (readBack !== null) backup = checksNext;
    if (satisfied) return ready(round, body);
    // The parser refuses an unsatisfied verdict without an objection; a checker
    // double that returns one anyway has broken its contract.
    if (objection === null) return stopped(STORY_LOOP_FAILURE_CODES.checkUnavailable, STORY_CHECKER_OBJECTION_REQUIRED);
    // Story v4: a wording note is no reason to rewrite. The draft is served as it is, with no reservation; the note
    // stays in this round's record (and in the checker's own artifact) for the owner, never for the reader.
    if (v4 && !misleading) return ready(round, body);
    priorObjection = objection;
    // Story v4: the next round revises this draft as the model's own turn. v3 starts again from the material.
    if (v4) priorDraft = body;
    lastUnsatisfied = { round, body, objection };
  }

  // Every round either returned or left an objected draft, so the rounds ran out with one.
  if (lastUnsatisfied === null) return stopped(STORY_LOOP_FAILURE_CODES.unexpected, STORY_CAUSE_UNKNOWN);
  return reserved(lastUnsatisfied, null);
}
