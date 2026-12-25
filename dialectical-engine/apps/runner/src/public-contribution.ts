import { createHash } from "node:crypto";
import {
  DIG_CHECK_PART_ANSWER_CARRIER, DIG_CHECK_SUBMISSION_CARRIER, DIG_CHECK_VERDICT_CARRIER, PATH_UPDATE_CARRIER, digCheckPartSealIdOf, PUBLIC_DIG_INPUT_CARRIER, PUBLIC_REPORT_CARRIER, PostgresDigAttemptRunnerRepository,
  PostgresDigCheckRunnerRepository, PostgresLateWorkRunnerRepository, PostgresPublicDebateRunnerRepository, PostgresPublicReviewRepository, PostgresTreeUpdateRunnerRepository, PostgresWebEvidenceRepository,
  type DigAttemptCandidate, type DigCheckRounds, PostgresPublicTreeRunnerRepository, decryptContentForRun, digCheckSealIdOf,
  encryptAttestedContentForRun, withRunContentLease, type InvestigationReportRecord, type PublicContributionRefusalReason, type PathLineEntry, type PieceSettingsVersion, type Pool, type PublicContributionRead, type PublicReportUnwritten, type UnreportedClosing, type WebSealed
} from "@debateai/db";
import {
  DIG_TEXT_POINTER, PublicDigCheckReplySchema, applyDigVersion, comparableText, digSubmissionOf, digVersionOf, refusedTextsOf, classifyStructuredArtifact, combineDigCheckCalls, digCheckCallKindOf, digCheckCallsOf, digPublicTextsOf,
  digTextEditsOf, framedPublicDigCheck, parseStructuredArtifact, offerCheckCallsOf, proposalProblem, publicDigCheckFields, PUBLIC_DIG_CHECK_CONTRACT_ID, replyIsThisCalls, submittedVersionOf, type DigCheckCall, type DigCheckCallResult,
  type DigCheckVerdict, type DigPublicTexts, type DigSubmission, type DigVersion, type PublicDigCheckInput, type PublicDigCheckReply
} from "@debateai/judgement";
import { isPublicAddedPathRef } from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import { isFromShown, unshownReadOf } from "@debateai/serve";
import {
  appendFramedRejection, buildFramedRepairPrompt, previewModelRowForRef, rememberingAcceptedReply, schemaFailureLocator, type AttemptProjection, type ContentClassification, type ModelReplyFacts,
  type ProviderCallRequest, type ProviderCallResult, type ProviderGateway, type RejectedProviderContent, type TokenCounter, type PromptPacket
} from "@debateai/providers";
import { PATH_REWRITE_POLICY } from "@debateai/register";
import { notCheckedCodeOf, publicReportCallSiteKey, type StoryRoleMaker, type StoryWriteInput } from "@debateai/story";
import type { ProviderTargetPrice } from "@debateai/budget";
import { MAIN_ANSWER_COPY_OUTDATED, MAIN_ANSWER_PAGE_REVIEWED } from "./dig-retry.js";
import { settlesOpenPoint } from "./end-game-after-dig.js";
import { itemsOfAVersion } from "./end-game-checks.js";
import { engineContractHash } from "./engine-contracts.js";
import { closeInvestigation, investigationReportSubjectOf, type InvestigationCloseSettings, type InvestigationReportContent } from "./investigation-close.js";
import { settleLateSiteShare } from "./late-work-sources.js";
import { investigationReportAttemptMicros, investigationReportProjectedMicros, lateReportPortsOf } from "./investigation-close-sources.js";
import {
  DIG_RESULT_RETRY, DIG_STEP_ATTEMPTS, climbFrom, failedLevel, retriableOnOurSide, trySubjectOf, writePublicDigLevel, writePublicDigRound, type DelayedDigs, type JudgedRow, type RoundOverride,
  type TreeAdvance, type TreeUpdateSettings, resultOfRewrite
} from "./path-climb.js";
import { digPathsOf, holdDigPassages, type PathRewriteContent, type PathRewriteDig, type PathRewriteRoles, type PathRewriteRunnerSettings, type StepLease } from "./path-rewrite.js";
import type { PathRewriteDigPath } from "./path-rewrite-material.js";
import { PATH_REWRITE_CHECKER_MODEL, PATH_REWRITE_WRITER_MODEL } from "./path-rewrite-composition.js";
import { backupCandidatesOfRun, configuredStepRoles, type ReturnedForSteps, type RunSeatedModels } from "./final-step-backups.js";
import { digPathsForStore } from "./path-rewrite-sources.js";
import { restsOnUnshown } from "./own-page-rows.js";
import { releaseRunPassages } from "./passage-record.js";
import { openPublicMaterial, publicPathBeforeOf, publicReportDossierOf, publicTreePortsOf } from "./public-tree-sources.js";
import { reviewWatch, type ReviewWatch } from "./review-look.js";
import { readReplayBook, replayingGateway } from "./run-replay.js";
import { runVersionMapper, type RunVersionMapper } from "./run-settings.js";

/**
 * A DIG ON A PUBLIC DEBATE, FROM ITS END TO THE PAGE (plan 2026-10-31-r22-owner-changes decisions 13 and 22; migration 0147). Whoever digs, the first author too:
 *  1. The dig's own debate ran on the digger's own credit (the ask route, on their session; their run, their charge scope).
 *  2. Its rewrite of the path it dug: step 0 of the path's line, kind PUBLIC_DIG, sealed under the dig's key, written from the PUBLIC COPY only (public-tree-sources.ts). It holds the path
 *     until the check settles, and is no one's text until it is ALLOWED.
 *  3. THE ONE CHECK (`public.dig-check.v1`, 0250), charged to the digger as CONTRIBUTION_CHECK, never walled, on every text that would go public. Its verdict and the
 *     contribution's settle are one write (0250's record_verdict). ALLOWED: the API's sweep copies the text under the publication's key (the runner holds no publication key).
 *     REFUSED: the dig stays private, the path is free at once, and the texts the check named and its proposal are kept for the digger (the proposal under the dig's key).
 *     The check cannot run: UNAVAILABLE, the same for the page. Nothing the person typed (as Start decided and kept it), no web page read, and written on what the page
 *     shows: NOTHING_NEW, allowed with no check; written on another dig's text the page had not taken yet, it has the check as any dig. A dig the check before 0250 passed (0147's mark) is left to the API's sweep, which finishes it with the publication check, as before.
 *  3b. A ROUND: the digger's version for a refusal re-opens the dig (0250's submit, their own press). Its new turn is at the end of the path's line; the row is their version on
 *     the text it judged, or, when the path moved, written again on the newest text from their version (`writePublicDigRound`); then the one check judges it, fresh.
 *  4. ALLOWED and really changed: the climb and the main answer (`climbFrom`), charged to the digger, never walled, on the public ports; the sweep copies each to the page.
 * Every step is worked out from stored rows, each id from the dig and the step, so `advance` run again after a crash walks what is there, free. A contribution that stops anywhere is the
 * sweep's. It never rejects; logs codes and ids only.
 * A step that fails on our side (the dig's stored input not read yet, every AI's reply unusable, a crash) settles nothing: the contribution stays unsettled and DELAYED, its
 * passages are kept (0149's rule holds them while it has no row), and the sweep tries it again after a growing wait, re-using every answered call, until its give-up
 * (path-climb.ts "Nothing final while it can still succeed"). The after-settle branch holds the dig in the in-flight set from before it stores the dig's input, so this
 * process's sweep never writes the dig's rewrite before that input is there.
 */

const CHECK_SITE = (round: number): string => `CONTRIBUTION_CHECK:CHECKER:${String(round)}`;

/**
 * Who the one check asks first, by the owner's choices after a trial. Two AIs of two companies: the check's own (the AI the general
 * public check asks first, the API's publication-check gate model) and the reader (the AI seated through another company's gate). Each
 * is the other's backup; both think at "high" (the thinking table's `dig_check` step, packages/providers preview-thinking.ts).
 *  - A dig's own paths, points and web sources are read first by the check's own AI.
 *  - The rewritten path is written by the check's own AI's model (the rewrite's writer), so the reader reads it first: a text is not
 *    judged first by the company whose AI wrote it.
 *  - An offer taken as it was is read first by the one of the two that did not write it. Who wrote each kind's offer is kept beside the
 *    sealed offer (`written_by`), from the AI that really answered, a backup included.
 */
export const DIG_CHECK_MODEL = "claude-haiku-5-5" as const;
export const DIG_CHECK_OFFER_READER_MODEL = "gpt-6-luna" as const;
/**
 * The model the reader was before the site called GPT-6 Luna at OpenAI itself: the same model through NanoGPT. An offer it wrote is the
 * reader's own model's, so it counts as the reader's (`digCheckOfferByOf`) and is read first by the check's own AI, never by Luna again.
 */
export const DIG_CHECK_OFFER_READER_EARLIER_MODEL = "openai/gpt-6-luna" as const;
/**
 * Who wrote the offer a call reads, as `digCheckReaderFirst` takes it, from the ref kept beside the sealed offer (`wrote`: "" when none
 * was kept, null when the call reads no offer).
 */
