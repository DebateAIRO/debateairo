import { createHash, randomBytes as cryptoRandomBytes } from "node:crypto";
import { digResultOf, isDecisiveFate, publicDigCheckedPoints, type DigResult, type DigResultBasis, type DigStillOpen, type PublicDigCheckedPoint, type PublicDigSource, type EndGame, type Notebook, type StoryFate } from "@debateai/contract";
import type {
  AnswerVersionKey, EndGameParts, MainAnswerTriggerKind, MainAnswerUpdateRead, MainAnswerUpdateRecord, PathLineEntry, PathRewriteEntry, PathUpdateCauseKind, PathUpdateRecord, PathUpdateTurnRead,
  PostgresTreeUpdateRunnerRepository, WebSealed
} from "@debateai/db";
import { TypedDomainError, replyLanguageCheckFor, teamAlarm } from "@debateai/kernel";
import type { ProviderCallRequest, ProviderCallResult, TokenCounter } from "@debateai/providers";
import { INVESTIGATION_REPORT_POLICY, PATH_REWRITE_POLICY } from "@debateai/register";
import {
  ANSWER_UPDATE_PROSE, PATH_REWRITE_CHECKER_PROSE, PATH_REWRITE_PROSE, PATH_REWRITE_V4_PROSE, REPORT_CHECKER_PROSE, answerUpdateCallSiteKey,
  investigationReportFailureCode, notCheckedCodeOf, pathRewriteFailureCode, servedAnswerUpdate, servedPathRewriteBody, storyCheckNeverAsked, writeOverallAnswer, writePathRewrite, type AnswerUpdateDraft, type PathRewriteWritten,
  type AnswerUpdateFields, type StoryRoleMaker
} from "@debateai/story";
import { engineContractHash } from "./engine-contracts.js";
import { closingRandomBytes, type InvestigationCloseInput } from "./investigation-close.js";
import { investigationReportGuard, thisDigReserveBytes, withThisDig } from "./investigation-dossier.js";
import { fitDossierToTokenLine, fitRewriteToTokenLine } from "./token-line.js";
import {
  dugPointOf, pathRewriteGuard, type PathRewriteDigPath, type PathRewriteParentPath, type PathRewritePick
} from "./path-rewrite-material.js";
import {
  basisOf, contentOf, lineageRecord, owedSuggestionsOf, pathLineFrontOf, sourcedPointIdsOf, type PathLineBase, type PathRewriteContent, type PathRewriteDig,
  type PathRewriteInFlight, type PathRewriteRoles, type StepLease
} from "./path-rewrite.js";
import { DIG_SUGGESTIONS_ASKS, type OwedSuggestions } from "./dig-suggestions-step.js";
import { replayingGateway, type ReplayBook } from "./run-replay.js";
import { checkedStepSeatsOf } from "./final-step-backups.js";
import { DIG_RESULT_RETRY, failureIsDelayed, retriableOnOurSide, thrownMainAnswerCode, trySubjectOf, type DelayedDigs } from "./dig-retry.js";
import { MAIN_ANSWER_INPUT_EMPTY, dugPathOf, endGameSegmentsOf, writeEndGameAfterDig, type DugPath } from "./end-game-after-dig.js";
import type { DebateWebPacks } from "./web-packs.js";

/**
 * THE TREE KEEPS THE LATEST VIEW (plan 2026-10-31-r22-owner-changes decisions 2 and 3; the owner: "the tree contains at all times the
 * latest view on that debate"). Once a dig's own rewrite is stored:
 *  1. CODE decides whether it really changed the path (`pathReallyChanged`). If not, nothing above moves.
 *  2. The path above is rewritten too (0138's `take_path_update_turn`, kind CLIMB, its cause the rewrite below), with the same writer and
 *     checker on the same sealed prompts: the path above's text, then the debate below as its follow-up, its paths at their current text.
 *     Each level takes a turn in its path's one line, waits for the front, writes on the line's newest text, and ends in a row (FAILED when
 *     every writer failed: the path keeps its text and the climb stops there). A level that comes out unchanged stops the climb.
 *  3. At the first debate a change means the main answer is next (`updateMainAnswer`): the report's own answer step and check, on the
 *     report's own prompts (packages/story `writeOverallAnswer`), the whole tree as material, the version before it as the earlier
 *     answer; one version per trigger, sealed under the ROOT's key (0138's `record_main_answer_update`). A FAILED version changes nothing.
 *  4. V4 start step, Task 55e (spec §4.4): a dig under the main question of a path debate (a path left out before Start, "+ N more") is
 *     a new first-level path once each of its paths has its answer so far (`addedPathOf`). It writes no rewrite, so it updates the main
 *     answer itself, its trigger the dig (0164's PATH_ADDED), once its story is written (`advanceTree` with no rewrite of its own); and a
 *     change of one of its paths is a first-level change: a climb that reaches it updates the main answer instead of stopping there.
 *     A first debate, an R22 dig under the question and a runner without the read do as before.
 *
 * MONEY: every call names the run of the dig that started the climb, whoever dug it: `digRunId` is the only thing that says who pays
 * (PATH_CLIMB and ANSWER_UPDATE, charged on the story lane, never walled: a dig that started always gets its rewrites).
 *
 * RESUMING: everything is worked out from the stored rows, each id from the dig and the step, so `advanceTree` run again after a crash walks
 * the rows already there, free, and continues at the first one missing. An interrupted level sends the same prompts (the material is built
 * by code from the same rows) and each call already answered is replayed from the record, free (`replayBookOf`); a call never answered is
 * bought once. `sweepTreeUpdates` is what runs it again. It never rejects; logs codes and ids only.
 *
 * NOTHING FINAL WHILE IT CAN STILL SUCCEED. The person paid for the dig, so a level or a main-answer version that fails for a
 * reason on our side (its stored input not read yet, every checker or writer unusable or unreachable, a crash) is not stored
 * as FAILED: no row is written, the level's turn stays taken, and the dig is DELAYED (`PATH_CLIMB_DELAYED`,
 * `MAIN_ANSWER_DELAYED`). The sweeps try it again from where it stopped, each try after a growing wait (`delayedDigs`), and
 * each try is a fresh call allowance under its own subject (`trySubjectOf`) that replays every call an earlier try got
 * answered, free: a written draft is checked again by another AI, never written again. A call bought again is charged to the
 * dig, as every call of its last step is, on the same never-walled seams (the owner's rule: the person pays for the AIs that
 * worked on their dig; what was paid and answered is never bought twice). Only after `DIG_RESULT_RETRY.giveUpMs` since the
 * level's turn was taken is the failure stored as final, logged `DIG_RESULT_NEEDS_A_PERSON`. A failure no later try can get
 * past (the material too large, the stored input holding no path) is final at once and logged the same way; a money stop is
 * the person's own wall and final at once, as before.
 *
 * ANOTHER ATTEMPT (0196). A final failure is not the end: a public dig's last step has up to three numbered attempts, opened by
 * the release sweep or the Owner (public-contribution.ts). Attempt n's level takes a turn of its own at the end of the path's line
 * (`levelTurnOf`, `pathUpdateIdOf(dig, step, n)`), its main-answer version a trigger of its own (`mainAnswerTriggerOf`), and its
 * writer and checker are the Owner's choice when given (`rolesOf`). Levels already written are walked, free, as on any resume.
 */

export type PathClimbText = Readonly<{ line: string; summary: string | null; fate: StoryFate }>;

export { DIG_RESULT_RETRY, delayedDigs, failureIsDelayed, retriableOnOurSide, trySubjectOf, type DelayedDigs } from "./dig-retry.js";

export { levelReallyChanged, pathReallyChanged, resultOfRewrite } from "./path-change.js";
import { levelReallyChanged, newPathReallyChanged, pathReallyChanged, resultOfRewrite } from "./path-change.js";

/** A level's id: the same on every run of the same climb, so a second copy takes the same turn. */
export function pathUpdateIdOf(digRunId: string, climbStep: number, attempt = 1): string {
  // 0196: attempt 1 keeps the id every turn had; a later attempt's turn has an id of its own.
  return uuidOf(attempt === 1 ? `debateai.path-update.v1:${digRunId.toLowerCase()}:${String(climbStep)}`
    : `debateai.path-update.v1:${digRunId.toLowerCase()}:${String(climbStep)}:attempt-${String(attempt)}`);
}
/** 0196: the trigger a later attempt's main-answer version names: attempt 1 the cause itself, a later one its own id, so a FAILED version is history. */
export function mainAnswerTriggerOf(causeId: string, attempt: number): string {
  return attempt === 1 ? causeId : uuidOf(`debateai.main-answer-attempt.v1:${causeId.toLowerCase()}:${String(attempt)}`);
}
/** One version per trigger: the same on every run. */
export function mainAnswerUpdateIdOf(rootRunId: string, triggerKind: MainAnswerTriggerKind, triggerId: string): string {
  return uuidOf(`debateai.main-answer-update.v1:${rootRunId.toLowerCase()}:${triggerKind}:${triggerId.toLowerCase()}`);
}
function uuidOf(seed: string): string {
  const hex = createHash("sha256").update(seed, "utf8").digest("hex");
  const variant = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** 0196: the most attempts a dig's last step has (0196's identity.path_update_turn_attempt_check), and their numbers, the first one first. */
export const DIG_STEP_ATTEMPTS = Object.freeze({ most: 3 });
const attemptNumbers = (upTo: number, most: number = DIG_STEP_ATTEMPTS.most): readonly number[] => Array.from({ length: Math.max(1, Math.min(upTo, most)) }, (_, at) => at + 1);

/** 0196: a dig's current attempt at its last step, and the roles the Owner chose for it (null: today's order). */
export type DigStepAttempt = Readonly<{ attempt: number; writerRef: string | null; checkerRef: string | null }>;
const FIRST_ATTEMPT: DigStepAttempt = Object.freeze({ attempt: 1, writerRef: null, checkerRef: null });
async function attemptOf(settings: TreeUpdateSettings, digRunId: string): Promise<DigStepAttempt> {
  return settings.ports.attemptOf === undefined ? FIRST_ATTEMPT : settings.ports.attemptOf(digRunId);
}
/**
 * 0196: the writer and checker of this attempt: the Owner's choice when it resolves among the configured members and the checker is of
 * another company than the writer; otherwise the configured ones.
 */
function rolesOf(settings: TreeUpdateSettings, attempt: DigStepAttempt): Readonly<{ writerRoleRef: string; checkerRoleRef: string }> {
  const writerRoleRef = attempt.writerRef !== null && settings.roles.resolveProvider?.(attempt.writerRef) != null ? attempt.writerRef : settings.writerRoleRef;
  const checkerRoleRef = attempt.checkerRef !== null && settings.roles.resolveProvider?.(attempt.checkerRef) != null ? attempt.checkerRef : settings.checkerRoleRef;
  const makerOf = (ref: string) => settings.roles.backupMakers?.find((member) => member.providerRef === ref)?.maker ?? null;
  const [writerMaker, checkerMaker] = [makerOf(writerRoleRef), makerOf(checkerRoleRef)];
  if (writerMaker !== null && writerMaker === checkerMaker) return { writerRoleRef: settings.writerRoleRef, checkerRoleRef: settings.checkerRoleRef };
  return { writerRoleRef, checkerRoleRef };
}

/** What a level is written from: the debate below, as the follow-up of the path above. */
export type ClimbChild = Readonly<{ picks: readonly PathRewritePick[]; digPaths: readonly PathRewriteDigPath[] }>;

/**
 * What a main-answer version seals, under the root's key. `moved`: what changed in the answer because of the dig it was written for (a
 * version written by the update's own writer, answer-update v1; absent on one written before). `dig_result`: on a version written for a
 * private dig under the main question that added a path (PATH_ADDED), what that dig gave back, since it writes no rewrite of its own:
 * the card it dug (`place`, its place on the map), the result word code decided, what it settled and the narrower point it left open.
 * A version that is an end game keeps its two plain texts here, as every version; its structure and its notebook stand beside it, each a
 * sealed part (`TreeUpdatePorts.sealEndGameParts`). Every reader reads these member by member, so a release that does not know them reads the
 * version as before.
 */
export type MainAnswerContent = Readonly<{ v: 1; segments: readonly string[]; position_ref: string; trigger: "PATH_REWRITE" | "CHILD_PATH" | "PATH_ADDED";
  moved?: string;
  dig_result?: Readonly<{ place: string | null; result: DigResult; basis: DigResultBasis; settled?: string; still_open?: DigStillOpen }> }>;

/**
 * V4 start step, Task 55e: a dig under the main question of a path debate, as the first debate's new first-level path. `positionRef`
 * names the path as the investigation does (the item its pick named, "more-kp07"; else `<b n>@<dig run>`); `free` is the dig's plan.
 * It is a name, which two digs of one item share: an answer written again whole finds the dug path in the tree by its dig (`DugPath`).
 */
export type AddedPath = Readonly<{ rootRunId: string; positionRef: string; free: boolean;
  /**
   * The card under the main question the dig was started from, when its first pick names one: its place on the map ("w", "o:<n>", a
   * left-out path's own id) and its words, which "settled" and "still open" may not say again. Absent: not read.
   */
  card?: Readonly<{ place: string; text: string }> }>;

