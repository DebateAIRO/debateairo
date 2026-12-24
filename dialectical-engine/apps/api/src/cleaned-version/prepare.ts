import { randomUUID } from "node:crypto";
import {
  CLEANED_VERSION_CARRIERS, cleanedPartSealIdOf, type CleanedVersionBegun, type CleanedVersionCurrent, type CleanedVersionRefusal, type CleanedVersionTry,
  type PostgresCleanedVersionRepository, type SealedCleanedText
} from "@debateai/db";
import type { PublicDebate } from "@debateai/contract";
import {
  CLEANED_VERSION_POLICY, askCleanCall, cleanProposersOf, nextCleanStep, type CleanAi, type CleanAnswer, type CleanInput, type CleanSend, type CleanedVersion
} from "@debateai/judgement";
import { PublicationJudgeFailure, type PublicationContentCheck, type PublicationJudgePort, type RefusedKind } from "../publication-check/check.js";
import { cleanInputPageOf, cleanedCopyOf, shownChangesOf, type ShownChange, type ShownSource } from "./page.js";

/*
 * A DEBATE THAT MAY NOT GO PUBLIC AS IT IS: THE SITE PREPARES A VERSION THAT CAN (migration 0301).
 *
 * The check's refusal opens a proposal, and from there the site works on it by itself, whoever has the page open.
 *
 * - One server works on a proposal at a time, by a hold it renews before each call. The hold also answers whether the debate is still there and
 *   still the same: once it was deleted or changed, no further call leaves with its text.
 * - Each AI answer is kept, sealed under the debate's own key, the moment it comes. A restart, or an AI that did not answer, buys none twice.
 * - The person's quota pays for one proposing answer and one check of it in all, for one text of their debate. Whatever is asked again, and
 *   whatever comes to nothing, the site pays.
 * - Before a version is shown to anyone, the whole cleaned copy goes through the check that every public debate goes through. When it is published
 *   it goes through it again.
 * - Nothing here tells a text or a detail: the log carries ids, codes and counts.
 */

/** The wording the kept answers fit: another one starts the work afresh. */
export const CLEANED_VERSION_MADE_WITH = `${CLEANED_VERSION_POLICY.propose}+${CLEANED_VERSION_POLICY.check}`;

export const CLEANED_VERSION_DEFAULTS = Object.freeze({
  everyMs: 15_000, atOnce: 2, listedPerLook: 20, settledPerLook: 200,
  /** A hold's length, and how often the work renews it beside asking for it before each call. */
  holdSeconds: 180, holdEveryMs: 60_000, callMs: 180_000,
  /** The wait before the next try after an AI did not answer, by how many tries there were; the last one stays. */
  waitSeconds: Object.freeze([60, 120, 300, 600, 1_800]),
  /**
   * The answers nothing could be made of, after which no version is looked for any more: as many as a press of Make public makes. They are
   * the site's cost. An AI that does not answer is no such answer: the work waits for it.
   */
  uselessAnswersMost: 8,
  /**
   * Sends after which the work stops, whatever became of them, so what one debate can cost the site has an end even while a company is down.
   * It is then not said that no version could be made: the refusal stands as it was, and a new press starts the work again.
   */
  sendsMost: 60
});

/** No copy's digest: whatever was prepared was for another one. */
const NO_COPY = "0".repeat(64);

/** What is kept sealed for the person: the version, and what it changes as they read it. */
export type KeptVersion = Readonly<{ v: 1; version: CleanedVersion;
  /** The digest of the whole copy with the version in it: what the person's yes is bound to. */
  cleaned_digest: string;
  /** The debate's language, which says how a name in it may be bent. */
  language: string; changes: readonly ShownChange[]; dropped_sources: readonly ShownSource[] }>;

/** The copy a refused Make public was for, built again by the site's own work. */
export type CleanableCopy = Readonly<{ debate: PublicDebate; digest: string; answerId: string; answerVersion: number;
  /** The digest another copy of this debate has, by the same rule. */
  digestOf(debate: PublicDebate): string }>;
export type RefusedCopy = CleanableCopy & Readonly<{ runId: string; debateStand: string; refused: readonly RefusedKind[]; possiblyIllegal: boolean;
  /** The digest of the cleaned copy, when that is what was refused. */
  refusedVersion?: string }>;

export const cleanRefusalsOf = (refused: readonly RefusedKind[]): readonly CleanedVersionRefusal[] =>
  refused.map(({ kind, refusedFor }) => Object.freeze({ kind, refusedFor: Object.freeze([...refusedFor]) }));