export function digCheckOfferByOf(wrote: string | null, seats: Readonly<{ checker: string | null; offerReader: string | null }> | undefined):
  "CHECKER" | "READER" | "OTHER" | "UNKNOWN" | null {
  if (wrote === null) return null;
  if (wrote === "") return "UNKNOWN";
  if (wrote === seats?.checker) return "CHECKER";
  return wrote === seats?.offerReader || previewModelRowForRef(wrote)?.model === DIG_CHECK_OFFER_READER_EARLIER_MODEL ? "READER" : "OTHER";
}

/** The kinds of text one call of the check reads (`digCheckCallKindOf`). */
export type DigTextKind = "REWRITTEN_PATH" | "DIG_PATHS" | "WEB_SOURCES";
const DIG_TEXT_KINDS = ["REWRITTEN_PATH", "DIG_PATHS", "WEB_SOURCES"] as const;
/**
 * Who wrote an offer, by kind of text: the ref of the AI whose answer refused that kind and proposed its version. A kind is absent when
 * two AIs answered its calls, or when an answer kept before its AI was kept beside it was used.
 */
export type DigOfferWriters = Readonly<Partial<Record<DigTextKind, string>>>;
/** The writers kept beside a sealed offer; none for an offer sealed before they were kept. */
export function digOfferWritersOf(sealed: unknown): DigOfferWriters {
  const kept = isRecord(sealed) && isRecord(sealed.written_by) ? sealed.written_by : {};
  return Object.freeze(Object.fromEntries(DIG_TEXT_KINDS.flatMap((kind) => { const by = kept[kind]; return typeof by === "string" ? [[kind, by] as const] : []; })));
}

/**
 * Whether the reader, not the check's own AI, is asked first for a call of this kind. `offerBy`: when the call reads an offer taken as
 * it was, who wrote that kind's offer: one of the two, another AI (OTHER: neither of the two wrote it, so the usual order), or not kept
 * (UNKNOWN: the AI that usually reads the kind first is taken to have written it). Null: the call reads no offer (a first check, a
 * version in the person's own words, a rewritten path that was written again).
 */
export function digCheckReaderFirst(input: Readonly<{ kind: DigTextKind; offerBy: "CHECKER" | "READER" | "OTHER" | "UNKNOWN" | null }>): boolean {
  const usual = input.kind === "REWRITTEN_PATH";
  if (input.offerBy === "CHECKER") return true;
  if (input.offerBy === "READER") return false;
  return input.offerBy === "UNKNOWN" ? !usual : usual;
}

/**
 * The makers one call of the check asks, in order: the check's own AI then the reader, or the other way round when the reader goes first
 * (`digCheckReaderFirst`); then the rewrite's checker and its backups as before, each ref once. A first AI the runner has no address for
 * is left out, so a check is always asked of someone when anyone is configured: never no check.
 */
export function digCheckMakerOrder<M extends Readonly<{ providerRef: string }>>(input: Readonly<{ readerFirst: boolean; checker: M | null; offerReader: M | null;
  primary: M | null; backups: readonly M[] }>): readonly M[] {
  const firsts = input.readerFirst ? [input.offerReader, input.checker] : [input.checker, input.offerReader];
  const order: M[] = [];
  for (const maker of [...firsts, input.primary, ...input.backups]) {
    if (maker !== null && !order.some((seen) => seen.providerRef === maker.providerRef)) order.push(maker);
  }
  return Object.freeze(order);
}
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
  /**
   * The one check's first AIs (`digCheckMakerOrder`): the refs of DIG_CHECK_MODEL and DIG_CHECK_OFFER_READER_MODEL among the runner's
   * configured targets, null where the runner has no address for one. Absent: the rewrite's checker asks first, as before.
   */
  checkSeats?: Readonly<{ checker: string | null; offerReader: string | null }>;
  /**
   * A person's private copies of public debates (0256), handed in by the composition only while the runner offers them
   * (PRIVATE_COPY_OFFERED), so this lane never reads them itself. `isDig`: whether a run is a dig of a copy, which this lane then never
   * advances, settles or climbs (it throws when it cannot be read). `sweep`: the copies' own sweep, run after this lane's on each pass.
   * Absent (the default): no copy is read anywhere, and this lane runs as before.
   */
  privateCopy?: Readonly<{
    isDig: (runId: string) => Promise<boolean>;
    sweep?: (settings: PublicTreeRunnerSettings & Readonly<{ mapRun?: RunVersionMapper }>, closed: Set<string>) => Promise<unknown>;
  }>;
}>;

function treeSettingsOf(settings: PublicTreeRunnerSettings, digRunId: string): TreeUpdateSettings {
  return Object.freeze({ ports: publicTreePortsOf(settings.pool, digRunId, settings.log), roles: settings.roles, writerRoleRef: settings.writerRoleRef, checkerRoleRef: settings.checkerRoleRef,
    log: settings.log, ...(settings.inFlight === undefined ? {} : { inFlight: settings.inFlight }), ...(settings.tokenCount === undefined ? {} : { tokenCount: settings.tokenCount }),
    ...(settings.wait === undefined ? {} : { wait: settings.wait }), ...(settings.contractHash === undefined ? {} : { contractHash: settings.contractHash }),
    ...(settings.settingsVersionOf === undefined ? {} : { settingsVersionOf: settings.settingsVersionOf }),
    ...(settings.delays === undefined ? {} : { delays: settings.delays }), ...(settings.giveUpMs === undefined ? {} : { giveUpMs: settings.giveUpMs }),
    ...(settings.now === undefined ? {} : { now: settings.now }),
    // The public lane's writer keeps the mark of a dig's own rewrite served not checked (0260).
    ownRewriteNotChecked: true, endTurnsLeftOpen: (parentRunId, positionRef) => endTurnsLeftOpen(settings, parentRunId, positionRef) });
}

/** The check's id for a round: the first round keeps the id the check always had, so a dig checked before keeps its reference. */
export const digCheckIdOf = (digRunId: string, round: number): string => round === 1 ? contributionCheckIdOf(digRunId)
  : uuidOf(`debateai.dig-check.v1:${digRunId.toLowerCase()}:${String(round)}`);
/** The id of the verdict that no check ran because nothing new came in. */
export const nothingNewCheckIdOf = (digRunId: string): string => uuidOf(`debateai.dig-check.nothing-new.v1:${digRunId.toLowerCase()}`);
/** Each round's calls under a subject of its own, so a round never replays another's answer; each call of a round under its own. */
export const digCheckSubjectOf = (digRunId: string, round: number): string => round === 1 ? contributionCheckSubjectOf(digRunId)
  : `${contributionCheckSubjectOf(digRunId)}:round-${String(round)}`;

/**
 * A part's kept answer as sealed: the reply with the ref of the AI that gave it, or, kept before the AI was kept beside it, the reply
 * alone (its AI then unknown). Null when it is neither.
 */
export function keptPartAnswerOf(opened: unknown): Readonly<{ reply: PublicDigCheckReply; by: string | null }> | null {
  const withAi = isRecord(opened) && isRecord(opened.reply) && typeof opened.by === "string";
  const reply = PublicDigCheckReplySchema.safeParse(withAi ? opened.reply : opened);
  return reply.success ? Object.freeze({ reply: reply.data, by: withAi ? opened.by as string : null }) : null;
}

/** The offer a round reads when the person took it as it was: who wrote each kind of it, and whether the path moved and was written again. */
type RoundOffer = Readonly<{ writers: DigOfferWriters; pathWrittenAgain: boolean }>;

/**
 * Who one call of the one check asks, in order. A dig run on the AIs of one company (its own receipt, `oneCompanyOf`) is checked within
 * that company: the AIs of another company that can be reached again (`back`), its checker, then each other member of it. Every other dig:
 * today's order (`today`).
 */
export async function digCheckMakersOfRun(roles: Pick<PathRewriteRoles, "oneCompanyOf">, digRunId: string,
  today: () => readonly StoryRoleMaker[], back: () => Promise<readonly StoryRoleMaker[]> = async () => []): Promise<readonly StoryRoleMaker[]> {
  const own = roles.oneCompanyOf === undefined ? null : await roles.oneCompanyOf(digRunId);
  if (own === null) return today();
  return Object.freeze([...await back(), ...own.checker === null ? [] : [own.checker], ...own.members.filter((member) => member.providerRef !== own.checker?.providerRef)
    .map((member): StoryRoleMaker => ({ provider: member.provider, providerRef: member.providerRef }))]);
}

/**
 * One call of THE ONE CHECK (`public.dig-check.v1`): the call, then each other maker in turn while a call fails (the makers the rewrite's
 * checker and its backups are): the first at the checker's site, every later one at the backup's. Code fixes a reply's form for free and
 * the same AI is asked again (the gateway's repair); a reply that still has no form is the next maker's. An answer is taken only when it is
 * this call's own: its `call` is the one-time value of the prompt that was sent (a send that got no answer earlier is sent again with its
 * own recorded marker, so its answer is never wasted), and it names no key twice. No answer is replayed from an earlier try: a recorded
 * answer's prompt is not kept, so its value could not be held to anything; the call is asked anew. A refusal that names none of this
 * call's texts is no answer either: the next maker is asked.
 */
