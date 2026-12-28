import { createHash } from "node:crypto";
import {
  DIG_LEVEL_MAX, WEB_CONTRACT_LIMITS, type DigResult, type DigResultBasis, type DigStillOpen, type MakerLineage, type PublicDigCheckedPoint, type PublicDigSource, type StoryFate
} from "@debateai/contract";
import { webExtractTextRef, type PathLineBaseKind, type PathLineEntry, type PathRewriteRecord, type PostgresDigModelRunnerRepository,
  type PostgresTreeUpdateRunnerRepository, type RewriteTurnRead, type WebSealed } from "@debateai/db";
import { TypedDomainError, replyLanguageCheckFor, teamAlarm } from "@debateai/kernel";
import type { ProviderCallRequest, ProviderCallResult, TokenCounter } from "@debateai/providers";
import { PATH_REWRITE_POLICY } from "@debateai/register";
import {
  PATH_REWRITE_CHECKER_PROSE, PATH_REWRITE_V4_PROSE, notCheckedCodeOf, pathRewriteFailureCode, servedPathRewriteBody, storyCheckNeverAsked, writePathRewrite, type PathRewriteDraft,
  type PathRewriteWritten, type StoryBackupCandidate, type StoryNodeEnrichment, type StoryRoleMaker, type StoryWriteInput
} from "@debateai/story";
import {
  DIG_SUGGESTIONS_ASKS, writeFirstDebateSuggestions, type DigPathSuggestions, type DigSuggestionsJob, type OwedSuggestions,
  type PathSuggestionsRefresh, type PathSuggestionsStore
} from "./dig-suggestions-step.js";
import { engineContractHash } from "./engine-contracts.js";
import { fitRewriteToTokenLine } from "./token-line.js";
import {
  dugPointOf, pathRewriteDigPathsOf, pathRewriteDigPathsOfDig, pathRewriteDigPathsOfRoots, pathRewriteGuard, type PathRewriteDigPath, type PathRewriteExtract,
  type PathRewriteParentPath, type PathRewritePick, type PathRewriteQuestion
} from "./path-rewrite-material.js";
import { resultOfRewrite } from "./path-change.js";
import { holdRunPassages, releaseRunPassages } from "./passage-record.js";
import { replayingGateway, type ReplayBook } from "./run-replay.js";
import { DIG_RESULT_RETRY, failureIsDelayed, trySubjectOf, type DelayedDigs } from "./dig-retry.js";
import { leaseWhile, requestUnder, writtenWhile, type ProgramClaim } from "./program-claim.js";
import { webStepRowId } from "./web-step.js";
import { checkedStepSeatsOf, finalStepSeatsOf, type OneCompanyStepSeats, type ReturnedCheckers } from "./final-step-backups.js";

/**
 * THE PATH REWRITE (dig-model revision 2026-10-30, task W3-5; owner answers Q-D1 to Q-D14). When a dig's run settles (an
 * ask with a parent), it keeps its points AND its AI-written answer text; only its story is dropped (Q-D13). In the
 * story's place, after the run's lease is released (index.ts, the after-settle branch), the runner rewrites the path the
 * dig was dug from:
 *  1. it takes the path's turn (0134's identity.take_path_rewrite_turn): the rewrites of one path are written one after
 *     another, in the order their digs finished;
 *  2. it waits until its turn is at the FRONT, then reads the path's current text on the turn's base (the newest checked
 *     rewrite before it, or the story's line and fate) and builds the material (path-rewrite-material.ts);
 *  3. the writer (Claude Haiku 5.5, draft 5.1) and the checker (GLM, draft 5.2; Luna later) run at most 2 rounds (1 on
 *     Free, Q-D14), then a backup writer of another maker, as the story does (packages/story/src/path-rewrite.ts);
 *  4. it stores ONE row (identity.record_path_rewrite), its text sealed under the DIG's run key. EVERY turn ends with a
 *     row: when every writer failed, or the parent path or the dig's own material could not be read, the row is FAILED
 *     and the path keeps its text; otherwise later digs of the path would wait for ever. A turn whose store cannot be read
 *     or written at all is left to the sweep (path-rewrite-sweep.ts, W3-7), which writes it once the store answers.
 *  5. once the row is stored, the `afterRewrite` hook; and the suggestions: the AI's for the dig's own paths (`suggest`; none on
 *     Free, none at level 10) and the rewritten path's again (`refreshSuggestions`);
 *  6. R22 decisions 2 and 3: when the rewrite really changed the path, the path above is rewritten too and, at the first debate, the
 *     main answer (`afterStored`, path-climb.ts). With the tree's settings the turn in 1 and 2 is held to the path's whole line (0138).
 * The suggestions in 5 are never in front of the row or the climb: the rewrite is what the person waits for, and the suggestions are a
 * small extra whose calls can take minutes. The checked rewrite is stored as soon as it is written, and the suggestion calls run BESIDE
 * the climb; the climb marks the dig settled only once they are in and none is left to ask again (`afterStored`'s `alongside`), and
 * this task ends only then, so the sweep never starts a second copy beside them. A runner that stops in between leaves them to the
 * tree's sweep (`owedDigSuggestions`), which also asks again for a failed set.
 *
 * W3-7: before it takes its turn, the dig's own paths are stored (0135's identity.path_rewrite_input, `recordInput`), so
 * a rewrite whose runner stopped is built again by the sweep from the store alone, byte for byte, its answered calls
 * replayed. WAITING behind an earlier dig holds this task at most `wait.maxWaitMs` (10 minutes, polling every 5 seconds);
 * past it the turn is left to the sweep, which writes it once it reaches the front.
 *
 * MONEY: every call is the dig's run's, on the story lane at `PATH_REWRITE:WRITER:{round}` / `PATH_REWRITE:CHECKER:{round}`,
 * charged as spend source PATH_REWRITE inside the dig's estimate and never walled. The gateway's scope for those call
 * sites and the PATH_REWRITE money seam belong to the W3-2 lane (packages/budget model-spend.ts and its runner hook):
 * until they land, the gateway refuses these call sites before anything is sent or spent, and the rewrite is stored FAILED.
 *
 * REPLAY: the material is built by code, so a resumed rewrite sends byte-identical prompts (the replay book's fingerprint,
 * fence and canary masked), and the dig's recorded rewrite calls are answered from the record, free (`replayBookOf`).
 *
 * It never rejects: whatever a provider, the store or a defect does is logged by code and ids only.
 */

export type PathRewriteDig = Readonly<{
  parentRunId: string;
  /** The path the dig's picks came from (Q-D1: one path). */
  positionRef: string;
  /** 1 to 10. */
  level: number;
  /** Free runs one round (Q-D14). */
  free: boolean;
  /** The investigation's main question with its step-2 lines and the reading level. */
  question: PathRewriteQuestion;
  picks: readonly PathRewritePick[];
  /** The dig's own question line as asked (path-rewrite-material.ts `digQuestion`); absent: not read. */
  digQuestion?: string;
  /** False when its stored picks could not be read (then `picks` is empty, and nothing may take that for "nothing typed"); absent: read. */
  picksRead?: boolean;
}>;

/** What the rewrite reads besides the settled run's own snapshot. */
export type PathRewriteSources = Readonly<{
  /** The settled run as a dig, or null when it is none (a first debate: it gets its story). */
  digOf: (runId: string) => Promise<PathRewriteDig | null>;
  /**
   * The parent path on `baseRewriteId` (the newest checked rewrite before the dig's turn) or `baseUpdateId` (R22: the climb's row that
   * is the path's newest text); both null: the story's line, or a dig's path as that dig's rewrite wrote it.
   */
  parentPathOf: (input: Readonly<{ parentRunId: string; positionRef: string; baseRewriteId: string | null; baseUpdateId?: string | null }>) => Promise<PathRewriteParentPath>;
  /** The second AI's reviews of the dig's points (the story's enrichment reader). */
  readEnrichment: (input: Readonly<{ runId: string; nodes: readonly Readonly<{ nodeId: string; judgeArtifactRef: string | null }>[] }>)
    => Promise<ReadonlyMap<string, Pick<StoryNodeEnrichment, "reviewOutcome">>>;
  /** The checked extracts the dig's own points cite, by point id; absent: none. */
  digExtractsOf?: (runId: string, pointIds: readonly string[]) => Promise<ReadonlyMap<string, readonly PathRewriteExtract[]>>;
  /**
   * V4 start step, Task 55: the dig's roots in force when it is itself a path debate (0160's `readPathRoots`, by root index), each by
   * its path id b<n>; none (empty, or absent): an R22 dig, whose own paths are its positions in the judges' order.
   */
  pathRootsOf?: (runId: string) => Promise<readonly Readonly<{ ref: string; rootNodeId: string }>[]>;
  /**
   * A path-debate dig's own paths rebuilt from what its settled run stored (0160's roots in force, the nodes and arrows under each), for
   * a dig whose paths read from its snapshot came out empty; `answered`: the dig has a path whose answer so far is finished, so it has
   * something to write back. Absent: no rebuild.
   */
  digPathsFromStore?: (runId: string) => Promise<Readonly<{ digPaths: readonly PathRewriteDigPath[]; answered: boolean }>>;
  /** Each of a path-debate dig's paths' own verdict (its answer so far's fate), by path id. Absent: none read. */
  digVerdictsOf?: (runId: string) => Promise<ReadonlyMap<string, StoryFate>>;
  /** W3-7 (0135): stores the dig's own paths and its work item before it takes its turn; absent: nothing stored. */
  recordInput?: (runId: string, workItemId: string, digPaths: readonly PathRewriteDigPath[]) => Promise<string>;
  /** W3-7: what `recordInput` stored, for the sweep; null when nothing was. */
  storedInputOf?: (runId: string) => Promise<PathRewriteStoredInput | null>;
  /**
   * What the dig's own finished rewrite says it changed, sentence by sentence, as its row seals it (`what_changed`): what its own
   * suggestions are told. Null when the dig has no finished rewrite of its own (none yet, FAILED, or none at all). For the tree's sweep.
   */
  ownWhatChangedOf?: (digRunId: string) => Promise<readonly string[] | null>;
  /**
   * W3-7: the codes a FAILED row needs when the parent path's text cannot be read: the answer version and the fate the
   * path had, from clear columns only. Absent or failing: UNKNOWN_PARENT_CODES (a FAILED row's fate is never served).
   */
  parentCodesOf?: (input: Readonly<{ parentRunId: string; positionRef: string; baseRewriteId: string | null }>)
    => Promise<Readonly<{ answerVersion: number; fate: StoryFate }>>;
}>;

