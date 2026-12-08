import { assertFramedPrompt, PREVIEW_GATE_SLOT_WAIT_MS, type PromptPacket } from "@debateai/providers";
import { SupportModelError, type SupportModelPort } from "./model.js";

/**
 * THE SUPPORT CHAT ON A SITE WITH THE PREVIEW GATE (the test server, dezbatere.ro). There the API holds no vendor key and
 * its egress proxy lets only the payment hosts through, so the support target (SUPPORT_MODEL_TARGET_JSON) cannot reach
 * Anthropic and stays absent. The support chat takes the content checks' one route instead: Claude Haiku 5.5 through the
 * Anthropic gate, which holds the key, and reserves, settles and caps every call in its own daily pot.
 *
 * The support chat never imports the publication check (tests/unit/hs-s02-publish-route.test.ts, R13): main.ts hands
 * this model the content checks' gate call (publication-check/gate-transport.ts createContentCheckGateCall) and the
 * test that names a cut-off answer.
 *
 * Its model ref is the gate's provider ref, `anthropic` (CONTENT_CHECK_GATE_PROVIDER_REF; a unit test holds them
 * equal): the support configuration's `support_model_ref` names it, and main.ts composes this model under that ref only
 * when the content checks' route is the gate.
 */
export const SUPPORT_GATE_MODEL_REF = "anthropic";

/** One call through the gate, as the content checks' gate call makes it. */
export type SupportGateCall = (input: Readonly<{ packet: PromptPacket; signal: AbortSignal }>) => Promise<Readonly<{
  text: string;
  usage?: Readonly<{ input_tokens: number; output_tokens: number }>;
}>>;

/**
 * How long one answer may take: the gate's slot queue (running debates may hold its few slots), then a minute for
 * Claude Haiku 5.5 to answer. The probe that may close the degraded circuit gets the same time (main.ts).
 */
export const SUPPORT_GATE_ANSWER_TIMEOUT_MS = PREVIEW_GATE_SLOT_WAIT_MS + 60_000;

/** The longest answer the support chat serves, as the HTTP adapter reads it (support/model.ts). */
const MAX_COMPLETION_CODE_POINTS = 16_000;

export function createSupportGateModel(options: Readonly<{
  /** The content checks' gate call; main.ts makes it with diagnostics prefixed SUPPORT_. */
  send: SupportGateCall;
  /** True for the gate call's failure for an answer cut off at its bound (ContentCheckGateFailure TRUNCATED). */
  cutOff: (error: unknown) => boolean;
  /** How long one answer may take, the gate's slot queue included (default SUPPORT_GATE_ANSWER_TIMEOUT_MS). */
  timeoutMs?: number;
}>): SupportModelPort {
  const timeoutMs = options.timeoutMs ?? SUPPORT_GATE_ANSWER_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
    throw new SupportModelError("SUPPORT_MODEL_PATH_NOT_RATIFIED");
  }
  const { send, cutOff } = options;
  return Object.freeze({
    async complete(input: Parameters<SupportModelPort["complete"]>[0]) {
      // The door, before anything leaves: a packet the frame builder did not make is a defect at the call site, and
      // travels as its own PROMPT_FRAME_* code, exactly as on the HTTP adapter.
      assertFramedPrompt(input.packet);
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = input.signal === undefined ? timeout : AbortSignal.any([input.signal, timeout]);
      let answer: Awaited<ReturnType<SupportGateCall>>;
      try {
        answer = await send({ packet: input.packet, signal });
      } catch (error) {
        // An answer cut off at its bound is its own name, never served as if whole (W10); every other failure,
        // a refusal of the gate's included, is the chat's ordinary UNAVAILABLE.
        if (cutOff(error)) {
          throw new SupportModelError("SUPPORT_MODEL_LENGTH_EXCEEDED");
        }
        throw new SupportModelError("SUPPORT_MODEL_UNAVAILABLE");
      }
      if ([...answer.text].length > MAX_COMPLETION_CODE_POINTS) throw new SupportModelError("SUPPORT_MODEL_UNAVAILABLE");
      return Object.freeze(answer.usage === undefined ? { text: answer.text } : {
        text: answer.text,
        usage: Object.freeze({ input_tokens: answer.usage.input_tokens, output_tokens: answer.usage.output_tokens })
      });
    }
  });
}