export type TreeUpdatePorts = Readonly<{
  tree: Pick<PostgresTreeUpdateRunnerRepository, "takeTurn" | "readTurn" | "record" | "readLine" | "readClimbNext" | "recordMainAnswer" | "readMainAnswers" | "markDigSettled">;
  /** The dig as its rewrite reads it: the main question with its purpose lines, Free, the level. Null: no dig, nothing to climb. */
  digOf: (runId: string) => Promise<PathRewriteDig | null>;
  /** A dig's own first rewrite (0134), with its text when it is a finished one. */
  ownRewriteOf: (digRunId: string) => Promise<Readonly<{ entry: PathRewriteEntry; text: Readonly<{ line: string; summary: string; fate: StoryFate }> | null }> | null>;
  parentPathOf: (input: Readonly<{ parentRunId: string; positionRef: string; baseRewriteId: string | null; baseUpdateId?: string | null }>) => Promise<PathRewriteParentPath>;
  /** The debate below: its picks and its own paths, each at its current text. Null: it has none stored. */
  childOf: (runId: string) => Promise<ClimbChild | null>;
  /** `reused`: some of its words were written from an earlier reading of the sources than this step's own (`wordsReused`), so this one tells nothing of them. Asked of every caller: left out, a text would pass for one written on shown words alone. */
  sealUpdate: (digRunId: string, updateId: string, content: PathRewriteContent, reused: boolean) => Promise<WebSealed>;
  sealMainAnswer: (rootRunId: string, updateId: string, content: MainAnswerContent, reused: boolean) => Promise<WebSealed>;
  /**
   * A version's structure and notebook, sealed under the run whose key seals its text, as the parts `endgame:<version>` and
   * `notebook:<version>`: stored with it in one statement. Absent: a dig of this lane writes no end game, and its answer is updated as an ordinary one.
   */
  sealEndGameParts?: (rootRunId: string, updateId: AnswerVersionKey, parts: Readonly<{ endGame: EndGame; notebook: Notebook }>) => Promise<EndGameParts>;
  /** The first debate's own pages, whose words the notebook's examples are read in, and each page's address. Absent: none is read. */
  pagesOf?: (rootRunId: string) => Promise<Readonly<{ packs: DebateWebPacks | null; pageLinkOf: (pageId: string) => Promise<string | null> }>>;
  /**
   * The rows of a debate's line that the words are read from, when not all of it: on the author's own page, those of ./own-page-rows.ts. The row
   * that is written still names the newest of the whole line, as the database asks. Absent: the whole line.
   */
  ownPageLineOf?: (runId: string, entries: readonly PathLineEntry[]) => Promise<readonly PathLineEntry[]>;
  /**
   * The version of the answer the next one is written from, when that is not the newest one stored (the author's own page again); null: the
   * first answer. The new version still names the newest one stored. Absent: the newest one stored.
   */
  standingAnswerOf?: (rootRunId: string) => Promise<MainAnswerUpdateRead | null>;
  /** A stored version's answer, opened under the root's key; null when it does not open. */
  openMainAnswer: (rootRunId: string, row: MainAnswerUpdateRead) => Promise<readonly string[] | null>;
  /** The tree as the report reads it, with the version before as the earlier answer. Null: the root cannot be read. */
  answerInputOf: (rootRunId: string, earlier: Readonly<{ version: number; segments: readonly string[] }> | null) => Promise<InvestigationCloseInput | null>;
  /** Whose name the version keeps as having paid, or null. */
  payerOf: (digRunId: string) => Promise<string | null>;
  /** What this dig has been charged for answer updates (spend source ANSWER_UPDATE). */
  answerSpentMicros: (digRunId: string) => Promise<number>;
  /** The recorded calls of a run under one subject, or under every subject given (a step's earlier tries). */
  replayBookOf?: (runId: string, subjectItemId: string | readonly string[]) => Promise<ReplayBook>;
  /** The subjects the run already has model calls under for the step whose own subject is `base`: that one and its tries. Absent: none read. */
  trySubjectsOf?: (runId: string, base: string) => Promise<readonly string[]>;
  /**
   * 0165's call waiver: when a step buys a call again that an earlier try or round of the same dig paid for and cannot hand back (its answer
   * no longer answers the request, because what the step reads changed), the earlier call's charged attempts are the site's, so the person
   * pays each call once. Absent: such a call is bought again as before.
   */
  waiveCalls?: (runId: string, attemptIds: readonly string[]) => Promise<void>;
  /** Of a path level, `waiveCalls` takes answered calls alone: a try that got no answer stays charged to the dig, as said above. */
  failedLevelTriesStay?: true;
  /**
   * The earliest moment a step's give-up clock may count from (ms), or null: a private copy's page put back after a review, so the time the
   * review took never makes a step fail for good at its first failure after it. Absent: the clock counts from the turn or its cause.
   */
  clockFloorOf?: (runId: string) => Promise<number | null>;
  /**
   * 0196: the dig's current attempt (1 when it has had no later one) and, for an attempt the Owner opened, the writer and checker chosen.
   * Absent (a private dig): attempt 1, the roles as configured.
   */
  attemptOf?: (digRunId: string) => Promise<DigStepAttempt>;
  /** Which of two runner programs works on a dig the sweep takes (`ProgramClaim`). Absent (tests, one program alone): this one. */
  claim?: ProgramClaim;
  /**
   * V4 start step, Task 55e: `runId` as a first-level path of its first debate (a private dig under that debate's main question, both
   * path debates, each of the dig's paths with its answer so far), `pathRef` the dig's own path that changed (null: the dig's first).
   * Null for anything else. Absent (the public tree's ports): none, as before.
   */
  addedPathOf?: (runId: string, pathRef: string | null) => Promise<AddedPath | null>;
  /**
   * A public dig's own paths' sources, by position ref: the dig's checked extracts its points cite (public-dig-sources.ts), sealed beside its
   * points so the page lists them. Absent (the private tree's ports): none listed.
   */
  digSourcesOf?: (digRunId: string, digPaths: readonly PathRewriteDigPath[]) => Promise<ReadonlyMap<string, readonly PublicDigSource[]>>;
  /**
   * A public dig's own paths' checked points, by position ref: each point checked against the page its locator names, by its place and
   * that page's code (public-dig-sources.ts `readPublicDigChecked`), sealed beside them so the page marks them. Absent (the private
   * tree's ports): none.
   */
  digCheckedOf?: (digRunId: string, free: boolean, digPaths: readonly PathRewriteDigPath[]) => Promise<ReadonlyMap<string, readonly PublicDigCheckedPoint[]>>;
}>;

export type TreeUpdateSettings = Readonly<{
  ports: TreeUpdatePorts;
  roles: PathRewriteRoles;
  writerRoleRef: string;
  checkerRoleRef: string;
  contractHash?: string;
  /** Decision 28: Anthropic's free token count for the writer's calls; absent: the byte guard alone. */
  tokenCount?: TokenCounter;
  wait?: Readonly<{ pollMs: number; maxWaitMs: number; sleep?: (ms: number) => Promise<void> }>;
  /**
   * Asked once when a turn waits behind others: ends those on that path that a page hidden by staff left open for good (public-contribution.ts
   * `endTurnsLeftOpen`). It never rejects. Absent: the turn waits, as before.
   */
  endTurnsLeftOpen?: (parentRunId: string, positionRef: string) => Promise<void>;
  /** Shared with the rewrite and both sweeps, so nothing runs a second copy beside a live one (paid twice). */
  inFlight?: PathRewriteInFlight;
  /**
   * V4 start step, Task 57p (0169; the owner's answer of 8 Nov, "On each piece's record"): the settings version a run's calls are charged
   * under now, read from the runner's one run → version map (`runSettingsVersions.versionOf`, main.ts); each row written notes it for
   * the DIG whose run its calls were charged to (a level's and a main-answer version's alike; never the root). Absent, or no version held for that run (local mode, tests): the row notes none (NULL).
   */
  settingsVersionOf?: (runId: string) => number | undefined;
  log?: (event: string, detail: Record<string, unknown>) => void;
  /**
   * THE ONE PLACE after a climb's rewrite is recorded, whatever it came out as: the path `positionRef` of `parentRunId` has a new row.
   * Awaited before the climb goes on; must not reject. `written`: what this copy wrote there, when it recorded the row and the path really
   * changed (owner Q-D8: composePathRewrite works this path's suggestions out again from it); null otherwise, so a level run again pays nothing.
   */
  afterLevel?: (level: Readonly<{ digRunId: string; parentRunId: string; positionRef: string; updateId: string; outcome: "CHANGED" | "STOPPED" | "LEFT" }>,
    written: ClimbLevelWritten | null) => Promise<void> | void;
  /** The tries of delayed digs in this process, shared with the sweeps that gate on it. Absent: every sweep pass tries again. */
  delays?: DelayedDigs;
  /** How long after a level's turn was taken a failure on our side becomes final (default `DIG_RESULT_RETRY.giveUpMs`). */
  giveUpMs?: number;
  now?: () => Date;
  /**
   * Migration 0260: a public dig's own rewrite whose checker could never be asked is served with the mark (its row and its sealed text),
   * and the one check still reads it. The public lane sets it, and since 0265 a private copy's lane, whose line keeps the mark too. Absent:
   * such a rewrite ends FAILED, as before.
   */
  ownRewriteNotChecked?: boolean;
  /**
   * How many attempts a step may have (each later round of a dig is one more). Absent: DIG_STEP_ATTEMPTS.most, as the public lane's
   * attempts. A private copy's lane has more, because a round its page ended does not use up one of the person's retries.
   */
  stepAttemptsMost?: number;
}>;

/** A level's rewrite as `afterLevel` reads it: the path's new text and its points, the climb's own subject, writer and calls. */
export type ClimbLevelWritten = Readonly<{
  step: number; workItemId: string; free: boolean; question: PathRewriteDig["question"]; line: string; points: PathRewriteParentPath["points"];
  whatChanged: readonly string[]; writer: StoryRoleMaker; send: (maker: StoryRoleMaker, request: ProviderCallRequest) => Promise<ProviderCallResult>;
  log: Log;
}>;

/**
 * How far it went. STOPPED: nothing more to do for this dig, for good. LEFT: a level waited past the bound or the store failed; the sweep
 * goes on from there. NOTHING: the run has no finished rewrite of its own.
 */
export type TreeAdvance = "STOPPED" | "ANSWER_UPDATED" | "LEFT" | "NOTHING";

const DEFAULT_WAIT = Object.freeze({ pollMs: 5_000, maxWaitMs: 10 * 60_000 });
const BARE_STEP: StepLease = (use) => use();
const LOG_ERROR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/u;
function codeOf(error: unknown): string {
  if (error instanceof TypedDomainError) return error.code;
  const code = typeof error === "object" && error !== null ? (error as { readonly code?: unknown }).code : undefined;
  if (typeof code === "string" && /^[0-9A-Z_]{1,64}$/u.test(code)) return `DATABASE:${code}`;
  return error instanceof Error && LOG_ERROR_NAME.test(error.name) ? error.name : "UNTYPED";
}
type Log = (event: string, detail: Record<string, unknown>) => void;
function safeLog(settings: TreeUpdateSettings): Log {
  return (event, detail) => {
    try {
      void Promise.resolve(settings.log?.(event, detail)).catch(() => undefined);
    } catch {
      // A failing log sink never costs the climb anything.
    }
  };
}
const finishedState = (state: string): boolean => state === "READY" || state === "READY_WITH_RESERVATION";

/** Where a climb goes from: the path that just changed, and what changed it. The PUBLIC lane starts one at a public dig's own row. */
export type ClimbStart = Readonly<{
  /** The dig that pays. */
  digRunId: string;
  /** The debate whose path changed, and that path. */
  debateRunId: string;
  positionRef: string;
  cause: Readonly<{ kind: "PATH_REWRITE" | "PATH_UPDATE"; id: string }>;
  /** The next level's step (1 above a dig's own rewrite). */
  step: number;
}>;

/**
 * A dig's own rewrite is stored: climb, and update the main answer, as far as the change goes. V4 start step, Task 55e: a run with no
 * rewrite of its own that is a first-level path its dig added (`addedPathOf`) updates the main answer itself (`addedPathUpdate`). Never
 * rejects. `alongside` is the dig's suggestions, asked beside the climb (path-rewrite.ts): the dig is marked settled only once they
 * are in and none is left to ask again, because that mark says nothing more is bought for it. Absent: nothing beside.
 */
