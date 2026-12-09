import { createHash } from "node:crypto";
import {
  PATH_UPDATE_CARRIER, PUBLIC_DIG_INPUT_CARRIER, PUBLIC_REPORT_CARRIER, PostgresDigAttemptRunnerRepository, PostgresLateWorkRunnerRepository, PostgresPublicDebateRunnerRepository, PostgresTreeUpdateRunnerRepository, type DigAttemptCandidate, PostgresPublicTreeRunnerRepository, decryptContentForRun,
  encryptAttestedContentForRun, withRunContentLease, type InvestigationReportRecord, type PublicContributionRefusalReason, type PathLineEntry, type PieceSettingsVersion, type Pool, type PublicContributionRead, type PublicReportUnwritten, type UnreportedClosing, type WebSealed
} from "@debateai/db";
import {
  PublicContributionCheckReplySchema, classifyStructuredArtifact, framedPublicContributionCheck, parseStructuredArtifact, type PublicContributionCheckReply
} from "@debateai/judgement";
import { DigResultFields, isPublicAddedPathRef } from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import {
  buildFramedRepairPrompt, rememberingAcceptedReply, schemaFailureLocator, type AttemptProjection, type ContentClassification, type ModelReplyFacts,
  type ProviderCallRequest, type ProviderCallResult, type ProviderGateway, type RejectedProviderContent, type TokenCounter
} from "@debateai/providers";
import { PATH_REWRITE_POLICY } from "@debateai/register";
import { publicReportCallSiteKey, type StoryRoleMaker, type StoryWriteInput } from "@debateai/story";
import type { ProviderTargetPrice } from "@debateai/budget";
import { engineContractHash } from "./engine-contracts.js";
import { closeInvestigation, investigationReportSubjectOf, type InvestigationCloseSettings, type InvestigationReportContent } from "./investigation-close.js";
import { settleLateSiteShare } from "./late-work-sources.js";
import { investigationReportAttemptMicros, investigationReportProjectedMicros, lateReportPortsOf } from "./investigation-close-sources.js";
import {
  DIG_RESULT_RETRY, DIG_STEP_ATTEMPTS, climbFrom, retriableOnOurSide, trySubjectOf, writePublicDigLevel, type DelayedDigs, type TreeAdvance, type TreeUpdateSettings
} from "./path-climb.js";
import { digPathsOf, holdDigPassages, type PathRewriteDig, type PathRewriteRoles, type PathRewriteRunnerSettings, type StepLease } from "./path-rewrite.js";
import { PATH_REWRITE_CHECKER_MODEL, PATH_REWRITE_WRITER_MODEL } from "./path-rewrite-composition.js";
import { backupCandidatesOfRun, configuredStepRoles, type RunSeatedModels } from "./final-step-backups.js";
import { digPathsForStore } from "./path-rewrite-sources.js";
import { releaseRunPassages } from "./passage-record.js";
import { openPublicMaterial, publicPathBeforeOf, publicReportDossierOf, publicTreePortsOf } from "./public-tree-sources.js";
import { readReplayBook, replayingGateway } from "./run-replay.js";
import { runVersionMapper, type RunVersionMapper } from "./run-settings.js";

/**
 * A DIG ON A PUBLIC DEBATE, FROM ITS END TO THE PAGE (plan 2026-10-31-r22-owner-changes decisions 13 and 22; migration 0147). Whoever digs, the first author too:
 *  1. The dig's own debate ran on the digger's own credit (the ask route, on their session; their run, their charge scope).
 *  2. Its rewrite of the path it dug: step 0 of the path's line, kind PUBLIC_DIG, sealed under the dig's key, written from the PUBLIC COPY only (public-tree-sources.ts). It holds the path
 *     until the check settles, and is no one's text until it is ALLOWED.
 *  3. THE AI CHECK (`public.contribution-check.v1`), charged to the digger as CONTRIBUTION_CHECK, never walled. REFUSE: 0137's settle REFUSED: the dig stays private to the digger and the
 *     page is left alone. The check cannot run (both makers failed): UNAVAILABLE, the same for the page. PASS: 0147's mark, and the API's sweep runs the publication check (HS-S02) on the
 *     very strings that would go public, settles ALLOWED or REFUSED, and copies the text under the publication's key. The runner holds no publication key, so that is the API's.
 *  4. ALLOWED and really changed: the climb and the main answer (`climbFrom`), charged to the digger, never walled, on the public ports; the sweep copies each to the page.
 * Every step is worked out from stored rows, each id from the dig and the step, so `advance` run again after a crash walks what is there, free. A contribution that stops anywhere is the
 * sweep's. It never rejects; logs codes and ids only.
 * A step that fails on our side (the dig's stored input not read yet, every AI's reply unusable, a crash) settles nothing: the contribution stays unsettled and DELAYED, its
 * passages are kept (0149's rule holds them while it has no row), and the sweep tries it again after a growing wait, re-using every answered call, until its give-up
 * (path-climb.ts "Nothing final while it can still succeed"). The after-settle branch holds the dig in the in-flight set from before it stores the dig's input, so this
 * process's sweep never writes the dig's rewrite before that input is there.
 */

const CHECK_SITE = (round: number): string => `CONTRIBUTION_CHECK:CHECKER:${String(round)}`;
const uuidOf = (seed: string): string => {
  const hex = createHash("sha256").update(seed, "utf8").digest("hex");
  const variant = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};
/** The check's id, one per dig, the same on every run, so a second copy names it the same way. */
export const contributionCheckIdOf = (digRunId: string): string => uuidOf(`debateai.contribution-check.v1:${digRunId.toLowerCase()}`);
export const contributionCheckSubjectOf = (digRunId: string): string => `contribution-check:${digRunId.toLowerCase()}`;

