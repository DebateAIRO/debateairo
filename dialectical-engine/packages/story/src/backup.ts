import {
  PROVIDER_CONTENT_LENGTH_EXCEEDED,
  ProviderCallFailedError,
  ProviderContentUnacceptedError,
  type ProviderCallRequest,
  type ProviderGateway
} from "@debateai/providers";
import { TypedDomainError } from "@debateai/kernel";
import type { StoryLoopDependencies, StoryLoopOutcome, StoryRoundRecord } from "./loop.js";
import type { StoryRoleMaker } from "./writer.js";

/**
 * THE BACKUP STORYTELLER (engine redesign R1d; spec 2026-10-15 §7.2 item 11, P4.6, G7; INTERFACE §5.3; R1d decision 5).
 *
 * Under story v4 only, and only when the FIRST run of the write-and-check loop ends FAILED with no draft because round 1's
 * write failed, the writer reads that write's error here. Four signals mean the first AI really could not provide the
 * story: it could not be reached (the transport failed, or it was busy past its wait budget), it was too slow for the
 * deadline (its call timed out), it ran out of room (its call ended cut off at its output limit, with no send left for
 * it), or its reply stayed unusable after the code fixer, the follow-ups to the same AI its call had sends for and, for a
 * reply broken in form, the structure-repair call (a follow-up that was itself cut off after an earlier refusal counts
 * here; so does a follow-up to a broken form that died, after which the copy of the first reply did not do either: the
 * refusal then names the follow-up's failure beside the unusable reply). Any other follow-up that died records the
 * transport signal. Every other
 * ending — the story's money, the run's money, the day's or the person's allowance, the attempt allowance, the call lane
 * stopping or holding the call back, an erased run, anything unknown — is no signal: another AI would meet the same
 * wall, so no backup is asked. A money stop the structure-repair call met keeps its name (structure-repair.ts passed
 * stops), so it is no signal either. The picker then names the first candidate, in the order the runner hands them over
 * (the run's stored panel order, already without the makers the sit-out book has benched, Task 18), whose maker is
 * neither the first storyteller's nor the checker's. Those two makers are read from every claim-eligible member of the
 * run BEFORE the sit-out filter (`makers`), so a benched first storyteller or an out-of-panel register checker still
 * excludes its maker: the maker exclusion comes first, the sit-out filter after it. Pure; codes only. (Pre-flight
 * PF-D6.1, PF-D6.4, PF-D6.5; controller rulings "backup vs sit-out book" and W1.)
 */

export const STORY_BACKUP_SIGNALS = Object.freeze(["UNREACHABLE", "TOO_SLOW", "OUT_OF_ROOM", "UNUSABLE"] as const);
export type StoryBackupSignal = typeof STORY_BACKUP_SIGNALS[number];

/** The code stored on a story a backup storyteller wrote (sealed content member `backup`) and logged when one is asked. */
export const STORY_BACKUP_USED = "STORY_BACKUP_USED" as const;

/** The code logged when a signal was given but no backup could be asked (no candidate of another maker, or no round left). */
export const STORY_BACKUP_UNAVAILABLE = "STORY_BACKUP_UNAVAILABLE" as const;

/**
 * The sealed record: the code, the signal, and the first storyteller's provider ref (`firstModel`). SPENT_EARLIER comes only from a
 * step that reads an earlier copy's spent allowance as a signal (`runWithBackupWriters`' `spentEarlier`); a story never does, so a
 * story's sealed record keeps the four signals its stored schema reads.
 */
export type StoryBackupRecord = Readonly<{
  code: typeof STORY_BACKUP_USED;
  signal: StoryBackupSignal | "SPENT_EARLIER";
  firstModel: string;
}>;

/**
 * One of the run's claim-eligible members, as the runner hands it over: its own gateway, its ref, its maker. The runner
 * leaves out the makers its sit-out book has benched (Task 18, controller ruling "backup vs sit-out book").
 */
export type StoryBackupCandidate = Readonly<{ provider: ProviderGateway; providerRef: string; maker: string }>;

/**
 * One claim-eligible member's maker, as the runner hands every one over BEFORE the sit-out filter (whole-branch review
 * Minor 1, ruling W1): the backup's maker rule reads the resolved roles' makers here, even when their refs are not
 * candidates (benched, or a register ref outside the panel).
 */
