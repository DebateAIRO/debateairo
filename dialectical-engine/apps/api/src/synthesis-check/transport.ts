import { TypedDomainError } from "../../../../packages/kernel/src/index.js";
import type { SynthesisCheckFailureCode } from "../../../../packages/contract/src/synthesis-check.js";
import type { PromptPacket } from "../../../../packages/providers/src/index.js";
import { createSupportModelAdapter, type SupportModelTarget, type SupportModelUsage } from "../support/model.js";
import { localOffFlagPath } from "../publication-check/judge-transport.js";
import type { PreviewProviderName } from "../../../../packages/providers/src/preview-models.js";
import {
  CHECK_BACKUP_AIS_CHOSEN, CONTENT_CHECK_GATE_MODEL, CONTENT_CHECK_GATE_PROVIDER_REF, ContentCheckGateFailure, createChatCompletionsCheckGateCall,
  createContentCheckGateCall, reachableCheckBackups, statusMayPassAgain, vendorRefusedRequest, type CheckBackupAi
} from "../publication-check/gate-transport.js";

const ADAPTER_BACKSTOP_MARGIN_MS = 10_000;

/**
 * THE END-OF-DEBATE CHECK'S BACKUP AIS, in the order they are asked after the first AI's sends gave no readable verdict
 * (publication-check/gate-transport.ts reachableCheckBackups says what an entry must be): CHECK_BACKUP_AIS_CHOSEN, which says why
 * those two. Each send is recorded at the price of its own model's reviewed row (main.ts priceOf). To pick other models, put any
 * order of reviewed rows a line-up may seat here, with a level on each row's menu; to ask the first AI only, leave it empty.
 * Before the site is opened to people other than its team, the Privacy Policy's paragraphs on this check must name these
 * providers too: today they say a debate's synthesis goes to an AI model run by Anthropic for it, and name no other provider.
 */
export const SYNTHESIS_CHECK_BACKUP_AIS: readonly CheckBackupAi[] = CHECK_BACKUP_AIS_CHOSEN;

export interface SynthesisCheckPort {
  readonly providerRef: string;
  readonly modelId: string;
  complete(input: { packet: PromptPacket; signal: AbortSignal }): Promise<{ text: string; usage?: SupportModelUsage }>;
}

export class SynthesisCheckFailure extends Error {
  // responded: the provider sent an HTTP response, so the call may have been billed (t_79c1879c).
  // refused: the transport knows the same call sent again meets the same refusal (publication-check/gate-transport.ts).
  // noBackup: no other AI is asked after this failure: a money stop at the gate, or a vendor that declined to answer.
  // slotsFull: the gate's slots stayed full for its whole slot wait (gate-transport.ts gateSlotsFull): with a backup, the check
  // asks the backup at once instead of this AI a second time.
  // notSent: the call never left (publication-check/own-calls.ts), so it is not counted as one that was made.
  // answered: the AI did reply, and the call was paid, but the reply is no answer (it declined, was cut off or was empty).
  constructor(readonly code: SynthesisCheckFailureCode, readonly responded = false, readonly refused = false, readonly noBackup = false,
    readonly slotsFull = false, readonly notSent = false, readonly answered = false) {
    super(code);
    this.name = "SynthesisCheckFailure";
  }
}

export function synthesisCheckFailureCode(error: unknown, signal: AbortSignal, httpStatus?: number): SynthesisCheckFailureCode {
  return error instanceof TypedDomainError && error.code.startsWith("PROMPT_") ? "DOOR_REFUSED"
    : signal.aborted ? "DEADLINE"
    : error instanceof TypedDomainError && error.code === "SUPPORT_MODEL_LENGTH_EXCEEDED" ? "ANSWER_NOT_JSON"
    : httpStatus !== undefined && (httpStatus < 200 || httpStatus > 299) ? "HTTP_STATUS"
    : "TRANSPORT_FAILED";
}

