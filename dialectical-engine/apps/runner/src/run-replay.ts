// Reclaim resume (docs/superpowers/specs/2026-10-14-reclaim-resume-design.md): a copy of a debate that claims a work
// item an earlier copy of the run had already argued part of runs the debate from the start, and every call the
// earlier copy got answered is REPLAYED from the record — the same raw artifact and ledger entry, no vendor contact, no
// new ledger row, no money — instead of being bought a second time. Owner ruling 2026-10-14 (the true resume).
import { createHash } from "node:crypto";
import {
  PostgresPassageRetentionRepository,
  WEB_REPLY_TEXT_CARRIER,
  decryptLeasedContentForRun,
  prepareLeasedContentEncryptionForRun,
  webReplyTextIdOf,
  type CryptoEnvelope,
  type Pool
} from "@debateai/db";
import {
  mergePatchReply,
  readPromptFrame,
  readRecordedProviderReply,
  rebuildRecordedCallContent,
  structureCopyAccepts,
  structureReplayReaders,
  structureRepairCallSiteKey,
  ProviderCallFailedError,
  type PromptPacket,
  type ProviderCallRequest,
  type ProviderCallResult,
  type ProviderGateway,
  type ProviderWireKind
} from "@debateai/providers";
import { TypedDomainError, backupCheckerCallSiteKey, teamAlarm } from "@debateai/kernel";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import { CALL_CONCURRENCY_LIMITS } from "@debateai/register";
import { OWN_EXAMPLES_FIELD } from "@debateai/judgement";
import { seatBaseCallSiteKey } from "@debateai/serve";
import { answerUpdateCallSiteKey } from "@debateai/story";
import { passageRecordedPacket } from "./passage-record.js";
import { markFailureCall } from "./failure-site.js";

/** One recorded reply: the vendor's own bytes (`raw_artifact.raw_text`) and who gave it. */
export interface RecordedArtifact {
  readonly rawText: string;
  readonly provider: string;
  readonly modelId: string;
  readonly maker: string;
  readonly modelVersion: string | null;
  readonly thinkingTokens: number | null;
  /** The attempt's place in its gateway call (`raw_artifact.metadata_json.attempt`: 1 starts a call); null if unread. */
  readonly attempt: number | null;
}

/** One recorded attempt of a model call: its ledger row, its prompt's fingerprint and its reply, in ledger order. */
export interface RecordedAttempt {
  readonly callSiteKey: string;
  readonly actorRef: string;
  readonly outcome: string;
  readonly ledgerEntryRef: string;
  readonly rawArtifactRef: string | null;
  readonly thinkingLevel: string | null;
  /**
   * The sealed contracts' hash the attempt was asked under (`ledger_entry.contract_hash`): the hand-over rule's proof that
   * it was asked under another release's wording. Absent: never answers a request whose words differ.
   */
  readonly contractHash?: string;
  /**
   * A call of the answer (`ANSWER_CALL_KEYS`), of a path's rewrite, and one that argues, judges or looks for gaps (`ARGUING_CALL_KEYS`): the contract its recorded
   * prompt names (`report.answer.v6`, `end-game.repair.v1`, `judge.review.answer.v1`), what tells the calls of an end game from an ordinary
   * answer's at the same key, and the words a round was asked in. Null when the prompt was not kept or cannot be read.
   */
  readonly contractId?: string | null;
  /** An arguing call whose recorded prompt holds its path's own examples (stage 2, Task 28c); absent on every other. */
  readonly ownExamples?: true;
  /**
   * An `end-game.` call only: the notebook its recorded prompt holds, as its SHA-256 (`notebookHashOf`). Null when it cannot be read: then it
   * counts as another notebook than any.
   */
  readonly notebookHash?: string | null;
  /** The scorecard's canonical fingerprint of the attempt's prompt (`ledger.call_prompt`); null when none was kept. */
  readonly promptFingerprint: string | null;
  readonly artifact: RecordedArtifact | null;
  /** V4 start step, Task 57f: the gateway attempt (`ledger_entry.attempt_id`), the id its charge carries; absent or null when unknown. */
  readonly attemptId?: string | null;
  /** Task 57f: whether the person was charged for this attempt (a `ledger.model_spend` row of the run names it, more than nothing). */
  readonly charged?: boolean;
  /**
   * The attempt's reply named a reader's saved reply (0139's `web-reply-text:<id>`) that is no longer stored: our own passage sweep took it.
   * Its call cannot be handed back, so a later copy makes it again (`ReplayBook.takeWiped`). Absent or false for every other attempt.
   */
  readonly replyWiped?: boolean;
  /**
   * A structure-repair call's attempt only: the reply its prompt asked to be copied (its `broken_reply` field as recorded, the
   * text itself or a stored reply's name); null when it cannot be read.
   */
  readonly copiedReply?: string | null;
}

/**
 * A send of this run that got no answer this copy could read: its attempt, its prompt's fingerprint (the scorecard's, the
 * per-call fence and marker masked) and its exact recorded messages (the fence and the marker included). The preview gate
 * may have kept that answer (its caller had gone), for an hour, for a later send of exactly the same bytes.
 */
export interface LostSend {
  readonly attemptId: string;
  readonly fingerprint: string;
  readonly messages: PromptPacket["messages"];
}

/** The calls of a debate's answer: its writer's, its checks' and an end game's attackers'; and those that write it again after a dig. */
const ANSWER_CALL_KEYS = /^(?:COMPOSER|POST_COMPOSE_R9|ENDGAME|ANSWER_UPDATE):/u;
/** Those of them that only read the first debate's answer: its checks and its attacks. Every other one writes, or counts as writing. */
const ANSWER_READING_KEYS = /^(?:POST_COMPOSE_R9|ENDGAME):/u;
/** An attack: it reads the writing alone, never a check or another attack. */
const ATTACK_KEYS = /^ENDGAME:ATTACK:/u;

/** The calls whose words a debate keeps when another copy goes on with it (./run-words.ts): those that argue, judge and look for gaps. */
export const ARGUING_CALL_KEYS = /^(?:JUDGE(?::|$)|PANEL:|MAP:gap-paths:)/u;
/** Those of them that judge: a review, and a panel's scoring, single or grouped. */
const JUDGING_CALL_KEYS = /^(?:JUDGE:review:|PANEL:)/u;
/** The writings and the checks of a path's rewrite, the dig's own and each level's: its writing's instruction tells the words it goes on in (./run-words.ts). */
const REWRITE_CALL_KEYS = /^PATH_(?:REWRITE|CLIMB):(?:WRITER|CHECKER):/u;
/** The ids of an end game's own contracts begin so; no other step's does (packages/story end-game-prompts.ts). */
export const END_GAME_CONTRACT = /^end-game\./u;

/** One answered call that argued, judged or looked for gaps: its place, the instruction it was sent, and what stood in its box `wanted`. */
export type RecordedWords = Readonly<{ callSiteKey: string; contractId: string; wanted: string | null;
  /** The call's recorded prompt holds its path's own examples (`OWN_EXAMPLES_FIELD`); absent: it does not. */
  ownExamples?: true }>;

/**
 * The words a debate's rounds were asked in, from its answered calls, in ledger order. A call whose instruction cannot be read tells nothing
 * and is left out. `wantedOf` is asked for the oldest judging call alone: what stands in that box is a person's sentence, read once.
 */
export function recordedWordsOf(calls: readonly RecordedCall[], wantedOf: (attempt: RecordedAttempt) => string | null): readonly RecordedWords[] {
  let read = false;
  return Object.freeze(calls.flatMap((call): RecordedWords[] => {
    const asked = call.attempts.at(-1);
    if (asked === undefined || !ARGUING_CALL_KEYS.test(call.callSiteKey) || typeof asked.contractId !== "string") return [];
    const first = !read && JUDGING_CALL_KEYS.test(call.callSiteKey);
    read ||= first;
    return [Object.freeze({ callSiteKey: call.callSiteKey, contractId: asked.contractId, wanted: first ? wantedOf(asked) : null,
      ...(asked.ownExamples === true ? { ownExamples: true as const } : {}) })];
  }));
}

/** The key prefix of a structure-repair call (the copy of another call's reply whose form was broken). */
const STRUCTURE_REPAIR_KEY_PREFIX = "REPAIR:STRUCTURE:";

/**
 * A recorded call that was ANSWERED: the attempts at one site and member, in ledger order, since the previous answer
 * there, the last one OK. Its first attempts may belong to earlier gateway calls at the site that failed in full; the
 * answered call is the last `accepted.artifact.attempt` of them (every attempt of a call has its ledger row, in order).
 */
export interface RecordedCall {
  readonly callSiteKey: string;
  readonly actorRef: string;
  readonly attempts: readonly RecordedAttempt[];
  /**
   * A call no send of which ended OK, answered by the structure-repair call that copied one of its replies into its form: that
   * call's OK attempt (at `REPAIR:STRUCTURE:` + the key, by the repair model). Absent for every other call.
   */
  readonly copy?: RecordedAttempt;
}

/**
 * What a replay hands back: the OK attempt, the reply it repaired (if any) and the repairs sent before it. `copy`: the
 * structure-repair call's attempt whose reply is the call's answer; `accepted` is then the try it copied, the one the answer
 * names.
 */
export interface Replay {
  readonly accepted: RecordedAttempt & { readonly rawArtifactRef: string; readonly artifact: RecordedArtifact };
  readonly answered: RecordedAttempt | null;
  readonly repairAttempts: number;
  readonly copy?: RecordedAttempt & { readonly artifact: RecordedArtifact };
  /**
   * With `copy`: the reply it was given to copy, and, when that reply was a short follow-up's answer merged into the first
   * reply's object (which no single recorded reply holds), the try with the first reply. A replay checks both before it
   * answers.
   */
  readonly copied?: Readonly<{ text: string; mergedInto: Replay["accepted"] | null }>;
}

/**
 * Groups a run's recorded attempts (ledger order) into its answered calls; attempts after a site's last answer are dropped. A
 * structure-repair call's OK attempt answers the call it copied for: the latest open tries at its original key (the copy follows
 * its call's last send at once), so that call is an answered call too, its tries with the copy beside them.
 */
export function recordedCalls(attempts: readonly RecordedAttempt[]): readonly RecordedCall[] {
  const open = new Map<string, Readonly<{ segment: RecordedAttempt[]; last: number }>>();
  const calls: RecordedCall[] = [];
  for (const [index, attempt] of attempts.entries()) {
    const site = JSON.stringify([attempt.callSiteKey, attempt.actorRef]);
    const segment = [...(open.get(site)?.segment ?? []), attempt];
    if (attempt.outcome !== "OK") {
      open.set(site, { segment, last: index });
      continue;
    }
    open.delete(site);
    if (attempt.callSiteKey.startsWith(STRUCTURE_REPAIR_KEY_PREFIX)) {
      const key = attempt.callSiteKey.slice(STRUCTURE_REPAIR_KEY_PREFIX.length);
      let repaired: Readonly<{ site: string; segment: RecordedAttempt[]; last: number }> | null = null;
      for (const [openSite, entry] of open) {
        if ((JSON.parse(openSite) as [string, string])[0] === key && (repaired === null || entry.last > repaired.last)) {
          repaired = { site: openSite, ...entry };
        }
      }
      if (repaired !== null) {
        open.delete(repaired.site);
        calls.push(Object.freeze({ callSiteKey: key, actorRef: (JSON.parse(repaired.site) as [string, string])[1],
          attempts: Object.freeze(repaired.segment), copy: attempt }));
        continue;
      }
    }
    calls.push(Object.freeze({ callSiteKey: attempt.callSiteKey, actorRef: attempt.actorRef, attempts: Object.freeze(segment) }));
  }
  return Object.freeze(calls);
}

/**
 * V4 start step, Task 57f (the owner's 7 Nov answers: "Only if we can't re-use, then we need to pay for this ourselves"; card "Only what never
 * ran") — WHAT AN EARLIER COPY PAID FOR, CALL BY CALL. Each call at a site and member (as `recordedCalls` groups them, plus the attempts after the
 * site's last answer, which never got one) with at least one charged attempt. When this copy buys a call at that site again because the
 * earlier one cannot be handed back (it never got an answer, or its answer no longer answers this request), the earlier call's charged attempts
 * are the site's (0165's call waiver), so the person pays each call once, as an unbroken debate would. A call this copy replays is the
 * person's one purchase and stays theirs.
 */
export type CallCredit = Readonly<{
  callSiteKey: string;
  actorRef: string;
  /** Whether the call got an answer (its last attempt OK); false for the attempts after the site's last answer. */
  answered: boolean;
  /** The call's attempts' ledger rows, to know it again when it is replayed. */
  ledgerEntryRefs: readonly string[];
  /** The charged attempts' ids, in ledger order: what the site takes over. */
  attemptIds: readonly string[];
  /** The call was answered, and its reply was a reader's saved reply our sweep took (`RecordedAttempt.replyWiped`). */
  wiped: boolean;
  /** The replies of all its attempts, lower case: what tells the point the call gave, also when a second call put its reply in order. */
  replyRefs: readonly string[];
  /** The seal and the instruction of the call's last attempt, each null where it is not known (`takeOlderEndGame`). */
  contractHash: string | null;
  contractId: string | null;
}>;

