import { createHash, randomBytes as cryptoRandomBytes } from "node:crypto";
import {
  INVESTIGATION_REPORT_LIMITS, InvestigationReportAnswerSchema, InvestigationReportPathSchema, InvestigationReportSourceSchema, InvestigationReportStorySchema, type InvestigationReportAnswer, type InvestigationReportPath,
  type InvestigationReportSource, type InvestigationReportStory, type MakerLineage, type ReportGraphic, type CorrectedEndGame,
  type EndGame, type Notebook
} from "@debateai/contract";
import type {
  AnswerVersionKey, InvestigationReportOutcome, InvestigationReportRecord, InvestigationReportsRead, PostgresInvestigationReportRunnerRepository,
  UnreportedClosing, WebSealed
} from "@debateai/db";
import { TypedDomainError, replyLanguageCheckFor, teamAlarm, withQuestionLanguageField } from "@debateai/kernel";
import type { AttemptProjection, ProviderCallRequest, ProviderCallResult, TokenCounter } from "@debateai/providers";
import { INVESTIGATION_REPORT_POLICY } from "@debateai/register";
import { END_STEP_CEILING_REFUSED, decideRealSpendEnvelope } from "@debateai/budget";
import {
  REPORT_ANSWER_PROSE, REPORT_CHECKER_PROSE, REPORT_GRAPHIC_PROSE, REPORT_STORY_PROSE, decodedReportGraphics, endGameText, investigationReportCallSiteKey, investigationReportFailureCode, notCheckedCodeOf,
  readReportGraphics, reportGraphicRequest, writeInvestigationReport,
  type ReportAnswerDraft, type ReportSite, type ReportStepWritten, type ReportStoryDraft, type StoryRoleMaker
} from "@debateai/story";
import { engineContractHash } from "./engine-contracts.js";
import { investigationReportGuard, wordsWithSourceNumbers, type Dossier, type DossierInput } from "./investigation-dossier.js";
import { fitDossierToTokenLine } from "./token-line.js";
import type { PathRewriteRoles } from "./path-rewrite.js";
import { claimLost, type ProgramClaim } from "./program-claim.js";
import { checkedStepSeatsOf } from "./final-step-backups.js";
import { replayingGateway, type ReplayBook } from "./run-replay.js";
import { trySubjectOf } from "./dig-retry.js";
import { lateReportStepOf, lateWorkRepeatEnds, lateWorkRetriable, type LateReportPorts } from "./late-work.js";

/**
 * "WRITE MY REPORT" — THE CLOSING (plan 2026-10-30 task W5-1; design W0-1 with the owner's answers F1-F14, the dig-model
 * revision's §4, the money rule of 31 Oct). The person's press (apps/api, POST /v1/runs/{id}/report) closes the
 * investigation in one transaction (0139's closing, which keeps the texts): its next report version is numbered. Once the
 * version is written the members' page texts and passages go (R22 decision 7, `wipePassages`; "other pages" keep their 30
 * days; links, sites, titles, dates, the shown quotes and the notes stay). The runner then writes the version here, found by its sweep (0136's identity.read_unreported_closings, at boot and every minute) or poked at once
 * when a member of a closing investigation finishes (index.ts, the story stage):
 *  1. it WAITS while any dig is still running or still rewriting its path (owner F7 A; 0136's waiting rule: a dig paused
 *     at the month wall waits for a reset and goes to the next version). The page says so. A closing that has waited past
 *     `giveUpWaitingMs` goes on with what is settled, so no report waits for ever on one dig;
 *  2. it reads the investigation (investigation-close-sources.ts) and builds the dossier (investigation-dossier.ts): the
 *     rewritten paths and one rewrite card per dig, nested to level 10 in tree order, the person's views beside their
 *     verdicts, and, from version 2 on, the earlier report's answer (F8 A); fitted by the ladder under the 100K guard;
 *  3. the answer (Haiku) and its check (GLM, F6), then the story (Haiku) and its check (GLM), packages/story's
 *     `writeInvestigationReport`: at most 2 rounds each, Free's slim report 1 each (F1), output caps 16K / 80K (F3), one
 *     fence and canary for the whole closing (F5: a step's later rounds read its first round's system text and material
 *     from the vendor's cache; owner Q3's new fence per revision is set aside inside a closing, the owner's later answer);
 *     On a private debate one more call, sent once, picks and fills the PDF's graphics (design 2026-12-17); it can never cost the report;
 *  4. it stores ONE row (0136's identity.record_investigation_report_version), its text sealed under the ROOT run's key,
 *     with the newest rewrite it covered (so the map's "paths changed since your report" counts only later rewrites), the
 *     dossier's fingerprint and ladder step, the rounds, lineages and cost. The same call marks the closing written
 *     (0133's report_ref). No answer after every round: a FAILED row (no text); the person may write it again;
 *  5. `onReportSettled` runs: decision 7's wipe hooks here (RETENTION), never inside the closing.
 *
 * MONEY (the money rule, point 6): the reserve always kept, inside a paid month and on top of Free's credit, pays
 * the closing; it is never walled (no day, week or month stops it). Every call names the investigation's ROOT run on the
 * story lane at an `INVESTIGATION_REPORT:` site, so the gateway charges it as spend source INVESTIGATION_REPORT on the
 * never-walled seam (packages/budget `investigationReportSeam`, the plans' largest reserve as a safety net per closing). Before each call the
 * closing admits it against its OWN plan's reserve: what this closing has spent plus the call's projected maximum must fit,
 * or the call is refused before it is sent, and the step keeps its last checked draft (the story loop's rule).
 *
 * REPLAY: the dossier is built by code, so a closing run again (a runner that stopped) sends the same prompts (the replay
 * book masks fence and canary) and every call already answered is replayed from the record, free.
 *
 * It never rejects: whatever a provider, the store or a defect does is logged by code and ids only.
 */

export type InvestigationCloseInput = Readonly<{
  /** The dossier's input, read from the store; null when the investigation's root cannot be read (the closing FAILS). */
  input: DossierInput;
  /** Free's slim report: 1 round each, its plan's reserve (owner F1, F2). */
  free: boolean;
  /** The question's line and locked language, for the replies' language check. */
  questionLine: string;
  /**
   * V4 start step, Task 50c: the ROOT question's purpose lines carry the person's marked care answer (`pathsGoalStated`), so the report's
   * answer and every main-answer update say how that goal fares (the goal versions). Absent: no goal stated, every byte as before.
   */
  goalStated?: boolean;
  /** What a dig writes the whole answer again from (./end-game-after-dig.ts); a report is not told it. Null: the debate never had an end game. */
  endGame: EndGameBasis | null;
  /**
   * A report only: the end game of the version in force, whose text the page serves, and no other version's. A private debate's report is told
   * it, and its version keeps it. Absent: the debate has none, or this version has none that reads (the report is then written without).
   */
  answerEndGame?: EndGame;
}>;