export async function advanceTree(settings: TreeUpdateSettings, digRunId: string, lease: StepLease = BARE_STEP,
  alongside?: Promise<unknown>): Promise<TreeAdvance> {
  const log = safeLog(settings);
  try {
    const own = await settings.ports.ownRewriteOf(digRunId);
    if (own === null) return await addedPathUpdate(settings, digRunId, lease, alongside);
    if (!finishedState(own.entry.state)) {
      // A failed rewrite leaves the path as it was and starts no climb: the dig has ended too.
      if (own.entry.state === "FAILED") await settings.ports.tree.markDigSettled(digRunId);
      return "NOTHING";
    }
    const rewriteId = own.entry.rewrite_id ?? null;
    const outcome = own.text === null || rewriteId === null ? "NOTHING" : await advanceFrom(settings, digRunId, own.entry, own.text, rewriteId, lease);
    const askLater = await asksLeftBeside(alongside);
    // 0153: nothing more will be bought for this dig, so the test site's estimate stops holding it. An unwritten mark only keeps the hour's
    // hold, which is what a failed set of suggestions still to be asked again needs: it stays unwritten until the last ask.
    if (outcome !== "LEFT" && !askLater) await settings.ports.tree.markDigSettled(digRunId);
    return outcome;
  } catch (error) {
    log("PATH_CLIMB_NOT_RECORDED", { runId: digRunId, code: codeOf(error) });
    return "LEFT";
  }
}

/**
 * V4 start step, Task 55e: THE HOOK once a run's story is written (index.ts's after-settle branch, through the path rewrite's settings). A
 * run that gets a story writes no rewrite (a first debate, or a dig under the main question), so only the added path is asked: a dig under
 * the main question of a path debate updates the main answer; anything else does nothing. Held in the shared in-flight set, so the sweep
 * never writes the same update beside it (paid twice). Never rejects; logs codes and ids only.
 * `alongside` is the run's first-debate suggestions, asked beside this update (path-rewrite.ts `suggestAndUpdateAfterStory`): the dig
 * is marked settled only once they are in, because that mark says nothing more is bought for it. Absent: nothing beside.
 */
export async function advanceAfterStory(settings: TreeUpdateSettings, runId: string, lease: StepLease = BARE_STEP,
  alongside?: Promise<unknown>): Promise<TreeAdvance> {
  const release = settings.inFlight === undefined ? () => undefined : settings.inFlight.begin(runId);
  if (release === null) return "LEFT";
  try {
    return await addedPathUpdate(settings, runId, lease, alongside);
  } catch (error) {
    safeLog(settings)("MAIN_ANSWER_ADDED_PATH_NOT_RECORDED", { runId, code: codeOf(error) });
    return "LEFT";
  } finally {
    release();
  }
}

/**
 * V4 start step, Task 55e (spec §4.4): a dig under the main question of a path debate added a first-level path, and the main answer
 * updates as for any first-level change, written by the same Overall-view writer and paid by the dig. Its trigger is the dig itself
 * (PATH_ADDED, the dig's run id), so a resume, the sweep or a second copy finds the one version and buys nothing. NOTHING for anything
 * else (a first debate, an R22 dig under the question, a dig whose paths are still argued): the sweep may ask again.
 */
async function addedPathUpdate(settings: TreeUpdateSettings, digRunId: string, lease: StepLease, alongside?: Promise<unknown>): Promise<TreeAdvance> {
  const added = settings.ports.addedPathOf === undefined ? null : await settings.ports.addedPathOf(digRunId, null);
  if (added === null) return "NOTHING";
  const outcome = await updateMainAnswer(settings, { digRunId, rootRunId: added.rootRunId, positionRef: added.positionRef, free: added.free,
    cause: Object.freeze({ kind: "PATH_ADDED" as const, id: digRunId }), lease, dug: { runId: digRunId, pathId: null },
    ...(added.card === undefined ? {} : { card: added.card }) });
  // What runs beside the update is bought for this dig too; the mark below waits for it.
  const askLater = await asksLeftBeside(alongside);
  // 0153: nothing more will be bought for this dig's answer update.
  if (outcome !== "LEFT" && !askLater) await settings.ports.tree.markDigSettled(digRunId);
  return outcome;
}

/** Whether what ran beside left a failed set of suggestions to ask again later (`OwedSuggestions` with a time). Never rejects. */
async function asksLeftBeside(alongside: Promise<unknown> | undefined): Promise<boolean> {
  const left = await alongside?.then((value) => owedSuggestionsOf(value), () => null);
  return typeof left?.nextAskAt === "number";
}

async function advanceFrom(settings: TreeUpdateSettings, digRunId: string, entry: PathRewriteEntry, text: Readonly<{ line: string; summary: string; fate: StoryFate }>,
  rewriteId: string, lease: StepLease): Promise<TreeAdvance> {
  const start: ClimbStart = Object.freeze({ digRunId, debateRunId: entry.parent_run_id, positionRef: entry.position_ref,
    cause: Object.freeze({ kind: "PATH_REWRITE" as const, id: rewriteId }), step: 1 });
  const changed = await rewriteChanged(settings, entry, text, lease);
  if (changed === null) return "LEFT";
  if (!changed) {
    safeLog(settings)("PATH_CLIMB_NOT_CHANGED", { runId: digRunId, level: 0 });
    return "STOPPED";
  }
  return climbFrom(settings, start, lease);
}

/** Whether the dig's own rewrite really changed its path: its text against the line's newest text before its turn. Null: unread. */
async function rewriteChanged(settings: TreeUpdateSettings, entry: PathRewriteEntry, after: Readonly<{ line: string; summary: string; fate: StoryFate }>,
  lease: StepLease): Promise<boolean | null> {
  const ports = settings.ports;
  const line = await ports.tree.readLine(entry.parent_run_id);
  if (line === null) return null;
  const read = ports.ownPageLineOf === undefined ? line : await ports.ownPageLineOf(entry.parent_run_id, line);
  const front = pathLineFrontOf(read, entry.position_ref, (candidate) => candidate.source === "PATH_REWRITE"
    && candidate.run_id.toLowerCase() === entry.run_id.toLowerCase());
  if (front === null) return null;
  const before = await ports.parentPathOf({ parentRunId: entry.parent_run_id, positionRef: entry.position_ref,
    baseRewriteId: front.base?.kind === "PATH_REWRITE" ? front.base.id : null, baseUpdateId: front.base?.kind === "PATH_UPDATE" ? front.base.id : null });
  return pathReallyChanged(before, after);
}

/**
 * From a path that really changed: each level above, then the main answer. `start.digRunId` pays, whoever that is; nothing here looks at who
 * asked the first debate. Throws only when the store itself fails; `advanceTree` and the PUBLIC lane's caller catch it.
 */
export async function climbFrom(settings: TreeUpdateSettings, start: ClimbStart, lease: StepLease = BARE_STEP): Promise<TreeAdvance> {
  const log = safeLog(settings);
  const ports = settings.ports;
  const dig = await ports.digOf(start.digRunId);
  if (dig === null) {
    log("PATH_CLIMB_DIG_UNREAD", { runId: start.digRunId });
    return "LEFT";
  }
  let debate = start.debateRunId;
  let positionRef = start.positionRef;
  let cause: ClimbStart["cause"] = start.cause;
  for (let step = start.step; step <= 10; step += 1) {
    const next = await ports.tree.readClimbNext(debate);
    if (next === null) {
      return updateMainAnswer(settings, { digRunId: start.digRunId, rootRunId: debate, positionRef, free: dig.free, cause, lease,
        dug: { runId: debate, pathId: positionRef } });
    }
    if (next.position_ref === null) {
      // V4 start step, Task 55e: a path a dig under the main question added is a first-level path, so its change updates the main answer.
      const added = ports.addedPathOf === undefined ? null : await ports.addedPathOf(debate, positionRef);
      if (added !== null) {
        return updateMainAnswer(settings, { digRunId: start.digRunId, rootRunId: added.rootRunId, positionRef: added.positionRef, free: dig.free,
          cause, lease, dug: { runId: debate, pathId: positionRef } });
      }
      // The debate hangs under the main question: no path above it to rewrite.
      log("PATH_CLIMB_UNDER_THE_QUESTION", { runId: start.digRunId, step });
      return "STOPPED";
    }
    const written: { updateId: string | null } = { updateId: null };
    const level = await writeLevel(settings, { digRunId: start.digRunId, dig, step, below: debate, parentRunId: next.parent_run_id,
      positionRef: next.position_ref, cause, lease }, log, written);
    if (level === "LEFT") return "LEFT";
    if (level === "STOPPED") return "STOPPED";
    cause = Object.freeze({ kind: "PATH_UPDATE" as const, id: written.updateId ?? pathUpdateIdOf(start.digRunId, step) });
    debate = next.parent_run_id;
    positionRef = next.position_ref;
  }
  log("PATH_CLIMB_TOO_DEEP", { runId: start.digRunId });
  return "STOPPED";
}

type Level = Readonly<{
  digRunId: string; dig: PathRewriteDig; step: number; below: string; parentRunId: string; positionRef: string;
  cause: ClimbStart["cause"] | null; lease: StepLease;
  /** A re-opened dig's round (0250): written from the version its owner sent, not from the dig's own stored paths. */
  round?: RoundOverride;
}>;

/**
 * A round of a re-opened dig (0250), written again on the path's newest text: the dig's own paths as the version its owner sent says them
 * (the writer works from these, the dig's arguments are not run again), the paths' points and sources as they go on the page, and the
 * last touch on the row before it is sealed (the marks of what the person changed, kept only where the text is still theirs).
 */
export type RoundOverride = Readonly<{
  digPaths: readonly PathRewriteDigPath[];
  publicPoints: NonNullable<PathRewriteContent["public_points"]>;
  finish: (content: PathRewriteContent) => PathRewriteContent;
}>;

/**
 * Decision 13: a dig on a public debate writes its own rewrite here, as step 0 of its line (kind PUBLIC_DIG, 0138): the same writer and checker as a level above, the dig itself
 * as "the debate below", sealed under the dig's key. It holds the path until 0137's check settles. The caller reads what its row came out as.
 */
export async function writePublicDigLevel(settings: TreeUpdateSettings, input: Readonly<{ digRunId: string; dig: PathRewriteDig; lease?: StepLease }>):
  Promise<"CHANGED" | "STOPPED" | "LEFT"> {
  return writeLevel(settings, { digRunId: input.digRunId, dig: input.dig, step: 0, below: input.digRunId, parentRunId: input.dig.parentRunId,
    positionRef: input.dig.positionRef, cause: null, lease: input.lease ?? BARE_STEP }, safeLog(settings));
}

/**
 * 0250: the attempt number a re-opened dig's round takes its turn under, apart from 0196's attempts 1 to 3: round r's try t is
 * 102 + 3 x (r - 2) + t (round 2 is 102), so a later round or try always has a higher attempt; a round whose turn ended FAILED is tried
 * again under 0196's next attempt with a turn of its own.
 */
/** 0196's attempts beyond a step's first: two, so a round has at most three tries. */
const ROUND_TRIES_AFTER_THE_FIRST = DIG_STEP_ATTEMPTS.most - 1;
const roundAttemptOf = (round: number, tryNo: number): number => 102 + 3 * (round - 2) + tryNo;
export const roundUpdateIdOf = (digRunId: string, round: number, tryNo = 0): string => pathUpdateIdOf(digRunId, 0, roundAttemptOf(round, tryNo));

/** The row a re-opened dig's round answers: the row the check judged last, opened, with the path's text it was written on. */
export type JudgedRow = Readonly<{
  content: PathRewriteContent; base: PathLineBase | null;
  /** The checker that passed the judged row; null exactly when it was served not checked (`notChecked`, migration 0260). */
  writerLineage: Readonly<Record<string, unknown>>; checkerLineage: Readonly<Record<string, unknown>> | null; rounds: number; artifactRefs: readonly string[];
  /** The judged row's mark, its code, when it was served with no check; the round's row written from it keeps it. Null: checked. */
  notChecked: string | null;
}>;

/**
 * 0250: A ROUND OF A RE-OPENED DIG, its new turn at the end of its path's line. When the path's newest text is still the one the judged row
 * was written on, the row is the judged row with the owner's version in it, as they sent it, and no AI is asked. When the path moved
 * meanwhile, the dig's change to it is written again on the newest text, as a late dig's is, from the version its owner sent (`round`):
 * the writer and checker of the dig's own rewrite, on the dig's own seams. Either way the one check then judges the row as it stands.
 * CHANGED or STOPPED: the row is there (what it came out as); LEFT: the sweep's.
 */