export type StoryBackupMaker = Readonly<{ providerRef: string; maker: string }>;

/** Two cut-offs, the last at the lowest thinking level: out of room, even when the call also had a refusal of another kind. */
const STORY_OUT_OF_ROOM_RULE = Object.freeze({ cutOffs: 2 });

/**
 * The signal a failed write gives, or null (no backup). Reads the typed error's class and fields only.
 *
 * The gateway throws a call's refusal only once the call is over: a cut-off it can still send again with more room (or less
 * thinking) is sent again inside the same call and never reaches here. So a refusal that names a cut-off is a call that ended cut
 * off with no send left, and that is out of room, however many of its sends were cut and at whatever thinking level. Waiting for
 * a second cut-off at the lowest level left a writer whose call may send once, or whose retry had no more room to give, with no
 * backup while other companies' models stood unasked; a model of another company need not run out of room the same way.
 */
export function storyBackupSignalOf(error: unknown): StoryBackupSignal | null {
  if (error instanceof ProviderContentUnacceptedError) {
    if (error.lastParseStatus !== PROVIDER_CONTENT_LENGTH_EXCEEDED) return "UNUSABLE";
    const room = error.outOfRoom;
    if (room !== null && room.cutOffs >= STORY_OUT_OF_ROOM_RULE.cutOffs && room.lastAtLowestLevel) return "OUT_OF_ROOM";
    // A repair try cut off after an earlier refusal of another kind (fewer cut-offs than sends) left the reply unusable after
    // repair.
    if (room !== null && room.cutOffs < error.attempts) return "UNUSABLE";
    return "OUT_OF_ROOM";
  }
  if (error instanceof ProviderCallFailedError) return error.lastOutcome === "TIMED_OUT" ? "TOO_SLOW" : "UNREACHABLE";
  return null;
}

/**
 * The backup storyteller: the first candidate, in the given order, whose maker is neither the first storyteller's maker nor
 * the checker's maker. A role's maker is read from `makers` (every claim-eligible member, before the sit-out filter),
 * then from the candidates; a ref found in neither excludes only that ref. None: null.
 * `sameCompany`: a debate run on the AIs of one company, where every candidate is that company's: the first candidate that is
 * neither the first storyteller nor the checker (no company is excluded).
 */
export function pickBackupStoryteller(input: Readonly<{
  candidates: readonly StoryBackupCandidate[];
  firstRef: string;
  checkerRef: string;
  makers?: readonly StoryBackupMaker[] | undefined;
  sameCompany?: boolean | undefined;
}>): StoryRoleMaker | null {
  const known: readonly StoryBackupMaker[] = [...(input.makers ?? []), ...input.candidates];
  const makerOf = (ref: string): string | null => known.find((member) => member.providerRef === ref)?.maker ?? null;
  const excludedMakers = new Set(input.sameCompany === true ? []
    : [makerOf(input.firstRef), makerOf(input.checkerRef)].filter((maker): maker is string => maker !== null));
  const chosen = input.candidates.find((candidate) => candidate.providerRef !== input.firstRef
    && candidate.providerRef !== input.checkerRef
    && !excludedMakers.has(candidate.maker));
  return chosen === undefined ? null : Object.freeze({ provider: chosen.provider, providerRef: chosen.providerRef });
}

/* ----------------------------------------------------------------- the backup checker */

/**
 * Why a backup checker was asked: one of the backup writer's four signals, read off the checker's failed call by the same
 * function, or SPENT_EARLIER. A checker's call site is used once in one copy of a run, and the gateway counts attempts per call
 * site, so a call refused because its site's allowance is spent (CALL_BUDGET_EXHAUSTED) means an earlier copy of this run spent
 * it. Reading that as a signal lets a resumed run reach the same backup again, whose recorded answer it then replays.
 *
 * A checker's call that ended cut off at its output limit is OUT_OF_ROOM, as a writer's is (`storyBackupSignalOf`): a check may
 * end after one cut-off (a resumed run's call at a site whose allowance an earlier copy spent has one send left), and its retry may
 * have no more room to give (a check already at the gates' cap asks the same room again).
 */
export const STORY_CHECKER_BACKUP_SIGNALS = Object.freeze([...STORY_BACKUP_SIGNALS, "SPENT_EARLIER"] as const);

