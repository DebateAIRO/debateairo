import { modelKeptFromText, previewModelRowForRef, type ProviderGateway } from "@debateai/providers";
import type { LateStoryDue, LateWorkEndReason, LateWorkKind, LateWorkSealed, LateWorkTry, PostgresLateWorkRunnerRepository } from "@debateai/db";
import type {
  StoryBackupCandidate, StoryBackupMaker, StoryRecordInput, StoryRoleMaker, StoryStepLease, StoryWriteInput, StoryWriteOptions, StoryWriteOutcome
} from "@debateai/story";
import { TypedDomainError } from "@debateai/kernel";
import { DIG_RESULT_RETRY, trySubjectOf } from "./dig-retry.js";
import { replayingGateway, type ReplayBook } from "./run-replay.js";

/**
 * LATE, NOT LOST (migration 0242). A debate's story, an investigation's report or a public debate's report whose writers and
 * checkers all failed on our side (every AI, the same one asked again and the backups of other makers) is not final: it is kept
 * as late and tried again by itself, spaced as a dig's steps are (dig-retry.ts DIG_RESULT_RETRY: 5 minutes, doubling to 2 hours,
 * for a day), each try under a subject of its own that replays every call an earlier try got answered, so nothing paid for is
 * bought again. The database holds the clock (0242's identity.late_work): which try may start when, when a day is over, and the
 * team's email for each day that fails. The stored story or report is the truth: an item reads as over the moment it is stored.
 *
 * A story's material lives only in the runner's memory when the debate ends, so at its first failure it is kept, sealed under the
 * debate's own key (`lateStoryMaterialOf`, carrier identity.late_work): a later try in this process or another, after a restart or
 * a new release, writes the same story from the same words, with the same fence, so its answered calls replay and the vendor's cache
 * is read. It asks only the AIs the first write could ask (the run's own members, by the refs the first write held; a member that sat
 * out stays out), under the same lease the first write took (the debate and its memory-linked earlier debate).
 *
 * When the tries stop: after the day; at once when the same failure comes twice at the same step (every AI's draft refused for the
 * same reason will not heal by itself), or when no later try can help (a money stop). Unreachable AIs, timeouts and busy gates keep
 * being tried for the day. A try asks the gates for its room when it is taken: with none it waits, and nothing is counted. Every log
 * line carries codes and ids only.
 */

/** The failures on our side a later try can get past, after a story's `STORY_` or a report's `INVESTIGATION_REPORT_` prefix. */
const RETRIABLE_SUFFIXES: ReadonlySet<string> = new Set(["WRITE_REJECTED", "TRANSPORT_DEATH", "CHECK_UNAVAILABLE", "UNEXPECTED_ERROR",
  "ROLE_UNAVAILABLE", "INPUT_UNREAD"]);
/**
 * Of those, the ones that come from the AIs' answers or our own handling of them rather than from reaching the AIs: the same one twice
 * at the same step will not heal by itself. A dead transport (unreachable, a timeout, a cut-off connection), no role to ask and an
 * input not read yet keep being tried for the day.
 */
const REPEAT_ENDS_SUFFIXES: ReadonlySet<string> = new Set(["WRITE_REJECTED", "CHECK_UNAVAILABLE", "UNEXPECTED_ERROR"]);
const LATE_CODE = /^(?:STORY|INVESTIGATION_REPORT)_([A-Z_]+)$/u;

/** How a late item is spaced: a dig step's spacing, pinned equal to 0242's identity.late_work_wait_internal by its test. */
export const LATE_WORK_RETRY = DIG_RESULT_RETRY;

/** Whether a story's or a report's failure code is ours and may pass on a later try (never a money stop, never too large). */
export function lateWorkRetriable(failureCode: string | null): boolean {
  if (failureCode === null) return false;
  const match = LATE_CODE.exec(failureCode);
  return match !== null && RETRIABLE_SUFFIXES.has(match[1]!);
}

/** Whether the same failure twice at the same step ends the tries at once (`lateWorkRetriable`'s answers and handling ones). */
export function lateWorkRepeatEnds(failureCode: string | null): boolean {
  if (failureCode === null) return false;
  const match = LATE_CODE.exec(failureCode);
  return match !== null && REPEAT_ENDS_SUFFIXES.has(match[1]!);
}

/** Whether the code is a money stop (the story's envelope, its call allowance, a wall or the gate's day): never tried around. */
export function lateWorkMoneyStop(failureCode: string | null): boolean {
  return failureCode !== null && /^(?:STORY|INVESTIGATION_REPORT)_ENVELOPE_EXHAUSTED$/u.test(failureCode);
}

