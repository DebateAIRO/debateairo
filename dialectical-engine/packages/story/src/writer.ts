import { STORY_COST_ENVELOPE_REACHED } from "@debateai/budget";
import { StoryLanguageTagSchema, type MakerLineage, type StoryBody, type StoryChart, type StoryTable } from "@debateai/contract";
import type { Pool } from "@debateai/db";
import {
  TypedDomainError, backupCheckerCallSiteKey, questionLanguageFromRun, replyLanguageCheckFor, teamAlarm, withQuestionLanguageField, withReaderField,
  type EngineQuestionKind, type QuestionLanguage, type ReadingLevel
} from "@debateai/kernel";
import {
  ANTHROPIC_TOKEN_COUNT,
  buildFramedPrompt,
  buildFramedRepairPrompt,
  buildFramedRevisionPrompt,
  rememberingAcceptedReply,
  schemaFailureLocator,
  type CallBound,
  type ContentClassification,
  type FramedMaterialField,
  type ModelJsonRepair,
  type ModelReplyFacts,
  type PromptContract,
  type PromptPacket,
  type ProviderCallRequest,
  type ProviderCallResult,
  type ProviderGateway,
  type RejectedProviderContent,
  type SentPacketCount,
  type TypedRole
} from "@debateai/providers";
import type { EngineSettings, LengthGuidance, StoryPolicy } from "@debateai/register";
import {
  STORY_BACKUP_UNAVAILABLE,
  pickBackupStoryteller,
  runWithBackupWriters,
  storyBackupCheckerOf,
  storyBackupSignalOf,
  type StoryBackupCandidate,
  type StoryBackupMaker,
  type StoryBackupRecord,
  type StoryFirstWrite
} from "./backup.js";
import {
  parseStoryBlocks,
  restoreTableRefs,
  storyArgumentSides,
  storyBlockCallNeeded,
  storyBlockNeeds,
  storyFiguresField,
  storyRanking
} from "./blocks.js";
import {
  STORY_CHARTS_CALL_SITE_KEY,
  buildStoryChartsContract,
  classifyStoryChartsContent,
  restoreChartRefs
} from "./charts.js";
import {
  buildStoryCheckerContract,
  buildStorytellerContract,
  storyCheckerLengthField,
  storyContractForReader,
  storyContractForSources,
  storyContractHash,
  storyContractInArgumentLanguage,
  storyLengthField
} from "./contracts.js";
import { readStoryEnrichment } from "./enrichment.js";
import { storyFormIsProseOnly, type StoryQuestionForm } from "./forms.js";
import { storyActualWords, storyGuidedBound, storyGuidedWords } from "./length.js";
import { runStoryLoop, storyCallSiteKey, storyLoopLastRound, type StoryLoopDependencies, type StoryLoopOutcome } from "./loop.js";
import {
  buildStoryMaterial,
  buildStoryRevisionPrompt,
  pointNumbersFrom,
  restoreStoryRefs,
  storyMaterialHasMapFields,
  storyDraftText,
  storyMaterialClaims,
  toChartsPromptMaterial,
  toCheckerPromptMaterial,
  toStoryPromptMaterial,
  type FramedRevision,
  type StoryMaterial,
  type StoryNodeEnrichment,
  type StoryRunSnapshot
} from "./material.js";
import { storyShapeOf, type StoryPack, type StoryV4Options } from "./pack.js";
import {
  STORY_PATHS_CHECK_V6_PROMPT_CONTRACT,
  STORY_PATHS_LIMITS,
  STORY_PATHS_V7_PROMPT_CONTRACT,
  storyPathsBlocksView,
  storyPathsChartsFields,
  storyCheckNeverAsked,
  storyCheckerWatch,
  storyPathsGuard,
  storyPathsMaterial,
  storyPathsPointsOf,
  storyPathsStoryIndex,
  type StoryPathsInput
} from "./path-final.js";
import { StoryRepository, isPrivateContentErased, type StoryRecordInput } from "./repository.js";
import { STORY_PATHS_END_GAME_PROMPT_CONTRACT } from "./end-game-prompts.js";
import {
  STORY_BODY_PROSE,
  STORY_CHECKER_PROSE,
  classifyCheckerContent,
  classifyStoryContent,
  classifyStoryPathsCheckContent,
  parseCheckerVerdict,
  parseStoryBody,
  parseStoryPathsCheckVerdict
} from "./validate.js";

/** The log line and team alarm of a story served with no check, because the 100K line kept its checker from being asked. */
export const STORY_SERVED_NOT_CHECKED = "STORY_SERVED_NOT_CHECKED" as const;

/**
 * THE VERDICT STORY WRITER (spec §3, §3.1). The runner calls it once, after the
 * work item is settled and AFTER the run's content lease is released (spec §3,
 * amended). It checks readiness, reads the database material, builds the
 * material, runs the write-and-check loop on the story lane, and stores ONE
 * row. Each step that touches the run's private content — the enrichment read,
 * each provider call, the insert — takes its own short lease (`stepLease`), so
 * a user's erasure is never held up for the length of a story: an erasure
 * between two steps makes the next one fail PRIVATE_CONTENT_ERASED, and the
 * story ends FAILED, or RUN_ERASED at the insert. Whatever happens — a
 * provider, the database, a defect in this file — it NEVER rejects: a thrown
 * error there would reach the Hatchet handler's failure path and be recorded
 * against a work item that is already DONE.
 */

export type StoryRoleResolver = (roleRef: string) => StoryRoleMaker | null;

/** One of the run's claim-eligible makers, as a story call can be sent to it. */
export interface StoryRoleMaker {
  readonly provider: ProviderGateway;
  readonly providerRef: string;
}

/**
 * ENGINE MONEY RULE (spec 2026-09-26 §14.4.6), TASK M7 — THE RUNNER'S COST
 * FALLBACK FOR ONE STORY CALL.
 *
 * The runner hands every run's story ONE function over that run's
 * claim-eligible makers and its price map: its own answer-writing fallback
 * (Task M3, `callServeRoleWithFallback`), not a copy of it. The planned maker is
 * asked first with the request exactly as built; only a refusal the WRITER names
 * as money (`refusedForMoney`: the story seam's STORY_COST_ENVELOPE_REACHED,
 * raised before an attempt is sent) moves the SAME request — call site, framed
 * prompt, bound, contract — to the run's other makers, cheapest first by the
 * seam's own projection, `preferNot` last. The first that goes through serves;
 * nothing fits → the planned call's own refusal travels; any other failure,
 * planned or fallback, travels untouched.
 *
 * A refused try costs nothing only when the refusal comes on its FIRST attempt:
 * the seam decides before each attempt, so a later repair or length retry that
 * is refused for money also starts the fallback, and the attempts that maker
 * already made stay charged and ledgered (inherited from Task M3).
 */
export type StoryCostFallback = (input: Readonly<{
  planned: StoryRoleMaker;
  /**
   * The maker offered last: for the checker, the one that wrote the draft it
   * checks. Null for the storyteller, whose fallback is strictly cheapest first.
   */
  preferNot: string | null;
  request: ProviderCallRequest;
  refusedForMoney: (error: unknown) => boolean;
  call: (maker: StoryRoleMaker, request: ProviderCallRequest) => Promise<ProviderCallResult>;
}>) => Promise<Readonly<{ result: ProviderCallResult; servedBy: StoryRoleMaker }>>;

/**
 * The story's one money refusal: its own seam's, raised before sending. The
 * attempt allowance, a dead transport, an unusable answer and everything else
 * are not money, and are never a reason to change the maker (J24).
 */
function isStoryMoneyRefusal(error: unknown): boolean {
  return error instanceof TypedDomainError && error.code === STORY_COST_ENVELOPE_REACHED;
}

export interface StoryRecordSink {
  insert(record: StoryRecordInput): Promise<"INSERTED" | "ALREADY_PRESENT" | "RUN_ERASED">;
}

export interface StoryWriterDependencies {
  /**
   * The RUNNER'S OWN pool: the one its content lease was taken on. The content
   * lease is borrowed by pool identity, so any other pool object would take a
   * second shared lock on the run and livelock against an erasure waiting on
   * the first.
   */
  readonly pool: Pool;
  /** The pack loaded at boot, or the loader's refusal (every story is then STORY_PACK_INVALID). */
  readonly pack: StoryPack | { readonly error: string };
  /**
   * The construction policy, used by a write that carries none (`StoryWriteInput.policy` absent). Side-by-side spec §13
   * runner point 6: a write's own policy is THE policy of that write. `null` switches the story off (STORY_NOT_CONFIGURED).
   */
  readonly policy?: StoryPolicy | null;
  readonly hosted: boolean;
  /** The boot-time resolver over the deployment's configured providers. */
  resolveProvider(roleRef: string): { provider: ProviderGateway; providerRef: string } | null;
  /** Codes and ids only: a log line never carries story or debate text. */
  log(event: string, detail: Record<string, unknown>): void;
  /** Test seam; absent means `new StoryRepository(pool)`. */
  readonly repository?: StoryRecordSink;
  /** Test seam; absent means `readStoryEnrichment`. */
  readonly readEnrichment?: typeof readStoryEnrichment;
  /**
   * Charts (design 2026-10-28): true makes ONE more call after every accepted story, `STORY:CHARTS:1`, and stores the
   * charts that pass their checks. The runner's composition turns it on; absent or false, a story is written exactly as
   * before, with no chart call.
   */
  readonly charts?: boolean;
  /**
   * Late, not lost (0242): asked with a FAILED record of a write that carries no `StoryWriteOptions.holdFailure` of its own, before
   * it is stored; true keeps it back (the runner has kept the story late, its material sealed), false stores it as before. Absent:
   * every FAILED record is stored, as before.
   */
  readonly holdFailure?: (input: StoryWriteInput, record: StoryRecordInput) => Promise<boolean>;
}

/**
 * One story step under the run's content lease. The runner's is its disclosure
 * lease — the run AND its memory-linked prior run, exactly the runs the debate
 * held — taken afresh for each step on the runner's own pool, so every store and
 * gateway inside it borrows the lease rather than taking a second one.
 */
export type StoryStepLease = <T>(use: () => Promise<T>) => Promise<T>;

/**
 * The runner's snapshot, plus each node's judge artifact and, optionally, the
 * run's OWN role resolver (its claim-eligible providers), which REPLACES the
 * boot-time one for that run, and the step lease. With no step lease each step
 * runs bare, and each store and gateway takes its own lease on the run.
 *
 * Task M7: and, optionally, the run's cost fallback (`StoryCostFallback`). With
 * none, a story call refused for money ends the loop at once, as before.
 */