/**
 * Why a backup checker that counts a packet itself was asked: the 100K line kept the draft from the checker before it could be asked
 * (the loop's `notCheckedWhen`). No failed call gives it (`storyCheckerBackupSignalOf` never does); the loop asks for it before it
 * would serve a draft not checked, and only a backup whose vendor counts the packet may then be picked (`counted`): an estimate that
 * kept the draft from one checker keeps it from every checker without a count.
 */
export const STORY_CHECKER_OVER_LINE = "OVER_LINE" as const;
export type StoryCheckerBackupSignal = typeof STORY_CHECKER_BACKUP_SIGNALS[number] | typeof STORY_CHECKER_OVER_LINE;

/** Logged when a backup checker is asked, and when a signal was given but no company is left to ask. */
export const STORY_CHECKER_BACKUP_USED = "STORY_CHECKER_BACKUP_USED" as const;
export const STORY_CHECKER_BACKUP_UNAVAILABLE = "STORY_CHECKER_BACKUP_UNAVAILABLE" as const;

/** The refusal the gateway gives a call whose call site has used its whole allowance of attempts. */
const CALL_SITE_ALLOWANCE_SPENT = "CALL_BUDGET_EXHAUSTED";

/**
 * The signal a checker's failed call gives, or null (no backup). Every other ending — money, the run's attempt ceiling, a stopped
 * lane, an erased run, a run that must stop, a reply refused after the gateway took it, anything unknown — is no signal: another
 * model would meet the same wall, or there is nothing a second model could fix.
 */
export function storyCheckerBackupSignalOf(error: unknown): typeof STORY_CHECKER_BACKUP_SIGNALS[number] | null {
  const signal = storyBackupSignalOf(error);
  if (signal !== null) return signal;
  return error instanceof TypedDomainError && error.code === CALL_SITE_ALLOWANCE_SPENT ? "SPENT_EARLIER" : null;
}

/**
 * The backup checker: the first candidate, in the given order, whose company neither wrote the draft (`writerRef`) nor ran the
 * check that failed (`checkerRef`), nor is one to avoid (`avoidRefs`: the first writer, when a backup writer wrote the draft, since
 * it has just failed). Companies are read as the backup writer's rule reads them (`makers` before the sit-out filter, then the
 * candidates). None: null.
 * `sameCompany`: a one-company debate, whose candidates are the rest of its own ordered list of checkers: the first of them that has not
 * failed here, the draft's own writer included (no company is excluded).
 */
export function pickBackupChecker(input: Readonly<{
  candidates: readonly StoryBackupCandidate[];
  writerRef: string;
  checkerRef: string;
  avoidRefs?: readonly string[];
  makers?: readonly StoryBackupMaker[] | undefined;
  sameCompany?: boolean | undefined;
}>): StoryRoleMaker | null {
  const avoidRefs = input.avoidRefs ?? [];
  if (input.sameCompany === true) {
    const next = input.candidates.find((candidate) => candidate.providerRef !== input.checkerRef && !avoidRefs.includes(candidate.providerRef));
    return next === undefined ? null : Object.freeze({ provider: next.provider, providerRef: next.providerRef });
  }
  const known: readonly StoryBackupMaker[] = [...(input.makers ?? []), ...input.candidates];
  const avoidedMakers = new Set(avoidRefs.flatMap((ref) => {
    const maker = known.find((member) => member.providerRef === ref)?.maker;
    return maker === undefined ? [] : [maker];
  }));
  const candidates = input.candidates.filter((candidate) => !avoidRefs.includes(candidate.providerRef) && !avoidedMakers.has(candidate.maker));
  return pickBackupStoryteller({ candidates, firstRef: input.writerRef, checkerRef: input.checkerRef, makers: input.makers });
}

/**
 * The lists a wrapper hands over for its backup checker: the run's members in their order, and every member's company.
 * `sameCompany`: a one-company debate. Handed over as backup WRITERS, any member but the writer and the checker may write
 * (`pickBackupStoryteller`'s rule). Handed over as backup CHECKERS, the candidates are who follows the planned checker on the debate's
 * own ordered list, asked in that order (`pickBackupChecker`'s rule) to its end, where the draft writer's own model stands.
 * `onRecord`: the AIs that already checked here in another's place, and whether the check a request asks for is on record. Each is asked for
 * that one check, wherever it stands on the list or off it; every other check starts at the head of the list.
 */