/** Where a story's write stopped: how many rounds it reached (the same failure at the same round is the same step). */
export function lateStoryStepOf(record: Readonly<{ rounds: number }>): string {
  return `round:${String(Math.max(0, Math.trunc(record.rounds)))}`;
}

/** Where a report's write stopped: its answer's rounds, its story's rounds and its dossier's ladder step. */
export function lateReportStepOf(record: Readonly<{ answerRounds: number; storyRounds: number; ladderStep: number }>): string {
  const n = (value: number): string => String(Math.max(0, Math.trunc(value)));
  return `answer:${n(record.answerRounds)}.story:${n(record.storyRounds)}.ladder:${n(record.ladderStep)}`;
}

/** One charged attempt of a late item's calls: under which subject (its first write, or `<base>:try-<n>`), at which call site. */
export type LateChargedAttempt = Readonly<{ subject: string; callSiteKey: string; attemptId: string; chargeMicros: number }>;

/**
 * WHO PAYS FOR A LATE ITEM'S TRIES, IN ONE PLACE. A person pays for at most one complete write of their late story or report, because a
 * failure on our side should not cost them more than an unbroken write would have; what a later try has to buy again is ours. The
 * person's month counts each
 * step of a late story or report at most once: for each call site, the charged attempts of the FIRST subject that called it (the first
 * write, then `:try-2`, `:try-3`… in order, across every round a press starts) stay the person's; every charged attempt at the same site
 * under a later subject (a draft bought again because the first was refused, a check asked again) is the site's. What the first write
 * paid stays as it is; a call a later try replays costs nothing. So a person never pays more than one complete write, whether or not it
 * ever succeeds. The site's attempts are handed over through 0165's call waiver, which every person's window, a funded grant's and the
 * team's leave out; the story's own ceiling and a closing's reserve still count them, so the TOTAL a late item can spend stays bounded
 * by one ceiling (or reserve), summed over every try and round. Returns the site's attempts, in the order given.
 */
export function lateSiteShareOf(base: string, attempts: readonly LateChargedAttempt[]): readonly LateChargedAttempt[] {
  const order = (subject: string): number => {
    if (subject === base) return 1;
    const tried = subject.startsWith(`${base}:try-`) ? subject.slice(`${base}:try-`.length) : "";
    return /^[1-9][0-9]{0,3}$/u.test(tried) ? Number(tried) : Number.NaN;
  };
  const firstAt = new Map<string, number>();
  for (const attempt of attempts) {
    const at = order(attempt.subject);
    if (!Number.isInteger(at)) continue;
    const before = firstAt.get(attempt.callSiteKey);
    if (before === undefined || at < before) firstAt.set(attempt.callSiteKey, at);
  }
  return Object.freeze(attempts.filter((attempt) => {
    const at = order(attempt.subject);
    return Number.isInteger(at) && at > firstAt.get(attempt.callSiteKey)!;
  }));
}

type Log = (event: string, detail: Record<string, unknown>) => void;
const LOG_ERROR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/u;
function codeOf(error: unknown): string {
  if (error instanceof TypedDomainError) return error.code;
  const code = typeof error === "object" && error !== null ? (error as { readonly code?: unknown }).code : undefined;
  if (typeof code === "string" && /^[0-9A-Z_]{1,64}$/u.test(code)) return `DATABASE:${code}`;
  return error instanceof Error && LOG_ERROR_NAME.test(error.name) ? error.name : "UNTYPED";
}
function safe(log: Log | undefined): Log {
  return (event, detail) => {
    try {
      void Promise.resolve(log?.(event, detail)).catch(() => undefined);
    } catch {
      // A failing log sink never costs the caller anything.
    }
  };
}

/* ------------------------------------------------------------------------------------------------ a story's kept material */

/** The members of a write that are not data: the runner's functions and gateways, taken again at each try. */
const NOT_DATA: ReadonlySet<string> = new Set(["resolveProvider", "stepLease", "costFallback", "roleMakers", "backupCandidates",
  "checkerBackupCandidates", "firstWriteOnlyRefs", "backupMakers", "randomBytes", "fenceSeed", "judgeArtifactRefs"]);

/**
 * What is sealed for a late story: every data member of its write as the debate handed it over (`input`), each node's judge
 * artifact, the refs of its own story roles and backups and their makers, how the run's own resolver resolved the policy's two
 * story roles (`resolvedRoles`), every member the first write could ask (`allowedRefs`), and its fence's seed (hex), so a later try
 * writes from the same words, under the same fence, asking only those members.
 */