export type StoryWriteInput = StoryRunSnapshot & {
  readonly judgeArtifactRefs: ReadonlyMap<string, string>;
  readonly resolveProvider?: StoryRoleResolver;
  readonly stepLease?: StoryStepLease;
  readonly costFallback?: StoryCostFallback;
  /**
   * Side-by-side spec §13 runner point 6: the story runs after DONE, so the policy travels with the write, never with the
   * writer. When present it is THE policy of this write (`null`: the story is off for this write); absent, the writer's
   * construction policy serves (tests, practice tools without per-version settings).
   */
  readonly policy?: StoryPolicy | null;
  /** P4-D: the run's own story roles (`StoryRunRoleMakers`); absent on every other run. */
  readonly roleMakers?: StoryRunRoleMakers;
  /**
   * Question-language spec 2026-10-13: set by the runner only when the run's shape receipt says the language was
   * locked; then `argumentLanguage` {tag, name} IS the lock (one named sentence, a last `question_language` material
   * field, replies checked against it). Absent on every other run: today's story bytes.
   */
  readonly languageLocked?: true;
  /**
   * V4 reading level (owner ruling N6, 2026-10-29): set by the runner only when the run was asked with a level; then the
   * storyteller and the checker are told the reader (a `reader` material field before `question_language`, and one
   * sentence each, `storyContractForReader`). Absent on every other run: today's story bytes.
   */
  readonly readingLevel?: ReadingLevel;
  /**
   * Web search (W1-5, design §7.1 item 7): set by the runner only when the story's material carries web extracts; then
   * the storyteller is told item 7's two sentences (`storyContractForSources`). Absent on every other run: today's bytes.
   */
  readonly webSources?: true;
  /**
   * R2 (spec §7.2 item 2, INTERFACE §9.9): the comparing judges' question kinds; their majority picks the v4 story's
   * one shape (`storyV4ShapeId`). Set by the runner under engine 2 only; absent: the pack's default shape.
   */
  readonly questionKinds?: readonly EngineQuestionKind[];
  /**
   * Length guidance (spec 2026-10-15 §3.1): the run's frozen numbers, set by the runner only when its receipt carries them.
   * LG-C reads only its presence (the also-raised claims whole); LG-D reads the story's targets. Absent: today's story.
   */
  readonly lengthGuidance?: LengthGuidance;
  /**
   * Engine redesign R1d (spec 2026-10-15 §7; INTERFACE §3.3, §5.1): the run's receipt `engine` member, set by the runner
   * only for an engine-2 debate. With the length table (`lengthGuidance`) it switches the story to v4: contracts v4, one
   * shape set by code, a `length` field, allowances and guided words from the table, round 2 only for a misleading
   * problem and as a revision of its own draft, and the backup storyteller. Alone it changes nothing. Absent: today's story.
   */
  readonly engine?: EngineSettings;
  /**
   * R1d (spec §7.2 item 11): the run's claim-eligible members in its stored panel's order, the backup storyteller's
   * candidates. Read only under v4. Absent or none of another maker: no backup (STORY_BACKUP_UNAVAILABLE is logged).
   */
  readonly backupCandidates?: readonly StoryBackupCandidate[];
  /**
   * R1d (whole-branch review Minor 1, ruling W1): every claim-eligible member's maker, before the sit-out filter, so the
   * backup's maker rule knows the first storyteller's and the checker's makers even when their refs are not candidates.
   * Read only under v4. Absent: the makers are read from the candidates alone.
   */
  readonly backupMakers?: readonly StoryBackupMaker[];
  /**
   * A debate run on the AIs of one company: every candidate is that company's, so a backup storyteller is any of them but the first
   * storyteller and the checker (`pickBackupStoryteller`'s `sameCompany`). Its backup checkers are only `checkerBackupCandidates`.
   * Absent: today's rule.
   */
  readonly backupSameCompany?: true;
  /**
   * A one-company debate: who follows the story's checker on the debate's own ordered list, asked in that order when its check cannot
   * be completed (`pickBackupChecker`'s `sameCompany`). Absent: `backupCandidates`, by today's rule.
   */
  readonly checkerBackupCandidates?: readonly StoryBackupCandidate[];
  /** The checkers among them that only this write may ask: the AIs of other companies, whom a later try (late-work.ts) leaves out. */
  readonly firstWriteOnlyRefs?: readonly string[];
  /**
   * A path debate's story that is never told the classic way (a one-company debate: the classic story's roles are no seats of its): when
   * its `paths` could not be built, the story is FAILED (STORY_PATHS_INVALID), with no call. Absent: today's rule (no `paths`, the
   * classic story).
   */
  readonly pathsRequired?: true;
  /**
   * The provider refs whose vendor counts a packet itself (the gateway's `countInputTokens`: a target on Anthropic's wire), set by the
   * runner beside the backup candidates. When the 100K line kept a path story's checker from its draft on an estimate, a backup checker
   * among these is asked before the draft is served not checked. Absent: none.
   */
  readonly countedRefs?: readonly string[];
  /**
   * V4 start step, Task 51 (story v5): a path run's paths, main answer and gap points, set by the runner only on a path run.
   * With it the story is a path story (story.paths.v7 and the check story.paths-check.v6, path-final.ts): one `short.paths`
   * entry per path, in the person's order, node refs from the points only. Absent: today's story, byte for byte, and the two members below are not read.
   */
  readonly paths?: StoryPathsInput;
  /**
   * Story v5 only: the story's one fence source (the runner's `closingRandomBytes(seed)`, one seed per story), so every round of
   * the storyteller and the check is framed under one fence and reads the shared fields from the cache. Absent: a fresh fence
   * per call.
   */
  readonly randomBytes?: (size: number) => Buffer;
  /**
   * The seed `randomBytes` is derived from (the runner's `closingRandomBytes(seed)`), handed on only so a story kept late keeps it
   * with its material and a later try reads the same fence (and the vendor's cache). Never read by the writer itself.
   */
  readonly fenceSeed?: Buffer;
  /**
   * Story v5 only: the ladder step the runner's real count stopped at (`fitStoryPathsToTokenLine`); the writer's own material
   * starts there (`storyPathsMaterial(…, { fromStep })`), never again at step 1. Absent: step 1.
   */
  readonly pathsFromStep?: number;
};

/** R2: the one v4 shape, from the comparing judges' question kinds (majority; a tie or none: the pack's default). */
export function storyV4ShapeId(input: Readonly<{ questionKinds?: readonly EngineQuestionKind[] }>, pack: StoryPack): string {
  return storyShapeOf({ questionKinds: input.questionKinds ?? [], pack });
}

/**
 * Part 4, P4-D (P3-N1; the controller's ruling of 3 October 2026): the run's
 * OWN story roles. On a debate whose models the scorecard picked, the story is
 * written and checked by that debate's own answer writer and answer checker,
 * so the runner hands their seat members over here. Each one present REPLACES
 * the policy's ref for this run; a role left null keeps the policy's ref,
 * resolved exactly as before. A role maker never widens the money rule: a call
 * refused for money still goes to the run's cost fallback, with it planned.
 */
export interface StoryRunRoleMakers {
  readonly storyteller: StoryRoleMaker | null;
  readonly checker: StoryRoleMaker | null;
}

/**
 * How one write ended: the record's outcome and code, and what became of its row. HELD: a FAILED record the caller kept for a
 * later try (`StoryWriteOptions.holdFailure`), so nothing was stored and the story is not final. NOT_RECORDED: nothing could be
 * stored at all.
 */
export type StoryWriteOutcome = Readonly<{
  outcome: StoryRecordInput["outcome"];
  failureCode: string | null;
  stored: "INSERTED" | "ALREADY_PRESENT" | "RUN_ERASED" | "HELD" | "NOT_RECORDED";
}>;

export type StoryWriteOptions = Readonly<{
  /**
   * Asked with a FAILED record before it is stored: true keeps it back for a later try (the caller has recorded the story as
   * late), false stores it as before. Absent: every FAILED record is stored, as before.
   */
  holdFailure?: (record: StoryRecordInput) => Promise<boolean>;
}>;

function outcomeOf(record: StoryRecordInput, stored: StoryWriteOutcome["stored"]): StoryWriteOutcome {
  return Object.freeze({ outcome: record.outcome, failureCode: record.failureCode, stored });
}

/** What the runner reports when it could not even build the snapshot. */
export interface StorySnapshotFailure {
  readonly answerId: string;
  readonly answerVersion: number;
  readonly error: unknown;
}

const BARE_STEP: StoryStepLease = (use) => use();

/**
 * R1d: the story gateway accepts rounds 1..8 only (`STORY_CALL_SITE`, apps/runner/src/index.ts, and the loop's own
 * limit, read from the loop: Task 17 review 2), so a backup loop whose last round would pass it is not started.
 */
const STORY_BACKUP_ROUNDS = Object.freeze({ lastCallSiteRound: storyLoopLastRound() });

/** The step the story's backup storytellers and backup checkers are logged under. */
const STORY_BACKUP_STEP = "STORY";

/** Story v4 round 2 (R1d decision 3): the accepted round-1 draft as the model's own turn, and the checker's problems. */
type StoryRevisionTurn = Readonly<{ ownDraft: string; problems: string }>;

/**
 * The story's call sites and the named role each one carries (the gateway checks the pair). Charts (design 2026-10-28):
 * the chart call is the storyteller's role, at its one key `STORY:CHARTS:1`.
 */
type StoryCallSite = "STORYTELLER" | "CHECKER" | "CHARTS";
const STORY_SITE_ROLES: Readonly<Record<StoryCallSite, TypedRole>> = Object.freeze({
  STORYTELLER: "SYNTHESIZER",
  CHECKER: "EVALUATOR",
  CHARTS: "SYNTHESIZER"
});

function isStoryPack(pack: StoryPack | { readonly error: string }): pack is StoryPack {
  return typeof pack === "object" && pack !== null && !("error" in pack);
}

/** A class name that can travel in a log line: a code shape, never a sentence. */
const LOG_ERROR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/u;

/** A thrown value as a log code: its typed code, a database code, or its class name; never its message. */
function codeOf(error: unknown): string {
  if (error instanceof TypedDomainError) return error.code;
  const code = typeof error === "object" && error !== null ? (error as { readonly code?: unknown }).code : undefined;
  if (typeof code === "string" && /^[0-9A-Z_]{1,64}$/u.test(code)) return `DATABASE:${code}`;
  return error instanceof Error && LOG_ERROR_NAME.test(error.name) ? error.name : "UNTYPED";
}