export function callCreditsOf(attempts: readonly RecordedAttempt[]): readonly CallCredit[] {
  const open = new Map<string, RecordedAttempt[]>();
  const credits: CallCredit[] = [];
  const creditOf = (segment: readonly RecordedAttempt[], answered: boolean): void => {
    const attemptIds = segment.flatMap((attempt) => attempt.charged === true && typeof attempt.attemptId === "string" ? [attempt.attemptId] : []);
    // A call whose saved reply our sweep took is kept even when nothing of it was charged: the call made again for it is the site's.
    const wiped = answered && segment.at(-1)?.replyWiped === true;
    if (attemptIds.length === 0 && !wiped) return;
    credits.push(Object.freeze({ callSiteKey: segment[0]!.callSiteKey, actorRef: segment[0]!.actorRef, answered,
      ledgerEntryRefs: Object.freeze(segment.map((attempt) => attempt.ledgerEntryRef)), attemptIds: Object.freeze(attemptIds), wiped,
      replyRefs: Object.freeze(segment.flatMap((attempt) => attempt.rawArtifactRef === null ? [] : [attempt.rawArtifactRef.toLowerCase()])),
      contractHash: segment.at(-1)?.contractHash ?? null, contractId: segment.at(-1)?.contractId ?? null }));
  };
  for (const attempt of attempts) {
    const site = JSON.stringify([attempt.callSiteKey, attempt.actorRef]);
    const segment = [...(open.get(site) ?? []), attempt];
    if (attempt.outcome !== "OK") {
      open.set(site, segment);
      continue;
    }
    open.delete(site);
    creditOf(segment, true);
  }
  for (const segment of open.values()) creditOf(segment, false);
  return Object.freeze(credits);
}

/** One attempt's share of a call's charge, and the rest of it. */
function splitCredit(credit: CallCredit, attempt: RecordedAttempt): readonly [CallCredit, CallCredit] {
  const part = (own: boolean): CallCredit => Object.freeze({ ...credit,
    ledgerEntryRefs: Object.freeze(credit.ledgerEntryRefs.filter((row) => (row === attempt.ledgerEntryRef) === own)),
    attemptIds: Object.freeze(credit.attemptIds.filter((id) => (id === attempt.attemptId) === own)),
    replyRefs: Object.freeze(credit.replyRefs.filter((reply) => (reply === attempt.rawArtifactRef?.toLowerCase()) === own)) });
  return [part(true), part(false)];
}

/**
 * How a recorded call answers a request whose prompt has `fingerprint`, or null when it does not. The answered gateway
 * call is the last `n` attempts (n: the OK attempt's place in its call), and the request must be that call's ORIGINAL
 * packet — its first attempt's prompt (a repair packet carries the rejected reply, so no fresh request matches one;
 * an earlier, failed call at the site may have asked something else). `answered` is the call's last reply to its
 * original packet when the OK attempt answered a repair; the repairs counted are those after the original packet was
 * last sent. A reply whose place in its call was not recorded is never replayed.
 *
 * A REFUSED row (the preview's provably unbilled refusal) holds no place: its one resend is sent at the same place in the
 * call, so the call's attempts are counted, and its start found, without it (a call resent after an unbilled refusal of
 * its follow-up is replayed, not bought again). A call with no REFUSED row is read exactly as before.
 * The skip assumes the resend is sent at the same place: the preview policy's whole-call resend after a refused first send,
 * and a routed call's follow-up resent inside its call (`followUpResend`); a call whose in-gateway loop goes on to attempt+1
 * after a REFUSED attempt (story calls) is not replayed (not reachable today: story calls run after the replay book closes).
 */
export function replayOf(call: RecordedCall, fingerprint: string): Replay | null {
  if (call.copy !== undefined) return copiedReplayOf(call, call.copy, fingerprint);
  const acceptedIndex = call.attempts.length - 1;
  const accepted = call.attempts[acceptedIndex];
  if (accepted === undefined || accepted.outcome !== "OK" || accepted.rawArtifactRef === null || accepted.artifact === null) return null;
  const place = accepted.artifact.attempt;
  const placed = call.attempts.flatMap((attempt, index) => attempt.outcome === "REFUSED" ? [] : [index]);
  if (place === null || !Number.isSafeInteger(place) || place < 1 || place > placed.length) return null;
  const start = placed[placed.length - place]!;
  if (call.attempts[start]!.promptFingerprint !== fingerprint) return null;
  const lastOriginal = call.attempts.findLastIndex((attempt, index) => index >= start && attempt.outcome !== "REFUSED"
    && attempt.promptFingerprint === fingerprint);
  const answered = lastOriginal === acceptedIndex ? null
    : call.attempts.slice(start, acceptedIndex).findLast((attempt) => attempt.outcome !== "REFUSED"
      && attempt.promptFingerprint === fingerprint && attempt.artifact !== null) ?? null;
  return Object.freeze({
    accepted: accepted as Replay["accepted"],
    answered,
    repairAttempts: call.attempts.slice(lastOriginal + 1).filter((attempt) => attempt.outcome !== "REFUSED").length
  });
}

/**
 * Where the call a structure-repair call answered began: its last try that was the first send of a gateway call (its reply's
 * place 1). That send always had a reply: a reply whose form was broken is what the copy was for.
 */
function copiedCallStartOf(call: RecordedCall): number {
  return call.attempts.findLastIndex((attempt) => attempt.outcome !== "REFUSED" && attempt.artifact?.attempt === 1);
}

/**
 * How a call the structure-repair call answered is replayed: the copy's reply is the call's answer, named after the try it
 * copied, exactly as the gateway named it. The request must be the call's original question (its first try's prompt). The
 * copied try is the one the copy's prompt names: a stored reply's name; else the latest try whose reply is the copied text.
 * When no reply is the copied text, it may be the merge of a short follow-up's answer into the first reply's object, which no
 * single reply holds, named after the follow-up's try (the latest with a reply, after the first): the gateway replays it only
 * when that merge, made again from the two replies, is the copied text. Null when none of these can be read: the call is made
 * again.
 */
function copiedReplayOf(call: RecordedCall, copy: RecordedAttempt, fingerprint: string | null): Replay | null {
  if (copy.artifact === null || copy.rawArtifactRef === null) return null;
  const start = copiedCallStartOf(call);
  if (start < 0 || call.attempts[start]!.promptFingerprint !== fingerprint) return null;
  const tries = call.attempts.slice(start).filter((attempt): attempt is Replay["accepted"] =>
    attempt.rawArtifactRef !== null && attempt.artifact !== null);
  const copied = copy.copiedReply ?? null;
  if (copied === null) return null;
  const storedId = webReplyTextIdOf(copied);
  const contentOf = (attempt: Replay["accepted"]): string | null =>
    readRecordedProviderReply(attempt.artifact.rawText, attempt.artifact.provider).content;
  let accepted: Replay["accepted"] | undefined;
  let text: string | null = copied;
  let mergedInto: Replay["accepted"] | null = null;
  if (storedId !== null) {
    accepted = tries.find((attempt) => attempt.rawArtifactRef.toLowerCase() === storedId.toLowerCase());
    text = accepted === undefined ? null : contentOf(accepted);
  } else {
    accepted = tries.findLast((attempt) => contentOf(attempt) === copied);
    const first = tries[0];
    if (accepted === undefined && first !== undefined && first === call.attempts[start] && tries.length > 1) {
      accepted = tries.at(-1);
      mergedInto = first;
    }
  }
  if (accepted === undefined || text === null) return null;
  return Object.freeze({
    accepted,
    answered: null,
    // The copy, and the follow-ups sent before it.
    repairAttempts: call.attempts.slice(start + 1).filter((attempt) => attempt.outcome !== "REFUSED").length + 1,
    copy: copy as RecordedAttempt & { readonly artifact: RecordedArtifact },
    copied: Object.freeze({ text, mergedInto })
  });
}

/**
 * THE HAND-OVER RULE (plan 2026-10-31 decision 12; owner Q6: "keep whatever the AI 'found' until that point"). A debate
 * paused at the month wall can continue in a newer release, whose sealed wording may differ. Its copy walks the debate
 * from the start as any reclaim does, and each recorded answer falls in one of three cases:
 *  - THE SAME BYTES: replayed, as always.
 *  - OTHER BYTES UNDER ANOTHER CONTRACT HASH (the record's `contract_hash` is not the request's, so a release moved the
 *    wording): the answer STANDS as recorded, never asked or paid again. The rest of the debate runs under the new wording.
 *  - OTHER BYTES UNDER THE SAME HASH: not an answer to this question; the call is made, as always. So a debate that never
 *    crossed an upload behaves byte for byte as before.
 * WHICH STEPS MAY MIX: finished steps and later steps may stand under different wording. One STEP never does. A step is the
 * AIs asked the same thing and then weighed together: a panel grading one point, the opening positions, readers 2 and 3 of
 * one path. `openStep` names its members before they are asked. Unless every member has an answer under the older wording
 * and none has one under this wording, none of its older answers stands: where the words really changed, the whole step is
 * asked again under the new ones. Where they did not, the same bytes replay and nothing is bought. A call that opens no step
 * is a step of its own: its one recorded answer is the whole of it.
 */
export type ReplayStepMember = Readonly<{ callSiteKey: string; providerRef: string }>;

/** What a recorded answer is to this request; `stood` when it answers another release's wording. */
export type TakenReplay = Replay & Readonly<{ stood: boolean; step: string | null }>;

/**
 * A request as the book compares it: its site, its member, its prompt's fingerprint and the release it is asked under. `notebookHash`: an
 * `end-game.` request's own, read from its packet as the record would hold it.
 */
export type ReplayRequest = Readonly<{ callSiteKey: string; providerRef: string; fingerprint: string; contractHash?: string; notebookHash?: string | null }>;

/** What this copy's final answer is asked under: its seal, and the notebook its calls hold (`notebookHashOf`; null: it cannot be read). */
export type EndGameNow = Readonly<{ contractHash: string; notebookHash: string | null }>;

