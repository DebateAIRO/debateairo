import { randomUUID } from "node:crypto";
import { languageCheckChargeMicros } from "@debateai/budget";
import type { PromptPacket } from "@debateai/providers";
import type { CheckSend } from "../check-charge.js";
import type { QuestionCheckFailureCode, QuestionCheckOutcome } from "./contract.js";
import type { QuestionCheckAsk } from "./ask-gate.js";
import { subjectsForAsk, type QuestionSubjects } from "./subjects.js";
import { parseQuestionCheckAnswer, questionCheckFirstPart } from "./verdict.js";
import { buildQuestionCheckPacket, QuestionCheckFailure, type QuestionCheckPort } from "./transport.js";
import type { FastCheckUsage } from "../question-language/transport.js";

export type QuestionCheckSpendEntry = Readonly<{
  spendId: string;
  providerRef: string;
  chargedOn: string;
  chargeMicros: number;
  inputTokens: number;
  outputTokens: number;
}>;

// apps/api/src/support/model.ts:38 fixes max_tokens at 16,000.
const MAX_OUTPUT_TOKENS = 16_000;
const LATCH_SQLSTATES = new Set(["42501", "42883", "23514"]);
const SPEND_RETRY_MS = 5 * 60_000;

/**
 * The failures a second send of the same packet may end differently, so the check sends it once more. Sent again:
 * QUESTION_CHECK_TRANSPORT_FAILED (the call did not come back with an answer: a lost line, an empty reply, a busy gate),
 * QUESTION_CHECK_HTTP_STATUS (the vendor was busy or failed; a status that refuses the request itself comes marked `refused` by
 * the transport), QUESTION_CHECK_ANSWER_NOT_JSON and QUESTION_CHECK_ANSWER_SCHEMA (an answer that could not be read, was cut off,
 * or was outside the answer form: never a verdict). Never sent again: QUESTION_CHECK_NOT_CONFIGURED (no check to send to),
 * QUESTION_CHECK_DOOR_REFUSED (the packet itself is refused before it leaves, and would be again), QUESTION_CHECK_DEADLINE (the
 * check's time is up), QUESTION_CHECK_BUDGET_REFUSED and QUESTION_CHECK_SPEND_RECORD_DOWN (money: the day pot is full, or the
 * spend record cannot be written). A readable answer, PASS, REFUSE or CRISIS, is never sent again.
 */
const QUESTION_CHECK_FAILURES_SENT_AGAIN: ReadonlySet<QuestionCheckFailureCode> = new Set<QuestionCheckFailureCode>([
  "QUESTION_CHECK_TRANSPORT_FAILED", "QUESTION_CHECK_HTTP_STATUS", "QUESTION_CHECK_ANSWER_NOT_JSON", "QUESTION_CHECK_ANSWER_SCHEMA"
]);

/**
 * An AI the check asks after its first AI's sends gave no readable verdict (transport.ts QUESTION_CHECK_BACKUP_AIS), with the
 * price its own sends are recorded at.
 */
export type QuestionCheckBackup = Readonly<{ port: QuestionCheckPort; price: Readonly<{ input: number; output: number }> }>;

