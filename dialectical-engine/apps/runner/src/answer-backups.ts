import { TypedDomainError, isRunLevelSpendStop } from "@debateai/kernel";
import { ProviderCallFailedError, type ProviderCallRequest } from "@debateai/providers";
import {
  STORY_BACKUP_UNAVAILABLE, STORY_BACKUP_USED, STORY_CHECKER_BACKUP_UNAVAILABLE, STORY_CHECKER_BACKUP_USED, pickBackupChecker,
  pickBackupStoryteller, type StoryBackupCandidate, type StoryBackupMaker, type StoryRoleMaker
} from "@debateai/story";
import { endsThisCopy } from "./engine-judging.js";
import { RUN_HANDOVER_IMPOSSIBLE } from "./run-replay.js";

/**
 * A CLASSIC DEBATE'S ANSWER WHEN ITS PLANNED WRITER OR CHECKER GIVES NOTHING USABLE.
 *
 * A debate that does not argue paths writes its answer with one writer and checks it with one checker, each a sealed role or
 * a seat. Each call is first asked again of the same AI inside the call itself (the gateway's repairs and its second send).
 * When the reply is still refused after all of that, the call goes to an AI of another company taken from the run's own
 * line-up, in the run's panel order, each in turn; when none is left, the round ends with no draft or no verdict to serve
 * (`SYNTHESIS_NO_ARTIFACT`), which the serve chain already answers: round 1 is served as the debate's components, a later
 * round keeps the last complete round. The debate is served, never failed, for a refused reply.
 *
 * The same holds on a resumed copy of the run. There the planned call's allowance at its call site may already be spent by
 * the copy that was lost (`CALL_BUDGET_EXHAUSTED`); that is read as the signal the lost copy's refusal gave, so the resumed
 * copy reaches the same backup again, and the debate is served as the lost copy would have served it.
 *
 * Never a reason for a backup: a money stop, the run's attempt ceiling, the month wall, a stopped lane or run, a lost
 * claim, a time limit, a retiring release, an untyped error. Those travel as they came, as before. The planned call's
 * dead transport is not one either: its seat already had its runner-up, and that ending keeps its own handling.
 */

/** The refused replies of a writer or checker: the contract errors, and a draft whose citations and wording stayed refused. */
export const ANSWER_REPLY_REFUSAL_CODES: readonly string[] = Object.freeze([
  "COMPOSITION_CONTRACT_ERROR",
  "EVALUATOR_CONTRACT_ERROR",
  "EVALUATOR_VERDICT_INCOHERENT",
  "EVALUATOR_OBJECTION_MISSING",
  "SYNTHESIS_NO_ARTIFACT"
]);

/** The refusal of a call whose call site has used its whole allowance of attempts (the counting gateway's). */
const CALL_SITE_ALLOWANCE_SPENT = "CALL_BUDGET_EXHAUSTED";

/** Why a backup was asked, in the story's words: a refused reply, an earlier copy's spent allowance, an AI that could not be reached. */
export type AnswerBackupSignal = "UNUSABLE" | "SPENT_EARLIER" | "UNREACHABLE" | "TOO_SLOW";

export type AnswerBackupRole = "SYNTHESIZER" | "EVALUATOR";

function codeOf(error: unknown): string | null {
  const code = (error as Readonly<{ code?: unknown }> | null)?.code;
  return typeof code === "string" ? code : null;
}

/** A stop that is never a reason for a backup: it ends the call, this copy, or the run's spending. */
function isStop(error: unknown): boolean {
  return endsThisCopy(error) || isRunLevelSpendStop(error) || codeOf(error) === RUN_HANDOVER_IMPOSSIBLE;
}

/**
 * The signal the PLANNED writer's or checker's failure gives, or null (no backup): its reply refused after every repair, or
 * its allowance spent by an earlier copy of this run. Read off the code the answer's adapters type the failure with.
 */