export interface ReplayBook {
  /** The recorded calls not replayed yet. */
  readonly pending: number;
  /** How many answers stood under another release's wording (a count for the run's one journal line). */
  readonly stood: number;
  /** The step named by `members` is about to be asked under `contractHash` (see THE HAND-OVER RULE). */
  openStep(members: readonly ReplayStepMember[], contractHash: string): void;
  /**
   * A stood answer that this release cannot read (`gateway`): the step's older answers no longer stand. True when no other
   * member of the step had stood yet, so the step can still be asked again whole; false when asking again would mix it.
   */
  refuseStanding(callSiteKey: string): boolean;
  /** How many nodes earlier copies of the run saved (set aside at claim). */
  readonly earlierNodes: number;
  /**
   * This copy saved `nodeId` from the author reply `provenanceRef`: the earliest copy's node with the same reply is the
   * same node (`siteNodeId`).
   */
  adopt(nodeId: string, provenanceRef: string): void;
  /**
   * The node id a call site names for `nodeId` (`JUDGE:review:<node>`): the EARLIEST copy's id for a node an earlier
   * copy saved from the same reply, so the review site is the same site on every copy — the same key in the ledger,
   * the same reviewer rotation (`seatRotationOffset`), the same recorded answer; `nodeId` itself otherwise (a first
   * claim, a new node).
   */
  siteNodeId(nodeId: string): string;
  /**
   * The other way round: the node of THIS copy (`adopt`) that an earlier copy, any of them, saved as `nodeId` from the same reply; `nodeId`
   * itself otherwise. What an earlier copy stored names the points by its own ids.
   */
  nodeIdHere(nodeId: string): string;
  /** The recorded answer to this request, consumed, or null. `contractHash`: what the request is asked under. */
  take(request: ReplayRequest): TakenReplay | null;
  /** Whether `take` would hand out an answer to this request now; nothing is taken, counted or settled by asking. */
  holds(request: ReplayRequest): boolean;
  /**
   * This copy is asking the call at `callSiteKey` anew, of the AI `providerRef` (no recorded answer was taken for it). A checker's recorded
   * answer of the same round may then no longer stand under another release's wording: it judged a draft this copy did not keep
   * (`checkedSitesOf`). Nor may a single grade of a point whose place was asked anew: it graded another point. And once a call of the final
   * answer was asked anew, no older `end-game.` answer stands any more, but for an attack while no writing was asked anew.
   */
  askedAnew?(callSiteKey: string, providerRef?: string): void;
  /**
   * The words this debate's rounds were asked in (`recordedWordsOf`), fixed when the book is made and emptied by `close()`, like the rest of
   * the debate's content.
   */
  readonly recordedWords: readonly RecordedWords[];
  /**
   * R22 (owner ruling 2026-10-30, "Yes, use the spare debater"): the routes whose recorded answer at a site `matches`
   * accepts is still to be replayed, in record order, each once. The runner reads it for a position an earlier copy
   * handed to a spare debater, so the copy hands it over again before any call (`shapeSpareThatAnswered`). `matches` is also told the
   * contract the answered call was asked under, null where it is not known (`RecordedAttempt.contractId`). With `endGameNow`, an `end-game.`
   * answer of another seal that may not stand (THE FINAL ANSWER, `answerTo`) is passed over: what is not handed back steers nothing.
   */
  answeredBy(matches: (callSiteKey: string, contractId: string | null) => boolean, endGameNow?: EndGameNow): readonly string[];
  /**
   * The writing of the final answer at one of `siteKeys` was answered (bought, or read back under this seal), and the older ones there could
   * not stand: every charge still open at these names, each with its structure repair, of an end game's call of another seal, by any AI,
   * answered or not, settled now: the site takes them over. A call whose instruction cannot be read counts as one. Null: there is none, or an
   * older writing there stands. This copy's own calls are never among them: a charge on this list is an earlier copy's.
   */
  takeOlderEndGame?(siteKeys: readonly string[], now: EndGameNow): readonly string[] | null;
  /** Nothing is replayed any more and the recorded content is dropped (the run's content lease is over). */
  close(): void;
  /** V4 start step, Task 57f: how many calls earlier copies paid for are not settled yet (neither replayed nor taken over by the site). */
  readonly redoCredits?: number;
  /** Task 57f: the replay was handed back: its call is the person's one purchase, nothing of it goes to the site. */
  settleReplay?(replay: TakenReplay): void;
  /**
   * Task 57f: this copy bought `request` (answered) and an earlier copy paid for a call at the same site and member that is not handed back:
   * the earlier call's charged attempt ids, settled now (the site takes them over), or null. `spoiled`: a replay taken for this request whose
   * recorded content could not be read (that call is the one bought again). Review (wave 16): with them, every earlier copy's charged
   * attempts at the same call (any seat, any member) that never got an answer. And what the answer bought now stands in the place of, so the
   * person pays for one: see WHAT GOES WITH A CALL BOUGHT AGAIN (`createReplayBook`). `failedTriesStay` (a dig's path level): answered calls
   * alone, a call that never got an answer stays charged. And, of an end game's turn with two older writings, every older answer at the same
   * call that may be of either (`ofEitherWriting`), by any AI and at the backup's name too.
   */
  takeRedo?(request: Readonly<{ callSiteKey: string; providerRef: string; contractHash?: string }>, spoiled: TakenReplay | null,
    failedTriesStay?: boolean): readonly string[] | null;
  /**
   * This copy finished and stored the step whose calls stand at the places `at` accepts (`placeOf`): the attempt ids of every charge still
   * open there, answered or not, by any AI, with its structure repairs, settled now (the site takes them over), or null. What is open then was
   * not handed back, so the stored step holds nothing of it. Never asked at a stop: the next copy may still read those answers.
   */
  takeOpenAt?(at: (place: string) => boolean): readonly string[] | null;
  /**
   * This copy made `request` again (answered) and an earlier copy's answer at the same call was a reader's saved reply our own passage sweep
   * took (`CallCredit.wiped`): that earlier call is settled now, as the person's one purchase (nothing of it is waived), and true is returned:
   * the call made now is the site's. Looked up at the same site and member first, then at the same call by any member (another AI answering
   * in the place of one that is out now). Once a call is known so, every later ask of it in this copy (by seat base: a backup after a
   * failure, the seat's runner-up) is the site's too. False for every other call. Asked before the call is sent.
   */
  takeWiped?(request: Readonly<{ callSiteKey: string; providerRef: string }>): boolean;
  /** Every attempt id the run's record held when this book was read: an attempt at a call site that is not among them is this copy's. */
  readonly heldAttemptIds?: readonly string[];
  /** Whether this copy is making any call again because the sweep took its answer (`takeWiped`): its later asks are looked up too. */
  readonly repeating?: boolean;
  /** How many sends of this run that got no answer this copy may still send again byte for byte (each once). */
  readonly lostSends?: number;
  /** The newest such send whose prompt has `fingerprint`, taken now (never again), or null. */
  takeLostSend?(fingerprint: string): LostSend | null;
  /**
   * A call of this copy failed after its attempt's ledger row `ledgerEntryRef` was written: when that attempt was sent and
   * got no answer, it becomes a lost send. Never throws: a send that cannot be read is simply not sent again.
   */
  noteFailedSend?(ledgerEntryRef: string): Promise<void>;
}

/**
 * A path's grouped scoring call by its name (stage 2, Task 28c): asked whole, today's name; a part of a group too much for one call, that name
 * and the part's number, the first one too, so that no part reads the scores another call gave.
 */
export function panelPathCallSiteKey(pathRef: string, providerRef: string, part?: number): string {
  return `PANEL:path:${pathRef}:${providerRef}${part === undefined ? "" : `:part${String(part)}`}`;
}

/**
 * The family a call belongs to for reading a path again: reader 1's batches of one path (`WEB:read1:<path>:<batch>`) are one family,
 * `WEB:read1:<path>`, since how many batches a reading takes follows from its pages; every other call is its own (its seat base).
 */
export function callFamilyOf(callSiteKey: string): string {
  const batch = /^(WEB:read1:\d+):\d+$/u.exec(callSiteKey);
  return batch === null ? seatBaseCallSiteKey(callSiteKey) : batch[1]!;
}

/**
 * The place a call stands at, whichever AI answers there: its site without the seat, a backup checker's ending and the structure repair's
 * prefix; for a panel's grades also without the part of a group (`:part<n>`) and the AI's own name.
 */
export function placeOf(callSiteKey: string, providerRef: string): string {
  const site = seatBaseCallSiteKey(callSiteKey.startsWith(STRUCTURE_REPAIR_KEY_PREFIX) ? callSiteKey.slice(STRUCTURE_REPAIR_KEY_PREFIX.length) : callSiteKey)
    .replace(/:BACKUP$/u, "");
  if (!site.startsWith("PANEL:")) return site;
  const [group, ending] = [site.replace(GRADES_PART, ""), `:${providerRef}`];
  return `PANEL:${gradedPlaceOf((group.endsWith(ending) ? group.slice(0, -ending.length) : group).slice("PANEL:".length))}`;
}
const GRADES_PART = /:part\d+$/u;
/** The first position's panel is asked at `PANEL:root`, the position itself at `JUDGE`; every other panel bears its point's own place. */
const gradedPlaceOf = (named: string): string => named === "root" ? "JUDGE" : named;
/** The places a point is argued at; a review is no such place. */
const ARGUING_PLACE = /^JUDGE(?::(?!review:)|$)/u;
/**
 * The places where one AI answers at a time: a path's answer, its check, a point's investigation, a question for the paths' gaps, an attacker's
 * seat, each of a leftover's two calls. And every other check of a written text, by its name (`checkedSitesOf`): its planned checker or a backup, never both.
 */
const ONE_ANSWER_PLACE = /^(?:PATH_OUTCOME:(?:WRITER|CHECKER):|VERDICT:investigate:|MAP:gap-paths:|ENDGAME:ATTACK:|LEFTOVER:)/u;
/** The writings of a debate's final answer, the first and after a dig. */
const FINAL_WRITING = /^(?:COMPOSER:SYNTHESIZER:|ANSWER_UPDATE:ANSWER(?:_ASKED)?:)/u;
/** The point a review is of, lower case (`JUDGE:review:<point>`, a later catch-up's `JUDGE:review:catch-up:<visit>:<point>`), or null. */
const reviewedPointOf = (place: string): string | null => /^JUDGE:review:(?:catch-up:[^:]+:)?([^:]+)$/u.exec(place)?.[1]?.toLowerCase() ?? null;

/** A site's place on a member's site: the site itself, or the site with a seat or a route after it. */
const onSite = (callSiteKey: string, member: string): boolean => callSiteKey === member || callSiteKey.startsWith(`${member}:`);

/**
 * AN ANSWER NAMED BY ITS PLACE. A path's own answer and its check, a path's grouped grades, an investigation and a leftover's two calls are
 * asked under a name that says only where they stand, never what they read. Such an answer is handed back for the same bytes alone, whatever
 * release it was asked under: beside other points it would be a grade, a "satisfied" or an "I agree", of something nobody read.
 */
export function standsOnlyForItsBytes(callSiteKey: string): boolean {
  return /^(?:PATH_OUTCOME:|PANEL:path:|VERDICT:investigate:|LEFTOVER:)/u.test(callSiteKey);
}

/**
 * The writer sites whose draft a checker's call at `callSiteKey` judges, in the same round: a rewrite's or a climb's `…:CHECKER:<n>` (a
 * backup checker's too) checks `…:WRITER:<n>`; a path's answer's `PATH_OUTCOME:CHECKER:<path>:<n>` checks `PATH_OUTCOME:WRITER:<path>:<n>`; a
 * report's or an update's `…:ANSWER_CHECK:<n>` checks `…:ANSWER:<n>` and `…:ANSWER_ASKED:<n>`, and `…:STORY_CHECK:<n>` checks `…:STORY:<n>`;
 * the main answer's `POST_COMPOSE_R9:EVALUATOR:<n>` checks `COMPOSER:SYNTHESIZER:INITIAL:<n>` and `…:RETRY:<n>`. None for any other site.
 */
export function checkedSitesOf(callSiteKey: string): readonly string[] {
  const outcome = /^PATH_OUTCOME:CHECKER:(\d+:\d+)(?::BACKUP)?$/u.exec(callSiteKey);
  if (outcome !== null) return [`PATH_OUTCOME:WRITER:${outcome[1]}`];
  const main = /^POST_COMPOSE_R9:EVALUATOR:(\d+)(?::BACKUP)?$/u.exec(callSiteKey);
  if (main !== null) return [`COMPOSER:SYNTHESIZER:INITIAL:${main[1]}`, `COMPOSER:SYNTHESIZER:RETRY:${main[1]}`];
  const checker = /^(.+):CHECKER:(\d+)(?::BACKUP)?$/u.exec(callSiteKey);
  if (checker !== null) return [`${checker[1]}:WRITER:${checker[2]}`];
  const answer = /^(.+):ANSWER_CHECK:(\d+)(?::BACKUP)?$/u.exec(callSiteKey);
  if (answer !== null) return [`${answer[1]}:ANSWER:${answer[2]}`, `${answer[1]}:ANSWER_ASKED:${answer[2]}`];
  const story = /^(.+):STORY_CHECK:(\d+)(?::BACKUP)?$/u.exec(callSiteKey);
  return story === null ? [] : [`${story[1]}:STORY:${story[2]}`];
}

/**
 * The turn of the final answer an end game's call at `callSiteKey` belongs to (`endGameCallSiteKey`: four rounds a turn; `endGameAttackKey`: three
 * attacks), or the one answer after a dig. Null for any other site.
 */
export function endGameTurnAt(callSiteKey: string): string | null {
  const round = /^(?:COMPOSER:SYNTHESIZER:(?:INITIAL|RETRY)|POST_COMPOSE_R9:EVALUATOR):(\d+)(?::BACKUP)?$/u.exec(callSiteKey);
  if (round !== null) return `answer:${String(Math.floor((Number(round[1]) - 1) / 4))}`;
  const attack = /^ENDGAME:ATTACK:(\d+)$/u.exec(callSiteKey);
  if (attack !== null) return `answer:${String(Math.floor((Number(attack[1]) - 1) / 3))}`;
  return callSiteKey.startsWith("ANSWER_UPDATE:") ? "dig" : null;
}
/** Whether a call of the final answer is an end game's first writing; one at a writer's place whose instruction cannot be read counts as one. */
const isEndGameWriting = (callSiteKey: string, contractId: string | null | undefined): boolean =>
  /^(?:COMPOSER:|ANSWER_UPDATE:ANSWER:)/u.test(callSiteKey) && (contractId == null || contractId.startsWith("end-game.write."));

/** The fingerprint of the packet a recorded call first sent: what `replayOf` needs to read that call as it was answered. */
function originalFingerprintOf(call: RecordedCall): string | null {
  if (call.copy !== undefined) return call.attempts[copiedCallStartOf(call)]?.promptFingerprint ?? null;
  const accepted = call.attempts[call.attempts.length - 1];
  const place = accepted?.artifact?.attempt;
  if (place === null || place === undefined) return null;
  const placed = call.attempts.filter((attempt) => attempt.outcome !== "REFUSED");
  return placed[placed.length - place]?.promptFingerprint ?? null;
}

export const EMPTY_REPLAY_BOOK: ReplayBook = createReplayBook({ calls: [], earlierNodes: [] });

