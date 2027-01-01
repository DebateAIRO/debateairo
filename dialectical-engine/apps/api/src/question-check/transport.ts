import { TypedDomainError } from "@debateai/kernel";
import { buildFramedPrompt, PREVIEW_ANTHROPIC_MESSAGES_URL, type PromptPacket } from "@debateai/providers";
import type { QuestionLanguageFastCheck } from "@debateai/register";
import { createSupportModelAdapter, type SupportModelTarget } from "../support/model.js";
import {
  CHECK_BACKUP_AIS_CHOSEN, ContentCheckGateFailure, createChatCompletionsCheckGateCall, replyDeclined, replyRefusedAgain, statusMayPassAgain,
  vendorRefusedRequest, watchForRefusal, type CheckBackupAi
} from "../publication-check/gate-transport.js";
import { judgeCallValue } from "../publication-check/verdict.js";
import { anthropicFastCheckTransport, type FastCheckUsage } from "../question-language/transport.js";
import { type QuestionCheckFailureCode } from "./contract.js";
import { questionCheckContract } from "./instruction.js";
import type { QuestionSubjects } from "./subjects.js";
import type { TypedTextsForCheck } from "./typed-texts.js";

export const QUESTION_CHECK_MODEL = "claude-haiku-5-5";

/**
 * THE QUESTION CHECK'S BACKUP AIS, in the order they are asked after the first AI's sends gave no readable verdict
 * (publication-check/gate-transport.ts reachableCheckBackups says what an entry must be): CHECK_BACKUP_AIS_CHOSEN, which says why
 * those two. To pick other models, put any order of reviewed rows a line-up may seat here, with a level on each row's menu; to
 * ask the first AI only, leave it empty.
 * Any AI provider on the Provider Register may be given a check, and the Register must list a provider, confirmed, before it is
 * asked: a provider added here is listed there first.
 */
export const QUESTION_CHECK_BACKUP_AIS: readonly CheckBackupAi[] = CHECK_BACKUP_AIS_CHOSEN;
// apps/api/src/support/model.ts:38 fixes the hosted max_tokens at 16,000; the preview asks for the same bound.
const PREVIEW_MAX_OUTPUT_TOKENS = 16_000;
const ADAPTER_BACKSTOP_MARGIN_MS = 10_000;
const QUESTION_CHECK_DIAGNOSTIC_PREFIX = "QUESTION_CHECK:";

export function questionCheckTarget(target: SupportModelTarget | undefined): SupportModelTarget | null {
  return target?.model === QUESTION_CHECK_MODEL ? target : null;
}

export interface QuestionCheckPort {
  readonly providerRef: string;
  readonly modelId: string;
  /**
   * `paid` is heard on the gate road alone, once for each call its gate was paid for: also one whose answer was good for nothing, and one that
   * ends after the check has given up.
   */
  complete(input: { packet: PromptPacket; signal: AbortSignal; paid?: (usage: FastCheckUsage) => Promise<void> }): Promise<{
    text: string;
    usage?: { inputTokens: number; outputTokens: number };
  }>;
}

export class QuestionCheckFailure extends Error {
  /**
   * `refused`: the transport knows the same call sent again meets the same refusal (publication-check/gate-transport.ts).
   * `noBackup`: no other AI is asked after this failure: a money stop at the gate, or a vendor that declined to answer.
   * `slotsFull`: the gate's slots stayed full for its whole slot wait (publication-check/gate-transport.ts gateSlotsFull): with a
   * backup, the check asks the backup at once instead of this AI a second time.
   */
  constructor(readonly code: QuestionCheckFailureCode, readonly refused = false, readonly noBackup = false, readonly slotsFull = false) {
    super(code);
    this.name = "QuestionCheckFailure";
  }
}

/**
 * The packet for one ask. With `typed` (a dig on a public debate) the judge reads the typed texts, each with its id, and the context
 * apart, both as JSON, under the typed-texts frame name; without it, the question line, as always.
 */