export type StoryCheckerBackups = Readonly<{
  candidates: readonly StoryBackupCandidate[];
  makers?: readonly StoryBackupMaker[] | undefined;
  sameCompany?: true;
  onRecord?: Readonly<{ checkers: readonly StoryBackupCandidate[]; holds: (request: ProviderCallRequest) => boolean }>;
}>;

/** The first of `backups.onRecord` whose check, the request `requestOf` builds, is on record; null when none is. */
export function checkerOnRecordOf(backups: StoryCheckerBackups | undefined, requestOf: (maker: StoryRoleMaker) => ProviderCallRequest): StoryRoleMaker | null {
  const record = backups?.onRecord;
  return record?.checkers.find((checker) => record.holds(requestOf(checker))) ?? null;
}

/**
 * The write-and-check loop's backup-checker dependency for one wrapper. `checkWith` is the wrapper's own check, built for a given
 * maker and sent at the backup checker's call site; this picks the maker, logs the choice by codes and refs only, and hands the
 * loop that check. Asked again after a backup's own call failed, it avoids every checker the loop names as failed (and their
 * companies), so each remaining model of another company is asked in turn.
 */
export function storyBackupCheckerOf<B>(input: Readonly<{
  candidates: readonly StoryBackupCandidate[];
  makers?: readonly StoryBackupMaker[] | undefined;
  checkerRef: string;
  avoidRefs?: readonly string[];
  /** A one-company debate's candidates, asked in their order whatever their company (`pickBackupChecker`'s `sameCompany`). */
  sameCompany?: boolean | undefined;
  /**
   * The most backup checkers one check (one round's call site) asks; absent, every remaining company in turn. A first debate's main
   * answer passes two, the answer's own rule for its backups, so the price shown before Start can count them.
   */
  limit?: number;
  /**
   * Whether a candidate's vendor counts a packet itself (the gateway's `countInputTokens`). Read only when the loop asks for such a
   * backup (`counted`, after the 100K line); absent, no candidate counts, so none is picked then.
   */
  counted?: (providerRef: string) => boolean;
  /** Which step logs it (the story, a rewrite, a report step...). */
  step: string;
  checkWith: (backup: StoryRoleMaker) => StoryLoopDependencies<B>["checkStory"];
  log: (event: string, detail: Record<string, unknown>) => void;
}>): NonNullable<StoryLoopDependencies<B>["backupChecker"]> {
  return ({ round, writerRef, signal, failedRefs, counted }) => {
    const failed = failedRefs ?? [];
    const avoidRefs = [...(input.avoidRefs ?? []), ...failed];
    const candidates = counted === true ? input.candidates.filter((candidate) => input.counted?.(candidate.providerRef) === true) : input.candidates;
    const chosen = pickBackupChecker({ candidates, writerRef, checkerRef: input.checkerRef,
      ...(avoidRefs.length === 0 ? {} : { avoidRefs }), makers: input.makers, ...(input.sameCompany === true ? { sameCompany: true } : {}) });
    const tried = failed.length === 0 ? {} : { failedModels: [...failed] };
    if (chosen === null || (input.limit !== undefined && failed.length >= input.limit)) {
      input.log(STORY_CHECKER_BACKUP_UNAVAILABLE, { step: input.step, round, signal, firstModel: input.checkerRef, ...tried,
        reason: chosen === null ? "NO_CANDIDATE" : "LIMIT_REACHED" });
      return null;
    }
    input.log(STORY_CHECKER_BACKUP_USED, { step: input.step, round, signal, firstModel: input.checkerRef, ...tried, backupModel: chosen.providerRef });
    return Object.freeze({ providerRef: chosen.providerRef, check: input.checkWith(chosen) });
  };
}

/* ----------------------------------------------------------------- every backup writer in turn */

/** A loop's first write, as a wrapper's writer holds it: whether it failed, and with what. */
export type StoryFirstWrite = { failed: boolean; error: unknown };

/**
 * The backup writers of one step, each in turn. The first loop is served unless it ended FAILED with no draft because its first
 * write failed with one of the four signals. Then a loop with a backup writer of another company than the first writer's and the
 * checker's (`pickBackupStoryteller`'s rule), rounds `firstRound` onward; when that loop also ends with its own first write failed
 * with a signal, the next writer of yet another company is asked, never a writer or a company that already failed in this step,
 * until one writes or none is left. The stored record names the first signal and the first writer, as one backup's did. Logs by
 * codes and refs only. `loop(teller, avoidRefs, firstWrite)`: the wrapper's loop with that writer, its backup checker avoiding the
 * writers that failed, recording its own first write in `firstWrite`.
 */