/**
 * The debate's answer as an owner's dig finds it. `version`: the one in force, which its page shows, and `endGame` that version's (null when
 * it has none: it was written as an ordinary answer). `notebook`: that of the newest version not written by a visitor of the debate's public
 * page, with what each later allowed visitor's version settled and left open; `ownersEndGame`: the end game of the version that notebook is
 * from, null when it does not read.
 *
 * As a visitor's dig finds it, or one on a private copy (./public-end-game.ts), nothing in it is the owner's own: `notebook` is the public one,
 * and `ownersEndGame` is the answer as the page serves it (its two plain texts once staff changed the page), given only when `endGame` is null.
 */
export type EndGameBasis = Readonly<{ endGame: EndGame | CorrectedEndGame | null; notebook: Notebook; version: AnswerVersionKey;
  ownersEndGame: EndGame | CorrectedEndGame | null }>;

export type InvestigationCloseSources = Readonly<{
  /** Everything the dossier reads for this closing (the earlier report's answer for `reportVersion` included). */
  inputOf: (closing: UnreportedClosing, earlier: InvestigationReportsRead | null) => Promise<InvestigationCloseInput | null>;
}>;

/** The closing's own money check, before each call (the plan's reserve; the gateway's seam is the safety net). */
export type InvestigationCloseAdmission = Readonly<{
  /** What this closing has been charged so far (INVESTIGATION_REPORT on the root run since the closing began). */
  spentMicros: (rootRunId: string) => Promise<number>;
  /** The call's projected maximum at its maker's price (the engine's own counting: bytes / 2 in, the output cap out). */
  projectedMicros: (request: ProviderCallRequest) => number;
  /**
   * One send's projected maximum at its maker's price, from what the gateway measures right before it sends (the body's bytes and
   * its max_tokens). A call may send more than once (a repair, a length retry, the structure-repair model's copy), so every send
   * after the call's first is admitted against the reserve as a call is, before it leaves. Absent: only the call is admitted.
   */
  attemptMicros?: (attempt: AttemptProjection) => number;
}>;

export type InvestigationReportContent = Readonly<{
  v: 1;
  answer: InvestigationReportAnswer;
  story: InvestigationReportStory | null;
  sources: readonly InvestigationReportSource[];
  /** The tree of paths as it stood (decision 17, the PDF): the version stays as written whatever is erased later. */
  paths: readonly InvestigationReportPath[];
  shortened: boolean;
  /** The PDF's graphics (design 2026-12-17), a private debate's report only; absent: none fitted, or its one call gave nothing. */
  graphics?: readonly ReportGraphic[];
  /**
   * A report on a public debate only: what its page shows about the report's own limits, kept with it so the page's copy can say them to
   * every reader. `state`: whether the last check left a reservation. `web_checked`: whether the debate it was written over rests on any page
   * looked up on the web (the material held an extract). A private debate's report leaves them out: its owner's page reads both elsewhere.
   */
  state?: "READY" | "READY_WITH_RESERVATION";
  web_checked?: boolean;
}>;

/**
 * The most a version's content may hold as JSON: 0136 refuses a sealed value over 1 MiB, and the seal writes base64. A tree beyond it
 * keeps fewer details, each time from the deepest level up: a path's points, then what a dig changed, then the sources' notes, then
 * the paths themselves. Such a version says it was shortened.
 */
export const INVESTIGATION_REPORT_CONTENT_MAX_BYTES = 700 * 1024;

/** The log line and team alarm of a report whose story is served with no check, because the 100K line kept its checker from being asked. */
export const INVESTIGATION_REPORT_STORY_NOT_CHECKED = "INVESTIGATION_REPORT_STORY_NOT_CHECKED" as const;

/** The log line and team alarm of a report whose answer is served with no check, because the 100K line kept its checker from being asked. */
export const INVESTIGATION_REPORT_ANSWER_NOT_CHECKED = "INVESTIGATION_REPORT_ANSWER_NOT_CHECKED" as const;


export function fittedReportContent(content: InvestigationReportContent, maxBytes: number = INVESTIGATION_REPORT_CONTENT_MAX_BYTES): InvestigationReportContent {
  const fits = (candidate: InvestigationReportContent): boolean => Buffer.byteLength(JSON.stringify(candidate), "utf8") <= maxBytes;
  if (fits(content)) return content;
  let kept: InvestigationReportContent = Object.freeze({ ...content, shortened: true });
  const atLevels = (change: (path: InvestigationReportPath, level: number) => InvestigationReportPath | null): InvestigationReportContent | null => {
    for (let level = INVESTIGATION_REPORT_LIMITS.pathLevelMax; level >= 0; level -= 1) {
      kept = Object.freeze({ ...kept, paths: Object.freeze(kept.paths.flatMap((path) => {
        const changed = change(path, level);
        return changed === null ? [] : [changed];
      })) });
      if (fits(kept)) return kept;
    }
    return null;
  };
  const without = (member: "points" | "dig") => (path: InvestigationReportPath, level: number): InvestigationReportPath => {
    if (path.level !== level) return path;
    const { [member]: _gone, ...rest } = path;
    return rest;
  };
  const fitted = atLevels(without("points")) ?? atLevels(without("dig"));
  if (fitted !== null) return fitted;
  kept = Object.freeze({ ...kept, sources: Object.freeze(kept.sources.map((source) => Object.freeze({ ...source, line: null }))) });
  if (fits(kept)) return kept;
  const noPaths = atLevels((path, level) => (path.level === level ? null : path));
  if (noPaths !== null) return noPaths;
  return Object.freeze({ ...kept, sources: Object.freeze([]) });
}

/**
 * Who pays for a closing, and on which plan's rules (Free's slim report, its reserve). On a private debate it is the debate's
 * owner (`ownerRef` null, `free` from the root's ask). Decision 13: on a public debate anyone with credit may write the report,
 * so PUBLIC names the writer here (0138's identity.public_report_writer) through `payerOf`.
 */
export type InvestigationReportPayer = Readonly<{ ownerRef: string | null; free: boolean }>;

/** A closing's report has settled: the place later steps hook on (decision 7's wipe, a public debate reopening). */
export type InvestigationReportSettled = Readonly<{
  investigationId: string;
  reportVersion: number;
  rootRunId: string;
  reportId: string;
  outcome: InvestigationReportOutcome | "FAILED";
  payer: InvestigationReportPayer | null;
}>;