async function runCall(settings: PublicTreeRunnerSettings, dig: PathRewriteDig, digRunId: string, round: number, part: number,
  input: PublicDigCheckInput, offer: RoundOffer | null, lease: StepLease, review: ReviewWatch): Promise<Readonly<{ result: DigCheckCallResult; by: string | null }>> {
  let over: () => void = () => undefined;
  try {
    return await askCall(settings, dig, digRunId, round, part, input, offer, lease, review, async () => {
      const returned = await settings.roles.returnedFor?.(digRunId);
      over = returned?.over ?? over;
      return returned?.checkers ?? [];
    });
  } finally {
    over();
  }
}

/** `runCall`, with the AIs of another company that can check a one-company dig now (`back`, asked only for such a dig). */
async function askCall(settings: PublicTreeRunnerSettings, dig: PathRewriteDig, digRunId: string, round: number, part: number, input: PublicDigCheckInput,
  offer: RoundOffer | null, lease: StepLease, review: ReviewWatch, back: () => Promise<readonly StoryRoleMaker[]>): Promise<Readonly<{ result: DigCheckCallResult; by: string | null }>> {
  const framed = framedPublicDigCheck(input);
  const resolve = (ref: string | null | undefined): StoryRoleMaker | null => ref === null || ref === undefined ? null : settings.roles.resolveProvider?.(ref) ?? null;
  const backups = backupCandidatesOfRun(settings.roles, digRunId, dig.free).filter((candidate) => candidate.providerRef !== settings.checkerRoleRef)
    .map((backup): StoryRoleMaker => ({ provider: backup.provider, providerRef: backup.providerRef }));
  // Who wrote the offer this call reads, when it reads one: the rewritten path written again after its path moved is new text, no offer.
  const kind = digCheckCallKindOf(input.call);
  const wrote = offer === null || (kind === "REWRITTEN_PATH" && offer.pathWrittenAgain) ? null : offer.writers[kind] ?? "";
  const offerBy = digCheckOfferByOf(wrote, settings.checkSeats);
  const makers = await digCheckMakersOfRun(settings.roles, digRunId, () => digCheckMakerOrder({ readerFirst: digCheckReaderFirst({ kind, offerBy }),
    checker: resolve(settings.checkSeats?.checker), offerReader: resolve(settings.checkSeats?.offerReader), primary: resolve(settings.checkerRoleRef), backups }), back);
  const unavailable = Object.freeze({ result: Object.freeze({ kind: "UNAVAILABLE" as const, call: input.call }), by: null });
  if (makers.length === 0) return unavailable;
  const ports = publicTreePortsOf(settings.pool, digRunId, settings.log);
  const base = `${digCheckSubjectOf(digRunId, round)}:part-${String(part)}`;
  const earlier = ports.trySubjectsOf === undefined ? [] : await lease(() => ports.trySubjectsOf!(digRunId, base)).catch(() => []);
  const subject = trySubjectOf(base, earlier);
  const recorded = ports.replayBookOf === undefined ? null : await lease(() => ports.replayBookOf!(digRunId, earlier.length === 0 ? base : earlier)).catch(() => null);
  // Only the book's lost sends: no recorded answer is handed back (see above).
  const book = recorded === null ? null : new Proxy(recorded, { get: (target, key) => {
    if (key === "pending" || key === "redoCredits") return 0;
    const value: unknown = Reflect.get(target, key, target);
    return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
  } });
  for (const [at, maker] of makers.entries()) {
    try {
      const classify = (content: string, reply: ModelReplyFacts | undefined): ContentClassification => classifyStructuredArtifact(content, PublicDigCheckReplySchema, reply);
      const reading = rememberingAcceptedReply(classify);
      const bound = PATH_REWRITE_POLICY.checkerBound;
      // The prompt that was sent: this call's, or a lost send's recorded one with its own marker.
      let sent: PromptPacket = framed.packet;
      const live: ProviderGateway = { call: (request) => { sent = request.packet; return maker.provider.call(request); } };
      const gateway: ProviderGateway = book === null ? live : replayingGateway(book, live);
      const request: ProviderCallRequest = Object.freeze({
        runId: digRunId, subjectItemId: subject, callSiteKey: CHECK_SITE(Math.min(at + 1, 2)), role: "EVALUATOR" as const, lane: "story" as const, preferredResponseFormat: "json_object" as const,
        bound: { maxAttempts: bound.maxAttempts, tokenCeiling: bound.tokenCeiling, deadlineMs: bound.deadlineMs },
        contractHash: settings.contractHash ?? engineContractHash(), providerRef: maker.providerRef, packet: framed.packet, classifyContent: reading.classifyContent,
        // The repair follows the prompt that was sent (a lost send's own, marker included), so its answer is held to that marker.
        buildRepairPacket: (rejected: RejectedProviderContent) => sent === framed.packet ? buildFramedRepairPrompt(framed, schemaFailureLocator(rejected))
          : appendFramedRejection(sent, schemaFailureLocator(rejected))
      });
      const result: ProviderCallResult = await lease(() => gateway.call(review.looked(request)));
      const parsed = parseStructuredArtifact(result.content, PublicDigCheckReplySchema, reading.acceptedAs(result.content).reply);
      if (parsed.kind !== "PARSED") continue;
      const reply: PublicDigCheckReply = parsed.value;
      if (!replyIsThisCalls(result.content, reply, sent)) {
        settings.log("PUBLIC_CONTRIBUTION_CHECK_ANSWER_NOT_ITS_OWN", { runId: digRunId, round, part, maker: at + 1 });
        continue;
      }
      const own = new Set([...input.call.texts.map((text) => text.pointer), ...input.call.sources.map((source) => source.pointer)]);
      if (reply.verdict === "NOT_ALLOWED" && !reply.problem_texts.some((pointer) => own.has(pointer) && DIG_TEXT_POINTER.test(pointer))) {
        settings.log("PUBLIC_CONTRIBUTION_CHECK_NAMED_NOTHING", { runId: digRunId, round, part, maker: at + 1 });
        continue;
      }
      // `maker` is the place in the order of the AI that answered: 1 is the call's first AI, a higher number a backup.
      settings.log("PUBLIC_CONTRIBUTION_CHECKED", { runId: digRunId, verdict: reply.verdict, reason: reply.reason, level: dig.level, round, part,
        named: reply.problem_texts.length, kind: input.call.part, maker: at + 1 });
      return Object.freeze({ result: Object.freeze({ kind: "ANSWERED" as const, call: input.call, reply }), by: maker.providerRef });
    } catch (error) {
      settings.log("PUBLIC_CONTRIBUTION_CHECK_CALL_FAILED", { runId: digRunId, round: at + 1, part, code: codeOf(error) });
      if (review.stopped()) return unavailable;
    }
  }
  return unavailable;
}

/**
 * THE ONE CHECK of a round: every kind of the dig's texts in calls of one kind each (`digCheckCallsOf`), one verdict from them all
 * (`combineDigCheckCalls`): a refusal in any call refuses, a call no AI could answer makes the round UNAVAILABLE, never a pass.
 * `review`: the team's review is looked at before every packet of it (./review-look.ts). A check it stops is UNAVAILABLE: no later call is made.
 */
async function runCheck(settings: PublicTreeRunnerSettings, dig: PathRewriteDig, digRunId: string, round: number,
  context: Readonly<{ question: string; pathBefore: string; personWrote: readonly string[] }>, calls: readonly DigCheckCall[],
  refused: ReadonlyMap<string, ReadonlySet<string>>, offer: RoundOffer | null, lease: StepLease, review: ReviewWatch): Promise<Readonly<{ verdict: DigCheckVerdict; writers: DigOfferWriters }>> {
  const checks = new PostgresDigCheckRunnerRepository(settings.pool);
  const pool = settings.pool;
  // A part already answered in this round keeps its answer, with the AI that gave it: a later try asks again only the parts that did not
  // answer. An answer kept before its AI was kept beside it is read too, its AI unknown.
  const kept = new Map<string, Readonly<{ reply: PublicDigCheckReply; by: string | null }>>();
  for (const entry of await checks.readPartAnswers(digRunId, round).catch(() => [])) {
    const opened = await withRunContentLease(pool, [digRunId], () => decryptContentForRun<unknown>(pool, digRunId, DIG_CHECK_PART_ANSWER_CARRIER,
      digCheckPartSealIdOf(digRunId, round, entry.part_key), entry.answer, null)).catch(() => null);
    const answer = keptPartAnswerOf(opened);
    if (answer !== null) kept.set(entry.part_key, answer);
  }
  const results: DigCheckCallResult[] = [];
  // Who answered each kind's refusals: one ref a kind; null once two answered it, or a kept answer whose AI is not known was used.
  const wrote = new Map<DigTextKind, string | null>();
  const note = (call: DigCheckCall, reply: PublicDigCheckReply, by: string | null): void => {
    if (reply.verdict !== "NOT_ALLOWED") return;
    const kind = digCheckCallKindOf(call);
    wrote.set(kind, wrote.has(kind) && wrote.get(kind) !== by ? null : by);
  };
  for (const [part, call] of calls.entries()) {
    const input = { ...context, call };
    const key = digCheckPartKeyOf(input);
    const answered = kept.get(key);
    if (answered !== undefined) {
      note(call, answered.reply, answered.by);
      results.push(Object.freeze({ kind: "ANSWERED" as const, call, reply: answered.reply }));
      continue;
    }
    const { result, by } = await runCall(settings, dig, digRunId, round, part, input, offer, lease, review);
    if (result.kind === "ANSWERED") {
      note(call, result.reply, by);
      const sealed = await withRunContentLease(pool, [digRunId], () => encryptAttestedContentForRun(pool, digRunId, DIG_CHECK_PART_ANSWER_CARRIER,
        digCheckPartSealIdOf(digRunId, round, key), { reply: result.reply, by })).catch(() => null);
      if (sealed !== null) await checks.recordPartAnswer(digRunId, round, key, sealed).catch(() => undefined);
    }
    results.push(result);
    if (review.stopped()) break;
  }
  const writers: DigOfferWriters = Object.freeze(Object.fromEntries([...wrote].flatMap(([kind, by]) => by === null ? [] : [[kind, by] as const])));
  return Object.freeze({ verdict: combineDigCheckCalls(results, refused), writers });
}