/** Any id shaped like a node's, in any letter case. */
const STORY_NODE_ID_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu;

/**
 * Free text with every node-id-shaped run replaced by "(a point)". The models
 * read points only as P1…Pn, so no free text handed to them may carry an id:
 * the runner applies this to its snapshot's texts, the writer to the judges'
 * and reviewers' texts it reads from the database.
 */
export function withoutStoryNodeIds(text: string): string {
  return text.replace(STORY_NODE_ID_TEXT, "(a point)");
}

/** The database's judge and review texts, cleared of node ids before they enter the material. */
function enrichmentWithoutNodeIds(
  enrichment: ReadonlyMap<string, StoryNodeEnrichment>
): ReadonlyMap<string, StoryNodeEnrichment> {
  return new Map([...enrichment].map(([nodeId, entry]) => [nodeId, Object.freeze({
    ...entry,
    judgeBestCase: entry.judgeBestCase === null ? null : withoutStoryNodeIds(entry.judgeBestCase),
    judgeObjection: entry.judgeObjection === null ? null : withoutStoryNodeIds(entry.judgeObjection),
    reviewReasons: Object.freeze(entry.reviewReasons.map(withoutStoryNodeIds))
  })] as const));
}

function lineageOf(result: ProviderCallResult, providerRef: string): MakerLineage {
  return Object.freeze({
    maker: result.maker,
    model_id: result.model,
    transport: result.provider,
    provider_ref: providerRef
  });
}

/**
 * THE ONE STORY REQUEST BUILDER (pre-flight ruling): the storyteller and the
 * checker differ only in what they are handed, never in how the request is
 * shaped. The prompt is framed by the providers' one door; the repair packet is
 * the runner's `buildSchemaRepairPacket`, rebuilt from the providers' own
 * exports: a CODE and a machine PATH inside the fence, never the model's
 * rejected text.
 */
function storyCallRequest(input: {
  readonly story: StoryWriteInput;
  readonly site: StoryCallSite;
  readonly round: number;
  readonly providerRef: string;
  readonly bound: CallBound;
  readonly contract: PromptContract;
  readonly contractHash: string;
  readonly material: readonly FramedMaterialField[];
  readonly classifyContent: (content: string, reply?: ModelReplyFacts) => ContentClassification;
  /** Length guidance (LG-D, v4 only): set only with the run's table; the gateway logs them, nothing decides by them. */
  readonly guidedWords?: number;
  readonly actualWordsOf?: (content: string) => number | null;
  /**
   * Story v4 round 2 (R1d decision 3; spec 2026-10-15 §7.2 item 8): a fresh call — the material exactly as round 1 sent it,
   * framed anew (a new fence), then the model's own accepted draft as its turn and one fenced `revision_problems` block.
   * Its repair packet is the same revision packet with the rejection's machine fields, under the same fence.
   */
  readonly revision?: StoryRevisionTurn;
  /**
   * Story v5 (Task 51): the story's one fence source, so every call and round of one story is framed under one fence, its
   * revision included; and how many first fields are shared with the other step's calls (read from the cache, F5). Both
   * absent on every other story: a fresh fence per call, today's request.
   */
  readonly randomBytes?: (size: number) => Buffer;
  readonly sharedFirstFieldCount?: number;
  /**
   * Story v5 (review of Task 51): the guard every packet of this call passes as it leaves (`storyPathsGuard`, as the gateway's
   * `vendorPacketOf`: the first attempt, each repair and the revision), and the gateway's own 100K line on each sent form
   * (`sentInputTokensBelow`, R22 decision 28), as the report's and the path rewrite's calls carry. Absent on every other story:
   * today's request.
   */
  readonly sentLine?: (packet: PromptPacket, count?: SentPacketCount) => Promise<PromptPacket>;
  /** A backup checker's call: the checker's request, sent at the checker's call site with the backup suffix. */
  readonly backup?: true;
}): ProviderCallRequest {
  const turn = input.revision ?? null;
  const fence = input.randomBytes === undefined ? {} : { randomBytes: input.randomBytes };
  const revision = turn === null ? null : storyRevisionUnderFence({
    contract: input.contract, material: input.material, ownDraft: turn.ownDraft, problems: turn.problems, ...fence
  });
  const framed = revision === null ? buildFramedPrompt({ contract: input.contract, material: input.material, ...fence }) : revision.framed;
  const request: ProviderCallRequest = {
    runId: input.story.runId,
    subjectItemId: input.story.workItemId,
    callSiteKey: input.site === "CHARTS" ? STORY_CHARTS_CALL_SITE_KEY
      : input.backup === true && input.site === "CHECKER" ? backupCheckerCallSiteKey(storyCallSiteKey(input.site, input.round))
        : storyCallSiteKey(input.site, input.round),
    role: STORY_SITE_ROLES[input.site],
    lane: "story",
    preferredResponseFormat: "json_object",
    bound: input.bound,
    contractHash: input.contractHash,
    providerRef: input.providerRef,
    packet: revision === null ? framed.packet : revision.packet,
    classifyContent: input.classifyContent,
    // A revision's full re-ask is the revision's own (`buildStoryRevisionPrompt`), under the same fence (Task 17 review 1).
    buildRepairPacket: revision === null
      ? (rejected) => buildFramedRepairPrompt(framed, schemaFailureLocator(rejected))
      : revision.buildRepairPacket,
    ...(input.guidedWords === undefined ? {} : { guidedWords: input.guidedWords }),
    ...(input.actualWordsOf === undefined ? {} : { actualWordsOf: input.actualWordsOf }),
    ...(input.sharedFirstFieldCount === undefined ? {} : { sharedFirstFieldCount: input.sharedFirstFieldCount }),
    ...(input.sentLine === undefined ? {} : { vendorPacketOf: input.sentLine, sentInputTokensBelow: ANTHROPIC_TOKEN_COUNT.line })
  };
  return Object.freeze(request);
}

/**
 * A round-2 request (`buildStoryRevisionPrompt`'s), framed under the story's one fence when it has one (story v5): the same
 * revision turn, its full re-ask under that fence. Without one, `buildStoryRevisionPrompt` itself: a fresh fence (v4's rule).
 */
function storyRevisionUnderFence(input: Readonly<{
  contract: PromptContract; material: readonly FramedMaterialField[]; ownDraft: string; problems: string;
  randomBytes?: (size: number) => Buffer;
}>): FramedRevision {
  const randomBytes = input.randomBytes;
  if (randomBytes === undefined) return buildStoryRevisionPrompt(input);
  const framed = buildFramedPrompt({ contract: input.contract, material: input.material, randomBytes });
  return Object.freeze({
    framed,
    packet: buildFramedRevisionPrompt(framed.packet, input.ownDraft, input.problems),
    buildRepairPacket: (rejected: RejectedProviderContent): PromptPacket =>
      buildFramedRevisionPrompt(framed.packet, input.ownDraft, input.problems, schemaFailureLocator(rejected))
  });
}

/** Length guidance (LG-D, v4 only): the `length` field after the material (and after candidate_story), before the language field. */
function withLengthField(material: readonly FramedMaterialField[], length: FramedMaterialField | null): readonly FramedMaterialField[] {
  return length === null ? material : Object.freeze([...material, length]);
}

/**
 * The tag stored with the story: the run's, when the contract can carry it.
 * The database already holds the tag to a BCP-47 shape; this is the last guard,
 * so a tag the stored schema would refuse costs the tag and never the story.
 */
function storyLanguageTag(input: StoryWriteInput): string | null {
  const tag = input.argumentLanguage?.tag ?? null;
  return tag !== null && StoryLanguageTagSchema.safeParse(tag).success ? tag : null;
}

/**
 * Engine money rule, Task M7 (spec §14.4.6): one story call, with the
 * run's cost fallback when the runner handed one over. Each try is one
 * provider call, so each takes its own short step lease. The ROLE rule
 * is untouched: an absent role never reaches here, so a maker is only
 * ever substituted for money — or, on the preview (run resilience, spec
 * 2026-10-12 fix (a)), because the runner's fallback found the planned maker
 * sitting out the rest of the run (the runner's own move rule, handed over
 * inside `costFallback`; this writer is unchanged). Story v5 (Task 51) calls through the same function.
 */
type StoryRoleCall = (
  planned: StoryRoleMaker,
  request: ProviderCallRequest,
  preferNot: string | null,
  /**
   * R1d (pre-flight PF-D6.2; spec §7.2 items 8 and 11): the backup storyteller's calls and a v4 revision keep their
   * maker. They never go through the cost fallback, which could move them to the first storyteller's or the checker's
   * maker; a money refusal there is today's money stop (the loop's STORY_ENVELOPE_EXHAUSTED), never a silent move.
   */
  keepMaker?: boolean,
  /** Hears each try that failed, the planned maker's and each cheaper maker's (a checker's watch, `storyCheckerWatch`); absent, none. */
  tried?: (error: unknown) => void
) => Promise<Readonly<{ result: ProviderCallResult; servedBy: StoryRoleMaker }>>;

function storyRoleCaller(input: StoryWriteInput, stepLease: StoryStepLease): StoryRoleCall {
  return async (planned, request, preferNot, keepMaker = false, tried) => {
    const send = async (maker: StoryRoleMaker, sent: ProviderCallRequest) => {
      try {
        return await stepLease(() => maker.provider.call(sent));
      } catch (error) {
        tried?.(error);
        throw error;
      }
    };
    const costFallback = input.costFallback;
    if (costFallback === undefined || keepMaker) return { result: await send(planned, request), servedBy: planned };
    return costFallback({ planned, preferNot, request, refusedForMoney: isStoryMoneyRefusal, call: send });
  };
}

/** A readiness refusal: nothing ran, so no lineage, no artifact and no point numbers. */
function failedRecord(input: StoryWriteInput, failureCode: string, pack: StoryPack | null): StoryRecordInput {
  const record: StoryRecordInput = {
    runId: input.runId,
    answerId: input.answerId,
    answerVersion: input.answerVersion,
    outcome: "FAILED",
    failureCode,
    shapeId: null,
    packVersion: pack?.version ?? null,
    packFingerprint: pack?.fingerprint ?? null,
    storytellerLineage: null,
    checkerLineage: null,
    rounds: 0,
    artifactRefs: Object.freeze([]),
    body: null,
    reservation: null,
    verdictBasis: input.verdictBasis,
    // No material was built, so no point was numbered.
    pointNumbers: null,
    languageTag: storyLanguageTag(input),
    // Role rotation (spec 2026-10-11 Part 3): no storyteller replied, so there is no repair count.
    storytellerRepairs: null
  };
  return Object.freeze(record);
}