/** W3-7: the dig's own paths as its settled run gave them to the rewrite, and the work item its calls name. */
export type PathRewriteStoredInput = Readonly<{ workItemId: string; digPaths: readonly PathRewriteDigPath[] }>;

/** The members a rewrite may call: the run's own (after settle) or the runner's configured ones (the sweep). */
export type PathRewriteRoles = Pick<StoryWriteInput, "resolveProvider" | "backupCandidates" | "backupMakers"> & Readonly<{
  /**
   * Configured members only: the backups of one run on its plan side, the members its own settings version seats, in the configured
   * order (final-step-backups.ts). Absent: `backupCandidates` for every run.
   */
  backupCandidatesOf?: (runId: string, free: boolean) => readonly StoryBackupCandidate[];
  /**
   * A run's one-company seats, when its receipt says one company (final-step-backups.ts `oneCompanyOf`); null for every other run.
   * Absent: no run is read, every step keeps today's roles.
   */
  oneCompanyOf?: (runId: string) => Promise<OneCompanyStepSeats | null>;
  /**
   * The AIs of other companies that can check a one-company run's step now (final-step-backups.ts); it waits a bounded time for one look.
   * Absent: nobody looks, and such a step is checked within its company.
   */
  returnedFor?: (runId: string) => Promise<ReturnedCheckers>;
}>;

/** W3-7: the digs a rewrite is running for in this process, so the sweep never starts a second copy (paid twice). */
export type PathRewriteInFlight = Readonly<{ begin: (digRunId: string) => (() => void) | null; has: (digRunId: string) => boolean }>;
export function createPathRewriteInFlight(): PathRewriteInFlight {
  const running = new Set<string>();
  return Object.freeze({
    begin: (digRunId: string) => {
      const key = digRunId.toLowerCase();
      if (running.has(key)) return null;
      running.add(key);
      return () => { running.delete(key); };
    },
    has: (digRunId: string) => running.has(digRunId.toLowerCase())
  });
}

export type PathRewriteTurns = Pick<PostgresDigModelRunnerRepository, "takeRewriteTurn" | "readRewriteTurn" | "recordRewrite">
  & Partial<Pick<PostgresDigModelRunnerRepository, "takeRewriteTurnAttempt">>;

/** R22 decision 2 (0138): a path's one line across a dig's own rewrite and the climb's rows. */
export type PathRewriteLine = Pick<PostgresTreeUpdateRunnerRepository, "readLine" | "recordRewriteInLine">
  & Partial<Pick<PostgresTreeUpdateRunnerRepository, "recordRewriteAttempt">>;
export type PathLineBase = Readonly<{ kind: PathLineBaseKind; id: string }>;

/**
 * Where one turn stands in its path's line, from the line as 0138 lists it (each path's turns in order): how many earlier turns hold it,
 * and the path's text it writes on (the newest finished, visible one before it), the rule identity.path_line_front keeps. Null: it is not listed.
 * `closed`: rows listed as hidden that the store still counts (own-page-rows.ts `closedRowsOf`), when the row it is to name is asked for.
 */
export function pathLineFrontOf(entries: readonly PathLineEntry[], positionRef: string, isOwn: (entry: PathLineEntry) => boolean, closed: ReadonlySet<string> = new Set()):
  Readonly<{ waiting: number; base: PathLineBase | null }> | null {
  const path = entries.filter((entry) => entry.position_ref === positionRef);
  const own = path.findIndex(isOwn);
  if (own < 0) return null;
  const before = path.slice(0, own);
  const newest = before.filter((entry) => (entry.state === "READY" || entry.state === "READY_WITH_RESERVATION") && !entry.held
    && entry.entry_id !== null && (!entry.hidden || closed.has(entry.entry_id.toLowerCase()))).at(-1);
  return Object.freeze({
    waiting: before.filter((entry) => entry.state === "WRITING" || entry.held).length,
    base: newest === undefined ? null : Object.freeze({ kind: newest.source, id: newest.entry_id! })
  });
}

/** The rewrite's text, as it is sealed (refs already turned back into ids; never a ref, never a score). */
export type PathRewriteContent = Readonly<{
  text: Readonly<{ line: string; summary: string; fate: StoryFate }>;
  what_changed: readonly string[];
  view_reason: string | null;
  dig_paths: readonly Readonly<{ position_ref: string; line: string; fate: StoryFate }>[];
  /**
   * W4-8 (owner Q-D3): every point "What the dig changed" rests on, by its real id (the path's own and the dig's), each
   * once in the order the sentences name them. The server counts the rewritten path's trust words over the path's own
   * points and these. A rewrite sealed before W4-8 has none, and reads as resting on none.
   */
  rests_on: readonly string[];
  /**
   * What the AI offered to dig into on each of the dig's own paths, in a row whose sealed text carries them. This code seals none: each
   * path's set is in the suggestions store (dig-suggestions-step.ts `writeOwnPathSuggestions`), so the row can be stored without
   * waiting for those calls.
   */
  dig_suggestions?: readonly DigPathSuggestions[];
  /**
   * Decision 13: on a public dig's own rewrite, its paths' points, as the page will show them, and the sources they cite (public-dig-sources.ts;
   * absent when they cite none, and on a row sealed before the list was kept), and the points checked against the page their locator
   * names, each by its place and that page's code (absent when none, and on a row sealed before the marks were kept).
   */
  public_points?: readonly Readonly<{ position_ref: string; points: readonly PathRewriteDigPath["points"][number][]; sources?: readonly PublicDigSource[];
    checked?: readonly PublicDigCheckedPoint[] }>[];
  /**
   * What the dig gave back, on a dig's own rewrite written by the v4 writer: its result word (code's, `resultOfRewrite`), what it settled
   * (absent when nothing) and the narrower point it left open (absent when none). A row sealed before them, and a climb's row, has none;
   * every reader reads them member by member, so a release that does not know them reads the row as before.
   */
  result?: DigResult;
  /** What the result rests on (`basisOf`): SOURCES when a point it rests on cites a checked source, else REASONING. Beside `result`. */
  basis?: DigResultBasis;
  settled?: string;
  still_open?: DigStillOpen;
  /**
   * Migration 0260: on a public dig's own rewrite served with no check (its checker could never be asked), as its row's mark says; the page's
   * copy carries it so the public page says so. Absent: checked. Read member by member, so a release that does not know it reads the row as before.
   */
  not_checked?: true;
  /** Beside `not_checked`: the row's mark, its code, so a round written from this text (0250's re-opened dig) keeps the same mark. */
  not_checked_code?: string;
}>;

/** What W4-3's hook is handed once the row is stored. */
export type PathRewriteSettled = Readonly<{
  digRunId: string; parentRunId: string; positionRef: string; level: number; outcome: PathRewriteRecord["outcome"];
  /** The dig's own paths (the suggestions are for them). */
  digPathRefs: readonly string[];
}>;