type Proposals = Pick<PostgresCleanedVersionRepository, "readStand" | "begin" | "readDue" | "takeTry" | "holdTry" | "endTry" | "readCurrent" | "recordPartAnswer" | "noteUnanswered" | "finish"
  | "markOutOfDate" | "settle">;
export type CleanedVersionSweepDeps = Readonly<{
  proposals: Proposals;
  /** Sealed under the debate's own key, for this carrier and id; null: the debate's content is gone. */
  seal(runId: string, carrier: typeof CLEANED_VERSION_CARRIERS[keyof typeof CLEANED_VERSION_CARRIERS], id: string, value: unknown): Promise<SealedCleanedText | null>;
  open(runId: string, carrier: typeof CLEANED_VERSION_CARRIERS[keyof typeof CLEANED_VERSION_CARRIERS], id: string, content: SealedCleanedText["envelope"]): Promise<unknown>;
  /** Null: no such copy now (the answer moved on, a part could not be read, or the debate is gone). */
  copyOf(input: Readonly<{ runId: string; userId: string; ownerRef: string; answerId: string; answerVersion: number }>): Promise<CleanableCopy | "LATER" | null>;
  /** The AIs asked, in order, for one try. `mayAsk`: whether any of their gates would let a call through now. */
  ais(mine: () => boolean): Readonly<{ ports: readonly PublicationJudgePort[]; mayAsk(): Promise<boolean> }>;
  /** Two AIs of one company are not two opinions. */
  companyOf(port: PublicationJudgePort): string;
  /** The check every public copy goes through; the parts it allowed in an earlier try stand, as in Make public's own tries. */
  contentCheck(ports: readonly PublicationJudgePort[], earlier: Readonly<{ allowedBefore: ReadonlySet<string>; allowed: (key: string) => void }>): PublicationContentCheck;
  chargeOf(paid: PaidAnswer): number;
  /** One paid answer, on the debate: in its owner's quota, or the site's own cost. */
  recordSpend(call: PaidAnswer & Readonly<{ runId: string; payer: "PERSON" | "SITE"; chargeMicros: number }>): Promise<void>;
  current?: () => boolean;
  log?: (event: string, detail: Readonly<Record<string, unknown>>) => void;
  defaults?: Partial<Record<Exclude<keyof typeof CLEANED_VERSION_DEFAULTS, "waitSeconds">, number>>;
}>;

export type PaidAnswer = Readonly<{ providerRef: string; modelId: string; inputTokens: number; outputTokens: number }>;
/** What the site hears of each send: that it leaves (false: it does not), that an AI answered it, that the AI answered with no text to read. */
type SendsHeard = Readonly<{ beforeSend(): Promise<boolean>; answered(paid: PaidAnswer): void; useless(): Promise<void> }>;

/** One AI as the proposer asks it. */
function cleanAiOf(port: PublicationJudgePort, company: string, callMs: number, heard: SendsHeard): CleanAi {
  return Object.freeze({
    company,
    async send(packet): Promise<CleanSend> {
      if (!await heard.beforeSend()) return { ok: false, why: "STOP" };
      try {
        const reply = await port.complete({ packet, signal: AbortSignal.timeout(callMs) });
        heard.answered({ providerRef: port.providerRef, modelId: port.modelId, inputTokens: reply.usage?.input_tokens ?? 0, outputTokens: reply.usage?.output_tokens ?? 0 });
        return { ok: true, text: reply.text };
      } catch (error) {
        if (error instanceof PublicationJudgeFailure && error.answered) await heard.useless();
        // `noBackup`: a vendor that would not read the text (it answered so), or the gate's money stop.
        return { ok: false, why: !(error instanceof PublicationJudgeFailure) || !error.noBackup ? "NO_ANSWER" : error.answered ? "DECLINED" : "STOP" };
      }
    }
  });
}

/** A refusal opens a proposal, or finds the one that is there. */
export function openProposal(proposals: Pick<Proposals, "begin">, copy: RefusedCopy): Promise<CleanedVersionBegun> {
  return proposals.begin({ runId: copy.runId, newProposalId: randomUUID(), answerId: copy.answerId, answerVersion: copy.answerVersion, copyDigest: copy.digest,
    debateStand: copy.debateStand, refused: cleanRefusalsOf(copy.refused), possiblyIllegal: copy.possiblyIllegal, madeWith: CLEANED_VERSION_MADE_WITH,
    ...(copy.refusedVersion === undefined ? {} : { refusedVersion: copy.refusedVersion }) });
}

