// apps/runner/src/dig-suggestions-step.ts
import { createHash } from "node:crypto";
import { DIG_LEVEL_MAX, PATH_ID_PATTERN, WEB_CONTRACT_LIMITS, type DigSuggestion } from "@debateai/contract";
import {
  PATH_SUGGESTIONS_CARRIER, PostgresDigPicksRunnerRepository, PostgresInvestigationRunnerRepository, PostgresPathSuggestionsRepository,
  decryptLeasedContentForRun, encryptAttestedContentForRun, prepareLeasedContentEncryptionForRuns, withRunContentLease, type Pool
} from "@debateai/db";
import {
  WEB_SUGGEST_DIG_PROMPT_CONTRACT, WEB_SUGGEST_PROMPT_CONTRACT, classifyStructuredArtifact, parseStructuredArtifact, webSuggestDigMaterialFields,
  webSuggestDigReplySchema, webSuggestMaterialFields, webSuggestReplySchema, webSuggestionsKept
} from "@debateai/judgement";
import { TypedDomainError, withQuestionLanguageField, type QuestionLanguage } from "@debateai/kernel";
import {
  buildFramedPrompt, buildFramedRepairPrompt, rememberingAcceptedReply, schemaFailureLocator, type ContentClassification, type ModelReplyFacts,
  type ProviderCallRequest, type ProviderCallResult, type RejectedProviderContent
} from "@debateai/providers";
import { PATH_REWRITE_POLICY } from "@debateai/register";
import { pathRewriteSuggestCallSiteKey, type StoryRoleMaker } from "@debateai/story";
import { engineContractHash } from "./engine-contracts.js";
import { endsThisCopy } from "./engine-judging.js";
import { readAlreadyInvestigated } from "./investigation-digest.js";
import type { PathRewriteDigPath, PathRewriteQuestion } from "./path-rewrite-material.js";

/**
 * THE SUGGESTIONS ON A DIG'S OWN PATHS (plan 2026-10-30 task W4-3; owner Q7, 31 Oct: "only new POV or deeper insights that
 * could change the dig path should be included as options to dig into").
 *
 * Plain words: once a dig's rewrite is stored, one small call per path of the dig (Haiku, the rewrite's writer, all at once)
 * offers up to 3 follow-up questions the person may choose to dig into, told what the whole debate already investigated. It
 * may offer none.
 * They are asked after the rewrite's row is stored, beside the climb, so the rewrite the person waits for never waits for them
 * (`writeOwnPathSuggestions`). Each path's set goes to the suggestions store (migration 0141) as soon as its call answers, the dig
 * being both the run that paid and sealed it and the debate whose map holds the path. A rewrite row whose sealed text carries
 * `dig_suggestions` keeps them there, and the page reads those when the store has no set for the path; other rows have theirs in
 * the store. Erasing the dig erases both. When a runner stops before writing them, the tree's sweep writes them from the store
 * alone, each call already answered replayed free (path-rewrite.ts `owedDigSuggestions`).
 * The other two times the AI offers (migration 0141's store, `identity.path_suggestions`; each row sealed under the run that paid):
 * - a first debate's paths, once its story is written: the approved web.suggest.v1 (`writeFirstDebateSuggestions`);
 * - a path a rewrite changed (owner Q-D8): `refreshPathSuggestions`, web.suggest-dig.v1 on its new text, for a dig's rewrite of its
 *   parent path and for a climb's rewrite of a path above; the newest set is what the page offers, even an empty one.
 * - None on Free (owner F14: no AI call on Free; Free gets only the kinds code finds, packages/serve dig-suggestions.ts).
 * - None at level 10 (DIG_LEVEL_MAX): those paths cannot be dug.
 * - Money: every call is the dig's, `PATH_REWRITE:SUGGEST:<path>` on the story lane, charged on the same never-walled seam as
 *   its rewrite (`pathRewriteSeam`): a dig that started always gets them.
 * - A call that fails leaves that path without suggestions (the person may still add their own view); nothing stops the rewrite.
 *   The set it keeps says it failed (`failed`), never that none were offered, so the page tells the two apart.
 * - Slips: code's salvage first (a suggestion resting on a point this path does not have is dropped, the rest kept), then the
 *   gateway's smallest follow-up; then the same AI asked again by the tree's sweep, a few times after a growing pause
 *   (DIG_SUGGESTIONS_ASKS), at the same call site, so only within that site's allowance of attempts: once it is used up, the set stays
 *   failed. No backup AI yet: one would have to be counted in the share shown before a dig.
 */