export function buildQuestionCheckPacket(questionLine: string, subjects: QuestionSubjects, typed?: TypedTextsForCheck): { packet: PromptPacket; expectedCall: string } {
  const framed = buildFramedPrompt({
    contract: questionCheckContract(subjects, typed !== undefined),
    material: typed === undefined ? [{ name: "question", content: questionLine }]
      : [{ name: "typed", content: JSON.stringify(typed.typed.map((one) => ({ id: one.id, text: one.text }))) },
        ...(typed.context.length === 0 ? [] : [{ name: "context", content: JSON.stringify(typed.context.map((one) => ({ id: one.id, text: one.text }))) }])]
  });
  return { packet: framed.packet, expectedCall: judgeCallValue(framed.fence) };
}

export function createQuestionCheckTransport(target: SupportModelTarget, options: {
  readAuthorizationHeader: (path: string) => string;
  deadlineMs: number;
  fetchImplementation?: typeof fetch;
  reportDiagnostic?: (d: Readonly<{ code: string }>) => void;
}): QuestionCheckPort {
  const backstopMs = options.deadlineMs + ADAPTER_BACKSTOP_MARGIN_MS;
  return {
    providerRef: target.providerRef,
    modelId: target.model,
    async complete(input) {
      let httpStatus: number | undefined;
      try {
        const adapter = createSupportModelAdapter(target, {
          readAuthorizationHeader: options.readAuthorizationHeader,
          timeoutMs: backstopMs,
          ...(options.reportDiagnostic === undefined ? {} : {
            reportDiagnostic: (diagnostic: Readonly<{ code: string }>) =>
              options.reportDiagnostic?.({ code: `${QUESTION_CHECK_DIAGNOSTIC_PREFIX}${diagnostic.code}` })
          }),
          fetchImplementation: async (url, init) => {
            const response = await (options.fetchImplementation ?? fetch)(url, init);
            httpStatus = response.status;
            return response;
          }
        });
        const result = await adapter.complete({ ...input, language: "en" });
        const inputTokens = result.usage?.input_tokens;
        const outputTokens = result.usage?.output_tokens;
        const usage = typeof inputTokens === "number" && Number.isInteger(inputTokens) && inputTokens >= 0
          && typeof outputTokens === "number" && Number.isInteger(outputTokens) && outputTokens >= 0
          ? { inputTokens, outputTokens }
          : undefined;
        return { text: result.text, ...(usage === undefined ? {} : { usage }) };
      } catch (error) {
        const code = typeof error === "object" && error !== null && "code" in error
          ? String(error.code) : "";
        const failure: QuestionCheckFailureCode = code.startsWith("PROMPT_") ? "QUESTION_CHECK_DOOR_REFUSED"
          : input.signal.aborted ? "QUESTION_CHECK_DEADLINE"
          : code === "SUPPORT_MODEL_LENGTH_EXCEEDED" ? "QUESTION_CHECK_ANSWER_NOT_JSON"
          : httpStatus !== undefined && (httpStatus < 200 || httpStatus > 299) ? "QUESTION_CHECK_HTTP_STATUS"
          : "QUESTION_CHECK_TRANSPORT_FAILED";
        const status = failure === "QUESTION_CHECK_HTTP_STATUS" ? httpStatus! : null;
        throw new QuestionCheckFailure(failure, status !== null && !statusMayPassAgain(status), status !== null && vendorRefusedRequest(status));
      }
    }
  };
}

/**
 * Ruling L-ROUTE on the preview (R22's first debate, 2026-11-02): the check goes through the Anthropic gate, as the
 * language check and ask-clarify do. `fetch` is the guarded fetch: the gate adds the key, reserves and settles the call,
 * and the API holds no key. The effort is the gate's lowest reviewed one (the hosted adapter sends none, which the gate
 * refuses). The vendor's own counts are returned for the person's quota (check-charge.ts); what the gate was paid is told to `paid`, which the
 * check records as the site's own cost wherever the person does not pay it.
 */