/**
 * The record written when the first one could not be: FAILED/STORY_UNEXPECTED_ERROR.
 * It carries NO verdict basis, no point numbers and no language tag, so the
 * repository's parse-before-seal cannot refuse it for the same reason it
 * refused the first.
 */
function fallbackRecord(input: StoryWriteInput, pack: StoryPack | null): StoryRecordInput {
  return Object.freeze({ ...failedRecord(input, "STORY_UNEXPECTED_ERROR", pack), verdictBasis: null, languageTag: null });
}

/** A story's charts and tables, with real node ids, as they are stored. */
interface StoryBlocks {
  readonly charts: readonly StoryChart[];
  readonly tables: readonly StoryTable[];
}

const NO_BLOCKS: StoryBlocks = Object.freeze({ charts: Object.freeze([]), tables: Object.freeze([]) });

function recordFromOutcome(
  input: StoryWriteInput,
  pack: StoryPack,
  outcome: StoryLoopOutcome,
  refMap: ReadonlyMap<string, string>,
  storytellerRepairs: number,
  backup: StoryBackupRecord | null,
  blocks: StoryBlocks = NO_BLOCKS,
  /**
   * The map the stored body's refs are restored with; the point numbers are always `refMap`'s. Story v5 (Task 51): the
   * point refs plus each path's id to itself, so `position_ref` stays the path's id. Absent: `refMap` (today).
   */
  restoreMap: ReadonlyMap<string, string> = refMap
): StoryRecordInput {
  const { charts, tables } = blocks;
  // The lineage is the SERVED round's: under the earlier-draft fallback that is
  // the earlier round, whose writer wrote and whose checker judged the story
  // the reader sees. A FAILED loop serves nothing, so it names the last round's.
  const lineageRound = outcome.outcome === "FAILED"
    ? outcome.rounds.at(-1)
    : outcome.rounds.find((round) => round.round === outcome.servedRound);
  const artifactRefs = Object.freeze(outcome.rounds.flatMap((round) => [
    round.writer.artifactRef,
    ...(round.checker === null ? [] : [round.checker.artifactRef])
  ]));
  const shared = {
    runId: input.runId,
    answerId: input.answerId,
    answerVersion: input.answerVersion,
    packVersion: pack.version,
    packFingerprint: pack.fingerprint,
    storytellerLineage: lineageRound?.writer.lineage ?? null,
    checkerLineage: lineageRound?.checker?.lineage ?? null,
    rounds: outcome.rounds.length,
    artifactRefs,
    verdictBasis: input.verdictBasis,
    // The short refs the models wrote in ARE the story's point numbers (node id
    // -> Pn), so a reservation that says "P3" matches appendix entry P3.
    pointNumbers: pointNumbersFrom(refMap),
    languageTag: storyLanguageTag(input),
    // Role rotation (spec 2026-10-11 Part 3): the rounds whose storyteller reply needed the repair try. A loop
    // that recorded no round got no storyteller reply at all (the round-1 write failed), so its count is null.
    storytellerRepairs: outcome.rounds.length === 0 ? null : storytellerRepairs,
    // R1d (spec §7.2 item 11): a story a backup storyteller wrote (or tried to) carries the sealed record; no other does.
    ...(backup === null ? {} : { backup })
  };
  if (outcome.outcome === "FAILED") {
    const failed: StoryRecordInput = {
      ...shared, outcome: "FAILED", failureCode: outcome.failureCode, shapeId: null, body: null, reservation: null
    };
    return Object.freeze(failed);
  }
  // The models wrote short refs (P1…Pn); the STORED story names real node ids,
  // which is what the site's tree and the PDF appendix number. An unknown ref
  // cannot reach here (the classifier checked every ref against the index), and
  // if one did, STORY_REF_UNMAPPED becomes STORY_UNEXPECTED_ERROR upstream.
  const body = restoreStoryRefs(outcome.body, restoreMap);
  const written: StoryRecordInput = {
    ...shared,
    outcome: outcome.outcome,
    failureCode: null,
    shapeId: body.shape_id,
    body,
    reservation: outcome.reservation,
    // Charts (design 2026-10-28) and tables (data blocks, 2026-10-30): only a story that has some carries the member.
    ...(charts.length === 0 ? {} : { charts }),
    ...(tables.length === 0 ? {} : { tables })
  };
  return Object.freeze(written);
}

export class StoryWriter {
  readonly #deps: StoryWriterDependencies;
  readonly #repository: StoryRecordSink;

  constructor(deps: StoryWriterDependencies) {
    this.#deps = deps;
    this.#repository = deps.repository ?? new StoryRepository(deps.pool);
  }

  /**
   * Writes the story and stores its one row. With `options.holdFailure`, a FAILED record is first offered to the caller: when the
   * caller keeps it for a later try (true), nothing is stored and the story is not final. Never rejects.
   */
  async writeAfterSettle(input: StoryWriteInput, options: StoryWriteOptions = {}): Promise<void> {
    await this.writeWithOutcome(input, options);
  }