export type InvestigationCloseSettings = Readonly<{
  reports: Pick<PostgresInvestigationReportRunnerRepository, "readUnreported" | "readWaiting" | "record" | "readOfRun">;
  sources: InvestigationCloseSources;
  /** Seals the content under the ROOT run's key (carrier identity.investigation_report, primary key the report id). */
  seal: (rootRunId: string, reportId: string, content: InvestigationReportContent) => Promise<WebSealed>;
  /**
   * The end game, stage 1, and the way back (final review C-I1): the end game a private report's answer was told of, as it was then, frozen
   * with the version (a later dig's never changes it). It is never part of the report's content, which the release before reads strictly: it
   * is sealed here under the ROOT's key for its own part (0280's "report:<report id>"), and `reports.record` writes it in the report's own
   * statement. Absent: none is kept.
   */
  sealEndGame?: (rootRunId: string, reportId: string, endGame: EndGame) => Promise<WebSealed>;
  /** The members the closing may call: the runner's configured ones. */
  roles: PathRewriteRoles;
  writerRoleRef: string;
  checkerRoleRef: string;
  admission: InvestigationCloseAdmission;
  /** The reserve per plan, from the plans in force (`closingReservesOf`). No plans row: zero, which refuses every call. */
  reserveMicros: Readonly<{ paid: number; free: number }>;
  /** The book of the calls already answered under one subject, or under several (a closing's earlier tries). */
  replayBookOf?: (rootRunId: string, subjectItemId: string | readonly string[]) => Promise<ReplayBook>;
  /**
   * Late, not lost (0242): a version whose answer failed on our side is not stored FAILED at once; it is kept as late and tried again
   * from its own due time (never in the ordinary list's places), spaced as a dig's steps, for a day, each try under a subject of its
   * own that replays the earlier tries' answered calls; after the day, or the same failure twice at the same step, it is stored FAILED
   * as before (its person may write it again) and the team is emailed. Absent: as before.
   */
  lateWork?: LateReportPorts & Readonly<{
    /** The late closings to act on, from their own due time (0242's read_late_reports_due); absent: none (a public report's sweep lists its own). */
    readDue?: (limit: number) => Promise<readonly UnreportedClosing[]>;
  }>;
  /** R22 decision 2: the tree's climbs still being written; a report waits for them too, within the same bound. Absent: none. */
  climbsOpen?: (rootRunId: string) => Promise<number>;
  /** How long a closing waits for running digs before it goes on with what is settled (default 6 hours). */
  giveUpWaitingMs?: number;
  /** Who pays and on which plan's rules; absent: the debate's owner, on the root's plan. */
  payerOf?: (closing: UnreportedClosing, read: InvestigationCloseInput) => Promise<InvestigationReportPayer>;
  /**
   * Called once a closing's row stands (RECORDED, or ALREADY on a run again), whatever its outcome: a FAILED one too, so the
   * hook decides. It is decision 7's place: RETENTION's wipe goes here, never inside the closing. A failure is logged and
   * changes nothing about the report.
   */
  onReportSettled?: (settled: InvestigationReportSettled) => Promise<void> | void;
  /** Decision 28: Anthropic's free token count for the writer's calls; absent (no Anthropic target): the byte guard alone. */
  tokenCount?: TokenCounter;
  /**
   * V4 start step, Task 57l: before the closing's calls, the ROOT run is mapped to the settings version it owns now (run-settings.ts
   * `runVersionMapper`): the sweep and the poke charge a root this process may never have claimed (a restart; the poke's claim is the dig's).
   * Task 57o: a root whose own version this runner refuses is mapped to today's and written (57o-fix: the owners' switched-on version; if
   * this runner refuses that too, the release's own). Only a database failure
   * leaves it: UNMAPPED, logged, nothing sent, and asked again on the next pass. Absent (local mode, tests): nothing mapped, as before.
   */
  mapRun?: (runId: string) => Promise<void>;
  /**
   * V4 start step, Task 57p (0169; the owner's answer of 8 Nov, "On each piece's record"): the settings version a run's calls are charged
   * under now, read from the runner's one run → version map (`runSettingsVersions.versionOf`, main.ts); each record written notes it for the
   * run its calls were charged to. Absent, or no version held for that run (local mode, tests): the record notes none (NULL).
   */
  settingsVersionOf?: (runId: string) => number | undefined;
  /**
   * Which of two runner programs writes a version (program-claim.ts `ProgramClaim`); `RUNNING` below keeps apart what one program does. The
   * other one leaves the version, and its next pass finds it written, or, when the program at work on it died, writes it, the calls already
   * answered free. Absent (tests, one program alone): this one writes.
   */
  claim?: ProgramClaim;
  /** Whether the version was stored since this program listed it: asked under the claim, before a first write's calls. Absent: not asked. */
  written?: (closing: UnreportedClosing) => Promise<boolean>;
  /** Decision 13: a report on a public debate: its report id is the row's own (the investigation id names it) and its calls are charged on their own sites. */
  publicReport?: Readonly<{ callSiteOf: (site: ReportSite, round: number) => string }>;
  /** The closing's one random source (F5); absent: 32 fresh random bytes per closing. Tests pass a fixed one. */
  closingSeed?: () => Buffer;
  contractHash?: string;
  now?: () => Date;
  log?: (event: string, detail: Record<string, unknown>) => void;
}>;

export type InvestigationCloseOutcome = "WAITING" | "RECORDED" | "ALREADY" | "NO_CLOSING" | "RUNNING_HERE" | "NOT_RECORDED" | "UNMAPPED"
  | "DELAYED" | "ENDED" | "LEFT";

export const INVESTIGATION_CLOSE_DEFAULTS = Object.freeze({ giveUpWaitingMs: 6 * 60 * 60_000, everyMs: 60_000, limit: 20 });
/** The money refusal the story loop reads as its envelope speaking: the step keeps its last checked draft. */
export const INVESTIGATION_REPORT_CEILING_CODE = "STORY_COST_ENVELOPE_REACHED" as const;

const LOG_ERROR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/u;
function codeOf(error: unknown): string {
  if (error instanceof TypedDomainError) return error.code;
  const code = typeof error === "object" && error !== null ? (error as { readonly code?: unknown }).code : undefined;
  if (typeof code === "string" && /^[0-9A-Z_]{1,64}$/u.test(code)) return `DATABASE:${code}`;
  return error instanceof Error && LOG_ERROR_NAME.test(error.name) ? error.name : "UNTYPED";
}