/**
 * How many times the AI is asked for one path's suggestions in all, and the pause before each ask after the first (from when the
 * failed set before it was kept). The sweep that asks again walks a dig every few minutes for days, so both pauses fall inside it.
 */
export const DIG_SUGGESTIONS_ASKS = Object.freeze({ most: 3, pausesMs: Object.freeze([20 * 60_000, 2 * 60 * 60_000]) });

/** The refusal of a call whose call site has used its whole allowance of attempts: asking again would buy nothing more. */
const CALL_SITE_ALLOWANCE_SPENT = "CALL_BUDGET_EXHAUSTED";

/**
 * One path's offer: the suggestions kept, and `failed` when the call failed or its reply did not parse (nothing was offered);
 * `spent` when it failed because its call site's allowance was used up (it is not asked again).
 */
export type DigPathSuggestions = Readonly<{ position_ref: string; suggestions: readonly DigSuggestion[]; failed?: true; spent?: true }>;

/** One dig's suggestions to write, handed by the rewrite (path-rewrite.ts). */
export type DigSuggestionsJob = Readonly<{
  digRunId: string;
  workItemId: string;
  level: number;
  free: boolean;
  question: PathRewriteQuestion;
  digPaths: readonly PathRewriteDigPath[];
  /** What the rewrite says the dig changed, sentence by sentence. */
  whatChanged: readonly string[];
  writer: StoryRoleMaker;
  send: (maker: StoryRoleMaker, request: ProviderCallRequest) => Promise<ProviderCallResult>;
  log: (event: string, detail: Record<string, unknown>) => void;
}>;

/** A suggestion's id: worked out by code from the dig, its path and its place, so a replay names it the same way. */
export function digSuggestionIdOf(digRunId: string, positionRef: string, at: number): string {
  return `s-${createHash("sha256").update(["debateai.dig-suggestion.v1", digRunId.toLowerCase(), positionRef, String(at)].join("\0"), "utf8").digest("hex").slice(0, 32)}`;
}

/**
 * A set of suggestions as 0141 seals it. `failed`: the AI could not make suggestions this time (its call failed, or its reply did
 * not parse), so the empty list is not "none offered"; `asks`, on a failed set: how many times the AI has been asked for the path
 * (DIG_SUGGESTIONS_ASKS.most once its call site's allowance is used up).
 */
export type PathSuggestionsContent = Readonly<{ suggestions: readonly DigSuggestion[]; failed?: true; asks?: number }>;
/** A path whose newest set says the AI failed: how many times it was asked, and when that set was kept. */
export type FailedPathSuggestions = Readonly<{ asks: number; recordedAt: string }>;
/** 0141's store, as the steps use it: the positions a debate already has a set for, and one set to keep under the paying run's key. */
export type PathSuggestionsStore = Readonly<{
  positionsOf: (debateRunId: string) => Promise<ReadonlySet<string>>;
  record: (input: Readonly<{ setId: string; runId: string; debateRunId: string; positionRef: string; content: PathSuggestionsContent }>) => Promise<string>;
  /** The positions (in lower case) whose newest set says the AI failed, opened under each set's own run's key. Absent: none read. */
  failedOf?: (debateRunId: string) => Promise<ReadonlyMap<string, FailedPathSuggestions>>;
}>;

/** The set id of the AI's ask number `ask` (2 or more) for a dig's own path whose earlier ask failed: a new set, newer than it. */
export function ownPathSuggestionsAskSetIdOf(digRunId: string, positionRef: string, ask: number): string {
  return uuidShaped(createHash("sha256").update(["debateai.path-suggestions.ask.v1", digRunId.toLowerCase(), positionRef, String(ask)].join("\0"), "utf8")
    .digest("hex"));
}

/** Whether a failed set may be asked again now: asks left, and its pause over (`now` in ms). */
function askAgainDue(failed: FailedPathSuggestions, now: number): boolean {
  if (failed.asks >= DIG_SUGGESTIONS_ASKS.most) return false;
  const pause = DIG_SUGGESTIONS_ASKS.pausesMs[Math.max(0, failed.asks - 1)] ?? DIG_SUGGESTIONS_ASKS.pausesMs.at(-1)!;
  const at = Date.parse(failed.recordedAt);
  return !Number.isNaN(at) && now - at >= pause;
}

/** A set's id, worked out by code, so a second copy of the same work writes ALREADY. */
export function pathSuggestionsSetIdOf(runId: string, debateRunId: string, positionRef: string, step: number): string {
  return uuidShaped(createHash("sha256").update(["debateai.path-suggestions.v1", runId.toLowerCase(), debateRunId.toLowerCase(), positionRef, String(step)].join("\0"), "utf8")
    .digest("hex"));
}