export async function runWithBackupWriters<B>(input: Readonly<{
  first: StoryLoopOutcome<B>;
  firstWrite: StoryFirstWrite;
  candidates: readonly StoryBackupCandidate[];
  makers?: readonly StoryBackupMaker[] | undefined;
  writerRef: string;
  checkerRef: string;
  step: string;
  log: (event: string, detail: Record<string, unknown>) => void;
  loop: (teller: StoryRoleMaker, avoidRefs: readonly string[], firstWrite: StoryFirstWrite) => Promise<StoryLoopOutcome<B>>;
  /**
   * A write refused because its call site's allowance was spent by an earlier copy of the run (CALL_BUDGET_EXHAUSTED) is a signal
   * too (SPENT_EARLIER), as the backup checker's is (`storyCheckerBackupSignalOf`): a resumed copy then reaches the backup writer it
   * is owed, and an answer the earlier copy got from it is replayed from the record. For a step whose attempts are counted across
   * copies under one subject (a path debate's main answer). Absent: the four signals, as every story.
   */
  spentEarlier?: boolean;
  /** A one-company debate: no company is excluded, only every writer that failed and the checker (`pickBackupStoryteller`). */
  sameCompany?: boolean;
}>): Promise<Readonly<{ outcome: StoryLoopOutcome<B>; rounds: readonly StoryRoundRecord[]; backup: StoryBackupRecord | null }>> {
  const writeFailed = (outcome: StoryLoopOutcome<B>, write: StoryFirstWrite) => outcome.outcome === "FAILED" && outcome.rounds.length === 0 && write.failed;
  if (!writeFailed(input.first, input.firstWrite)) return Object.freeze({ outcome: input.first, rounds: input.first.rounds, backup: null });
  const signalOf = (error: unknown): StoryBackupSignal | "SPENT_EARLIER" | null =>
    input.spentEarlier === true ? storyCheckerBackupSignalOf(error) : storyBackupSignalOf(error);
  const firstSignal = signalOf(input.firstWrite.error);
  if (firstSignal === null) return Object.freeze({ outcome: input.first, rounds: input.first.rounds, backup: null });
  const known: readonly StoryBackupMaker[] = [...(input.makers ?? []), ...input.candidates];
  const makerOf = (ref: string): string | null => known.find((member) => member.providerRef === ref)?.maker ?? null;
  const failedRefs: string[] = [input.writerRef];
  let outcome = input.first;
  const rounds: StoryRoundRecord[] = [...input.first.rounds];
  let backup: StoryBackupRecord | null = null;
  let write = input.firstWrite;
  let signal: StoryBackupSignal | "SPENT_EARLIER" | null = firstSignal;
  while (signal !== null && writeFailed(outcome, write)) {
    const failedMakers = new Set(input.sameCompany === true ? [] : failedRefs.map(makerOf).filter((maker): maker is string => maker !== null));
    const chosen = pickBackupStoryteller({ candidates: input.candidates.filter((candidate) => !failedRefs.includes(candidate.providerRef)
      && !failedMakers.has(candidate.maker)), firstRef: input.writerRef, checkerRef: input.checkerRef, makers: input.makers,
    ...(input.sameCompany === true ? { sameCompany: true } : {}) });
    const tried = failedRefs.length > 1 ? { failedModels: failedRefs.slice(1) } : {};
    if (chosen === null) {
      input.log(STORY_BACKUP_UNAVAILABLE, { signal, reason: "NO_CANDIDATE", step: input.step, ...tried });
      break;
    }
    backup ??= Object.freeze({ code: STORY_BACKUP_USED, signal: firstSignal, firstModel: input.writerRef });
    input.log(STORY_BACKUP_USED, { signal, firstModel: input.writerRef, backupModel: chosen.providerRef, step: input.step, ...tried });
    write = { failed: false, error: null };
    outcome = await input.loop(chosen, Object.freeze([...failedRefs]), write);
    rounds.push(...outcome.rounds);
    failedRefs.push(chosen.providerRef);
    signal = signalOf(write.error);
  }
  return Object.freeze({ outcome, rounds: Object.freeze(rounds), backup });
}