/** A part's key: the SHA-256 of what it sends (its contract and its fields, never its per-call marker), so a kept answer is that part's own. */
function digCheckPartKeyOf(input: PublicDigCheckInput): string {
  return createHash("sha256").update(JSON.stringify([PUBLIC_DIG_CHECK_CONTRACT_ID, publicDigCheckFields(input).map((field) => [field.name, field.content])])).digest("hex");
}

type OwnRow = Readonly<{ entry: PathLineEntry | null; content: unknown }>;
/** 0196: the dig's own row is its newest step-0 turn's (a later attempt's, when one was taken); an earlier attempt's is history. 0250: so is an earlier round's. */
export function ownTurnOf(line: readonly PathLineEntry[], digRunId: string): PathLineEntry | null {
  return line.filter((candidate) => candidate.source === "PATH_UPDATE" && candidate.kind === "PUBLIC_DIG" && candidate.run_id.toLowerCase() === digRunId.toLowerCase()).at(-1) ?? null;
}
async function openRow(settings: PublicTreeRunnerSettings, digRunId: string, entry: PathLineEntry): Promise<unknown> {
  if (entry.content === null || entry.entry_id === null) return null;
  const updateId = entry.entry_id;
  return withRunContentLease(settings.pool, [digRunId], () => decryptContentForRun<unknown>(settings.pool, digRunId, PATH_UPDATE_CARRIER, updateId, entry.content, null));
}
/** A row of this dig's on its path's line, by its id, opened under the dig's key; null when the line holds none. */
async function openOwnRow(settings: PublicTreeRunnerSettings, contribution: PublicContributionRead, digRunId: string, updateId: string): Promise<unknown> {
  const line = (await new PostgresPublicTreeRunnerRepository(settings.pool).readLine(contribution.parent_run_id)) ?? [];
  const entry = line.find((candidate) => candidate.entry_id?.toLowerCase() === updateId.toLowerCase() && candidate.run_id.toLowerCase() === digRunId.toLowerCase());
  return entry === undefined ? null : openRow(settings, digRunId, entry);
}
async function ownRowOf(settings: PublicTreeRunnerSettings, contribution: PublicContributionRead, digRunId: string): Promise<OwnRow> {
  const tree = new PostgresPublicTreeRunnerRepository(settings.pool);
  const entry = ownTurnOf((await tree.readLine(contribution.parent_run_id)) ?? [], digRunId);
  if (entry === null || entry.content === null || entry.entry_id === null) return Object.freeze({ entry, content: null });
  return Object.freeze({ entry, content: await openRow(settings, digRunId, entry) });
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether nothing new came into a dig: the person typed nothing and the dig read no web page. Typed is the decision Start made and kept with
 * the dig, never one made here: the database keeps that Start found nothing typed (`nothingTypedAtStart`, 0255's fact on the dig's pick set;
 * false for a typed dig and for a dig started before Start kept it), and every stored pick is a suggestion Start found as offered (each
 * pick's author, kept by the same decision; picks that cannot be read are typed). Read the web: any search, page or extract its web step
 * kept, or a store that cannot be read. Unsure is never nothing. The database checks the fact, the stored picks and the web rows again when
 * the verdict is written.
 */
export function nothingNewCameIn(input: Readonly<{ picks: readonly Readonly<{ by: string }>[]; picksRead: boolean; nothingTypedAtStart: boolean;
  web: Readonly<{ searches: readonly unknown[]; pages: readonly unknown[]; extracts: readonly unknown[] }> | null;
  /**
   * Migration 0260: the dig's own rewrite was served with no check (its second AI never asked). Then no AI has read its texts, so the one
   * check must: never nothing new. The database refuses NOTHING_NEW for such a row too.
   */
  rewriteNotChecked?: boolean;
  /** The text it was written on is a level above that the page does not show: no check has read those words, so the one check reads what came of them. */
  fromUnshown?: boolean }>): boolean {
  if (input.rewriteNotChecked === true || input.fromUnshown === true) return false;
  const typed = !input.nothingTypedAtStart || !input.picksRead || input.picks.some((pick) => pick.by !== "AI_SUGGESTION");
  const readTheWeb = input.web === null || input.web.searches.length > 0 || input.web.pages.length > 0 || input.web.extracts.length > 0;
  return !typed && !readTheWeb;
}

/**
 * The version the owner sent for round `round`, held again to the refusal it answers (`submittedVersionOf`, as the API held it), applied
 * to the row that refusal judged: the row a round is written from. NOT_A_VERSION when what is stored is not a version it may send (the
 * round's turn then ends FAILED, and the dig stays private); LATER while what the path settled before the dig cannot be read, for a row in
 * items; any other read that fails throws, for the sweep to try again.
 */
async function roundVersionOf(settings: PublicTreeRunnerSettings, digRunId: string, dig: PathRewriteDig, contribution: PublicContributionRead, rounds: DigCheckRounds, round: number):
  Promise<Readonly<{ judged: JudgedRow; applied: PathRewriteContent; dropped: ReadonlySet<string>; asIs: boolean; offer: DigVersion; writers: DigOfferWriters }> | "NOT_A_VERSION" | "LATER"> {
  const answered = rounds.verdicts.find((verdict) => verdict.round === round - 1);
  const sent = rounds.submissions.find((submission) => submission.round === round && submission.opened_at !== null);
  if (answered === undefined || answered.verdict !== "REFUSED" || answered.proposal === null || answered.judged_update_id === null || sent === undefined) return "NOT_A_VERSION";
  const pool = settings.pool;
  const [offerValue, sentValue] = await withRunContentLease(pool, [digRunId], async () => [
    await decryptContentForRun<unknown>(pool, digRunId, DIG_CHECK_VERDICT_CARRIER, digCheckSealIdOf(digRunId, round - 1), answered.proposal, null),
    await decryptContentForRun<unknown>(pool, digRunId, DIG_CHECK_SUBMISSION_CARRIER, digCheckSealIdOf(digRunId, round), sent.content, null)]);
  const offer = digVersionOf(offerValue);
  const submitted = digSubmissionOf(sentValue);
  if (offer === null || submitted === null) return "NOT_A_VERSION";
  const line = (await new PostgresPublicTreeRunnerRepository(pool).readLine(contribution.parent_run_id)) ?? [];
  const openJudged = async (updateId: string): Promise<unknown> => {
    const entry = line.find((candidate) => candidate.entry_id?.toLowerCase() === updateId.toLowerCase() && candidate.run_id.toLowerCase() === digRunId.toLowerCase());
    return entry === undefined ? null : openRow(settings, digRunId, entry);
  };
  const entry = line.find((candidate) => candidate.entry_id?.toLowerCase() === answered.judged_update_id!.toLowerCase());
  if (entry === undefined || entry.run_id.toLowerCase() !== digRunId.toLowerCase()) return "NOT_A_VERSION";
  const content = await openRow(settings, digRunId, entry);
  const facts = entry as PathLineEntry & Readonly<{ writer_lineage?: unknown; checker_lineage?: unknown; rounds?: unknown; artifact_refs?: unknown }>;
  // Migration 0260: a judged row served not checked names no checker and says so in its sealed text, with its mark's code; any other names
  // the checker that passed it.
  const notChecked = isRecord(content) && content.not_checked === true ? notCheckedCodeOf(content.not_checked_code) : null;
  const checker = notChecked === null ? (isRecord(facts.checker_lineage) ? facts.checker_lineage : undefined) : (facts.checker_lineage === null ? null : undefined);
  if (!isRecord(content) || !isRecord(facts.writer_lineage) || checker === undefined || typeof facts.rounds !== "number") return "NOT_A_VERSION";
  const judgedTexts = digPublicTextsOf(content);
  if (judgedTexts === null) return "NOT_A_VERSION";
  const refused = await refusedTextsOf(openJudged, rounds.verdicts);
  const held = submittedVersionOf({ judged: judgedTexts, problem: answered.problem_pointers, offer, submitted, refused });
  if ("problem" in held) {
    settings.log("PUBLIC_DIG_ROUND_NOT_A_VERSION", { runId: digRunId, round, problem: held.problem });
    return "NOT_A_VERSION";
  }
  // The check's own offer as it was: code's guards on an offer are applied again here, to the texts the refusal judged and every text
  // refused before; an offer code did not keep is never one. Such a version is read by the small check alone.
  const asIs = !held.ownWords && sent.edited_pointers.length === 0 && proposalProblem(judgedTexts, answered.problem_pointers, offer, refused) === null
    && offer.texts.length + offer.remove_texts.length + offer.drop_sources.length > 0;
  // The result word as the version leaves the row, by the runner's own rule, on the path's text the refusal judged.
  const judgedBase = answered.judged_base_kind === null || answered.judged_base_id === null ? null : { kind: answered.judged_base_kind, id: answered.judged_base_id };
  // A row in items needs the path's items from before the dig, whatever the version changes: without them an item would be lost, so that read is tried
  // again. The page's lists may answer nothing without failing (own-page-rows.ts): it waits for them too.
  const inItems = content.settles !== undefined;
  const parent = await treeSettingsOf(settings, digRunId).ports.parentPathOf({ parentRunId: contribution.parent_run_id, positionRef: contribution.position_ref ?? "",
    baseRewriteId: judgedBase?.kind === "PATH_REWRITE" ? judgedBase.id : null, baseUpdateId: judgedBase?.kind === "PATH_UPDATE" ? judgedBase.id : null,
    ...(dig.endGame === undefined ? {} : { items: true as const }) }).catch((error: unknown) => {
    if (inItems) settings.log("PUBLIC_DIG_ITEMS_UNREAD", { runId: digRunId, round, code: codeOf(error) });
    return null;
  });
  if (inItems && parent?.settles === undefined) return "LATER";
  const resultOf = parent === null ? undefined : (after: Readonly<Record<string, unknown>>) => {
    const text = after.text as PathRewriteContent["text"];
    return resultOfRewrite(parent, { line: text.line, summary: text.summary, fate: text.fate,
      settled: typeof after.settled === "string" ? after.settled : undefined, still_open: (after.still_open ?? null) as PathRewriteContent["still_open"] | null,
      ...(after.settles === undefined ? {} : { settles: after.settles as NonNullable<PathRewriteContent["settles"]> }) });
  };
  const row = content as unknown as PathRewriteContent;
  // Every text the check named on this dig so far, in whichever round: an earlier item that says one does not come back.
  const named: Readonly<{ item: boolean; text: string }>[] = [];
  if (row.settles !== undefined) {
    for (const verdict of rounds.verdicts) {
      if (verdict.verdict !== "REFUSED" || verdict.judged_update_id === null) continue;
      for (const { pointer, text } of digPublicTextsOf(await openJudged(verdict.judged_update_id))?.texts ?? []) {
        if (verdict.problem_pointers.includes(pointer) && comparableText(text) !== "") named.push({ item: /^items\/\d+\/item$/u.test(pointer), text: comparableText(text) });
      }
    }
  }
  const items = row.settles === undefined ? null : itemsOfAVersion({ earlier: parent?.settles?.items ?? [], row: row.settles, removed: held.version.remove_texts,
    refused: (one) => [one.item, one.other ?? ""].map(comparableText).some((text) => named.some((refusal) => text === refusal.text || (refusal.item && text.includes(refusal.text)))),
    digPoints: new Set((row.public_points ?? []).flatMap((path) => path.points.map((point) => point.id))), edited: digTextEditsOf(content).map((edit) => edit.pointer) });
  let applied = applyDigVersion(content, held.version, held.edits, resultOf, items?.before) as unknown as PathRewriteContent;
  if (items?.takesOut === true) {
    const whole = items.whole(applied.settles ?? { items: [], not_taken: [], nothing_settled: null });
    if (whole.back > 0) {
      // The marks of who changed what follow their items to where they stand now, and the result word follows the items.
      const moved = { ...applied, settles: whole.settles, edited: digTextEditsOf(applied).map((edit) => ({ ...edit,
        pointer: edit.pointer.replace(/^items\/(\d+)\//u, (_, at: string) => `items/${String(whole.placeOf(Number(at)))}/`) })) };
      applied = { ...moved, ...(resultOf === undefined || (moved as { result?: unknown }).result === undefined ? {} : { result: resultOf(moved) }) } as PathRewriteContent;
    }
    if (whole.back + whole.left > 0) settings.log("PUBLIC_DIG_ITEMS_BACK", { runId: digRunId, round, count: whole.back, ...(whole.left === 0 ? {} : { left: whole.left }) });
    for (const gone of whole.gone) settings.log("PUBLIC_DIG_ITEM_GONE", { runId: digRunId, round, ...gone });
  }
  const kept = new Set((digPublicTextsOf(applied)?.sources ?? []).map((source) => String(source.source.extract_id)));
  const dropped = new Set(judgedTexts.sources.map((source) => String(source.source.extract_id)).filter((id) => !kept.has(id)));
  const base = answered.judged_base_kind === null || answered.judged_base_id === null ? null
    : Object.freeze({ kind: answered.judged_base_kind, id: answered.judged_base_id });
  return Object.freeze({ judged: Object.freeze({ content: content as unknown as PathRewriteContent, base, writerLineage: facts.writer_lineage, checkerLineage: checker,
    rounds: facts.rounds, artifactRefs: Array.isArray(facts.artifact_refs) ? facts.artifact_refs.filter((ref): ref is string => typeof ref === "string") : [], notChecked }),
    applied, dropped, asIs, offer, writers: digOfferWritersOf(offerValue) });
}

/**
 * The writer's material for a round written again on a newer text: the dig's own stored paths with each line and point as the version its
 * owner sent says them, and no extract of a source that version dropped. What the writer gives back keeps the owner's marks only on the
 * texts that are still theirs, word for word.
 */
function roundOverrideOf(stored: readonly PathRewriteDigPath[], version: Readonly<{ applied: PathRewriteContent; dropped: ReadonlySet<string> }>): RoundOverride {
  const applied = version.applied;
  const pointsOf = (ref: string) => applied.public_points?.find((entry) => entry.position_ref === ref);
  const digPaths = stored.map((path) => {
    const points = pointsOf(path.positionRef)?.points;
    const line = applied.dig_paths.find((entry) => entry.position_ref === path.positionRef)?.line;
    return Object.freeze({ ...path, ...(line === undefined ? {} : { statement: line }),
      points: path.points.map((point, place) => { const text = points?.[place]?.text; return text === undefined ? point : Object.freeze({ ...point, text }); }),
      extracts: path.extracts.filter((extract) => !version.dropped.has(extract.label)) });
  });
  const sent = digPublicTextsOf(applied);
  const edits = digTextEditsOf(applied);
  return Object.freeze({
    digPaths: Object.freeze(digPaths), publicPoints: applied.public_points ?? [],
    finish: (content: PathRewriteContent) => {
      const now = new Map((digPublicTextsOf(content)?.texts ?? []).map((text) => [text.pointer, text.text]));
      const was = new Map((sent?.texts ?? []).map((text) => [text.pointer, text.text]));
      const still = edits.filter((edit) => now.get(edit.pointer) === was.get(edit.pointer));
      return Object.freeze({ ...content, edited: Object.freeze(still) }) as PathRewriteContent;
    }
  });
}

/**
 * Whether a later attempt at a dig's own rewrite may meet a page staff changed since its copy was made. A dig already ended when staff act is
 * not taken off the page with the running ones (0150), and its new turn would come after their step, so nothing later would tell. The page's
 * mark has no date: on a page staff ever corrected or took something off, such a dig is not tried again. A page not public now counts too.
 */
async function changedSinceTried(settings: PublicTreeRunnerSettings, digRunId: string, publicationRef: string): Promise<boolean> {
  const attempts = await new PostgresDigAttemptRunnerRepository(settings.pool).read(digRunId);
  if (!attempts.some((attempt) => attempt.step === "CONTRIBUTION")) return false;
  const overlay = await new PostgresPublicReviewRepository(settings.pool).readOverlay(publicationRef);
  return overlay === null || overlay.changed;
}

/**
 * One more wait of a dig's round, or its end: given up `giveUpMs` after `from` (when what waits was written or opened), or after the newest attempt's
 * opening when a later attempt asks it again (0196). Then the dig is settled UNAVAILABLE: it stays private, and its path is free. Else how long until
 * the next try.
 */
async function waitOrGiveUp(settings: PublicTreeRunnerSettings, digRunId: string, from: string | null, checkRef: string | null, failureCode: string): Promise<number | null | "GIVEN_UP"> {
  const now = (settings.now ?? (() => new Date()))().getTime();
  const opened = (await new PostgresDigAttemptRunnerRepository(settings.pool).read(digRunId)).at(-1)?.opened_at;
  const since = Math.max(from === null ? Number.NaN : Date.parse(from), opened === undefined ? Number.NEGATIVE_INFINITY : Date.parse(opened));
  if (!Number.isFinite(since) || now - since < (settings.giveUpMs ?? DIG_RESULT_RETRY.giveUpMs)) return settings.delays?.failed(digRunId, now) ?? null;
  settings.log("DIG_RESULT_NEEDS_A_PERSON", { runId: digRunId, failureCode, givenUp: true });
  await new PostgresPublicDebateRunnerRepository(settings.pool).settleCheck(digRunId, "UNAVAILABLE", checkRef);
  return "GIVEN_UP";
}

/**
 * From when a round's wait counts: the last moment its version was opened, its own row was written, or a row before its turn was written or its dig
 * settled. Null while one before it still holds the path: a version that only stands in line is never given up.
 */
async function waitsSince(settings: PublicTreeRunnerSettings, contribution: PublicContributionRead, digRunId: string, openedAt: string | null): Promise<string | null> {
  const tree = new PostgresPublicTreeRunnerRepository(settings.pool);
  const contributions = new PostgresPublicDebateRunnerRepository(settings.pool);
  const line = (await tree.readLine(contribution.parent_run_id)) ?? [];
  const own = ownTurnOf(line, digRunId);
  if (own === null || own.entry_id === null) return openedAt;
  if ((await tree.readTurn(own.entry_id))?.state === "WAITING") return null;
  const before = line.slice(0, line.indexOf(own)).filter((entry) => entry.position_ref === own.position_ref);
  const settled = await Promise.all([...new Set(before.map((entry) => entry.run_id))].map(async (run) => (await contributions.readContribution(run))?.checked_at ?? null));
  return [openedAt, own.recorded_at, ...before.map((entry) => entry.recorded_at), ...settled]
    .reduce((last, at) => (at !== null && (last === null || Date.parse(at) > Date.parse(last)) ? at : last), null);
}

/** Its rewrite and its check, from wherever it stands. Throws only when the store itself fails: the sweep's. */
async function rewriteAndCheck(settings: PublicTreeRunnerSettings, digRunId: string, contribution: PublicContributionRead, lease: StepLease): Promise<void> {
  const contributions = new PostgresPublicDebateRunnerRepository(settings.pool);
  const checks = new PostgresDigCheckRunnerRepository(settings.pool);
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
  const rounds = await checks.readRounds(digRunId);
  // Passed by the check before this one: the API's sweep finishes it with the publication check, as it always did.
  if (rounds.old_check_passed) return;
  const round = 1 + rounds.submissions.filter((submission) => submission.opened_at !== null).length;
  // The check's own offer of the round before, sent as it was: what that refusal judged, to tell whether the path moved since.
  let asProposed: Readonly<{ base: JudgedRow["base"]; offer: DigVersion; writers: DigOfferWriters }> | null = null;
  if (round === 1) {
    if (await changedSinceTried(settings, digRunId, copy.publication_ref)) {
      settings.log("PUBLIC_DIG_PAGE_REVIEWED", { runId: digRunId });
      await contributions.settleCheck(digRunId, "UNAVAILABLE", null);
      return;
    }
    const written = await writePublicDigLevel(tree, { digRunId, dig, lease });
    if (written === "LEFT") return;
  } else {
    // Re-opened by its owner's version: a new turn at the end of the line, written from that version. A read that fails throws, and the
    // sweep tries again; a stored version that is not one ends the round's turn FAILED (below: UNAVAILABLE), so the path is never held.
    const version = await roundVersionOf(settings, digRunId, dig, contribution, rounds, round);
    const openedAt = rounds.submissions.find((submission) => submission.round === round)?.opened_at ?? null;
    if (version === "LATER") {
      // Its turn is taken, so every later dig on the path waits behind it: the wait has the check's own end.
      const wait = await waitOrGiveUp(settings, digRunId, await waitsSince(settings, contribution, digRunId, openedAt), null, "PUBLIC_TREE_SOURCE_UNREAD");
      if (wait !== "GIVEN_UP") settings.log("PUBLIC_DIG_VERSION_DELAYED", { runId: digRunId, round, retryInMs: wait });
      return;
    }
    const child = version === "NOT_A_VERSION" ? null : await tree.ports.childOf(digRunId);
    if (version !== "NOT_A_VERSION" && child === null) return;
    if (version !== "NOT_A_VERSION" && version.asIs) asProposed = Object.freeze({ base: version.judged.base, offer: version.offer, writers: version.writers });
    // A round its check could not finish is tried again as a first round is (0196's attempts, by the sweep or the team): from the same version.
    const retries = openedAt === null ? 0 : (await new PostgresDigAttemptRunnerRepository(settings.pool).read(digRunId))
      .filter((attempt) => attempt.step === "CONTRIBUTION" && Date.parse(attempt.opened_at) > Date.parse(openedAt)).length;
    const written = await writePublicDigRound(tree, { digRunId, dig, round, retries: Math.min(retries, 2),
      version: version === "NOT_A_VERSION" || child === null ? null : { judged: version.judged, applied: version.applied, override: roundOverrideOf(child.digPaths, version) },
      takeTurn: (updateId, tryNo) => checks.takeRoundTurn(updateId, digRunId, round, tryNo), lease });
    if (written === "LEFT") return;
  }
  const own = await ownRowOf(settings, contribution, digRunId);
  if (own.entry === null) return;
  if (own.entry.state === "FAILED") {
    await contributions.settleCheck(digRunId, "UNAVAILABLE", null);
    return;
  }
  const texts = digPublicTextsOf(own.content);
  if (texts === null || own.entry.entry_id === null) {
    await contributions.settleCheck(digRunId, "UNAVAILABLE", null);
    return;
  }
  const judgedUpdateId = own.entry.entry_id;
  const turn = await new PostgresPublicTreeRunnerRepository(settings.pool).readTurn(judgedUpdateId);
  const base = turn === null || turn.base_kind === null || turn.base_id === null ? null : Object.freeze({ kind: turn.base_kind, id: turn.base_id });
  // What the person may have written goes to the check as theirs: the picks not taken as the AI suggested them, and the dig's own question
  // (the words before its carried lines), which the person can edit in the dig's brief before Start.
  const asked = ownQuestionWordsOf(dig.digQuestion);
  // The check's own offer, as it was, on the text it judged: read by the small check alone (one call, the changed texts, nothing the
  // person wrote). A path that moved meanwhile was written again: the full check reads it.
  const smallCheck = asProposed !== null && ((base === null && asProposed.base === null) || (base !== null && asProposed.base !== null
    && base.kind === asProposed.base.kind && base.id.toLowerCase() === asProposed.base.id.toLowerCase()));
  if (round === 1 && !smallCheck) {
    const web = await new PostgresWebEvidenceRepository(settings.pool).read(digRunId).catch(() => null);
    // Start's decision, as the database keeps it (0255); a read that fails is typed.
    const nothingTypedAtStart = await checks.readNothingTyped(digRunId).catch(() => false);
    // 0260: a rewrite served with no check, as its sealed text says, is read by the one check whatever was typed.
    const rewriteNotChecked = isRecord(own.content) && own.content.not_checked === true;
    // Written on a text that waited for the page's check: that is not the page as it is, unless the page has taken that text since. Nor is one that does
    // not say what it was written on (a release from before the signs wrote it) known to be.
    const fromUnshown = !isFromShown(own.content) && await restsOnUnshown(settings.pool, digRunId, contribution.parent_run_id, unshownReadOf(own.content), settings.log);
    // The end game, stage 2: nor is a rewrite in items nothing new. The page shows its items, and only ones a check has read.
    const rewriteInItems = isRecord(own.content) && own.content.settles !== undefined;
    if (!rewriteInItems && nothingNewCameIn({ picks: dig.picks, picksRead: dig.picksRead !== false, nothingTypedAtStart, web, rewriteNotChecked, fromUnshown })) {
      // Nothing the person typed and no page read: the texts are the AIs' own, from the page as it is. Allowed with no check, and the record
      // says so; the database refuses the verdict when Start kept no such decision, a stored pick is the person's or the dig kept a web row.
      settings.log("PUBLIC_CONTRIBUTION_NOTHING_NEW", { runId: digRunId });
      const recorded = await checks.recordVerdict({ runId: digRunId, round, verdict: "NOTHING_NEW", reason: null, checkRef: nothingNewCheckIdOf(digRunId), judgedUpdateId,
        problem: [], proposal: null, possiblyIllegal: false, settingsVersion: settings.settingsVersionOf?.(digRunId) ?? null });
      if (recorded !== "NOT_NOTHING_NEW") {
        settings.delays?.cleared(digRunId);
        return;
      }
    }
  }
  // The path as it stands now, the text this row was written on (a path added from a card stood as the card's text before its first dig).
  const newest = await tree.ports.parentPathOf({ parentRunId: dig.parentRunId, positionRef: dig.positionRef,
    baseRewriteId: base?.kind === "PATH_REWRITE" ? base.id : null, baseUpdateId: base?.kind === "PATH_UPDATE" ? base.id : null }).catch(() => null);
  const pathBefore = newest?.line ?? publicPathBeforeOf(copy, contribution.position_ref ?? "")?.line ?? "";
  const personWrote = [...dig.picks.filter((pick) => pick.by !== "AI_SUGGESTION").map((pick) => pick.text), ...(asked === null ? [] : [asked])];
  const refused = round === 1 ? new Map<string, ReadonlySet<string>>() : await refusedTextsOf((updateId) => openOwnRow(settings, contribution, digRunId, updateId), rounds.verdicts);
  // The small check's calls, or, when what the offer rewrote cannot be shown to be what they send, the full check.
  const offerCalls = smallCheck ? offerCheckCallsOf(texts, asProposed!.offer) : null;
  const small = offerCalls !== null;
  if (smallCheck && !small) settings.log("PUBLIC_CONTRIBUTION_OFFER_UNPLACED", { runId: digRunId, round });
  // An offer taken as it was is read as one even when the full calls read it (what it rewrote could not be placed), and after its path
  // moved (the dig's own paths and points are carried from it; the rewritten path was written again).
  const review = reviewWatch(tree.ports.reviewSeen === undefined ? undefined : () => tree.ports.reviewSeen!("OWN_REWRITE"));
  const { verdict: outcome, writers } = await runCheck(settings, dig, digRunId, round, { question: dig.question.line, pathBefore, personWrote: small ? [] : personWrote },
    offerCalls ?? digCheckCallsOf(texts), refused, asProposed === null ? null : { writers: asProposed.writers, pathWrittenAgain: !smallCheck }, lease, review);
  if (review.seen() !== null) {
    // The team reviewed the page while the check was asked: hiding it settled the dig UNAVAILABLE at once (0150), so it stays private and its path is
    // free. No verdict is kept, and no later pass comes back to it.
    settings.delays?.cleared(digRunId);
    return;
  }
  if (small) settings.log("PUBLIC_CONTRIBUTION_OFFER_CHECKED", { runId: digRunId, round, outcome: outcome.kind });
  const checkRef = digCheckIdOf(digRunId, round);
  if (outcome.kind === "UNAVAILABLE") {
    // No AI could check every part: ours. Kept unsettled for a later try, until its give-up since the rewrite was written; the rewrite itself
    // is never written again. Settled UNAVAILABLE, a round is tried again as any dig's check is: the sweep's attempt after a release, or the
    // team's (0196), each judging the same row again.
    const wait = await waitOrGiveUp(settings, digRunId, own.entry.recorded_at ?? own.entry.taken_at, checkRef, "PUBLIC_CONTRIBUTION_CHECK_UNAVAILABLE");
    if (wait !== "GIVEN_UP") settings.log("PUBLIC_CONTRIBUTION_CHECK_DELAYED", { runId: digRunId, retryInMs: wait });
    return;
  }
  settings.delays?.cleared(digRunId);
  if (outcome.kind === "ALLOW") {
    // The one check passed (or, for the offer as it was, the small check): the dig is allowed in the same transaction as its verdict, and
    // the page's sweep copies it as any allowed dig.
    await checks.recordVerdict({ runId: digRunId, round, verdict: small ? "OFFER_CHECKED" : "ALLOWED", reason: null, checkRef, judgedUpdateId, problem: [], proposal: null,
      possiblyIllegal: false, settingsVersion: settings.settingsVersionOf?.(digRunId) ?? null });
    return;
  }
  // Refused: the dig stays private and the path is free at once. The reason, the texts it named and what was offered in their place are kept
  // for the digger, the offer under the dig's own key; the text it judged is never copied anywhere.
  const sealed = outcome.offer === null ? null : await withRunContentLease(settings.pool, [digRunId], () =>
    // Who wrote each kind's offer rides beside it, for the round that reads it if it is taken as it was.
    encryptAttestedContentForRun(settings.pool, digRunId, DIG_CHECK_VERDICT_CARRIER, digCheckSealIdOf(digRunId, round), { ...outcome.offer, written_by: writers }));
  await checks.recordVerdict({ runId: digRunId, round, verdict: "REFUSED", reason: outcome.reason, checkRef, judgedUpdateId,
    problem: outcome.problem, proposal: sealed === null ? null : { envelope: sealed.envelope, attestation: sealed.attestation },
    possiblyIllegal: outcome.possiblyIllegal, settingsVersion: settings.settingsVersionOf?.(digRunId) ?? null });
}

/**
 * A level this dig took its turn on and never wrote would hold that path for every dig after it: the turn ends FAILED, with no text. False:
 * an earlier dig still holds the path, so a later pass ends it.
 */
async function endOpenLevels(settings: PublicTreeRunnerSettings, digRunId: string, contribution: PublicContributionRead): Promise<boolean> {
  const { tree } = treeSettingsOf(settings, digRunId).ports;
  for (let at: string = contribution.parent_run_id, hops = 0; hops < 12; hops += 1) {
    const next = await tree.readClimbNext(at);
    if (next === null) break;
    const open = ((await tree.readLine(next.parent_run_id)) ?? []).filter((entry) => entry.source === "PATH_UPDATE" && entry.kind === "CLIMB"
      && entry.run_id.toLowerCase() === digRunId.toLowerCase() && entry.state === "WRITING");
    for (const { entry_id: updateId } of open) {
      const turn = updateId === null ? null : await tree.readTurn(updateId);
      if (updateId === null || turn === null) continue;
      if (turn.state === "WAITING") return false;
      const base = turn.base_kind === null || turn.base_id === null ? null : Object.freeze({ kind: turn.base_kind, id: turn.base_id });
      const stored = await tree.record({ ...failedLevel(updateId, base, "SET_ASIDE", MAIN_ANSWER_PAGE_REVIEWED, null), settingsVersion: settings.settingsVersionOf?.(digRunId) ?? null });
      if (stored === "BASE_MOVED" || stored === "WAIT_TURN") return false;
    }
    at = next.parent_run_id;
  }
  return true;
}

/**
 * The turns on one path that a page hidden by staff left open: hiding marks a dig's waiting change as done and closes the dig's own row (0150),
 * so no pass comes back to it, and every later dig on the path would wait behind it for good. Such a turn ends FAILED, with no text and no
 * call. Only of a dig that was allowed, whose change is marked done, whose own row is closed, and that is not at work in this process: a dig
 * still writing is waited for. While the page is hidden its line reads as nothing, so nothing is done. Never rejects.
 */
export async function endTurnsLeftOpen(settings: PublicTreeRunnerSettings, parentRunId: string, positionRef: string): Promise<void> {
  const publicTree = new PostgresPublicTreeRunnerRepository(settings.pool);
  const contributions = new PostgresPublicDebateRunnerRepository(settings.pool);
  try {
    const open = ((await publicTree.readLine(parentRunId)) ?? []).filter((entry) => entry.source === "PATH_UPDATE" && entry.kind === "CLIMB"
      && entry.state === "WRITING" && entry.position_ref === positionRef);
    for (const digRunId of new Set(open.map((entry) => entry.run_id))) {
      if (settings.inFlight?.has(digRunId) === true) continue;
      const contribution = await contributions.readContribution(digRunId);
      if (contribution?.outcome !== "ALLOWED") continue;
      // 0153: for an allowed dig of a public debate, its change is marked done.
      const done = (await settings.pool.query<{ done: boolean }>("SELECT identity.dig_is_settled($1) AS done", [digRunId])).rows[0]?.done === true;
      const own = done ? ownTurnOf((await publicTree.readLine(contribution.parent_run_id)) ?? [], digRunId) : null;
      if (own === null || own.changed === null || own.content !== null) continue;
      const ended = await endOpenLevels(settings, digRunId, contribution);
      settings.log("PUBLIC_CLIMB_LEFT_OPEN_ENDED", { runId: digRunId, ended });
    }
  } catch (error) {
    settings.log("PUBLIC_CLIMB_LEFT_OPEN_UNREAD", { parentRunId, code: codeOf(error) });
  }
}

/**
 * Whether an allowed dig that left its path as it was settled the open point of the page's answer it was started from: the answer alone is then written again
 * (`ClimbStart.lastStepOnly`). The row itself keeps saying that nothing changed, which its digger is told. Read by ports of its own: nothing is written on this read.
 */
async function settledItsPoint(settings: PublicTreeRunnerSettings, digRunId: string, contribution: PublicContributionRead): Promise<boolean> {
  if (contribution.parent_run_id.toLowerCase() !== contribution.root_run_id.toLowerCase()) return false;
  try {
    return settlesOpenPoint((await treeSettingsOf(settings, digRunId).ports.answerInputOf(contribution.root_run_id, null))?.point);
  } catch (error) {
    // Staff changed the page since, or the dig's copy of it holds none of its end game: nothing is written from that copy, now or later.
    if ([MAIN_ANSWER_PAGE_REVIEWED, MAIN_ANSWER_COPY_OUTDATED].some((code) => code === codeOf(error))) return false;
    throw error;
  }
}

/** The climb of an allowed contribution from its own (newest) row; LEFT when it stopped for the sweep. */
async function climbFromOwn(settings: PublicTreeRunnerSettings, digRunId: string, contribution: PublicContributionRead, lease: StepLease): Promise<TreeAdvance | "NOTHING"> {
  const publicTree = new PostgresPublicTreeRunnerRepository(settings.pool);
  const own = ownTurnOf((await publicTree.readLine(contribution.parent_run_id)) ?? [], digRunId);
  if (own === null || own.entry_id === null || own.changed === null || contribution.position_ref === null) return "NOTHING";
  const lastStepOnly = !own.changed;
  if (lastStepOnly && (own.content === null || !await settledItsPoint(settings, digRunId, contribution))) return "NOTHING";
  if (own.content === null && contribution.parent_run_id.toLowerCase() !== contribution.root_run_id.toLowerCase()) {
    // Staff closed the dig's own row (0150), and the paths above it could only be written from its old copy of the page: nothing is.
    settings.log("PUBLIC_DIG_PAGE_REVIEWED", { runId: digRunId });
    return await endOpenLevels(settings, digRunId, contribution) ? "NOTHING" : "LEFT";
  }
  return climbFrom(treeSettingsOf(settings, digRunId), { digRunId, debateRunId: contribution.parent_run_id, positionRef: contribution.position_ref,
    cause: Object.freeze({ kind: "PATH_UPDATE" as const, id: own.entry_id }), step: 1, ...(lastStepOnly ? { lastStepOnly } : {}) }, lease);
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

/**
 * A dig of a person's private copy (0256) is never a contribution, whatever a public row says: it writes nothing on the page's lines and is
 * never checked. 0256 refuses a copy for a run already in the public tree; the other way round is the API's Start's to refuse, so this lane
 * looks too, before anything of the dig is written.
 */
async function onAPrivateCopy(settings: PublicTreeRunnerSettings, digRunId: string): Promise<boolean> {
  // A read that fails throws: the caller leaves the dig for a later pass, writing nothing.
  if (settings.privateCopy === undefined || !await settings.privateCopy.isDig(digRunId)) return false;
  settings.log("PUBLIC_DIG_ON_A_PRIVATE_COPY", { runId: digRunId });
  return true;
}

/** `advancePublicDig` for a dig this caller already holds in the in-flight set. Never rejects. */
async function advanceHeld(settings: PublicTreeRunnerSettings, digRunId: string, lease: StepLease): Promise<void> {
  try {
    const contribution = await new PostgresPublicDebateRunnerRepository(settings.pool).readContribution(digRunId);
    if (contribution === null) return;
    if (await onAPrivateCopy(settings, digRunId)) return;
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
      // A copy read that fails never stops an ordinary public dig from storing its own paths: the lane reads it again before it writes.
      const onACopy = await onAPrivateCopy(settings, input.runId).catch((error: unknown) => {
        settings.log("PUBLIC_DIG_COPY_UNREAD", { runId: input.runId, code: codeOf(error) });
        return false;
      });
      // A dig of a copy is the copy's branch's (asked after this one), never this lane's.
      if (onACopy) return false;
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

/**
 * A public report's roles: the configured ones, except whose company its writer and checker come from. A public report is written on a
 * carrier run, whose receipt is no debate's, so the report reads the fact of the PUBLIC DEBATE it is about: the carrier's report rows
 * name its publication, and the publication its debate's run (serve.publication_snapshot). The rule: the report is about that root debate,
 * so a root admitted on the AIs of one company has its report written and checked within that company (`finalStepSeatsOf`'s rule); a
 * root of several companies keeps today's writer and checker, whatever its digs were, one-company ones included. A carrier with no
 * listed report, or a publication not found: today's roles.
 */
export function publicReportRoles(roles: PathRewriteRoles, pool: Pool, rows: ReadonlyMap<string, PublicReportUnwritten>): PathRewriteRoles {
  const oneCompanyOf = roles.oneCompanyOf;
  if (oneCompanyOf === undefined) return roles;
  const returnedFor = roles.returnedFor;
  const rootOf = async (carrierRunId: string): Promise<string | undefined> => {
    const row = [...rows.values()].find((candidate) => candidate.carrier_run_id.toLowerCase() === carrierRunId.toLowerCase());
    if (row === undefined) return undefined;
    return (await pool.query<{ run_id: string }>(
      "SELECT run_id::text AS run_id FROM serve.publication_snapshot WHERE publication_ref = $1", [row.publication_ref])).rows[0]?.run_id;
  };
  return Object.freeze({ ...roles, oneCompanyOf: async (carrierRunId: string) => {
    const root = await rootOf(carrierRunId);
    return root === undefined ? null : await oneCompanyOf(root);
  },
  ...(returnedFor === undefined ? {} : { returnedFor: async (carrierRunId: string) => {
    // The carrier's own receipt names no company; without a root it stands for nobody, as no pickup of it does.
    return returnedFor(await rootOf(carrierRunId) ?? carrierRunId);
  } }) });
}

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
  /** Another company's AIs take over the checks of a report on a one-company debate (final-step-backups.ts). Absent: nobody looks. */
  returned?: ReturnedForSteps;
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
          settingsVersion: record.settingsVersion, storyNotChecked: record.storyNotChecked ?? null,
          answerNotChecked: record.answerNotChecked ?? null });
        return stored === "NOT_FOUND" ? "NO_CLOSING" as const : stored;
      }
    }),
    sources: Object.freeze({
      inputOf: async (closing: UnreportedClosing) => {
        const material = await openPublicMaterial(pool, closing.investigationId);
        if (material === null) return null;
        const row = rows.get(closing.investigationId.toLowerCase());
        // A public debate's report is written over the page's material: no end game is told to it (a private debate's report only).
        return Object.freeze({ input: publicReportDossierOf(material), free: row?.free ?? true, questionLine: material.question,
          endGame: null });
      }
    }),
    seal: (carrierRunId: string, reportId: string, content: InvestigationReportContent): Promise<WebSealed> => withRunContentLease(pool, [carrierRunId], async () => {
      const sealed = await encryptAttestedContentForRun(pool, carrierRunId, PUBLIC_REPORT_CARRIER, reportId, content);
      if (sealed === null) throw new TypedDomainError("INVESTIGATION_REPORT_ENCRYPTION_REQUIRED", "A report is kept only under its carrier's run key");
      return sealed;
    }),
    roles: publicReportRoles(configuredStepRoles({ members: input.members, targets: input.targets, pool,
      ...(input.returned === undefined ? {} : { returned: input.returned }),
      ...(input.seatedModelsOf === undefined ? {} : { seatedModelsOf: input.seatedModelsOf }) }), pool, rows),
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

/** The most open attempts the database lists in one read (0196's read_open_climb_attempts). */
const OPEN_CLIMBS_READ = 500;

/**
 * A CLIMB attempt still open: the climb walked again from the dig's own row (levels already written are walked free; the one that failed
 * gets a turn of this attempt at the end of its line; the main answer a version of its own), then the attempt's end is marked: FAILED
 * when a newest level or this attempt's main-answer version ended FAILED, FINISHED otherwise. Left: the next pass goes on. Never rejects.
 * `limit`: how many a pass works on. One that waits for its hidden page takes no place, so those never hold up the others.
 */
export async function advanceClimbAttempts(settings: PublicTreeRunnerSettings, limit = 20): Promise<number> {
  const attempts = new PostgresDigAttemptRunnerRepository(settings.pool);
  let ended = 0;
  let worked = 0;
  try {
    for (const open of await attempts.readOpenClimbs(OPEN_CLIMBS_READ)) {
      if (worked >= limit) break;
      const release = settings.inFlight === undefined ? () => undefined : settings.inFlight.begin(open.dig_run_id);
      if (release === null) continue;
      try {
        const contribution = await new PostgresPublicDebateRunnerRepository(settings.pool).readContribution(open.dig_run_id);
        if (contribution === null || await onAPrivateCopy(settings, open.dig_run_id)) continue;
        // While staff hold the page its lines cannot be read, so the attempt waits: ended now, a level it took its turn on would hold that path for good.
        if (await new PostgresPublicReviewRepository(settings.pool).isHeld(contribution.publication_ref)) continue;
        worked += 1;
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
        // A dig of a private copy is never settled here; a copy read that fails leaves it for a later pass.
        if (await onAPrivateCopy(settings, open.dig_run_id).catch(() => true)) continue;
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
  // The private copies' digs closed for good (deleted, or their page taken down), not read again by this process.
  const closedCopies = new Set<string>();
  const pass = (): void => {
    if (busy || settings.paused?.() === true) return;
    busy = true;
    const opening = releaseSwept ? Promise.resolve(0) : openAttemptsAfterRelease(settings);
    releaseSwept = true;
    // Then the digs of private copies a stopped runner left, on the same settings and the same in-flight set.
    running = opening.then(() => sweepPublicTree(settings)).then(() => settings.privateCopy?.sweep?.(settings, closedCopies)).catch(() => undefined)
      .finally(() => { busy = false; });
  };
  pass();
  const timer = setInterval(pass, settings.everyMs ?? PUBLIC_TREE_SWEEP_DEFAULTS.everyMs);
  timer.unref?.();
  return Object.freeze({ stop: () => { clearInterval(timer); }, idle: () => running.then(() => undefined) });
}