export async function writePublicDigRound(settings: TreeUpdateSettings, input: Readonly<{
  digRunId: string; dig: PathRewriteDig; round: number;
  /** The version the round is written from; null when it cannot be read: the round's turn then ends FAILED, and the line goes on. */
  version: Readonly<{ judged: JudgedRow; applied: PathRewriteContent; override: RoundOverride }> | null;
  /** How many of 0196's attempts were opened on the dig since this round opened (each a try of the round, by the sweep or the team). */
  retries?: number;
  takeTurn: (updateId: string, tryNo: number) => Promise<string>; lease?: StepLease }>): Promise<"CHANGED" | "STOPPED" | "LEFT"> {
  const log = safeLog(settings);
  const ports = settings.ports;
  const lease = input.lease ?? BARE_STEP;
  const version = input.version;
  const level: Level = Object.freeze({ digRunId: input.digRunId, dig: input.dig, step: 0, below: input.digRunId, parentRunId: input.dig.parentRunId,
    positionRef: input.dig.positionRef, cause: null, lease, ...(version === null ? {} : { round: version.override }) });
  const { updateId, tryNo } = await roundTurnOf(settings, input.digRunId, input.dig.parentRunId, input.round, input.retries ?? 0);
  const taken = await input.takeTurn(updateId, tryNo);
  if (taken !== "TAKEN" && taken !== "ALREADY") {
    log("PATH_CLIMB_TURN_REFUSED", { runId: input.digRunId, step: 0, round: input.round, outcome: taken });
    return "STOPPED";
  }
  for (let tries = 0; tries < 3; tries += 1) {
    const turn = await frontOf(settings, updateId, input.digRunId, log);
    if (turn === null) return "LEFT";
    if (turn.state === "DONE") return levelOutcome(ports, level, updateId, log);
    const base: PathLineBase | null = turn.base_kind === null || turn.base_id === null ? null : Object.freeze({ kind: turn.base_kind, id: turn.base_id });
    const judged = version?.judged ?? null;
    const sameBase = judged !== null && ((base === null && judged.base === null) || (base !== null && judged.base !== null
      && base.kind === judged.base.kind && base.id.toLowerCase() === judged.base.id.toLowerCase()));
    let record: PathUpdateRecord | Delayed;
    if (version === null) {
      // Nothing to write from: the turn ends FAILED, so it holds nothing, and the dig stays private.
      const parent = await ports.parentPathOf({ parentRunId: level.parentRunId, positionRef: level.positionRef,
        baseRewriteId: base?.kind === "PATH_REWRITE" ? base.id : null, baseUpdateId: base?.kind === "PATH_UPDATE" ? base.id : null }).catch(() => null);
      record = failedLevel(updateId, base, parent?.fate ?? "SET_ASIDE", "DIG_ROUND_UNREAD", null);
    } else if (sameBase) {
      const parent = await ports.parentPathOf({ parentRunId: level.parentRunId, positionRef: level.positionRef,
        baseRewriteId: base?.kind === "PATH_REWRITE" ? base.id : null, baseUpdateId: base?.kind === "PATH_UPDATE" ? base.id : null });
      const text = version.applied.text;
      // A judged row served not checked stays so: no AI checked the text this round is made of either (the one check still judges it).
      const notChecked = judged!.notChecked;
      record = Object.freeze({ updateId, basedOn: base, outcome: notChecked === null ? "READY" as const : "READY_WITH_RESERVATION" as const, failureCode: null,
        changed: levelReallyChanged(parent, { line: text.line, summary: text.summary, fate: text.fate }), fateBefore: parent.fate, fateAfter: text.fate,
        writerLineage: judged!.writerLineage, checkerLineage: notChecked === null ? judged!.checkerLineage : null, rounds: judged!.rounds, artifactRefs: judged!.artifactRefs,
        // The words of the round before, written from what was read then.
        content: await ports.sealUpdate(input.digRunId, updateId, notChecked === null ? version.applied
          : Object.freeze({ ...version.applied, not_checked: true as const, not_checked_code: notChecked }), true),
        notChecked });
    } else {
      record = await composeLevel(settings, level, updateId, base, log, () => undefined, FIRST_ATTEMPT, roundAttemptOf(input.round, tryNo));
    }
    if ("delayed" in record) {
      const wait = settings.delays?.failed(input.digRunId, nowOf(settings)) ?? null;
      log("PATH_CLIMB_DELAYED", { runId: input.digRunId, step: 0, round: input.round, failureCode: record.delayed, retryInMs: wait });
      return "LEFT";
    }
    let stored: Awaited<ReturnType<typeof ports.tree.record>>;
    try {
      stored = await ports.tree.record({ ...record, settingsVersion: settings.settingsVersionOf?.(input.digRunId) ?? null });
    } catch (error) {
      // The round was settled meanwhile with no row of its own, and migration 0250's trigger closed its turn FAILED first: the row this
      // write meant is not written, and the round goes on from that closed turn.
      if ((error as { code?: unknown }).code !== "23505") throw error;
      log("PATH_CLIMB_ROUND_CLOSED", { runId: input.digRunId, step: 0, round: input.round, code: "23505" });
      return "STOPPED";
    }
    log("PATH_CLIMB_STORED", { runId: input.digRunId, step: 0, round: input.round, outcome: record.outcome, changed: record.changed, failureCode: record.failureCode, stored });
    if (stored === "BASE_MOVED" || stored === "WAIT_TURN") continue;
    if (stored === "RECORDED" || stored === "ALREADY") {
      settings.delays?.cleared(input.digRunId);
      return stored === "RECORDED" ? (record.changed === true ? "CHANGED" : "STOPPED") : levelOutcome(ports, level, updateId, log);
    }
    return "STOPPED";
  }
  log("PATH_CLIMB_BASE_KEPT_MOVING", { runId: input.digRunId, step: 0, round: input.round });
  return "LEFT";
}

/**
 * 0250: which turn a round is, as `levelTurnOf` for a first round: the round's newest turn, unless it ended FAILED under an earlier try than
 * the attempts opened since allow, when the round takes the next try's turn (at the end of the line).
 */
async function roundTurnOf(settings: TreeUpdateSettings, digRunId: string, parentRunId: string, round: number, retries: number):
  Promise<Readonly<{ updateId: string; tryNo: number }>> {
  const tries = Array.from({ length: Math.min(retries, ROUND_TRIES_AFTER_THE_FIRST) + 1 }, (_, tryNo) => Object.freeze({ tryNo, updateId: roundUpdateIdOf(digRunId, round, tryNo) }));
  if (tries.length === 1) return tries[0]!;
  const mine = ((await settings.ports.tree.readLine(parentRunId)) ?? []).filter((entry) => entry.source === "PATH_UPDATE" && entry.entry_id !== null
    && tries.some((one) => one.updateId === entry.entry_id!.toLowerCase()));
  const newest = mine.at(-1);
  const newestTry = newest === undefined ? undefined : tries.find((one) => one.updateId === newest.entry_id!.toLowerCase());
  if (newest === undefined || newestTry === undefined) return tries[0]!;
  return newest.state === "FAILED" && newestTry.tryNo < retries ? tries[newestTry.tryNo + 1]! : newestTry;
}

/**
 * 0196: which turn this level is: the dig's newest turn at this step, unless it ended FAILED under an earlier attempt than the current
 * one, when the current attempt takes a turn of its own (at the end of the line). No turn yet: the current attempt's.
 */
async function levelTurnOf(settings: TreeUpdateSettings, level: Level, current: number): Promise<Readonly<{ updateId: string; attempt: number }>> {
  const most = settings.stepAttemptsMost ?? DIG_STEP_ATTEMPTS.most;
  const ids = attemptNumbers(most, most).map((attempt) => Object.freeze({ attempt, updateId: pathUpdateIdOf(level.digRunId, level.step, attempt) }));
  if (current === 1) return ids[0]!;
  const mine = ((await settings.ports.tree.readLine(level.parentRunId)) ?? []).filter((entry) => entry.source === "PATH_UPDATE" && entry.entry_id !== null
    && ids.some((id) => id.updateId === entry.entry_id!.toLowerCase()));
  const newest = mine.at(-1);
  const newestId = newest === undefined ? undefined : ids.find((id) => id.updateId === newest.entry_id!.toLowerCase());
  if (newest === undefined || newestId === undefined) return ids[current - 1] ?? ids[0]!;
  return newest.state === "FAILED" && newestId.attempt < current ? ids[current - 1]! : newestId;
}

/** One level: its turn, the wait for the front, its row. CHANGED: go on; STOPPED: it came out unchanged or failed; LEFT: the sweep's. */
async function writeLevel(settings: TreeUpdateSettings, level: Level, log: Log, written?: { updateId: string | null }): Promise<"CHANGED" | "STOPPED" | "LEFT"> {
  const ports = settings.ports;
  const current = await attemptOf(settings, level.digRunId);
  const { updateId, attempt } = await levelTurnOf(settings, level, current.attempt);
  if (written !== undefined) written.updateId = updateId;
  const taken = await ports.tree.takeTurn({ updateId, runId: level.digRunId, parentRunId: level.parentRunId, positionRef: level.positionRef,
    kind: level.cause === null ? "PUBLIC_DIG" : "CLIMB", climbStep: level.step, causeKind: level.cause === null ? "DIG_SETTLED" : level.cause.kind satisfies PathUpdateCauseKind,
    causeId: level.cause?.id ?? null, ...(attempt === 1 ? {} : { attempt }) });
  if (taken !== "TAKEN" && taken !== "ALREADY") {
    log("PATH_CLIMB_TURN_REFUSED", { runId: level.digRunId, step: level.step, outcome: taken });
    return "STOPPED";
  }
  for (let tries = 0; tries < 3; tries += 1) {
    const turn = await frontOf(settings, updateId, level.digRunId, log);
    if (turn === null) return "LEFT";
    if (turn.state === "DONE") return levelOutcome(ports, level, updateId, log);
    const base: PathLineBase | null = turn.base_kind === null || turn.base_id === null ? null : Object.freeze({ kind: turn.base_kind, id: turn.base_id });
    const wrote: { level: ClimbLevelWritten | null } = { level: null };
    const composed = await composeLevel(settings, level, updateId, base, log, (levelWritten) => { wrote.level = levelWritten; }, current, attempt);
    if ("delayed" in composed) {
      // Nothing stored: the turn stays taken, the dig is delayed, and a sweep tries it again from here after its wait.
      const wait = settings.delays?.failed(level.digRunId, nowOf(settings)) ?? null;
      log("PATH_CLIMB_DELAYED", { runId: level.digRunId, step: level.step, failureCode: composed.delayed, retryInMs: wait });
      return "LEFT";
    }
    const record = composed;
    // Task 57p: the level notes the version the dig's calls were charged under.
    const stored = await ports.tree.record({ ...record, settingsVersion: settings.settingsVersionOf?.(level.digRunId) ?? null });
    log("PATH_CLIMB_STORED", { runId: level.digRunId, step: level.step, outcome: record.outcome, changed: record.changed,
      failureCode: record.failureCode, stored });
    if (stored === "BASE_MOVED" || stored === "WAIT_TURN") continue;
    if (stored === "RECORDED" || stored === "ALREADY") {
      settings.delays?.cleared(level.digRunId);
      const outcome = stored === "RECORDED" ? (record.changed === true ? "CHANGED" as const : "STOPPED" as const) : await levelOutcome(ports, level, updateId, log);
      await settings.afterLevel?.(Object.freeze({ digRunId: level.digRunId, parentRunId: level.parentRunId, positionRef: level.positionRef, updateId, outcome }),
        stored === "RECORDED" && outcome === "CHANGED" ? wrote.level : null);
      return outcome;
    }
    return "STOPPED";
  }
  log("PATH_CLIMB_BASE_KEPT_MOVING", { runId: level.digRunId, step: level.step });
  return "LEFT";
}

/** A level already written (a resume, a second copy): what its row says. */
async function levelOutcome(ports: TreeUpdatePorts, level: Level, updateId: string, log: Log): Promise<"CHANGED" | "STOPPED" | "LEFT"> {
  const entry = (await ports.tree.readLine(level.parentRunId))?.find((candidate: PathLineEntry) => candidate.source === "PATH_UPDATE"
    && candidate.entry_id?.toLowerCase() === updateId.toLowerCase());
  if (entry === undefined) {
    log("PATH_CLIMB_ROW_UNREAD", { runId: level.digRunId, step: level.step });
    return "LEFT";
  }
  return entry.changed === true ? "CHANGED" : "STOPPED";
}

async function frontOf(settings: TreeUpdateSettings, updateId: string, digRunId: string, log: Log): Promise<PathUpdateTurnRead | null> {
  const wait = settings.wait ?? DEFAULT_WAIT;
  const sleep = settings.wait?.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const started = Date.now();
  let asked = false;
  for (let waited = 0; ; waited += wait.pollMs) {
    const turn = await settings.ports.tree.readTurn(updateId);
    if (turn === null) {
      log("PATH_CLIMB_NO_TURN", { runId: digRunId, updateId });
      return null;
    }
    if (turn.state !== "WAITING") return turn;
    if (!asked && settings.endTurnsLeftOpen !== undefined) {
      asked = true;
      await settings.endTurnsLeftOpen(turn.parent_run_id, turn.position_ref);
      continue;
    }
    if (waited >= wait.maxWaitMs || Date.now() - started >= wait.maxWaitMs) {
      log("PATH_CLIMB_LEFT_TO_SWEEP", { runId: digRunId, updateId, waitingFor: turn.waiting_for });
      return null;
    }
    await sleep(wait.pollMs);
  }
}

const nowOf = (settings: TreeUpdateSettings): number => (settings.now ?? (() => new Date()))().getTime();

/** A level or a version kept for a later try: nothing is stored, and `delayed` says why. */
type Delayed = Readonly<{ delayed: string }>;

/**
 * Whether a failure is kept for a later try (DELAY) or stored as final (FINAL): only one of ours that a later try may get past, and
 * only until `giveUpMs` has passed since `since` (ms). A final failure of ours is logged as needing a person; a money stop is not.
 */
function delayOrFinal(settings: TreeUpdateSettings, failureCode: string, since: number, log: Log, detail: Record<string, unknown>): "DELAY" | "FINAL" {
  return failureIsDelayed(failureCode, since, nowOf(settings), settings.giveUpMs ?? DIG_RESULT_RETRY.giveUpMs, log, detail) ? "DELAY" : "FINAL";
}