/** A book over the recorded calls; each is replayed at most once, the earliest match first. */
export function createReplayBook(input: Readonly<{
  calls: readonly RecordedCall[];
  /** Every node earlier copies saved, in save order. */
  earlierNodes: readonly Readonly<{ nodeId: string; provenanceRef: string | null }>[];
  /** The run, for the one content-free line when answers stood under another release's wording. */
  runId?: string;
  /** V4 start step, Task 57f: what earlier copies paid for, call by call (`callCreditsOf`); absent, none. */
  credits?: readonly CallCredit[];
  /** The reader of one failed attempt as a lost send (`noteFailedSend`), or null when it is none; absent, none is kept. */
  readLostSend?: (ledgerEntryRef: string) => Promise<LostSend | null>;
  /** The lost sends found at claim, the oldest first (`readLostSendRows`: an earlier copy's, its runner dead); absent, none. */
  lostSends?: readonly LostSend[];
  /** Every attempt id the record held when the book was read (`ReplayBook.heldAttemptIds`); absent, none. */
  heldAttemptIds?: readonly string[];
  /** The words the debate's rounds were asked in (`recordedWordsOf`); absent, none. */
  recordedWords?: readonly RecordedWords[];
}>): ReplayBook {
  const pending = [...input.calls];
  const credits = [...(input.credits ?? [])];
  /** This copy's lost sends not sent again yet (oldest first), and every attempt already taken or known. */
  const lost: LostSend[] = [...(input.lostSends ?? [])];
  const seenLost = new Set<string>(lost.map((send) => send.attemptId));
  /** The credit of a recorded call (its answer's ledger row is one of the credit's). */
  const creditIndexOf = (replay: TakenReplay): number => credits.findIndex((credit) => credit.ledgerEntryRefs.includes(replay.accepted.ledgerEntryRef));
  /** The tries whose reply the structure repair of that ledger row put in order; none for any other row. */
  const copiedTriesOf = (row: string): readonly RecordedAttempt[] => {
    const call = input.calls.find((recorded) => recorded.copy?.ledgerEntryRef === row);
    const replay = call?.copy === undefined ? null : copiedReplayOf(call, call.copy, call.attempts[copiedCallStartOf(call)]?.promptFingerprint ?? null);
    return replay === null ? [] : [replay.accepted, ...(replay.copied?.mergedInto ? [replay.copied.mergedInto] : [])];
  };
  /** The AIs this copy asked anew, by place; the replies of the points it took over; the groups whose recorded grades are of other points. */
  const askedAnewAt = new Set<string>();
  const askedOf = (place: string, providerRef: string): string => JSON.stringify([place, providerRef]);
  const takenOver = new Set<string>();
  const otherPoints = new Set<string>();
  /** The points an earlier copy saved from a call's replies and this one did not take over. */
  const lostPointsOf = (credit: CallCredit): readonly string[] => input.earlierNodes.flatMap(({ nodeId, provenanceRef }) => {
    const reply = provenanceRef?.toLowerCase();
    return reply !== undefined && !takenOver.has(reply) && credit.replyRefs.includes(reply) ? [nodeId.toLowerCase()] : [];
  });
  /**
   * WHAT GOES WITH A CALL BOUGHT AGAIN (stage 1's repairs, Task 15): `request` was bought and answered, `taken` holds the earlier charges it
   * replaces by name, and what is added here stood for the same thing under another name or by another AI. Only open charges are looked at:
   * what was handed back is settled, so a debate that lost no answer gives nothing back. In order:
   *  - an AI this copy asked at that place too and that gave nothing: its older answer;
   *  - at an arguing place, any AI's older answer that gave a point this copy did not take over; where one AI answers at a time, every older one;
   *  - a path's grouped grades: the same AI's in all their parts; every AI's once the group's recorded grades proved to be of other points;
   *  - a final answer written anew: every call of the end game before it; a path's answer written anew: every answer and check of that path;
   *    a leftover's first call made anew: every reply to that leftover;
   *  - the reviews and single grades of each point so lost, by any AI;
   *  - the structure repairs of all of these and of the call itself, each with the reply it copied (also where failed tries stay).
   */
  const takeWhatGoesWith = (request: Readonly<{ callSiteKey: string; providerRef: string }>, taken: CallCredit[], failedTriesStay: boolean): void => {
    const take = (goes: (credit: CallCredit, place: string) => boolean): void => {
      for (let at = credits.length - 1; at >= 0; at -= 1) {
        const credit = credits[at]!;
        if (!credit.wiped && (credit.answered || !failedTriesStay) && goes(credit, placeOf(credit.callSiteKey, credit.actorRef))) taken.unshift(...credits.splice(at, 1));
      }
    };
    const repairedOf = (credit: CallCredit): string | null => credit.callSiteKey.startsWith(STRUCTURE_REPAIR_KEY_PREFIX)
      ? seatBaseCallSiteKey(credit.callSiteKey.slice(STRUCTURE_REPAIR_KEY_PREFIX.length)) : null;
    const here = placeOf(request.callSiteKey, request.providerRef);
    const grouped = here.startsWith("PANEL:path:");
    take((credit, place) => {
      if (place !== here || repairedOf(credit) !== null) return false;
      const own = credit.actorRef === request.providerRef;
      return ONE_ANSWER_PLACE.test(here) || checkedSitesOf(here).length > 0
        // The same AI at the very same name: one call for one, taken by its name already.
        || (credit.callSiteKey !== request.callSiteKey || !own) && askedAnewAt.has(askedOf(here, credit.actorRef))
        || ARGUING_PLACE.test(here) && lostPointsOf(credit).length > 0
        || grouped && (own || credit.answered && otherPoints.has(here));
    });
    if (FINAL_WRITING.test(here)) take((credit) => credit.contractId !== null && END_GAME_CONTRACT.test(credit.contractId));
    const path = /^PATH_OUTCOME:WRITER:(\d+):/u.exec(here)?.[1];
    if (path !== undefined) take((_credit, place) => /^PATH_OUTCOME:(?:WRITER|CHECKER):(\d+):/u.exec(place)?.[1] === path);
    const leftover = /^LEFTOVER:ATTACK:(\d+)$/u.exec(here)?.[1];
    if (leftover !== undefined) take((_credit, place) => place === `LEFTOVER:REPLY:${leftover}`);
    const lost = new Set(taken.flatMap(lostPointsOf));
    if (lost.size > 0) take((_credit, place) => place === `PANEL:${here}` || lost.has(reviewedPointOf(place) ?? ""));
    const names = new Set([request, ...taken].map((call) => seatBaseCallSiteKey(call.callSiteKey)));
    take((credit) => names.has(repairedOf(credit) ?? ""));
    // A repair's answer is the reply it copied, put in order: that writing is no failed try and goes with it, alone out of its call's tries.
    for (const row of new Set(taken.flatMap((credit) => credit.ledgerEntryRefs))) {
      for (const copied of copiedTriesOf(row)) {
        const at = credits.findIndex((credit) => credit.ledgerEntryRefs.includes(copied.ledgerEntryRef));
        if (at < 0) continue;
        const [own, others] = splitCredit(credits[at]!, copied);
        credits.splice(at, 1, ...(others.attemptIds.length > 0 || others.wiped ? [others] : []));
        taken.unshift(own);
      }
    }
  };
  /** What was given back is not received as well: the recorded answers of the charges just taken leave the book, and are asked anew if needed. */
  const dropAnswersOf = (taken: readonly CallCredit[]): void => {
    const rows = new Set(taken.flatMap((credit) => credit.ledgerEntryRefs));
    for (let at = pending.length - 1; at >= 0; at -= 1) {
      if (pending[at]!.attempts.some((attempt) => rows.has(attempt.ledgerEntryRef))) pending.splice(at, 1);
    }
  };
  /** The calls (by seat base) this copy is making again because the sweep took their answers: every ask of them is the site's. */
  const repeatedSites = new Set<string>();
  /** The call families (`callFamilyOf`) an earlier copy's answer was taken from: a new batch in one of them is a redo too. */
  const wipedFamilies = new Set(credits.filter((credit) => credit.wiped).map((credit) => callFamilyOf(credit.callSiteKey)));
  const earliestByReply = new Map<string, string>();
  const replyOfEarlier = new Map<string, string>();
  for (const node of input.earlierNodes) {
    if (node.provenanceRef === null) continue;
    const reply = node.provenanceRef.toLowerCase();
    if (!earliestByReply.has(reply)) earliestByReply.set(reply, node.nodeId.toLowerCase());
    replyOfEarlier.set(node.nodeId.toLowerCase(), reply);
  }
  const earlierNodes = input.earlierNodes.length;
  const siteNode = new Map<string, string>();
  const nodeByReply = new Map<string, string>();
  const barred: string[] = [];
  /** Each opened step's member sites, and which of them have stood. */
  const steps: Array<Readonly<{ sites: readonly string[]; stood: Set<string> }>> = [];
  /** The sites this copy asked anew, without their seat: a checker's older answer of the same round no longer stands for the new draft. */
  const askedAnew = new Set<string>();
  let recordedWords: readonly RecordedWords[] = Object.freeze([...(input.recordedWords ?? [])]);
  /**
   * A call of the final answer was asked anew: by this copy, or, seen when this copy reads the answer back, by an earlier copy under this
   * very seal. From then on no older `end-game.` answer stands: it speaks of a writing ("line L4") that is another one now, or of what a
   * check or an attack found, which is something else now. An attack read the writing alone, so it falls only with a writing
   * (`finalWritingAskedAnew`): beside a check asked anew it stands, and nobody buys or pays an attack on that writing twice.
   */
  let finalAnswerAskedAnew = false;
  let finalWritingAskedAnew = false;
  const finalCallAskedAnew = (callSiteKey: string): void => {
    finalAnswerAskedAnew = true;
    if (!ANSWER_READING_KEYS.test(callSiteKey)) finalWritingAskedAnew = true;
  };
  /** The sites (by seat base) of the final answer whose answer of ANOTHER seal was handed back; and, till it is, by its ledger row. */
  const olderKept = new Set<string>();
  const olderTaken = new Map<string, string>();
  let stood = 0;
  const hashOf = (call: RecordedCall): string | undefined => call.attempts[call.attempts.length - 1]?.contractHash;
  /** Whether a recorded call belongs to an end game. `unread`: what a call whose instruction cannot be read counts as. */
  const ofEndGame = (contractId: string | null | undefined, unread: boolean): boolean => contractId == null ? unread : END_GAME_CONTRACT.test(contractId);
  /**
   * THE FINAL ANSWER: whether an `end-game.` answer of ANOTHER seal may stand for other words now. Only beside the very same notebook, since
   * its entries' names (N9) and a reply's words about them belong together: both notebooks are read and equal, a missing one on either side is
   * another one. And only while no call of the final answer was asked anew; for an attack, no writing of it.
   */
  const olderEndGameStands = (callSiteKey: string, notebookHash: string | null | undefined, nowHash: string | null | undefined): boolean =>
    !(ATTACK_KEYS.test(callSiteKey) ? finalWritingAskedAnew : finalAnswerAskedAnew) && typeof notebookHash === "string" && notebookHash === nowHash;
  /** Every recorded writing of an end game: its turn and its seal, nothing of what it says. */
  const writings = input.calls.flatMap((call) => isEndGameWriting(call.callSiteKey, call.attempts.at(-1)?.contractId)
    ? [Object.freeze({ turn: endGameTurnAt(call.callSiteKey), contractHash: hashOf(call) })] : []);
  /**
   * TWO OLDER WRITINGS IN ONE TURN: whether an `end-game.` answer of another seal than `nowHash` may speak of either. Two AIs wrote there (one was
   * away for a while), and a check's name does not say whose answer it read: beside the other one an answer would pass for checked that nobody
   * read. So of such a turn only a writing stands; its check, its attacks and its repair are asked anew, and the site takes the older ones.
   */
  const ofEitherWriting = (callSiteKey: string, contractId: string | null | undefined, nowHash: string | undefined): boolean =>
    !isEndGameWriting(callSiteKey, contractId)
    && writings.filter(({ turn, contractHash }) => turn === endGameTurnAt(callSiteKey) && contractHash !== nowHash).length > 1;
  const stepOf = (callSiteKey: string) => steps.find((step) => step.sites.some((site) => onSite(callSiteKey, site)));
  const seatlessAskedAnew = (sites: readonly string[]): boolean => sites.some((site) => askedAnew.has(seatBaseCallSiteKey(site)));
  /** The place a single grade was given at: `PANEL:<place>:<AI>`, the AI being the one asked; none for any other call. */
  const gradedSitesOf = (request: ReplayRequest): readonly string[] => {
    const [site, ending] = [seatBaseCallSiteKey(request.callSiteKey), `:${request.providerRef}`];
    return site.startsWith("PANEL:") && site.endsWith(ending) ? [gradedPlaceOf(site.slice("PANEL:".length, -ending.length))] : [];
  };
  /** The same AI at the very same name. Which older end game's answer may stand is asked where it matters (THE FINAL ANSWER). */
  const countsFor = (call: RecordedCall, request: ReplayRequest): boolean => call.actorRef === request.providerRef
    && call.callSiteKey === request.callSiteKey;
  /** The recorded call that answers `request`, by its place in `pending`, or null; nothing changes. */
  const answerTo = (request: ReplayRequest): Readonly<{ index: number; replay: Replay; stood: boolean }> | null => {
    for (const [index, call] of pending.entries()) {
      if (!countsFor(call, request)) continue;
      const replay = replayOf(call, request.fingerprint);
      if (replay !== null) return { index, replay, stood: false };
    }
    // No answer to these bytes. The newest answer here under another release's wording stands, unless its step cannot, or unless it is a
    // checker's whose writer of the same round this copy asked anew: that verdict judged a draft that is not the one now being checked.
    if (request.contractHash === undefined || barred.some((site) => onSite(request.callSiteKey, site))) return null;
    if (standsOnlyForItsBytes(request.callSiteKey)) return null;
    if (seatlessAskedAnew(checkedSitesOf(seatBaseCallSiteKey(request.callSiteKey))) || seatlessAskedAnew(gradedSitesOf(request))) return null;
    for (let index = pending.length - 1; index >= 0; index -= 1) {
      const call = pending[index]!;
      if (!countsFor(call, request)) continue;
      const hash = hashOf(call);
      if (hash === undefined || hash === request.contractHash) continue;
      const last = call.attempts.at(-1);
      // An ordinary answer's call at the same name keeps the rule above; asked for an end game, one whose instruction cannot be read does not.
      if (ofEndGame(last?.contractId, request.notebookHash !== undefined) && (!olderEndGameStands(call.callSiteKey, last?.notebookHash, request.notebookHash)
        || ofEitherWriting(call.callSiteKey, last?.contractId, request.contractHash))) continue;
      const original = originalFingerprintOf(call);
      const replay = original === null ? null : replayOf(call, original);
      if (replay !== null) return { index, replay, stood: true };
    }
    return null;
  };
  return {
    get pending() { return pending.length; },
    get stood() { return stood; },
    get redoCredits() { return credits.length; },
    get lostSends() { return lost.length; },
    heldAttemptIds: Object.freeze([...(input.heldAttemptIds ?? [])]),
    get repeating() { return repeatedSites.size > 0; },
    takeWiped(request) {
      const base = seatBaseCallSiteKey(request.callSiteKey);
      // A reader-1 batch no earlier copy asked (the pages changed, or one did not come back) is part of reading the path again.
      if (!repeatedSites.has(base) && wipedFamilies.has(callFamilyOf(request.callSiteKey))) repeatedSites.add(base);
      let index = credits.findIndex((credit) => credit.wiped && credit.callSiteKey === request.callSiteKey && credit.actorRef === request.providerRef);
      if (index < 0) index = credits.findIndex((credit) => credit.wiped && seatBaseCallSiteKey(credit.callSiteKey) === base);
      if (index >= 0) {
        credits.splice(index, 1);
        repeatedSites.add(base);
        return true;
      }
      // The same call asked again in this copy (another AI in the place of one that failed, the seat's runner-up) is made again too.
      return repeatedSites.has(base);
    },
    takeLostSend(fingerprint) {
      const index = lost.findLastIndex((send) => send.fingerprint === fingerprint);
      return index < 0 ? null : lost.splice(index, 1)[0]!;
    },
    async noteFailedSend(ledgerEntryRef) {
      if (input.readLostSend === undefined) return;
      try {
        const send = await input.readLostSend(ledgerEntryRef);
        if (send === null || seenLost.has(send.attemptId)) return;
        seenLost.add(send.attemptId);
        lost.push(send);
      } catch {
        // Not read: that send is simply not sent again.
      }
    },
    get recordedWords() { return recordedWords; },
    settleReplay(replay) {
      const older = olderTaken.get(replay.accepted.ledgerEntryRef);
      if (older !== undefined) olderKept.add(older);
      const index = creditIndexOf(replay);
      if (index >= 0) credits.splice(index, 1);
      // The structure repair that answered it is part of the answer handed back.
      const repair = replay.copy === undefined ? -1 : credits.findIndex((credit) => credit.ledgerEntryRefs.includes(replay.copy!.ledgerEntryRef));
      if (repair >= 0) credits.splice(repair, 1);
    },
    takeRedo(request, spoiled, failedTriesStay = false) {
      let index = spoiled === null ? -1 : creditIndexOf(spoiled);
      if (index < 0) {
        const atSite = (credit: CallCredit) => credit.callSiteKey === request.callSiteKey && credit.actorRef === request.providerRef;
        // A call that never got an answer first, then one whose answer no longer answers this request.
        index = failedTriesStay ? -1 : credits.findIndex((credit) => atSite(credit) && !credit.answered);
        if (index < 0) index = credits.findIndex((credit) => atSite(credit) && (credit.answered || !failedTriesStay));
      }
      const taken = index < 0 ? [] : credits.splice(index, 1);
      // Independent review (wave 16): the call is answered now, so what earlier copies were charged at it and never got answered is the
      // site's too when another member or the seat's runner-up answers it (a member out on the stopped copies, out again now): the same call
      // at any seat (`seatBaseCallSiteKey`), by any member. An earlier copy's ANSWERED call of another member is taken only by the rules after it.
      const base = seatBaseCallSiteKey(request.callSiteKey);
      const withoutBackup = (site: string): string => site.replace(/:BACKUP$/u, "");
      /** An older answer to this very call that could not stand, since its turn holds two older writings. */
      const ofEither = (credit: CallCredit): boolean => request.contractHash !== undefined && credit.contractHash !== request.contractHash
        && withoutBackup(credit.callSiteKey) === withoutBackup(request.callSiteKey) && ofEndGame(credit.contractId, false)
        && ofEitherWriting(credit.callSiteKey, credit.contractId, request.contractHash);
      for (let at = credits.length - 1; at >= 0; at -= 1) {
        const credit = credits[at]!;
        if ((credit.answered || failedTriesStay || seatBaseCallSiteKey(credit.callSiteKey) !== base) && !ofEither(credit)) continue;
        taken.unshift(...credits.splice(at, 1));
      }
      takeWhatGoesWith(request, taken, failedTriesStay);
      dropAnswersOf(taken);
      const attemptIds = taken.flatMap((credit) => credit.attemptIds);
      return attemptIds.length === 0 ? null : Object.freeze(attemptIds);
    },
    takeOlderEndGame(siteKeys, now) {
      const names = new Set(siteKeys.flatMap((key) => [seatBaseCallSiteKey(key), seatBaseCallSiteKey(structureRepairCallSiteKey(key))]));
      if ([...olderKept].some((site) => names.has(site))) return null;
      const taken: CallCredit[] = [];
      for (let at = credits.length - 1; at >= 0; at -= 1) {
        const credit = credits[at]!;
        if (!names.has(seatBaseCallSiteKey(credit.callSiteKey)) || credit.contractHash === now.contractHash || !ofEndGame(credit.contractId, true)) continue;
        taken.unshift(...credits.splice(at, 1));
      }
      dropAnswersOf(taken);
      const attemptIds = taken.flatMap((credit) => credit.attemptIds);
      return attemptIds.length === 0 ? null : Object.freeze(attemptIds);
    },
    takeOpenAt(at) {
      const taken: CallCredit[] = [];
      for (let index = credits.length - 1; index >= 0; index -= 1) {
        const credit = credits[index]!;
        if (!credit.wiped && at(placeOf(credit.callSiteKey, credit.actorRef))) taken.unshift(...credits.splice(index, 1));
      }
      dropAnswersOf(taken);
      const attemptIds = taken.flatMap((credit) => credit.attemptIds);
      return attemptIds.length === 0 ? null : Object.freeze(attemptIds);
    },
    earlierNodes,
    openStep(members, contractHash) {
      if (pending.length === 0) return;
      const sites = members.map((member) => member.callSiteKey);
      steps.push(Object.freeze({ sites: Object.freeze(sites), stood: new Set<string>() }));
      const recorded = (member: ReplayStepMember): readonly RecordedCall[] => pending.filter((call) =>
        call.actorRef === member.providerRef && onSite(call.callSiteKey, member.callSiteKey));
      const atSite = pending.filter((call) => sites.some((site) => onSite(call.callSiteKey, site)));
      const whole = members.every((member) => recorded(member).some((call) => hashOf(call) !== contractHash));
      if (!whole || atSite.some((call) => hashOf(call) === contractHash)) barred.push(...sites);
    },
    refuseStanding(callSiteKey) {
      const step = stepOf(callSiteKey);
      barred.push(...(step?.sites ?? [callSiteKey]));
      // This answer was counted when it was taken, and it did not stand after all.
      stood -= 1;
      step?.stood.delete(callSiteKey);
      return step === undefined || step.stood.size === 0;
    },
    adopt(nodeId, provenanceRef) {
      const earliest = earliestByReply.get(provenanceRef.toLowerCase());
      if (earliest !== undefined) siteNode.set(nodeId.toLowerCase(), earliest);
      nodeByReply.set(provenanceRef.toLowerCase(), nodeId);
      takenOver.add(provenanceRef.toLowerCase());
    },
    siteNodeId(nodeId) {
      return siteNode.get(nodeId.toLowerCase()) ?? nodeId;
    },
    nodeIdHere(nodeId) {
      const reply = replyOfEarlier.get(nodeId.toLowerCase());
      return reply === undefined ? nodeId : nodeByReply.get(reply) ?? nodeId;
    },
    take(request) {
      const found = answerTo(request);
      if (found === null) {
        const place = placeOf(request.callSiteKey, request.providerRef);
        // Grouped grades on record of this AI, given for other bytes or in other parts: the group's points read differently now.
        if (place.startsWith("PANEL:path:") && pending.some((call) => {
          const bytes = originalFingerprintOf(call);
          return call.actorRef === request.providerRef && placeOf(call.callSiteKey, call.actorRef) === place && bytes !== null && bytes !== request.fingerprint
            && (call.callSiteKey === request.callSiteKey || GRADES_PART.test(call.callSiteKey) !== GRADES_PART.test(request.callSiteKey));
        })) otherPoints.add(place);
        return null;
      }
      const [call] = pending.splice(found.index, 1);
      if (ANSWER_CALL_KEYS.test(request.callSiteKey)) {
        if (hashOf(call!) === request.contractHash) finalCallAskedAnew(request.callSiteKey);
        else olderTaken.set(found.replay.accepted.ledgerEntryRef, seatBaseCallSiteKey(request.callSiteKey));
      }
      if (!found.stood) return Object.freeze({ ...found.replay, stood: false, step: null });
      stood += 1;
      stepOf(request.callSiteKey)?.stood.add(request.callSiteKey);
      return Object.freeze({ ...found.replay, stood: true, step: request.callSiteKey });
    },
    holds(request) {
      return answerTo(request) !== null;
    },
    askedAnew(callSiteKey, providerRef) {
      if (providerRef !== undefined) askedAnewAt.add(askedOf(placeOf(callSiteKey, providerRef), providerRef));
      askedAnew.add(seatBaseCallSiteKey(callSiteKey));
      if (ANSWER_CALL_KEYS.test(callSiteKey)) finalCallAskedAnew(callSiteKey);
    },
    answeredBy(matches, endGameNow) {
      const counts = (call: RecordedCall): boolean => {
        const last = call.attempts.at(-1);
        return endGameNow === undefined || !ofEndGame(last?.contractId, false) || last?.contractHash === endGameNow.contractHash
          || (last?.contractHash !== undefined && olderEndGameStands(call.callSiteKey, last.notebookHash, endGameNow.notebookHash)
            && !ofEitherWriting(call.callSiteKey, last.contractId, endGameNow.contractHash));
      };
      return Object.freeze([...new Set(pending.filter((call) => matches(call.callSiteKey, call.attempts.at(-1)?.contractId ?? null) && counts(call))
        .map((call) => call.actorRef))]);
    },
    close() {
      if (stood > 0 && input.runId !== undefined) {
        console.warn(JSON.stringify({ kind: "DEBATEAI_RUN_HANDOVER", event: "ANSWERS_STOOD", runId: input.runId, stood }));
        stood = 0;
      }
      pending.splice(0, pending.length);
      credits.splice(0, credits.length);
      repeatedSites.clear();
      lost.splice(0, lost.length);
      earliestByReply.clear();
      olderTaken.clear();
      recordedWords = Object.freeze([]);
    }
  };
}

