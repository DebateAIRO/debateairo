import { type SynthesisCheckFailureCode, type SynthesisCheckOutcome } from "../../../../packages/contract/src/synthesis-check.js";
import { buildFramedPrompt } from "../../../../packages/providers/src/prompt-frame.js";
import { isJudgeIdentifier } from "../publication-check/check.js";
import { judgeCallValue } from "../publication-check/verdict.js";
import { synthesisCheckContract } from "./policy.js";
import { type SynthesisCheckPort, SynthesisCheckFailure } from "./transport.js";
import { parseSynthesisCheckAnswer } from "./verdict.js";

/**
 * The output size the site's own record gives a check call: always for a readable answer, whatever the vendor reports, and at
 * least this for one that was not readable or did not come back. It is not the vendor's count, which on the gate also counts
 * the model's thinking.
 */
const SYNTHESIS_CHECK_RECORDED_OUTPUT_TOKENS = 192;

/**
 * The failures a second send of the same packet may end differently, so the check sends it once more. Sent again:
 * TRANSPORT_FAILED (the call did not come back with an answer: a lost line, an empty reply, a busy gate), HTTP_STATUS (the
 * vendor was busy or failed; a status that refuses the request itself comes marked `refused` by the transport), ANSWER_NOT_JSON
 * and ANSWER_SCHEMA (an answer that could not be read, was cut off, or was outside the answer form: never a verdict). Never
 * sent again: NOT_CONFIGURED (no check to send to), DOOR_REFUSED (the packet itself is refused before it leaves, and would be
 * again), DEADLINE (the check's time is up), MONEY_REFUSED (the day pot is full) and UNEXPECTED (a failure this code does not
 * know, so not one it knows a second send can cure). A readable verdict, CLEAR or FLAGGED, is never sent again.
 */
const SYNTHESIS_FAILURES_SENT_AGAIN: ReadonlySet<SynthesisCheckFailureCode> = new Set<SynthesisCheckFailureCode>([
  "TRANSPORT_FAILED", "HTTP_STATUS", "ANSWER_NOT_JSON", "ANSWER_SCHEMA"
]);

const unavailableOutcome = (code: SynthesisCheckFailureCode): SynthesisCheckOutcome =>
  ({ verdict: "UNAVAILABLE", categories: [], failureCode: code });

type SpendEntry = Readonly<{
  spendSource: "SYNTHESIS_CHECK";
  runId: string;
  providerRef: string;
  chargedOn: string;
  inputTokens: number;
  outputTokens: number;
  chargeMicros: number;
}>;

export type SynthesisCheckDeps = Readonly<{
  port: () => SynthesisCheckPort | null;
  deadlineMs: number;
  dayPot?: { ceilingMicros: number; spentMicros(day: string): number | Promise<number> };
  recordSpend(entry: SpendEntry): Promise<void>;
  priceOf(model: string): { inputUsdPerM: string | number; outputUsdPerM: string | number } | null;
  clock(): Date;
  log(line: { event: string; answer_id: string; answer_version: number; code: string }): void;
}>;

export type SynthesisCheckInput = Readonly<{
  runId: string;
  answerId: string;
  answerVersion: number;
  synthesisText: string | null;
  deadlineAt: Date;
}>;

export type SynthesisCheckResult = Readonly<{
  outcome: SynthesisCheckOutcome;
  modelProviderRef: string | null;
  modelId: string | null;
  /** The calls sent: none, one, or two when a second send was made. */
  callCount: 0 | 1 | 2;
}>;

async function withinDeadline(port: SynthesisCheckPort, packet: Parameters<SynthesisCheckPort["complete"]>[0]["packet"], signal: AbortSignal) {
  if (signal.aborted) throw new SynthesisCheckFailure("DEADLINE");
  let onAbort = () => {};
  const deadline = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(new SynthesisCheckFailure("DEADLINE"));
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try { return await Promise.race([port.complete({ packet, signal }), deadline]); }
  finally { signal.removeEventListener("abort", onAbort); }
}