/** When the dig's turn at this level was taken (ms): the clock that makes a failure on our side final. Now when it cannot be read. */
async function turnTakenAt(settings: TreeUpdateSettings, level: Level, updateId: string): Promise<number> {
  const entry = ((await settings.ports.tree.readLine(level.parentRunId).catch(() => null)) ?? []).find((candidate) => candidate.source === "PATH_UPDATE"
    && candidate.entry_id?.toLowerCase() === updateId.toLowerCase());
  const taken = entry === undefined ? Number.NaN : Date.parse(entry.taken_at);
  const since = Number.isFinite(taken) ? taken : settings.delays?.since(level.digRunId) ?? nowOf(settings);
  const floor = await settings.ports.clockFloorOf?.(level.digRunId).catch(() => null) ?? null;
  return floor === null ? since : Math.max(since, floor);
}

/** This try's subject for a step, and the book of every call its earlier tries got answered. */
async function tryOf(ports: TreeUpdatePorts, runId: string, base: string, lease: StepLease, before: readonly string[] = []): Promise<Readonly<{ subject: string; book: ReplayBook | null }>> {
  const earlier = ports.trySubjectsOf === undefined ? [] : await lease(() => ports.trySubjectsOf!(runId, base));
  const subject = trySubjectOf(base, earlier);
  // 0196: an earlier attempt's calls of the same step (its own subjects) are in the book too, so a draft it wrote and nobody could
  // check is checked again, never written again, while the line's text it was written on is the same.
  const previous = ports.trySubjectsOf === undefined ? [] : (await Promise.all(before.map((other) => lease(() => ports.trySubjectsOf!(runId, other))))).flat();
  const read = [...previous, ...earlier];
  const book = ports.replayBookOf === undefined ? null : await lease(() => ports.replayBookOf!(runId, read.length === 0 ? base : read));
  return Object.freeze({ subject, book });
}

/**
 * Whether a reply given under another release's AI instructions stood in this step (./run-replay.ts): it answers although what is asked now differs, so it
 * may hold words of a text this step's own reading was not given. A reply taken again under the same instructions answers only the very same words.
 */
const wordsReused = (book: ReplayBook | null): boolean => book !== null && book.stood > 0;

/** A level that ends with nothing to read: no text, and its turn no longer holds the path. */
export function failedLevel(updateId: string, base: PathLineBase | null, fateBefore: StoryFate, failureCode: string, written: PathRewriteWritten | null): PathUpdateRecord {
  const rounds = written?.rounds ?? [];
  const last = rounds.at(-1);
  return Object.freeze({
    updateId, basedOn: base, outcome: "FAILED" as const, failureCode, changed: null, fateBefore, fateAfter: null,
    writerLineage: last === undefined ? null : lineageRecord(last.writer.lineage),
    checkerLineage: last === undefined || last.checker === null ? null : lineageRecord(last.checker.lineage),
    rounds: rounds.length,
    artifactRefs: Object.freeze(rounds.flatMap((round) => [round.writer.artifactRef, ...(round.checker === null ? [] : [round.checker.artifactRef])])),
    content: null
  });
}

/** The row whose text a level is written on: the newest before its turn, among those the words may be read from (`ownPageLineOf`). */
async function levelTextBaseOf(ports: TreeUpdatePorts, level: Level, updateId: string, base: PathLineBase | null): Promise<PathLineBase | null> {
  if (ports.ownPageLineOf === undefined || base === null) return base;
  const line = await ports.ownPageLineOf(level.parentRunId, (await ports.tree.readLine(level.parentRunId)) ?? []);
  const front = pathLineFrontOf(line, level.positionRef, (entry) => entry.source === "PATH_UPDATE" && entry.entry_id?.toLowerCase() === updateId.toLowerCase());
  if (front === null) throw new TypedDomainError("PATH_REWRITE_SOURCE_UNREAD", "The level's own turn is not on its path's line");
  return front.base;
}

export const pathClimbSubjectOf = (updateId: string): string => `path-climb:${updateId}`;

/**
 * The level's row, or a delay: FAILED when its material cannot be read or every writer failed, unless the failure is ours and may
 * pass on a later try, which keeps the level for the sweep (nothing stored) until its give-up.
 */
async function composeLevel(settings: TreeUpdateSettings, level: Level, updateId: string, base: PathLineBase | null, log: Log,
  onWritten: (written: ClimbLevelWritten) => void, attempt: DigStepAttempt = FIRST_ATTEMPT, levelAttempt = 1): Promise<PathUpdateRecord | Delayed> {
  const ports = settings.ports;
  const runId = level.digRunId;
  const since = await turnTakenAt(settings, level, updateId);
  const keptOr = (record: PathUpdateRecord): PathUpdateRecord | Delayed =>
    record.failureCode !== null && delayOrFinal(settings, record.failureCode, since, log, { runId, step: level.step }) === "DELAY"
      ? Object.freeze({ delayed: record.failureCode }) : record;
  let parent: PathRewriteParentPath;
  try {
    // The words it starts from; the row itself names `base`, the newest of the whole line.
    const text = await levelTextBaseOf(ports, level, updateId, base);
    parent = await ports.parentPathOf({ parentRunId: level.parentRunId, positionRef: level.positionRef,
      baseRewriteId: text?.kind === "PATH_REWRITE" ? text.id : null, baseUpdateId: text?.kind === "PATH_UPDATE" ? text.id : null });
  } catch (error) {
    log("PATH_CLIMB_PARENT_UNREAD", { runId, step: level.step, code: codeOf(error) });
    return keptOr(failedLevel(updateId, base, "SET_ASIDE", "PATH_REWRITE_PARENT_UNREAD", null));
  }
  const failed = (code: string, written: PathRewriteWritten | null = null) => keptOr(failedLevel(updateId, base, parent.fate, code, written));
  try {
    const child = await ports.childOf(level.below);
    // Not stored yet (the dig's own step still saving it, or a stopped runner): a later try reads it. Stored with no path: nothing to write from, for good.
    if (child === null) return failed("PATH_REWRITE_INPUT_UNREAD");
    if (child.digPaths.length === 0) {
      log("PATH_CLIMB_INPUT_EMPTY", { runId, step: level.step });
      return failed("PATH_REWRITE_INPUT_EMPTY");
    }
    // A public dig's own rewrite (step 0, no cause) is the dig's: the v4 writer, told the dig's own question and the point it was started
    // from, says what it settled and left open. A climb's level above is no dig: v3, its material as before.
    const own = level.cause === null;
    const digPaths = level.round?.digPaths ?? child.digPaths;
    const built = await fitRewriteToTokenLine({ question: level.dig.question, parent, picks: child.picks, digPaths,
      ...(own ? { version: "v4" as const, dug: dugPointOf({ positionRef: level.positionRef, parent, picks: child.picks }),
        ...(level.dig.digQuestion === undefined ? {} : { digQuestion: level.dig.digQuestion }) } : {}) }, settings.tokenCount, log);
    if (built.kind === "TOO_LARGE") {
      log("PATH_CLIMB_MATERIAL_TOO_LARGE", { runId, step: level.step, bodyBytes: built.bodyBytes });
      return failed("PATH_REWRITE_MATERIAL_TOO_LARGE");
    }
    const roleRefs = rolesOf(settings, attempt);
    // A level written for a dig run on the AIs of one company (its own receipt) is written and checked within that company.
    // A writer or checker the Owner chose for a later attempt gives way to the company's seats there, as a chosen role that does not
    // resolve gives way to the configured one: the stored row's writer and checker lineage names who really wrote and checked.
    const seats = await checkedStepSeatsOf(settings.roles, runId, level.dig.free, roleRefs.writerRoleRef, roleRefs.checkerRoleRef);
    const { writer } = seats;
    if (writer === null || seats.checker === null) return failed("PATH_REWRITE_ROLE_UNAVAILABLE");
    // A round of a re-opened dig (0250) is written from another version: no earlier attempt's calls are its own.
    const earlierAttempts = level.round !== undefined ? [] : attemptNumbers(levelAttempt - 1, settings.stepAttemptsMost).filter((other) => other < levelAttempt)
      .map((other) => pathClimbSubjectOf(pathUpdateIdOf(runId, level.step, other)));
    const { subject, book } = await tryOf(ports, runId, pathClimbSubjectOf(updateId), level.lease, earlierAttempts);
    const resumed = seats.resumedFrom(book);
    const checker = resumed.checker ?? seats.checker;
    const send = (maker: StoryRoleMaker, request: ProviderCallRequest): Promise<ProviderCallResult> => {
      const gateway = book === null ? maker.provider : replayingGateway(book, maker.provider, undefined, false, ports.waiveCalls, undefined, ports.failedLevelTriesStay);
      return level.lease(() => gateway.call(request));
    };
    const question = level.dig.question;
    const written = await writePathRewrite({
      runId, subjectItemId: subject, contractHash: settings.contractHash ?? engineContractHash(), family: "PATH_CLIMB",
      maxRounds: level.dig.free ? PATH_REWRITE_POLICY.freeMaxRounds : PATH_REWRITE_POLICY.maxRounds,
      ...(own ? { version: "v4" as const } : {}),
      writer, checker, backupCandidates: seats.backupCandidates, backupMakers: seats.backupMakers, ...resumed.oneCompany,
      material: built.material, send, guard: pathRewriteGuard,
      writerLanguageCheck: replyLanguageCheckFor(question.line, question.language, own ? PATH_REWRITE_V4_PROSE : PATH_REWRITE_PROSE),
      checkerLanguageCheck: replyLanguageCheckFor(question.line, question.language, PATH_REWRITE_CHECKER_PROSE),
      // A public dig's own rewrite whose checker the 100K line kept from ever being asked is served not checked (migration 0260 marks its
      // row and its sealed text); the publication check still runs on it before anything reaches the page. A climb's level never is.
      ...(own && settings.ownRewriteNotChecked === true ? { notCheckedWhen: storyCheckNeverAsked } : {}),
      log: (event, detail) => log(event, { runId, step: level.step, ...detail })
    }).finally(seats.over);
    const outcome = written.outcome;
    if (outcome.outcome === "FAILED") {
      log("PATH_CLIMB_LOOP_FAILED", { runId, step: level.step, failureCode: outcome.failureCode, cause: outcome.cause });
      return failed(pathRewriteFailureCode(outcome.failureCode), written);
    }
    // Served not checked: the row names no checker and carries the line's code, the sealed text says so for the page, and the team is
    // alarmed. Nothing more is asked or charged, and the row is written, so it is never delayed or tried again for this.
    const notChecked = own && outcome.notChecked === true ? notCheckedCodeOf(outcome.laterFailure?.cause) : null;
    if (notChecked !== null) {
      log(PUBLIC_DIG_REWRITE_NOT_CHECKED, { runId, step: level.step, servedRound: outcome.servedRound, cause: notChecked });
      teamAlarm(PUBLIC_DIG_REWRITE_NOT_CHECKED, { code: notChecked, runId, updateId, servedRound: outcome.servedRound });
    }
    const served = written.rounds.find((round) => round.round === outcome.servedRound)!;
    // A v4 part the checker's reservation names was passed by no checker: it is left out.
    const body = own ? servedPathRewriteBody(outcome) : outcome.body;
    // Decision 13: a public dig's own rewrite also seals its paths' points: what goes on the page beside it, for a later dig to read; and beside
    // them the sources they cite, so each code in their words names a listed page.
    const drafted: PathRewriteContent = level.cause !== null ? contentOf(body, built.pointIds, built.digPathRefs)
      : Object.freeze({ ...contentOf(body, built.pointIds, built.digPathRefs, { result: resultOfRewrite(parent, body),
        basis: basisOf(body, built.pointIds, sourcedPointIdsOf(parent, digPaths)) }),
        // A round of a re-opened dig keeps the points and sources of the version its owner sent (0250).
        public_points: level.round?.publicPoints ?? publicPointsOf(child.digPaths, await publicSourcesOf(ports, level.lease, level.below, child.digPaths,
          (event, detail) => log(event, { runId, step: level.step, ...detail })),
        await publicCheckedOf(ports, level.lease, level.below, level.dig.free, child.digPaths, (event, detail) => log(event, { runId, step: level.step, ...detail }))),
        ...(notChecked === null ? {} : { not_checked: true as const, not_checked_code: notChecked }) });
    const content = level.round?.finish(drafted) ?? drafted;
    const sealed = await ports.sealUpdate(runId, updateId, content, level.round !== undefined || wordsReused(book));
    onWritten(Object.freeze({ step: level.step, workItemId: subject, free: level.dig.free, question, line: body.line, points: parent.points,
      whatChanged: content.what_changed, writer, send, log: (event: string, detail: Record<string, unknown>) => log(event, { runId, step: level.step, ...detail }) }));
    return Object.freeze({
      updateId, basedOn: base, outcome: outcome.outcome, failureCode: null,
      changed: levelReallyChanged(parent, { line: body.line, summary: body.summary, fate: body.fate }),
      fateBefore: parent.fate, fateAfter: body.fate,
      writerLineage: lineageRecord(served.writer.lineage),
      checkerLineage: served.checker === null ? null : lineageRecord(served.checker.lineage),
      rounds: written.rounds.length,
      artifactRefs: Object.freeze(written.rounds.flatMap((round) => [round.writer.artifactRef, ...(round.checker === null ? [] : [round.checker.artifactRef])])),
      content: sealed,
      notChecked
    });
  } catch (error) {
    log("PATH_CLIMB_COMPOSE_FAILED", { runId, step: level.step, code: codeOf(error) });
    return failed("PATH_REWRITE_UNEXPECTED_ERROR");
  }
}