export function createSynthesisCheckTransport(target: SupportModelTarget, options: {
  readAuthorizationHeader: (path: string) => string;
  deadlineMs: number;
  fetchImplementation?: typeof fetch;
  reportDiagnostic?: (diagnostic: Readonly<{ code: string }>) => void;
}): SynthesisCheckPort {
  return {
    providerRef: target.providerRef,
    modelId: target.model,
    async complete(input) {
      let httpStatus: number | undefined;
      try {
        const adapter = createSupportModelAdapter(target, {
          readAuthorizationHeader: options.readAuthorizationHeader,
          timeoutMs: options.deadlineMs + ADAPTER_BACKSTOP_MARGIN_MS,
          ...(options.reportDiagnostic === undefined ? {} : {
            reportDiagnostic: (diagnostic: Readonly<{ code: string }>) => {
              options.reportDiagnostic?.({ code: `SYNTHESIS_CHECK:${diagnostic.code}` });
            }
          }),
          fetchImplementation: async (url, init) => {
            const response = await (options.fetchImplementation ?? fetch)(url, init);
            httpStatus = response.status;
            return response;
          }
        });
        return await adapter.complete({ ...input, language: "en" });
      } catch (error) {
        const code = synthesisCheckFailureCode(error, input.signal, httpStatus);
        throw new SynthesisCheckFailure(code, httpStatus !== undefined, code === "HTTP_STATUS" && !statusMayPassAgain(httpStatus!),
          code === "HTTP_STATUS" && vendorRefusedRequest(httpStatus!), false, false,
          httpStatus === 200 && (code === "ANSWER_NOT_JSON" || code === "TRANSPORT_FAILED"));
      }
    }
  };
}

/**
 * The synthesis check on the gate route (publication-check/gate-transport.ts). `responded` is the gate route's word for "this
 * call may have been charged". A refusal the app can tell reserved nothing (busy, cooling, not served, the day used up) is never
 * recorded as spent, so a full day or a busy gate cannot fill the site's day pot with calls nobody paid for. A refusal it cannot
 * tell from a failure after a reservation (the gate's opaque stop, a halted gate, a line closed without an answer) is recorded
 * at the check's estimate, as a call that may have been paid: when nobody paid for it, the site's day is counted a little
 * high. An answered call is recorded with the vendor's input count and the check's fixed output size (check.ts), not the
 * vendor's output count, which on the gate also counts the model's thinking: that record can be a little low. The gate keeps
 * its own exact count. The check's own day-pot read and its spend record are the same on both routes. With `ai`, one of the
 * check's backups (SYNTHESIS_CHECK_BACKUP_AIS) through its own gate, by the same rules; its record names the backup's gate and
 * model.
 */
export function createPreviewSynthesisCheckTransport(options: Readonly<{
  fetch: typeof fetch;
  ai?: CheckBackupAi;
  reportDiagnostic?: (diagnostic: Readonly<{ code: string }>) => void;
}>): SynthesisCheckPort {
  const reportDiagnostic = (code: string): void => options.reportDiagnostic?.({ code: `SYNTHESIS_CHECK:${code}` });
  const send = options.ai === undefined ? createContentCheckGateCall({ fetch: options.fetch, reportDiagnostic })
    : createChatCompletionsCheckGateCall({ fetch: options.fetch, ai: options.ai, reportDiagnostic });
  return {
    providerRef: options.ai?.provider ?? CONTENT_CHECK_GATE_PROVIDER_REF,
    modelId: options.ai?.model ?? CONTENT_CHECK_GATE_MODEL,
    async complete(input) {
      try {
        return await send(input);
      } catch (error) {
        const failure = error instanceof ContentCheckGateFailure ? error : new ContentCheckGateFailure("SEND_FAILED", true);
        const code: SynthesisCheckFailureCode = failure.kind === "DOOR_REFUSED" ? "DOOR_REFUSED"
          : input.signal.aborted ? "DEADLINE"
          : failure.kind === "TRUNCATED" ? "ANSWER_NOT_JSON"
          : failure.kind === "HTTP_STATUS" ? "HTTP_STATUS"
          : "TRANSPORT_FAILED";
        throw new SynthesisCheckFailure(code, failure.billed, failure.refused, failure.noBackup, failure.slotsFull, false, failure.answered);
      }
    }
  };
}

/**
 * The end-of-debate check's backups this site can reach, each over the same guarded fetch. `order` is the check's own
 * (SYNTHESIS_CHECK_BACKUP_AIS) unless one is named; the site names none.
 */
export function previewSynthesisCheckBackups(options: Readonly<{
  fetch: typeof fetch;
  gates: readonly PreviewProviderName[];
  order?: readonly CheckBackupAi[];
  reportDiagnostic?: (diagnostic: Readonly<{ code: string }>) => void;
}>): readonly SynthesisCheckPort[] {
  return Object.freeze(reachableCheckBackups(CONTENT_CHECK_GATE_MODEL, options.order ?? SYNTHESIS_CHECK_BACKUP_AIS, options.gates)
    .map(ai => createPreviewSynthesisCheckTransport({ fetch: options.fetch, ai,
      ...(options.reportDiagnostic === undefined ? {} : { reportDiagnostic: options.reportDiagnostic }) })));
}

export function synthesisCheckOffFlagPath(apiPort: number, directory?: string): string {
  return localOffFlagPath(apiPort, "synthesis-check", directory);
}
