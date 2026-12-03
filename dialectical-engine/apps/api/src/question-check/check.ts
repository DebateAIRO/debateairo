import { randomUUID } from "node:crypto";
import { languageCheckChargeMicros } from "@debateai/budget";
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

export function createQuestionCheck(deps: {
  subjects: QuestionSubjects;
  port: () => QuestionCheckPort | null;
  deadlineMs: number;
  price: Readonly<{ input: number; output: number }> | null;
  spend: { record(entry: QuestionCheckSpendEntry): Promise<void> };
  dayPot: Readonly<{ ceilingMicros: number; spentMicros(day: string): Promise<number> }> | null;
  clock: () => Date;
  report: (line: Readonly<{ event: string; code: string }>) => void;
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
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          abort.abort();
          reject(new QuestionCheckFailure("QUESTION_CHECK_DEADLINE"));
        }, deps.deadlineMs);
      });
      const work = async (): Promise<QuestionCheckOutcome> => {
        if (deps.dayPot !== null) {
          try {
            const spent = await deps.dayPot.spentMicros(chargedOn);
            if (abort.signal.aborted) throw new QuestionCheckFailure("QUESTION_CHECK_DEADLINE");
            if (!Number.isFinite(spent) || spent >= deps.dayPot.ceilingMicros) {
              return deferredUnavailable("QUESTION_CHECK_BUDGET_REFUSED");
            }
          } catch {
            if (abort.signal.aborted) throw new QuestionCheckFailure("QUESTION_CHECK_DEADLINE");
            return deferredUnavailable("QUESTION_CHECK_BUDGET_REFUSED");
          }
        }
        if (abort.signal.aborted) throw new QuestionCheckFailure("QUESTION_CHECK_DEADLINE");
        const { packet, expectedCall } = buildQuestionCheckPacket(questionLine, subjects);
        let completion: Awaited<ReturnType<QuestionCheckPort["complete"]>> | undefined;
        let outcome: QuestionCheckOutcome;
        try {
          completion = await port.complete({ packet, signal: abort.signal });
          if (abort.signal.aborted) throw new QuestionCheckFailure("QUESTION_CHECK_DEADLINE");
          const answer = parseQuestionCheckAnswer(completion.text, expectedCall, subjectIds, alternativeRule);
          outcome = answer.ok ? outcomeOf(answer.subject, answer.healthy, answer.alternative) : deferredUnavailable(answer.code);
        } catch (error) {
          const code = error instanceof QuestionCheckFailure ? error.code
            : abort.signal.aborted ? "QUESTION_CHECK_DEADLINE"
            : "QUESTION_CHECK_TRANSPORT_FAILED";
          outcome = deferredUnavailable(code);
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
        return outcome;
      };
      try {
        const outcome = await Promise.race([work(), deadline]);
        if (outcome.outcome === "UNAVAILABLE") deps.report({ event: "api.question_check.unavailable", code: outcome.code });
        return outcome;
      } catch (error) {
        if (!abort.signal.aborted && !(error instanceof QuestionCheckFailure && error.code === "QUESTION_CHECK_DEADLINE")) throw error;
        return unavailable("QUESTION_CHECK_DEADLINE");
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    }
  };
}