export function answerBackupSignalOf(error: unknown): "UNUSABLE" | "SPENT_EARLIER" | null {
  if (!(error instanceof TypedDomainError) || isStop(error)) return null;
  if (ANSWER_REPLY_REFUSAL_CODES.includes(error.code)) return "UNUSABLE";
  return error.code === CALL_SITE_ALLOWANCE_SPENT ? "SPENT_EARLIER" : null;
}

/**
 * The signal a BACKUP's own failure gives for the next backup, or null (its failure travels). The planned call's signals,
 * and two more a backup has no seat runner-up for: its call ended for its transport after the gateway's own retries (`raw`, the
 * gateway's own failure, read by `deadTransport`, the seat rule's reading, so a spend stop carried inside it is never read as
 * one), or the AI sits out the rest of the run now.
 */
export function nextAnswerBackupSignalOf(error: unknown, facts: Readonly<{
  raw: unknown;
  sitsOut: boolean;
  deadTransport: (failure: ProviderCallFailedError) => boolean;
}>): AnswerBackupSignal | null {
  const { raw } = facts;
  if (isStop(error) || isStop(raw)) return null;
  const planned = answerBackupSignalOf(error);
  if (planned !== null) return planned;
  if (raw instanceof ProviderCallFailedError && facts.deadTransport(raw)) return raw.lastOutcome === "TIMED_OUT" ? "TOO_SLOW" : "UNREACHABLE";
  return facts.sitsOut ? "UNREACHABLE" : null;
}

/** The lists a backup is taken from, and where its choice is told. */
export type AnswerBackups = Readonly<{
  /** The run's own members in its stored panel's order, without those sitting out the rest of the run; read at each pick. */
  candidates: () => readonly StoryBackupCandidate[];
  /** Every claim-eligible member's company, before the sit-out filter, so a role's company is known even when it is benched. */
  makers: readonly StoryBackupMaker[];
  /** Whether a member sits out the rest of the run now (the preview's book); absent, none does. */
  sitsOut?: (providerRef: string) => boolean;
  /**
   * Whether a backup's call ended for its transport after the gateway's own retries, or for a usage cap: the rule that moves a
   * seat to its runner-up (`seatFailureCause`), handed over by the runner, the one module that holds the seats.
   */
  deadTransport: (failure: ProviderCallFailedError) => boolean;
  /** The writer: the round's planned checker. The checker: the maker that really wrote the draft. Its company never takes the role. */
  otherRoleRef: string;
  round: number;
  /** Codes and refs only, never text. */
  log: (event: string, detail: Record<string, unknown>) => void;
}>;

/**
 * The request a backup is sent: the planned call's own request (the same call site, framed prompt, bound and checks), its
 * provider changed, and its attempts counted as that AI's own, so the planned AI's spent attempts are never the backup's.
 */
export function backupAnswerRequest(request: ProviderCallRequest, providerRef: string): ProviderCallRequest {
  return Object.freeze({ ...request, providerRef, attemptScope: "actor" as const });
}

/** The next backup: never a company that already failed here, never the planned role's, never the other role's. */
function nextBackup(role: AnswerBackupRole, input: AnswerBackups, plannedRef: string, failed: readonly string[]): StoryRoleMaker | null {
  const known: readonly StoryBackupMaker[] = [...input.makers, ...input.candidates()];
  const makerOf = (ref: string): string | null => known.find((member) => member.providerRef === ref)?.maker ?? null;
  const failedMakers = new Set(failed.map(makerOf).filter((maker): maker is string => maker !== null));
  const candidates = input.candidates().filter((candidate) => !failed.includes(candidate.providerRef) && !failedMakers.has(candidate.maker));
  return role === "SYNTHESIZER"
    ? pickBackupStoryteller({ candidates, firstRef: plannedRef, checkerRef: input.otherRoleRef, makers: input.makers })
    : pickBackupChecker({ candidates, writerRef: input.otherRoleRef, checkerRef: plannedRef, makers: input.makers });
}