/* ----------------------------------------------------------------- the correction of a draft whose writer cannot be asked */

/**
 * WHO CORRECTS A DRAFT WHEN ITS WRITER IS AWAY. A checker found a problem in the draft, and a correction goes to the AI that wrote it. When
 * that AI is away or sits out, its call is refused before anything is sent: the draft would then be served with a problem everybody knows of,
 * while other AIs are there. So the same draft and the same problem go to another AI, once. It costs what the writer's own correction would
 * have cost. A writer that was asked and failed is another matter: its call was the correction, and the draft is kept as it is.
 */
export type RevisionStandIns = StoryCheckerBackups & Readonly<{
  /** Whether a call was refused before anything was sent, because its AI is away or sits out. */
  neverAsked: (error: unknown) => boolean;
  /** Who an earlier copy of the run got this round's correction from, whose place it then is; null: it is on record from nobody. */
  correctedBy: (round: number) => string | null;
}>;

/** Logged when another AI than the draft's writer is asked to correct it, and when nobody is left to ask. */
export const STORY_REVISION_STOOD_IN = "STORY_REVISION_STOOD_IN" as const;
export const STORY_REVISION_NOBODY_LEFT = "STORY_REVISION_NOBODY_LEFT" as const;

/**
 * One correction: by whoever is on record for it, then by the draft's writer, then by the stand-ins in their order, going on only from an AI
 * that was never asked. A stand-in is of another company than the writer and than every AI in `checkerRefs`, since one of those reads the
 * corrected draft next (`pickBackupStoryteller`'s rule; in a one-company debate only those AIs themselves are left out). `write` is told
 * whether the AI stands in, so its tries are counted as its own. No `standIns`: the writer alone.
 */
export async function correctedByWhoeverCan<T>(input: Readonly<{
  standIns: RevisionStandIns | undefined;
  writer: StoryRoleMaker;
  checkerRefs: readonly string[];
  round: number;
  step: string;
  log: (event: string, detail: Record<string, unknown>) => void;
  write: (maker: StoryRoleMaker, standsIn: boolean) => Promise<T>;
}>): Promise<T> {
  const { standIns, writer, round, step } = input;
  if (standIns === undefined) return await input.write(writer, false);
  const nextOf = (candidates: readonly StoryBackupCandidate[]): StoryRoleMaker | null => {
    const allowed = candidates.filter((candidate) => input.checkerRefs.every((checkerRef) => pickBackupStoryteller({ candidates: [candidate],
      firstRef: writer.providerRef, checkerRef, makers: standIns.makers ?? standIns.candidates, sameCompany: standIns.sameCompany }) !== null));
    return allowed[0] === undefined ? null : Object.freeze({ provider: allowed[0].provider, providerRef: allowed[0].providerRef });
  };
  const correctedBy = standIns.correctedBy(round);
  const refused = new Set<string>();
  let next = correctedBy === null || correctedBy === writer.providerRef ? null
    : nextOf(standIns.candidates.filter((candidate) => candidate.providerRef === correctedBy));
  next ??= writer;
  for (;;) {
    const standsIn = next.providerRef !== writer.providerRef;
    try {
      if (standsIn) input.log(STORY_REVISION_STOOD_IN, { step, round, writerModel: writer.providerRef, model: next.providerRef });
      return await input.write(next, standsIn);
    } catch (error) {
      if (!standIns.neverAsked(error)) throw error;
      refused.add(next.providerRef);
      const left = refused.has(writer.providerRef) ? nextOf(standIns.candidates.filter((candidate) => !refused.has(candidate.providerRef))) : writer;
      if (left === null) {
        input.log(STORY_REVISION_NOBODY_LEFT, { step, round, writerModel: writer.providerRef });
        throw error;
      }
      next = left;
    }
  }
}

/**
 * The other AIs that wrote a draft of an answer than the one that wrote it last (`writerRef`): its text is partly theirs, so none of their
 * company checks it either. None in a one-company debate, whose list ends with the writer's own model (`StoryCheckerBackups`).
 */
export const otherWritersOf = (writerRefs: Iterable<string>, writerRef: string, checkers: Pick<StoryCheckerBackups, "sameCompany">): readonly string[] =>
  checkers.sameCompany === true ? [] : [...new Set(writerRefs)].filter((ref) => ref !== writerRef);