/** The log line and team alarm of a public dig's own rewrite served with no check, because the 100K line kept its checker from being asked. */
export const PUBLIC_DIG_REWRITE_NOT_CHECKED = "PUBLIC_DIG_REWRITE_NOT_CHECKED" as const;


/**
 * The sources a public dig's own paths cite. A read that fails costs the dig nothing but the list: its rewrite is written and paid for, so it is
 * stored without one (the page then shows the points as before) and the failure is logged.
 */
export async function publicSourcesOf(ports: Pick<TreeUpdatePorts, "digSourcesOf">, lease: StepLease, digRunId: string, digPaths: readonly PathRewriteDigPath[],
  log: Log): Promise<ReadonlyMap<string, readonly PublicDigSource[]> | null> {
  if (ports.digSourcesOf === undefined) return null;
  try {
    return await lease(() => ports.digSourcesOf!(digRunId, digPaths));
  } catch (error) {
    log("PATH_CLIMB_DIG_SOURCES_UNREAD", { code: codeOf(error) });
    return null;
  }
}

/**
 * The checked points of a public dig's own paths. A read that fails costs the row only its marks: the points and their sources still go on
 * the page, unmarked, and the failure is logged.
 */
export async function publicCheckedOf(ports: Pick<TreeUpdatePorts, "digCheckedOf">, lease: StepLease, digRunId: string, free: boolean,
  digPaths: readonly PathRewriteDigPath[], log: Log): Promise<ReadonlyMap<string, readonly PublicDigCheckedPoint[]> | null> {
  if (ports.digCheckedOf === undefined) return null;
  try {
    return await lease(() => ports.digCheckedOf!(digRunId, free, digPaths));
  } catch (error) {
    log("PATH_CLIMB_DIG_CHECKED_UNREAD", { code: codeOf(error) });
    return null;
  }
}

/**
 * A public dig's paths as its row seals them for the page: each path's points, the sources they cite when there are any, and its checked
 * points when there are any: only those whose own page is listed beside the path and cites the point (`publicDigCheckedPoints`), so a
 * mark always shows the page it was checked against.
 */
export function publicPointsOf(digPaths: readonly PathRewriteDigPath[], sources: ReadonlyMap<string, readonly PublicDigSource[]> | null,
  checked: ReadonlyMap<string, readonly PublicDigCheckedPoint[]> | null = null): NonNullable<PathRewriteContent["public_points"]> {
  return Object.freeze(digPaths.map((path) => {
    const listed = sources?.get(path.positionRef) ?? [];
    const marked = publicDigCheckedPoints({ points: path.points, sources: listed, checked: checked?.get(path.positionRef) }, undefined);
    return Object.freeze({ position_ref: path.positionRef, points: Object.freeze(path.points), ...(listed.length === 0 ? {} : { sources: listed }),
      ...(marked.length === 0 ? {} : { checked: Object.freeze(marked) }) });
  }));
}

/* ----------------------------------------------------------------- the main answer */

export const mainAnswerSubjectOf = (updateId: string): string => `main-answer-update:${updateId}`;
const mainFailureCode = (storyCode: string): string =>
  investigationReportFailureCode(storyCode).replace(/^INVESTIGATION_REPORT_/u, "MAIN_ANSWER_");

/** One root's updates, one after another in this process: a second written on an answer that just moved would be paid for nothing. */
const ROOT_LINES = new Map<string, Promise<unknown>>();
function inRootLine<T>(rootRunId: string, work: () => Promise<T>): Promise<T> {
  const key = rootRunId.toLowerCase();
  const running = (ROOT_LINES.get(key) ?? Promise.resolve()).then(work, work);
  const settled = running.catch(() => undefined).finally(() => { if (ROOT_LINES.get(key) === settled) ROOT_LINES.delete(key); });
  ROOT_LINES.set(key, settled);
  return running;
}

type AnswerUpdate = Readonly<{
  digRunId: string; rootRunId: string; positionRef: string; free: boolean; cause: Readonly<{ kind: MainAnswerTriggerKind; id: string }>; lease: StepLease;
  /** PATH_ADDED: the card the dig was started from, when read. */
  card?: AddedPath["card"];
  /** The path that changed, by the run it was argued in: what an answer written again whole is told by. */
  dug: DugPath;
}>;

/** The kinds of card under the main question, in the plain words the update's writer reads. */
const cardKindOf = (place: string): string => place === "w" ? "what would change the answer"
  : place.startsWith("o:") ? "an objection still standing against the answer" : "a path left out before the debate started";
/** The page's name for what made a version: 0138's PATH_UPDATE (a climb's level) is CHILD_PATH; the other two keep theirs. */
const contentTriggerOf = (kind: MainAnswerTriggerKind): MainAnswerContent["trigger"] => kind === "PATH_UPDATE" ? "CHILD_PATH" : kind;

/** What a version ends with when its end game could not be kept with it (Task 4's two refusals, which leave nothing written). */
const MAIN_ANSWER_NOT_KEPT = "MAIN_ANSWER_NOT_KEPT" as const;
const PARTS_NOT_KEPT: ReadonlySet<string> = new Set(["END_GAME_PART_TOO_LARGE", "END_GAME_PARTS_NOT_KEPT"]);

async function updateMainAnswer(settings: TreeUpdateSettings, update: AnswerUpdate): Promise<TreeAdvance> {
  return inRootLine(update.rootRunId, async () => {
    const log = safeLog(settings);
    const ports = settings.ports;
    const trigger = update.cause.kind satisfies MainAnswerTriggerKind;
    // 0196: each attempt's version names its own trigger; any finished one of them is the dig's, and a FAILED one is history.
    const current = await attemptOf(settings, update.digRunId);
    const triggers = attemptNumbers(current.attempt, settings.stepAttemptsMost).map((attempt) => mainAnswerTriggerOf(update.cause.id, attempt));
    const triggerId = triggers.at(-1)!;
    const updateId = mainAnswerUpdateIdOf(update.rootRunId, trigger, triggerId);
    // A rebuild on a newer version is written once more; a third version arriving meanwhile is left to the sweep.
    for (let tries = 0; tries < 3; tries += 1) {
      const versions = await ports.tree.readMainAnswers(update.rootRunId);
      if (versions === null) {
        log("MAIN_ANSWER_NOT_LIVE", { runId: update.digRunId });
        return "STOPPED";
      }
      const mine = versions.filter((row) => row.trigger_kind === trigger && triggers.includes(row.trigger_id.toLowerCase()));
      if (mine.some((row) => finishedState(row.outcome) || row.trigger_id.toLowerCase() === triggerId.toLowerCase())) return "ANSWER_UPDATED";
      const newest = versions.filter((row) => finishedState(row.outcome)).at(-1) ?? null;
      const before = triggers.slice(0, -1).map((earlier) => mainAnswerSubjectOf(mainAnswerUpdateIdOf(update.rootRunId, trigger, earlier)));
      const composed = await composeAnswer(settings, update, updateId, newest, log, current, triggerId, before);
      if ("delayed" in composed) {
        // Nothing stored: the climb is left, so its sweep writes this version later, from what is already paid for.
        const wait = settings.delays?.failed(update.digRunId, nowOf(settings)) ?? null;
        log("MAIN_ANSWER_DELAYED", { runId: update.digRunId, failureCode: composed.delayed, retryInMs: wait });
        return "LEFT";
      }
      const record: MainAnswerUpdateRecord & Readonly<{ endGameParts?: EndGameParts }> = composed;
      if (record.failureCode === null) settings.delays?.cleared(update.digRunId);
      // Task 57p: the version notes the settings its calls were charged under: the dig's, never the root's.
      const store = async (record: MainAnswerUpdateRecord & Readonly<{ endGameParts?: EndGameParts }>) =>
        await ports.tree.recordMainAnswer({ ...record, settingsVersion: settings.settingsVersionOf?.(update.digRunId) ?? null });
      const stored = await store(record).catch((error: unknown) => {
        // An end game that cannot be kept with its version: neither was written, and no other try would keep them. The version ends as failed,
        // so the answer before it stays the one people read and the dig ends.
        const code = codeOf(error);
        if (!PARTS_NOT_KEPT.has(code) || record.outcome === "FAILED") throw error;
        log("MAIN_ANSWER_NOT_KEPT", { runId: update.digRunId, rootRunId: update.rootRunId, code });
        const { endGameParts: _parts, ...rest } = record;
        return store({ ...rest, outcome: "FAILED", failureCode: MAIN_ANSWER_NOT_KEPT, writerLineage: null, checkerLineage: null, content: null });
      });
      log("MAIN_ANSWER_STORED", { runId: update.digRunId, outcome: record.outcome, failureCode: record.failureCode, stored: stored.outcome, version: stored.answerSeq });
      if (stored.outcome === "BASE_MOVED") continue;
      return "ANSWER_UPDATED";
    }
    return "LEFT";
  });
}

/** When what triggered this version was written (ms): the clock that makes its failure on our side final. Now when it cannot be read. */
async function answerCauseAt(settings: TreeUpdateSettings, update: AnswerUpdate): Promise<number> {
  const entry = ((await settings.ports.tree.readLine(update.rootRunId).catch(() => null)) ?? [])
    .find((candidate) => candidate.entry_id?.toLowerCase() === update.cause.id.toLowerCase());
  const at = entry === undefined ? Number.NaN : Date.parse(entry.recorded_at ?? entry.taken_at);
  const since = Number.isFinite(at) ? at : settings.delays?.since(update.digRunId) ?? nowOf(settings);
  const floor = await settings.ports.clockFloorOf?.(update.digRunId).catch(() => null) ?? null;
  return floor === null ? since : Math.max(since, floor);
}

