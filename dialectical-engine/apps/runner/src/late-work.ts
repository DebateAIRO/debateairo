import type { ProviderGateway } from "@debateai/providers";
import type { LateStoryDue, LateWorkKind, LateWorkSealed, PostgresLateWorkRunnerRepository } from "@debateai/db";
import type {
  StoryBackupCandidate, StoryBackupMaker, StoryRecordInput, StoryRoleMaker, StoryStepLease, StoryWriteInput, StoryWriteOptions, StoryWriteOutcome
} from "@debateai/story";
import { TypedDomainError } from "@debateai/kernel";
import { DIG_RESULT_RETRY, trySubjectOf } from "./dig-retry.js";
import { replayingGateway, type ReplayBook } from "./run-replay.js";

/**
 * LATE, NOT LOST (migration 0239). A debate's story, an investigation's report or a public debate's report whose writers and
 * checkers all failed on our side (every AI, the same one asked again and the backups of other makers) is not final: it is kept
 * as late and tried again by itself, spaced as a dig's steps are (dig-retry.ts DIG_RESULT_RETRY: 5 minutes, doubling to 2 hours,
 * for a day), each try under a subject of its own that replays every call an earlier try got answered, so nothing paid for is
 * bought again. The database holds the clock (0239's identity.late_work): which try may start when, when a day is over, and the one
 * email to the team. After a day the tries stop; a story then waits for the Owner's "Try again" on the team page, which starts one
 * more day; a report is stored FAILED as before and its person may write it again.
 *
 * A story's material lives only in the runner's memory when the debate ends, so at its first failure it is kept, sealed under the
 * debate's own key (`lateStoryMaterialOf`, carrier identity.late_work): a later try in this process or another, after a restart or
 * a new release, writes the same story from the same words, with the same fence, so its answered calls replay and the vendor's cache
 * is read. Its roles are taken again from the runner's configured members by the refs the first write used.
 *
 * Money: a try is paid work of the same debate, through the same gateways and seams as the first write: the story's own money
 * ceiling, summed over every try (so tries can never spend more than one story may), its call allowance per try, and the gates'
 * room, which reserves each call before it is sent. A money stop is never tried around: it ends the tries at once and the item goes
 * to the team. Every log line carries codes and ids only.
 */

/** The failures on our side a later try can get past, after a story's `STORY_` or a report's `INVESTIGATION_REPORT_` prefix. */
const RETRIABLE_SUFFIXES: ReadonlySet<string> = new Set(["WRITE_REJECTED", "TRANSPORT_DEATH", "CHECK_UNAVAILABLE", "UNEXPECTED_ERROR",
  "ROLE_UNAVAILABLE", "INPUT_UNREAD"]);
const LATE_CODE = /^(?:STORY|INVESTIGATION_REPORT)_([A-Z_]+)$/u;

/** How a late item is spaced: a dig step's spacing, pinned equal to 0239's identity.late_work_wait_internal by its test. */
export const LATE_WORK_RETRY = DIG_RESULT_RETRY;

/** Whether a story's or a report's failure code is ours and may pass on a later try (never a money stop, never too large). */
export function lateWorkRetriable(failureCode: string | null): boolean {
  if (failureCode === null) return false;
  const match = LATE_CODE.exec(failureCode);
  return match !== null && RETRIABLE_SUFFIXES.has(match[1]!);
}

/** Whether the code is a money stop (the story's envelope, its call allowance, a wall or the gate's day): never tried around. */
export function lateWorkMoneyStop(failureCode: string | null): boolean {
  return failureCode !== null && /^(?:STORY|INVESTIGATION_REPORT)_ENVELOPE_EXHAUSTED$/u.test(failureCode);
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
  "backupMakers", "randomBytes", "fenceSeed", "judgeArtifactRefs"]);

/**
 * What is sealed for a late story: every data member of its write as the debate handed it over (`input`), each node's judge
 * artifact, the refs of its own story roles and backups, their makers, and its fence's seed (hex), so a later try writes from
 * the same words under the same fence.
 */