/** Both refusals, each kind once. */
export function joinedRefusals(first: readonly CleanedVersionRefusal[], second: readonly RefusedKind[]): readonly RefusedKind[] {
  const kinds = new Map<RefusedKind["kind"], Set<RefusedKind["refusedFor"][number]>>();
  for (const { kind, refusedFor } of [...first, ...second]) kinds.set(kind, new Set([...(kinds.get(kind) ?? []), ...refusedFor]));
  return [...kinds].map(([kind, refusedFor]) => Object.freeze({ kind, refusedFor: Object.freeze([...refusedFor]) }));
}

export type CleanedVersionSweep = Readonly<{ wake(): void; idle(): Promise<void> }>;

export function createCleanedVersionSweep(deps: CleanedVersionSweepDeps): CleanedVersionSweep {
  const limits = { ...CLEANED_VERSION_DEFAULTS, ...deps.defaults };
  const log = (event: string, detail: Readonly<Record<string, unknown>>): void => { try { deps.log?.(event, detail); } catch { /* A failing log sink costs nothing. */ } };
  const codeOf = (error: unknown): string => error instanceof Error ? error.name : "UNTYPED";
  const waitAfter = (tries: number): number => limits.waitSeconds[Math.min(tries, limits.waitSeconds.length) - 1] ?? 60;
  const working = new Map<string, Promise<void>>();
  let looking: Promise<void> | null = null;
  let again = false;
  let settledAfter: string | null = null;
  /** What the check already allowed of a version, while this server lives: a try that waited for an AI asks only the rest again. */
  const allowed = new Map<string, Set<string>>();

  /** The work ends without a version. Only answers nothing could be made of say that there is none. */
  async function giveUp(runId: string, proposalId: string, sends: number, useless: number): Promise<null> {
    const answered = useless >= limits.uselessAnswersMost;
    log(answered ? "CLEANED_VERSION_GIVEN_UP" : "CLEANED_VERSION_NOT_ANSWERED", { runId, sends, useless });
    allowed.delete(proposalId);
    if (answered) await deps.proposals.finish(proposalId, { outcome: "CANNOT" });
    else await deps.proposals.markOutOfDate(runId, NO_COPY);
    return null;
  }

  /** Null: over, one way or another. Else the seconds until the next try. */
  async function prepare(runId: string, taken: CleanedVersionTry): Promise<number | null> {
    const id = taken.proposal_id;
    let mine = true;
    const hold = async (): Promise<boolean> => {
      if (mine) mine = await deps.proposals.holdTry(id, taken.try_id, limits.holdSeconds);
      return mine;
    };
    const kept = await deps.proposals.readCurrent(runId);
    if (kept === null || kept.proposal_id !== id || kept.changed) return null;
    const copy = await deps.copyOf({ runId, userId: taken.user_id, ownerRef: taken.owner_ref, answerId: kept.answer_id, answerVersion: kept.answer_version });
    if (copy === "LATER") return waitAfter(taken.tries);
    if (copy === null || copy.digest !== kept.copy_digest) {
      await deps.proposals.markOutOfDate(runId, copy?.digest ?? NO_COPY);
      return null;
    }
    const input: CleanInput = { page: cleanInputPageOf(copy.debate), question: copy.debate.question, refused: kept.refused, possiblyIllegal: kept.possibly_illegal };
    // No stand-in can be put into a language that is not known, so no AI is paid to find that out.
    if (input.page.language.toLowerCase().split("-")[0] === "und") {
      await deps.proposals.finish(id, { outcome: "CANNOT" });
      log("CLEANED_VERSION_DONE", { runId, outcome: "CANNOT" });
      return null;
    }
    const answers = new Map<string, CleanAnswer>();
    for (const part of kept.part_answers) {
      answers.set(part.call_key, await deps.open(runId, CLEANED_VERSION_CARRIERS.partAnswer, cleanedPartSealIdOf(id, part.call_key), part.content) as CleanAnswer);
    }
    const { ports, mayAsk } = deps.ais(() => mine);
    let sent = kept.sends;
    let useless = kept.useless_answers;
    let silent = 0;
    /** Paid, and not yet known to be of use: the send after it says that it was not. */
    let paid: PaidAnswer | null = null;
    // What the person has paid for already, for this text: each task once, in whichever round.
    const personPaid = new Set<CleanAnswer["task"]>(kept.made_before ? ["PROPOSE", "CHECK"] : [...answers.values()].map((answer) => answer.task));
    const charge = async (call: PaidAnswer, payer: "PERSON" | "SITE"): Promise<void> => {
      // The answer was paid for: a charge that could not be written never loses it.
      try { await deps.recordSpend({ ...call, runId, payer, chargeMicros: deps.chargeOf(call) }); }
      catch (error) { log("CLEANED_VERSION_SPEND_UNRECORDED", { runId, code: codeOf(error) }); }
    };
    const noteUseless = async (chargeMicros: number): Promise<void> => {
      useless += 1;
      silent -= 1;
      await deps.proposals.noteUnanswered(id, 1, 1, chargeMicros);
    };
    const settlePaid = async (): Promise<void> => {
      const call = paid;
      paid = null;
      if (call === null) return;
      await noteUseless(deps.chargeOf(call));
      await charge(call, "SITE");
    };
    const asked = ports.map((port) => cleanAiOf(port, deps.companyOf(port), limits.callMs, {
      beforeSend: async () => {
        await settlePaid();
        if (useless >= limits.uselessAnswersMost || !await hold()) return false;
        sent += 1;
        silent += 1;
        return true;
      },
      answered: (call) => { paid = call; }, useless: () => noteUseless(0)
    }));
    for (;;) {
      const step = nextCleanStep(input, answers);
      if (step.kind === "DONE") return await ready(runId, taken, kept, copy, input, step.version, ports, hold, useless);
      for (const call of step.calls) {
        if (sent >= limits.sendsMost || useless >= limits.uselessAnswersMost) return await giveUp(runId, id, sent, useless);
        if (!await hold()) return null;
        if (ports.length === 0 || !await mayAsk()) return waitAfter(taken.tries);
        silent = 0;
        const reply = await askCleanCall(call, asked, cleanProposersOf(answers));
        if (reply.kind === "UNANSWERED") {
          await settlePaid();
          if (silent > 0) await deps.proposals.noteUnanswered(id, silent, 0, 0);
          log("CLEANED_VERSION_UNANSWERED", { runId, call: call.key, codes: reply.codes });
          if (!mine) return null;
          return useless >= limits.uselessAnswersMost ? await giveUp(runId, id, sent, useless) : waitAfter(taken.tries);
        }
        const answer = paid as PaidAnswer | null;
        paid = null;
        const content = await deps.seal(runId, CLEANED_VERSION_CARRIERS.partAnswer, cleanedPartSealIdOf(id, call.key), reply.answer);
        const stored = content === null ? "NOT_OPEN" : await deps.proposals.recordPartAnswer({ proposalId: id, callKey: call.key, sends: silent,
          spentMicros: answer === null ? 0 : deps.chargeOf(answer), content });
        // Kept first and charged after: a server that stops in between never makes the person pay for the same step again.
        if (answer !== null) await charge(answer, stored === "RECORDED" && !personPaid.has(call.task) ? "PERSON" : "SITE");
        personPaid.add(call.task);
        if (stored === "NOT_OPEN") return null;
        answers.set(call.key, reply.answer);
      }
    }
  }

  /** The version is made. Only one whose whole copy the check allows is offered; one it refuses is made again, with what it named. */
  async function ready(runId: string, taken: CleanedVersionTry, kept: CleanedVersionCurrent, copy: CleanableCopy, input: CleanInput, version: CleanedVersion,
    ports: readonly PublicationJudgePort[], hold: () => Promise<boolean>, useless: number): Promise<number | null> {
    const id = taken.proposal_id;
    const over = async (outcome: "NOTHING_TO_CHANGE" | "CANNOT" | "FOR_THE_TEAM"): Promise<null> => {
      allowed.delete(id);
      await deps.proposals.finish(id, { outcome });
      log("CLEANED_VERSION_DONE", { runId, outcome });
      return null;
    };
    // A version with a place no AI could put right has no way to its yes: the person could only read that something is missing.
    if (version.outcome !== "READY") return await over(version.outcome === "INCOMPLETE" ? "CANNOT" : version.outcome);
    const cleaned = cleanedCopyOf(copy.debate, version);
    if (cleaned === null) return await over("CANNOT");
    if (!await hold()) return null;
    const cleanedDigest = copy.digestOf(cleaned);
    const refusedNow = async (refused: readonly RefusedKind[], possiblyIllegal: boolean): Promise<null> => {
      const begun = await openProposal(deps.proposals, { ...copy, runId, debateStand: kept.debate_stand, refusedVersion: cleanedDigest,
        refused: joinedRefusals(kept.refused, refused), possiblyIllegal: kept.possibly_illegal || possiblyIllegal });
      log("CLEANED_VERSION_REFUSED", { runId, next: begun.outcome });
      return null;
    };
    // The same words the check refused before are not put to it again: AIs do not always answer the same.
    if (kept.refused_versions.includes(cleanedDigest)) return await refusedNow([], false);
    // As in Make public's own tries: a check in which an AI answered and no part more was allowed counts as an answer of no use.
    let replied = false, allowedMore = false;
    const heard = ports.map((port): PublicationJudgePort => ({ providerRef: port.providerRef, modelId: port.modelId, async complete(call) {
      try {
        const reply = await port.complete(call);
        replied = true;
        return reply;
      } catch (error) {
        if (error instanceof PublicationJudgeFailure && error.answered) replied = true;
        throw error;
      }
    } }));
    const before = allowed.get(id) ?? new Set<string>();
    allowed.set(id, before);
    const checked = await deps.contentCheck(heard, { allowedBefore: new Set(before), allowed: (key) => { allowedMore = true; before.add(key); } }).check({ runId, snapshot: cleaned });
    if (checked.outcome === "UNAVAILABLE") {
      if (checked.not_asked === true) return waitAfter(taken.tries);
      const noUse = replied && !allowedMore ? 1 : 0;
      await deps.proposals.noteUnanswered(id, 1, noUse, 0);
      return useless + noUse >= limits.uselessAnswersMost || kept.sends + 1 >= limits.sendsMost ? await giveUp(runId, id, kept.sends + 1, useless + noUse) : waitAfter(taken.tries);
    }
    allowed.delete(id);
    if (checked.outcome !== "ALLOW") return await refusedNow(checked.refused ?? [], checked.statement.ground === "TERMS_AND_POSSIBLY_ILLEGAL");
    const value: KeptVersion = { v: 1, version, cleaned_digest: cleanedDigest, language: input.page.language, ...((shown) => ({ changes: shown.changes, dropped_sources: shown.droppedSources }))(shownChangesOf(copy.debate, cleaned, version)) };
    const content = await deps.seal(runId, CLEANED_VERSION_CARRIERS.proposal, id, value);
    if (content === null) return null;
    const stored = await deps.proposals.finish(id, { outcome: "READY", content });
    log("CLEANED_VERSION_DONE", { runId, outcome: "READY", stored });
    return null;
  }

  async function one(runId: string): Promise<boolean> {
    const taken = await deps.proposals.takeTry(runId, limits.holdSeconds);
    if (taken === null) return false;
    let next: number | null;
    const renew = setInterval(() => { void deps.proposals.holdTry(taken.proposal_id, taken.try_id, limits.holdSeconds).catch(() => false); }, limits.holdEveryMs);
    renew.unref();
    try {
      next = await prepare(runId, taken);
    } catch (error) {
      log("CLEANED_VERSION_NOT_FINISHED", { runId, code: codeOf(error) });
      next = waitAfter(taken.tries);
    } finally {
      clearInterval(renew);
    }
    if (next !== null) await deps.proposals.endTry(taken.proposal_id, taken.try_id, next);
    return true;
  }

  function start(runId: string): void {
    working.set(runId, one(runId).catch((error: unknown) => {
      log("CLEANED_VERSION_NOT_FINISHED", { runId, code: codeOf(error) });
      return false;
    }).then((taken) => { working.delete(runId); if (taken) wake(); }));
  }

  async function look(): Promise<void> {
    do {
      again = false;
      try {
        for (const runId of await deps.proposals.readDue(limits.listedPerLook)) {
          if (working.size >= limits.atOnce) break;
          if (!working.has(runId)) start(runId);
        }
        settledAfter = (await deps.proposals.settle(settledAfter, limits.settledPerLook)).last;
      } catch (error) {
        log("CLEANED_VERSION_LOOK_FAILED", { code: codeOf(error) });
      }
    } while (again && deps.current?.() !== false);
  }

  function wake(): void {
    if (deps.current?.() === false) return;
    if (looking !== null) { again = true; return; }
    looking = look().finally(() => { looking = null; });
  }

  return Object.freeze({ wake, async idle() { while (looking !== null || working.size > 0) await Promise.all([looking, ...working.values()]); } });
}