export type PathRewriteRunnerSettings = Readonly<{
  /** Decision 28: Anthropic's free token count for the writer's calls; absent: the byte guard alone. */
  tokenCount?: TokenCounter;
  sources: PathRewriteSources;
  turns: PathRewriteTurns;
  /** Seals the content under the DIG's run key (carrier PATH_REWRITE_CARRIER, primary key the rewrite id). */
  seal: (digRunId: string, rewriteId: string, content: PathRewriteContent) => Promise<WebSealed>;
  /** The writer's and the checker's provider refs (Haiku, GLM), resolved among the run's claim-eligible members. */
  writerRoleRef: string;
  checkerRoleRef: string;
  /** The dig's recorded rewrite calls, for a rewrite run again after its runner stopped; absent: nothing replayed. */
  replayBookOf?: (runId: string, workItemId: string | readonly string[]) => Promise<ReplayBook>;
  /** An answered call of these steps bought again: the earlier one's charge is the site's (0165). A try that got no answer stays charged. */
  waiveCalls?: (runId: string, attemptIds: readonly string[]) => Promise<void>;
  /**
   * The subjects the dig's run already has rewrite calls under: its work item's and each later try's (run-replay.ts `readTrySubjects`).
   * A try asks under a subject of its own (dig-retry.ts `trySubjectOf`) and replays every call an earlier try got answered, free: a
   * written draft is checked again, never written again. Absent: every try asks under the work item, as before.
   */
  trySubjectsOf?: (runId: string, base: string) => Promise<readonly string[]>;
  /**
   * 0197: the dig's later attempts (0196's rows; a private dig's are step REWRITE), oldest first. Absent: attempt 1 alone.
   */
  attemptsOf?: (digRunId: string) => Promise<readonly Readonly<{ attempt: number; step: string; writer_ref: string | null; checker_ref: string | null }>[]>;
  /** The tries of delayed digs in this process, shared with the sweeps (dig-retry.ts `delayedDigs`). Absent: every pass tries again. */
  delays?: DelayedDigs;
  /** How long after the dig's turn was taken a failure on our side becomes final (default `DIG_RESULT_RETRY.giveUpMs`). */
  giveUpMs?: number;
  now?: () => Date;
  /** The rows of the line the path's words are read from, when not all of it (path-climb.ts `TreeUpdatePorts.ownPageLineOf`). Absent: the whole line. */
  ownPageLineOf?: (runId: string, entries: readonly PathLineEntry[]) => Promise<readonly PathLineEntry[]>;
  /** The listed-as-hidden rows the store still counts before a turn (own-page-rows.ts `closedRowsOf`). Absent: none. */
  closedRowsOf?: (entries: readonly PathLineEntry[]) => Promise<ReadonlySet<string>>;
  /** Asked once when the dig's turn waits behind others (path-climb.ts `TreeUpdateSettings.endTurnsLeftOpen`). Absent: it waits, as before. */
  endTurnsLeftOpen?: (parentRunId: string, positionRef: string) => Promise<void>;
  /** How a turn behind another waits for the front (W3-7: 5 seconds, at most 10 minutes; then the sweep's). */
  wait?: Readonly<{ pollMs: number; maxWaitMs: number; sleep?: (ms: number) => Promise<void> }>;
  /** W3-7: shared with the sweep; absent: none kept (a test, or a runner without the sweep). */
  inFlight?: PathRewriteInFlight;
  /**
   * Which of two runner programs writes a dig just settled (program-claim.ts `ProgramClaim`): another program's sweep lists it once its last
   * AI call is 20 minutes old. It never waits for a claim, and works without one when none could be asked for. Absent: as without another.
   */
  claim?: ProgramClaim;
  /** engineContractHash(): absent, the code's own. */
  contractHash?: string;
  log?: (event: string, detail: Record<string, unknown>) => void;
  /** Decision 13: true when the settled run is a contribution to a public debate, and that pipeline ran for it. Absent: none. */
  publicDig?: (input: StoryWriteInput, lease: StepLease) => Promise<boolean>;
  isPublicDig?: (runId: string) => Promise<boolean>;
  /**
   * V4 start step, Task 57p (0169; the owner's answer of 8 Nov, "On each piece's record"): the settings version a run's calls are charged
   * under now, read from the runner's one run → version map (`runSettingsVersions.versionOf`, main.ts); each row written notes it for
   * the DIG, whose run its calls were charged to. Absent, or no version held for that run (local mode, tests): the row notes none (NULL).
   */
  settingsVersionOf?: (runId: string) => number | undefined;
  /** R22 decision 2: the path's whole line (absent: 0134's rows alone, a runner without the tree's settings). */
  line?: PathRewriteLine;
  /**
   * Once the dig's row is stored, the climb and the main answer (path-climb.ts). Never rejects. `alongside` is the suggestions' work,
   * running beside it (never rejects); the mark that nothing more is bought for the dig waits for it, and is not written while it
   * resolves to a failed set that may be asked again (`OwedSuggestions` with a time). `mine`: whether the dig is still this program's, when
   * it works under a claim (`rewriteWhile`).
   */
  afterStored?: (digRunId: string, lease: StepLease, alongside?: Promise<unknown>, mine?: () => boolean) => Promise<unknown>;
  /**
   * V4 start step, Task 55e (spec §4.4): once a run that got its story is settled (index.ts), a dig under the main question of a path
   * debate updates the main answer (path-climb.ts `advanceAfterStory`); a first debate and an R22 dig do nothing. Never rejects.
   * `alongside` is the run's first-debate suggestions, asked beside it (`suggestAndUpdateAfterStory`); the settled mark waits for them.
   */
  afterStory?: (runId: string, lease: StepLease, alongside?: Promise<unknown>) => Promise<unknown>;
  /**
   * Asked once the dig's row is stored and the dig is above level 10 (DIG_LEVEL_MAX): a dig there cannot be dug further.
   */
  afterRewrite?: (settled: PathRewriteSettled) => Promise<void> | void;
  /**
   * The AI's suggestions for the dig's own paths (dig-suggestions-step.ts `writeOwnPathSuggestions`): asked once the row is stored,
   * beside the climb, each path's set kept in the suggestions store; a call already answered is replayed free. Resolves to what they
   * left (`OwedSuggestions`). Never rejects. Absent: none.
   */
  suggest?: (input: DigSuggestionsJob) => Promise<unknown>;
  /** Once the row is stored, the rewritten path's suggestions again, beside the climb (dig-suggestions-step.ts `refreshPathSuggestions`). */
  refreshSuggestions?: (input: PathSuggestionsRefresh) => Promise<void>;
  /** A first debate's suggestions (0141), once its story is written. Absent: none. */
  firstDebateSuggestions?: Readonly<{
    store: PathSuggestionsStore;
    /** Free or not, and the story's "what would change it". */
    read: (runId: string) => Promise<Readonly<{ free: boolean; wouldChangeIt: string | null }>>;
  }>;
}>;

const DEFAULT_WAIT = Object.freeze({ pollMs: 5_000, maxWaitMs: 10 * 60_000 });
/**
 * W3-7: a FAILED row's codes when neither the parent's text nor its clear codes could be read. The table needs a version
 * and a fate before; a FAILED rewrite changes nothing and its fate is never served (the contract's FAILED entry has none).
 */
export const UNKNOWN_PARENT_CODES = Object.freeze({ answerVersion: 1, fate: "SET_ASIDE" as StoryFate });
const LOG_ERROR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/u;
const BARE_STEP = <T>(use: () => Promise<T>): Promise<T> => use();

function codeOf(error: unknown): string {
  if (error instanceof TypedDomainError) return error.code;
  const code = typeof error === "object" && error !== null ? (error as { readonly code?: unknown }).code : undefined;
  if (typeof code === "string" && /^[0-9A-Z_]{1,64}$/u.test(code)) return `DATABASE:${code}`;
  return error instanceof Error && LOG_ERROR_NAME.test(error.name) ? error.name : "UNTYPED";
}

/**
 * The rewrite's id, one per dig and attempt: the same on every run of the same attempt, so a second write is ALREADY. Attempt 1 keeps
 * the id a dig always had (0197 gave a private dig's rewrite later attempts).
 */