/**
 * The answer of a call the structure-repair call answered: the copy's reply, as the gateway handed it back, only when it
 * passes the very check the live copy passed (`structureCopyAccepts`: the step's own check, run on it last so a step that
 * remembers its reading has it, no value-changing repair, every word of the copied reply kept), against the reply it copied.
 * A copied merge is first made again from its two replies with the step's own plan (the readers the run passes only when its
 * structure-repair route is wired) and must be the copied text. Else null, and the call is made again.
 */
function copiedContentOf(replay: Replay, request: ProviderCallRequest, structureReplay: boolean): string | null {
  const { accepted, copy, copied } = replay;
  if (copy === undefined || copied === undefined) return null;
  try {
    if (copied.mergedInto !== null) {
      const plan = structureReplay ? structureReplayReaders(request)?.structureFollowUpPlan : undefined;
      const first = readRecordedProviderReply(copied.mergedInto.artifact.rawText, copied.mergedInto.artifact.provider);
      const patch = readRecordedProviderReply(accepted.artifact.rawText, accepted.artifact.provider);
      if (plan === undefined || first.content === null || patch.content === null) return null;
      const planned = plan(first.content, first.reply);
      const merged = planned === null ? null : mergePatchReply(planned, patch.content, patch.reply);
      if (merged === null || !merged.ok || merged.content !== copied.text) return null;
    }
    const reply = readRecordedProviderReply(copy.artifact.rawText, copy.artifact.provider);
    return reply.content !== null && structureCopyAccepts(request, copied.text, reply.content, reply.reply) ? reply.content : null;
  } catch {
    return null;
  }
}