/** A sha256 hex digest as a version-5-shaped uuid, the set ids' form. */
function uuidShaped(hex: string): string {
  const variant = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const SUGGESTION_MAX = WEB_CONTRACT_LIMITS.suggestionTextMaxChars;
/** What the person reads and may pick: the question, then why it could change the path, cut at the contract's length. */
const suggestionText = (question: string, why: string): string => {
  const both = `${question.trim()} ${why.trim()}`;
  return both.length <= SUGGESTION_MAX ? both : question.trim().slice(0, SUGGESTION_MAX);
};

type PathInput = Readonly<{
  fields: ReturnType<typeof webSuggestDigMaterialFields>;
  refs: ReadonlySet<string>;
  /** Task 79a: each ref's point (its node id). */
  pointOf: ReadonlyMap<string, string>;
}>;

/**
 * V4 start step, Task 79a (owner answer Q18 A: code finds overlapping dig picks): on a path debate's path (named b<n>) a kept
 * suggestion names the points its refs stand for, as node ids, in its rests_on order, each once, at most the contract's count. An R22
 * path's suggestion names none, so its sealed set keeps its bytes.
 */
function withPoints(positionRef: string, restsOn: readonly string[], pointOf: ReadonlyMap<string, string>): Readonly<{ points?: string[] }> {
  if (!PATH_ID_PATTERN.test(positionRef)) return {};
  const points = restsOn.flatMap((ref) => { const id = pointOf.get(ref); return id === undefined ? [] : [id]; });
  return { points: [...new Set(points)].slice(0, WEB_CONTRACT_LIMITS.suggestionPointsMax) };
}

/** One path's material: its points named by code (f1… for, a1… against), the same bytes every time. */
function materialOf(job: DigSuggestionsJob, path: PathRewriteDigPath, alreadyInvestigated: string): PathInput {
  const named = (side: "for" | "against", letter: string) => path.points.filter((point) => (point.side ?? "for") === side)
    .map((point, at) => Object.freeze({ ref: `${letter}${String(at + 1)}`, id: point.id, text: point.text, disputed: point.disputed }));
  const forPoints = named("for", "f");
  const againstPoints = named("against", "a");
  const all = [...forPoints, ...againstPoints];
  return Object.freeze({
    refs: new Set(all.map((point) => point.ref)),
    pointOf: new Map(all.map((point) => [point.ref, point.id] as const)),
    fields: webSuggestDigMaterialFields({ planFree: job.free, question: job.question.line, answer: path.statement,
      forPoints: forPoints.map(({ ref, text }) => ({ ref, text })), againstPoints: againstPoints.map(({ ref, text }) => ({ ref, text })),
      disputedRefs: all.filter((point) => point.disputed).map((point) => point.ref), whatChanged: job.whatChanged, alreadyInvestigated })
  });
}

/** A call this copy of the run had to stop (a lost claim, its time up, a retiring release): nothing is kept, a later copy asks. */
const COPY_STOPPED = Symbol("COPY_STOPPED");

/**
 * One path's call. Never rejects: a failure is a path with no suggestions marked `failed`, and one code line. Null: a path with no
 * point, which is not asked. COPY_STOPPED: the copy stopped during the call, so nothing is settled for the path.
 */
async function suggestOnPath(job: DigSuggestionsJob, path: PathRewriteDigPath, at: number, alreadyInvestigated: string,
  contractHash: string, idScope: string = job.digRunId): Promise<DigPathSuggestions | null | typeof COPY_STOPPED> {
  const failed = (code: string): DigPathSuggestions => {
    job.log("DIG_SUGGESTION_CALL_FAILED", { runId: job.digRunId, path: at + 1, code });
    return Object.freeze({ position_ref: path.positionRef, suggestions: Object.freeze([]), failed: true as const,
      ...(code === CALL_SITE_ALLOWANCE_SPENT ? { spent: true as const } : {}) });
  };
  try {
    // A path with no point has nothing a suggestion could start from.
    if (path.points.length === 0) return null;
    const { fields, refs, pointOf } = materialOf(job, path, alreadyInvestigated);
    const language: QuestionLanguage | null = job.question.language;
    const framed = buildFramedPrompt({ contract: WEB_SUGGEST_DIG_PROMPT_CONTRACT, material: withQuestionLanguageField(fields, language) });
    const classify = (content: string, reply: ModelReplyFacts | undefined): ContentClassification =>
      classifyStructuredArtifact(content, webSuggestDigReplySchema, reply);
    const reading = rememberingAcceptedReply(classify);
    const bound = PATH_REWRITE_POLICY.writerBound;
    const result = await job.send(job.writer, Object.freeze({
      runId: job.digRunId, subjectItemId: job.workItemId, callSiteKey: pathRewriteSuggestCallSiteKey(at + 1), role: "SYNTHESIZER" as const,
      lane: "story" as const, preferredResponseFormat: "json_object" as const,
      bound: { maxAttempts: bound.maxAttempts, tokenCeiling: bound.tokenCeiling, deadlineMs: bound.deadlineMs },
      contractHash, providerRef: job.writer.providerRef, packet: framed.packet, classifyContent: reading.classifyContent,
      buildRepairPacket: (rejected: RejectedProviderContent) => buildFramedRepairPrompt(framed, schemaFailureLocator(rejected))
    }));
    const parsed = parseStructuredArtifact(result.content, webSuggestDigReplySchema, reading.acceptedAs(result.content).reply);
    if (parsed.kind !== "PARSED") return failed("DIG_SUGGESTION_REPLY_UNREAD");
    const kept = parsed.value.suggestions.filter((entry) => entry.rests_on.every((ref) => refs.has(ref)));
    const place = `path:${path.positionRef}`;
    return Object.freeze({ position_ref: path.positionRef, suggestions: Object.freeze(kept.map((entry, order): DigSuggestion => ({
      suggestion_id: digSuggestionIdOf(idScope, path.positionRef, order + 1),
      kind: "HELPS_MAIN_QUESTION" as const,
      side: entry.side === "for" ? "FOR" as const : "AGAINST" as const,
      text: suggestionText(entry.question, entry.why),
      places: [place],
      ...withPoints(path.positionRef, entry.rests_on, pointOf)
    }))) });
  } catch (error) {
    if (endsThisCopy(error)) {
      job.log("DIG_SUGGESTION_CALL_STOPPED", { runId: job.digRunId, path: at + 1, code: (error as TypedDomainError).code });
      return COPY_STOPPED;
    }
    return failed(error instanceof TypedDomainError ? error.code : "UNTYPED");
  }
}

/**
 * Which of the dig's paths still want a call, and what to do with each path's answer as soon as it is in. Absent: every path, and
 * nothing done but the list returned.
 */
export type DigSuggestionsEach = Readonly<{
  wanted?: (path: PathRewriteDigPath) => boolean;
  /** Handed each asked path's offer (`failed`: the call failed, or its reply did not parse). Must not reject. */
  answered?: (path: PathRewriteDigPath, offered: DigPathSuggestions | null) => Promise<void>;
}>;

/**
 * The dig's suggestions, every path at once. None on Free and at level 10: no call, nothing read. A path keeps its place among the
 * dig's paths, which names its call site, whichever others `each` leaves out, so the same path always sends the same bytes. Never rejects.
 */
export async function writeDigSuggestions(job: DigSuggestionsJob, alreadyInvestigated: () => Promise<string>,
  contractHash: string = engineContractHash(), each: DigSuggestionsEach = {}): Promise<readonly DigPathSuggestions[]> {
  if (job.free || job.level >= DIG_LEVEL_MAX || job.digPaths.length === 0) return [];
  const paths = job.digPaths.slice(0, WEB_CONTRACT_LIMITS.pathsMax).map((path, at) => Object.freeze({ path, at }))
    .filter(({ path }) => each.wanted?.(path) ?? true);
  if (paths.length === 0) return [];
  let known: string;
  try {
    known = await alreadyInvestigated();
  } catch (error) {
    job.log("DIG_SUGGESTIONS_UNREAD", { runId: job.digRunId, code: error instanceof TypedDomainError ? error.code : "UNTYPED" });
    return [];
  }
  const done = await Promise.all(paths.map(async ({ path, at }) => {
    const offered = await suggestOnPath(job, path, at, known, contractHash);
    // A stopped copy settles nothing for the path: a later copy, or the sweep, asks again.
    if (offered === COPY_STOPPED) return null;
    await each.answered?.(path, offered);
    return offered;
  }));
  return Object.freeze(done.filter((entry): entry is DigPathSuggestions => entry !== null && entry.suggestions.length > 0));
}

/** The set id of a dig's own suggestions on one of its own paths: the dig is the run and the debate, step 0. */
export const ownPathSuggestionsSetIdOf = (digRunId: string, positionRef: string): string => pathSuggestionsSetIdOf(digRunId, digRunId, positionRef, 0);

/**
 * THE DIG'S OWN SUGGESTIONS, AFTER ITS ROW. Called once the rewrite's row is stored, beside the climb (path-rewrite.ts), and by the
 * tree's sweep when a runner stopped before writing them (`owedDigSuggestions`). The calls are the ones `writeDigSuggestions` makes,
 * byte for byte, so a call already answered is replayed free. Each path's set goes to the suggestions store as soon as its call
 * answers: sealed under the dig's key (it paid), on the dig's own map (`debate_run_id` the dig too), its set id worked out by code
 * (`ownPathSuggestionsSetIdOf`), so a second copy writes ALREADY.
 *  - Every path of the dig ends with a set, so the page can tell when nothing more is coming (serve's `digSuggestionsPending`).
 *  - A path that has a set already is not asked again: a run again pays nothing, and a set a deeper dig's rewrite of the path wrote
 *    stays the newest. One that lands while the call is out stays the newest too.
 *  - A call that failed, or whose reply did not parse, keeps an empty set marked `failed` (with how many times the AI was asked): the
 *    page says suggestions could not be made this time, never that none were offered. The same AI is asked again, by this same call
 *    at the same call site, once its pause is over (DIG_SUGGESTIONS_ASKS, from the tree's sweep), and its answer is kept as a newer
 *    set, which the page then offers; a failed set keeps counting until the last ask. A call refused because its call site's
 *    allowance of attempts is used up keeps the set failed for good: nothing beyond that allowance is ever bought. A path with no
 *    point has nothing a suggestion could start from: it keeps an empty set at once, with no call (none offered).
 *  - The store cannot be read, or the digest of what was investigated cannot: nothing is asked; the sweep asks again later.
 *  - None on Free, none at level 10: no call, nothing read.
 * Returns whether a path still has a failed set it may be asked again for later (its pause not over yet, or failed again with asks
 * left), so the sweep walks the dig again. Never rejects.
 */
export async function writeOwnPathSuggestions(job: DigSuggestionsJob, store: PathSuggestionsStore, alreadyInvestigated: () => Promise<string>,
  contractHash: string = engineContractHash(), now: () => number = Date.now): Promise<boolean> {
  if (job.free || job.level >= DIG_LEVEL_MAX || job.digPaths.length === 0) return false;
  const codeOf = (error: unknown): string => (error instanceof TypedDomainError ? error.code : "UNTYPED");
  const setsOn = async (): Promise<ReadonlySet<string>> =>
    new Set([...await store.positionsOf(job.digRunId)].map((positionRef) => positionRef.toLowerCase()));
  const failedOn = async (): Promise<ReadonlyMap<string, FailedPathSuggestions>> => await store.failedOf?.(job.digRunId) ?? new Map();
  let kept: ReadonlySet<string>;
  let failed: ReadonlyMap<string, FailedPathSuggestions>;
  try {
    kept = await setsOn();
    failed = await failedOn();
  } catch (error) {
    job.log("DIG_SUGGESTIONS_STORE_UNREAD", { runId: job.digRunId, code: codeOf(error) });
    return false;
  }
  const paths = job.digPaths.slice(0, WEB_CONTRACT_LIMITS.pathsMax);
  const at = now();
  /** The failed sets asked again on this pass, by position. */
  const again = new Map(paths.flatMap((path) => {
    const earlier = failed.get(path.positionRef.toLowerCase());
    return earlier !== undefined && path.points.length > 0 && askAgainDue(earlier, at) ? [[path.positionRef.toLowerCase(), earlier] as const] : [];
  }));
  /** Positions left with a failed set that may be asked again on a later pass. */
  const later = new Set([...failed].filter(([position, earlier]) => !again.has(position) && earlier.asks < DIG_SUGGESTIONS_ASKS.most)
    .map(([position]) => position));
  const keep = async (path: PathRewriteDigPath, offered: DigPathSuggestions | null): Promise<void> => {
    const position = path.positionRef.toLowerCase();
    const earlier = again.get(position);
    try {
      // A set that landed meanwhile (a deeper dig's rewrite of the path) stays the newest; an ask again replaces only the failed set it read.
      if (earlier === undefined ? (await setsOn()).has(position) : (await failedOn()).get(position)?.asks !== earlier.asks) return;
      const asks = offered?.failed !== true ? undefined : offered.spent === true ? DIG_SUGGESTIONS_ASKS.most : (earlier?.asks ?? 0) + 1;
      await store.record({ setId: earlier === undefined ? ownPathSuggestionsSetIdOf(job.digRunId, path.positionRef)
        : ownPathSuggestionsAskSetIdOf(job.digRunId, path.positionRef, earlier.asks + 1), runId: job.digRunId, debateRunId: job.digRunId,
      positionRef: path.positionRef, content: Object.freeze({ suggestions: offered?.suggestions ?? Object.freeze([]),
        ...(asks === undefined ? {} : { failed: true as const, asks }) }) });
      if (asks !== undefined && asks < DIG_SUGGESTIONS_ASKS.most) later.add(position);
    } catch (error) {
      job.log("DIG_SUGGESTIONS_NOT_KEPT", { runId: job.digRunId, code: codeOf(error) });
    }
  };
  const owed = paths.filter((path) => !kept.has(path.positionRef.toLowerCase()));
  await Promise.all(owed.filter((path) => path.points.length === 0).map((path) => keep(path, null)));
  if (again.size > 0) job.log("DIG_SUGGESTIONS_ASKED_AGAIN", { runId: job.digRunId, paths: again.size });
  await writeDigSuggestions(job, alreadyInvestigated, contractHash, {
    wanted: (path) => path.points.length > 0 && (!kept.has(path.positionRef.toLowerCase()) || again.has(path.positionRef.toLowerCase())),
    answered: keep
  });
  return later.size > 0;
}

/**
 * The digest a dig's suggestions are told, on the runner's pool: cut at what the dig stored for its rewrite (0135's set-once input),
 * else at its joining, so a rewrite run again, or the sweep days later, reads the same digest and its calls replay.
 */
function digDigestOnPool(pool: Pool, digRunId: string): () => Promise<string> {
  return async () => {
    const stored = (await new PostgresDigPicksRunnerRepository(pool).read(digRunId))?.input?.recordedAt ?? null;
    const joined = stored !== null ? null : (await new PostgresInvestigationRunnerRepository(pool).ofRun(digRunId))?.members
      .find((member) => member.run_id.toLowerCase() === digRunId.toLowerCase())?.joined_at ?? null;
    return readAlreadyInvestigated(pool, digRunId, stored ?? joined);
  };
}

/** `writeOwnPathSuggestions` on the runner's pool, each set kept in the suggestions store. */
export function writeOwnPathSuggestionsOnPool(pool: Pool): (job: DigSuggestionsJob) => Promise<boolean> {
  return (job) => writeOwnPathSuggestions(job, postgresPathSuggestionsStore(pool), digDigestOnPool(pool, job.digRunId));
}

/* ----------------------------------------------------------------- a path a rewrite changed (owner Q-D8) */

/** One rewritten path whose suggestions are worked out again. */
export type PathSuggestionsRefresh = Readonly<{
  /** The dig that paid: its run's key seals the set, its work item names the call, its question frames it. */
  digRunId: string;
  workItemId: string;
  free: boolean;
  question: PathRewriteQuestion;
  /** The debate whose map holds the path, and the path. */
  debateRunId: string;
  positionRef: string;
  /** The path's new text, and its points. */
  line: string;
  points: PathRewriteDigPath["points"];
  whatChanged: readonly string[];
  /** 0 for the dig's own rewrite of its parent path; on a climb, its step (1 for the first level above, …), so each is its own set. */
  step: number;
  writer: StoryRoleMaker;
  send: DigSuggestionsJob["send"];
  log: DigSuggestionsJob["log"];
}>;

/**
 * THE ONE CALL AFTER ANY REWRITE (owner Q-D8: "yes", paid plans only): the path's suggestions worked out again from its new text,
 * told what the whole debate already investigated; the new set replaces the old on the page, even when it is empty. Charged to the
 * dig on the never-walled rewrite seam (`PATH_REWRITE:SUGGEST:<98 - step>`). None on Free: no call, nothing stored, so a Free path
 * keeps only the kinds code finds. Never rejects: a failure leaves the old set offered and one code line.
 */
export async function refreshPathSuggestions(input: PathSuggestionsRefresh, store: PathSuggestionsStore,
  alreadyInvestigated: () => Promise<string>, contractHash: string = engineContractHash()): Promise<void> {
  if (input.free) return;
  try {
    const known = await alreadyInvestigated();
    const offered = await suggestOnPath(Object.freeze({ digRunId: input.digRunId, workItemId: input.workItemId, level: 0, free: false, question: input.question,
      digPaths: [], whatChanged: input.whatChanged, writer: input.writer, send: input.send, log: input.log }),
    Object.freeze({ positionRef: input.positionRef, statement: input.line, points: input.points, extracts: [] }), 97 - input.step, known, contractHash,
    `${input.debateRunId}:${String(input.step)}`);
    // A failed call keeps the old set offered. A call that offered none clears it.
    if (offered === null || offered === COPY_STOPPED || offered.failed === true) return;
    await store.record({ setId: pathSuggestionsSetIdOf(input.digRunId, input.debateRunId, input.positionRef, input.step), runId: input.digRunId,
      debateRunId: input.debateRunId, positionRef: input.positionRef, content: Object.freeze({ suggestions: offered.suggestions }) });
  } catch (error) {
    input.log("PATH_SUGGESTIONS_REFRESH_FAILED", { runId: input.digRunId, code: error instanceof TypedDomainError ? error.code : "UNTYPED" });
  }
}

/* ----------------------------------------------------------------- a first debate's paths */

/** A first debate's suggestions to write. */
export type FirstDebateSuggestionsJob = Readonly<{
  runId: string;
  workItemId: string;
  free: boolean;
  question: string;
  language: QuestionLanguage | null;
  paths: readonly PathRewriteDigPath[];
  /** The story's "what would change it", or null. */
  wouldChangeIt: string | null;
  writer: StoryRoleMaker;
  send: DigSuggestionsJob["send"];
  log: DigSuggestionsJob["log"];
}>;

/**
 * A first debate's paths (plan W4-3; web.suggest.v1, approved as written): one small call per path, all at once, once its story is
 * written; each set kept in 0141's store under the debate's key. Free makes no call (owner F14). A path that already has a set is left
 * alone, so a re-run pays nothing. Never rejects.
 */
export async function writeFirstDebateSuggestions(job: FirstDebateSuggestionsJob, store: PathSuggestionsStore,
  contractHash: string = engineContractHash()): Promise<void> {
  if (job.free || job.paths.length === 0) return;
  try {
    const kept = await store.positionsOf(job.runId);
    await Promise.all(job.paths.slice(0, WEB_CONTRACT_LIMITS.pathsMax).map(async (path, at) => {
      if (kept.has(path.positionRef) || path.points.length === 0) return;
      // A call that failed, or whose reply did not parse, keeps an empty set marked `failed`, so the page says suggestions could not
      // be made this time rather than that none were offered.
      const failedSet: PathSuggestionsContent = Object.freeze({ suggestions: Object.freeze([]), failed: true as const });
      let content: PathSuggestionsContent;
      try {
        const name = (side: "for" | "against", letter: string) => path.points.filter((point) => (point.side ?? "for") === side)
          .map((point, order) => Object.freeze({ ref: `${letter}${String(order + 1)}`, id: point.id, text: point.text, disputed: point.disputed }));
        const forPoints = name("for", "f");
        const againstPoints = name("against", "a");
        const all = [...forPoints, ...againstPoints];
        const framed = buildFramedPrompt({ contract: WEB_SUGGEST_PROMPT_CONTRACT, material: withQuestionLanguageField(webSuggestMaterialFields({
          planId: "PLUS", question: job.question, answer: path.statement, forPoints: forPoints.map(({ ref, text }) => ({ ref, text })),
          againstPoints: againstPoints.map(({ ref, text }) => ({ ref, text })), disputedRefs: all.filter((point) => point.disputed).map((point) => point.ref),
          wouldChangeIt: job.wouldChangeIt, sources: [] }), job.language) });
        const classify = (content: string, reply: ModelReplyFacts | undefined): ContentClassification =>
          classifyStructuredArtifact(content, webSuggestReplySchema, reply);
        const reading = rememberingAcceptedReply(classify);
        const bound = PATH_REWRITE_POLICY.writerBound;
        const result = await job.send(job.writer, Object.freeze({
          runId: job.runId, subjectItemId: job.workItemId, callSiteKey: pathRewriteSuggestCallSiteKey(at + 1), role: "SYNTHESIZER" as const,
          lane: "story" as const, preferredResponseFormat: "json_object" as const,
          bound: { maxAttempts: bound.maxAttempts, tokenCeiling: bound.tokenCeiling, deadlineMs: bound.deadlineMs },
          contractHash, providerRef: job.writer.providerRef, packet: framed.packet, classifyContent: reading.classifyContent,
          buildRepairPacket: (rejected: RejectedProviderContent) => buildFramedRepairPrompt(framed, schemaFailureLocator(rejected))
        }));
        const parsed = parseStructuredArtifact(result.content, webSuggestReplySchema, reading.acceptedAs(result.content).reply);
        if (parsed.kind !== "PARSED") {
          job.log("FIRST_DEBATE_SUGGESTION_FAILED", { runId: job.runId, path: at + 1, code: "DIG_SUGGESTION_REPLY_UNREAD" });
          content = failedSet;
        } else {
          const pointOf = new Map(all.map((point) => [point.ref, point.id] as const));
          const suggestions = webSuggestionsKept(parsed.value, all.map((point) => point.ref)).map((entry, order): DigSuggestion => ({
            suggestion_id: digSuggestionIdOf(job.runId, path.positionRef, order + 1), kind: "HELPS_MAIN_QUESTION" as const,
            side: entry.side === "for" ? "FOR" as const : "AGAINST" as const, text: suggestionText(entry.question, entry.why), places: [`path:${path.positionRef}`],
            // V4 start step, Task 79a: a path debate's path (b<n>) names the points the suggestion rests on; an R22 path none.
            ...withPoints(path.positionRef, entry.rests_on, pointOf)
          }));
          content = Object.freeze({ suggestions: Object.freeze(suggestions) });
        }
      } catch (error) {
        job.log("FIRST_DEBATE_SUGGESTION_FAILED", { runId: job.runId, path: at + 1, code: error instanceof TypedDomainError ? error.code : "UNTYPED" });
        // A stopped copy settles nothing for the path: a later copy asks again.
        if (endsThisCopy(error)) return;
        content = failedSet;
      }
      try {
        await store.record({ setId: pathSuggestionsSetIdOf(job.runId, job.runId, path.positionRef, 0), runId: job.runId, debateRunId: job.runId,
          positionRef: path.positionRef, content });
      } catch (error) {
        job.log("FIRST_DEBATE_SUGGESTION_FAILED", { runId: job.runId, path: at + 1, code: error instanceof TypedDomainError ? error.code : "UNTYPED" });
      }
    }));
  } catch (error) {
    job.log("FIRST_DEBATE_SUGGESTIONS_UNREAD", { runId: job.runId, code: error instanceof TypedDomainError ? error.code : "UNTYPED" });
  }
}

/** 0141's store on the runner's pool: each set sealed under the run that paid, keyed by its set id. */
export function postgresPathSuggestionsStore(pool: Pool): PathSuggestionsStore {
  const repository = new PostgresPathSuggestionsRepository(pool);
  return Object.freeze({
    positionsOf: async (debateRunId: string) => new Set(((await repository.readOfRun(debateRunId)) ?? []).map((row) => row.position_ref)),
    record: (input) => withRunContentLease(pool, [input.runId], async () => {
      const sealed = await encryptAttestedContentForRun(pool, input.runId, PATH_SUGGESTIONS_CARRIER, input.setId, input.content);
      if (sealed === null) throw new TypedDomainError("PATH_SUGGESTIONS_ENCRYPTION_REQUIRED", "Suggestions are kept only under a run's key");
      return repository.record({ setId: input.setId, runId: input.runId, debateRunId: input.debateRunId, positionRef: input.positionRef, sealed });
    }),
    // The newest set of each path (0141's read), opened under its own run's key: those that say the AI failed.
    failedOf: async (debateRunId: string) => {
      const rows = (await repository.readOfRun(debateRunId)) ?? [];
      const failed = new Map<string, FailedPathSuggestions>();
      if (rows.length === 0) return failed;
      const scope = [...new Set(rows.map((row) => row.run_id.toLowerCase()))];
      return withRunContentLease(pool, scope, async () => {
        const ciphers = await prepareLeasedContentEncryptionForRuns(pool, scope);
        try {
          for (const row of rows) {
            const opened = decryptLeasedContentForRun<unknown>(ciphers.get(row.run_id.toLowerCase())!, PATH_SUGGESTIONS_CARRIER, row.set_id,
              row.content, null) as Readonly<{ failed?: unknown; asks?: unknown }> | null;
            if (opened?.failed !== true) continue;
            // A failed set kept before it counted its asks was the first ask.
            const asks = typeof opened.asks === "number" && Number.isSafeInteger(opened.asks) && opened.asks >= 1 ? opened.asks : 1;
            failed.set(row.position_ref.toLowerCase(), Object.freeze({ asks, recordedAt: row.recorded_at }));
          }
          return failed;
        } finally {
          await ciphers.get(scope[0]!)?.close();
        }
      });
    }
  });
}

/**
 * The function to call after ANY rewrite of a path, on the runner's pool (the rewrite calls it for a dig's parent path; the tree's climb
 * calls it for each level it changes, with its `step`): told what the whole debate already investigated as of the paying dig's stored paths.
 */
export function refreshPathSuggestionsOnPool(pool: Pool): (input: PathSuggestionsRefresh) => Promise<void> {
  return (input) => refreshPathSuggestions(input, postgresPathSuggestionsStore(pool), async () => {
    const stored = (await new PostgresDigPicksRunnerRepository(pool).read(input.digRunId))?.input?.recordedAt ?? null;
    return readAlreadyInvestigated(pool, input.digRunId, stored);
  });
}