  /** `writeAfterSettle`, saying how it ended (a later try of a late story reads it); never rejects. */
  async writeWithOutcome(input: StoryWriteInput, options: StoryWriteOptions = {}): Promise<StoryWriteOutcome> {
    const lease = input.stepLease ?? BARE_STEP;
    const ownHold = this.#deps.holdFailure;
    if (options.holdFailure === undefined && ownHold !== undefined) options = { holdFailure: (record) => ownHold(input, record) };
    try {
      const record = await this.#compose(input);
      if (await this.#held(record, options)) return outcomeOf(record, "HELD");
      return outcomeOf(record, await this.#store(record, lease));
    } catch (error) {
      this.#log("STORY_WRITE_FAILED", () => ({
        answerId: input.answerId, answerVersion: input.answerVersion, code: codeOf(error)
      }));
    }
    const pack = isStoryPack(this.#deps.pack) ? this.#deps.pack : null;
    const fallback = fallbackRecord(input, pack);
    try {
      if (await this.#held(fallback, options)) return outcomeOf(fallback, "HELD");
      return outcomeOf(fallback, await this.#store(fallback, lease));
    } catch (secondError) {
      this.#log("STORY_FAILURE_NOT_RECORDED", () => ({
        answerId: input.answerId, answerVersion: input.answerVersion, code: codeOf(secondError)
      }));
      return outcomeOf(fallback, "NOT_RECORDED");
    }
  }

  /**
   * Stores the ordinary FAILED story of a write that ends without another try (a late story whose debate is in other hands, or one
   * given up long ago), with `failureCode` and without any call or hold: the row a failed write stores, so the page shows what it
   * always shows. `bare`: the input carries ids only (its material could not be read), so the row names no verdict basis and no
   * language, as the fallback row does. Never rejects: NOT_RECORDED when it could not be stored.
   */
  async storeFailure(input: StoryWriteInput, failureCode: string, options: Readonly<{ bare?: boolean }> = {}): Promise<StoryWriteOutcome> {
    const pack = isStoryPack(this.#deps.pack) ? this.#deps.pack : null;
    const record: StoryRecordInput = options.bare === true
      ? Object.freeze({ ...failedRecord(input, failureCode, pack), verdictBasis: null, languageTag: null })
      : failedRecord(input, failureCode, pack);
    try {
      return outcomeOf(record, await this.#store(record, input.stepLease ?? BARE_STEP));
    } catch (error) {
      this.#log("STORY_FAILURE_NOT_RECORDED", () => ({ answerId: input.answerId, answerVersion: input.answerVersion, code: codeOf(error) }));
      return outcomeOf(record, "NOT_RECORDED");
    }
  }

  /** Whether the caller keeps a FAILED record for a later try; a caller that fails to answer keeps nothing (the row is stored). */
  async #held(record: StoryRecordInput, options: StoryWriteOptions): Promise<boolean> {
    if (record.outcome !== "FAILED" || options.holdFailure === undefined) return false;
    try {
      const held = await options.holdFailure(record);
      if (held) {
        this.#log("STORY_HELD_FOR_RETRY", () => ({
          answerId: record.answerId, answerVersion: record.answerVersion, failureCode: record.failureCode
        }));
      }
      return held;
    } catch (error) {
      this.#log("STORY_HOLD_FAILED", () => ({ answerId: record.answerId, answerVersion: record.answerVersion, code: codeOf(error) }));
      return false;
    }
  }

  /**
   * The runner could not build the snapshot, so there is no story to write:
   * say so by code or class name, never by message. Never throws.
   */
  reportSnapshotFailure(failure: StorySnapshotFailure): void {
    this.#log("STORY_SNAPSHOT_FAILED", () => ({
      answerId: failure.answerId, answerVersion: failure.answerVersion, code: codeOf(failure.error)
    }));
  }

  /**
   * The detail is built INSIDE the guard, so reading an error's code cannot
   * throw out of the writer, and an async sink's rejection is caught here, so it
   * can never become an unhandled rejection.
   */
  #log(event: string, detail: () => Record<string, unknown>): void {
    try {
      const returned: unknown = this.#deps.log(event, detail());
      void Promise.resolve(returned).catch(() => undefined);
    } catch {
      // A failing log sink never costs the caller anything.
    }
  }

  /**
   * Story format robustness (2026-10-12): an accepted reply that needed a repair, by code and ids only. LG-A: `repair` is
   * the first; `repairs` rides along only when there were two or more.
   */
  #logRepair(site: StoryCallSite, round: number, repairs: readonly ModelJsonRepair[], input: StoryWriteInput): void {
    if (repairs.length === 0) return;
    this.#log("STORY_REPLY_REPAIRED", () => ({
      answerId: input.answerId, answerVersion: input.answerVersion, round, site, repair: repairs[0]!,
      ...(repairs.length > 1 ? { repairs: [...repairs] } : {})
    }));
  }

  async #store(record: StoryRecordInput, stepLease: StoryStepLease): Promise<"INSERTED" | "ALREADY_PRESENT" | "RUN_ERASED"> {
    let stored: "INSERTED" | "ALREADY_PRESENT" | "RUN_ERASED";
    try {
      stored = await stepLease(() => this.#repository.insert(record));
    } catch (error) {
      // An erasure that landed before this step: the step's own lease refuses,
      // and an erased run has nothing left to tell.
      if (!isPrivateContentErased(error)) throw error;
      stored = "RUN_ERASED";
    }
    this.#log("STORY_STORED", () => ({
      answerId: record.answerId,
      answerVersion: record.answerVersion,
      outcome: record.outcome,
      failureCode: record.failureCode,
      stored
    }));
    return stored;
  }

  /**
   * Side-by-side spec §13 runner point 6: the story runs after DONE, so the policy travels with the write, never with the
   * writer. The write's own policy is the one used, `null` included; only an absent one falls back to the writer's
   * construction policy. With neither, the story is off, and the missing policy is logged once, by code and ids.
   */
  async #compose(input: StoryWriteInput): Promise<StoryRecordInput> {
    const pack = this.#deps.pack;
    if (!isStoryPack(pack)) return failedRecord(input, "STORY_PACK_INVALID", null);
    const policy = input.policy !== undefined ? input.policy : (this.#deps.policy ?? null);
    if (policy === null) {
      if (input.policy === undefined) {
        this.#log("STORY_POLICY_NOT_PASSED", () => ({ answerId: input.answerId, answerVersion: input.answerVersion }));
      }
      return failedRecord(input, "STORY_NOT_CONFIGURED", pack);
    }
    // Hosted spends money, and a story with no sealed ceiling of its own would be
    // refused by the gateway anyway (STORY_ENVELOPE_MISSING), after the material
    // was read and with a code the loop cannot name. Refuse here, before anything.
    if (this.#deps.hosted && policy.perStoryCeilingMicros === null) {
      return failedRecord(input, "STORY_ENVELOPE_MISSING", pack);
    }
    if (input.pathsRequired === true && input.paths === undefined) return failedRecord(input, "STORY_PATHS_INVALID", pack);
    const resolve: StoryRoleResolver = input.resolveProvider
      ?? ((roleRef) => this.#deps.resolveProvider(roleRef));
    // P4-D: a run's own role maker replaces the policy's ref for that run only.
    const storyteller = input.roleMakers?.storyteller ?? resolve(policy.storytellerRoleRef);
    const checker = input.roleMakers?.checker ?? resolve(policy.storyCheckerRoleRef);
    if (storyteller === null || checker === null) return failedRecord(input, "STORY_ROLE_UNAVAILABLE", pack);

    const snapshot: StoryRunSnapshot = {
      runId: input.runId,
      workItemId: input.workItemId,
      answerId: input.answerId,
      answerVersion: input.answerVersion,
      questionLine: input.questionLine,
      argumentLanguage: input.argumentLanguage,
      compositionBudgetTier: input.compositionBudgetTier,
      verdictBasis: input.verdictBasis,
      servedStatement: input.servedStatement,
      nodes: input.nodes,
      arrows: input.arrows,
      sensitivity: input.sensitivity,
      setAside: input.setAside,
      // Debate shape P2c: the snapshot's optional map fields reach the material; absent on every other run, whose
      // material stays byte for byte. The spread form keeps exactOptionalPropertyTypes satisfied.
      ...(input.alsoRaised === undefined ? {} : { alsoRaised: input.alsoRaised }),
      ...(input.answersNote === undefined ? {} : { answersNote: input.answersNote })
    };
    const stepLease = input.stepLease ?? BARE_STEP;
    const readEnrichment = this.#deps.readEnrichment ?? readStoryEnrichment;
    // Awaited INSIDE its own step lease, on the runner's own pool: the reader
    // borrows that lease rather than taking a second one.
    const enrichment = await stepLease(() => readEnrichment(this.#deps.pool, {
      runId: input.runId,
      nodes: input.nodes.map((node) => ({
        nodeId: node.nodeId,
        judgeArtifactRef: input.judgeArtifactRefs.get(node.nodeId) ?? null
      }))
    }));
    // V4 start step, Task 51: a path run's story is v5, told from its paths (path-final.ts). Every other story goes on below,
    // exactly as before.
    if (input.paths !== undefined) {
      return this.#composePaths(input, input.paths, { pack, policy, storyteller, checker, enrichment, stepLease });
    }
    // Engine redesign R1d (spec 2026-10-15 §7; INTERFACE §5.1; R1d decision 1): story v4 exactly when the run's receipt
    // carries engine 2 AND its length table — `input.engine?.engine === 2 && input.lengthGuidance !== undefined`. The
    // length table alone keeps the v3 story: today's contracts, no `length` field, today's bounds, no guided words (the
    // material differs only by LG-C's whole also-raised claims, ruling L19) (pre-flight PF-D6.3).
    const guidance = input.engine?.engine === 2 && input.lengthGuidance !== undefined ? input.lengthGuidance : null;
    // One shape (decision 2): the comparing judges' question kinds pick it (R2; `storyV4ShapeId`: their majority, a tie
    // or none the pack default). The model never writes shape_id: the material's index sets it on the decoded body, and
    // the stored row carries it.
    const v4: StoryV4Options | null = guidance === null
      ? null
      : Object.freeze({ shapeId: storyV4ShapeId(input, pack) });
    const built = buildStoryMaterial({
      snapshot,
      enrichment: enrichmentWithoutNodeIds(enrichment),
      budgetBytes: policy.materialBudget[input.compositionBudgetTier],
      shapeIds: new Set(pack.shapes.map((shape) => shape.id)),
      ...(input.lengthGuidance === undefined ? {} : { alsoRaisedWhole: true }),
      // R1d decision 6: under v4, each position once and review reasons only for disputed points; the index fixes the shape.
      ...(v4 === null ? {} : { v4 })
    });
    if (built.kind === "TOO_LARGE") {
      this.#log("STORY_MATERIAL_TOO_LARGE", () => ({
        answerId: input.answerId, bytes: built.bytes, budgetBytes: built.budgetBytes
      }));
      return failedRecord(input, "STORY_MATERIAL_TOO_LARGE", pack);
    }

    // Both prompts carry dev's argument-language directive (spec §14.1), so the
    // story and the checker's objection come out in the question's language.
    // Question-language spec 2026-10-13: on a locked (shape) run, the run's language is the lock — its one named
    // sentence, a last `question_language` field and the locked reply check. A stored pair the kernel would not
    // have locked reads back as no lock: today's directive and today's check.
    const languageName = input.argumentLanguage?.name ?? null;
    const lock = input.languageLocked === true && input.argumentLanguage !== null
      ? questionLanguageFromRun(input.argumentLanguage.tag, input.argumentLanguage.name)
      : null;
    // Debate shape (ruling W-STORY): the pack's map passages ride only with a material that sends a map field; every
    // other story gets the instructions it got before the debate shape, byte for byte.
    const mapFields = storyMaterialHasMapFields(built.material);
    // R1d: v4 contracts under engine 2 with the table; `null` builds today's v3 contracts byte for byte.
    // V4 reading level (owner N6): the reader sentence after the pack's text, before the language line; none without a level.
    const readingLevel = input.readingLevel ?? null;
    const storytellerContract = storyContractInArgumentLanguage(
      storyContractForSources(storyContractForReader(buildStorytellerContract(pack, mapFields, v4), readingLevel, "STORYTELLER"),
        input.webSources === true, "STORYTELLER"), languageName, lock);
    const checkerContract = storyContractInArgumentLanguage(
      storyContractForReader(buildStoryCheckerContract(pack, mapFields, v4), readingLevel, "CHECKER"), languageName, lock);
    const storytellerHash = storyContractHash(storytellerContract);
    const checkerHash = storyContractHash(checkerContract);
    // Length guidance under v4 only (LG-D Task 4, spec 2026-10-15 §3.4): a `length` field before the language field, the
    // allowances from the table and its guided words. `guidance` is null under v3, so every story request keeps today's
    // bytes and its bound objects (`storyGuidedBound` returns the policy's own object for null).
    const languageTag = input.argumentLanguage?.tag ?? null;
    const storytellerLength = guidance === null ? null
      : storyLengthField(guidance.story, languageTag, guidance.charactersPerWord);
    const checkerLength = guidance === null ? null
      : storyCheckerLengthField(guidance.story, guidance.steps.story_checker, languageTag, guidance.charactersPerWord);
    const storytellerBound = storyGuidedBound(policy.storytellerBound, "STORYTELLER", guidance);
    const checkerBound = storyGuidedBound(policy.checkerBound, "CHECKER", guidance);
    const storytellerWords = guidance === null ? {} : {
      guidedWords: storyGuidedWords(guidance.story),
      actualWordsOf: (content: string) => storyActualWords(content, guidance.charactersPerWord)
    };
    const checkerWords = guidance === null ? {} : { guidedWords: guidance.steps.story_checker };
    const callStoryRole = storyRoleCaller(input, stepLease);
    /** Who actually wrote each round's draft: its checker prefers another maker. */
    const draftWriterByRound = new Map<number, string>();
    /** R1d (PF-D6.2): who wrote each round's draft, as a role maker. A v4 revision revises ITS OWN draft, so it goes there. */
    const draftTellerByRound = new Map<number, StoryRoleMaker>();
    /**
     * Role rotation (spec 2026-10-11 Part 3): the rounds whose storyteller reply was accepted only after the
     * format repair try. Rounds, not repair packets; a gateway that reports no count reported none.
     */
    const repairedRounds = new Set<number>();
    // Reply language (2026-10-12): each draft and each objection is checked against the question's language.
    const storyInQuestionLanguage = replyLanguageCheckFor(input.questionLine, lock, STORY_BODY_PROSE);
    const checkerInQuestionLanguage = replyLanguageCheckFor(input.questionLine, lock, STORY_CHECKER_PROSE);
    /**
     * R1d decision 5: the FIRST storyteller's round-1 write error, kept for the backup's signal. A holder object, not a
     * `let`, so the closure's write is seen after the loop. Each backup loop records its own first write in a holder of its own.
     */
    const firstWrite: StoryFirstWrite = { failed: false, error: null };
    /**
     * `backupLoop` (pre-flight PF-D6.2): true for a backup storyteller's loop, whose every call goes straight to
     * `teller`. The first loop's round 1 keeps today's cost fallback (M7); its v4 revision goes straight to the round-1
     * draft's own writer. `loopWrite`: where this loop's first write (round `loopFirstRound`) records its failure.
     */
    const writeStoryWith = (teller: StoryRoleMaker, backupLoop: boolean, loopWrite: StoryFirstWrite = firstWrite, loopFirstRound = 1)
      : StoryLoopDependencies["writeStory"] =>
      async ({ round, priorObjection, priorDraft }) => {
        try {
          const reading = rememberingAcceptedReply((content, reply) =>
            classifyStoryContent(content, built.index, reply, storyInQuestionLanguage));
          // Story v4 round 2 (R1d decision 3; spec §7.2 item 8): the round-1 material unchanged (no prior_objection
          // field), the accepted round-1 draft as the model's own turn, the checker's problems in one fenced block.
          // v3 keeps today's prior_objection field.
          const revision: StoryRevisionTurn | null = v4 !== null && priorDraft !== null && priorObjection !== null
            ? Object.freeze({ ownDraft: storyDraftText(priorDraft), problems: priorObjection })
            : null;
          // R1d (PF-D6.2): a revision is sent to the maker that wrote the draft it revises (round 1 may have been served
          // by a cheaper maker), and neither it nor a backup call is handed to the cost fallback.
          const author = revision === null ? teller : (draftTellerByRound.get(round - 1) ?? teller);
          const keepMaker = backupLoop || revision !== null;
          const request = storyCallRequest({
            story: input,
            site: "STORYTELLER",
            round,
            providerRef: author.providerRef,
            bound: storytellerBound,
            contract: storytellerContract,
            contractHash: storytellerHash,
            material: withQuestionLanguageField(withReaderField(withLengthField(
              toStoryPromptMaterial(built.material, revision === null ? priorObjection : null), storytellerLength), readingLevel), lock),
            classifyContent: reading.classifyContent,
            ...(revision === null ? {} : { revision }),
            ...storytellerWords
          });
          // Task M7 (review ruling): a fallback storyteller is STRICTLY cheapest
          // first, the planned checker's maker included. Both calls spend ONE
          // story total, so a dearer storyteller could leave the checker unpaid
          // and fail a story cheapest-first would have made READY. Diversity is
          // preferred on the checker's side only; the lineage shows one maker
          // doing both jobs.
          const { result, servedBy } = await callStoryRole(author, request, null, keepMaker);
          draftWriterByRound.set(round, servedBy.providerRef);
          draftTellerByRound.set(round, servedBy);
          // Short refs on purpose: the checker judges this body against the SAME
          // material the storyteller read. Real ids are restored only for storage.
          const accepted = reading.acceptedAs(result.content);
          const body: StoryBody = parseStoryBody(result.content, built.index, accepted.reply);
          this.#logRepair("STORYTELLER", round, accepted.repairs, input);
          if ((result.repairAttempts ?? 0) > 0) repairedRounds.add(round);
          return {
            artifactRef: result.rawArtifactRef,
            callSiteKey: request.callSiteKey,
            // The maker ACTUALLY used, so "Written by" names a fallback model.
            lineage: lineageOf(result, servedBy.providerRef),
            body
          };
        } catch (error) {
          if (round === loopFirstRound) {
            loopWrite.failed = true;
            loopWrite.error = error;
          }
          throw error;
        }
      };
    /**
     * The check, by `maker`. The planned checker's call goes through the cost fallback (the planned checker asked first, a
     * fallback checker preferring a maker other than the draft's writer). A backup checker's call (`backup`) is the same request at the
     * backup call site, sent straight to its maker: the cost fallback could move it onto the writer's or the failed checker's.
     */
    const checkWith = (maker: StoryRoleMaker, backup: boolean): StoryLoopDependencies["checkStory"] => async ({ round, candidate }) => {
      // R1d: the v4 checker form carries `misleading`; the v3 reading is today's call, unchanged.
      const reading = rememberingAcceptedReply((content, reply) => (v4 === null
        ? classifyCheckerContent(content, reply, checkerInQuestionLanguage)
        : classifyCheckerContent(content, reply, checkerInQuestionLanguage, true)));
      const request = storyCallRequest({
        story: input,
        site: "CHECKER",
        round,
        providerRef: maker.providerRef,
        bound: checkerBound,
        contract: checkerContract,
        contractHash: checkerHash,
        material: withQuestionLanguageField(withReaderField(withLengthField(toCheckerPromptMaterial(built.material, candidate),
          checkerLength), readingLevel), lock),
        classifyContent: reading.classifyContent,
        ...checkerWords,
        ...(backup ? { backup: true as const } : {})
      });
      const { result, servedBy } = await callStoryRole(maker, request, draftWriterByRound.get(round) ?? null, backup);
      const accepted = reading.acceptedAs(result.content);
      const verdict = v4 === null
        ? parseCheckerVerdict(result.content, accepted.reply)
        : parseCheckerVerdict(result.content, accepted.reply, true);
      this.#logRepair("CHECKER", round, accepted.repairs, input);
      return {
        artifactRef: result.rawArtifactRef,
        callSiteKey: request.callSiteKey,
        lineage: lineageOf(result, servedBy.providerRef),
        verdict
      };
    };
    const checkStory = checkWith(checker, false);
    // Story v4 only, as the backup storyteller: a backup checker of another company when the checker's call cannot be completed.
    const backupChecker = (avoidRefs: readonly string[]) => (v4 === null ? {} : {
      backupChecker: this.#backupCheckerFor(input, { checker, avoidRefs, checkWith: (maker) => checkWith(maker, true) })
    });
    const outcome = await runStoryLoop(
      v4 === null ? { maxRounds: policy.loopMaxRounds } : { maxRounds: policy.loopMaxRounds, v4: true as const },
      { writeStory: writeStoryWith(storyteller, false), checkStory, ...backupChecker([]) }
    );
    this.#logLoopOutcome(outcome, input);
    // Under v4 only, when the first loop ended FAILED with no draft because round 1's write failed with one of the four
    // signals: a loop with a backup storyteller of another maker, the same checker, rounds maxRounds+1.. (STORY:STORYTELLER:3/4
    // with 2 rounds) and its own tries; when that one's first write fails the same way, the next storyteller of yet another
    // company, until one writes or none is left (`#withBackup`, which a path story shares). Engine 1 keeps no backup: its runner
    // hands it no candidates.
    const { served, backup } = v4 === null ? { served: outcome, backup: null } : await this.#withBackup(input, {
      first: outcome, firstWrite, storyteller, checker, policy,
      loop: (teller, firstRound, avoidRefs, loopWrite) => runStoryLoop(
        { maxRounds: policy.loopMaxRounds, v4: true, firstRound },
        // The storytellers that failed in this story check none of the backup's drafts, nor do their companies.
        { writeStory: writeStoryWith(teller, true, loopWrite, firstRound), checkStory, ...backupChecker(avoidRefs) }
      )
    });
    // R1d decision 4: a wording note (not satisfied, not misleading) is served READY with no reservation and never shown
    // to a reader; the checker's own artifact holds its text. Logged by code and round only.
    if (v4 !== null) {
      for (const round of served.rounds) {
        if (round.checker !== null && !round.satisfied && round.misleading === false) {
          this.#log("STORY_WORDING_NOTE_ONLY", () => ({
            answerId: input.answerId, answerVersion: input.answerVersion, round: round.round
          }));
        }
      }
    }
    // Charts (design 2026-10-28) and tables (data blocks, 2026-10-30): one more call, after an accepted story, to the maker
    // that wrote the served draft, when the debate holds something worth showing. The story is stored as it is whatever
    // becomes of it.
    const blocks = served.outcome === "FAILED" || this.#deps.charts !== true ? NO_BLOCKS : await this.#blocksFor(input, {
      view: built.material,
      fieldsOf: (body) => toChartsPromptMaterial(built.material, body, storyFiguresField(built.material)),
      ranking: true,
      scoreTexts: built.index.scoreTexts,
      refMap: built.refMap,
      body: served.body,
      teller: draftTellerByRound.get(served.servedRound) ?? storyteller,
      bound: storytellerBound,
      languageName,
      lock,
      call: (planned, request) => callStoryRole(planned, request, null)
    });
    return recordFromOutcome(input, pack, served, built.refMap, repairedRounds.size, backup, blocks);
  }

  /**
   * V4 start step, Task 51 (story v5): a path run's story. The material is built from the write (`storyPathsMaterial`), its
   * points from the snapshot's nodes with the enrichment's disputes, from the runner's ladder step on (`pathsFromStep`);
   * the storyteller (story.paths.v7) and the check (story.paths-check.v6) run v4's rounds (only a misleading problem starts
   * round 2, which revises its own draft), every call under the story's one fence (`randomBytes`) with the shared fields
   * marked for the cache. The reader sentence and the language line are added as for every story. The shape is code's
   * (`storyV4ShapeId`); each path's id stays its `position_ref`, the node refs are mapped back to node ids.
   * Task 54c (owner, 4 Nov, "Keep all three"): the three features v4's story has, by v4's own rules. On a debate that read the web
   * (`webSources`), a looked-up point carries its extract and the storyteller is told item 7's two sentences
   * (`storyContractForSources`, the check nothing new); a round-1 write that fails with one of the four signals hands the story to
   * each backup storyteller of another maker in turn (`#withBackup`, v4's rule, under the same fence and line); and an accepted story gets
   * its charts and tables call (`#blocksFor`, over `storyPathsBlocksView`, every packet under the line, no ranking of paths).
   */
  async #composePaths(input: StoryWriteInput, paths: StoryPathsInput, args: Readonly<{
    pack: StoryPack;
    policy: StoryPolicy;
    storyteller: StoryRoleMaker;
    checker: StoryRoleMaker;
    enrichment: ReadonlyMap<string, StoryNodeEnrichment>;
    stepLease: StoryStepLease;
  }>): Promise<StoryRecordInput> {
    const { pack, policy, storyteller, checker, stepLease } = args;
    const disputed = new Set([...args.enrichment].filter(([, entry]) => entry.reviewOutcome === "dispute").map(([nodeId]) => nodeId));
    const { points, refMap } = storyPathsPointsOf(input.nodes, disputed);
    const languageName = input.argumentLanguage?.name ?? null;
    const languageTag = input.argumentLanguage?.tag ?? null;
    const lock = input.languageLocked === true && input.argumentLanguage !== null
      ? questionLanguageFromRun(input.argumentLanguage.tag, input.argumentLanguage.name)
      : null;
    const readingLevel = input.readingLevel ?? null;
    const guidance = input.lengthGuidance ?? null;
    const materialInput = {
      ...paths, points, questionLine: input.questionLine, readingLevel, language: lock,
      length: guidance === null ? null : storyLengthField(guidance.story, languageTag, guidance.charactersPerWord)
    };
    const built = storyPathsMaterial(materialInput, input.pathsFromStep === undefined ? {} : { fromStep: input.pathsFromStep });
    if (!built.fits) {
      this.#log("STORY_MATERIAL_TOO_LARGE", () => ({
        answerId: input.answerId, bytes: built.bodyBytes + STORY_PATHS_LIMITS.roundTwoRoomBytes, budgetBytes: STORY_PATHS_LIMITS.bodyMaxBytes
      }));
      return failedRecord(input, "STORY_MATERIAL_TOO_LARGE", pack);
    }
    const index = storyPathsStoryIndex(materialInput, built, new Set(pack.shapes.map((shape) => shape.id)), storyV4ShapeId(input, pack));
    // Task 54c (W1-5): v4's order, the reader sentence, then item 7's two sentences when the debate read the web, then the language.
    // The story of a debate that asks for a thing asks v7's words with the end game's paragraph last (story.paths.end-game.v1); its check stays v6.
    const storytellerBase = paths.answerAskedFor === undefined ? STORY_PATHS_V7_PROMPT_CONTRACT : STORY_PATHS_END_GAME_PROMPT_CONTRACT;
    const storytellerContract = storyContractInArgumentLanguage(storyContractForSources(
      storyContractForReader(storytellerBase, readingLevel, "STORYTELLER"), input.webSources === true, "STORYTELLER"), languageName, lock);
    const checkerContract = storyContractInArgumentLanguage(
      storyContractForReader(STORY_PATHS_CHECK_V6_PROMPT_CONTRACT, readingLevel, "CHECKER"), languageName, lock);
    const storytellerHash = storyContractHash(storytellerContract);
    const checkerHash = storyContractHash(checkerContract);
    const storytellerBound = storyGuidedBound(policy.storytellerBound, "STORYTELLER", guidance);
    const checkerBound = storyGuidedBound(policy.checkerBound, "CHECKER", guidance);
    const storytellerWords = guidance === null ? {} : {
      guidedWords: storyGuidedWords(guidance.story),
      actualWordsOf: (content: string) => storyActualWords(content, guidance.charactersPerWord)
    };
    const checkerWords = guidance === null ? {} : { guidedWords: guidance.steps.story_checker };
    // Every packet of the story leaves under the line the material was fitted to (review of Task 51): a draft longer than the
    // round-two room is refused before it is sent, never sent past it.
    const framing = {
      ...(input.randomBytes === undefined ? {} : { randomBytes: input.randomBytes }), sharedFirstFieldCount: built.sharedFieldCount, sentLine: storyPathsGuard
    };
    const callStoryRole = storyRoleCaller(input, stepLease);
    const draftWriterByRound = new Map<number, string>();
    const draftTellerByRound = new Map<number, StoryRoleMaker>();
    const repairedRounds = new Set<number>();
    const storyInQuestionLanguage = replyLanguageCheckFor(input.questionLine, lock, STORY_BODY_PROSE);
    const checkerInQuestionLanguage = replyLanguageCheckFor(input.questionLine, lock, STORY_CHECKER_PROSE);
    /** The first storyteller's round-1 write error, for the backup's signal (v4's holder). */
    const firstWrite: StoryFirstWrite = { failed: false, error: null };
    /**
     * `backupLoop`: a backup storyteller's loop, whose every call goes straight to `teller` (v4's rule). `loopWrite`: where this
     * loop's first write (round `loopFirstRound`) records its failure.
     */
    const writeStoryWith = (teller: StoryRoleMaker, backupLoop: boolean, loopWrite: StoryFirstWrite = firstWrite, loopFirstRound = 1)
      : StoryLoopDependencies["writeStory"] =>
      async ({ round, priorObjection, priorDraft }) => {
        try {
          const reading = rememberingAcceptedReply((content, reply) => classifyStoryContent(content, index, reply, storyInQuestionLanguage));
          const revision: StoryRevisionTurn | null = priorDraft !== null && priorObjection !== null
            ? Object.freeze({ ownDraft: storyDraftText(priorDraft), problems: priorObjection })
            : null;
          // A revision goes to the maker that wrote the draft it revises; neither it nor a backup call goes through the cost fallback
          // (v4's rule).
          const author = revision === null ? teller : (draftTellerByRound.get(round - 1) ?? teller);
          const request = storyCallRequest({
            story: input, site: "STORYTELLER", round, providerRef: author.providerRef, bound: storytellerBound,
            contract: storytellerContract, contractHash: storytellerHash, material: built.fields, classifyContent: reading.classifyContent,
            ...(revision === null ? {} : { revision }), ...storytellerWords, ...framing
          });
          const { result, servedBy } = await callStoryRole(author, request, null, backupLoop || revision !== null);
          draftWriterByRound.set(round, servedBy.providerRef);
          draftTellerByRound.set(round, servedBy);
          const accepted = reading.acceptedAs(result.content);
          const body: StoryBody = parseStoryBody(result.content, index, accepted.reply);
          this.#logRepair("STORYTELLER", round, accepted.repairs, input);
          if ((result.repairAttempts ?? 0) > 0) repairedRounds.add(round);
          return { artifactRef: result.rawArtifactRef, callSiteKey: request.callSiteKey, lineage: lineageOf(result, servedBy.providerRef), body };
        } catch (error) {
          if (round === loopFirstRound) {
            loopWrite.failed = true;
            loopWrite.error = error;
          }
          throw error;
        }
      };
    /** The check, by `maker`; a backup checker's (`backup`) at the backup call site, straight to its maker (v4's rule above). */
    const checkWith = (maker: StoryRoleMaker, backup: boolean): StoryLoopDependencies["checkStory"] => async ({ round, candidate }) => {
      // Whether a checker replied in this call, or a try of it failed for anything but the 100K line: only a call the line refused with
      // neither is "never asked" (the loop then asks that no other checker of the round was reached either).
      const watch = storyCheckerWatch();
      const reading = rememberingAcceptedReply(watch.classify((content: string, reply?: ModelReplyFacts) =>
        classifyStoryPathsCheckContent(content, reply, checkerInQuestionLanguage)));
      const request = storyCallRequest({
        story: input, site: "CHECKER", round, providerRef: maker.providerRef, bound: checkerBound, contract: checkerContract,
        contractHash: checkerHash, material: built.checkerOf(candidate), classifyContent: reading.classifyContent, ...checkerWords, ...framing,
        ...(backup ? { backup: true as const } : {})
      });
      let called: Awaited<ReturnType<typeof callStoryRole>>;
      try {
        called = await callStoryRole(maker, request, draftWriterByRound.get(round) ?? null, backup, watch.tried);
      } catch (error) {
        throw watch.refusalOf(error);
      }
      const { result, servedBy } = called;
      const accepted = reading.acceptedAs(result.content);
      const verdict = parseStoryPathsCheckVerdict(result.content, accepted.reply);
      this.#logRepair("CHECKER", round, accepted.repairs, input);
      return {
        artifactRef: result.rawArtifactRef,
        callSiteKey: request.callSiteKey,
        lineage: lineageOf(result, servedBy.providerRef),
        verdict: { satisfied: verdict.satisfied, objection: verdict.objection, misleading: verdict.misleading }
      };
    };
    const checkStory = checkWith(checker, false);
    const backupChecker = (avoidRefs: readonly string[]) =>
      this.#backupCheckerFor(input, { checker, avoidRefs, checkWith: (maker) => checkWith(maker, true) });
    // The checker reads the story draft, so it is the call the 100K line can refuse. When the line kept every checker of the round from
    // the draft (none replied, none failed otherwise, and no backup checker with the vendor's own count could take it), the paid draft
    // is served not checked.
    const outcome = await runStoryLoop({ maxRounds: policy.loopMaxRounds, v4: true, notCheckedWhen: storyCheckNeverAsked },
      { writeStory: writeStoryWith(storyteller, false), checkStory, backupChecker: backupChecker([]) });
    this.#logLoopOutcome(outcome, input);
    // v4's backup storytellers, each in turn, their rounds after the first loop's, under the story's one fence and line.
    const { served, backup } = await this.#withBackup(input, {
      first: outcome, firstWrite, storyteller, checker, policy,
      loop: (teller, firstRound, avoidRefs, loopWrite) => runStoryLoop({ maxRounds: policy.loopMaxRounds, v4: true, firstRound, notCheckedWhen: storyCheckNeverAsked },
        { writeStory: writeStoryWith(teller, true, loopWrite, firstRound), checkStory, backupChecker: backupChecker(avoidRefs) })
    });
    for (const round of served.rounds) {
      if (round.checker !== null && !round.satisfied && round.misleading === false) {
        this.#log("STORY_WORDING_NOTE_ONLY", () => ({ answerId: input.answerId, answerVersion: input.answerVersion, round: round.round }));
      }
    }
    // Task 54c: v4's charts and tables call, after an accepted story, to the maker that wrote the served draft, over the points the
    // story read (each path's root a position), every packet under the line; a path story gets no ranking. The story is stored as it
    // is whatever becomes of the call.
    let blocks: StoryBlocks = NO_BLOCKS;
    if (served.outcome !== "FAILED" && this.#deps.charts === true) {
      const view = storyPathsBlocksView({ nodes: input.nodes, arrows: input.arrows, refMap, pointRefs: built.pointRefs });
      blocks = await this.#blocksFor(input, {
        view,
        fieldsOf: (body) => storyPathsChartsFields({ questionLine: input.questionLine, view, body }),
        ranking: false,
        scoreTexts: new Set<string>(),
        refMap,
        body: served.body,
        teller: draftTellerByRound.get(served.servedRound) ?? storyteller,
        bound: storytellerBound,
        languageName,
        lock,
        call: (planned, request) => callStoryRole(planned, request, null),
        sentLine: storyPathsGuard
      });
    }
    // Each path's id stays its position_ref; the point refs become node ids, and they alone are the story's point numbers.
    const restoreMap = new Map([...refMap, ...paths.paths.map((path) => [path.pathId, path.pathId] as const)]);
    return recordFromOutcome(input, pack, served, refMap, repairedRounds.size, backup, blocks, restoreMap);
  }

  /**
   * One rule for a v4 story and a path story: when the first loop ended FAILED with no draft because round 1's write failed with
   * one of the four signals, a loop (`loop`) with a backup storyteller of another maker than the first storyteller's and the
   * checker's, the same checker, rounds maxRounds+1.. (STORY:STORYTELLER:3/4 with 2 rounds) and its own tries; when that loop's
   * own first write fails with a signal too, the next storyteller of yet another company, never one that already failed here, until
   * one writes or none is left (`runWithBackupWriters`, the rule every dig and report step has). Each backup loop asks its rounds at
   * the same call sites under its own maker, whose allowance is its own. Otherwise the first loop is served. The stored record
   * names the first signal and the first storyteller. A loop whose rounds would pass the story's last call site is never started
   * (NO_ROUND_LEFT). Logs by code and refs only.
   */
  async #withBackup(input: StoryWriteInput, args: Readonly<{
    first: StoryLoopOutcome;
    /** The first storyteller's round-1 write, read after the first loop (the writer's holder). */
    firstWrite: StoryFirstWrite;
    storyteller: StoryRoleMaker;
    checker: StoryRoleMaker;
    policy: StoryPolicy;
    /** A backup loop with `teller` from `firstRound`, its backup checker avoiding `avoidRefs`, its first write kept in `loopWrite`. */
    loop: (teller: StoryRoleMaker, firstRound: number, avoidRefs: readonly string[], loopWrite: StoryFirstWrite) => Promise<StoryLoopOutcome>;
  }>): Promise<Readonly<{ served: StoryLoopOutcome; backup: StoryBackupRecord | null }>> {
    const { first, firstWrite, storyteller, checker, policy } = args;
    const log = (event: string, detail: Record<string, unknown>): void =>
      this.#log(event, () => ({ answerId: input.answerId, answerVersion: input.answerVersion, ...detail }));
    const firstRound = policy.loopMaxRounds + 1;
    if (firstRound + policy.loopMaxRounds - 1 > STORY_BACKUP_ROUNDS.lastCallSiteRound) {
      const none = Object.freeze({ served: first, backup: null });
      if (first.outcome !== "FAILED" || first.rounds.length !== 0 || !firstWrite.failed) return none;
      const signal = storyBackupSignalOf(firstWrite.error);
      if (signal === null) return none;
      const chosen = pickBackupStoryteller({
        candidates: input.backupCandidates ?? [], firstRef: storyteller.providerRef, checkerRef: checker.providerRef, makers: input.backupMakers,
        ...(input.backupSameCompany === true ? { sameCompany: true } : {})
      });
      log(STORY_BACKUP_UNAVAILABLE, { signal, reason: chosen === null ? "NO_CANDIDATE" : "NO_ROUND_LEFT", step: STORY_BACKUP_STEP });
      return none;
    }
    const ran = await runWithBackupWriters({
      first, firstWrite, candidates: input.backupCandidates ?? [], makers: input.backupMakers,
      ...(input.backupSameCompany === true ? { sameCompany: true } : {}),
      writerRef: storyteller.providerRef, checkerRef: checker.providerRef, step: STORY_BACKUP_STEP, log,
      loop: async (teller, avoidRefs, loopWrite) => {
        const served = await args.loop(teller, firstRound, avoidRefs, loopWrite);
        this.#logLoopOutcome(served, input);
        return served;
      }
    });
    return Object.freeze({ served: ran.outcome, backup: ran.backup });
  }

  /**
   * The loop's backup checker for one story: the run's members as candidates (the same lists as the backup storyteller's, unless a
   * one-company debate hands over its own, `checkerBackupCandidates`), the
   * planned checker's company excluded, and `avoidRefs` (the first storyteller, in the backup storyteller's loop) avoided too; after
   * the 100K line, only those that count a packet themselves (`countedRefs`). Logged by codes and refs only, beside the answer it is for.
   */
  #backupCheckerFor(input: StoryWriteInput, args: Readonly<{
    checker: StoryRoleMaker;
    avoidRefs: readonly string[];
    checkWith: (maker: StoryRoleMaker) => StoryLoopDependencies["checkStory"];
  }>): NonNullable<StoryLoopDependencies["backupChecker"]> {
    return storyBackupCheckerOf({
      candidates: input.checkerBackupCandidates ?? input.backupCandidates ?? [], makers: input.backupMakers,
      ...(input.checkerBackupCandidates === undefined ? {} : { sameCompany: true }), checkerRef: args.checker.providerRef, avoidRefs: args.avoidRefs,
      ...(input.countedRefs === undefined ? {} : { counted: (providerRef: string) => input.countedRefs!.includes(providerRef) }),
      step: STORY_BACKUP_STEP, checkWith: args.checkWith,
      log: (event, detail) => this.#log(event, () => ({ answerId: input.answerId, answerVersion: input.answerVersion, ...detail }))
    });
  }

  /**
   * Charts and tables (design 2026-10-28, data blocks 2026-10-30): the block call and its checks (charts.ts, blocks.ts),
   * made only when the debate holds figures, options or arguments for and against (`storyBlockNeeds`); then the ranking
   * of the answers, which code builds whatever became of the call. Never throws: a refused call, money, a reply that is
   * not a plan, or a plan with nothing that passes, all mean no planned blocks, logged by code and counts only.
   * Task 54c: a path story's call too, over its own view of the debate (`storyPathsBlocksView`), with its own fields, no ranking and
   * the 100K line on every packet; v4's call is unchanged.
   */
  async #blocksFor(input: StoryWriteInput, args: Readonly<{
    /** What the need test, the checks and the ranking read: v4's material, or a path story's view (Task 54c). */
    view: Pick<StoryMaterial, "positions" | "points">;
    /** The call's fields over the accepted story, before the language field: v4's `toChartsPromptMaterial`, or `storyPathsChartsFields`. */
    fieldsOf: (body: StoryBody) => readonly FramedMaterialField[];
    /** Owner decision Q5: code's ranking of three answers or more (v4). A path run ranks no path against another: false (Task 54c). */
    ranking: boolean;
    scoreTexts: ReadonlySet<string>;
    refMap: ReadonlyMap<string, string>;
    body: StoryBody;
    teller: StoryRoleMaker;
    bound: CallBound;
    languageName: string | null;
    lock: QuestionLanguage | null;
    call: (planned: StoryRoleMaker, request: ProviderCallRequest) => Promise<Readonly<{ result: ProviderCallResult }>>;
    /** Task 54c: a path story's line on every packet of the call (`storyPathsGuard`); absent on v4's, today's request. */
    sentLine?: (packet: PromptPacket, count?: SentPacketCount) => Promise<PromptPacket>;
  }>): Promise<StoryBlocks> {
    const needs = storyBlockNeeds(args.view);
    let planned: Readonly<{ form: StoryQuestionForm | null; charts: readonly StoryChart[]; tables: readonly StoryTable[] }> =
      { form: null, charts: [], tables: [] };
    if (storyBlockCallNeeded(needs)) {
      try {
        const contract = storyContractInArgumentLanguage(buildStoryChartsContract(), args.languageName, args.lock);
        const reading = rememberingAcceptedReply((content, reply) => classifyStoryChartsContent(content, reply));
        const request = storyCallRequest({
          story: input,
          site: "CHARTS",
          round: 1,
          providerRef: args.teller.providerRef,
          bound: args.bound,
          contract,
          contractHash: storyContractHash(contract),
          material: withQuestionLanguageField(args.fieldsOf(args.body), args.lock),
          classifyContent: reading.classifyContent,
          ...(args.sentLine === undefined ? {} : { sentLine: args.sentLine })
        });
        const { result } = await args.call(args.teller, request);
        const accepted = reading.acceptedAs(result.content);
        const read = parseStoryBlocks(result.content, {
          body: args.body,
          claims: storyMaterialClaims(args.view),
          scoreTexts: args.scoreTexts,
          sides: storyArgumentSides(args.view)
        }, accepted.reply);
        planned = { form: read.form, charts: restoreChartRefs(read.charts, args.refMap), tables: restoreTableRefs(read.tables, args.refMap) };
        this.#log("STORY_CHARTS_WRITTEN", () => ({
          answerId: input.answerId, answerVersion: input.answerVersion,
          charts: planned.charts.length, tables: planned.tables.length, dropped: [...read.dropped]
        }));
      } catch (error) {
        this.#log("STORY_CHARTS_FAILED", () => ({
          answerId: input.answerId, answerVersion: input.answerVersion, code: codeOf(error)
        }));
      }
    }
    // Owner decision Q5: three answers or more always get their ranking, in the list of points for a question answered
    // in words, in "Why this answer" otherwise (an unknown kind included).
    const ranking = args.ranking && needs.ranking ? storyRanking(args.view, storyFormIsProseOnly(planned.form) ? "appendix" : "why") : null;
    let tables = planned.tables;
    if (ranking !== null) {
      try {
        tables = [...restoreTableRefs([ranking], args.refMap), ...planned.tables];
      } catch (error) {
        this.#log("STORY_CHARTS_FAILED", () => ({
          answerId: input.answerId, answerVersion: input.answerVersion, code: codeOf(error)
        }));
      }
    }
    return Object.freeze({ charts: planned.charts, tables: Object.freeze([...tables]) });
  }

  /**
   * Why a story failed, why an earlier draft is the one served, or that a draft is served not checked (which also alarms the team):
   * codes only, one loop at a time.
   */
  #logLoopOutcome(outcome: StoryLoopOutcome, input: StoryWriteInput): void {
    if (outcome.outcome !== "FAILED" && outcome.notChecked === true) {
      const cause = outcome.laterFailure?.cause ?? "UNKNOWN";
      this.#log(STORY_SERVED_NOT_CHECKED, () => ({ answerId: input.answerId, answerVersion: input.answerVersion, servedRound: outcome.servedRound, cause }));
      teamAlarm(STORY_SERVED_NOT_CHECKED, { code: cause, runId: input.runId, answerId: input.answerId, answerVersion: input.answerVersion,
        servedRound: outcome.servedRound });
    } else if (outcome.outcome === "FAILED") {
      this.#log("STORY_LOOP_FAILED", () => ({
        answerId: input.answerId,
        answerVersion: input.answerVersion,
        failureCode: outcome.failureCode,
        cause: outcome.cause,
        rounds: outcome.rounds.length
      }));
    } else if (outcome.laterFailure !== null) {
      const laterFailure = outcome.laterFailure;
      this.#log("STORY_LATER_ROUND_FAILED", () => ({
        answerId: input.answerId,
        answerVersion: input.answerVersion,
        servedRound: outcome.servedRound,
        failureCode: laterFailure.failureCode,
        cause: laterFailure.cause
      }));
    }
  }
}