/**
 * A member's gateway that answers a call the book holds from the record, and sends every other call on to `inner`
 * unchanged. The content is rebuilt as the gateway decided it (`rebuildRecordedCallContent`); a recorded call whose
 * content cannot be rebuilt is made again. Nothing is reserved, spent, counted or written for a replayed call; the
 * debate's keep-alive is asked first (`mayCall`), as before a real call, so a copy that lost the run replays nothing.
 *
 * Refused-repair salvage (2026-10-16): with `structureReplay` (the runner sets it only on a run whose structure-repair
 * route is wired), the step's structure readers (`structureReplayReaders`) are handed to the rebuild too, so a call the
 * first copy's gateway rescued in code or answered with its short follow-up to a broken form is replayed, not bought again. Without it
 * (hosted, local: no route) the rebuild is today's.
 */
/** R22: the record holds a passage by its name, so the request is compared in that form; an end game's request with its notebook. */
const replayRequestOf = (request: ProviderCallRequest): ReplayRequest => {
  const { messages } = passageRecordedPacket(request.runId, request.packet);
  const contractId = ANSWER_CALL_KEYS.test(request.callSiteKey) ? contractIdIn(messages) : null;
  return { callSiteKey: request.callSiteKey, providerRef: request.providerRef, fingerprint: canonicalPromptFingerprint(messages),
    contractHash: request.contractHash, ...(contractId !== null && END_GAME_CONTRACT.test(contractId) ? { notebookHash: notebookHashOf(messages) } : {}) };
};

/**
 * THE SITE TAKES OVER AN OLDER FINAL ANSWER (`ReplayBook.takeOlderEndGame`), once `request`, a writing of the end game, was answered: the open
 * charges at `siteKeys` of the older one that could not stand. Nothing for any other instruction. It never throws: a waiver that could not be
 * written raises its alarm, as every other does.
 */
export async function waiveOlderEndGame(book: Pick<ReplayBook, "takeOlderEndGame">, request: ProviderCallRequest, siteKeys: readonly string[],
  waiveCalls: ((runId: string, attemptIds: readonly string[]) => Promise<void>) | undefined): Promise<void> {
  if (waiveCalls === undefined || request.runId === null) return;
  const { notebookHash } = replayRequestOf(request);
  if (notebookHash === undefined) return;
  const taken = book.takeOlderEndGame?.(siteKeys, { contractHash: request.contractHash, notebookHash }) ?? null;
  if (taken === null) return;
  try {
    await waiveCalls(request.runId, taken);
  } catch (error) {
    callWaiverAlarm("CALL_WAIVER_NOT_WRITTEN", request, error, taken.length);
  }
}

/** The names of an update's calls: its writings (the writer's two and a backup writer's two), and with them its checks, a backup checker's too. */
const updateWriting = (round: number): string => answerUpdateCallSiteKey("ANSWER", round);
const updateCheck = (round: number): string => answerUpdateCallSiteKey("ANSWER_CHECK", round);
const UPDATE_WRITING_KEYS: readonly string[] = Object.freeze([updateWriting(1), updateWriting(2), updateWriting(3), updateWriting(4)]);
const UPDATE_KEYS: readonly string[] = Object.freeze([...UPDATE_WRITING_KEYS, updateCheck(1), backupCheckerCallSiteKey(updateCheck(1)),
  updateCheck(2), backupCheckerCallSiteKey(updateCheck(2))]);

/** The same after a dig, whose calls have the update's own names: once `request`, one of its writings as an end game, was answered. */
export async function waiveOlderUpdate(book: Pick<ReplayBook, "takeOlderEndGame">, request: ProviderCallRequest,
  waiveCalls: ((runId: string, attemptIds: readonly string[]) => Promise<void>) | undefined): Promise<void> {
  if (UPDATE_WRITING_KEYS.includes(request.callSiteKey)) await waiveOlderEndGame(book, request, UPDATE_KEYS, waiveCalls);
}

/** Whether an earlier copy got exactly this request answered, as `replayingGateway` compares it; the answer stays in the book. */
export const replayHolds = (book: Pick<ReplayBook, "holds">, request: ProviderCallRequest): boolean => book.holds(replayRequestOf(request));

/** A stood answer could not be read and the step's other members already stood: asking it again would mix the step. */
export const RUN_HANDOVER_IMPOSSIBLE = "RUN_HANDOVER_IMPOSSIBLE" as const;

export function replayingGateway(
  book: ReplayBook,
  inner: ProviderGateway,
  /** Asked before an answer is replayed: a copy that must make no further call (its claim lost, its time up) stops. */
  mayCall: () => void = () => undefined,
  /** The run's structure-repair route is wired: replay calls code rescued, and those a short follow-up to a broken form answered, too. */
  structureReplay = false,
  /**
   * V4 start step, Task 57f: hands an earlier copy's charged attempts to the site (0165's call waiver), when this copy buys a call again that
   * an earlier copy paid for and cannot hand back. Absent (and with nothing paid for earlier), the gateway is today's.
   */
  waiveCalls?: (runId: string, attemptIds: readonly string[]) => Promise<void>,
  /**
   * Hands this copy's own attempts at a call site to the site (0165's call waiver, `waiveCallsMadeAgain`), when the call is made again only
   * because our passage sweep took the saved reply an earlier copy was answered with (`ReplayBook.takeWiped`): the person keeps paying for the
   * first answer only, and nothing of the call made again counts in their month. Absent: such a call is bought again as `waiveCalls` reads it.
   */
  waiveMadeAgain?: (runId: string, subjectItemId: string, callSiteKey: string, heldAttemptIds: readonly string[]) => Promise<void>,
  /** `waiveCalls` takes answered calls alone (`takeRedo`): a dig's path level, whose failed tries stay charged to the dig (path-climb.ts). */
  failedTriesStay = false
): ProviderGateway {
  /**
   * A call asked anew. When this copy sent the same prompt before and got no answer (a lost send of the same fingerprint),
   * it is sent again with that send's exact recorded messages, its per-call fence and marker included, so the bytes the
   * gate sees are the same and an answer the gate kept for them is handed over instead of being bought again; a gate that
   * kept nothing makes an ordinary call. A call that fails notes its last attempt as a lost send for the next ask. A send recorded
   * under an older release's wording has another fingerprint and is never matched; one whose call's settings changed since (another
   * thinking level, a length retry's larger limit) builds other bytes around the same messages, so the gate holds nothing for them
   * and the call is paid as before.
   */
  const askAnew = async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
    const lost = (book.lostSends ?? 0) > 0 && request.runId !== null
      ? book.takeLostSend?.(canonicalPromptFingerprint(passageRecordedPacket(request.runId, request.packet).messages)) ?? null
      : null;
    try {
      return await inner.call(lost === null ? request
        : Object.freeze({ ...request, packet: Object.freeze({ ...request.packet, messages: lost.messages }) }));
    } catch (error) {
      if (request.runId !== null && error instanceof ProviderCallFailedError) await book.noteFailedSend?.(error.lastLedgerEntryRef);
      throw error;
    }
  };
  /** Task 57f: bought (answered) `request` again: the earlier call it replaces is the site's. A waiver not written never fails the call. */
  const boughtAgain = async (request: ProviderCallRequest, spoiled: TakenReplay | null): Promise<ProviderCallResult> => {
    // Made again only because our sweep took the earlier answer's saved reply: known before it is sent, so it goes out as the site's
    // (`sitePaid`: admitted outside the person's walls and the run's ceilings); its own attempts are waived, the earlier one stays the
    // person's.
    const wiped = waiveMadeAgain !== undefined && spoiled === null && request.runId !== null && (book.takeWiped?.(request) ?? false);
    // Its charged tries are the site's whether or not it ends answered here: a call made again that fails leaves nothing on the person.
    const waiveMade = async (): Promise<void> => {
      if (!wiped) return;
      try {
        await waiveMadeAgain!(request.runId!, request.subjectItemId, request.callSiteKey, book.heldAttemptIds ?? []);
      } catch (error) {
        callWaiverAlarm("MADE_AGAIN_WAIVER_NOT_WRITTEN", request, error);
      }
    };
    let bought: ProviderCallResult;
    try {
      // The earlier copies' tries at its call site are left out of its allowance there: only this copy's count.
      bought = await askAnew(wiped ? Object.freeze({ ...request, sitePaid: true as const, earlierCopyAttemptIds: book.heldAttemptIds ?? [] }) : request);
    } catch (error) {
      await waiveMade();
      throw error;
    }
    const earlier = waiveCalls === undefined ? null : book.takeRedo?.(request, spoiled, failedTriesStay) ?? null;
    if (earlier !== null && earlier.length > 0 && request.runId !== null) {
      try {
        await waiveCalls!(request.runId, earlier);
      } catch (error) {
        callWaiverAlarm("CALL_WAIVER_NOT_WRITTEN", request, error, earlier.length);
      }
    }
    await waiveMade();
    return bought;
  };
  const replayOrAsk = async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
      const redo = (waiveCalls !== undefined || waiveMadeAgain !== undefined) && ((book.redoCredits ?? 0) > 0 || book.repeating === true);
      if (book.pending === 0 && !redo) return askAnew(request);
      mayCall();
      const replay = book.pending === 0 ? null : book.take(replayRequestOf(request));
      if (replay === null) {
        book.askedAnew?.(request.callSiteKey, request.providerRef);
        return redo ? boughtAgain(request, null) : askAnew(request);
      }
      const { accepted, answered, repairAttempts, copy } = replay;
      const content = copy !== undefined ? copiedContentOf(replay, request, structureReplay)
        : rebuildRecordedCallContent({
          accepted: readRecordedProviderReply(accepted.artifact.rawText, accepted.artifact.provider),
          answered: answered?.artifact == null ? null : readRecordedProviderReply(answered.artifact.rawText, answered.artifact.provider),
          ...(request.classifyContent === undefined ? {} : { classifyContent: request.classifyContent }),
          ...(structureReplay ? structureReplayReaders(request) ?? {} : {})
        });
      if (content === null) {
        if (replay.stood && !book.refuseStanding(request.callSiteKey)) {
          throw new TypedDomainError(RUN_HANDOVER_IMPOSSIBLE, "A recorded answer cannot be read and its step has answers standing");
        }
        book.askedAnew?.(request.callSiteKey, request.providerRef);
        return redo ? boughtAgain(request, replay) : askAnew(request);
      }
      book.settleReplay?.(replay);
      return Object.freeze({
        rawArtifactRef: accepted.rawArtifactRef,
        ledgerEntryRef: accepted.ledgerEntryRef,
        content,
        provider: accepted.artifact.provider as ProviderWireKind,
        model: accepted.artifact.modelId,
        maker: accepted.artifact.maker,
        modelVersion: accepted.artifact.modelVersion ?? accepted.artifact.modelId,
        ...(accepted.thinkingLevel === null ? {} : { thinkingLevel: accepted.thinkingLevel }),
        reasoningTokens: accepted.artifact.thinkingTokens,
        repairAttempts
      });
  };
  return Object.freeze({
    call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
      try {
        return await replayOrAsk(request);
      } catch (error) {
        // 0254: a failure on this call, its replay's fingerprint included (the passage record can refuse there too), names its key.
        markFailureCall(error, request.callSiteKey);
        throw error;
      }
    }
  });
}

/**
 * Hands the charges still open at a finished step's places to the site (`ReplayBook.takeOpenAt`). It never throws: a waiver that could not be
 * written raises its alarm, as every other does.
 */
export async function waiveOpenAt(book: Pick<ReplayBook, "takeOpenAt">, call: Readonly<{ runId: string; subjectItemId: string }>, at: (place: string) => boolean,
  waiveCalls: (runId: string, attemptIds: readonly string[]) => Promise<void>): Promise<void> {
  const open = book.takeOpenAt?.(at) ?? null;
  if (open === null) return;
  try {
    await waiveCalls(call.runId, open);
  } catch (error) {
    callWaiverAlarm("CALL_WAIVER_NOT_WRITTEN", call, error, open.length);
  }
}

/**
 * A waiver that could not be written leaves the person paying a call the site meant to take over, which only the team can put right: a
 * team alarm (packages/kernel `teamAlarm`, so it is also kept as a row the Team page lists) named for the waiver, with the database's
 * code, the run, its subject, the call site or the search, and how many attempts. Ids and codes only.
 */
export function callWaiverAlarm(alarm: "CALL_WAIVER_NOT_WRITTEN" | "MADE_AGAIN_WAIVER_NOT_WRITTEN" | "SEARCH_WAIVER_NOT_WRITTEN",
  call: Readonly<{ runId: string | null; subjectItemId: string; callSiteKey?: string; searchId?: string }>, error: unknown, attempts?: number): void {
  const code = typeof error === "object" && error !== null && typeof (error as { code?: unknown }).code === "string"
    && /^[0-9A-Z_]{1,64}$/u.test((error as { code: string }).code) ? (error as { code: string }).code : "UNTYPED";
  teamAlarm(alarm, { code, runId: call.runId, subjectItemId: call.subjectItemId,
    ...(call.callSiteKey === undefined ? {} : { callSiteKey: call.callSiteKey }), ...(call.searchId === undefined ? {} : { searchId: call.searchId }),
    ...(attempts === undefined ? {} : { attempts }) });
}