async function composeAnswer(settings: TreeUpdateSettings, update: AnswerUpdate, updateId: string, newest: MainAnswerUpdateRead | null, log: Log,
  attempt: DigStepAttempt = FIRST_ATTEMPT, triggerId: string = update.cause.id, before: readonly string[] = []) {
  const ports = settings.ports;
  const runId = update.digRunId;
  const root = update.rootRunId;
  const payer = await ports.payerOf(runId).catch(() => null);
  const base = { updateId, rootRunId: root, basedOnUpdateId: newest?.update_id ?? null, triggerKind: update.cause.kind satisfies MainAnswerTriggerKind,
    triggerId, triggerRunId: runId, paidByOwnerRef: payer };
  const since = await answerCauseAt(settings, update);
  const ended = async (failureCode: string, rounds: number, artifactRefs: readonly string[]) => Object.freeze({ ...base, outcome: "FAILED" as const, failureCode,
    writerLineage: null, checkerLineage: null, rounds, artifactRefs, spentMicros: await spentOf(ports, runId), content: null });
  const failed = async (failureCode: string, rounds: number, artifactRefs: readonly string[]) =>
    delayOrFinal(settings, failureCode, since, log, { runId, rootRunId: root }) === "DELAY" ? Object.freeze({ delayed: failureCode }) as Delayed
      : ended(failureCode, rounds, artifactRefs);
  let stepOver: () => void = () => undefined;
  try {
    const standing = newest === null || ports.standingAnswerOf === undefined ? newest : await ports.standingAnswerOf(root);
    const earlierSegments = standing === null ? null : await ports.openMainAnswer(root, standing);
    const earlier = standing === null || earlierSegments === null ? null : Object.freeze({ version: standing.answer_seq, segments: earlierSegments });
    const read = await ports.answerInputOf(root, earlier);
    if (read === null) return await failed("MAIN_ANSWER_INPUT_UNREAD", 0, []);
    // The update's own writer is told which dig this version is for: its card ref, and for a dig under the main question that added a path
    // (PATH_ADDED, no rewrite of its own) the card it dug. Counted before the fit, so the material stays under the line with it.
    const addsPath = update.cause.kind === "PATH_ADDED";
    // An end game has a material of its own; the ordinary one is fitted for it only when it is written as an ordinary answer after all.
    const writesEndGame = read.endGame !== null && ports.sealEndGameParts !== undefined;
    const told = writesEndGame ? dugPathOf(read.input, update.dug) : null;
    if (writesEndGame && told === null) {
      // A dig that found no answer on any of its paths settles nothing: no version is written, and its paths are said to have none at the
      // next one. That is an outcome, not a fault: no person is called to it. Any other path the tree does not hold is one.
      const unanswered = addsPath && read.input.first.paths.some((path) => path.added?.runId.toLowerCase() === runId.toLowerCase());
      return unanswered ? await ended(MAIN_ANSWER_INPUT_EMPTY, 0, []) : await failed(MAIN_ANSWER_INPUT_EMPTY, 0, []);
    }
    // An answer written again whole is told by the path that has an answer, under that path's own card; an ordinary update of a debate
    // without an end game names the dig's first path and card, whatever they hold.
    const card = (told === null ? update.card : addsPath ? told.added?.card : undefined) ?? null;
    const dug = card === null ? null : { kind: cardKindOf(card.place), text: card.text };
    const ordinaryDossier = async () => {
      const fitted = await fitDossierToTokenLine(read.input, settings.tokenCount, log, thisDigReserveBytes({ ref: "G1", addsPath, dug }));
      if (fitted.kind !== "TOO_LARGE") return fitted;
      log("MAIN_ANSWER_DOSSIER_TOO_LARGE", { runId, bodyBytes: fitted.bodyBytes });
      return null;
    };
    let dossier = writesEndGame ? null : await ordinaryDossier();
    if (dossier === null && !writesEndGame) return await failed("MAIN_ANSWER_DOSSIER_TOO_LARGE", 0, []);
    const roleRefs = rolesOf(settings, attempt);
    // An update a dig run on the AIs of one company triggers (its own receipt) is written and checked within that company.
    // A writer or checker the Owner chose for a later attempt gives way to the company's seats there, as a chosen role that does not
    // resolve gives way to the configured one: the stored row's writer and checker lineage names who really wrote and checked.
    const seats = await checkedStepSeatsOf(settings.roles, runId, update.free, roleRefs.writerRoleRef, roleRefs.checkerRoleRef);
    stepOver = seats.over;
    const { writer } = seats;
    if (writer === null || seats.checker === null) return await failed("MAIN_ANSWER_ROLE_UNAVAILABLE", 0, []);
    const { subject, book } = await tryOf(ports, runId, mainAnswerSubjectOf(updateId), update.lease, before);
    const { oneCompany, ...resumed } = seats.resumedFrom(book);
    const checker = resumed.checker ?? seats.checker;
    const send = (maker: StoryRoleMaker, request: ProviderCallRequest): Promise<ProviderCallResult> => {
      const gateway = book === null ? maker.provider : replayingGateway(book, maker.provider, undefined, false, ports.waiveCalls);
      return update.lease(() => gateway.call(request));
    };
    // The added path as the material holds it now (its answer so far), measured against the card's words for the result word.
    const addedPath = told ?? read.input.first.paths.find((path) => path.ref === update.positionRef);
    const addedText = addedPath === undefined ? null : addedPath.current ?? { line: addedPath.storyLine, summary: null, fate: addedPath.storyFate };
    const change = { reallyChanged: card !== null && addedText !== null && newPathReallyChanged(card.text, addedText),
      newPathDecided: addedText !== null && isDecisiveFate(addedText.fate) };
    // The page's name of the path, which for one a dig added is its item's: never the tree's "#2".
    const positionRef = told === null ? update.positionRef : told.added?.name ?? told.ref;
    /** What a version seals beside its texts: the path it is told by, what moved, and for a dig that added a path what it gave back. */
    const sealedContent = (segments: readonly string[], body: AnswerUpdateFields, basis: DigResultBasis): MainAnswerContent => {
      const stillOpen = addsPath ? body.still_open : null;
      const settled = addsPath && body.settled.trim() !== "" ? body.settled.trim() : null;
      return Object.freeze({ v: 1 as const, segments: Object.freeze([...segments]), position_ref: positionRef, trigger: contentTriggerOf(update.cause.kind),
        ...(body.moved.trim() === "" ? {} : { moved: body.moved.trim() }),
        // The path a card dig added is new: nothing to compare its text with, so its word rests on what it settled and left open.
        ...(!addsPath ? {} : { dig_result: Object.freeze({ place: card?.place ?? null,
          result: digResultOf({ settled, stillOpen, ...change }), basis,
          ...(settled === null ? {} : { settled }), ...(stillOpen === null ? {} : { still_open: Object.freeze({ ...stillOpen }) }) }) }) });
    };
    // The debate's answer is an end game: the dig writes it again, whole, from the notebook (./end-game-after-dig.ts). What it hands back as
    // ORDINARY goes on below, as for a debate without one.
    if (read.endGame !== null && ports.sealEndGameParts !== undefined && told !== null) {
      const pages = await ports.pagesOf?.(root) ?? { packs: null, pageLinkOf: async () => null };
      const again = await writeEndGameAfterDig({ runId, subjectItemId: subject, contractHash: settings.contractHash ?? engineContractHash(), free: update.free,
        input: read.input, basis: read.endGame, positionRef: told.ref, thisDig: { addsPath, dug }, ...pages, writer, checker,
        writerBackups: { candidates: seats.backupCandidates, makers: seats.backupMakers, ...(oneCompany.backupSameCompany === true ? { sameCompany: true as const } : {}) },
        checkerBackups: oneCompany.checkerBackups ?? { candidates: seats.backupCandidates, makers: seats.backupMakers },
        tokenCount: settings.tokenCount, book, send, log: (event, detail) => log(event, { runId, ...detail }) });
      if (again.kind === "FAILED") return await failed(again.failureCode === MAIN_ANSWER_INPUT_EMPTY ? again.failureCode : mainFailureCode(again.failureCode), 0, []);
      if (again.kind === "WRITTEN") {
        const { written } = again;
        const rounds = written.repaired ? 2 : 1;
        const artifactRefs = Object.freeze([written.writerArtifactRef, ...written.checkerArtifactRefs]);
        // A version names the AI that checked it (0138). With no checker to be had the update waits for one, its writing already paid and kept.
        if (written.checkerLineage === null) return await failed("MAIN_ANSWER_CHECK_UNAVAILABLE", rounds, artifactRefs);
        const content = await ports.sealMainAnswer(root, updateId, sealedContent(endGameSegmentsOf(again.endGame), again.update, again.basis), wordsReused(book));
        return Object.freeze({ ...base, outcome: again.reserved ? "READY_WITH_RESERVATION" as const : "READY" as const, failureCode: null,
          writerLineage: lineageRecord(written.writerLineage), checkerLineage: lineageRecord(written.checkerLineage), rounds, artifactRefs,
          spentMicros: await spentOf(ports, runId), content,
          endGameParts: await ports.sealEndGameParts(root, updateId, { endGame: again.endGame, notebook: again.notebook }) });
      }
    }
    dossier ??= await ordinaryDossier();
    if (dossier === null) return await failed("MAIN_ANSWER_DOSSIER_TOO_LARGE", 0, []);
    const language = read.input.question.language;
    const ref = [...dossier.cardRuns].find(([, digRun]) => digRun.toLowerCase() === runId.toLowerCase())?.[0] ?? null;
    const material = withThisDig(dossier.material, { ref, addsPath, dug });
    const written = await writeOverallAnswer({
      runId, subjectItemId: subject, contractHash: settings.contractHash ?? engineContractHash(), callSiteOf: answerUpdateCallSiteKey, update: true,
      maxRounds: update.free ? INVESTIGATION_REPORT_POLICY.freeMaxRounds : INVESTIGATION_REPORT_POLICY.maxRounds,
      later: read.input.earlier !== null,
      // V4 start step, Task 50c: the root's stated goal (its purpose lines, read with the material); a later version asks its own draft.
      goalStated: read.goalStated === true,
      writer, checker, backupCandidates: seats.backupCandidates, backupMakers: seats.backupMakers, ...oneCompany,
      material, send, guard: investigationReportGuard, randomBytes: closingRandomBytes(cryptoRandomBytes(32)),
      answerLanguageCheck: replyLanguageCheckFor(read.questionLine, language, ANSWER_UPDATE_PROSE),
      checkerLanguageCheck: replyLanguageCheckFor(read.questionLine, language, REPORT_CHECKER_PROSE),
      log: (event, detail) => log(event, { runId, ...detail })
    });
    const refs = Object.freeze(written.rounds.flatMap((round) => [round.writer.artifactRef, ...(round.checker === null ? [] : [round.checker.artifactRef])]));
    const outcome = written.outcome;
    if (outcome.outcome === "FAILED") {
      log("MAIN_ANSWER_LOOP_FAILED", { runId, failureCode: outcome.failureCode, cause: outcome.cause });
      return await failed(mainFailureCode(outcome.failureCode), written.rounds.length, refs);
    }
    const served = written.rounds.find((round) => round.round === outcome.servedRound)!;
    // A part the check's reservation names was passed by no checker: it is left out.
    const body = servedAnswerUpdate(outcome.body as AnswerUpdateDraft, outcome.reservation);
    // What the result rests on: a point of the dig's own that was looked up, among what the answer rests on.
    const sourced = dossier.digSourcedRefs.get(runId.toLowerCase()) ?? new Set<string>();
    const basis = outcome.body.segments.some((segment) => segment.rests_on.some((name) => sourced.has(name))) ? "SOURCES" as const : "REASONING" as const;
    const sealed = await ports.sealMainAnswer(root, updateId, sealedContent(outcome.body.segments.map((segment) => segment.text), body, basis), wordsReused(book));
    return Object.freeze({ ...base, outcome: outcome.outcome, failureCode: null,
      writerLineage: lineageRecord(served.writer.lineage),
      checkerLineage: served.checker === null ? null : lineageRecord(served.checker.lineage),
      rounds: written.rounds.length, artifactRefs: refs, spentMicros: await spentOf(ports, runId), content: sealed });
  } catch (error) {
    const code = codeOf(error);
    log("MAIN_ANSWER_COMPOSE_FAILED", { runId, code });
    return failed(thrownMainAnswerCode(code), 0, []);
  } finally {
    stepOver();
  }
}

async function spentOf(ports: TreeUpdatePorts, runId: string): Promise<number> {
  const spent = await ports.answerSpentMicros(runId).catch(() => 0);
  return Math.min(Math.max(0, Math.trunc(spent)), 100_000_000);
}

/* ----------------------------------------------------------------- the sweep */

/**
 * ONE RUNNER PROGRAM AT A TIME WORKS ON A SWEPT DIG. During an update two run side by side, the old release and the new one, and each one's
 * sweep finds the same stopped digs; the in-flight set is one program's own, so without this both would buy the same writer and the same
 * checker, on the person's month. `work` runs while this program holds the claim on `what` (a dig's run id); null, with nothing done, when
 * another program holds it, or when no connection was free to ask on: the dig waits for a later pass. A program that dies loses its claims
 * at once. `mine` turns false when the claim was lost in the middle: another program may be at work on the dig from then on.
 */
export type ProgramClaim = <T>(what: string, work: (mine: () => boolean) => Promise<T>) => Promise<T | null>;

const claimLost = (): TypedDomainError => new TypedDomainError("RUNNER_CLAIM_LOST", "Another runner program may be at work on this dig");
/**
 * The lease of a step under a claim: once the claim is lost nothing more is asked of an AI. What was answered until then is in the record, and
 * the program that takes the dig over has it from there, free.
 */
export const leaseWhile = (mine: () => boolean): StepLease => async (use) => {
  if (!mine()) throw claimLost();
  return use();
};
/** `store`, whose `writes` are refused once the claim is lost: a text cut short by the loss is never kept as the dig's. */
export function writtenWhile<S extends object>(store: S, mine: () => boolean, writes: ReadonlyArray<keyof S & string>): S {
  return new Proxy(store, { get: (target, key) => {
    const value: unknown = Reflect.get(target, key, target);
    if (typeof value !== "function") return value;
    return (...args: unknown[]): unknown => {
      if (!mine() && (writes as readonly string[]).includes(String(key))) throw claimLost();
      return (value as (...args: unknown[]) => unknown).apply(target, args);
    };
  } });
}

/** The most digs the database lists in one read for the sweeps whose list holds only what is still owed. */
export const OWED_LIST_MOST = 500;
/**
 * One pass of such a sweep (path-rewrite-sweep.ts, public-contribution.ts) over its list, read anew on each pass, oldest first: it goes on
 * behind the digs that had their turn in this round (`reached`, the process's memory between passes), so the ones no try gets past never
 * keep the digs behind them from theirs. `take` answers whether the dig took one of the pass's `share` of places: one that only waits
 * for its next try takes none. The round ends with the pass that finds nobody left.
 */
export async function passOfRound<T>(listed: readonly T[], idOf: (item: T) => string, reached: Set<string>, share: number,
  take: (item: T) => Promise<boolean>): Promise<void> {
  let places = 0;
  for (const item of listed) {
    const key = idOf(item).toLowerCase();
    if (reached.has(key)) continue;
    if (places >= share) return;
    reached.add(key);
    if (await take(item)) places += 1;
  }
  reached.clear();
}