const LOG_ERROR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/u;
function codeOf(error: unknown): string {
  if (error instanceof TypedDomainError) return error.code;
  const code = typeof error === "object" && error !== null ? (error as { readonly code?: unknown }).code : undefined;
  if (typeof code === "string" && /^[0-9A-Z_]{1,64}$/u.test(code)) return `DATABASE:${code}`;
  return error instanceof Error && LOG_ERROR_NAME.test(error.name) ? error.name : "UNTYPED";
}
const BARE_STEP: StepLease = (use) => use();

/** A question line's own words: the text before its first blank line (the lines after it are carried), or null when there is none. */
export function ownQuestionWordsOf(questionLine: string | undefined): string | null {
  if (questionLine === undefined) return null;
  const text = questionLine.trim();
  const at = text.search(/\n[^\S\n]*\n/u);
  const own = (at === -1 ? text : text.slice(0, at)).trim();
  return own.length === 0 ? null : own;
}

export type PublicTreeRunnerSettings = Readonly<{
  pool: Pool;
  roles: PathRewriteRoles;
  writerRoleRef: string;
  checkerRoleRef: string;
  /** Shared with the rewrite and the sweeps, so nothing runs a second copy beside a live one (paid twice). */
  inFlight?: TreeUpdateSettings["inFlight"];
  tokenCount?: TokenCounter;
  wait?: TreeUpdateSettings["wait"];
  contractHash?: string;
  /**
   * V4 start step, Task 57p (0169; the owner's answer of 8 Nov, "On each piece's record"): the settings version a run's calls are charged
   * under now (the runner's run → version map, main.ts): the dig's level, its climb and its passed check note the DIG's. Absent, or no version
   * held for it (local mode, tests): none (NULL).
   */
  settingsVersionOf?: (runId: string) => number | undefined;
  log: (event: string, detail: Record<string, unknown>) => void;
  /** The tries of delayed digs in this process, shared with the tree's sweep (path-climb.ts `delayedDigs`). Absent: every pass tries again. */
  delays?: DelayedDigs;
  /** How long a delayed dig is tried before its failure is final (default `DIG_RESULT_RETRY.giveUpMs`). */
  giveUpMs?: number;
  now?: () => Date;
  /** 0196: this release's key: the release sweep opens one more attempt per dig under it, once. Absent: no attempt is opened automatically. */
  releaseKey?: string;
}>;

function treeSettingsOf(settings: PublicTreeRunnerSettings, digRunId: string): TreeUpdateSettings {
  return Object.freeze({ ports: publicTreePortsOf(settings.pool, digRunId), roles: settings.roles, writerRoleRef: settings.writerRoleRef, checkerRoleRef: settings.checkerRoleRef,
    log: settings.log, ...(settings.inFlight === undefined ? {} : { inFlight: settings.inFlight }), ...(settings.tokenCount === undefined ? {} : { tokenCount: settings.tokenCount }),
    ...(settings.wait === undefined ? {} : { wait: settings.wait }), ...(settings.contractHash === undefined ? {} : { contractHash: settings.contractHash }),
    ...(settings.settingsVersionOf === undefined ? {} : { settingsVersionOf: settings.settingsVersionOf }),
    ...(settings.delays === undefined ? {} : { delays: settings.delays }), ...(settings.giveUpMs === undefined ? {} : { giveUpMs: settings.giveUpMs }),
    ...(settings.now === undefined ? {} : { now: settings.now }) });
}

/** REFUSE carries the check's reason, a code (never text), which is kept with the refusal for the digger's own page. */
type CheckOutcome = Readonly<{ kind: "ALLOW" | "UNAVAILABLE" }> | Readonly<{ kind: "REFUSE"; reason: PublicContributionRefusalReason }>;

/**
 * The check's call, then each other maker in turn while a call fails (the makers the rewrite's checker and its backups are): the first at the checker's site, every later
 * one at the backup's. Each try of a delayed check asks under a subject of its own and replays what an earlier try was answered.
 */