export function createPreviewQuestionCheckTransport(options: { fetch: typeof fetch; deadlineMs: number }): QuestionCheckPort {
  const settings: QuestionLanguageFastCheck = Object.freeze({
    provider: "anthropic", model: QUESTION_CHECK_MODEL, effort: "low", timeoutMs: options.deadlineMs,
    maxOutputTokens: PREVIEW_MAX_OUTPUT_TOKENS, priceMicrosUsdPerMillionTokens: Object.freeze({ input: 0, output: 0 })
  });
  return {
    providerRef: "anthropic",
    modelId: QUESTION_CHECK_MODEL,
    async complete(input) {
      // The send below folds whatever the guarded fetch threw into one code; watched, the fetch still tells a refusal the same
      // call meets again (the gate's day used up, its stop, a halted gate) from a line that failed.
      const watched = watchForRefusal(options.fetch);
      let usage: Readonly<{ inputTokens: number; outputTokens: number }> | undefined;
      const send = anthropicFastCheckTransport({ fetch: watched.fetch, url: PREVIEW_ANTHROPIC_MESSAGES_URL, credential: undefined, settings,
        onUsage: async (told) => {
          if (!told.projected) usage = { inputTokens: told.inputTokens, outputTokens: told.outputTokens };
          await input.paid?.(told);
        } });
      try {
        const text = await send(input);
        return { text, ...(usage === undefined ? {} : { usage }) };
      } catch (error) {
        const code = error instanceof TypedDomainError ? error.code : "";
        const failure: QuestionCheckFailureCode = code.startsWith("PROMPT_") ? "QUESTION_CHECK_DOOR_REFUSED"
          : input.signal.aborted ? "QUESTION_CHECK_DEADLINE"
          : code.startsWith("QUESTION_LANGUAGE_FAST_CHECK_HTTP_") ? "QUESTION_CHECK_HTTP_STATUS"
          : "QUESTION_CHECK_TRANSPORT_FAILED";
        const status = failure === "QUESTION_CHECK_HTTP_STATUS" ? Number(code.slice("QUESTION_LANGUAGE_FAST_CHECK_HTTP_".length)) : null;
        const refused = status !== null ? !statusMayPassAgain(status) : watched.refused() || replyRefusedAgain(error);
        const noBackup = status !== null ? vendorRefusedRequest(status) : watched.moneyStop() || replyDeclined(error);
        throw new QuestionCheckFailure(failure, refused, noBackup, watched.slotsFull());
      }
    }
  };
}

/**
 * One of the question check's backups on the gate route (QUESTION_CHECK_BACKUP_AIS), through its own gate on the chat-completions
 * wire (publication-check/gate-transport.ts createChatCompletionsCheckGateCall), with the packet the first AI was sent. `fetch`
 * is the question check's guarded fetch, which is never handed the check's time limit (its gate ports tear the line down on an
 * abort): the limit is raced, and a call the gate already took is delivered and dropped, as the first AI's is. As on the first
 * AI's route, the vendor's counts are returned for the person's quota, and what the backup's gate was paid is told to `paid`.
 */
export function createPreviewQuestionCheckBackupTransport(options: Readonly<{ fetch: typeof fetch; ai: CheckBackupAi }>): QuestionCheckPort {
  const send = createChatCompletionsCheckGateCall({ fetch: options.fetch, ai: options.ai, handSignalToFetch: false });
  return {
    providerRef: options.ai.provider,
    modelId: options.ai.model,
    async complete(input) {
      try {
        const { text, usage } = await send(input);
        return { text, ...(usage === undefined ? {} : { usage: { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens } }) };
      } catch (error) {
        const failure = error instanceof ContentCheckGateFailure ? error : new ContentCheckGateFailure("SEND_FAILED", true);
        const code: QuestionCheckFailureCode = failure.kind === "DOOR_REFUSED" ? "QUESTION_CHECK_DOOR_REFUSED"
          : input.signal.aborted ? "QUESTION_CHECK_DEADLINE"
          : failure.kind === "TRUNCATED" ? "QUESTION_CHECK_ANSWER_NOT_JSON"
          : failure.kind === "HTTP_STATUS" ? "QUESTION_CHECK_HTTP_STATUS"
          : "QUESTION_CHECK_TRANSPORT_FAILED";
        throw new QuestionCheckFailure(code, failure.refused, failure.noBackup, failure.slotsFull);
      }
    }
  };
}