/**
 * V4 start step, Task 57f: the site takes over an earlier copy's charged attempts (0165's ledger.record_call_waiver, for the runner's role): the
 * person's windows, a funded grant's and the team's no longer count them; the site's day still does (the money was spent). The debate's own
 * ceilings (its money and its attempts, packages/budget) leave them out too, through 0253's ledger.call_waived_attempts_of_run, so the call
 * bought again counts there once. Only attempts charged on this debate are taken, each once.
 */
export async function waiveRedoneCalls(pool: Pick<Pool, "query">, runId: string, attemptIds: readonly string[]): Promise<number> {
  const result = await pool.query<{ waived: number }>("SELECT ledger.record_call_waiver($1::uuid, $2::uuid[]) AS waived", [runId, [...attemptIds]]);
  return result.rows[0]?.waived ?? 0;
}

/**
 * The site takes over this copy's own attempts at one call site (0165's call waiver, as `waiveRedoneCalls`): every attempt of the run's
 * subject at `callSiteKey`, or at its structure repair's site (the repair of a call the site pays for is the site's too), by any member,
 * that the record did not hold when this copy's book was read (`heldAttemptIds`), so the call made again because our passage sweep took
 * its earlier answer's saved reply counts nowhere in the person's windows, nor in the debate's own ceilings (as `waiveRedoneCalls` says).
 * Only attempts charged on this debate are taken, each once; the site's day still counts them. How many were written now.
 */
export async function waiveCallsMadeAgain(pool: Pick<Pool, "query">, runId: string, subjectItemId: string, callSiteKey: string,
  heldAttemptIds: readonly string[]): Promise<number> {
  const rows = await pool.query<{ attempt_id: string }>(
    `SELECT DISTINCT entry.attempt_id::text AS attempt_id FROM ledger.ledger_entry AS entry
      WHERE entry.run_id = $1 AND entry.subject_item_id = $2 AND entry.call_site_key IN ($3, $5) AND entry.action_kind = 'MODEL_CALL'
        AND entry.attempt_id IS NOT NULL AND NOT (entry.attempt_id = ANY ($4::uuid[]))`,
    [runId, subjectItemId, callSiteKey, [...heldAttemptIds], structureRepairCallSiteKey(callSiteKey)]);
  const ids = rows.rows.map((row) => row.attempt_id);
  let waived = 0;
  for (let at = 0; at < ids.length; at += 1000) waived += await waiveRedoneCalls(pool, runId, ids.slice(at, at + 1000));
  return waived;
}

/**
 * The site takes over every attempt of ONE TURN of a debate (0165's call waiver, as `waiveRedoneCalls`), when our own code skipped the
 * turn or could not save its answer (own-error-skip.ts): the turn's site under either seat marker, its structure repairs, and its panel's
 * calls (`PANEL:<site>` and the keys under it). Only attempts charged on this debate are taken, each once however often this is asked, so a
 * resumed copy that meets the same skip again writes nothing more. A path's grouped panel call (`PANEL:path:…`) is not waived: that one
 * shared grading call also graded answers the person got, so it stays in the person's quota (the owner's decision). How many were
 * written now.
 */
export async function waiveTurnCalls(pool: Pick<Pool, "query">, runId: string, subjectItemId: string, siteKey: string): Promise<number> {
  const repair = structureRepairCallSiteKey(siteKey);
  const rows = await pool.query<{ attempt_id: string }>(
    `SELECT DISTINCT entry.attempt_id::text AS attempt_id FROM ledger.ledger_entry AS entry
      WHERE entry.run_id = $1 AND entry.subject_item_id = $2 AND entry.action_kind = 'MODEL_CALL' AND entry.attempt_id IS NOT NULL
        AND (entry.call_site_key IN ($3, $4, $5, $6) OR starts_with(entry.call_site_key, $3 || ':seat:')
          OR starts_with(entry.call_site_key, $4 || ':seat:') OR starts_with(entry.call_site_key, $5 || ':')
          OR starts_with(entry.call_site_key, $6 || ':'))`,
    [runId, subjectItemId, siteKey, repair, `PANEL:${siteKey}`, structureRepairCallSiteKey(`PANEL:${siteKey}`)]);
  const ids = rows.rows.map((row) => row.attempt_id);
  let waived = 0;
  for (let at = 0; at < ids.length; at += 1000) waived += await waiveRedoneCalls(pool, runId, ids.slice(at, at + 1000));
  return waived;
}

/**
 * The site takes over every attempt charged under one subject of a debate, whatever its call (0165's call waiver, as `waiveRedoneCalls`), each once:
 * the calls of a step whose whole result came to nothing. How many were written now.
 */
export async function waiveSubjectCalls(pool: Pick<Pool, "query">, runId: string, subjectItemId: string): Promise<number> {
  const rows = await pool.query<{ attempt_id: string }>(
    `SELECT DISTINCT entry.attempt_id::text AS attempt_id FROM ledger.ledger_entry AS entry
      WHERE entry.run_id = $1 AND entry.subject_item_id = $2 AND entry.action_kind = 'MODEL_CALL' AND entry.attempt_id IS NOT NULL`, [runId, subjectItemId]);
  const ids = rows.rows.map((row) => row.attempt_id);
  let waived = 0;
  for (let at = 0; at < ids.length; at += 1000) waived += await waiveRedoneCalls(pool, runId, ids.slice(at, at + 1000));
  return waived;
}

/** The reply a structure-repair call's recorded prompt asked to be copied (its `broken_reply` field), or null when it cannot be read. */
export function copiedReplyOf(promptText: string | null): string | null {
  if (promptText === null) return null;
  try {
    const messages = JSON.parse(promptText) as PromptPacket["messages"];
    return readPromptFrame({ messages }).fields.find((field) => field.name === "broken_reply")?.content ?? null;
  } catch {
    return null;
  }
}

/** The contract a packet's messages name, or null when they cannot be read. */
function contractIdIn(messages: PromptPacket["messages"]): string | null {
  try {
    return readPromptFrame({ messages }).contractId;
  } catch {
    return null;
  }
}

/** What stands in one box of a packet's messages, or null when there is none or they cannot be read. */
function boxIn(messages: PromptPacket["messages"], name: string): string | null {
  try {
    return readPromptFrame({ messages }).fields.find((field) => field.name === name)?.content ?? null;
  } catch {
    return null;
  }
}

/** The messages a recorded prompt holds, or null when they cannot be read. */
function recordedMessagesOf(promptText: string | null): PromptPacket["messages"] | null {
  if (promptText === null) return null;
  try {
    return JSON.parse(promptText) as PromptPacket["messages"];
  } catch {
    return null;
  }
}

/** The contract a recorded prompt names, or null when it cannot be read. */
export function contractIdOf(promptText: string | null): string | null {
  const messages = recordedMessagesOf(promptText);
  return messages === null ? null : contractIdIn(messages);
}

/**
 * The notebook an end game's call holds, as its SHA-256: the box `notebook` of its messages AS THEY ARE RECORDED, so a passage of a page
 * counts by its reference, never by its text. The one function for a recorded call, for a request and for the turn's choice. Null: no such box.
 */
export function notebookHashOf(messages: PromptPacket["messages"]): string | null {
  const notebook = boxIn(messages, "notebook");
  return notebook === null ? null : createHash("sha256").update(notebook, "utf8").digest("hex");
}

/** What a recorded call tells beside its reply: its instruction, and an end game's call's notebook. Nothing for a call at any other name. */
export function recordedCallWordsOf(callSiteKey: string, promptText: string | null): Pick<RecordedAttempt, "contractId" | "notebookHash" | "ownExamples"> {
  if (!ANSWER_CALL_KEYS.test(callSiteKey) && !ARGUING_CALL_KEYS.test(callSiteKey) && !REWRITE_CALL_KEYS.test(callSiteKey)) return {};
  const messages = recordedMessagesOf(promptText);
  const contractId = messages === null ? null : contractIdIn(messages);
  return { contractId, ...(messages !== null && contractId !== null && END_GAME_CONTRACT.test(contractId) ? { notebookHash: notebookHashOf(messages) } : {}),
    ...(messages !== null && ARGUING_CALL_KEYS.test(callSiteKey) && boxIn(messages, OWN_EXAMPLES_FIELD) !== null ? { ownExamples: true as const } : {}) };
}

/**
 * The book for one claimed work item, read inside the run's content lease (prompts and replies are debate content):
 * every model call the run's earlier copies recorded for it, and every node they saved. Empty on a first claim. Given
 * several subjects (a step's earlier tries, path-climb.ts `trySubjectOf`), every call recorded under any of them, in ledger order.
 */
/** A recorded prompt read back as a lost send, or null when its fingerprint or its messages are not the recorded shape. */
export function lostSendOf(attemptId: string, prompt: Readonly<{ promptFingerprint?: unknown; promptText?: unknown }> | null): LostSend | null {
  if (prompt === null || typeof prompt.promptFingerprint !== "string" || !/^[0-9a-f]{64}$/u.test(prompt.promptFingerprint)
    || typeof prompt.promptText !== "string") return null;
  let messages: unknown;
  try {
    messages = JSON.parse(prompt.promptText);
  } catch {
    return null;
  }
  if (!Array.isArray(messages) || messages.length === 0 || messages.some((message: unknown) => typeof message !== "object" || message === null
    || !["system", "user", "assistant"].includes((message as { role?: unknown }).role as string)
    || typeof (message as { content?: unknown }).content !== "string")) return null;
  return Object.freeze({ attemptId, fingerprint: prompt.promptFingerprint,
    messages: Object.freeze((messages as PromptPacket["messages"]).map((message) => Object.freeze({ role: message.role, content: message.content }))) });
}