async function runCheck(settings: PublicTreeRunnerSettings, dig: PathRewriteDig, digRunId: string, input: Parameters<typeof framedPublicContributionCheck>[0], lease: StepLease): Promise<CheckOutcome> {
  const framed = framedPublicContributionCheck(input);
  const primary = settings.roles.resolveProvider?.(settings.checkerRoleRef) ?? null;
  const backups = backupCandidatesOfRun(settings.roles, digRunId, dig.free).filter((candidate) => candidate.providerRef !== settings.checkerRoleRef);
  const makers: readonly StoryRoleMaker[] = [...(primary === null ? [] : [primary]), ...backups.map((backup) => ({ provider: backup.provider, providerRef: backup.providerRef }))];
  if (makers.length === 0) return Object.freeze({ kind: "UNAVAILABLE" });
  const ports = publicTreePortsOf(settings.pool, digRunId);
  const base = contributionCheckSubjectOf(digRunId);
  const earlier = ports.trySubjectsOf === undefined ? [] : await lease(() => ports.trySubjectsOf!(digRunId, base)).catch(() => []);
  const subject = trySubjectOf(base, earlier);
  const book = ports.replayBookOf === undefined ? null : await lease(() => ports.replayBookOf!(digRunId, earlier.length === 0 ? base : earlier)).catch(() => null);
  for (const [at, maker] of makers.entries()) {
    try {
      const classify = (content: string, reply: ModelReplyFacts | undefined): ContentClassification => classifyStructuredArtifact(content, PublicContributionCheckReplySchema, reply);
      const reading = rememberingAcceptedReply(classify);
      const bound = PATH_REWRITE_POLICY.checkerBound;
      const gateway: ProviderGateway = book === null ? maker.provider : replayingGateway(book, maker.provider);
      const request: ProviderCallRequest = Object.freeze({
        runId: digRunId, subjectItemId: subject, callSiteKey: CHECK_SITE(Math.min(at + 1, 2)), role: "EVALUATOR" as const, lane: "story" as const, preferredResponseFormat: "json_object" as const,
        bound: { maxAttempts: bound.maxAttempts, tokenCeiling: bound.tokenCeiling, deadlineMs: bound.deadlineMs },
        contractHash: settings.contractHash ?? engineContractHash(), providerRef: maker.providerRef, packet: framed.packet, classifyContent: reading.classifyContent,
        buildRepairPacket: (rejected: RejectedProviderContent) => buildFramedRepairPrompt(framed, schemaFailureLocator(rejected))
      });
      const result: ProviderCallResult = await lease(() => gateway.call(request));
      const parsed = parseStructuredArtifact(result.content, PublicContributionCheckReplySchema, reading.acceptedAs(result.content).reply);
      if (parsed.kind !== "PARSED") continue;
      const reply: PublicContributionCheckReply = parsed.value;
      settings.log("PUBLIC_CONTRIBUTION_CHECKED", { runId: digRunId, verdict: reply.verdict, reason: reply.reason, level: dig.level });
      // A refusal is a refusal whatever it names: one without a reason (which the reply's schema already refuses) is kept as a doubt, never allowed.
      return reply.verdict === "ALLOW" ? Object.freeze({ kind: "ALLOW" as const }) : Object.freeze({ kind: "REFUSE" as const, reason: reply.reason ?? "UNSURE" });
    } catch (error) {
      settings.log("PUBLIC_CONTRIBUTION_CHECK_CALL_FAILED", { runId: digRunId, round: at + 1, code: codeOf(error) });
    }
  }
  return Object.freeze({ kind: "UNAVAILABLE" });
}