export function createQuestionCheck(deps: {
  subjects: QuestionSubjects;
  port: () => QuestionCheckPort | null;
  deadlineMs: number;
  price: Readonly<{ input: number; output: number }> | null;
  spend: { record(entry: QuestionCheckSpendEntry): Promise<void> };
  /**
   * The gates pay the calls, so the site's record holds only what a gate was paid for: a call refused before it was sent has none. And a record
   * that fails is said and closes nothing: the gate has the money and its own limits, and a person's question does not wait for our book.
   */
  gatesPay?: boolean;
  dayPot: Readonly<{ ceilingMicros: number; spentMicros(day: string): Promise<number> }> | null;
  clock: () => Date;
  report: (line: Readonly<{ event: string; code: string }>) => void;
  /**
   * The AIs asked, in turn, each once, when the first AI's sends gave no readable verdict and its last failure is one another AI
   * may end differently: on QUESTION_CHECK_FAILURES_SENT_AGAIN's list, including one the same AI would meet again (a halted
   * gate, a model it does not serve now, a status that refuses its request), but never a money stop or a vendor that declined
   * to answer (`noBackup`). Each is sent the same packet, inside the same deadline, with the day pot asked first as before every
   * send. Only a site with the gates has any (compose.ts); without them the check asks its one AI, as before.
   */
  backups?: readonly QuestionCheckBackup[];
  /**
   * False: the packet is sent once, to the first AI only: never a second time, never to a backup. Only the operator's trial of
   * the checks (tools/check-trial) sets it: it shows each answer the judge gave and spends only the calls it announced. The
   * site's check leaves it out.
   */
  secondSend?: boolean;
}): { check(questionLine: string, ask?: QuestionCheckAsk): Promise<QuestionCheckOutcome> } {
  let spendFailures = 0;
  let spendRetryAt = 0;

  // V, 2026-10-28: the subject and whether the question is healthy decide; a help-numbers subject always shows help numbers.
  function outcomeOf(subjectId: string, healthy: boolean, alternative: string | undefined,
    found: Extract<QuestionCheckOutcome, { outcome: "REFUSE" }>["found"]): QuestionCheckOutcome {
    const subject = deps.subjects.find(candidate => candidate.id === subjectId);
    if (subject?.whenNotHealthy === "HELP_NUMBERS") return { outcome: "CRISIS" };
    if (subject === undefined || healthy) return { outcome: "PASS" };
    return { outcome: "REFUSE", kind: subject.id, screen: subject.whenNotHealthy, emergencyNumber: subject.emergencyNumber,
      ...(alternative === undefined ? {} : { alternative }), ...(found === undefined ? {} : { found }) };
  }

  function unavailable(code: QuestionCheckFailureCode): QuestionCheckOutcome {
    deps.report({ event: "api.question_check.unavailable", code });
    return { outcome: "UNAVAILABLE", code };
  }

  return {
    async check(questionLine, ask = {}) {
      // The subjects judged only for text that will be public are given to the judge for such an ask alone; it may name only those given.
      const subjects = subjectsForAsk(deps.subjects, ask.textGoesPublic === true);
      const subjectIds = subjects.map(subject => subject.id);
      // Only such an ask's answer may offer a wording without what was refused, and only beside one of those subjects.
      const publicOnlyIds = subjects.filter(subject => subject.publicOnly).map(subject => subject.id);
      // A dig on a public debate is judged text by text (its typed texts apart from the rest), and its answer names the typed texts it
      // found details in; every other ask that will be public may carry one wording of its first part, as before.
      // Without a subject for public text there is nothing to name text by text: the typed texts and the context are judged together as
      // one text, as before the texts were told apart, so no pick or path goes unjudged.
      const typed = publicOnlyIds.length === 0 ? undefined : ask.typed;
      if (typed === undefined && ask.typed !== undefined) {
        questionLine = [...ask.typed.typed, ...ask.typed.context].map((one) => one.text).join("\n\n");
      }
      const typedRule = typed === undefined ? undefined
        : Object.freeze({ subjectIds: publicOnlyIds, texts: typed.compareWith, contextIds: new Set(typed.context.map((one) => one.id)),
          contextHolds: typed.contextHolds });
      const alternativeRule = publicOnlyIds.length === 0 || typed !== undefined ? undefined
        : Object.freeze({ subjectIds: publicOnlyIds, firstPart: questionCheckFirstPart(questionLine) });
      const port = deps.port();
      const price = deps.price;
      if (port === null || price === null) return unavailable("QUESTION_CHECK_NOT_CONFIGURED");
      const startedAt = deps.clock();
      if (spendRetryAt > startedAt.getTime()) return unavailable("QUESTION_CHECK_SPEND_RECORD_DOWN");
      const retryingSpend = spendRetryAt !== 0;
      const chargedOn = startedAt.toISOString().slice(0, 10);
      const abort = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deferredUnavailable = (code: QuestionCheckFailureCode): QuestionCheckOutcome => ({ outcome: "UNAVAILABLE", code });
      // The first send's failure, once the same packet is sent a second time.
      let sentAgainAfter: QuestionCheckFailureCode | null = null;
      // The first AI's last failure, once a backup is asked, and which backup (0 or 1) gave the readable answer.
      let backupsAfter: QuestionCheckFailureCode | null = null;
      let answeredByBackup: number | null = null;
      // Sends that went out, and those whose answer refused for details that could identify a person while naming no typed text: naming
      // only context texts (the details are in what the person did not write), or naming no text the server gave.
      let sends = 0;
      let namedNothing = 0;
      let namedContext = 0;
      const siteRecord = async (entry: QuestionCheckSpendEntry): Promise<void> => {
        try {
          await deps.spend.record(entry);
          spendFailures = 0;
          spendRetryAt = 0;
        } catch (error) {
          spendFailures++;
          const sqlstate = typeof error === "object" && error !== null && "code" in error
            ? String(error.code) : "";
          if (deps.gatesPay !== true && (retryingSpend || LATCH_SQLSTATES.has(sqlstate) || spendFailures >= 3))
            spendRetryAt = startedAt.getTime() + SPEND_RETRY_MS;
          deps.report({ event: "api.question_check.spend_unrecorded", code: "QUESTION_CHECK_SPEND_RECORD_DOWN" });
        }
      };
      // With a person's bill, whose cost a call is depends on the check's end, so the calls wait for it: the person's when the text passed (as
      // far as the vendor named its counts), else the site's. Null: the end is known, or there is no bill, and each call is the site's at once.
      let waiting: { send: CheckSend | null; entry: QuestionCheckSpendEntry }[] | null = ask.bill === undefined ? null : [];
      const settle = async (passed: boolean): Promise<void> => {
        const calls = waiting ?? [];
        waiting = null;
        for (const { send, entry } of calls) {
          if (passed && send !== null) await ask.bill!.count(send, () => siteRecord(entry));
          else await siteRecord(entry);
        }
      };
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          abort.abort();
          reject(new QuestionCheckFailure("QUESTION_CHECK_DEADLINE"));
        }, deps.deadlineMs);
      });
      /** The day pot, asked before each send: true when it has no room (or cannot say). */
      const dayPotRefuses = async (): Promise<boolean> => {
        if (deps.dayPot === null) return false;
        try {
          const spent = await deps.dayPot.spentMicros(chargedOn);
          if (abort.signal.aborted) throw new QuestionCheckFailure("QUESTION_CHECK_DEADLINE");
          return !Number.isFinite(spent) || spent >= deps.dayPot.ceilingMicros;
        } catch {
          if (abort.signal.aborted) throw new QuestionCheckFailure("QUESTION_CHECK_DEADLINE");
          return true;
        }
      };
      /**
       * One send of the packet to one AI, its spend recorded at that AI's price as every send's is. `failure` is the send's
       * failure, or null for a verdict; `again` when a second send of the same packet to the same AI may end differently;
       * `backup` when another AI may; `slotsFull` when the gate's slots stayed full for its whole slot wait.
       */
      const send = async (to: QuestionCheckBackup, packet: PromptPacket, expectedCall: string): Promise<{
        outcome: QuestionCheckOutcome; failure: QuestionCheckFailureCode | null; again: boolean; backup: boolean; slotsFull: boolean;
      }> => {
        let completion: Awaited<ReturnType<QuestionCheckPort["complete"]>> | undefined;
        let outcome: QuestionCheckOutcome;
        let failure: QuestionCheckFailureCode | null = null;
        let refused = false;
        let noBackup = false;
        let slotsFull = false;
        const costOf = (usage: Readonly<{ inputTokens: number; outputTokens: number }>) => {
          const counts = { chargeMicros: languageCheckChargeMicros(usage, to.price), inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
          const entry: QuestionCheckSpendEntry = { spendId: randomUUID(), providerRef: `question-check:${to.port.providerRef}:${to.port.modelId}`, chargedOn, ...counts };
          return { counts, entry };
        };
        // What the gate was paid for this send; null once the send has ended, and what is told then (an answer after the check gave up) is the site's.
        let told: FastCheckUsage[] | null = [];
        const paid = async (usage: FastCheckUsage): Promise<void> => {
          if (told === null) await siteRecord(costOf(usage).entry);
          else told.push(usage);
        };
        sends += 1;
        try {
          completion = await to.port.complete({ packet, signal: abort.signal, ...(deps.gatesPay === true ? { paid } : {}) });
          if (abort.signal.aborted) throw new QuestionCheckFailure("QUESTION_CHECK_DEADLINE");
          const answer = parseQuestionCheckAnswer(completion.text, expectedCall, subjectIds, alternativeRule, typedRule);
          if (answer.ok) outcome = outcomeOf(answer.subject, answer.healthy, answer.alternative, answer.found);
          else {
            if (answer.namesNothing === true) namedNothing += 1;
            if (answer.namedContext === true) namedContext += 1;
            failure = answer.code;
            outcome = deferredUnavailable(failure);
          }
        } catch (error) {
          failure = error instanceof QuestionCheckFailure ? error.code
            : abort.signal.aborted ? "QUESTION_CHECK_DEADLINE"
            : "QUESTION_CHECK_TRANSPORT_FAILED";
          refused = error instanceof QuestionCheckFailure && error.refused;
          noBackup = error instanceof QuestionCheckFailure && error.noBackup;
          slotsFull = error instanceof QuestionCheckFailure && error.slotsFull;
          outcome = deferredUnavailable(failure);
        }

        // A person pays only for a reply whose text the site had, by its vendor's counts.
        const paidFor = deps.gatesPay === true ? told : [completion?.usage ?? {
          inputTokens: packet.messages.reduce((total, message) => total + Buffer.byteLength(message.content, "utf8"), 0),
          outputTokens: MAX_OUTPUT_TOKENS
        }];
        told = null;
        for (const usage of paidFor) {
          const { counts, entry } = costOf(usage);
          if (waiting === null) await siteRecord(entry);
          else waiting.push({ send: completion?.usage === undefined ? null : { provider: to.port.providerRef, model: to.port.modelId, ...counts }, entry });
        }
        const cures = failure !== null && QUESTION_CHECK_FAILURES_SENT_AGAIN.has(failure);
        return { outcome, failure, again: cures && !refused, backup: cures && !noBackup, slotsFull };
      };
      const work = async (): Promise<QuestionCheckOutcome> => {
        if (await dayPotRefuses()) return deferredUnavailable("QUESTION_CHECK_BUDGET_REFUSED");
        if (abort.signal.aborted) throw new QuestionCheckFailure("QUESTION_CHECK_DEADLINE");
        const { packet, expectedCall } = buildQuestionCheckPacket(questionLine, subjects, typed);
        const firstAi: QuestionCheckBackup = { port, price };
        /** Whether one more send may go out at all: time left, the spend record up, and room in the day pot (asked last). */
        const mayStillSend = async (): Promise<boolean> =>
          !abort.signal.aborted && spendRetryAt <= startedAt.getTime() && !(await dayPotRefuses()) && !abort.signal.aborted;
        let last = await send(firstAi, packet, expectedCall);
        // One AI call that ends badly must not stop the person's task: a failure a second send may cure is sent once more to the
        // same AI, with the very same packet (its boundary marker and the value the answer must carry), inside the same deadline,
        // when the spend record is not down and the day pot still has room. Otherwise the first send's end stands, as before.
        // A first send the gate refused because its slots stayed full for its whole slot wait goes to the first backup instead,
        // when there is one: sent to the same gate again it would most likely wait that long again, and leave the backup no time.
        // Every answer refused for details that could identify a person and named no typed text:
        // - each named only texts of the context: the details are in what the person did not write, so there is nothing for them to
        //   change, and the dig starts; the check after it runs decides what of it may go public;
        // - each named no text the server gave: nobody can say where the details are, so nothing starts, and every typed text is marked
        //   (with no rewrite) for the person to look over;
        // - tries of both kinds, or with any other end: that end stands (nothing starts when no try could be read).
        const finalOf = (outcome: QuestionCheckOutcome): QuestionCheckOutcome => {
          if (outcome.outcome !== "UNAVAILABLE" || sends === 0 || typedRule === undefined) return outcome;
          if (namedContext === sends) {
            deps.report({ event: "api.question_check.named_context_only", code: outcome.code });
            return { outcome: "PASS" };
          }
          if (namedNothing !== sends) return outcome;
          deps.report({ event: "api.question_check.named_no_text", code: outcome.code });
          return outcomeOf(publicOnlyIds[0]!, false, undefined, [...typedRule.texts.keys()].map((id) => Object.freeze({ id })));
        };
        if (deps.secondSend === false || last.failure === null) return finalOf(last.outcome);
        const backups = deps.backups ?? [];
        if (last.again && !(last.slotsFull && backups.length > 0) && await mayStillSend()) {
          sentAgainAfter = last.failure;
          last = await send(firstAi, packet, expectedCall);
        }
        // Then the backups, in their order, each once, with the same packet: only while there is no readable verdict and the
        // last failure is one another AI may end differently, and by the same money and time rules as every send.
        for (const [position, backup] of backups.entries()) {
          if (last.failure === null || !last.backup || !(await mayStillSend())) break;
          backupsAfter ??= last.failure;
          last = await send(backup, packet, expectedCall);
          if (last.failure === null) answeredByBackup = position;
        }
        return finalOf(last.outcome);
      };
      // Said with the answer the person gets, so a send the deadline cut short is told as failed, never later. The second try
      // answered when the first AI's second send gave the readable answer, not when a backup did.
      const reportSecondTry = (answered: boolean): void => {
        if (sentAgainAfter === null) return;
        deps.report({ event: answered ? "api.question_check.second_try_answered" : "api.question_check.second_try_failed", code: sentAgainAfter });
      };
      const reportBackups = (answered: boolean): void => {
        if (backupsAfter === null) return;
        deps.report({ event: !answered ? "api.question_check.backups_failed" : answeredByBackup === 0
          ? "api.question_check.first_backup_answered" : "api.question_check.second_backup_answered", code: backupsAfter });
      };
      try {
        const outcome = await Promise.race([work(), deadline]);
        reportSecondTry(outcome.outcome !== "UNAVAILABLE" && answeredByBackup === null);
        reportBackups(outcome.outcome !== "UNAVAILABLE");
        if (outcome.outcome === "UNAVAILABLE") deps.report({ event: "api.question_check.unavailable", code: outcome.code });
        await settle(outcome.outcome === "PASS");
        return outcome;
      } catch (error) {
        if (!abort.signal.aborted && !(error instanceof QuestionCheckFailure && error.code === "QUESTION_CHECK_DEADLINE")) throw error;
        reportSecondTry(false);
        reportBackups(false);
        // The person's answer does not wait for what the site records of a check that ran out of time.
        void settle(false).catch(() => undefined);
        return unavailable("QUESTION_CHECK_DEADLINE");
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    }
  };
}