export function pathRewriteIdOf(digRunId: string, attempt = 1): string {
  const seed = attempt === 1 ? `debateai.path-rewrite.v1:${digRunId.toLowerCase()}` : `debateai.path-rewrite.v1:${digRunId.toLowerCase()}:attempt-${String(attempt)}`;
  const hex = createHash("sha256").update(seed, "utf8").digest("hex");
  const variant = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * The after-settle branch's one call (index.ts): true when the settled run is a dig, whose path rewrite then ran in the
 * story's place (stored, failed, or left waiting behind an earlier dig for the sweep); false when it is none, or when the
 * runner has no rewrite settings, or when whether it is a dig could not be read: the story is written as today. Never
 * rejects.
 */
/**
 * The roles a settled dig's own rewrite reads from its story's input: its members. A dig run on the AIs of one company (its story's
 * same-company backups say so, set from its receipt) keeps to that company: its story's own writer and checkers (the seats its answers had,
 * an AI of another company that can be reached again among them) and its members as backup writers (`oneCompanyOf`). Every other dig: the input as it is.
 */
export function rolesOfSettledRun(input: StoryWriteInput): PathRewriteRoles {
  if (input.backupSameCompany !== true) return input;
  const seats: OneCompanyStepSeats = Object.freeze({ writer: input.roleMakers?.storyteller ?? null, checker: input.roleMakers?.checker ?? null,
    members: Object.freeze([...input.backupCandidates ?? []]), nextCheckers: Object.freeze([...input.checkerBackupCandidates ?? []]) });
  return Object.freeze({ ...(input.resolveProvider === undefined ? {} : { resolveProvider: input.resolveProvider }),
    ...(input.backupCandidates === undefined ? {} : { backupCandidates: input.backupCandidates }),
    ...(input.backupMakers === undefined ? {} : { backupMakers: input.backupMakers }), oneCompanyOf: async () => seats });
}

export async function runDigPathRewrite(settings: PathRewriteRunnerSettings | undefined, input: StoryWriteInput): Promise<boolean> {
  if (settings === undefined) return false;
  const log = safeLog(settings);
  const lease = input.stepLease ?? BARE_STEP;
  // Decision 13: a dig on a public debate is a contribution: its own pipeline (public-contribution.ts), which reads only the public copy. Never rejects.
  if (settings.publicDig !== undefined && await settings.publicDig(input, lease)) return true;
  let dig: PathRewriteDig | null;
  try {
    // Outside the step's lease, as the sweep reads it: a dig also reads what its first debate keeps (decision 5's purpose lines), under that debate's own key,
    // and a lease on this run may not widen to another run (CONTENT_LEASE_SCOPE_EXPANSION_FORBIDDEN).
    dig = await settings.sources.digOf(input.runId);
  } catch (error) {
    log("PATH_REWRITE_DIG_UNREAD", { runId: input.runId, code: codeOf(error) });
    return false;
  }
  if (dig === null) return false;
  const release = settings.inFlight === undefined ? () => undefined : settings.inFlight.begin(input.runId);
  if (release === null) {
    log("PATH_REWRITE_ALREADY_RUNNING", { runId: input.runId });
    return true;
  }
  try {
    // The dig's own paths, read once: they are the settled run's, and do not move with the parent's base. A read that
    // fails still takes the turn and ends it FAILED, so the path's later digs never wait on it.
    let digPaths: readonly PathRewriteDigPath[] | null = null;
    try {
      digPaths = await digPathsOf(settings, input, lease);
    } catch (error) {
      log("PATH_REWRITE_DIG_PATHS_UNREAD", { runId: input.runId, code: codeOf(error) });
    }
    if (digPaths !== null && settings.sources.recordInput !== undefined) {
      try {
        const stored = await lease(() => settings.sources.recordInput!(input.runId, input.workItemId, digPaths!));
        log("PATH_REWRITE_INPUT_STORED", { runId: input.runId, stored });
      } catch (error) {
        // The rewrite goes on; only a runner that stops before its row is then not built again.
        log("PATH_REWRITE_INPUT_NOT_STORED", { runId: input.runId, code: codeOf(error) });
      }
    }
    const write = async (own: PathRewriteRunnerSettings, under: StepLease): Promise<true> => {
      await rewriteThePath(own, Object.freeze({
        digRunId: input.runId, parentRunId: dig.parentRunId, positionRef: dig.positionRef, dig, workItemId: input.workItemId, digPaths,
        roles: rolesOfSettledRun(input), lease: under, failureCode: digPaths === null ? "PATH_REWRITE_DIG_PATHS_UNREAD" : null
      }), log);
      return true;
    };
    const had = settings.claim === undefined ? await write(settings, lease)
      : await settings.claim(input.runId, (mine) => write(rewriteWhile(settings, mine), leaseWhile(mine, lease)));
    // Another program's sweep got there first: the input is stored now, and that sweep or a later one writes the rewrite from it.
    if (had === null) log("PATH_REWRITE_ALREADY_RUNNING", { runId: input.runId });
  } catch (error) {
    log("PATH_REWRITE_NOT_RECORDED", { runId: input.runId, code: codeOf(error) });
  } finally {
    release();
  }
  return true;
}

/** The settings of a rewrite under a claim: once it is lost neither the rewrite nor the climb after it is stored from what was cut short. */
export function rewriteWhile(settings: PathRewriteRunnerSettings, mine: () => boolean): PathRewriteRunnerSettings {
  const { afterStored, line } = settings;
  return Object.freeze({ ...settings, turns: writtenWhile(settings.turns, mine, ["recordRewrite"]),
    ...(line === undefined ? {} : { line: writtenWhile(line, mine, ["recordRewriteInLine", "recordRewriteAttempt"]) }),
    ...(afterStored === undefined ? {} : { afterStored: (digRunId: string, lease: StepLease, alongside?: Promise<unknown>) => afterStored(digRunId, lease, alongside, mine) }) });
}

/** R22: this rewrite's prompts record each of the dig's cited passages by name (passage-record.ts). */
export function holdDigPassages(digRunId: string, digPaths: readonly PathRewriteDigPath[]): void {
  holdRunPassages(digRunId, new Map(digPaths.flatMap((path) => path.extracts.map((extract) =>
    [webExtractTextRef(webStepRowId(digRunId, "extract", extract.label)), extract.quote] as const))));
}

export async function digPathsOf(settings: PathRewriteRunnerSettings, input: StoryWriteInput, lease: StepLease): Promise<readonly PathRewriteDigPath[]> {
  const digRunId = input.runId;
  const enrichment = await lease(() => settings.sources.readEnrichment({ runId: digRunId,
    nodes: input.nodes.map((node) => ({ nodeId: node.nodeId, judgeArtifactRef: input.judgeArtifactRefs.get(node.nodeId) ?? null })) }));
  // V4 start step, Task 55: a dig that is a path debate hands the rewrite its own paths b<n>, each from its root in force.
  const roots = settings.sources.pathRootsOf === undefined ? [] : await lease(() => settings.sources.pathRootsOf!(digRunId));
  const pathsWithoutSources = pathRewriteDigPathsOfDig(input, enrichment, new Map(), roots);
  const extracts = settings.sources.digExtractsOf === undefined ? new Map<string, readonly PathRewriteExtract[]>()
    : await lease(() => settings.sources.digExtractsOf!(digRunId, pathsWithoutSources.flatMap((path) => path.points.map((point) => point.id))));
  const built = pathRewriteDigPathsOfDig(input, enrichment, extracts, roots);
  // A path debate whose snapshot gave no path (a root it does not hold): its paths as its run stored them, so its result is never stored empty.
  if (built.length === 0 && roots.length > 0 && settings.sources.digPathsFromStore !== undefined) {
    return (await lease(() => settings.sources.digPathsFromStore!(digRunId))).digPaths;
  }
  // A path debate's own verdict on each path, so the rewrite can say plainly that a position did not hold.
  const verdicts = roots.length === 0 || settings.sources.digVerdictsOf === undefined ? new Map<string, StoryFate>()
    : await lease(() => settings.sources.digVerdictsOf!(digRunId));
  return Object.freeze(built.map((path) => verdicts.has(path.positionRef) ? Object.freeze({ ...path, verdict: verdicts.get(path.positionRef)! }) : path));
}

function safeLog(settings: PathRewriteRunnerSettings): (event: string, detail: Record<string, unknown>) => void {
  return (event, detail) => {
    try {
      const returned: unknown = settings.log?.(event, detail);
      void Promise.resolve(returned).catch(() => undefined);
    } catch {
      // A failing log sink never costs the rewrite anything.
    }
  };
}

type Log = (event: string, detail: Record<string, unknown>) => void;
export type StepLease = { <T>(use: () => Promise<T>): Promise<T>; /** Set under a claim: whether it is still held. */ readonly mine?: () => boolean };

/**
 * One rewrite to write: the dig's turn on its parent's path, with what its material is built from. `dig` and `digPaths`
 * null: they could not be read, and the turn ends FAILED with `failureCode`.
 */
export type PathRewriteJob = Readonly<{
  digRunId: string; parentRunId: string; positionRef: string;
  dig: PathRewriteDig | null;
  workItemId: string;
  digPaths: readonly PathRewriteDigPath[] | null;
  roles: PathRewriteRoles;
  lease: StepLease;
  failureCode: string | null;
}>;

/**
 * Waits until the dig's turn is at the front of the whole line (or done); null when it took none or waited past the bound. `lineBase`: the
 * row before it, which its own row names; `textBase`: the row whose words it starts from, on the author's own page an older one at times.
 */
async function frontTurn(settings: PathRewriteRunnerSettings, digRunId: string, log: Log):
  Promise<Readonly<{ turn: RewriteTurnRead; lineBase: PathLineBase | null | undefined; textBase: PathLineBase | null | undefined }> | null> {
  const wait = settings.wait ?? DEFAULT_WAIT;
  const sleep = settings.wait?.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const started = Date.now();
  let asked = false;
  for (let waited = 0; ; waited += wait.pollMs) {
    const turn = await settings.turns.readRewriteTurn(digRunId);
    if (turn === null) {
      log("PATH_REWRITE_NO_TURN", { runId: digRunId });
      return null;
    }
    // R22: 0134's front is its own rows' only; a climb's row earlier on the path holds the turn too, and may be the text it writes on.
    const line = settings.line === undefined || turn.state !== "FRONT" ? undefined : await settings.line.readLine(turn.parent_run_id);
    // 0197: a dig with a later attempt has a rewrite turn on the line per attempt; its own now is the newest of them (the line is in
    // the order the turns were taken).
    const own = line === undefined || line === null ? undefined : line.filter((entry) => entry.source === "PATH_REWRITE"
      && entry.position_ref === turn.position_ref && entry.run_id.toLowerCase() === digRunId.toLowerCase()).at(-1);
    const front = line === undefined || line === null ? null
      : pathLineFrontOf(line, turn.position_ref, (entry) => entry === own, await settings.closedRowsOf?.(line));
    if (turn.state !== "WAITING" && (front === null || front.waiting === 0)) {
      const read = line === undefined || line === null ? null
        : pathLineFrontOf(await settings.ownPageLineOf?.(turn.parent_run_id, line) ?? line, turn.position_ref, (entry) => entry === own);
      return Object.freeze({ turn, lineBase: front === null ? undefined : front.base, textBase: (read ?? front)?.base });
    }
    if (!asked && settings.endTurnsLeftOpen !== undefined) {
      asked = true;
      await settings.endTurnsLeftOpen(turn.parent_run_id, turn.position_ref);
      continue;
    }
    if (waited >= wait.maxWaitMs || Date.now() - started >= wait.maxWaitMs) {
      // W3-7: the turn stays taken; the sweep writes it once it reaches the front (path-rewrite-sweep.ts).
      log("PATH_REWRITE_LEFT_TO_SWEEP", { runId: digRunId, pathSeq: turn.path_seq, waitingFor: front?.waiting ?? turn.waiting_for });
      return null;
    }
    await sleep(wait.pollMs);
  }
}

/**
 * The codes a FAILED row needs: the parent path's own when it reads (`tryText`: the dig's material was what failed), else
 * the clear columns' (`parentCodesOf`), else UNKNOWN_PARENT_CODES.
 */
async function parentCodesFor(settings: PathRewriteRunnerSettings, job: PathRewriteJob, baseRewriteId: string | null, baseUpdateId: string | null, log: Log,
  tryText: boolean): Promise<PathRewriteParentPath> {
  let codes: Readonly<{ answerVersion: number; fate: StoryFate }> = UNKNOWN_PARENT_CODES;
  if (tryText) {
    try {
      const parent = await settings.sources.parentPathOf({ parentRunId: job.parentRunId, positionRef: job.positionRef, baseRewriteId, baseUpdateId });
      return Object.freeze({ ...parent, line: "", summary: null, points: [], extracts: [] });
    } catch (error) {
      log("PATH_REWRITE_PARENT_UNREAD", { runId: job.digRunId, code: codeOf(error) });
    }
  }
  if (settings.sources.parentCodesOf !== undefined) {
    try {
      codes = await settings.sources.parentCodesOf!({ parentRunId: job.parentRunId, positionRef: job.positionRef, baseRewriteId });
    } catch (error) {
      log("PATH_REWRITE_PARENT_CODES_UNREAD", { runId: job.digRunId, code: codeOf(error) });
    }
  }
  return Object.freeze({ positionRef: job.positionRef, answerVersion: codes.answerVersion, line: "", summary: null, fate: codes.fate,
    points: [], extracts: [] });
}

/** 0197: the attempt a private dig's rewrite is on, with the writer and checker the Owner chose for it, if any. */
export type RewriteAttempt = Readonly<{ attempt: number; writerRef: string | null; checkerRef: string | null }>;
const FIRST_REWRITE_ATTEMPT: RewriteAttempt = Object.freeze({ attempt: 1, writerRef: null, checkerRef: null });

/**
 * 0197: a private dig with a later attempt opened (by the release sweep or the Owner) takes that attempt's turn at the end of the path's
 * line; null when the turn is refused (logged), and the dig is then left as it is.
 */
async function attemptTurnOf(settings: PathRewriteRunnerSettings, digRunId: string, log: Log): Promise<RewriteAttempt | null> {
  if (settings.attemptsOf === undefined || settings.turns.takeRewriteTurnAttempt === undefined) return FIRST_REWRITE_ATTEMPT;
  let opened: Awaited<ReturnType<NonNullable<PathRewriteRunnerSettings["attemptsOf"]>>>;
  try {
    opened = await settings.attemptsOf(digRunId);
  } catch (error) {
    log("PATH_REWRITE_ATTEMPTS_UNREAD", { runId: digRunId, code: codeOf(error) });
    return FIRST_REWRITE_ATTEMPT;
  }
  const newest = opened.filter((row) => row.step === "REWRITE").at(-1);
  if (newest === undefined) return FIRST_REWRITE_ATTEMPT;
  const taken = await settings.turns.takeRewriteTurnAttempt(digRunId, newest.attempt);
  if (taken.outcome !== "TAKEN" && taken.outcome !== "ALREADY") {
    log("PATH_REWRITE_ATTEMPT_TURN_REFUSED", { runId: digRunId, attempt: newest.attempt, outcome: taken.outcome });
    return null;
  }
  return Object.freeze({ attempt: newest.attempt, writerRef: newest.writer_ref, checkerRef: newest.checker_ref });
}

/**
 * 0197: the writer and checker of this attempt: the Owner's choice when it resolves among the dig's members and the checker is of
 * another company than the writer (as 0196's public levels); otherwise the configured ones.
 */
function rewriteRolesOf(settings: PathRewriteRunnerSettings, roles: PathRewriteRoles, attempt: RewriteAttempt): Readonly<{ writerRoleRef: string; checkerRoleRef: string }> {
  const writerRoleRef = attempt.writerRef !== null && roles.resolveProvider?.(attempt.writerRef) != null ? attempt.writerRef : settings.writerRoleRef;
  const checkerRoleRef = attempt.checkerRef !== null && roles.resolveProvider?.(attempt.checkerRef) != null ? attempt.checkerRef : settings.checkerRoleRef;
  const makerOf = (ref: string) => roles.backupMakers?.find((member) => member.providerRef === ref)?.maker ?? null;
  const [writerMaker, checkerMaker] = [makerOf(writerRoleRef), makerOf(checkerRoleRef)];
  if (writerMaker !== null && writerMaker === checkerMaker) return { writerRoleRef: settings.writerRoleRef, checkerRoleRef: settings.checkerRoleRef };
  return { writerRoleRef, checkerRoleRef };
}

/**
 * The dig's turn, from taking it to its row (W3-7: the after-settle branch and the sweep both end here). Throws only when
 * the store itself cannot be read or written; the turn is then the sweep's.
 */
export async function rewriteThePath(settings: PathRewriteRunnerSettings, job: PathRewriteJob, log: Log): Promise<void> {
  if (job.digPaths !== null) holdDigPassages(job.digRunId, job.digPaths);
  try {
    await rewriteOnItsTurn(settings, job, log);
  } finally {
    releaseRunPassages(job.digRunId);
  }
}

async function rewriteOnItsTurn(settings: PathRewriteRunnerSettings, job: PathRewriteJob, log: Log): Promise<void> {
  const digRunId = job.digRunId;
  const taken = await settings.turns.takeRewriteTurn(digRunId, job.parentRunId, job.positionRef);
  if (taken.outcome !== "TAKEN" && taken.outcome !== "ALREADY") {
    log("PATH_REWRITE_TURN_REFUSED", { runId: digRunId, outcome: taken.outcome });
    return;
  }
  const attempt = await attemptTurnOf(settings, digRunId, log);
  if (attempt === null) return;
  // Each try asks under a subject of its own and replays what every earlier try was answered (a draft written is checked again).
  const earlier = settings.trySubjectsOf === undefined ? [] : await job.lease(() => settings.trySubjectsOf!(digRunId, job.workItemId)).catch(() => []);
  const subject = trySubjectOf(job.workItemId, earlier);
  const book = settings.replayBookOf === undefined || job.dig === null ? null
    : await job.lease(() => settings.replayBookOf!(digRunId, earlier.length === 0 ? job.workItemId : earlier));
  // A record that BASE_MOVED (an earlier rewrite landed on the path since the read) is written again on the new base.
  for (let tries = 0; tries < 3; tries += 1) {
    const front = await frontTurn(settings, digRunId, log);
    if (front === null) return;
    const turn = front.turn;
    const rewriteId = pathRewriteIdOf(digRunId, turn.attempt ?? 1);
    if (turn.state === "DONE") {
      log("PATH_REWRITE_ALREADY_STORED", { runId: digRunId });
      return;
    }
    // 0134's own base names its newest row; the text is the newest the words are read from, which may be a climb's (R22).
    const baseRewriteId = turn.base_rewrite_id;
    const textRewriteId = front.textBase === undefined ? baseRewriteId : front.textBase?.kind === "PATH_REWRITE" ? front.textBase.id : null;
    const textUpdateId = front.textBase?.kind === "PATH_UPDATE" ? front.textBase.id : null;
    let record: PathRewriteRecord;
    let suggestAfter: (() => Promise<unknown>) | null = null;
    if (job.dig === null || job.digPaths === null) {
      record = failedRecord({ rewriteId, digRunId, parent: await parentCodesFor(settings, job, textRewriteId, textUpdateId, log, true), baseRewriteId,
        failureCode: job.failureCode ?? "PATH_REWRITE_DIG_UNREAD", written: null });
    } else {
      const dig = job.dig;
      let parent: PathRewriteParentPath | null = null;
      try {
        // Outside the step's lease: the parent is another run, under its own key, and each read takes its own lease (a lease may not widen).
        parent = await settings.sources.parentPathOf({ parentRunId: dig.parentRunId, positionRef: dig.positionRef,
          baseRewriteId: textRewriteId, baseUpdateId: textUpdateId });
      } catch (error) {
        // W3-7: the path keeps its text, and the turn still ends with its row.
        log("PATH_REWRITE_PARENT_UNREAD", { runId: digRunId, code: codeOf(error) });
      }
      if (parent === null) {
        record = failedRecord({ rewriteId, digRunId, parent: await parentCodesFor(settings, job, textRewriteId, textUpdateId, log, false), baseRewriteId,
          failureCode: "PATH_REWRITE_PARENT_UNREAD", written: null });
      } else {
        try {
          record = await composeRecord(settings, { dig, job, parent, digPaths: job.digPaths, rewriteId, baseRewriteId, book, log, subject, attempt,
            onStored: (suggest) => { suggestAfter = suggest; } });
        } catch (error) {
          log("PATH_REWRITE_COMPOSE_FAILED", { runId: digRunId, code: codeOf(error) });
          record = failedRecord({ rewriteId, digRunId, parent, baseRewriteId, failureCode: "PATH_REWRITE_UNEXPECTED_ERROR", written: null });
        }
      }
    }
    // Nothing final while a later try can still succeed: a failure on our side stores nothing within its 24 hours; the turn stays taken
    // (the path's later digs wait behind it), the sweep tries it again after a growing wait, and only then is the FAILED row stored.
    if (record.outcome === "FAILED" && record.failureCode !== null) {
      const now = (settings.now ?? (() => new Date()))().getTime();
      const taken = turn.taken_at === undefined ? Number.NaN : Date.parse(turn.taken_at);
      const since = Number.isFinite(taken) ? taken : settings.delays?.since(digRunId) ?? now;
      if (failureIsDelayed(record.failureCode, since, now, settings.giveUpMs ?? DIG_RESULT_RETRY.giveUpMs, log, { runId: digRunId, attempt: turn.attempt ?? 1 })) {
        const wait = settings.delays?.failed(digRunId, now) ?? 0;
        log("PATH_REWRITE_DELAYED", { runId: digRunId, attempt: turn.attempt ?? 1, failureCode: record.failureCode, retryInMs: wait });
        return;
      }
    }
    settings.delays?.cleared(digRunId);
    // Task 57p: the row notes the version the dig's calls were charged under (a FAILED one written with no call: the dig's all the same).
    const noted = { ...record, settingsVersion: settings.settingsVersionOf?.(digRunId) ?? null };
    // 0197: a later attempt's row goes on that attempt's turn, held to the whole line as the first's.
    const stored = (turn.attempt ?? 1) > 1
      ? settings.line?.recordRewriteAttempt === undefined || front.lineBase === undefined ? "NO_TURN" as const
        : await settings.line.recordRewriteAttempt(turn.attempt!, front.lineBase, noted)
      : settings.line === undefined || front.lineBase === undefined ? await settings.turns.recordRewrite(noted)
        : await settings.line.recordRewriteInLine(front.lineBase, noted);
    log("PATH_REWRITE_STORED", { runId: digRunId, outcome: record.outcome, failureCode: record.failureCode, stored });
    if (stored === "BASE_MOVED" || stored === "WAIT_TURN") continue;
    if (stored === "RECORDED" || stored === "ALREADY") {
      // The row is stored; what to dig next is worked out beside the climb, never in front of it. Only the copy that recorded the
      // row asks (a second copy's ALREADY buys nothing more), and this task ends once they are in. What they leave (a failed set
      // that may be asked again later) goes to the climb, which then does not mark the dig settled.
      const beside: Promise<unknown> = stored === "RECORDED" && suggestAfter !== null ? (suggestAfter as () => Promise<unknown>)().catch((error: unknown) => {
        log("PATH_REWRITE_SUGGESTIONS_FAILED", { runId: digRunId, code: codeOf(error) });
      }) : Promise.resolve();
      try {
        if (job.dig !== null && job.digPaths !== null) await afterRewrite(settings, job.dig, digRunId, record, job.digPaths, log);
        await settings.afterStored?.(digRunId, job.lease, beside);
      } finally {
        await beside;
      }
    }
    return;
  }
  log("PATH_REWRITE_BASE_KEPT_MOVING", { runId: digRunId });
}

/** The hook, once the dig's row is stored; not at level 10. */
async function afterRewrite(settings: PathRewriteRunnerSettings, dig: PathRewriteDig, digRunId: string, record: PathRewriteRecord,
  digPaths: readonly PathRewriteDigPath[], log: Log): Promise<void> {
  if (settings.afterRewrite === undefined || dig.level >= DIG_LEVEL_MAX) return;
  try {
    await settings.afterRewrite(Object.freeze({ digRunId, parentRunId: dig.parentRunId, positionRef: dig.positionRef, level: dig.level,
      outcome: record.outcome, digPathRefs: Object.freeze(digPaths.map((path) => path.positionRef)) }));
  } catch (error) {
    log("PATH_REWRITE_AFTER_HOOK_FAILED", { runId: digRunId, code: codeOf(error) });
  }
}

type Compose = Readonly<{
  dig: PathRewriteDig; job: PathRewriteJob; parent: PathRewriteParentPath; digPaths: readonly PathRewriteDigPath[];
  rewriteId: string; baseRewriteId: string | null; book: ReplayBook | null; log: Log;
  /** The subject this try's calls are asked under (dig-retry.ts `trySubjectOf`), and the attempt with the Owner's writer and checker, if chosen. */
  subject: string; attempt: RewriteAttempt;
  /**
   * What to do once this rewrite's row is stored, beside the climb: the dig's own paths' suggestions and the rewritten path's. It
   * resolves to what the dig's own suggestions left (`OwedSuggestions`), or to nothing.
   */
  onStored: (suggest: () => Promise<unknown>) => void;
}>;

function failedRecord(input: Readonly<{ rewriteId: string; digRunId: string; parent: PathRewriteParentPath; baseRewriteId: string | null;
  failureCode: string; written: PathRewriteWritten | null }>): PathRewriteRecord {
  const rounds = input.written?.rounds ?? [];
  const last = rounds.at(-1);
  return Object.freeze({
    rewriteId: input.rewriteId,
    digRunId: input.digRunId,
    parentAnswerVersion: input.parent.answerVersion,
    basedOnRewriteId: input.baseRewriteId,
    outcome: "FAILED" as const,
    failureCode: input.failureCode,
    fateBefore: input.parent.fate,
    fateAfter: null,
    verdict: null,
    writerLineage: last === undefined ? null : lineageRecord(last.writer.lineage),
    checkerLineage: last?.checker === null || last === undefined ? null : lineageRecord(last.checker.lineage),
    rounds: rounds.length,
    artifactRefs: Object.freeze(rounds.flatMap((round) => [round.writer.artifactRef, ...(round.checker === null ? [] : [round.checker.artifactRef])])),
    content: null,
    notChecked: null
  });
}

/** The log line and team alarm of a dig's rewrite served with no check, because the 100K line kept its checker from being asked. */
export const PATH_REWRITE_NOT_CHECKED = "PATH_REWRITE_NOT_CHECKED" as const;


export function lineageRecord(lineage: MakerLineage): Readonly<Record<string, unknown>> {
  return Object.freeze({ ...lineage });
}

async function composeRecord(settings: PathRewriteRunnerSettings, compose: Compose): Promise<PathRewriteRecord> {
  const { dig, job, parent, rewriteId, baseRewriteId, log } = compose;
  const digRunId = job.digRunId;
  const failed = (failureCode: string, written: PathRewriteWritten | null = null) =>
    failedRecord({ rewriteId, digRunId, parent, baseRewriteId, failureCode, written });
  // The v4 writer: told what the dig was for (its own question, the point it was started from), it says what the dig settled and left open.
  const built = await fitRewriteToTokenLine({ question: dig.question, parent, picks: dig.picks, digPaths: compose.digPaths,
    ...(dig.digQuestion === undefined ? {} : { digQuestion: dig.digQuestion }), version: "v4",
    dug: dugPointOf({ positionRef: dig.positionRef, parent, picks: dig.picks }) }, settings.tokenCount, log);
  if (built.kind === "TOO_LARGE") {
    log("PATH_REWRITE_MATERIAL_TOO_LARGE", { runId: digRunId, bodyBytes: built.bodyBytes });
    return failed("PATH_REWRITE_MATERIAL_TOO_LARGE");
  }
  const roleRefs = rewriteRolesOf(settings, job.roles, compose.attempt);
  // A dig run on the AIs of one company (its own receipt) is rewritten within that company; any other dig as before.
  // A writer or checker the Owner chose for a later attempt gives way to the company's seats there, as a chosen role that does not
  // resolve gives way to the configured one: the stored row's writer and checker lineage names who really wrote and checked.
  const book = compose.book;
  const seats = await checkedStepSeatsOf(job.roles, digRunId, dig.free, roleRefs.writerRoleRef, roleRefs.checkerRoleRef);
  const { writer } = seats;
  const { checker, oneCompany } = seats.resumedFrom(book);
  if (writer === null || checker === null) return failed("PATH_REWRITE_ROLE_UNAVAILABLE");
  const lease = job.lease;
  const send = (maker: StoryRoleMaker, request: ProviderCallRequest): Promise<ProviderCallResult> => {
    const gateway = book === null ? maker.provider : replayingGateway(book, maker.provider, undefined, false, settings.waiveCalls, undefined, true);
    return lease(() => gateway.call(requestUnder(lease, request)));
  };
  const questionLine = dig.question.line;
  const written = await writePathRewrite({
    runId: digRunId,
    subjectItemId: compose.subject,
    contractHash: settings.contractHash ?? engineContractHash(),
    maxRounds: dig.free ? PATH_REWRITE_POLICY.freeMaxRounds : PATH_REWRITE_POLICY.maxRounds,
    version: "v4",
    writer,
    checker,
    backupCandidates: seats.backupCandidates,
    backupMakers: seats.backupMakers,
    ...oneCompany,
    material: built.material,
    send,
    guard: pathRewriteGuard,
    writerLanguageCheck: replyLanguageCheckFor(questionLine, dig.question.language, PATH_REWRITE_V4_PROSE),
    checkerLanguageCheck: replyLanguageCheckFor(questionLine, dig.question.language, PATH_REWRITE_CHECKER_PROSE),
    // A dig's own rewrite on a private debate whose checker the 100K line kept from ever being asked is served not checked rather than
    // lost (migration 0260 marks its row); a checker that answered, or one a vendor's failure kept away, ends as before.
    notCheckedWhen: storyCheckNeverAsked,
    log: (event, detail) => log(event, { runId: digRunId, ...detail })
  }).finally(seats.over);
  const outcome = written.outcome;
  if (outcome.outcome === "FAILED") {
    log("PATH_REWRITE_LOOP_FAILED", { runId: digRunId, failureCode: outcome.failureCode, cause: outcome.cause, rounds: written.rounds.length });
    return failed(pathRewriteFailureCode(outcome.failureCode), written);
  }
  // Served not checked: the row names no checker and carries the line's code; the team is alarmed. Nothing more is asked or charged, and
  // the rewrite is written, so it is never delayed or tried again for this.
  const notChecked = outcome.notChecked === true ? notCheckedCodeOf(outcome.laterFailure?.cause) : null;
  if (notChecked !== null) {
    log(PATH_REWRITE_NOT_CHECKED, { runId: digRunId, servedRound: outcome.servedRound, cause: notChecked });
    teamAlarm(PATH_REWRITE_NOT_CHECKED, { code: notChecked, runId: digRunId, rewriteId, servedRound: outcome.servedRound });
  }
  const served = written.rounds.find((round) => round.round === outcome.servedRound)!;
  // A v4 part the checker's reservation names was passed by no checker: it is left out.
  const body = servedPathRewriteBody(outcome);
  const content = contentOf(body, built.pointIds, built.digPathRefs, { result: resultOfRewrite(parent, body),
    basis: basisOf(body, built.pointIds, sourcedPointIdsOf(parent, compose.digPaths)) });
  const sealed = await settings.seal(digRunId, rewriteId, content);
  // Nothing more is asked before the row: the suggestions are asked once it is stored, beside the climb, on the same writer and the
  // same calls (`send`: the dig's run, the story lane, the rewrite's never-walled seam, its answered calls replayed). Handed over only
  // once the text is sealed, so a seal that fails (the row is then FAILED) asks for none.
  const suggest = settings.suggest;
  const refresh = settings.refreshSuggestions;
  if (suggest !== undefined || refresh !== undefined) {
    compose.onStored(async () => {
      const [own] = await Promise.all([
        suggest === undefined ? undefined : suggest(Object.freeze({ digRunId, workItemId: job.workItemId, level: dig.level, free: dig.free,
          question: dig.question, digPaths: compose.digPaths, whatChanged: content.what_changed, writer, send, log,
          ...(settings.now === undefined ? {} : { now: () => settings.now!().getTime() }) })).catch((error: unknown) => {
          log("DIG_SUGGESTIONS_FAILED", { runId: digRunId, code: codeOf(error) });
        }),
        refresh === undefined ? undefined : refresh(Object.freeze({ digRunId, workItemId: job.workItemId, free: dig.free, question: dig.question,
          debateRunId: dig.parentRunId, positionRef: dig.positionRef, line: outcome.body.line, points: parent.points, whatChanged: content.what_changed,
          step: 0, writer, send, log })).catch((error: unknown) => {
          log("PATH_SUGGESTIONS_REFRESH_FAILED", { runId: digRunId, code: codeOf(error) });
        })
      ]);
      return owedSuggestionsOf(own);
    });
  }
  return Object.freeze({
    rewriteId,
    digRunId,
    parentAnswerVersion: parent.answerVersion,
    basedOnRewriteId: baseRewriteId,
    outcome: outcome.outcome,
    failureCode: null,
    fateBefore: parent.fate,
    fateAfter: outcome.body.fate,
    verdict: outcome.body.view === null ? null : Object.freeze({ outcome: outcome.body.view.outcome, scope: outcome.body.view.scope }),
    writerLineage: lineageRecord(served.writer.lineage),
    checkerLineage: served.checker === null ? null : lineageRecord(served.checker.lineage),
    rounds: written.rounds.length,
    artifactRefs: Object.freeze(written.rounds.flatMap((round) => [round.writer.artifactRef,
      ...(round.checker === null ? [] : [round.checker.artifactRef])])),
    content: sealed,
    notChecked
  });
}

/**
 * The draft as it is stored: refs gone (the dig's paths named by their real refs, the points the sentences rest on by
 * their real ids), the reason apart from its codes. Code kept only sentences whose every ref the material gives.
 * No suggestion is sealed here: the suggestions store keeps them, so the row never waits for their calls.
 */
/** The points that cite a checked source: the parent path's and the dig's own, by their real ids. */
export function sourcedPointIdsOf(parent: Pick<PathRewriteParentPath, "extracts">, digPaths: readonly Pick<PathRewriteDigPath, "extracts">[]): ReadonlySet<string> {
  return new Set([...parent.extracts, ...digPaths.flatMap((path) => path.extracts)].map((extract) => extract.pointId.toLowerCase()));
}

/**
 * What a dig's result rests on, by code: SOURCES when at least one point "What the dig changed" rests on (by its real id) cites a checked
 * source, REASONING otherwise. The writer is told to say a reasoning-only result no more firmly than that; a page says so from it.
 */
export function basisOf(draft: PathRewriteDraft, pointIds: ReadonlyMap<string, string>, sourced: ReadonlySet<string>): DigResultBasis {
  const restsOn = draft.what_changed.flatMap((sentence) => sentence.rests_on.flatMap((name) => {
    const id = pointIds.get(name);
    return id === undefined ? [] : [id.toLowerCase()];
  }));
  return restsOn.some((id) => sourced.has(id)) ? "SOURCES" : "REASONING";
}

export function contentOf(draft: PathRewriteDraft, pointIds: ReadonlyMap<string, string>, digPathRefs: ReadonlyMap<string, string>,
  given?: Readonly<{ result: DigResult; basis: DigResultBasis }>): PathRewriteContent {
  const result = given?.result;
  const restsOn = [...new Set(draft.what_changed.flatMap((sentence) => sentence.rests_on.flatMap((name) => {
    const id = pointIds.get(name);
    return id === undefined ? [] : [id];
  })))];
  return Object.freeze({
    text: Object.freeze({ line: draft.line, summary: draft.summary, fate: draft.fate }),
    what_changed: Object.freeze(draft.what_changed.map((sentence) => sentence.text)),
    view_reason: draft.view?.reason ?? null,
    dig_paths: Object.freeze(draft.dig_paths.map((path) => Object.freeze({
      position_ref: digPathRefs.get(path.position_ref) ?? path.position_ref, line: path.line, fate: path.fate
    }))),
    rests_on: Object.freeze(restsOn),
    // What the dig gave back (a v4 rewrite): the word code decided, and the writer's two parts when it wrote them.
    ...(result === undefined ? {} : { result, basis: given!.basis }),
    ...(draft.settled === undefined || draft.settled.trim() === "" ? {} : { settled: draft.settled.trim() }),
    ...(draft.still_open === undefined || draft.still_open === null ? {} : { still_open: Object.freeze({ ...draft.still_open }) })
  });
}

/**
 * THE DIG'S OWN SUGGESTIONS A RUNNER LEFT UNWRITTEN. They are asked once the dig's row is stored, beside the climb, so a runner that
 * stops in between leaves them unasked, and nothing else knows they are owed. The tree's sweep (path-climb.ts `sweepTreeUpdates`) asks
 * this for every dig it walks once the dig's calls have stood still. It builds the very job the stopped runner built, from the store
 * alone: the dig as `digOf` reads it, its own paths and work item as 0135 stored them, what its row says it changed, the runner's
 * configured writer; so the same prompts are sent, each call the stopped runner got answered is replayed from the record, free, and one
 * never answered is bought once, on the dig's run and the rewrite's seam (`suggest`, which asks only the paths with no set yet). A dig
 * whose suggestions are all in costs a few reads and no call. Nothing for a dig with no finished rewrite of its own (none yet, FAILED,
 * a dig on a public debate: its own pipeline asks none), on Free, or at level 10. A read that fails leaves them for a later pass.
 * A path whose newest set says the AI failed is asked again too, by the same call, once its pause is over, while it has asks left
 * and while the dig's room is still held (dig-suggestions-step.ts DIG_SUGGESTIONS_ASKS); `askAgain` false leaves a due ask to a
 * later pass (the sweep's cap per pass). When every path has its set, only a failed one can still be owed, and only while the dig's
 * newest call is recent enough: past that, nothing is opened. Returns what the suggestions left (`OwedSuggestions`: when a failed
 * set may next be asked again), or null when nothing was asked. Never rejects.
 */
export async function owedDigSuggestions(settings: PathRewriteRunnerSettings, roles: PathRewriteRoles, store: PathSuggestionsStore,
  digRunId: string, askAgain = true): Promise<OwedSuggestions | null> {
  const suggest = settings.suggest;
  const sources = settings.sources;
  if (suggest === undefined || sources.ownWhatChangedOf === undefined || sources.storedInputOf === undefined) return null;
  const log = safeLog(settings);
  const now = (): number => (settings.now?.() ?? new Date()).getTime();
  try {
    const whatChanged = await sources.ownWhatChangedOf(digRunId);
    if (whatChanged === null) return null;
    const stored = await sources.storedInputOf(digRunId);
    if (stored === null) {
      log("DIG_SUGGESTIONS_OWED_UNREAD", { runId: digRunId });
      return null;
    }
    const kept = new Set([...await store.positionsOf(digRunId)].map((positionRef) => positionRef.toLowerCase()));
    if (!stored.digPaths.slice(0, WEB_CONTRACT_LIMITS.pathsMax).some((path) => !kept.has(path.positionRef.toLowerCase()))) {
      if (store.lastCallAtOf !== undefined) {
        const lastAt = Date.parse((await store.lastCallAtOf(digRunId)) ?? "");
        if (Number.isNaN(lastAt) || now() - lastAt > DIG_SUGGESTIONS_ASKS.heldForMs) return null;
      }
      if (![...(await store.failedOf?.(digRunId) ?? new Map()).values()].some((failed) => failed.asks < DIG_SUGGESTIONS_ASKS.most)) return null;
    }
    const dig = await sources.digOf(digRunId);
    if (dig === null || dig.free || dig.level >= DIG_LEVEL_MAX) return null;
    // A dig run on the AIs of one company asks its own company's writer.
    const writer = (await finalStepSeatsOf(roles, digRunId, dig.free, settings.writerRoleRef, settings.checkerRoleRef)).writer;
    if (writer === null) {
      log("DIG_SUGGESTIONS_OWED_NO_WRITER", { runId: digRunId });
      return null;
    }
    // Read before any call: a record that cannot be read leaves the suggestions for a later pass, never an empty set bought anew.
    const book = settings.replayBookOf === undefined ? null : await settings.replayBookOf(digRunId, stored.workItemId);
    log("DIG_SUGGESTIONS_OWED", { runId: digRunId });
    return owedSuggestionsOf(await suggest(Object.freeze({ digRunId, workItemId: stored.workItemId, level: dig.level, free: dig.free,
      question: dig.question, digPaths: stored.digPaths, whatChanged: Object.freeze([...whatChanged]), writer, log, askAgain, now,
      send: (maker: StoryRoleMaker, request: ProviderCallRequest) => (book === null ? maker.provider : replayingGateway(book, maker.provider, undefined, false, settings.waiveCalls, undefined, true)).call(request) })));
  } catch (error) {
    log("DIG_SUGGESTIONS_OWED_FAILED", { runId: digRunId, code: codeOf(error) });
    return null;
  }
}

/** What `suggest` resolved to, read as what the suggestions left: anything but `OwedSuggestions` is null (nothing more owed). */
export function owedSuggestionsOf(value: unknown): OwedSuggestions | null {
  if (typeof value !== "object" || value === null) return null;
  const { askedAgain, nextAskAt } = value as Readonly<{ askedAgain?: unknown; nextAskAt?: unknown }>;
  return typeof askedAgain === "number" && (nextAskAt === null || typeof nextAskAt === "number")
    ? Object.freeze({ askedAgain, nextAskAt }) : null;
}

/**
 * A first debate's suggestions, once its story is written (index.ts, the after-settle branch): the writer of the rewrite, on the same
 * never-walled seam. A run that was rewritten as a dig has its own (asked after its rewrite). No settings, no store or no writer: none.
 * V4 start step, Task 54: a path run hands its path roots (0160's `readPathRoots`, in force, by root index), and each path is read
 * from its own root and keyed by its id, b<n> (`pathRewriteDigPathsOfRoots`); without them, R22's paths by their roots' node ids.
 * Never rejects.
 */
export async function runFirstDebateSuggestions(settings: PathRewriteRunnerSettings | undefined, input: StoryWriteInput,
  pathRoots?: readonly Readonly<{ ref: string; rootNodeId: string }>[]): Promise<void> {
  const first = settings?.firstDebateSuggestions;
  if (settings === undefined || first === undefined) return;
  const log = safeLog(settings);
  const lease = input.stepLease ?? BARE_STEP;
  try {
    // A debate run on the AIs of one company (its story's same-company backups say so) asks its own storyteller, the company's writer.
    const writer = input.backupSameCompany === true ? input.roleMakers?.storyteller ?? null : input.resolveProvider?.(settings.writerRoleRef) ?? null;
    if (writer === null || await lease(() => settings.sources.digOf(input.runId)) !== null) return;
    // Decision 13: a contribution to a public debate is a dig too, with no path on its pick set: it buys no first debate's suggestions.
    if (settings.isPublicDig !== undefined && await lease(() => settings.isPublicDig!(input.runId))) return;
    const facts = await lease(() => first.read(input.runId));
    if (facts.free) return;
    const enrichment = await lease(() => settings.sources.readEnrichment({ runId: input.runId,
      nodes: input.nodes.map((node) => ({ nodeId: node.nodeId, judgeArtifactRef: input.judgeArtifactRefs.get(node.nodeId) ?? null })) }));
    const book = settings.replayBookOf === undefined ? null : await lease(() => settings.replayBookOf!(input.runId, input.workItemId));
    await writeFirstDebateSuggestions(Object.freeze({ runId: input.runId, workItemId: input.workItemId, free: false, question: input.questionLine,
      language: null, wouldChangeIt: facts.wouldChangeIt, writer, log,
      paths: pathRoots === undefined ? pathRewriteDigPathsOf(input, enrichment) : pathRewriteDigPathsOfRoots(input, enrichment, new Map(), pathRoots),
      send: (maker, request) => {
        const gateway = book === null ? maker.provider : replayingGateway(book, maker.provider, undefined, false, settings.waiveCalls, undefined, true);
        return lease(() => gateway.call(request));
      } }), first.store, settings.contractHash ?? engineContractHash());
  } catch (error) {
    log("FIRST_DEBATE_SUGGESTIONS_FAILED", { runId: input.runId, code: codeOf(error) });
  }
}

/**
 * Once a run is settled and its story written (index.ts, the after-settle branch): its first-debate suggestions and, when `gotStory`
 * (no rewrite ran in the story's place), the main-answer update a dig under the main question owes (`afterStory`), side by side. The
 * update is what the person waits for; the suggestions are a small extra whose calls can take minutes, so the update never waits
 * behind them, and its settled mark waits for them instead. Returns once both are done. Never rejects.
 */
export async function suggestAndUpdateAfterStory(settings: PathRewriteRunnerSettings | undefined, input: StoryWriteInput,
  pathRoots: readonly Readonly<{ ref: string; rootNodeId: string }>[] | undefined, gotStory: boolean): Promise<void> {
  const suggestions = runFirstDebateSuggestions(settings, input, pathRoots);
  try {
    if (gotStory) await settings?.afterStory?.(input.runId, input.stepLease ?? BARE_STEP, suggestions);
  } catch {
    // `afterStory` never rejects; a defect in it never costs the suggestions or what follows.
  } finally {
    await suggestions;
  }
}