export type LateStoryMaterial = Readonly<{
  v: 1;
  input: Readonly<Record<string, unknown>>;
  judgeArtifactRefs: readonly (readonly [string, string])[];
  roleRefs: Readonly<{ storyteller: string | null; checker: string | null }> | null;
  backupRefs: readonly string[] | null;
  backupMakers: readonly StoryBackupMaker[] | null;
  fenceSeed: string | null;
}>;

export function lateStoryMaterialOf(input: StoryWriteInput, fenceSeed: Buffer | null): LateStoryMaterial {
  const data = Object.fromEntries(Object.entries(input).filter(([key]) => !NOT_DATA.has(key)));
  return Object.freeze({
    v: 1 as const,
    input: JSON.parse(JSON.stringify(data)) as Record<string, unknown>,
    judgeArtifactRefs: Object.freeze([...input.judgeArtifactRefs].map(([nodeId, ref]) => Object.freeze([nodeId, ref] as const))),
    roleRefs: input.roleMakers === undefined ? null
      : Object.freeze({ storyteller: input.roleMakers.storyteller?.providerRef ?? null, checker: input.roleMakers.checker?.providerRef ?? null }),
    backupRefs: input.backupCandidates === undefined ? null : Object.freeze(input.backupCandidates.map((candidate) => candidate.providerRef)),
    backupMakers: input.backupMakers === undefined ? null
      : Object.freeze(input.backupMakers.map((maker) => Object.freeze({ providerRef: maker.providerRef, maker: maker.maker }))),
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
  if (value.backupMakers !== null && !(Array.isArray(value.backupMakers)
    && value.backupMakers.every((maker) => isRecord(maker) && isText(maker.providerRef) && isText(maker.maker)))) return null;
  if (value.fenceSeed !== null && !(typeof value.fenceSeed === "string" && /^[0-9a-f]{64}$/u.test(value.fenceSeed))) return null;
  return value as unknown as LateStoryMaterial;
}

/** One configured member a later try may ask: its gateway, its ref and its maker. */
export type LateStoryMember = Readonly<{ provider: ProviderGateway; providerRef: string; maker: string }>;

/**
 * The write of a later try, from the kept material: the same data, its calls under `subject` (a subject of its own, so its call
 * allowance is its own and the replay book reads every earlier try's), each role and backup taken again by ref among the
 * runner's configured members, each gateway through `wrap` (the replay book), and the same fence. A role whose ref is no longer
 * configured falls back to the story policy's, as a write without the run's own roles does.
 */
export function lateStoryWriteInput(material: LateStoryMaterial, deps: Readonly<{
  members: readonly LateStoryMember[];
  subject: string;
  stepLease: StoryStepLease;
  wrap: (provider: ProviderGateway) => ProviderGateway;
  /** The story's fence and canary from its seed (investigation-close.ts `closingRandomBytes`, as the first write's). */
  fenceOf: (seed: Buffer) => (size: number) => Buffer;
}>): StoryWriteInput {
  const byRef = new Map(deps.members.map((member) => [member.providerRef, member] as const));
  const maker = (ref: string | null): StoryRoleMaker | null => {
    const member = ref === null ? undefined : byRef.get(ref);
    return member === undefined ? null : Object.freeze({ provider: deps.wrap(member.provider), providerRef: member.providerRef });
  };
  const backups = material.backupRefs === null ? undefined : Object.freeze(material.backupRefs.flatMap((ref): StoryBackupCandidate[] => {
    const member = byRef.get(ref);
    return member === undefined ? [] : [Object.freeze({ provider: deps.wrap(member.provider), providerRef: member.providerRef, maker: member.maker })];
  }));
  return Object.freeze({
    ...(material.input as unknown as StoryWriteInput),
    workItemId: deps.subject,
    judgeArtifactRefs: new Map(material.judgeArtifactRefs.map(([nodeId, ref]) => [nodeId, ref] as const)),
    resolveProvider: (roleRef: string) => maker(roleRef),
    stepLease: deps.stepLease,
    ...(material.roleRefs === null ? {} : {
      roleMakers: Object.freeze({ storyteller: maker(material.roleRefs.storyteller), checker: maker(material.roleRefs.checker) })
    }),
    ...(backups === undefined ? {} : { backupCandidates: backups }),
    ...(material.backupMakers === null ? {} : { backupMakers: material.backupMakers }),
    ...(material.fenceSeed === null ? {} : { randomBytes: deps.fenceOf(Buffer.from(material.fenceSeed, "hex")) })
  });
}

/* ------------------------------------------------------------------------------------------------ the ports */

export type LateStoryPorts = Readonly<{
  repository: Pick<PostgresLateWorkRunnerRepository, "open" | "readStoriesDue" | "takeTry" | "recordFailure" | "end">;
  /** Seals the material under the run's key, bound to the answer id; null where the run keeps no sealed content. */
  seal: (runId: string, answerId: string, material: LateStoryMaterial) => Promise<LateWorkSealed | null>;
  /** Opens it again; null when the run's private content is gone (erased). */
  open: (runId: string, answerId: string, envelope: unknown) => Promise<unknown>;
  log?: Log;
}>;

/**
 * The first write's hold (`StoryWriteOptions.holdFailure`): a FAILED story whose code is ours is kept as late, its material sealed,
 * and nothing is stored; any other failure (a money stop, material too large, the story switched off) is stored as before, and so
 * is a story whose material cannot be kept.
 */
export function holdFirstStoryFailure(ports: LateStoryPorts, input: StoryWriteInput, fenceSeed: Buffer | null): NonNullable<StoryWriteOptions["holdFailure"]> {
  const log = safe(ports.log);
  return async (record: StoryRecordInput): Promise<boolean> => {
    if (!lateWorkRetriable(record.failureCode)) return false;
    const sealed = await ports.seal(input.runId, input.answerId, lateStoryMaterialOf(input, fenceSeed));
    if (sealed === null) return false;
    const opened = await ports.repository.open({ kind: "STORY", itemId: input.answerId, runId: input.runId, failureCode: record.failureCode!,
      answerVersion: input.answerVersion, investigationId: null, reportVersion: null, material: sealed });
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
  writer: Readonly<{ writeWithOutcome(input: StoryWriteInput, options?: StoryWriteOptions): Promise<StoryWriteOutcome> }>;
  members: readonly LateStoryMember[];
  fenceOf: (seed: Buffer) => (size: number) => Buffer;
  /** The run's content lease for one step, on the runner's own pool. */
  stepLease: (runId: string) => StoryStepLease;
  trySubjectsOf: (runId: string, base: string) => Promise<readonly string[]>;
  replayBookOf: (runId: string, subjects: readonly string[]) => Promise<ReplayBook>;
  /** Maps the run to the settings version it owns now before any call (run-settings.ts `runVersionMapper`); absent: none. */
  mapRun?: (runId: string) => Promise<void>;
  /** Once a late story is written: what follows a story (a closing waiting on it may start). Never rejects. */
  afterWritten?: (runId: string) => Promise<void>;
}>;

export type LateStoryTryOutcome = "FINISHED" | "RETRYING" | "GIVEN_UP" | "ENDED" | "NOT_DUE" | "NOT_LATE" | "UNMAPPED";

/** One due late story: taken, written again from its material, and its end or its next try recorded. Never rejects. */
export async function retryLateStory(settings: LateStorySettings, due: LateStoryDue): Promise<LateStoryTryOutcome> {
  const log = safe(settings.log);
  const ids = { runId: due.run_id, answerId: due.item_id };
  try {
    const taken = await settings.repository.takeTry("STORY", due.item_id);
    if (taken.outcome === "NOT_DUE") return "NOT_DUE";
    if (taken.outcome === "GIVEN_UP") {
      log("LATE_STORY_GIVEN_UP", { ...ids, tries: taken.tries, failureCode: taken.lastFailureCode });
      return "GIVEN_UP";
    }
    if (taken.outcome === "ENDED" || taken.outcome === "FINISHED") {
      log("LATE_STORY_ENDED", { ...ids, outcome: taken.outcome });
      return taken.outcome;
    }
    // Not late any more (NONE), or a state only a press leaves: nothing to try.
    if (taken.outcome !== "TAKEN") return "NOT_LATE";
    const opened = lateStoryMaterialFrom(await settings.open(due.run_id, due.item_id, due.content));
    if (opened === null) {
      // The debate's content is gone (erased) or the kept material is not one this release can read: nothing can be written.
      await settings.repository.end("STORY", due.item_id, "ENDED");
      log("LATE_STORY_ENDED", { ...ids, outcome: "MATERIAL_UNREAD" });
      return "ENDED";
    }
    try {
      await settings.mapRun?.(due.run_id);
    } catch (error) {
      // The try did not start: the next may, after the spacing.
      await settings.repository.recordFailure("STORY", due.item_id, "STORY_ROLE_UNAVAILABLE", false);
      log("LATE_STORY_UNMAPPED", { ...ids, code: codeOf(error) });
      return "UNMAPPED";
    }
    const lease = settings.stepLease(due.run_id);
    const base = String(opened.input.workItemId);
    const earlier = await lease(() => settings.trySubjectsOf(due.run_id, base));
    const subject = trySubjectOf(base, earlier);
    const book = await lease(() => settings.replayBookOf(due.run_id, earlier.length === 0 ? [base] : earlier));
    const input = lateStoryWriteInput(opened, { members: settings.members, subject, stepLease: lease, fenceOf: settings.fenceOf,
      wrap: (provider) => replayingGateway(book, provider) });
    let recorded: "RETRYING" | "GIVEN_UP" | "NOT_LATE" | null = null;
    const written = await settings.writer.writeWithOutcome(input, {
      holdFailure: async (record) => {
        const code = record.failureCode ?? "STORY_UNEXPECTED_ERROR";
        // A money stop, or a failure no later try can get past: the tries end now and the team is told.
        recorded = await settings.repository.recordFailure("STORY", due.item_id, code, !lateWorkRetriable(code));
        return true;
      }
    });
    log("LATE_STORY_TRIED", { ...ids, subject, outcome: written.outcome, failureCode: written.failureCode, stored: written.stored });
    if (written.stored === "INSERTED" || written.stored === "ALREADY_PRESENT") {
      await settings.repository.end("STORY", due.item_id, "FINISHED");
      await settings.afterWritten?.(due.run_id).catch(() => undefined);
      return "FINISHED";
    }
    if (written.stored === "RUN_ERASED") {
      await settings.repository.end("STORY", due.item_id, "ENDED");
      return "ENDED";
    }
    if (written.stored === "NOT_RECORDED") {
      recorded = await settings.repository.recordFailure("STORY", due.item_id, "STORY_UNEXPECTED_ERROR", false);
    }
    return recorded ?? "NOT_LATE";
  } catch (error) {
    // The store could not be read or written: the take's two hours pass and the next try comes then.
    log("LATE_STORY_TRY_FAILED", { ...ids, code: codeOf(error) });
    return "NOT_LATE";
  }
}

export const LATE_STORY_SWEEP = Object.freeze({ everyMs: 60_000, limit: 10 });

/** One pass: every late story due, oldest first, one after another. Never rejects. */
export async function sweepLateStories(settings: LateStorySettings, limit: number = LATE_STORY_SWEEP.limit)
  : Promise<readonly LateStoryTryOutcome[]> {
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

/** The late-work ports a closing uses (investigation-close.ts); absent: a failed version is stored at once, as before. */
export type LateReportPorts = Readonly<{
  repository: Pick<PostgresLateWorkRunnerRepository, "open" | "takeTry" | "recordFailure" | "end">;
  trySubjectsOf: (runId: string, base: string) => Promise<readonly string[]>;
}>;

export type { LateWorkKind };