type OwnRow = Readonly<{ entry: PathLineEntry | null; content: unknown }>;
/** 0196: the dig's own row is its newest step-0 turn's (a later attempt's, when one was taken); an earlier attempt's is history. */
export function ownTurnOf(line: readonly PathLineEntry[], digRunId: string): PathLineEntry | null {
  return line.filter((candidate) => candidate.source === "PATH_UPDATE" && candidate.kind === "PUBLIC_DIG" && candidate.run_id.toLowerCase() === digRunId.toLowerCase()).at(-1) ?? null;
}
async function ownRowOf(settings: PublicTreeRunnerSettings, contribution: PublicContributionRead, digRunId: string): Promise<OwnRow> {
  const tree = new PostgresPublicTreeRunnerRepository(settings.pool);
  const entry = ownTurnOf((await tree.readLine(contribution.parent_run_id)) ?? [], digRunId);
  if (entry === null || entry.content === null || entry.entry_id === null) return Object.freeze({ entry, content: null });
  const updateId = entry.entry_id;
  const content = await withRunContentLease(settings.pool, [digRunId], () => decryptContentForRun<unknown>(settings.pool, digRunId, PATH_UPDATE_CARRIER, updateId, entry.content, null));
  return Object.freeze({ entry, content });
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
function checkTextOf(content: unknown): Readonly<{ line: string; summary: string; whatChanged: readonly string[]; digPaths: readonly Readonly<{ line: string; points: readonly string[] }>[];
  settled?: string; stillOpen?: Readonly<{ text: string; would_settle: string }> }> | null {
  if (!isRecord(content) || !isRecord(content.text) || typeof content.text.line !== "string" || typeof content.text.summary !== "string" || !Array.isArray(content.what_changed)) return null;
  const pointsOf = (ref: unknown): readonly string[] => {
    const found = Array.isArray(content.public_points) ? content.public_points.find((entry: unknown) => isRecord(entry) && entry.position_ref === ref) as unknown : undefined;
    return isRecord(found) && Array.isArray(found.points) ? found.points.flatMap((point: unknown) => isRecord(point) && typeof point.text === "string" ? [point.text] : []) : [];
  };
  const digPaths = Array.isArray(content.dig_paths) ? content.dig_paths.flatMap((path: unknown) => isRecord(path) && typeof path.line === "string" ? [{ line: path.line, points: pointsOf(path.position_ref) }] : []) : [];
  // What the dig gave back, read as the page reads it (apps/api/src/public-tree.ts `pathCopyOf`): every text that would go public is checked.
  const settled = DigResultFields.settled.safeParse(content.settled);
  const stillOpen = DigResultFields.still_open.safeParse(content.still_open);
  return Object.freeze({ line: content.text.line, summary: content.text.summary, whatChanged: content.what_changed.filter((sentence: unknown): sentence is string => typeof sentence === "string"), digPaths,
    ...(settled.success && settled.data !== undefined ? { settled: settled.data } : {}),
    ...(stillOpen.success && stillOpen.data !== undefined ? { stillOpen: stillOpen.data } : {}) });
}

/** Its rewrite and its check, from wherever it stands. Throws only when the store itself fails: the sweep's. */
async function rewriteAndCheck(settings: PublicTreeRunnerSettings, digRunId: string, contribution: PublicContributionRead, lease: StepLease): Promise<void> {
  const contributions = new PostgresPublicDebateRunnerRepository(settings.pool);
  const tree = treeSettingsOf(settings, digRunId);
  // The API stopped between the join and the copy: with nothing public to read, it never reaches the page, and holds nothing.
  const copy = await openPublicMaterial(settings.pool, digRunId);
  const dig = copy === null ? null : await tree.ports.digOf(digRunId);
  if (copy === null || dig === null) {
    // No path: a dig with nowhere to land never reaches the page, and holds nothing.
    await contributions.settleCheck(digRunId, "UNAVAILABLE", null);
    return;
  }
  if (isPublicAddedPathRef(dig.positionRef) && publicPathBeforeOf(copy, dig.positionRef) === null) {
    // A path added from a card under the main question whose text is not found: nothing to write it from, now or on a later try. It never
    // reaches the page. The dig's own debate has already run and been paid for by now; only its rewrite and its check are not bought.
    settings.log("PUBLIC_DIG_CARD_UNREAD", { runId: digRunId });
    await contributions.settleCheck(digRunId, "UNAVAILABLE", null);
    return;
  }
  const written = await writePublicDigLevel(tree, { digRunId, dig, lease });
  if (written === "LEFT") return;
  const own = await ownRowOf(settings, contribution, digRunId);
  if (own.entry === null) return;
  if (own.entry.state === "FAILED") {
    await contributions.settleCheck(digRunId, "UNAVAILABLE", null);
    return;
  }
  const text = checkTextOf(own.content);
  if (text === null) {
    await contributions.settleCheck(digRunId, "UNAVAILABLE", null);
    return;
  }
  // A path added from a card under the main question stood as the card's text before its first dig.
  const before = publicPathBeforeOf(copy, contribution.position_ref ?? "");
  // What the person may have written goes to the check as theirs: the picks not taken as the AI suggested them, and the dig's own question
  // (the words before its carried lines), which the person can edit in the dig's brief before Start.
  const asked = ownQuestionWordsOf(dig.digQuestion);
  const personWrote = [...dig.picks.filter((pick) => pick.by !== "AI_SUGGESTION").map((pick) => pick.text), ...(asked === null ? [] : [asked])];
  const outcome = await runCheck(settings, dig, digRunId, { question: dig.question.line, pathBefore: before?.line ?? "", personWrote,
    line: text.line, summary: text.summary, whatChanged: text.whatChanged, digPaths: text.digPaths,
    ...(text.settled === undefined ? {} : { settled: text.settled }), ...(text.stillOpen === undefined ? {} : { stillOpen: text.stillOpen }) }, lease);
  const checkRef = contributionCheckIdOf(digRunId);
  if (outcome.kind === "UNAVAILABLE") {
    // No AI could check it: ours. Kept unsettled for a later try, until its give-up since the rewrite was written; the rewrite itself is never written again.
    const now = (settings.now ?? (() => new Date()))().getTime();
    // From the rewrite's row, or from the newest attempt's opening when a later attempt asks this check again (0196).
    const opened = (await new PostgresDigAttemptRunnerRepository(settings.pool).read(digRunId)).at(-1)?.opened_at;
    const since = Math.max(Date.parse(own.entry.recorded_at ?? own.entry.taken_at), opened === undefined ? Number.NEGATIVE_INFINITY : Date.parse(opened));
    if (!Number.isFinite(since) || now - since < (settings.giveUpMs ?? DIG_RESULT_RETRY.giveUpMs)) {
      const wait = settings.delays?.failed(digRunId, now) ?? null;
      settings.log("PUBLIC_CONTRIBUTION_CHECK_DELAYED", { runId: digRunId, retryInMs: wait });
      return;
    }
    settings.log("DIG_RESULT_NEEDS_A_PERSON", { runId: digRunId, failureCode: "PUBLIC_CONTRIBUTION_CHECK_UNAVAILABLE", givenUp: true });
  } else {
    settings.delays?.cleared(digRunId);
  }
  if (outcome.kind === "ALLOW") {
    // Task 57p: the passed check notes the version it was charged under (the dig's). A refused or unavailable one settles 0137's row, which
    // notes none (its append-only guard lets only the outcome change; 0169's header).
    await new PostgresPublicTreeRunnerRepository(settings.pool).recordCheckPassed(digRunId, checkRef, settings.settingsVersionOf?.(digRunId) ?? null);
  } else if (outcome.kind === "REFUSE") {
    // The check's reason is kept with the refusal (0206), so the digger's own page can say why; the text it judged is never kept.
    await contributions.settleRefused(digRunId, checkRef, outcome.reason);
  } else {
    await contributions.settleCheck(digRunId, "UNAVAILABLE", checkRef);
  }
}

/** The climb of an allowed contribution from its own (newest) row; LEFT when it stopped for the sweep. */
async function climbFromOwn(settings: PublicTreeRunnerSettings, digRunId: string, contribution: PublicContributionRead, lease: StepLease): Promise<TreeAdvance | "NOTHING"> {
  const publicTree = new PostgresPublicTreeRunnerRepository(settings.pool);
  const own = ownTurnOf((await publicTree.readLine(contribution.parent_run_id)) ?? [], digRunId);
  if (own === null || own.entry_id === null || own.changed !== true || contribution.position_ref === null) return "NOTHING";
  return climbFrom(treeSettingsOf(settings, digRunId), { digRunId, debateRunId: contribution.parent_run_id, positionRef: contribution.position_ref,
    cause: Object.freeze({ kind: "PATH_UPDATE" as const, id: own.entry_id }), step: 1 }, lease);
}

/** The climb of an allowed contribution, and its end's mark. */
async function climbAllowed(settings: PublicTreeRunnerSettings, digRunId: string, contribution: PublicContributionRead, lease: StepLease): Promise<void> {
  const outcome = await climbFromOwn(settings, digRunId, contribution, lease);
  if (outcome !== "LEFT") await new PostgresPublicTreeRunnerRepository(settings.pool).markClimbDone(digRunId);
}

/** One contribution from wherever it stands, once in this process. Never rejects. */
export async function advancePublicDig(settings: PublicTreeRunnerSettings, digRunId: string, lease: StepLease = BARE_STEP): Promise<void> {
  const release = settings.inFlight === undefined ? () => undefined : settings.inFlight.begin(digRunId);
  if (release === null) return;
  try {
    await advanceHeld(settings, digRunId, lease);
  } finally {
    release();
  }
}

/** `advancePublicDig` for a dig this caller already holds in the in-flight set. Never rejects. */
async function advanceHeld(settings: PublicTreeRunnerSettings, digRunId: string, lease: StepLease): Promise<void> {
  try {
    const contribution = await new PostgresPublicDebateRunnerRepository(settings.pool).readContribution(digRunId);
    if (contribution === null) return;
    if (contribution.outcome === null) await rewriteAndCheck(settings, digRunId, contribution, lease);
    else if (contribution.outcome === "ALLOWED") await climbAllowed(settings, digRunId, contribution, lease);
  } catch (error) {
    settings.log("PUBLIC_DIG_NOT_ADVANCED", { runId: digRunId, code: codeOf(error) });
  }
}

/**
 * The after-settle branch (`PathRewriteRunnerSettings.publicDig`): true when the settled run is a contribution, whose pipeline then ran in the story's place. The dig's own paths are
 * stored first, so a runner that stops is built again from the store alone. Never rejects: a contribution it could not start is the sweep's.
 */
export function publicDigOnSettle(settings: PublicTreeRunnerSettings, rewrite: () => PathRewriteRunnerSettings): (input: StoryWriteInput, lease: StepLease) => Promise<boolean> {
  return async (input, lease) => {
    let release: (() => void) | null = null;
    try {
      const contribution = await new PostgresPublicDebateRunnerRepository(settings.pool).readContribution(input.runId);
      if (contribution === null) return false;
      // Held from before its input is stored: the dig's run is already DONE here, so this process's sweep lists it, and a rewrite written then would find no input.
      release = settings.inFlight === undefined ? () => undefined : settings.inFlight.begin(input.runId);
      const sources = rewrite();
      const digPaths = await digPathsOf(sources, input, lease);
      await lease(() => withRunContentLease(settings.pool, [input.runId], async () => {
        const sealed = await encryptAttestedContentForRun(settings.pool, input.runId, PUBLIC_DIG_INPUT_CARRIER, input.runId.toLowerCase(), digPathsForStore(digPaths));
        if (sealed !== null) await new PostgresPublicTreeRunnerRepository(settings.pool).recordDigInput(input.runId, input.workItemId, sealed);
      }));
      if (release === null) {
        // A sweep got there first: the input is stored now, and a later pass writes the rewrite from it.
        settings.log("PUBLIC_DIG_ALREADY_RUNNING", { runId: input.runId });
        return true;
      }
      holdDigPassages(input.runId, digPaths);
      try {
        await advanceHeld(settings, input.runId, lease);
      } finally {
        releaseRunPassages(input.runId);
      }
      return true;
    } catch (error) {
      settings.log("PUBLIC_DIG_NOT_STARTED", { runId: input.runId, code: codeOf(error) });
      return true;
    } finally {
      release?.();
    }
  };
}

/* ----------------------------------------------------------------- a report on a public debate */

/** The report composed: the closing's own steps and prompts, on the copy sealed under its carrier, on its own call sites, the writer naming who pays. */
export function composePublicReport(input: Readonly<{
  pool: Pool;
  targets: readonly Readonly<{ providerRef: string; model: string }>[];
  members: readonly Readonly<{ provider: ProviderGateway; providerRef: string; maker: string }>[];
  priceOf: (providerRef: string) => ProviderTargetPrice | null;
  /** The plans' reserves (`closingReservesOf`), read at the runner's boot. */
  reserveMicros: Readonly<{ paid: number; free: number }>;
  tokenCount?: TokenCounter;
  log: (event: string, detail: Record<string, unknown>) => void;
  /** Task 56h: before a report's calls, its carrier gets its own run's settings version (`carrierVersionMapper`; Task 57o: today's if its own is refused); absent (local mode, tests), nothing is mapped. */
  mapCarrier?: (carrierRunId: string) => Promise<void>;
  /** Task 57p: the run → version map's reader; the report notes its carrier's version (the closing's root here). Absent: none (NULL). */
  settingsVersionOf?: (runId: string) => number | undefined;
  /** The models the carrier's own settings version seats: a backup writer or checker is one of them. Absent: any configured member. */
  seatedModelsOf?: RunSeatedModels;
  /** Late, not lost (0242): whether the gates have room for a late try now (main.ts); absent: always. */
  roomFor?: () => Promise<boolean>;
}>): Readonly<{ settings: InvestigationCloseSettings; list: () => Promise<readonly PublicReportUnwritten[]>; mapCarrier?: (carrierRunId: string) => Promise<void> }> | undefined {
  const writerRoleRef = input.targets.find((target) => target.model === PATH_REWRITE_WRITER_MODEL)?.providerRef;
  const checkerRoleRef = input.targets.find((target) => target.model === PATH_REWRITE_CHECKER_MODEL)?.providerRef;
  if (writerRoleRef === undefined || checkerRoleRef === undefined) return undefined;
  const pool = input.pool;
  const publicTree = new PostgresPublicTreeRunnerRepository(pool);
  const contributions = new PostgresPublicDebateRunnerRepository(pool);
  const rows = new Map<string, PublicReportUnwritten>();
  const spent = async (carrierRunId: string): Promise<number> => Number((await pool.query<{ spent: string }>(
    `SELECT coalesce(sum(charge_micros),0)::text AS spent FROM ledger.model_spend AS spend
      WHERE spend.run_id = $1 AND spend.spend_source = 'PUBLIC_REPORT'
        AND spend.recorded_at > coalesce(identity.read_public_report_charged_until($1), '-infinity'::timestamptz)`, [carrierRunId])).rows[0]?.spent ?? 0);
  const settings: InvestigationCloseSettings = Object.freeze({
    publicReport: Object.freeze({ callSiteOf: publicReportCallSiteKey }),
    reports: Object.freeze({
      readUnreported: async () => [],
      readWaiting: async () => null,
      readOfRun: async () => null,
      record: async (record: InvestigationReportRecord & PieceSettingsVersion) => {
        const row = rows.get(record.reportId.toLowerCase());
        // Who pays first: the charge names the writer once (its id is the report's), and the report row then says it is over.
        if (row?.writer_ref !== null && row?.writer_ref !== undefined) {
          // Late, not lost (0242): the person pays each step of a late report once (late-work.ts `lateSiteShareOf`); what a later try bought
          // again is the site's and is not in their charge (nothing, for a report written at its first try).
          const siteMicros = await settleLateSiteShare(pool, row.carrier_run_id, investigationReportSubjectOf(record.reportId));
          await contributions.recordReportCharge({ spendId: uuidOf(`debateai.public-report-charge.v1:${record.reportId.toLowerCase()}`), ownerRef: row.writer_ref, investigationId: record.reportId,
            reportVersion: record.reportVersion, chargeMicros: Math.max(0, record.spentMicros - siteMicros) });
        }
        const stored = await publicTree.recordReport({ reportId: record.reportId, outcome: record.outcome, storyOutcome: record.storyOutcome, failureCode: record.failureCode,
          fingerprint: record.dossierFingerprint, ladderStep: record.ladderStep, leftOut: record.leftOut, answerRounds: record.answerRounds, storyRounds: record.storyRounds,
          writerLineage: record.writerLineage, checkerLineage: record.checkerLineage, artifactRefs: record.artifactRefs, spentMicros: record.spentMicros, content: record.content,
          settingsVersion: record.settingsVersion });
        return stored === "NOT_FOUND" ? "NO_CLOSING" as const : stored;
      }
    }),
    sources: Object.freeze({
      inputOf: async (closing: UnreportedClosing) => {
        const material = await openPublicMaterial(pool, closing.investigationId);
        if (material === null) return null;
        const row = rows.get(closing.investigationId.toLowerCase());
        return Object.freeze({ input: publicReportDossierOf(material), free: row?.free ?? true, questionLine: material.question });
      }
    }),
    seal: (carrierRunId: string, reportId: string, content: InvestigationReportContent): Promise<WebSealed> => withRunContentLease(pool, [carrierRunId], async () => {
      const sealed = await encryptAttestedContentForRun(pool, carrierRunId, PUBLIC_REPORT_CARRIER, reportId, content);
      if (sealed === null) throw new TypedDomainError("INVESTIGATION_REPORT_ENCRYPTION_REQUIRED", "A report is kept only under its carrier's run key");
      return sealed;
    }),
    roles: configuredStepRoles({ members: input.members, targets: input.targets,
      ...(input.seatedModelsOf === undefined ? {} : { seatedModelsOf: input.seatedModelsOf }) }),
    writerRoleRef,
    checkerRoleRef,
    admission: Object.freeze({
      spentMicros: spent,
      projectedMicros: (request: ProviderCallRequest) => investigationReportProjectedMicros(request, input.priceOf(request.providerRef)),
      attemptMicros: (attempt: AttemptProjection) => investigationReportAttemptMicros(attempt, input.priceOf(attempt.providerRef))
    }),
    reserveMicros: input.reserveMicros,
    // Late, not lost (0242): a report whose answer failed on our side is tried again for a day, each try replaying the answered calls
    // of the ones before, before it is stored FAILED (its asker may then write it again) and the team is emailed.
    replayBookOf: (carrierRunId: string, subjects: string | readonly string[]) => readReplayBook(pool, carrierRunId, subjects),
    lateWork: lateReportPortsOf(pool, input.roomFor),
    payerOf: async (closing: UnreportedClosing) => {
      const row = rows.get(closing.investigationId.toLowerCase());
      return Object.freeze({ ownerRef: row?.writer_ref ?? null, free: row?.free ?? true });
    },
    ...(input.tokenCount === undefined ? {} : { tokenCount: input.tokenCount }),
    // Task 57p: the closing stamps the report with its root's version, here the carrier's (mapped by mapCarrier first).
    ...(input.settingsVersionOf === undefined ? {} : { settingsVersionOf: input.settingsVersionOf }),
    log: input.log
  });
  return Object.freeze({
    settings,
    // The reports still to be written, then the late ones to act on from their own due time (0242): a late report never takes the
    // place of a newer one.
    list: async () => {
      const listed = [...await publicTree.readReportsUnwritten(), ...await new PostgresLateWorkRunnerRepository(pool).readPublicReportsDue(20)];
      for (const row of listed) rows.set(row.report_id.toLowerCase(), row);
      return listed;
    },
    ...(input.mapCarrier === undefined ? {} : { mapCarrier: input.mapCarrier })
  });
}

/**
 * V4 start step, Task 56h: in hosted mode each call is charged to its own run's settings version's guard (main.ts `runCostEnvelopeGuard`), and the run →
 * version map is filled only when this process claims a run's work. A report's carrier is no claimed run: the debate's run after a restart, a digger's, and
 * always a run made only to carry a visitor's report (0167). So before its calls the carrier is mapped to the version it owns now (Task 57o-fix:
 * `identity.run_settings_version_now`), once that version's settings are loaded; a run already mapped is left as it is. Task 57o: a version this
 * runner refuses maps the carrier to today's (57o-fix: the owners' switched-on version; if refused too, the release's own), with one journal
 * line; a database failure maps nothing, and the report waits for the next pass.
 */
export function carrierVersionMapper(ports: Parameters<typeof runVersionMapper>[0]): RunVersionMapper {
  // Task 57l: the one mapper every background lane uses (run-settings.ts), kept here under its first name.
  return runVersionMapper(ports);
}

/* ----------------------------------------------------------------- another attempt (0196) */

/** How far back the release sweep looks for a dig whose last step ended in a failure on our side, and the most attempts a dig has. */
export const DIG_ATTEMPTS = Object.freeze({ lookBackMs: 14 * 24 * 60 * 60_000, most: DIG_STEP_ATTEMPTS.most });

/**
 * Whether a candidate's failure is ours, so another attempt may get past it: a contribution whose check could not run (no FAILED row), a
 * rewrite FAILED for a reason of ours (`retriableOnOurSide`; an input once read empty is rebuilt from the dig's stored result now), and a
 * climb or main answer that failed. Never a dig whose own debate failed or that had no answered path (PATH_REWRITE_INPUT_EMPTY: nothing to
 * write back), a money stop or a material too large.
 */
export function attemptMayHelp(candidate: DigAttemptCandidate): boolean {
  if (candidate.debate_failed || candidate.this_release || candidate.attempts >= DIG_ATTEMPTS.most) return false;
  if (candidate.kind === "CLIMB") return true;
  return candidate.failure_code === null || retriableOnOurSide(candidate.failure_code);
}

/**
 * THE RELEASE SWEEP. Once after a release starts (so a fix in it reaches the people a failure already hurt), it opens one more attempt
 * for each public dig whose last step ended in a failure on our side in the last 14 days and has an attempt left. The database opens at
 * most one per dig and release (ALREADY otherwise), so a runner that restarts under the same release opens nothing again: never a loop.
 * The attempt then runs on the usual sweeps: a CONTRIBUTION attempt as an unsettled contribution, a CLIMB attempt below. Never rejects.
 */
export async function openAttemptsAfterRelease(settings: PublicTreeRunnerSettings): Promise<number> {
  if (settings.releaseKey === undefined) return 0;
  const attempts = new PostgresDigAttemptRunnerRepository(settings.pool);
  const now = (settings.now ?? (() => new Date()))().getTime();
  let opened = 0;
  try {
    for (const candidate of await attempts.readCandidates(new Date(now - DIG_ATTEMPTS.lookBackMs), settings.releaseKey)) {
      if (!attemptMayHelp(candidate)) continue;
      const result = await attempts.open({ runId: candidate.dig_run_id, step: candidate.kind, releaseKey: settings.releaseKey });
      settings.log("DIG_ATTEMPT_OPENED", { runId: candidate.dig_run_id, step: candidate.kind, outcome: result.outcome, attempt: result.attempt,
        failureCode: candidate.failure_code });
      if (result.outcome === "OPENED") {
        opened += 1;
        // A new attempt starts with no wait of this process's earlier tries.
        settings.delays?.cleared(candidate.dig_run_id);
      }
    }
  } catch (error) {
    settings.log("DIG_ATTEMPTS_NOT_OPENED", { code: codeOf(error) });
  }
  return opened;
}

/**
 * A CLIMB attempt still open: the climb walked again from the dig's own row (levels already written are walked free; the one that failed
 * gets a turn of this attempt at the end of its line; the main answer a version of its own), then the attempt's end is marked: FAILED
 * when a newest level or this attempt's main-answer version ended FAILED, FINISHED otherwise. Left: the next pass goes on. Never rejects.
 */
export async function advanceClimbAttempts(settings: PublicTreeRunnerSettings, limit = 20): Promise<number> {
  const attempts = new PostgresDigAttemptRunnerRepository(settings.pool);
  let ended = 0;
  try {
    for (const open of await attempts.readOpenClimbs(limit)) {
      const release = settings.inFlight === undefined ? () => undefined : settings.inFlight.begin(open.dig_run_id);
      if (release === null) continue;
      try {
        const contribution = await new PostgresPublicDebateRunnerRepository(settings.pool).readContribution(open.dig_run_id);
        if (contribution === null) continue;
        const outcome = await climbFromOwn(settings, open.dig_run_id, contribution, BARE_STEP);
        if (outcome === "LEFT") continue;
        const failed = await climbEndedFailed(settings, open.dig_run_id, contribution);
        await attempts.recordEnd(open.dig_run_id, open.attempt, failed ? "FAILED" : "FINISHED");
        settings.log("DIG_ATTEMPT_ENDED", { runId: open.dig_run_id, attempt: open.attempt, outcome: failed ? "FAILED" : "FINISHED" });
        ended += 1;
      } catch (error) {
        settings.log("DIG_ATTEMPT_NOT_ADVANCED", { runId: open.dig_run_id, code: codeOf(error) });
      } finally {
        release();
      }
    }
  } catch (error) {
    settings.log("DIG_ATTEMPTS_UNREAD", { code: codeOf(error) });
  }
  return ended;
}

/** Whether the dig's climb, as it stands, ended in a failure: its newest main-answer version FAILED, or a newest level FAILED on a line it climbed. */
async function climbEndedFailed(settings: PublicTreeRunnerSettings, digRunId: string, contribution: PublicContributionRead): Promise<boolean> {
  const publicTree = new PostgresPublicTreeRunnerRepository(settings.pool);
  const versions = (await new PostgresTreeUpdateRunnerRepository(settings.pool).readMainAnswers(contribution.root_run_id)) ?? await publicTree.readGoneAnswers(contribution.root_run_id);
  const mine = versions.filter((version) => version.trigger_run_id.toLowerCase() === digRunId.toLowerCase());
  if (mine.length > 0 && mine.at(-1)!.outcome === "FAILED") return true;
  for (let at: string | null = contribution.parent_run_id, hops = 0; at !== null && hops < 12; hops += 1) {
    const next = await publicTree.readClimbNext(at);
    if (next === null) break;
    const mine = ((await publicTree.readLine(next.parent_run_id)) ?? []).filter((entry) => entry.source === "PATH_UPDATE" && entry.kind === "CLIMB"
      && entry.run_id.toLowerCase() === digRunId.toLowerCase());
    if (mine.at(-1)?.state === "FAILED") return true;
    at = next.parent_run_id;
  }
  return false;
}

/* ----------------------------------------------------------------- the sweep */

export const PUBLIC_TREE_SWEEP_DEFAULTS = Object.freeze({ staleMs: 20 * 60_000, everyMs: 60_000, limit: 50 });

/**
 * THE PUBLIC TREE'S SWEEP. Whatever stopped goes on: a dig whose debate failed settles UNAVAILABLE (the page is left alone, and nothing else waits on it); a finished dig with no settled
 * check (a runner that stopped) is rewritten and checked from the store; an allowed contribution climbs; a report waiting for its writer is written. Its passages, if any are still held, are
 * read by name as in the after-settle branch.
 */
export async function sweepPublicTree(settings: PublicTreeRunnerSettings & Readonly<{ reports?: ReturnType<typeof composePublicReport>; staleMs?: number; limit?: number; now?: () => Date;
  /** Task 57l: each dig it takes on is mapped to the settings version it owns now first (`runVersionMapper`; Task 57o: today's if its own is refused); absent (local mode, tests), nothing is mapped. */
  mapRun?: RunVersionMapper }>):
  Promise<Readonly<{ settled: number; advanced: number; climbed: number; reports: number }>> {
  const publicTree = new PostgresPublicTreeRunnerRepository(settings.pool);
  const contributions = new PostgresPublicDebateRunnerRepository(settings.pool);
  const now = (settings.now ?? (() => new Date()))();
  const limit = settings.limit ?? PUBLIC_TREE_SWEEP_DEFAULTS.limit;
  let settled = 0;
  let advanced = 0;
  let climbed = 0;
  let reports = 0;
  // Task 57l: a dig's calls are charged on its own run, which this process may never have claimed (a restart): its own version first (Task 57o:
  // today's if its own is refused). One that could not be mapped (a database failure) is left for a later pass, the others go on.
  const digMapped = async (digRunId: string): Promise<boolean> => {
    try {
      await settings.mapRun?.(digRunId);
      return true;
    } catch (error) {
      settings.log("PUBLIC_DIG_UNMAPPED", { runId: digRunId, code: codeOf(error) });
      return false;
    }
  };
  try {
    for (const open of await publicTree.readDigsUnsettled(new Date(now.getTime() - (settings.staleMs ?? PUBLIC_TREE_SWEEP_DEFAULTS.staleMs)), limit)) {
      if (!open.finished) {
        await contributions.settleCheck(open.dig_run_id, "UNAVAILABLE", null);
        settled += 1;
      } else {
        // A delayed dig waits its turn: each try after a failed one comes after a growing wait.
        if (settings.delays?.due(open.dig_run_id, now.getTime()) === false) continue;
        if (!await digMapped(open.dig_run_id)) continue;
        await advancePublicDig(settings, open.dig_run_id);
        advanced += 1;
      }
    }
    for (const digRunId of await publicTree.readClimbsOwed(limit)) {
      if (settings.delays?.due(digRunId, now.getTime()) === false) continue;
      if (!await digMapped(digRunId)) continue;
      await advancePublicDig(settings, digRunId);
      climbed += 1;
    }
    // 0196: a CLIMB attempt still open (its climb was marked done when it failed before).
    climbed += await advanceClimbAttempts(settings);
    if (settings.reports !== undefined && settings.reports !== null) {
      for (const row of await settings.reports.list()) {
        // Task 56h: the carrier's own settings version first; one that cannot be mapped is left for the next pass, the others go on.
        try {
          await settings.reports.mapCarrier?.(row.carrier_run_id);
        } catch (error) {
          settings.log("PUBLIC_REPORT_CARRIER_UNMAPPED", { reportId: row.report_id, code: codeOf(error) });
          continue;
        }
        await closeInvestigation(settings.reports.settings, { investigationId: row.report_id, reportVersion: row.report_version, rootRunId: row.carrier_run_id, closedAt: row.requested_at });
        reports += 1;
      }
    }
  } catch (error) {
    settings.log("PUBLIC_TREE_SWEEP_UNREAD", { code: codeOf(error) });
  }
  return Object.freeze({ settled, advanced, climbed, reports });
}

export function startPublicTreeSweep(settings: Parameters<typeof sweepPublicTree>[0] & Readonly<{ everyMs?: number; paused?: () => boolean }>): Readonly<{ stop: () => void; idle: () => Promise<void> }> {
  let running: Promise<unknown> = Promise.resolve();
  let busy = false;
  // 0196: the release sweep, on this process's first pass only.
  let releaseSwept = false;
  const pass = (): void => {
    if (busy || settings.paused?.() === true) return;
    busy = true;
    const opening = releaseSwept ? Promise.resolve(0) : openAttemptsAfterRelease(settings);
    releaseSwept = true;
    running = opening.then(() => sweepPublicTree(settings)).catch(() => undefined).finally(() => { busy = false; });
  };
  pass();
  const timer = setInterval(pass, settings.everyMs ?? PUBLIC_TREE_SWEEP_DEFAULTS.everyMs);
  timer.unref?.();
  return Object.freeze({ stop: () => { clearInterval(timer); }, idle: () => running.then(() => undefined) });
}
