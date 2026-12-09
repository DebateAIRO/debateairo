import { TypedDomainError, isRunLevelSpendStop } from "@debateai/kernel";
import { ProviderCallFailedError, type ProviderCallRequest } from "@debateai/providers";
import { ANSWER_BACKUP_POLICY } from "@debateai/register";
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
 * a seat. Each call is first asked again of the same AI inside the call itself (the gateway's repairs and its second send), and
 * a seat with a runner-up hands a dead transport to it. When the reply is still refused after all of that, or the AI could not be
 * reached, the call goes to an AI of another company taken from the run's own line-up: first those an earlier copy of the run
 * already asked at that site and got answered, in the order asked, then the rest cheapest first (apps/runner cheapest-first.ts
 * `askedFirstThenCheapest`: the run's stored panel models at the reviewed rows' prices, ties in the panel's order): at most
 * ANSWER_BACKUPS_PER_SITE of them, each in turn. With none left, the round ends with nothing to serve (`SYNTHESIS_NO_ARTIFACT`,
 * or the planned call's own dead transport), which the serve chain already answers: round 1 is served as the debate's components,
 * a later round keeps the last complete round. The debate is served, never failed, for a refused or unreachable answer.
 *
 * THE CHECKER'S COMPANY. A draft is checked by an AI of another company than its real writer's whenever one may check: every
 * route prefers one (the planned checker, its seat's runner-up, a cheaper maker for money, the backups). Only when none may check
 * at all, as the checker site starts asking (each sits out, is behind a halted gate or is not on the panel), does the check go to
 * the draft's own company, one call, and it is told (the owner's row when it is the writer's very ref, the disclosure line
 * ANSWER_CHECKER_SAME_COMPANY when it is another model of that company): a draft checked by its own company and marked is better
 * than one nobody checked. When other companies could check and every one asked failed, the round ends with no checker.
 *
 * A RESUMED COPY of the run asks again whatever the lost copy did not get answered. Every member's calls go through the run's
 * replay, so an answer the lost copy got is handed back, free, when this copy sends the very same request (the site, the AI and the
 * prompt); a prompt that differs is asked again. A backup the lost copy asked and got answered keeps its place ahead of the others,
 * whatever a newer release's price rows say, so the resumed copy reaches it first. Each AI's allowance at a call site is counted
 * across all copies (the call site's rows in the ledger, per AI), so the planned AI is sent only what is left of its allowance
 * there, and a call refused because that allowance is spent (`CALL_BUDGET_EXHAUSTED`) goes to the backups as the lost copy's
 * refusal did. That is not always the lost copy's outcome: the site may have been spent on dead transports rather than refusals,
 * or the planned AI may have answered on its last allowed try in the lost copy and the resumed copy then pays a backup for the same round; a late copy
 * whose backups are spent too ends that round with nothing to serve although a backup had answered in an earlier copy. It stays
 * bounded: each AI's allowance at a site holds across copies, at most ANSWER_BACKUPS_PER_SITE backups are asked per site and copy,
 * and the run's attempt ceiling counts every copy's attempts.
 *
 * Never a reason for a backup: a money stop, the run's attempt ceiling, the month wall, a stopped lane or run, an erased run, a
 * lost claim, a time limit, a retiring release, an untyped error, or any of these carried inside a dead transport. Those travel
 * as they came, as before.
 */

/** How many AIs of other companies one answer call site asks after its planned AI, at most (the register's code-owned number). */
export const ANSWER_BACKUPS_PER_SITE: number = ANSWER_BACKUP_POLICY.perSite;

/** The refused replies of a writer or checker: the contract errors, and a draft whose citations and wording stayed refused. */
export const ANSWER_REPLY_REFUSAL_CODES: readonly string[] = Object.freeze([
  "COMPOSITION_CONTRACT_ERROR",
  "EVALUATOR_CONTRACT_ERROR",
  "EVALUATOR_VERDICT_INCOHERENT",
  "EVALUATOR_OBJECTION_MISSING",
  "SYNTHESIS_NO_ARTIFACT"
]);

/** A planned checker of the company that really wrote the draft: it never checks it, and its call is never sent. */
export const ANSWER_CHECKER_IS_WRITER_COMPANY = "ANSWER_CHECKER_IS_WRITER_COMPANY" as const;

/**
 * The disclosure line of a round checked, as the last resort, by another model of the draft writer's own company (two refs of one
 * company): the owner's row says "same" only of one ref, as its stored rule has it, so this line names both refs and the company.
 */
export const ANSWER_CHECKER_SAME_COMPANY = "ANSWER_CHECKER_SAME_COMPANY" as const;

/** The refusal of a call whose call site has used its whole allowance of attempts (the counting gateway's). */
const CALL_SITE_ALLOWANCE_SPENT = "CALL_BUDGET_EXHAUSTED";

/** A run whose private content was erased: nothing more is asked for it. */
const RUN_CONTENT_ERASED = "PRIVATE_CONTENT_ERASED";

/**
 * Why a backup was asked, in the story's words: a refused reply, an earlier copy's spent allowance, an AI that could not be
 * reached or was too slow, or a planned checker of the draft writer's company.
 */
export type AnswerBackupSignal = "UNUSABLE" | "SPENT_EARLIER" | "UNREACHABLE" | "TOO_SLOW" | "WRITER_COMPANY";

export type AnswerBackupRole = "SYNTHESIZER" | "EVALUATOR";

function codeOf(error: unknown): string | null {
  const code = (error as Readonly<{ code?: unknown }> | null)?.code;
  return typeof code === "string" ? code : null;
}

function causeOf(error: unknown): unknown {
  return error === null || typeof error !== "object" ? undefined : (error as Readonly<{ cause?: unknown }>).cause;
}

/** A stop that is never a reason for a backup, itself or carried as a cause (three levels deep): it ends the call, the copy or the spending. */
function isStop(error: unknown, depth = 0): boolean {
  if (error === null || error === undefined) return false;
  if (endsThisCopy(error) || isRunLevelSpendStop(error)) return true;
  const code = codeOf(error);
  if (code === RUN_HANDOVER_IMPOSSIBLE || code === RUN_CONTENT_ERASED) return true;
  return depth < 3 && isStop(causeOf(error), depth + 1);
}

/** What the backup rule reads beside a failure. */
export type AnswerFailureFacts = Readonly<{
  /** The gateway's own failure, before the adapter typed it; absent, the typed failure's cause. */
  raw?: unknown;
  /** Whether the AI sits out the rest of the run now (the preview's book). */
  sitsOut: boolean;
  /**
   * Whether a failure is a dead transport after the gateway's own retries, a usage cap or a vendor's refusal of the request: the
   * rule that moves a seat to its runner-up (`seatFailureCause`), handed over by the runner, the one module that holds the seats.
   */
  deadTransport: (failure: unknown) => boolean;
}>;

/**
 * The signal a writer's or checker's failure gives, or null (no backup; the failure travels as it came): its reply refused after
 * every repair; its allowance at the site spent by an earlier copy; its transport dead after the gateway's retries, a usage cap or
 * the vendor's own refusal of the request (read off the gateway's own failure by the seat rule, so a stop carried inside one is
 * never read as one); a planned checker of the draft writer's company; or the AI sits out the rest of the run now.
 */
export function answerBackupSignalOf(error: unknown, facts: AnswerFailureFacts): AnswerBackupSignal | null {
  if (isStop(error) || isStop(facts.raw)) return null;
  const code = codeOf(error);
  if (error instanceof TypedDomainError && code !== null) {
    if (ANSWER_REPLY_REFUSAL_CODES.includes(code)) return "UNUSABLE";
    if (code === CALL_SITE_ALLOWANCE_SPENT) return "SPENT_EARLIER";
    if (code === ANSWER_CHECKER_IS_WRITER_COMPANY) return "WRITER_COMPANY";
  }
  // The gateway's own failure: the one handed over, the cause it carries, or the typed failure's cause.
  const dead = [facts.raw, causeOf(facts.raw), causeOf(error)]
    .find((failure) => failure !== null && failure !== undefined && facts.deadTransport(failure));
  if (dead !== undefined) return dead instanceof ProviderCallFailedError && dead.lastOutcome === "TIMED_OUT" ? "TOO_SLOW" : "UNREACHABLE";
  return facts.sitsOut ? "UNREACHABLE" : null;
}

/** The lists a backup is taken from, and where its choice is told. */
export type AnswerBackups = Readonly<{
  /**
   * The run's own members, those an earlier copy asked at this site and got answered first, then cheapest first (ties in its stored
   * panel's order), without those sitting out the rest of the run; read at each pick. The first eligible one is asked.
   */
  candidates: () => readonly StoryBackupCandidate[];
  /** Every claim-eligible member's company, before the sit-out filter, so a role's company is known even when it is benched. */
  makers: readonly StoryBackupMaker[];
  /** Whether a member sits out the rest of the run now (the preview's book); absent, none does. */
  sitsOut?: (providerRef: string) => boolean;
  deadTransport: AnswerFailureFacts["deadTransport"];
  /** The writer: the round's planned checker. The checker: the maker that really wrote the draft. Its company never takes the role. */
  otherRoleRef: string;
  /**
   * More members whose companies never take the role. The checker's, when the draft came from the planned checker's own company
   * (a cheaper maker for money, a member that sat out, a seat's runner-up): the writer the round asked first, so a site never asks
   * a backup of a company that holds one of its two roles. Absent: none.
   */
  alsoNotRefs?: readonly string[];
  round: number;
  /** Codes and refs only, never text. */
  log: (event: string, detail: Record<string, unknown>) => void;
}>;

/**
 * The request a backup is sent: the planned call's own request (the same framed prompt, bound and checks) at the call-site key the
 * planned call used on this run (a seat's own marker included, so the team's read of the run's problems sees the backup answer the
 * same key), its provider changed, and its attempts counted as that AI's own, so the planned AI's spent attempts are never the
 * backup's.
 */
export function backupAnswerRequest(request: ProviderCallRequest, providerRef: string, callSiteKey = request.callSiteKey): ProviderCallRequest {
  return Object.freeze({ ...request, callSiteKey, providerRef, attemptScope: "actor" as const });
}

/**
 * Whether a backup could be asked at all at a site whose planned AI is `plannedRef`, before any is asked: the same first pick
 * `askAnswerBackups` makes. The checker reads it to know whether any AI of another company may check the draft.
 */
export function answerBackupWouldAsk(role: AnswerBackupRole, input: AnswerBackups, plannedRef: string,
  failed: readonly string[] = [plannedRef]): boolean {
  return nextBackup(role, input, plannedRef, failed) !== null;
}

/** The next backup: never a company that already failed here, never the planned role's, never the other role's. */
function nextBackup(role: AnswerBackupRole, input: AnswerBackups, plannedRef: string, failed: readonly string[]): StoryRoleMaker | null {
  const known: readonly StoryBackupMaker[] = [...input.makers, ...input.candidates()];
  const makerOf = (ref: string): string | null => known.find((member) => member.providerRef === ref)?.maker ?? null;
  const avoided = [...failed, ...(input.alsoNotRefs ?? [])];
  const failedMakers = new Set(avoided.map(makerOf).filter((maker): maker is string => maker !== null));
  const candidates = input.candidates().filter((candidate) => !avoided.includes(candidate.providerRef) && !failedMakers.has(candidate.maker));
  return role === "SYNTHESIZER"
    ? pickBackupStoryteller({ candidates, firstRef: plannedRef, checkerRef: input.otherRoleRef, makers: input.makers })
    : pickBackupChecker({ candidates, writerRef: input.otherRoleRef, checkerRef: plannedRef, makers: input.makers });
}

/**
 * The round's ending when no backup is left. A planned call whose own failure already ends a round with nothing to serve (a dead
 * transport, a draft that kept naming ids) keeps that ending and its disclosure; any other ends with nothing to serve, the planned
 * call's failure as its cause.
 */
function noneLeft(role: AnswerBackupRole, callSiteKey: string, refusal: unknown): unknown {
  const code = codeOf(refusal);
  if (refusal instanceof TypedDomainError && (code === "SYNTHESIS_TRANSPORT_DEATH" || code === "SYNTHESIS_NO_ARTIFACT")) return refusal;
  const ending = new TypedDomainError("SYNTHESIS_NO_ARTIFACT",
    `No ${role} of another company could answer at ${callSiteKey}: ${code ?? "UNTYPED"}`);
  ending.cause = refusal;
  return ending;
}

/**
 * The backups in turn, at most ANSWER_BACKUPS_PER_SITE, after the planned writer's or checker's call failed with `signal`. The
 * first that answers serves; a backup whose own failure is a signal hands the call to the next; any other failure travels as itself.
 * Nobody left: the round's ending (`noneLeft`). Every backup asked, and the end with nobody left, is told as the story's backups
 * are: STORY_BACKUP_USED / _UNAVAILABLE for the writer, STORY_CHECKER_BACKUP_USED / _UNAVAILABLE for the checker, with the signal,
 * the planned AI and the backup. `seatFailedRefs`: the members the site's own seat call already asked and saw fail (its main, its
 * runner-up); neither they nor their companies are asked again, so no backup slot goes to an AI that just failed here.
 */
export async function askAnswerBackups<T>(input: AnswerBackups & Readonly<{
  role: AnswerBackupRole;
  callSiteKey: string;
  plannedRef: string;
  refusal: unknown;
  signal: AnswerBackupSignal;
  call: (backup: StoryRoleMaker) => Promise<T>;
  seatFailedRefs?: readonly string[];
}>): Promise<Readonly<{ result: T; servedBy: StoryRoleMaker }>> {
  const writer = input.role === "SYNTHESIZER";
  const step = writer ? "ANSWER_WRITER" : "ANSWER_CHECKER";
  const seatFailed = (input.seatFailedRefs ?? []).filter((ref) => ref !== input.plannedRef);
  const askedBackups: string[] = [];
  let signal = input.signal;
  for (;;) {
    const asked = askedBackups.length;
    const candidate = nextBackup(input.role, input, input.plannedRef, [input.plannedRef, ...seatFailed, ...askedBackups]);
    const backup = asked >= ANSWER_BACKUPS_PER_SITE ? null : candidate;
    const told = { step, round: input.round, callSiteKey: input.callSiteKey, signal, firstModel: input.plannedRef,
      ...(asked > 0 ? { failedModels: [...askedBackups] } : {}) };
    if (backup === null) {
      input.log(writer ? STORY_BACKUP_UNAVAILABLE : STORY_CHECKER_BACKUP_UNAVAILABLE,
        { ...told, reason: candidate === null ? "NO_CANDIDATE" : "LIMIT_REACHED" });
      throw noneLeft(input.role, input.callSiteKey, input.refusal);
    }
    input.log(writer ? STORY_BACKUP_USED : STORY_CHECKER_BACKUP_USED, { ...told, backupModel: backup.providerRef });
    // The gateway's own failure, before the adapter types it: what tells a dead transport from a stop carried inside one.
    let raw: unknown = undefined;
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
      const next = answerBackupSignalOf(error, { ...(raw === undefined ? {} : { raw }),
        sitsOut: input.sitsOut?.(backup.providerRef) === true, deadTransport: input.deadTransport });
      if (next === null) throw error;
      askedBackups.push(backup.providerRef);
      signal = next;
    }
  }
}

/**
 * WHO TAKES AN ANSWER ROLE WHOSE AI, CHOSEN AT START, CANNOT BE ASKED WHEN THE DEBATE IS PICKED UP.
 *
 * A rotated debate's writer and checker are chosen at Start from its own panel. When the AI chosen for a role does not pass its
 * check at pickup, the role goes to another member that did, by the backups' rules: first a member of neither a company that
 * failed here nor the other role's company; then another model of a company that failed (its own check passed), still not of the
 * other role's company; and only as the last resort a member of the other role's company, whose check of the draft is then told
 * as the answer's last resort is (the owner's row for one ref, ANSWER_CHECKER_SAME_COMPANY for two models of one company). Only
 * a member the estimate before Start covers (`covered`) is ever taken; it is asked of a member only when that member is next in
 * line. Within each step the members are taken in the order given. Nobody: null, and the debate ends as it did before, with the
 * ordinary failure.
 */
export function answerRoleStandIn(input: Readonly<{
  /** The run's members that passed their check at pickup, in the order they are tried. */
  candidates: readonly StoryBackupMaker[];
  /** The AIs that cannot take the role: the one chosen at Start (and any other member found absent). */
  failedRefs: readonly string[];
  /** The other answer role's AI: the checker, for the writer's role; the writer, for the checker's. */
  otherRoleRef: string;
  /** Every member's company, those that did not pass their check included. */
  makers: readonly StoryBackupMaker[];
  covered: (providerRef: string) => boolean;
}>): string | null {
  const known: readonly StoryBackupMaker[] = [...input.makers, ...input.candidates];
  const makerOf = (ref: string): string | null => known.find((member) => member.providerRef === ref)?.maker ?? null;
  const failedMakers = new Set(input.failedRefs.map(makerOf).filter((maker): maker is string => maker !== null));
  const otherMaker = makerOf(input.otherRoleRef);
  const verdicts = new Map<string, boolean>();
  const covered = (ref: string): boolean => {
    const known = verdicts.get(ref);
    if (known !== undefined) return known;
    const verdict = input.covered(ref);
    verdicts.set(ref, verdict);
    return verdict;
  };
  const open = input.candidates.filter((candidate) => !input.failedRefs.includes(candidate.providerRef));
  const steps: readonly ((candidate: StoryBackupMaker) => boolean)[] = [
    (candidate) => !failedMakers.has(candidate.maker) && candidate.maker !== otherMaker,
    (candidate) => candidate.maker !== otherMaker,
    () => true
  ];
  for (const step of steps) {
    const chosen = open.find((candidate) => step(candidate) && covered(candidate.providerRef));
    if (chosen !== undefined) return chosen.providerRef;
  }
  return null;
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