const LEDGER_ENTRY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * One attempt of `runId` as a lost send: its ledger row says it was sent and got no reply (FAILED or TIMED_OUT, no reply
 * stored), and its prompt is on record (read inside the run's content lease). Null for any other attempt.
 */
export async function readLostSend(pool: Pool, runId: string, ledgerEntryRef: string): Promise<LostSend | null> {
  if (!LEDGER_ENTRY_ID.test(ledgerEntryRef)) return null;
  const rows = await pool.query<{ attempt_id: string; prompt_fingerprint: string | null; prompt_text: string | null;
    prompt_ciphertext: CryptoEnvelope | null }>(
    `SELECT entry.attempt_id::text, prompt.prompt_fingerprint, prompt.prompt_text, prompt.content_ciphertext AS prompt_ciphertext
       FROM ledger.ledger_entry AS entry
       JOIN ledger.call_prompt AS prompt ON prompt.attempt_id = entry.attempt_id AND prompt.run_id = entry.run_id
      WHERE entry.ledger_entry_id = $1::uuid AND entry.run_id = $2 AND entry.action_kind = 'MODEL_CALL'
        AND entry.raw_artifact_ref IS NULL AND entry.outcome IN ('FAILED', 'TIMED_OUT')`, [ledgerEntryRef, runId]);
  const row = rows.rows[0];
  if (row === undefined) return null;
  const leased = await prepareLeasedContentEncryptionForRun(pool, runId);
  try {
    const prompt = decryptLeasedContentForRun<Readonly<{ promptFingerprint?: unknown; promptText?: unknown }>>(
      leased, "ledger.call_prompt", row.attempt_id, row.prompt_ciphertext,
      { promptFingerprint: row.prompt_fingerprint, promptText: row.prompt_text });
    await leased.assertLive();
    return lostSendOf(row.attempt_id, prompt);
  } finally {
    await leased.close();
  }
}

/**
 * The bounds of the claim's read of its own sends that got no answer.
 * - windowMinutes: how far back it looks. A spending gate keeps such an answer for an hour from the moment it could not hand it
 *   over, which is at most its 20-minute call limit after the send was recorded.
 * - cap: the most sends one claim loads, the newest first; past it the oldest are left out and their calls are simply paid again.
 *   A healthy debate does not reach it: a runner that dies leaves at most its debate's calls on their way without an answer, and
 *   the register refuses more calls at once in one debate than CALL_CONCURRENCY_LIMITS.perDebateMax, the cap; reaching it takes
 *   more sends without an answer in 80 minutes than one runner's death can leave.
 * - waitMs: how long the claim waits for the read; past it the claim goes on without it: a kept answer is a saving, never a
 *   condition for running.
 */
export const LOST_SEND_BOUNDS = Object.freeze({ windowMinutes: 80, cap: CALL_CONCURRENCY_LIMITS.perDebateMax, waitMs: 5_000 });

/** One call record of a send that got no answer, as read (its prompt still sealed on an encrypted debate). */
export type LostSendRow = Readonly<{ attempt_id: string; prompt_fingerprint: string | null; prompt_text: string | null;
  prompt_ciphertext: CryptoEnvelope | null; recorded_at: Date }>;

/**
 * The claimed debate's own call records of the last `windowMinutes` whose send got no answer, the newest `cap` first, through
 * 0246's index: no ledger row of that attempt holds a stored reply or an unbilled refusal (a send whose runner died has no ledger
 * row at all). Read inside the run's content lease, as the book's other reads. A read that fails, or takes longer than `waitMs`,
 * is none: the claim goes on without it.
 */
export async function readLostSendRows(pool: Pick<Pool, "query">, runId: string,
  bounds: Readonly<{ windowMinutes?: number; cap?: number; waitMs?: number }> = {}): Promise<readonly LostSendRow[]> {
  const read = pool.query<LostSendRow>(
    `SELECT prompt.attempt_id::text, prompt.prompt_fingerprint, prompt.prompt_text, prompt.content_ciphertext AS prompt_ciphertext,
            prompt.recorded_at
       FROM ledger.call_prompt AS prompt
      WHERE prompt.run_id = $1 AND prompt.recorded_at > clock_timestamp() - make_interval(mins => $2::integer)
        AND NOT EXISTS (SELECT 1 FROM ledger.ledger_entry AS entry
                         WHERE entry.run_id = prompt.run_id AND entry.attempt_id = prompt.attempt_id
                           AND (entry.raw_artifact_ref IS NOT NULL OR entry.outcome = 'REFUSED'))
      ORDER BY prompt.recorded_at DESC
      LIMIT $3`, [runId, bounds.windowMinutes ?? LOST_SEND_BOUNDS.windowMinutes, bounds.cap ?? LOST_SEND_BOUNDS.cap])
    .then((result) => result.rows, () => [] as LostSendRow[]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<readonly LostSendRow[]>((resolve) => {
    timer = setTimeout(() => resolve([]), bounds.waitMs ?? LOST_SEND_BOUNDS.waitMs);
    timer.unref();
  });
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The lost sends of those rows, the oldest first: each prompt opened with the run's key (a record that cannot be opened or read is
 * left out), and a send left out when a later send of the same prompt (the same masked fingerprint) got an answer this book reads.
 */
function lostSendsOf(leased: Parameters<typeof decryptLeasedContentForRun>[0], rows: readonly LostSendRow[],
  answered: readonly Readonly<{ fingerprint: string; at: Date }>[]): readonly LostSend[] {
  const sends: LostSend[] = [];
  for (const row of [...rows].reverse()) {
    let send: LostSend | null;
    try {
      send = lostSendOf(row.attempt_id, decryptLeasedContentForRun<Readonly<{ promptFingerprint?: unknown; promptText?: unknown }>>(
        leased, "ledger.call_prompt", row.attempt_id, row.prompt_ciphertext,
        { promptFingerprint: row.prompt_fingerprint, promptText: row.prompt_text }));
    } catch {
      send = null;
    }
    if (send === null) continue;
    const fingerprint = send.fingerprint;
    if (answered.some((later) => later.fingerprint === fingerprint && later.at.getTime() > row.recorded_at.getTime())) continue;
    sends.push(send);
  }
  return sends;
}

/**
 * Whether any AI call of this run is on its record: an attempt the ledger holds (answered or not), or a prompt recorded before a send
 * whose answer never came back. The calls made before Start are recorded without the run, so they never count here. Codes only.
 */
export async function runHasRecordedAiCall(pool: Pick<Pool, "query">, runId: string): Promise<boolean> {
  const row = (await pool.query<{ called: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM ledger.ledger_entry WHERE run_id = $1 AND action_kind = 'MODEL_CALL')
         OR EXISTS (SELECT 1 FROM ledger.call_prompt WHERE run_id = $1) AS called`, [runId])).rows[0];
  return row?.called === true;
}

export async function readReplayBook(pool: Pool, runId: string, workItemId: string | readonly string[]): Promise<ReplayBook> {
  const subjects = typeof workItemId === "string" ? [workItemId] : [...workItemId];
  // A call of this copy that fails after its send leaves a lost send the next ask of the same prompt sends again.
  const lostSendReader = (ledgerEntryRef: string) => readLostSend(pool, runId, ledgerEntryRef);
  const nodes = await pool.query<{ node_id: string; provenance_ref: string | null }>(
    `SELECT node_id::text, provenance_ref::text FROM core.node WHERE run_id=$1 ORDER BY created_at_seq`, [runId]);
  const rows = await pool.query<{
    call_site_key: string; actor_ref: string; outcome: string; ledger_entry_id: string; raw_artifact_ref: string | null;
    thinking_level: string | null; attempt_id: string | null; contract_hash: string;
    prompt_fingerprint: string | null; prompt_text: string | null; prompt_ciphertext: CryptoEnvelope | null;
    raw_text: string | null; artifact_ciphertext: CryptoEnvelope | null; provider: string | null; model_id: string | null;
    maker: string | null; model_version: string | null; thinking_tokens: number | null; reply_attempt: string | null;
    charged: boolean; prompt_recorded_at: Date | null;
  }>(
    `SELECT entry.call_site_key, entry.actor_ref, entry.outcome, entry.ledger_entry_id::text,
            entry.raw_artifact_ref::text, entry.thinking_level, entry.attempt_id::text, entry.contract_hash,
            prompt.prompt_fingerprint, prompt.prompt_text, prompt.content_ciphertext AS prompt_ciphertext, prompt.recorded_at AS prompt_recorded_at,
            artifact.raw_text, artifact.content_ciphertext AS artifact_ciphertext, artifact.provider, artifact.model_id,
            artifact.maker, artifact.model_version, artifact.thinking_tokens,
            artifact.metadata_json->>'attempt' AS reply_attempt,
            -- Task 57f: whether the person was charged for the attempt (what the site takes over if this copy must buy the call again) and
            -- still is: what an earlier copy gave back (0253's reader, the runner's login alone) is not open a second time.
            EXISTS (SELECT 1 FROM ledger.model_spend AS spend WHERE spend.run_id = entry.run_id AND spend.attempt_id = entry.attempt_id
              AND spend.charge_micros > 0 AND NOT (spend.attempt_id = ANY ((SELECT ledger.call_waived_attempts_of_run($1))::uuid[]))) AS charged
       FROM ledger.ledger_entry AS entry
       LEFT JOIN ledger.call_prompt AS prompt ON prompt.attempt_id = entry.attempt_id AND prompt.run_id = entry.run_id
       LEFT JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref AND artifact.run_id = entry.run_id
      WHERE entry.run_id=$1 AND entry.subject_item_id = ANY($2::text[]) AND entry.action_kind='MODEL_CALL'
      ORDER BY entry.sequence`, [runId, subjects]);
  // An earlier copy's sends that got no answer (its runner died): the gate may still keep their answers for the same bytes.
  const lostRows = await readLostSendRows(pool, runId);
  if (rows.rows.length === 0 && nodes.rows.length === 0 && lostRows.length === 0) {
    return createReplayBook({ calls: [], earlierNodes: [], runId, readLostSend: lostSendReader });
  }
  const leased = await prepareLeasedContentEncryptionForRun(pool, runId);
  try {
    // R22 (0139): a reader's reply is recorded by name; its bytes come back from their own store while the debate runs. A name
    // with no stored text reads as no reply: the call cannot be replayed, the path an unreadable reply already takes.
    const opened = rows.rows.map((row) => row.raw_artifact_ref === null || row.provider === null ? null
      : decryptLeasedContentForRun<Readonly<{ rawText?: unknown }>>(
        leased, "ledger.raw_artifact", row.raw_artifact_ref, row.artifact_ciphertext, { rawText: row.raw_text }));
    const named = [...new Set(opened.flatMap((reply) => { const id = typeof reply?.rawText === "string" ? webReplyTextIdOf(reply.rawText) : null;
      return id === null ? [] : [id]; }))];
    const storedReplies = new Map<string, string>();
    if (named.length > 0) {
      for (const stored of (await new PostgresPassageRetentionRepository(pool).readReplyTexts(runId, named)) ?? []) {
        const text = decryptLeasedContentForRun<unknown>(leased, WEB_REPLY_TEXT_CARRIER, stored.artifact_id, stored.content, null);
        if (typeof text === "string") storedReplies.set(stored.artifact_id, text);
      }
    }
    const replyOf = (reply: Readonly<{ rawText?: unknown }> | null): string | null => {
      if (typeof reply?.rawText !== "string") return null;
      const id = webReplyTextIdOf(reply.rawText);
      return id === null ? reply.rawText : storedReplies.get(id) ?? null;
    };
    /** A reply recorded by its saved reply's name whose text is no longer stored: our passage sweep took it. */
    const wipedReply = (reply: Readonly<{ rawText?: unknown }> | null): boolean => {
      const id = typeof reply?.rawText === "string" ? webReplyTextIdOf(reply.rawText) : null;
      return id !== null && !storedReplies.has(id);
    };
    /** The prompts this book reads that got a reply, and when each was recorded: a lost send of the same prompt before one is not needed. */
    const answered: Array<Readonly<{ fingerprint: string; at: Date }>> = [];
    const promptOf = (row: (typeof rows.rows)[number]) => row.attempt_id === null || (row.prompt_text === null && row.prompt_ciphertext === null) ? null
      : decryptLeasedContentForRun<Readonly<{ promptFingerprint?: unknown; promptText?: unknown }>>(
        leased, "ledger.call_prompt", row.attempt_id, row.prompt_ciphertext,
        { promptFingerprint: row.prompt_fingerprint, promptText: row.prompt_text });
    const attempts = rows.rows.map((row, index): RecordedAttempt => {
      const prompt = promptOf(row);
      if (row.raw_artifact_ref !== null && row.prompt_recorded_at !== null && typeof prompt?.promptFingerprint === "string") {
        answered.push(Object.freeze({ fingerprint: prompt.promptFingerprint, at: row.prompt_recorded_at }));
      }
      const replyText = replyOf(opened[index] ?? null);
      const copy = row.call_site_key.startsWith(STRUCTURE_REPAIR_KEY_PREFIX)
        ? { copiedReply: copiedReplyOf(typeof prompt?.promptText === "string" ? prompt.promptText : null) } : {};
      return Object.freeze({
        callSiteKey: row.call_site_key,
        actorRef: row.actor_ref,
        outcome: row.outcome,
        ledgerEntryRef: row.ledger_entry_id,
        rawArtifactRef: row.raw_artifact_ref,
        thinkingLevel: row.thinking_level,
        contractHash: row.contract_hash,
        attemptId: row.attempt_id,
        charged: row.charged,
        ...(wipedReply(opened[index] ?? null) ? { replyWiped: true } : {}),
        ...recordedCallWordsOf(row.call_site_key, typeof prompt?.promptText === "string" ? prompt.promptText : null),
        promptFingerprint: typeof prompt?.promptFingerprint === "string" ? prompt.promptFingerprint : null,
        artifact: replyText === null ? null : Object.freeze({
          rawText: replyText, provider: row.provider!, modelId: row.model_id!, maker: row.maker!,
          modelVersion: row.model_version, thinkingTokens: row.thinking_tokens,
          attempt: row.reply_attempt === null || !/^[0-9]{1,3}$/u.test(row.reply_attempt) ? null : Number(row.reply_attempt)
        }),
        ...copy
      });
    });
    const calls = recordedCalls(attempts);
    const recordedWords = recordedWordsOf(calls, (attempt) => {
      const row = rows.rows.find((held) => held.ledger_entry_id === attempt.ledgerEntryRef);
      const prompt = row === undefined ? null : promptOf(row);
      const messages = recordedMessagesOf(typeof prompt?.promptText === "string" ? prompt.promptText : null);
      return messages === null ? null : boxIn(messages, "wanted");
    });
    const lostSends = lostSendsOf(leased, lostRows, answered);
    await leased.assertLive();
    return createReplayBook({
      runId,
      readLostSend: lostSendReader,
      lostSends,
      heldAttemptIds: rows.rows.flatMap((row) => row.attempt_id === null ? [] : [row.attempt_id]),
      calls,
      recordedWords,
      credits: callCreditsOf(attempts),
      earlierNodes: nodes.rows.map((row) => Object.freeze({ nodeId: row.node_id, provenanceRef: row.provenance_ref }))
    });
  } finally {
    await leased.close();
  }
}

/**
 * The subjects a run already has model calls under for a step whose own subject is `base`: `base` itself and its later tries
 * (`<base>:try-<n>`), so a new try asks under a subject of its own and replays what the earlier ones were answered.
 */
export async function readTrySubjects(pool: Pick<Pool, "query">, runId: string, base: string): Promise<readonly string[]> {
  const rows = await pool.query<{ subject_item_id: string }>(
    `SELECT DISTINCT entry.subject_item_id FROM ledger.ledger_entry AS entry
      WHERE entry.run_id=$1 AND entry.action_kind='MODEL_CALL' AND (entry.subject_item_id=$2 OR left(entry.subject_item_id, length($2) + 5) = $2 || ':try-')`,
    [runId, base]);
  return Object.freeze(rows.rows.map((row) => row.subject_item_id).filter((subject) => subject === base || /^:try-[1-9][0-9]{0,3}$/u.test(subject.slice(base.length))));
}