/** The round's ending when no backup is left: nothing to serve, the planned call's own failure as its cause. */
function noneLeft(role: AnswerBackupRole, callSiteKey: string, refusal: unknown): TypedDomainError {
  const ending = new TypedDomainError("SYNTHESIS_NO_ARTIFACT",
    `No ${role} of another company could answer at ${callSiteKey}: ${codeOf(refusal) ?? "UNTYPED"}`);
  ending.cause = refusal;
  return ending;
}

/**
 * Each backup in turn, after the planned writer's or checker's call failed with `signal`. The first that answers serves; a backup
 * whose own failure is a signal hands the call to the next; any other failure travels as itself. Nobody left: SYNTHESIS_NO_ARTIFACT.
 * Every backup asked, and the end with nobody left, is told as the story's backups are: STORY_BACKUP_USED / _UNAVAILABLE for the
 * writer, STORY_CHECKER_BACKUP_USED / _UNAVAILABLE for the checker, with the signal, the planned AI and the backup.
 */
export async function askAnswerBackups<T>(input: AnswerBackups & Readonly<{
  role: AnswerBackupRole;
  callSiteKey: string;
  plannedRef: string;
  refusal: unknown;
  signal: AnswerBackupSignal;
  call: (backup: StoryRoleMaker) => Promise<T>;
}>): Promise<Readonly<{ result: T; servedBy: StoryRoleMaker }>> {
  const writer = input.role === "SYNTHESIZER";
  const step = writer ? "ANSWER_WRITER" : "ANSWER_CHECKER";
  const failed: string[] = [input.plannedRef];
  let signal = input.signal;
  for (;;) {
    const backup = nextBackup(input.role, input, input.plannedRef, failed);
    const told = { step, round: input.round, callSiteKey: input.callSiteKey, signal, firstModel: input.plannedRef,
      ...(failed.length > 1 ? { failedModels: failed.slice(1) } : {}) };
    if (backup === null) {
      input.log(writer ? STORY_BACKUP_UNAVAILABLE : STORY_CHECKER_BACKUP_UNAVAILABLE, { ...told, reason: "NO_CANDIDATE" });
      throw noneLeft(input.role, input.callSiteKey, input.refusal);
    }
    input.log(writer ? STORY_BACKUP_USED : STORY_CHECKER_BACKUP_USED, { ...told, backupModel: backup.providerRef });
    // The gateway's own failure, before the adapter types it: what tells a dead transport from a stop carried inside one.
    let raw: unknown = null;
    const watched: StoryRoleMaker = Object.freeze({ providerRef: backup.providerRef, provider: Object.freeze({
      call: async (request: ProviderCallRequest) => {
        try {
          return await backup.provider.call(request);
        } catch (error) {
          raw = error;
          throw error;
        }
      }
    }) });
    try {
      return Object.freeze({ result: await input.call(watched), servedBy: backup });
    } catch (error) {
      const next = nextAnswerBackupSignalOf(error, { raw, sitsOut: input.sitsOut?.(backup.providerRef) === true,
        deadTransport: input.deadTransport });
      if (next === null) throw error;
      failed.push(backup.providerRef);
      signal = next;
    }
  }
}

/**
 * The owner's disclosure row for a round a backup wrote or checked: the backup is that role's planned AI, as a seat's backup
 * switch is (the row calls only a money substitution a fallback). The backup and the AI it stood in for are on the log line
 * `askAnswerBackups` writes, and the planned AI's refused attempts on the ledger.
 */
export function plannedAfterAnswerBackups(
  planned: Readonly<{ writerRef: string; checkerRef: string }>,
  backups: Readonly<{ writerRef: string | undefined; checkerRef: string | undefined }>
): Readonly<{ writerRef: string; checkerRef: string }> {
  return Object.freeze({ writerRef: backups.writerRef ?? planned.writerRef, checkerRef: backups.checkerRef ?? planned.checkerRef });
}