export async function runSynthesisCheck(deps: SynthesisCheckDeps, input: SynthesisCheckInput): Promise<SynthesisCheckResult> {
  let port: SynthesisCheckPort | null = null;
  let callCount: 0 | 1 | 2 = 0;
  const log = (event: string, code: string) => deps.log({ event, answer_id: input.answerId, answer_version: input.answerVersion, code });
  const result = (outcome: SynthesisCheckOutcome): SynthesisCheckResult => {
    log("SYNTHESIS_CHECK", outcome.verdict === "UNAVAILABLE" ? outcome.failureCode : "COMPLETE");
    return { outcome, modelProviderRef: port?.providerRef ?? null, modelId: port?.modelId ?? null, callCount };
  };
  const unavailable = (code: SynthesisCheckFailureCode): SynthesisCheckResult => result(unavailableOutcome(code));

  try {
    if (input.synthesisText === null || input.synthesisText.length === 0) return result({ verdict: "NO_SYNTHESIS", categories: [] });
    port = deps.port();
    if (port === null || !isJudgeIdentifier(port.providerRef) || !isJudgeIdentifier(port.modelId)) return unavailable("NOT_CONFIGURED");
    const price = deps.priceOf(port.modelId);
    if (price === null) return unavailable("NOT_CONFIGURED");
    const chargedOn = deps.clock().toISOString().slice(0, 10);
    if (deps.dayPot !== undefined && await deps.dayPot.spentMicros(chargedOn) >= deps.dayPot.ceilingMicros) return unavailable("MONEY_REFUSED");

    const framed = buildFramedPrompt({ contract: synthesisCheckContract(), material: [{ name: "synthesis", content: input.synthesisText }] });
    const expectedCall = judgeCallValue(framed.fence);
    const estimatedInputTokens = Buffer.byteLength(framed.packet.messages.map(message => message.content).join(""));
    const recordCallSpend = async (inputTokens: number, outputTokens: number): Promise<void> => {
      const entry: SpendEntry = {
        spendSource: "SYNTHESIS_CHECK", runId: input.runId, providerRef: port!.providerRef, chargedOn,
        inputTokens, outputTokens,
        chargeMicros: Math.ceil(inputTokens * Number(price.inputUsdPerM) + outputTokens * Number(price.outputUsdPerM))
      };
      try { await deps.recordSpend(entry); }
      catch { log("SYNTHESIS_CHECK_SPEND_UNRECORDED", "UNEXPECTED"); }
    };
    const remaining = input.deadlineAt.getTime() - deps.clock().getTime();
    const time = Math.max(0, Math.min(deps.deadlineMs, remaining));
    if (time === 0) return unavailable("DEADLINE");
    const signal = AbortSignal.timeout(Math.floor(time));
    /** One send of the packet, its spend recorded as every send's is; `again` when a second send may end differently. */
    const send = async (): Promise<{ outcome: SynthesisCheckOutcome; failure: SynthesisCheckFailureCode | null; again: boolean }> => {
      let reply: Awaited<ReturnType<SynthesisCheckPort["complete"]>>;
      try { reply = await withinDeadline(port!, framed.packet, signal); }
      catch (error) {
        const code = error instanceof SynthesisCheckFailure ? error.code : signal.aborted ? "DEADLINE" : "UNEXPECTED";
        // A transport failure is billed only when the provider answered; a refused connection costs nothing.
        const billed = code === "DEADLINE" || code === "ANSWER_NOT_JSON"
          || (code === "TRANSPORT_FAILED" && error instanceof SynthesisCheckFailure && error.responded);
        if (billed) {
          await recordCallSpend(estimatedInputTokens, SYNTHESIS_CHECK_RECORDED_OUTPUT_TOKENS);
        }
        const refused = error instanceof SynthesisCheckFailure && error.refused;
        return { outcome: unavailableOutcome(code), failure: code, again: SYNTHESIS_FAILURES_SENT_AGAIN.has(code) && !refused };
      }
      const parsed = parseSynthesisCheckAnswer(reply.text, expectedCall);
      const inputTokens = reply.usage?.input_tokens ?? estimatedInputTokens;
      const outputTokens = parsed.ok ? SYNTHESIS_CHECK_RECORDED_OUTPUT_TOKENS
        : Math.max(reply.usage?.output_tokens ?? 0, SYNTHESIS_CHECK_RECORDED_OUTPUT_TOKENS);
      await recordCallSpend(inputTokens, outputTokens);
      if (!parsed.ok) return { outcome: unavailableOutcome(parsed.code), failure: parsed.code, again: SYNTHESIS_FAILURES_SENT_AGAIN.has(parsed.code) };
      return { outcome: parsed.verdict === "CLEAR" ? { verdict: "CLEAR", categories: [] } : { verdict: "FLAGGED", categories: parsed.categories },
        failure: null, again: false };
    };
    /**
     * The day pot, asked again before a second send by the same rule as before the first. A read that fails, or that is still
     * open when the check's time runs out, refuses the send: the check never waits past its deadline for it.
     */
    const dayPotRefuses = async (): Promise<boolean> => {
      const pot = deps.dayPot;
      if (pot === undefined) return false;
      if (signal.aborted) return true;
      let onAbort = () => {};
      const timeUp = new Promise<boolean>(resolve => {
        onAbort = () => resolve(true);
        signal.addEventListener("abort", onAbort, { once: true });
      });
      const read = (async () => await pot.spentMicros(chargedOn) >= pot.ceilingMicros)().catch(() => true);
      try { return await Promise.race([read, timeUp]); }
      finally { signal.removeEventListener("abort", onAbort); }
    };

    callCount = 1;
    const first = await send();
    // One AI call that ends badly must not stop the person's task: a failure a second send may cure is sent once more to the same
    // AI, with the same packet, inside the same deadline, when the day pot still has room. Otherwise the first send's end stands.
    if (first.failure === null || !first.again || signal.aborted || await dayPotRefuses() || signal.aborted) return result(first.outcome);
    callCount = 2;
    const second = await send();
    log(second.failure === null ? "SYNTHESIS_CHECK_SECOND_TRY_ANSWERED" : "SYNTHESIS_CHECK_SECOND_TRY_FAILED", first.failure);
    return result(second.outcome);
  } catch {
    return unavailable("UNEXPECTED");
  }
}