export type LateStoryMaterial = Readonly<{
  v: 1;
  input: Readonly<Record<string, unknown>>;
  judgeArtifactRefs: readonly (readonly [string, string])[];
  roleRefs: Readonly<{ storyteller: string | null; checker: string | null }> | null;
  backupRefs: readonly string[] | null;
  /** Who takes the check over in a one-company debate (`checkerBackupCandidates`, the company's own only). Absent: none, and on every material kept before it. */
  checkerBackupRefs?: readonly string[];
  backupMakers: readonly StoryBackupMaker[] | null;
  resolvedRoles: readonly (readonly [string, string | null])[];
  allowedRefs: readonly string[];
  fenceSeed: string | null;
}>;

/** The policy's two story role refs, when the write carries its policy. */
function policyRoleRefs(input: StoryWriteInput): readonly string[] {
  const policy = input.policy;
  if (policy === undefined || policy === null) return [];
  return [policy.storytellerRoleRef, policy.storyCheckerRoleRef].filter((ref): ref is string => typeof ref === "string" && ref.length > 0);
}

export function lateStoryMaterialOf(input: StoryWriteInput, fenceSeed: Buffer | null): LateStoryMaterial {
  const data = Object.fromEntries(Object.entries(input).filter(([key]) => !NOT_DATA.has(key)));
  // The run's own resolver (its claim-eligible members) answers for the policy's roles now, once; a later try never asks it again.
  const resolvedRoles = policyRoleRefs(input).map((roleRef) => Object.freeze([roleRef, input.resolveProvider?.(roleRef)?.providerRef ?? null] as const));
  // A one-company debate's checkers of other companies were asked for the first write only: a later try, which waits for the gates of
  // everyone it may ask and repeats for a day, starts at the first of the company's own.
  const later = (refs: readonly string[]): readonly string[] => refs.filter((ref) => input.firstWriteOnlyRefs?.includes(ref) !== true);
  const backupCheckers = later((input.checkerBackupCandidates ?? []).map((candidate) => candidate.providerRef));
  const firstChecker = input.roleMakers?.checker?.providerRef;
  const moved = firstChecker !== undefined && later([firstChecker]).length === 0;
  const laterChecker = moved ? backupCheckers[0] : firstChecker;
  const laterBackups = moved ? backupCheckers.slice(1) : backupCheckers;
  const roleRefs = input.roleMakers === undefined ? null
    : Object.freeze({ storyteller: input.roleMakers.storyteller?.providerRef ?? null, checker: laterChecker ?? null });
  const backupRefs = input.backupCandidates === undefined ? null : Object.freeze(input.backupCandidates.map((candidate) => candidate.providerRef));
  const checkerBackupRefs = input.checkerBackupCandidates === undefined ? undefined : laterBackups;
  const allowedRefs = [...new Set([roleRefs?.storyteller, roleRefs?.checker, ...(backupRefs ?? []), ...(checkerBackupRefs ?? []), ...resolvedRoles.map(([, ref]) => ref)]
    .filter((ref): ref is string => typeof ref === "string" && ref.length > 0))].sort();
  return Object.freeze({
    v: 1 as const,
    input: JSON.parse(JSON.stringify(data)) as Record<string, unknown>,
    judgeArtifactRefs: Object.freeze([...input.judgeArtifactRefs].map(([nodeId, ref]) => Object.freeze([nodeId, ref] as const))),
    roleRefs,
    backupRefs,
    ...(checkerBackupRefs === undefined ? {} : { checkerBackupRefs: Object.freeze(checkerBackupRefs) }),
    backupMakers: input.backupMakers === undefined ? null
      : Object.freeze(input.backupMakers.map((maker) => Object.freeze({ providerRef: maker.providerRef, maker: maker.maker }))),
    resolvedRoles: Object.freeze(resolvedRoles),
    allowedRefs: Object.freeze(allowedRefs),
    fenceSeed: fenceSeed === null ? null : fenceSeed.toString("hex")
  });
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/** The opened material, or null when it is not one this file sealed. */
export function lateStoryMaterialFrom(value: unknown): LateStoryMaterial | null {
  if (!isRecord(value) || value.v !== 1 || !isRecord(value.input)) return null;
  const input = value.input;
  if (!isText(input.runId) || !isText(input.workItemId) || !isText(input.answerId) || typeof input.answerVersion !== "number") return null;
  if (!Array.isArray(value.judgeArtifactRefs) || !value.judgeArtifactRefs.every((pair) => Array.isArray(pair) && pair.length === 2
    && isText(pair[0]) && isText(pair[1]))) return null;
  const roleRefs = value.roleRefs;
  if (roleRefs !== null && !(isRecord(roleRefs) && (roleRefs.storyteller === null || isText(roleRefs.storyteller))
    && (roleRefs.checker === null || isText(roleRefs.checker)))) return null;
  if (value.backupRefs !== null && !(Array.isArray(value.backupRefs) && value.backupRefs.every(isText))) return null;
  if (value.checkerBackupRefs !== undefined && !(Array.isArray(value.checkerBackupRefs) && value.checkerBackupRefs.every(isText))) return null;
  if (value.backupMakers !== null && !(Array.isArray(value.backupMakers)
    && value.backupMakers.every((maker) => isRecord(maker) && isText(maker.providerRef) && isText(maker.maker)))) return null;
  if (!Array.isArray(value.resolvedRoles) || !value.resolvedRoles.every((pair) => Array.isArray(pair) && pair.length === 2
    && isText(pair[0]) && (pair[1] === null || isText(pair[1])))) return null;
  if (!Array.isArray(value.allowedRefs) || !value.allowedRefs.every(isText)) return null;
  if (value.fenceSeed !== null && !(typeof value.fenceSeed === "string" && /^[0-9a-f]{64}$/u.test(value.fenceSeed))) return null;
  return value as unknown as LateStoryMaterial;
}

/** One configured member a later try may ask, when the first write could: its gateway, its ref and its maker. */
export type LateStoryMember = Readonly<{ provider: ProviderGateway; providerRef: string; maker: string }>;

/**
 * The write of a later try, from the kept material: the same data, its calls under `subject` (a subject of its own, so its call
 * allowance is its own and the replay book reads every earlier try's), each role and backup taken again by ref among the members the
 * first write could ask (`allowedRefs`; any other configured member is never asked), each gateway through `wrap` (the replay book),
 * the policy's roles as the run's own resolver resolved them then, and the same fence.
 */
export function lateStoryWriteInput(material: LateStoryMaterial, deps: Readonly<{
  members: readonly LateStoryMember[];
  subject: string;
  stepLease: StoryStepLease;
  wrap: (provider: ProviderGateway) => ProviderGateway;
  /** The story's fence and canary from its seed (investigation-close.ts `closingRandomBytes`, as the first write's). */
  fenceOf: (seed: Buffer) => (size: number) => Buffer;
}>): StoryWriteInput {
  const allowed = new Set(material.allowedRefs);
  const byRef = new Map(deps.members.filter((member) => allowed.has(member.providerRef)).map((member) => [member.providerRef, member] as const));
  const maker = (ref: string | null): StoryRoleMaker | null => {
    const member = ref === null ? undefined : byRef.get(ref);
    return member === undefined ? null : Object.freeze({ provider: deps.wrap(member.provider), providerRef: member.providerRef });
  };
  const resolved = new Map(material.resolvedRoles.map(([roleRef, providerRef]) => [roleRef, providerRef] as const));
  // An AI that may not be asked stands in for nobody: its refusal would use up the step's one stand-in.
  const candidatesOf = (refs: readonly string[]) => Object.freeze(refs.flatMap((ref): StoryBackupCandidate[] => {
    const member = byRef.get(ref);
    return member === undefined || modelKeptFromText(previewModelRowForRef(ref)?.model) ? [] : [Object.freeze({ provider: deps.wrap(member.provider), providerRef: member.providerRef, maker: member.maker })];
  }));
  return Object.freeze({
    ...(material.input as unknown as StoryWriteInput),
    workItemId: deps.subject,
    judgeArtifactRefs: new Map(material.judgeArtifactRefs.map(([nodeId, ref]) => [nodeId, ref] as const)),
    // The policy's roles as the run's own resolver answered them for the first write; nothing else resolves.
    resolveProvider: (roleRef: string) => maker(resolved.get(roleRef) ?? null),
    stepLease: deps.stepLease,
    ...(material.roleRefs === null ? {} : {
      roleMakers: Object.freeze({ storyteller: maker(material.roleRefs.storyteller), checker: maker(material.roleRefs.checker) })
    }),
    ...(material.backupRefs === null ? {} : { backupCandidates: candidatesOf(material.backupRefs) }),
    ...(material.checkerBackupRefs === undefined ? {} : { checkerBackupCandidates: candidatesOf(material.checkerBackupRefs) }),
    ...(material.backupMakers === null ? {} : { backupMakers: material.backupMakers }),
    ...(material.fenceSeed === null ? {} : { randomBytes: deps.fenceOf(Buffer.from(material.fenceSeed, "hex")) })
  });
}

/** The write a story that can no longer be tried stores its FAILED row from, with ids only (its material could not be read). */
function bareStoryInput(due: LateStoryDue, stepLease: StoryStepLease): StoryWriteInput {
  return { runId: due.run_id, answerId: due.item_id, answerVersion: due.answer_version, workItemId: due.item_id, verdictBasis: null,
    stepLease } as unknown as StoryWriteInput;
}

/* ------------------------------------------------------------------------------------------------ the ports */

export type LateStoryPorts = Readonly<{
  repository: Pick<PostgresLateWorkRunnerRepository, "open" | "readStoriesDue" | "takeTry" | "wait" | "recordFailure" | "end" | "retire"
    | "readSiteOwed" | "markSiteSettled">;
  /** Seals the material under the run's key, bound to the answer id; null where the run keeps no sealed content. */
  seal: (runId: string, answerId: string, material: LateStoryMaterial) => Promise<LateWorkSealed | null>;
  /** Opens it again; null when the run's private content is gone (erased). */
  open: (runId: string, answerId: string, envelope: unknown) => Promise<unknown>;
  log?: Log;
}>;

/**
 * The first write's hold (`StoryWriteOptions.holdFailure`): a FAILED story whose code is ours is kept as late, its material sealed,
 * and nothing is stored; any other failure (a money stop, material too large, the story switched off) is stored as before, and so
 * is a story whose material cannot be kept, one whose item was late and is over (CLOSED), and one whose hold could not be written
 * (the writer stores it: a story is never left neither late nor stored).
 */
export function holdFirstStoryFailure(ports: LateStoryPorts, input: StoryWriteInput, fenceSeed: Buffer | null): NonNullable<StoryWriteOptions["holdFailure"]> {
  const log = safe(ports.log);
  return async (record: StoryRecordInput): Promise<boolean> => {
    if (!lateWorkRetriable(record.failureCode)) return false;
    const sealed = await ports.seal(input.runId, input.answerId, lateStoryMaterialOf(input, fenceSeed));
    if (sealed === null) return false;
    const opened = await ports.repository.open({ kind: "STORY", itemId: input.answerId, runId: input.runId, failureCode: record.failureCode!,
      step: lateStoryStepOf(record), baseSubject: input.workItemId, answerVersion: input.answerVersion, investigationId: null, reportVersion: null,
      material: sealed });
    log("LATE_STORY_OPENED", { runId: input.runId, answerId: input.answerId, failureCode: record.failureCode, opened });
    return opened === "OPENED" || opened === "ALREADY";
  };
}

/**
 * The story writer's own hold (packages/story `StoryWriterDependencies.holdFailure`), composed once per runner: every first write
 * is held as `holdFirstStoryFailure` says, with the fence's seed the write carries.
 */
export function lateStoryHold(ports: LateStoryPorts): (input: StoryWriteInput, record: StoryRecordInput) => Promise<boolean> {
  return (input, record) => holdFirstStoryFailure(ports, input, input.fenceSeed ?? null)(record);
}

/* ------------------------------------------------------------------------------------------------ a later try of a story */

export type LateStorySettings = LateStoryPorts & Readonly<{
  writer: Readonly<{
    writeWithOutcome(input: StoryWriteInput, options?: StoryWriteOptions): Promise<StoryWriteOutcome>;
    storeFailure(input: StoryWriteInput, failureCode: string, options?: Readonly<{ bare?: boolean }>): Promise<StoryWriteOutcome>;
  }>;
  members: readonly LateStoryMember[];
  fenceOf: (seed: Buffer) => (size: number) => Buffer;
  /** The first write's lease, taken again: the debate and its memory-linked earlier debate (the disclosure lease), on the runner's pool. */
  stepLease: (runId: string) => StoryStepLease;
  trySubjectsOf: (runId: string, base: string) => Promise<readonly string[]>;
  replayBookOf: (runId: string, subjects: readonly string[]) => Promise<ReplayBook>;
  /** Whether the gates have room for a try asking these members now; absent: always (a site with no gates). */
  roomFor?: (providerRefs: readonly string[]) => Promise<boolean>;
  /** Hands the site its share of the item's calls so far (`lateSiteShareOf`); absent: nothing handed over. Never asked to fail a try. */
  settleSiteShare?: (runId: string, base: string) => Promise<unknown>;
  /** Maps the run to the settings version it owns now before any call (run-settings.ts `runVersionMapper`); absent: none. */
  mapRun?: (runId: string) => Promise<void>;
  /** Once a late story is written: what follows a story (a closing waiting on it may start). Never rejects. */
  afterWritten?: (runId: string) => Promise<void>;
}>;

export type LateStoryTryOutcome = "FINISHED" | "RETRYING" | "GIVEN_UP" | "ENDED" | "SETTLED" | "PAUSED" | "WAITING" | "NOT_DUE"
  | "NOT_LATE" | "UNMAPPED" | "UNRECORDED";

/** Stores the ordinary FAILED story and then ends the item: the page shows what a failed story always showed. */
async function storeFailedAndEnd(settings: LateStorySettings, due: LateStoryDue, taken: LateWorkTry, reason: LateWorkEndReason)
  : Promise<LateStoryTryOutcome> {
  const log = safe(settings.log);
  const lease = settings.stepLease(due.run_id);
  const code = taken.lastFailureCode ?? "STORY_UNEXPECTED_ERROR";
  const opened = lateStoryMaterialFrom(await settings.open(due.run_id, due.item_id, due.content));
  const stored = opened === null
    ? await settings.writer.storeFailure(bareStoryInput(due, lease), code, { bare: true })
    : await settings.writer.storeFailure(lateStoryWriteInput(opened, { members: [], subject: String(opened.input.workItemId), stepLease: lease,
      fenceOf: settings.fenceOf, wrap: (provider) => provider }), code);
  log("LATE_STORY_STORED_FAILED", { runId: due.run_id, answerId: due.item_id, reason, stored: stored.stored });
  if (stored.stored === "NOT_RECORDED") return "UNRECORDED";
  await settings.repository.end("STORY", due.item_id, "ENDED", stored.stored === "RUN_ERASED" ? "GONE" : reason);
  return "ENDED";
}

/**
 * One late story to act on: taken, then written again from its material (or, when it can no longer be tried, its ordinary FAILED
 * story stored), and its end or its next try recorded. Never rejects. A taken try that does not run, or whose write throws before
 * anything is recorded, ends its running hold at once (`wait`: ten minutes, nothing counted); any other error leaves the item as it
 * was, the take's two hours then bringing the next try.
 */
export async function retryLateStory(settings: LateStorySettings, due: LateStoryDue): Promise<LateStoryTryOutcome> {
  const log = safe(settings.log);
  const ids = { runId: due.run_id, answerId: due.item_id };
  let takenNow = false;
  let wrote = false;
  let recorded: "RETRYING" | "GIVEN_UP" | "NOT_LATE" | null = null;
  // The try did not run (or stopped before anything was recorded): its hold ends now, and nothing is counted.
  const release = async (reason: string): Promise<void> => {
    if (!takenNow || wrote || recorded !== null) return;
    try {
      await settings.repository.wait("STORY", due.item_id);
      log("LATE_STORY_WAITING", { ...ids, reason });
    } catch (error) {
      log("LATE_STORY_HOLD_UNRELEASED", { ...ids, code: codeOf(error) });
    }
  };
  try {
    const taken = await settings.repository.takeTry("STORY", due.item_id);
    takenNow = taken.outcome === "TAKEN";
    if (taken.outcome === "NOT_DUE" || taken.outcome === "PAUSED" || taken.outcome === "SETTLED") return taken.outcome;
    // No fresh grant of room from the API (late-work-room.ts there): it waits for one, and nothing is counted.
    if (taken.outcome === "NO_ROOM") return "WAITING";
    if (taken.outcome === "GIVEN_UP") {
      log("LATE_STORY_GIVEN_UP", { ...ids, tries: taken.tries, failureCode: taken.lastFailureCode });
      return "GIVEN_UP";
    }
    if (taken.outcome === "FINISHED" || taken.outcome === "ENDED") {
      log("LATE_STORY_ENDED", { ...ids, outcome: taken.outcome });
      return taken.outcome;
    }
    // Its debate is in other hands, or it was given up 30 days ago: the ordinary FAILED story is stored, then the item ends.
    if (taken.outcome === "END_FAILED") return await storeFailedAndEnd(settings, due, taken, "FAILED_STORED");
    if (taken.outcome === "EXPIRED") return await storeFailedAndEnd(settings, due, taken, "EXPIRED");
    // Not late any more (NONE), or a state only a press leaves: nothing to try.
    if (taken.outcome !== "TAKEN") return "NOT_LATE";
    const opened = lateStoryMaterialFrom(await settings.open(due.run_id, due.item_id, due.content));
    if (opened === null) {
      // The debate's content is gone (erased) or the kept material is not one this release can read: nothing can be written, so the
      // ordinary FAILED story is stored from the ids alone.
      const ended = await storeFailedAndEnd(settings, due, taken, "UNREADABLE");
      if (ended === "UNRECORDED") await release("NOT_STORED");
      return ended;
    }
    // The gates' room, asked when the try is taken: none, and the try waits without counting.
    if (settings.roomFor !== undefined && !(await settings.roomFor(opened.allowedRefs).catch(() => false))) {
      await settings.repository.wait("STORY", due.item_id);
      log("LATE_STORY_WAITING", { ...ids, reason: "NO_ROOM" });
      return "WAITING";
    }
    try {
      await settings.mapRun?.(due.run_id);
    } catch (error) {
      // The try did not start: nothing is counted.
      log("LATE_STORY_UNMAPPED", { ...ids, code: codeOf(error) });
      await release("UNMAPPED");
      return "UNMAPPED";
    }
    const lease = settings.stepLease(due.run_id);
    const base = String(opened.input.workItemId);
    // The site's share is handed over once this try's calls are made, and marked up to this try's own take time: every try taken up
    // to it has made its calls by then. Nothing is marked before; an earlier try's share left owed is handed over with this one's.
    const settle = async (): Promise<void> => {
      try {
        if (settings.settleSiteShare === undefined || taken.lastTakenAt === null) return;
        await settings.settleSiteShare(due.run_id, base);
        await settings.repository.markSiteSettled("STORY", due.item_id, taken.lastTakenAt);
      } catch (error) {
        // Owed still: the sweep (`sweepLateStories`) makes it once no try runs, even after the item ended.
        log("LATE_STORY_SITE_SHARE_UNSETTLED", { ...ids, code: codeOf(error) });
      }
    };
    const earlier = await lease(() => settings.trySubjectsOf(due.run_id, base));
    const subject = trySubjectOf(base, earlier);
    const book = await lease(() => settings.replayBookOf(due.run_id, earlier.length === 0 ? [base] : earlier));
    const input = lateStoryWriteInput(opened, { members: settings.members, subject, stepLease: lease, fenceOf: settings.fenceOf,
      wrap: (provider) => replayingGateway(book, provider) });
    let unrecorded = false;
    const written = await settings.writer.writeWithOutcome(input, {
      // A FAILED try is always held: never stored, so the item stays late. Its failure is recorded; a record that cannot be written
      // leaves the item as it was (still late, this try not counted) rather than let the writer store a FAILED story that a later paid
      // write could never replace.
      holdFailure: async (record) => {
        const code = record.failureCode ?? "STORY_UNEXPECTED_ERROR";
        try {
          recorded = await settings.repository.recordFailure("STORY", due.item_id, { code, step: lateStoryStepOf(record),
            final: !lateWorkRetriable(code), repeatEnds: lateWorkRepeatEnds(code) });
        } catch (error) {
          unrecorded = true;
          log("LATE_STORY_FAILURE_UNRECORDED", { ...ids, code: codeOf(error) });
        }
        return true;
      }
    });
    wrote = true;
    await settle();
    log("LATE_STORY_TRIED", { ...ids, subject, outcome: written.outcome, failureCode: written.failureCode, stored: written.stored, recorded });
    if (written.stored === "INSERTED" || written.stored === "ALREADY_PRESENT") {
      // The stored row decides: a FAILED one already there reads as ended, never as written.
      await settings.repository.end("STORY", due.item_id, "FINISHED", "WRITTEN");
      if (written.stored === "INSERTED" && written.outcome !== "FAILED") await settings.afterWritten?.(due.run_id).catch(() => undefined);
      return "FINISHED";
    }
    if (written.stored === "RUN_ERASED") {
      await settings.repository.end("STORY", due.item_id, "ENDED", "GONE");
      return "ENDED";
    }
    if (written.stored === "NOT_RECORDED") {
      // Written but not stored: the next try replays its answered calls and stores it; this one counts as a failure of ours.
      recorded = await settings.repository.recordFailure("STORY", due.item_id, { code: "STORY_UNEXPECTED_ERROR", step: "store",
        final: false, repeatEnds: false });
    }
    return unrecorded ? "UNRECORDED" : recorded ?? "NOT_LATE";
  } catch (error) {
    // A try taken that threw before anything was recorded ends its hold now; otherwise the take's two hours bring the next try.
    log("LATE_STORY_TRY_FAILED", { ...ids, code: codeOf(error) });
    await release("THREW");
    return "NOT_LATE";
  }
}

export const LATE_STORY_SWEEP = Object.freeze({ everyMs: 60_000, limit: 10, retire: 200, owed: 20 });

/**
 * The handovers still owed (a try taken after the last one, a crash or a failed waiver call between a store and its handover), for
 * stories and reports alike, once no try runs on the item: each made and marked up to the take time read before it began, so a try
 * taken between the read and the mark stays owed. Safe to run again: the waiver takes each attempt once.
 */
export async function settleOwedSiteShares(settings: Pick<LateStorySettings, "repository" | "settleSiteShare" | "log">): Promise<number> {
  if (settings.settleSiteShare === undefined) return 0;
  let settled = 0;
  for (const owed of await settings.repository.readSiteOwed(LATE_STORY_SWEEP.owed)) {
    try {
      await settings.settleSiteShare(owed.run_id, owed.base_subject);
      await settings.repository.markSiteSettled(owed.kind, owed.item_id, owed.last_taken_at);
      settled += 1;
    } catch (error) {
      safe(settings.log)("LATE_WORK_SITE_SHARE_UNSETTLED", { kind: owed.kind, itemId: owed.item_id, code: codeOf(error) });
    }
  }
  return settled;
}

/** One pass: the retention, the handovers owed, then every late story to act on, oldest first, one after another. Never rejects. */
export async function sweepLateStories(settings: LateStorySettings, limit: number = LATE_STORY_SWEEP.limit)
  : Promise<readonly LateStoryTryOutcome[]> {
  try {
    await settings.repository.retire(LATE_STORY_SWEEP.retire);
  } catch (error) {
    safe(settings.log)("LATE_WORK_RETIRE_FAILED", { code: codeOf(error) });
  }
  try {
    await settleOwedSiteShares(settings);
  } catch (error) {
    safe(settings.log)("LATE_WORK_SITE_SHARE_UNREAD", { code: codeOf(error) });
  }
  let due: readonly LateStoryDue[];
  try {
    due = await settings.repository.readStoriesDue(limit);
  } catch (error) {
    safe(settings.log)("LATE_STORY_SWEEP_UNREAD", { code: codeOf(error) });
    return [];
  }
  const outcomes: LateStoryTryOutcome[] = [];
  for (const item of due) outcomes.push(await retryLateStory(settings, item));
  return Object.freeze(outcomes);
}

/** The sweep at boot and every `everyMs` (default 1 minute), one pass at a time; none while `paused()` (a retiring release). */
export function startLateStorySweep(settings: LateStorySettings & Readonly<{ everyMs?: number; paused?: () => boolean }>)
  : Readonly<{ stop: () => void; idle: () => Promise<void> }> {
  let running: Promise<unknown> = Promise.resolve();
  let busy = false;
  const pass = (): void => {
    if (busy || settings.paused?.() === true) return;
    busy = true;
    running = sweepLateStories(settings).catch(() => undefined).finally(() => { busy = false; });
  };
  pass();
  const timer = setInterval(pass, settings.everyMs ?? LATE_STORY_SWEEP.everyMs);
  timer.unref?.();
  return Object.freeze({ stop: () => { clearInterval(timer); }, idle: () => running.then(() => undefined) });
}

/* ------------------------------------------------------------------------------------------------ a report */

/**
 * The late-work ports a closing uses (investigation-close.ts); absent: a failed version is stored at once, as before. The ordinary
 * sweeps never list a late closing: `readDue` hands the ones to act on, from their own due time.
 */
export type LateReportPorts = Readonly<{
  repository: Pick<PostgresLateWorkRunnerRepository, "open" | "takeTry" | "wait" | "recordFailure" | "end" | "markSiteSettled">;
  trySubjectsOf: (runId: string, base: string) => Promise<readonly string[]>;
  /** Hands the site its share of the item's calls so far (`lateSiteShareOf`); absent: nothing handed over. */
  settleSiteShare?: (runId: string, base: string) => Promise<unknown>;
  /** Whether the gates have room for a try now; absent: always. */
  roomFor?: () => Promise<boolean>;
}>;

export type { LateWorkKind };