/** The report's id, one per closing: the same on every run of the same closing, so a second write is ALREADY. */
export function investigationReportIdOf(investigationId: string, reportVersion: number): string {
  const hex = createHash("sha256").update(`debateai.investigation-report.v1:${investigationId.toLowerCase()}:${String(reportVersion)}`, "utf8")
    .digest("hex");
  const variant = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** The subject item every call of one closing names (its replay book's key). */
export const investigationReportSubjectOf = (reportId: string): string => `investigation-report:${reportId}`;

/**
 * F5: the closing's fence and canary, the same on every call of one closing (`buildFramedPrompt` asks 16 bytes for the
 * fence, then 12 for the canary). Derived from one seed per closing; never stored (the replay book masks both).
 */
export function closingRandomBytes(seed: Buffer): (size: number) => Buffer {
  const fence = createHash("sha256").update(seed).update("fence").digest();
  const canary = createHash("sha256").update(seed).update("canary").digest();
  return (size: number) => {
    if (size === 16) return Buffer.from(fence.subarray(0, 16));
    if (size === 12) return Buffer.from(canary.subarray(0, 12));
    return createHash("sha256").update(seed).update(String(size)).digest().subarray(0, Math.min(size, 32));
  };
}

/** The closings this process is writing, so the sweep and the poke never write one twice at once (paid twice); two processes: `claim`. */
const RUNNING = new Set<string>();

type Log = (event: string, detail: Record<string, unknown>) => void;
function safeLog(settings: InvestigationCloseSettings): Log {
  return (event, detail) => {
    try {
      void Promise.resolve(settings.log?.(event, detail)).catch(() => undefined);
    } catch {
      // A failing log sink never costs the closing anything.
    }
  };
}

/**
 * One closing: waits, or writes and stores its version, under this program's claim on it. LEFT: another copy is at work on it, or no
 * connection was free for the claim, and a later pass looks again. Never rejects.
 */
export async function closeInvestigation(settings: InvestigationCloseSettings, closing: UnreportedClosing): Promise<InvestigationCloseOutcome> {
  if (settings.claim === undefined) return closeHeld(settings, closing, () => true);
  return await settings.claim(`report:${reportIdOf(settings, closing)}`, (mine) => closeHeld(settings, closing, mine)) ?? "LEFT";
}

/** `closeInvestigation` for a closing this program holds, for as long as `mine` says so. */
async function closeHeld(settings: InvestigationCloseSettings, closing: UnreportedClosing, mine: () => boolean): Promise<InvestigationCloseOutcome> {
  const log = safeLog(settings);
  const key = `${closing.investigationId.toLowerCase()}:${String(closing.reportVersion)}`;
  if (RUNNING.has(key)) return "RUNNING_HERE";
  RUNNING.add(key);
  try {
    const now = (settings.now ?? (() => new Date()))();
    const waiting = await settings.reports.readWaiting(closing.rootRunId);
    const climbs = settings.climbsOpen === undefined ? 0 : await settings.climbsOpen(closing.rootRunId);
    const pending = [...(waiting?.waiting ?? []), ...Array.from({ length: climbs }, () => "climb")];
    const givenUp = now.getTime() - Date.parse(closing.closedAt) >= (settings.giveUpWaitingMs ?? INVESTIGATION_CLOSE_DEFAULTS.giveUpWaitingMs);
    if (pending.length > 0 && !givenUp) {
      log("INVESTIGATION_REPORT_WAITING", { investigationId: closing.investigationId, reportVersion: closing.reportVersion, waiting: pending.length });
      return "WAITING";
    }
    if (pending.length > 0) log("INVESTIGATION_REPORT_WAIT_GIVEN_UP", { investigationId: closing.investigationId, waiting: pending.length });
    // Task 57l: the root's own settings version before any call (Task 57o: today's if its own is refused); a database failure leaves
    // this closing for a later pass.
    try {
      await settings.mapRun?.(closing.rootRunId);
    } catch (error) {
      log("INVESTIGATION_REPORT_UNMAPPED", { investigationId: closing.investigationId, reportVersion: closing.reportVersion, runId: closing.rootRunId, code: codeOf(error) });
      return "UNMAPPED";
    }
    // Late, not lost (0242): a version already late is tried only when its next try is due and its account holds; one whose day is
    // over, or whose debate is in other hands, is stored FAILED now without any call. An item already over reads as not late: its
    // closing goes on as a first write, so a closing is never left neither late nor stored.
    const reportId = reportIdOf(settings, closing);
    const kind = settings.publicReport === undefined ? "REPORT" as const : "PUBLIC_REPORT" as const;
    const late = settings.lateWork === undefined ? null : await settings.lateWork.repository.takeTry(kind, reportId);
    if (late?.outcome === "NOT_DUE" || late?.outcome === "PAUSED" || late?.outcome === "NO_ROOM") return "DELAYED";
    const retry = late?.outcome === "TAKEN";
    const storeNow = late?.outcome === "GIVEN_UP" || late?.outcome === "END_FAILED";
    if (retry && settings.lateWork?.roomFor !== undefined && !(await settings.lateWork.roomFor().catch(() => false))) {
      // The gates have no room for this try: it waits, and nothing is counted.
      await settings.lateWork.repository.wait(kind, reportId);
      log("INVESTIGATION_REPORT_LATE_WAITING", { investigationId: closing.investigationId, reportVersion: closing.reportVersion });
      return "DELAYED";
    }
    const firstWrite = !retry && !storeNow;
    // Another program may have stored it between this one's list and its claim.
    if (firstWrite && await settings.written?.(closing) === true) return "ALREADY";
    // A late try is its taker's alone for two hours (0242's take), whatever happens to the claim.
    const holds = firstWrite ? mine : () => true;
    const composed: Composed = storeNow
      ? { record: failedRecord(closing, reportId, late?.lastFailureCode ?? "INVESTIGATION_REPORT_UNEXPECTED_ERROR",
        Object.freeze({ dossier: null, failureCode: null }), await spentOf(settings, closing.rootRunId, log), null), payer: null }
      : await composeRecord(settings, closing, log, holds, retry);
    // Another program may be writing it from here on: what was answered is in the record for it, and a version cut short is never stored.
    if (!holds()) throw claimLost();
    const { record, payer } = composed;
    const told = composed.endGame ?? null;
    // Who pays (late-work.ts `lateSiteShareOf`): every try's calls at a step an earlier try already paid for are the site's, handed over
    // before anything is stored or charged and marked done; one that fails stays owed and the late sweep makes it.
    if (retry || storeNow) {
      try {
        // Marked up to the take time read before the handover (this try's when taken), never "now": a later take stays owed.
        if (settings.lateWork?.settleSiteShare !== undefined && late !== null && late.lastTakenAt !== null) {
          await settings.lateWork.settleSiteShare(closing.rootRunId, investigationReportSubjectOf(reportId));
          await settings.lateWork.repository.markSiteSettled(kind, reportId, late.lastTakenAt);
        }
      } catch (error) {
        // Owed still: the late sweep (late-work.ts `settleOwedSiteShares`) makes it once no try runs, even after the version is stored.
        log("INVESTIGATION_REPORT_SITE_SHARE_UNSETTLED", { investigationId: closing.investigationId, reportVersion: closing.reportVersion, code: codeOf(error) });
      }
    }
    if (settings.lateWork !== undefined && late !== null && !storeNow && record.outcome === "FAILED" && record.failureCode !== null) {
      const kept = await keptLate(settings.lateWork, kind, closing, reportId, record, retry);
      log("INVESTIGATION_REPORT_LATE", { investigationId: closing.investigationId, reportVersion: closing.reportVersion,
        failureCode: record.failureCode, kept });
      if (kept === "OPENED" || kept === "ALREADY" || kept === "RETRYING") return "DELAYED";
    }
    // Task 57p: the report notes the version its calls were charged under (the root's, mapped above).
    // The end game its answer was told of is written in the same statement: a version is never stored without it, and a run again of one that
    // stands (ALREADY) gives it none. When it cannot be written nothing is, and a later run of this closing stores both from the calls' record.
    const endGame = told === null || record.outcome === "FAILED" || settings.sealEndGame === undefined ? null
      : Object.freeze({ runId: closing.rootRunId, sealed: await settings.sealEndGame(closing.rootRunId, record.reportId, told) });
    const stored = await settings.reports.record({ ...record, settingsVersion: settings.settingsVersionOf?.(closing.rootRunId) ?? null }, endGame);
    log("INVESTIGATION_REPORT_STORED", { investigationId: closing.investigationId, reportVersion: closing.reportVersion,
      outcome: record.outcome, storyOutcome: record.storyOutcome, failureCode: record.failureCode, ladderStep: record.ladderStep,
      spentMicros: record.spentMicros, stored });
    // The stored version is the truth; the item's own row follows it. A given-up version stays listed as with the team (its row stays
    // GIVEN_UP) until its person writes it again or 30 days pass.
    if (late?.outcome === "END_FAILED") await settings.lateWork?.repository.end(kind, reportId, "ENDED", "FAILED_STORED");
    else if ((stored === "RECORDED" || stored === "ALREADY") && retry && record.outcome !== "FAILED") {
      await settings.lateWork?.repository.end(kind, reportId, "FINISHED", "WRITTEN");
    }
    if (stored === "RECORDED" || stored === "ALREADY") {
      try {
        await settings.onReportSettled?.(Object.freeze({ investigationId: closing.investigationId, reportVersion: closing.reportVersion,
          rootRunId: closing.rootRunId, reportId: record.reportId, outcome: record.outcome, payer }));
      } catch (error) {
        log("INVESTIGATION_REPORT_SETTLE_HOOK_FAILED", { investigationId: closing.investigationId, reportVersion: closing.reportVersion, code: codeOf(error) });
      }
    }
    return stored;
  } catch (error) {
    log("INVESTIGATION_REPORT_NOT_RECORDED", { investigationId: closing.investigationId, reportVersion: closing.reportVersion, code: codeOf(error) });
    return "NOT_RECORDED";
  } finally {
    RUNNING.delete(key);
  }
}

/** The version's report id: a public debate's report is the row's own (the investigation id names it). */
function reportIdOf(settings: InvestigationCloseSettings, closing: UnreportedClosing): string {
  return settings.publicReport !== undefined ? closing.investigationId : investigationReportIdOf(closing.investigationId, closing.reportVersion);
}

/**
 * A version whose answer failed: kept late (OPENED at its first failure, ALREADY), tried again later (RETRYING), or given up
 * (GIVEN_UP: the tries' day is over, the same failure came at the same step as the try before, or no later try can get past it).
 * Anything else stores the FAILED version now, as before: a failure that is not ours (a money stop, a dossier too large) at the first
 * write, an item that was late and is over (CLOSED), or a debate no longer there.
 */
async function keptLate(ports: LateReportPorts, kind: "REPORT" | "PUBLIC_REPORT", closing: UnreportedClosing, reportId: string,
  record: InvestigationReportRecord, retry: boolean)
  : Promise<"OPENED" | "ALREADY" | "CLOSED" | "RETRYING" | "GIVEN_UP" | "NOT_LIVE" | "NOT_LATE" | "NOT_OURS"> {
  const failureCode = record.failureCode!;
  const step = lateReportStepOf(record);
  if (retry) {
    return ports.repository.recordFailure(kind, reportId, { code: failureCode, step, final: !lateWorkRetriable(failureCode),
      repeatEnds: lateWorkRepeatEnds(failureCode) });
  }
  if (!lateWorkRetriable(failureCode)) return "NOT_OURS";
  return ports.repository.open({ kind, itemId: reportId, runId: closing.rootRunId, failureCode, step, baseSubject: investigationReportSubjectOf(reportId), answerVersion: null,
    investigationId: closing.investigationId, reportVersion: closing.reportVersion, material: null });
}

function lineageRecord(lineage: MakerLineage): Readonly<Record<string, unknown>> {
  return Object.freeze({ ...lineage });
}

type Built = Readonly<{ dossier: Dossier | null; failureCode: string | null }>;

function failedRecord(closing: UnreportedClosing, reportId: string, failureCode: string, built: Built, spentMicros: number,
  answer: ReportStepWritten<ReportAnswerDraft> | null): InvestigationReportRecord {
  const rounds = answer?.rounds ?? [];
  return Object.freeze({
    investigationId: closing.investigationId, reportVersion: closing.reportVersion, reportId,
    outcome: "FAILED" as const, storyOutcome: null, failureCode, storyNotChecked: null, answerNotChecked: null,
    coveredRewrite: built.dossier?.coveredRewrite ?? null,
    dossierFingerprint: built.dossier?.fingerprint ?? "0".repeat(64),
    ladderStep: built.dossier?.ladderStep ?? 1, leftOut: built.dossier?.leftOut ?? 0,
    answerRounds: rounds.length, storyRounds: 0, writerLineage: null, checkerLineage: null,
    artifactRefs: Object.freeze(rounds.flatMap((round) => [round.writer.artifactRef, ...(round.checker === null ? [] : [round.checker.artifactRef])])),
    spentMicros, content: null
  });
}

async function spentOf(settings: InvestigationCloseSettings, rootRunId: string, log: Log): Promise<number> {
  try {
    return Math.max(0, await settings.admission.spentMicros(rootRunId));
  } catch (error) {
    log("INVESTIGATION_REPORT_SPEND_UNREAD", { runId: rootRunId, code: codeOf(error) });
    return 0;
  }
}

/** `endGame`: the one the written answer was told of (kept beside the version); absent or null: none. */
type Composed = Readonly<{ record: InvestigationReportRecord; payer: InvestigationReportPayer | null; endGame?: EndGame | null }>;

async function composeRecord(settings: InvestigationCloseSettings, closing: UnreportedClosing, log: Log, holds: () => boolean, retry: boolean): Promise<Composed> {
  const reportId = reportIdOf(settings, closing);
  const root = closing.rootRunId;
  const nothing: Built = Object.freeze({ dossier: null, failureCode: null });
  let read: InvestigationCloseInput | null = null;
  try {
    const earlier = await settings.reports.readOfRun(root);
    read = await settings.sources.inputOf(closing, earlier);
  } catch (error) {
    log("INVESTIGATION_REPORT_INPUT_UNREAD", { runId: root, code: codeOf(error) });
  }
  if (read === null) return { record: failedRecord(closing, reportId, "INVESTIGATION_REPORT_INPUT_UNREAD", nothing, 0, null), payer: null };
  const payer: InvestigationReportPayer = settings.payerOf === undefined ? Object.freeze({ ownerRef: null, free: read.free })
    : await settings.payerOf(closing, read);
  // The debate's end game is given to a private report's answer (its own field), counted in the fit; a dossier that cannot hold it is fitted as
  // today and the report is written as for a debate with none.
  let told = settings.publicReport === undefined ? read.answerEndGame ?? null : null;
  let built = await fitDossierToTokenLine(told === null ? read.input : { ...read.input, answerAskedFor: endGameText(told) }, settings.tokenCount, log);
  if (built.kind === "TOO_LARGE" && told !== null) {
    log("INVESTIGATION_REPORT_END_GAME_LEFT_OUT", { runId: root, bodyBytes: built.bodyBytes });
    told = null;
    built = await fitDossierToTokenLine(read.input, settings.tokenCount, log);
  }
  if (built.kind === "TOO_LARGE") {
    log("INVESTIGATION_REPORT_DOSSIER_TOO_LARGE", { runId: root, bodyBytes: built.bodyBytes });
    return { record: failedRecord(closing, reportId, "INVESTIGATION_REPORT_DOSSIER_TOO_LARGE", nothing, 0, null), payer };
  }
  const dossier = built;
  const done: Built = Object.freeze({ dossier, failureCode: null });
  // A debate run on the AIs of one company (its root's receipt) is reported within that company: its own writer and checker, backup
  // writers of the company, no backup checker; an AI of another company that can be reached again takes over the checks. Any other root:
  // the configured writer and checker, as before.
  const seats = await checkedStepSeatsOf(settings.roles, root, payer.free, settings.writerRoleRef, settings.checkerRoleRef);
  const { writer } = seats;
  if (writer === null || seats.checker === null) return { record: failedRecord(closing, reportId, "INVESTIGATION_REPORT_ROLE_UNAVAILABLE", done, 0, null), payer };
  // Each try of a late version asks under a subject of its own (`<subject>:try-<n>`, so its call allowance is its own) and replays
  // every call an earlier try was answered. A first closing, or one run again after a runner stopped, asks under its own subject, as before.
  const base = investigationReportSubjectOf(reportId);
  const earlier = settings.lateWork === undefined || !retry ? [] : await settings.lateWork.trySubjectsOf(root, base).catch(() => []);
  const subject = trySubjectOf(base, earlier);
  const book = settings.replayBookOf === undefined ? null
    : await settings.replayBookOf(root, earlier.length === 0 ? base : earlier).catch(() => null);
  const resumed = seats.resumedFrom(book);
  const checker = resumed.checker ?? seats.checker;
  const reserve = settings.reserveMicros[payer.free ? "free" : "paid"];
  // The plan's reserve by the real-spend rule (`decideRealSpendEnvelope`): a call is admitted while what this closing has really
  // spent is below the reserve, and that spend plus the projection of the one call it sends at a time may not pass twice the
  // reserve (a call charged above its projection passes that by its own shortfall). A plans row with no reserve (0) admits
  // nothing, as before. The closing's total holds its own answered charges only (INVESTIGATION_REPORT, or PUBLIC_REPORT for a
  // public report): a report try that timed out is booked as the run's STORY_UNANSWERED and never reaches it, so there is no
  // unanswered total to add here.
  const admitted = async (callSiteKey: string, projected: number): Promise<void> => {
    // Before every send, a repair of a reply included: nothing is asked for a version another program may be writing.
    if (!holds()) throw claimLost();
    const spent = await spentOf(settings, root, log);
    const decision = reserve < 1 ? null
      : decideRealSpendEnvelope({ spentMicros: spent, unansweredMicros: 0, inFlightMicros: 0, projectedMicros: projected,
        ceilingMicros: reserve });
    if (decision === null || decision.kind === "WOULD_CROSS") {
      const reason = decision === null ? "NO_RESERVE" : decision.reason;
      log("INVESTIGATION_REPORT_CEILING", { runId: root, callSiteKey, spentMicros: spent, projectedMicros: projected, reserve, reason });
      // The PDF's graphics are an extra: refusing them costs the person nothing the team must look at.
      if (callSiteKey !== investigationReportCallSiteKey("GRAPHIC", 1)) teamAlarm(END_STEP_CEILING_REFUSED, { code: INVESTIGATION_REPORT_CEILING_CODE, reason, ceiling: payer.free ? "FREE_RESERVE" : "PAID_RESERVE",
        runId: root, reportId, callSiteKey, spentMicros: spent, projectedMicros: projected, ceilingMicros: reserve });
      throw new TypedDomainError(INVESTIGATION_REPORT_CEILING_CODE, "The closing keeps to its plan's reserve");
    }
  };
  const attemptMicros = settings.admission.attemptMicros;
  const send = async (maker: StoryRoleMaker, request: ProviderCallRequest): Promise<ProviderCallResult> => {
    await admitted(request.callSiteKey, settings.admission.projectedMicros(request));
    const gateway = book === null ? maker.provider : replayingGateway(book, maker.provider);
    // Every later send inside the call (a repair, a length retry, the structure-repair model's copy) is admitted the same way, on
    // what the gateway is about to send, with what this closing has been charged by then; the call's first send was admitted above.
    const admitAttempt = attemptMicros === undefined ? undefined : async (attempt: AttemptProjection): Promise<void> => {
      if (attempt.attempt === 1 && attempt.callSiteKey === request.callSiteKey && attempt.providerRef === request.providerRef) return;
      await admitted(attempt.callSiteKey, attemptMicros(attempt));
    };
    return gateway.call(admitAttempt === undefined ? request : { ...request, admitAttempt });
  };
  const language = read.input.question.language;
  const seed = settings.closingSeed?.() ?? cryptoRandomBytes(32);
  const written = await writeInvestigationReport({
    ...(settings.publicReport === undefined ? {} : { callSiteOf: settings.publicReport.callSiteOf }),
    runId: root, subjectItemId: subject, contractHash: settings.contractHash ?? engineContractHash(),
    maxRounds: payer.free ? INVESTIGATION_REPORT_POLICY.freeMaxRounds : INVESTIGATION_REPORT_POLICY.maxRounds,
    free: payer.free, later: read.input.earlier !== null,
    // V4 start step, Task 50c: the root's stated goal; the answer's writer and check are the goal versions, the story as before.
    goalStated: read.goalStated === true,
    // The end game, stage 1: the answer's writer and its check are told of it.
    ...(told === null ? {} : { endGame: true as const }),
    // A backup is one of the AIs the run's own settings seat on its plan side; every configured member's company is still known.
    writer, checker, backupCandidates: seats.backupCandidates, backupMakers: seats.backupMakers, ...resumed.oneCompany,
    material: dossier.material, send, guard: investigationReportGuard, randomBytes: closingRandomBytes(seed),
    answerLanguageCheck: replyLanguageCheckFor(read.questionLine, language, REPORT_ANSWER_PROSE),
    storyLanguageCheck: replyLanguageCheckFor(read.questionLine, language, REPORT_STORY_PROSE),
    checkerLanguageCheck: replyLanguageCheckFor(read.questionLine, language, REPORT_CHECKER_PROSE),
    log: (event, detail) => log(event, { runId: root, ...detail })
  }).finally(seats.over);
  /**
   * The PDF's graphics (design 2026-12-17): one call to the report's writer over the finished texts, then code's checks. Nothing it does can
   * cost the report: a refused, failed or unreadable call is logged and the version stands with no graphic. A public debate's report has
   * none: the release that must stay a way back reads the page's copy strictly (tests/unit/way-back-release-reads-public-copies.test.ts).
   */
  const graphicsOf = async (): Promise<Readonly<{ drawn: readonly ReportGraphic[]; artifactRefs: readonly string[] }>> => {
    const step = written.answer.outcome;
    const told = written.story?.outcome;
    if (settings.publicReport !== undefined || step.outcome === "FAILED") return { drawn: [], artifactRefs: [] };
    const storyBody = told === undefined || told.outcome === "FAILED" ? null : told.body;
    const texts = [...(storyBody === null ? [] : [storyBody.short_answer]), ...step.body.segments.map((segment) => segment.text),
      ...(storyBody === null ? [] : [storyBody.what_would_change, ...storyBody.still_open])];
    try {
      const material = withQuestionLanguageField([
        { name: "question", content: read.questionLine },
        ...(storyBody === null ? [] : [{ name: "short_answer", content: storyBody.short_answer }]),
        { name: "answer", content: step.body.segments.map((segment) => segment.text).join("\n\n") },
        ...(storyBody === null ? [] : [{ name: "would_change", content: storyBody.what_would_change }]),
        ...(storyBody === null || storyBody.still_open.length === 0 ? [] : [{ name: "still_open", content: storyBody.still_open.join("\n") }])
      ], language);
      const result = await send(writer, reportGraphicRequest({ runId: root, subjectItemId: subject, contractHash: settings.contractHash ?? engineContractHash(),
        providerRef: writer.providerRef, material, guard: investigationReportGuard }));
      const reading = readReportGraphics(decodedReportGraphics(result.content), texts, read.questionLine, replyLanguageCheckFor(read.questionLine, language, REPORT_GRAPHIC_PROSE));
      log("INVESTIGATION_REPORT_GRAPHICS", { runId: root, drawn: reading.graphics.map((graphic) => graphic.kind), leftOut: reading.dropped });
      return { drawn: reading.graphics, artifactRefs: [result.rawArtifactRef] };
    } catch (error) {
      log("INVESTIGATION_REPORT_GRAPHICS_FAILED", { runId: root, code: codeOf(error) });
      return { drawn: [], artifactRefs: [] };
    }
  };
  const graphics = await graphicsOf();
  const spentMicros = await spentOf(settings, root, log);
  const answer = written.answer.outcome;
  if (answer.outcome === "FAILED") {
    log("INVESTIGATION_REPORT_ANSWER_FAILED", { runId: root, failureCode: answer.failureCode, cause: answer.cause });
    return { record: failedRecord(closing, reportId, investigationReportFailureCode(answer.failureCode), done, spentMicros, written.answer), payer };
  }
  /** The code that kept the answer's checker from ever being asked, when the paid answer is served not checked; else null. */
  let answerNotChecked: string | null = null;
  if (answer.notChecked === true) {
    // The answer's checker could not be asked because of the 100K line: the paid answer is kept, its row marked (migration 0260) and naming
    // no checker, so the report's page and PDF say a second AI could not check it, and the team is alarmed. Never retried as late work: the
    // version is written. Nothing more is asked or charged for it.
    answerNotChecked = notCheckedCodeOf(answer.laterFailure?.cause);
    log(INVESTIGATION_REPORT_ANSWER_NOT_CHECKED, { runId: root, servedRound: answer.servedRound, cause: answerNotChecked });
    teamAlarm(INVESTIGATION_REPORT_ANSWER_NOT_CHECKED, { code: answerNotChecked, runId: root, reportId, servedRound: answer.servedRound });
  }
  const storyOutcome = written.story?.outcome ?? null;
  const story = storyOutcome === null || storyOutcome.outcome === "FAILED" ? null : storyOf(storyOutcome.body, dossier);
  /** The code that kept the story's checker from ever being asked, when the paid story is served not checked; else null. */
  let storyNotChecked: string | null = null;
  if (storyOutcome !== null && storyOutcome.outcome === "FAILED") {
    // N14: a missing story is a defect to prevent; the backup ran already. The version keeps the answer alone.
    log("INVESTIGATION_REPORT_STORY_FAILED", { runId: root, failureCode: storyOutcome.failureCode, cause: storyOutcome.cause });
  } else if (storyOutcome !== null && storyOutcome.notChecked === true) {
    // The story's checker could not be asked because of the 100K line: the paid story is kept, stored with its mark (migration 0259)
    // so the report's page and PDF say a second AI could not check it, and the team is alarmed (the owner's rule: a check of ours must
    // not end work a person paid for). Nothing more is asked or charged for it. A story the contract refuses to store is not served,
    // so it carries no mark.
    const cause = notCheckedCodeOf(storyOutcome.laterFailure?.cause);
    if (story !== null) storyNotChecked = cause;
    log(INVESTIGATION_REPORT_STORY_NOT_CHECKED, { runId: root, servedRound: storyOutcome.servedRound, cause });
    teamAlarm(INVESTIGATION_REPORT_STORY_NOT_CHECKED, { code: cause, runId: root, reportId, servedRound: storyOutcome.servedRound });
  }
  // A source the contract refuses leaves the list, so a point's numbers follow the places that remain.
  const places = new Map<number, number>();
  const sources = dossier.sources.flatMap((source, at) => {
    // A page's address the contract cannot serve costs the address, not the source.
    const parsed = InvestigationReportSourceSchema.safeParse(source);
    const plain = parsed.success ? parsed : InvestigationReportSourceSchema.safeParse({ ...source, link: null });
    if (!plain.success) return [];
    places.set(at, places.size);
    return [plain.data];
  });
  const content: InvestigationReportContent = fittedReportContent(Object.freeze({
    v: 1 as const,
    answer: InvestigationReportAnswerSchema.parse({ segments: answer.body.segments.map((segment) => segment.text) }),
    story,
    sources,
    paths: dossier.paths.flatMap((path) => {
      const placed = path.points === undefined ? path : { ...path, points: path.points.map(({ codes, ...point }) => ({ ...point,
        text: wordsWithSourceNumbers(point.text, new Map((codes ?? []).flatMap(({ code, place: at }) => {
          const place = places.get(at);
          return place === undefined ? [] : [[code, place + 1] as const];
        }))),
        sources: point.sources.flatMap((at) => { const place = places.get(at); return place === undefined ? [] : [place]; }) })) };
      const parsed = InvestigationReportPathSchema.safeParse(placed);
      if (parsed.success) return [parsed.data];
      // A detail the contract refuses (a runaway text) costs the details, not the path. V4 start step, Task 55b: a path debate's path
      // id, trust word and own words stay, each when it parses; Task 55f: and the mark of a dig on the main question.
      const base = { line: path.line, summary: path.summary, fate: path.fate, level: path.level };
      const kept = (["path_id", "trust", "own", "under"] as const).reduce<Record<string, unknown>>((bare, member) => {
        if (path[member] === undefined) return bare;
        return InvestigationReportPathSchema.safeParse({ ...bare, [member]: path[member] }).success ? { ...bare, [member]: path[member] } : bare;
      }, base);
      const bare = InvestigationReportPathSchema.safeParse(kept);
      return bare.success ? [bare.data] : [];
    }),
    shortened: dossier.ladderStep > 1,
    ...(graphics.drawn.length === 0 ? {} : { graphics: graphics.drawn }),
    ...(settings.publicReport === undefined ? {} : { state: answer.outcome, web_checked: dossier.sources.length > 0 })
  }));
  const sealed = await settings.seal(root, reportId, content);
  const servedAnswer = written.answer.rounds.find((round) => round.round === answer.servedRound)!;
  const rounds = [...written.answer.rounds, ...(written.story?.rounds ?? [])];
  const askRefs = written.answer.askArtifactRef === null ? [] : [written.answer.askArtifactRef];
  return { payer, endGame: told, record: Object.freeze({
    investigationId: closing.investigationId, reportVersion: closing.reportVersion, reportId,
    outcome: answer.outcome as InvestigationReportOutcome,
    storyOutcome: storyOutcome === null ? "FAILED" : storyOutcome.outcome,
    failureCode: null,
    storyNotChecked,
    answerNotChecked,
    coveredRewrite: dossier.coveredRewrite,
    dossierFingerprint: dossier.fingerprint, ladderStep: dossier.ladderStep, leftOut: dossier.leftOut,
    answerRounds: written.answer.rounds.length, storyRounds: written.story?.rounds.length ?? 0,
    writerLineage: lineageRecord(servedAnswer.writer.lineage),
    checkerLineage: servedAnswer.checker === null ? null : lineageRecord(servedAnswer.checker.lineage),
    artifactRefs: Object.freeze([...askRefs, ...rounds.flatMap((round) => [round.writer.artifactRef, ...(round.checker === null ? [] : [round.checker.artifactRef])]), ...graphics.artifactRefs].slice(0, 64)),
    spentMicros: Math.min(spentMicros, 100_000_000),
    content: sealed
  }) };
}

/** The story as it is stored: card refs turned back into the digs' runs, a paragraph naming none left out. */
function storyOf(draft: ReportStoryDraft, dossier: Dossier): InvestigationReportStory | null {
  const parsed = InvestigationReportStorySchema.safeParse({
    short_answer: draft.short_answer,
    what_would_change: draft.what_would_change,
    how_it_went: draft.how_it_went.flatMap((entry) => {
      const runId = dossier.cardRuns.get(entry.card);
      return runId === undefined ? [] : [{ dig_run_id: runId, paragraph: entry.paragraph }];
    }),
    still_open: [...draft.still_open]
  });
  return parsed.success ? parsed.data : null;
}

/** One pass of the closing sweep: every unreported closing, oldest first. */
export async function sweepInvestigationClosings(settings: InvestigationCloseSettings, limit: number = INVESTIGATION_CLOSE_DEFAULTS.limit)
  : Promise<Readonly<{ listed: number; outcomes: readonly InvestigationCloseOutcome[] }>> {
  const log = safeLog(settings);
  let listed: readonly UnreportedClosing[];
  try {
    listed = await settings.reports.readUnreported(limit);
  } catch (error) {
    log("INVESTIGATION_REPORT_SWEEP_UNREAD", { code: codeOf(error) });
    return Object.freeze({ listed: 0, outcomes: [] });
  }
  // Late, not lost (0242): the late closings to act on come from their own due time, never in the ordinary list's places.
  let late: readonly UnreportedClosing[] = [];
  try {
    late = settings.lateWork?.readDue === undefined ? [] : await settings.lateWork.readDue(limit);
  } catch (error) {
    log("INVESTIGATION_REPORT_LATE_UNREAD", { code: codeOf(error) });
  }
  const outcomes: InvestigationCloseOutcome[] = [];
  for (const closing of [...listed, ...late]) outcomes.push(await closeInvestigation(settings, closing));
  return Object.freeze({ listed: listed.length + late.length, outcomes: Object.freeze(outcomes) });
}

/**
 * The story stage's poke (index.ts): a member of an investigation settled (its story or its path rewrite is stored), so a
 * closing waiting on it may start now rather than at the next sweep. Never rejects.
 */
export async function pokeInvestigationClosing(settings: InvestigationCloseSettings | undefined, runId: string): Promise<void> {
  if (settings === undefined) return;
  try {
    const waiting = await settings.reports.readWaiting(runId);
    if (waiting === null) return;
    const open = (await settings.reports.readUnreported(INVESTIGATION_CLOSE_DEFAULTS.limit))
      .filter((closing) => closing.investigationId.toLowerCase() === waiting.investigation_id.toLowerCase());
    for (const closing of open) await closeInvestigation(settings, closing);
  } catch (error) {
    safeLog(settings)("INVESTIGATION_REPORT_POKE_FAILED", { runId, code: codeOf(error) });
  }
}

/** The sweep at boot and every `everyMs` (default 1 minute), one pass at a time; none while `paused()`. */
export function startInvestigationCloseSweep(settings: InvestigationCloseSettings & Readonly<{ everyMs?: number; paused?: () => boolean }>)
  : Readonly<{ stop: () => void; idle: () => Promise<void> }> {
  let running: Promise<unknown> = Promise.resolve();
  let busy = false;
  const pass = (): void => {
    if (busy || settings.paused?.() === true) return;
    busy = true;
    running = sweepInvestigationClosings(settings).catch(() => undefined).finally(() => { busy = false; });
  };
  pass();
  const timer = setInterval(pass, settings.everyMs ?? INVESTIGATION_CLOSE_DEFAULTS.everyMs);
  timer.unref?.();
  return Object.freeze({ stop: () => { clearInterval(timer); }, idle: () => running.then(() => undefined) });
}

/** Whether a stored version's opened content is one this file wrote (the earlier report's answer, F8). */
export function storedReportAnswerOf(value: unknown): readonly string[] | null {
  if (typeof value !== "object" || value === null || (value as { v?: unknown }).v !== 1) return null;
  const answer = InvestigationReportAnswerSchema.safeParse((value as { answer?: unknown }).answer);
  return answer.success ? answer.data.segments : null;
}