/**
 * THE TREE'S SWEEP. A runner that stops between a dig's row and the top of its climb leaves nothing saying a level is owed, so every few
 * minutes, and once at boot, it goes over the digs whose rewrite or climb called an AI lately and has stood still since (`list`), and runs
 * `advanceTree` for each: the rows already there are walked, free, and it goes on at the first one missing. A dig it finished in this process
 * is not asked again. `paused`: a retiring release starts nothing new. V4 start step, Task 55e: the list also holds each dig under the main
 * question of a path debate whose paths' answers so far stood still with no main-answer version of its own yet, so an update a runner left
 * undone (it stopped after the dig's story, or its update was left) is written here.
 * Beside each climb it walks, it also writes the dig's own suggestions a stopped runner left unwritten, and asks again for a set that
 * failed (`owed`). A dig whose suggestions left a failed set to ask again waits in this process's memory until that ask is due: a pass
 * before then reads nothing for it, opens nothing and marks nothing (one look in memory, beside the pass's one list read that every pass
 * makes for all digs); the pass at that time asks only the suggestions, its climb walked already, and marks the dig settled once
 * nothing more will be asked. At most `suggestionAsksPerPass` digs are asked again on one pass, so a new process (after an upload),
 * which finds every recent failed set due at once, sends no burst: the others wait for the next pass, and one whose room the estimate
 * would no longer hold by then is asked no more.
 * A dig whose climb or main answer is delayed (a failure on our side, kept for a later try) is listed again while its calls stand still,
 * and is tried once its wait in `delays` has passed; a try within the give-up that fails again leaves it listed, never finished.
 *
 * NO DIG WAITS FOR EVER, however many there are. One pass walks at most `limit` digs, and the passes after it go on where it stopped (a
 * round, `TreeSweepRound`): every dig that stood still when the round began has its turn before any has a second one, so newer ones never
 * push an older one back. A dig that needs no walk now (finished here, or its wait not over) takes no place of the pass. While everything
 * fits in one pass, each pass is a round of its own.
 * NOR DOES A ROUND MAKE A DIG WAIT that has something to do now. Many digs are walked again in every round though nothing is owed them (a
 * dig on a public debate, one whose rewrite failed), so a round may be long. Before the round goes on, each pass takes the digs that go
 * first: those that stood still long enough only since the pass before it, a failed set of suggestions whose next ask is due, and a dig
 * left in the middle, once it has stood still again. They take at most half of the pass while the round has digs left, so the round always
 * moves on. A process's first pass counts as new every dig that stopped within the time a failed set of suggestions may be asked again
 * (`DIG_SUGGESTIONS_ASKS.heldForMs`): that time does not wait for a round.
 * Each dig is walked only under this program's claim on it (`ProgramClaim`), taken for that one dig and given back after it.
 */
export type TreeSweepSettings = Readonly<{
  tree: TreeUpdateSettings;
  /**
   * The first `limit` digs whose rewrite or climb called an AI between the two times (and, Task 55e, each added path still owed its
   * version), those not marked settled first, the one that stood still longest first; a larger `limit` lists the same ones and more after.
   */
  list: (since: Date, before: Date, limit: number) => Promise<readonly string[]>;
  staleMs?: number;
  /** How far back it looks (longer than any stop of the runner a person would not notice). */
  windowMs?: number;
  /** How many digs one pass walks, at most. */
  limit?: number;
  /**
   * V4 start step, Task 57l: before a dig's climb or main-answer update, the dig (whose run every call names) is mapped to the settings
   * version it owns now (run-settings.ts `runVersionMapper`; Task 57o: today's if its own is refused, 57o-fix: the owners' switched-on one): this process may never have claimed it.
   * A dig whose version could not be mapped (a database failure) is skipped and logged, nothing sent, and asked again on a later pass.
   * Absent: as before.
   */
  mapRun?: (runId: string) => Promise<void>;
  /**
   * What a dig's own rewrite still owes beside its climb: the AI's suggestions on its own paths, when a runner stopped after the row
   * and before they were in, or when a path's set says the AI failed and it may be asked again (path-rewrite.ts `owedDigSuggestions`).
   * Asked for every dig walked, beside its climb, the mark waiting for it; `askAgain` false once this pass has asked again for its
   * share of digs. What it resolves to says when a failed set may next be asked again (`OwedSuggestions`). Never rejects. Absent: none.
   */
  owed?: (digRunId: string, askAgain: boolean) => Promise<OwedSuggestions | null | void>;
  /** How many digs one pass asks again for a failed set of suggestions, at most. Absent: TREE_SWEEP_DEFAULTS'. */
  suggestionAsksPerPass?: number;
  now?: () => Date;
}>;

export const TREE_SWEEP_DEFAULTS = Object.freeze({ staleMs: 20 * 60_000, windowMs: 3 * 24 * 60 * 60_000, limit: 200, everyMs: 5 * 60_000,
  suggestionAsksPerPass: 2 });

export type TreeSweepPass = Readonly<{ listed: number; advanced: number; skipped: number }>;

/**
 * A round of passes: the time its list is read at (null: none open), and the digs that had their turn in it. Beside it the digs that go
 * first (`first`: the time each may be taken from, and until when it is kept), and up to when the digs that newly stood still were looked
 * for (`newUntil`; null: no pass yet).
 */
export type TreeSweepRound = { at: number | null; readonly reached: Set<string>; newUntil: number | null;
  readonly first: Map<string, Readonly<{ from: number; until: number }>> };
export const newTreeSweepRound = (): TreeSweepRound => ({ at: null, reached: new Set(), newUntil: null, first: new Map() });

/**
 * One pass. `finished`, `waiting` (each dig waiting for a suggestions ask, and when it is due) and `round` are the process's memory
 * between passes (`startTreeSweep`).
 */
export async function sweepTreeUpdates(settings: TreeSweepSettings, finished: Set<string> = new Set(),
  waiting: Map<string, number> = new Map(), round: TreeSweepRound = newTreeSweepRound()): Promise<TreeSweepPass> {
  const log = safeLog(settings.tree);
  const now = (settings.now ?? (() => new Date()))().getTime();
  const limit = settings.limit ?? TREE_SWEEP_DEFAULTS.limit;
  const staleMs = settings.staleMs ?? TREE_SWEEP_DEFAULTS.staleMs;
  const windowMs = settings.windowMs ?? TREE_SWEEP_DEFAULTS.windowMs;
  // Both ends of the list stay where the round began: none that stopped since comes in, and none grows too old while it waits its turn.
  const at = round.at ?? now;
  let newly: readonly string[];
  try {
    newly = await settings.list(new Date(round.newUntil ?? now - DIG_SUGGESTIONS_ASKS.heldForMs), new Date(now - staleMs), limit);
  } catch (error) {
    log("TREE_SWEEP_UNREAD", { code: codeOf(error) });
    return Object.freeze({ listed: 0, advanced: 0, skipped: 0 });
  }
  const asksPerPass = settings.suggestionAsksPerPass ?? TREE_SWEEP_DEFAULTS.suggestionAsksPerPass;
  let digsAskedAgain = 0;
  let advanced = 0;
  let skipped = 0;
  let walked = 0;
  round.newUntil = now - staleMs;
  const goesFirst = (digRunId: string, from: number, until = round.first.get(digRunId.toLowerCase())?.until ?? now + windowMs): void => {
    round.first.set(digRunId.toLowerCase(), Object.freeze({ from, until }));
  };
  for (const digRunId of newly) if (!finished.has(digRunId.toLowerCase())) goesFirst(digRunId, now);
  for (const [key, askAt] of waiting) if (askAt <= now) goesFirst(key, now);
  /** The dig's turn on this pass, unless it needs none now or somebody here is at work on it. */
  const take = async (digRunId: string): Promise<void> => {
    const key = digRunId.toLowerCase();
    round.reached.add(key);
    // A dig that only waits for a suggestions ask: nothing is read, opened or marked for it before that ask is due.
    const askAt = waiting.get(key);
    if (askAt !== undefined && askAt > now) {
      round.first.delete(key);
      skipped += 1;
      return;
    }
    // A delayed dig waits its turn: each try after a failed one comes after a growing wait.
    if (settings.tree.delays?.due(digRunId, now) === false) { skipped += 1; return; }
    const release = settings.tree.inFlight === undefined ? () => undefined : settings.tree.inFlight.begin(digRunId);
    if (release === null) {
      if (round.first.has(key)) goesFirst(key, now + 1);
      skipped += 1;
      return;
    }
    walked += 1;
    // Left in the middle it goes first again, up to the end it had the first time: one that is left every time is not kept for ever.
    const until = round.first.get(key)?.until;
    round.first.delete(key);
    const goesFirstAgain = (from: number): void => goesFirst(key, from, until);
    /** The dig's whole turn; true once it had it. */
    const turn = async (tree: TreeUpdateSettings, lease: StepLease): Promise<true> => {
      try {
        await settings.mapRun?.(digRunId);
      } catch (error) {
        log("TREE_SWEEP_UNMAPPED", { runId: digRunId, code: codeOf(error) });
        goesFirstAgain(now + 1);
        skipped += 1;
        return true;
      }
      const askAgain = digsAskedAgain < asksPerPass;
      if (askAt !== undefined) {
        // Its climb was walked on an earlier pass: only the suggestions are owed now.
        const left = owedSuggestionsOf(await settings.owed?.(digRunId, askAgain).catch(() => null));
        if ((left?.askedAgain ?? 0) > 0) digsAskedAgain += 1;
        if (typeof left?.nextAskAt === "number") {
          waiting.set(key, left.nextAskAt);
        } else {
          // Nothing more will be asked: 0153's mark, so the estimate stops holding the dig. One that cannot be written leaves the dig
          // to a whole walk on the next pass, which writes it.
          waiting.delete(key);
          try {
            await tree.ports.tree.markDigSettled(digRunId);
            finished.add(key);
          } catch (error) {
            log("PATH_CLIMB_NOT_RECORDED", { runId: digRunId, code: codeOf(error) });
            goesFirstAgain(now + 1);
          }
        }
        advanced += 1;
        return true;
      }
      const owed = settings.owed === undefined ? undefined : settings.owed(digRunId, askAgain).catch(() => undefined);
      let outcome: TreeAdvance;
      let left: OwedSuggestions | null = null;
      try {
        outcome = await advanceTree(tree, digRunId, lease, owed);
      } finally {
        left = owedSuggestionsOf(await owed);
      }
      if ((left?.askedAgain ?? 0) > 0) digsAskedAgain += 1;
      if (outcome === "LEFT") {
        goesFirstAgain((settings.now ?? (() => new Date()))().getTime() + staleMs);
        skipped += 1;
        return true;
      }
      // A failed set of suggestions to ask again later: the dig waits for it (advanceTree left it unmarked). No finished rewrite yet
      // (NOTHING): its own sweep writes it, and this one looks again.
      if (outcome !== "NOTHING" && typeof left?.nextAskAt === "number") waiting.set(key, left.nextAskAt);
      else if (outcome !== "NOTHING") finished.add(key);
      advanced += 1;
      return true;
    };
    try {
      const { ports } = settings.tree;
      const had = ports.claim === undefined ? await turn(settings.tree, BARE_STEP) : await ports.claim(digRunId, (mine) => turn(
        { ...settings.tree, ports: { ...ports, tree: writtenWhile(ports.tree, mine, ["record", "recordMainAnswer"]) } }, leaseWhile(mine)));
      if (had === null) {
        goesFirstAgain(now + 1);
        skipped += 1;
      }
    } finally {
      release();
    }
  };
  const takeFirst = async (share: number): Promise<void> => {
    for (const [key, { from, until }] of [...round.first]) {
      if (walked >= share) return;
      if (until < now) round.first.delete(key);
      else if (from <= now && settings.tree.delays?.due(key, now) !== false) await take(key);
    }
  };
  await takeFirst(Math.ceil(limit / 2));
  // The digs this pass passes over come on top of its share, and one more, which tells whether any are left after it.
  const most = limit + finished.size + waiting.size + round.reached.size + 1;
  let listed: readonly string[];
  try {
    listed = await settings.list(new Date(at - windowMs), new Date(at - staleMs), most);
  } catch (error) {
    log("TREE_SWEEP_UNREAD", { code: codeOf(error) });
    return Object.freeze({ listed: 0, advanced, skipped });
  }
  let allReached = listed.length < most;
  for (const digRunId of listed) {
    if (finished.has(digRunId.toLowerCase()) || round.reached.has(digRunId.toLowerCase())) continue;
    if (walked >= limit) { allReached = false; break; }
    await take(digRunId);
  }
  // The round needed less than its half: what is left of the pass is theirs.
  await takeFirst(limit);
  round.at = allReached ? null : at;
  if (allReached) round.reached.clear();
  return Object.freeze({ listed: listed.length, advanced, skipped });
}

export function startTreeSweep(settings: TreeSweepSettings & Readonly<{ everyMs?: number; paused?: () => boolean }>)
  : Readonly<{ stop: () => void; idle: () => Promise<void> }> {
  let running: Promise<unknown> = Promise.resolve();
  let busy = false;
  const finished = new Set<string>();
  const waiting = new Map<string, number>();
  const round = newTreeSweepRound();
  const pass = (): void => {
    if (busy || settings.paused?.() === true) return;
    busy = true;
    running = sweepTreeUpdates(settings, finished, waiting, round).catch(() => undefined).finally(() => { busy = false; });
  };
  pass();
  const timer = setInterval(pass, settings.everyMs ?? TREE_SWEEP_DEFAULTS.everyMs);
  timer.unref?.();
  return Object.freeze({ stop: () => { clearInterval(timer); }, idle: () => running.then(() => undefined) });
}
