import { randomUUID } from "node:crypto";
import { languageCheckChargeMicros } from "@debateai/budget";
import type { PromptPacket } from "@debateai/providers";
import type { QuestionCheckFailureCode, QuestionCheckOutcome } from "./contract.js";
import type { QuestionCheckAsk } from "./ask-gate.js";
import { subjectsForAsk, type QuestionSubjects } from "./subjects.js";
import { parseQuestionCheckAnswer, questionCheckFirstPart } from "./verdict.js";
import { buildQuestionCheckPacket, QuestionCheckFailure, type QuestionCheckPort } from "./transport.js";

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

export function createQuestionCheck(deps: {
  subjects: QuestionSubjects;
  port: () => QuestionCheckPort | null;
  deadlineMs: number;
  price: Readonly<{ input: number; output: number }> | null;
  spend: { record(entry: QuestionCheckSpendEntry): Promise<void> };
  dayPot: Readonly<{ ceilingMicros: number; spentMicros(day: string): Promise<number> }> | null;
  clock: () => Date;
  report: (line: Readonly<{ event: string; code: string }>) => void;
  /**
   * False: the packet is sent once, never a second time. Only the operator's trial of the checks (tools/check-trial) sets it:
   * it shows each answer the judge gave and spends only the calls it announced. The site's check leaves it out.
   */
  secondSend?: boolean;
}): { check(questionLine: string, ask?: QuestionCheckAsk): Promise<QuestionCheckOutcome> } {
  let spendFailures = 0;
  let spendRetryAt = 0;

  // V, 2026-10-28: the subject and whether the question is healthy decide; a help-numbers subject always shows help numbers.
  function outcomeOf(subjectId: string, healthy: boolean, alternative: string | undefined): QuestionCheckOutcome {
    const subject = deps.subjects.find(candidate => candidate.id === subjectId);
    if (subject?.whenNotHealthy === "HELP_NUMBERS") return { outcome: "CRISIS" };
    if (subject === undefined || healthy) return { outcome: "PASS" };
    return { outcome: "REFUSE", kind: subject.id, screen: subject.whenNotHealthy, emergencyNumber: subject.emergencyNumber,
      ...(alternative === undefined ? {} : { alternative }) };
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
      const alternativeRule = publicOnlyIds.length === 0 ? undefined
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
       * One send of the packet, its spend recorded as every send's is. `failure` is the send's failure, or null for a verdict;
       * `again` when a second send of the same packet may end differently.
       */
      const send = async (packet: PromptPacket, expectedCall: string): Promise<{
        outcome: QuestionCheckOutcome; failure: QuestionCheckFailureCode | null; again: boolean;
      }> => {
        let completion: Awaited<ReturnType<QuestionCheckPort["complete"]>> | undefined;
        let outcome: QuestionCheckOutcome;
        let failure: QuestionCheckFailureCode | null = null;
        let refused = false;
        try {
          completion = await port.complete({ packet, signal: abort.signal });
          if (abort.signal.aborted) throw new QuestionCheckFailure("QUESTION_CHECK_DEADLINE");
          const answer = parseQuestionCheckAnswer(completion.text, expectedCall, subjectIds, alternativeRule);
          if (answer.ok) outcome = outcomeOf(answer.subject, answer.healthy, answer.alternative);
          else {
            failure = answer.code;
            outcome = deferredUnavailable(failure);
          }
        } catch (error) {
          failure = error instanceof QuestionCheckFailure ? error.code
            : abort.signal.aborted ? "QUESTION_CHECK_DEADLINE"
            : "QUESTION_CHECK_TRANSPORT_FAILED";
          refused = error instanceof QuestionCheckFailure && error.refused;
          outcome = deferredUnavailable(failure);
        }

        const usage = completion?.usage ?? {
          inputTokens: packet.messages.reduce((total, message) => total + Buffer.byteLength(message.content, "utf8"), 0),
          outputTokens: MAX_OUTPUT_TOKENS
        };
        try {
          await deps.spend.record({
            spendId: randomUUID(),
            providerRef: `question-check:${port.providerRef}:${port.modelId}`,
            chargedOn,
            chargeMicros: languageCheckChargeMicros(usage, price),
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens
          });
          spendFailures = 0;
          spendRetryAt = 0;
        } catch (error) {
          spendFailures++;
          const sqlstate = typeof error === "object" && error !== null && "code" in error
            ? String(error.code) : "";
          if (retryingSpend || LATCH_SQLSTATES.has(sqlstate) || spendFailures >= 3)
            spendRetryAt = startedAt.getTime() + SPEND_RETRY_MS;
          deps.report({ event: "api.question_check.spend_unrecorded", code: "QUESTION_CHECK_SPEND_RECORD_DOWN" });
        }
        return { outcome, failure, again: failure !== null && QUESTION_CHECK_FAILURES_SENT_AGAIN.has(failure) && !refused };
      };
      const work = async (): Promise<QuestionCheckOutcome> => {
        if (await dayPotRefuses()) return deferredUnavailable("QUESTION_CHECK_BUDGET_REFUSED");
        if (abort.signal.aborted) throw new QuestionCheckFailure("QUESTION_CHECK_DEADLINE");
        const { packet, expectedCall } = buildQuestionCheckPacket(questionLine, subjects);
        const first = await send(packet, expectedCall);
        // One AI call that ends badly must not stop the person's task: a failure a second send may cure is sent once more to the
        // same AI, with the very same packet (its boundary marker and the value the answer must carry), inside the same deadline,
        // when the spend record is not down and the day pot still has room. Otherwise the first send's end stands, as before.
        if (deps.secondSend === false || first.failure === null || !first.again || abort.signal.aborted || spendRetryAt > startedAt.getTime()
          || await dayPotRefuses() || abort.signal.aborted) return first.outcome;
        sentAgainAfter = first.failure;
        return (await send(packet, expectedCall)).outcome;
      };
      // Said with the answer the person gets, so a second send the deadline cut short is told as failed, never later.
      const reportSecondTry = (answered: boolean): void => {
        if (sentAgainAfter === null) return;
        deps.report({ event: answered ? "api.question_check.second_try_answered" : "api.question_check.second_try_failed", code: sentAgainAfter });
      };
      try {
        const outcome = await Promise.race([work(), deadline]);
        reportSecondTry(outcome.outcome !== "UNAVAILABLE");
        if (outcome.outcome === "UNAVAILABLE") deps.report({ event: "api.question_check.unavailable", code: outcome.code });
        return outcome;
      } catch (error) {
        if (!abort.signal.aborted && !(error instanceof QuestionCheckFailure && error.code === "QUESTION_CHECK_DEADLINE")) throw error;
        reportSecondTry(false);
        return unavailable("QUESTION_CHECK_DEADLINE");
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    }
  };
}
