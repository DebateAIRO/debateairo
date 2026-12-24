import { type SynthesisCheckFailureCode, type SynthesisCheckOutcome } from "../../../../packages/contract/src/synthesis-check.js";
import { buildFramedPrompt } from "../../../../packages/providers/src/prompt-frame.js";
import { askedInTime, isJudgeIdentifier } from "../publication-check/check.js";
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

/** The sends a check may make: two to its first AI, then one to each of at most two backups. */
export type SynthesisCheckCallCount = 0 | 1 | 2 | 3 | 4;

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
  /**
   * The AIs asked, in turn, each once, when the first AI's sends gave no readable verdict and its last failure is one another
   * AI may end differently: on SYNTHESIS_FAILURES_SENT_AGAIN's list, including one the same AI would meet again (a halted gate,
   * a model it does not serve now, a status that refuses its request), but never a money stop or a vendor that declined to
   * answer (`noBackup`). Each is sent the same packet inside the same deadline, with the day pot asked first, and each send is
   * recorded at its own model's price (priceOf). Only a site with the gates has any (main.ts).
   */
  backups?: readonly SynthesisCheckPort[];
  deadlineMs: number;
  dayPot?: { ceilingMicros: number; spentMicros(day: string): number | Promise<number> };
  /** Whether this debate still has its private content, asked before every send and before the check answers: not once its person deleted it. */
  mayStillSend?: (runId: string) => Promise<boolean>;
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
  /** The AI whose send the outcome is: the one that gave the verdict, or the last one asked when none did. */
  modelProviderRef: string | null;
  modelId: string | null;
  /** The calls sent: none, one, two when a second send was made, and one more for each backup asked. */
  callCount: SynthesisCheckCallCount;
  /** The debate was deleted while it was checked: `outcome` says nothing of it, and nothing about it may be kept or decided. */
  debateGone?: true;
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
  // The AI the result names: the first AI until a send goes to another, then the AI of the last send.
  let named: SynthesisCheckPort | null = null;
  let callCount: SynthesisCheckCallCount = 0;
  const log = (event: string, code: string) => deps.log({ event, answer_id: input.answerId, answer_version: input.answerVersion, code });
  const result = (outcome: SynthesisCheckOutcome): SynthesisCheckResult => {
    log("SYNTHESIS_CHECK", outcome.verdict === "UNAVAILABLE" ? outcome.failureCode : "COMPLETE");
    return { outcome, modelProviderRef: named?.providerRef ?? null, modelId: named?.modelId ?? null, callCount };
  };
  /** The debate was deleted: no line says that a check failed, and what was sent stays counted. */
  const stopped = (): SynthesisCheckResult => {
    log("SYNTHESIS_CHECK_STOPPED", "PRIVATE_CONTENT_ERASED");
    return { outcome: unavailableOutcome("UNEXPECTED"), modelProviderRef: named?.providerRef ?? null, modelId: named?.modelId ?? null, callCount, debateGone: true };
  };
  const unavailable = (code: SynthesisCheckFailureCode): SynthesisCheckResult => result(unavailableOutcome(code));

  try {
    if (input.synthesisText === null || input.synthesisText.length === 0) return result({ verdict: "NO_SYNTHESIS", categories: [] });
    const port = deps.port();
    named = port;
    if (port === null || !isJudgeIdentifier(port.providerRef) || !isJudgeIdentifier(port.modelId)) return unavailable("NOT_CONFIGURED");
    const price = deps.priceOf(port.modelId);
    if (price === null) return unavailable("NOT_CONFIGURED");
    const chargedOn = deps.clock().toISOString().slice(0, 10);
    if (deps.dayPot !== undefined && await deps.dayPot.spentMicros(chargedOn) >= deps.dayPot.ceilingMicros) return unavailable("MONEY_REFUSED");

    const framed = buildFramedPrompt({ contract: synthesisCheckContract(), material: [{ name: "synthesis", content: input.synthesisText }] });
    const expectedCall = judgeCallValue(framed.fence);
    const estimatedInputTokens = Buffer.byteLength(framed.packet.messages.map(message => message.content).join(""));
    type Priced = Readonly<{ port: SynthesisCheckPort; price: NonNullable<ReturnType<SynthesisCheckDeps["priceOf"]>> }>;
    const recordCallSpend = async (to: Priced, inputTokens: number, outputTokens: number): Promise<void> => {
      const entry: SpendEntry = {
        spendSource: "SYNTHESIS_CHECK", runId: input.runId, providerRef: to.port.providerRef, chargedOn,
        inputTokens, outputTokens,
        chargeMicros: Math.ceil(inputTokens * Number(to.price.inputUsdPerM) + outputTokens * Number(to.price.outputUsdPerM))
      };
      try { await deps.recordSpend(entry); }
      catch { log("SYNTHESIS_CHECK_SPEND_UNRECORDED", "UNEXPECTED"); }
    };
    const remaining = input.deadlineAt.getTime() - deps.clock().getTime();
    const time = Math.max(0, Math.min(deps.deadlineMs, remaining));
    if (time === 0) return unavailable("DEADLINE");
    const signal = AbortSignal.timeout(Math.floor(time));
    /**
     * One send of the packet to one AI, its spend recorded at that AI's price as every send's is; `again` when a second send to
     * the same AI may end differently, `backup` when another AI may, `slotsFull` when the gate's slots stayed full for its whole
     * slot wait.
     */
    const send = async (to: Priced): Promise<{
      outcome: SynthesisCheckOutcome; failure: SynthesisCheckFailureCode | null; again: boolean; backup: boolean; slotsFull: boolean;
    }> => {
      named = to.port;
      callCount = (callCount + 1) as SynthesisCheckCallCount;
      let reply: Awaited<ReturnType<SynthesisCheckPort["complete"]>>;
      try { reply = await withinDeadline(to.port, framed.packet, signal); }
      catch (error) {
        const code = error instanceof SynthesisCheckFailure ? error.code : signal.aborted ? "DEADLINE" : "UNEXPECTED";
        // A transport failure is billed only when the provider answered; a refused connection costs nothing.
        const billed = code === "DEADLINE" || code === "ANSWER_NOT_JSON"
          || (code === "TRANSPORT_FAILED" && error instanceof SynthesisCheckFailure && error.responded);
        if (billed) {
          await recordCallSpend(to, estimatedInputTokens, SYNTHESIS_CHECK_RECORDED_OUTPUT_TOKENS);
        }
        if (error instanceof SynthesisCheckFailure && error.notSent) callCount = (callCount - 1) as SynthesisCheckCallCount;
        const refused = error instanceof SynthesisCheckFailure && error.refused;
        const noBackup = error instanceof SynthesisCheckFailure && error.noBackup;
        const slotsFull = error instanceof SynthesisCheckFailure && error.slotsFull;
        const cures = SYNTHESIS_FAILURES_SENT_AGAIN.has(code);
        return { outcome: unavailableOutcome(code), failure: code, again: cures && !refused, backup: cures && !noBackup, slotsFull };
      }
      const parsed = parseSynthesisCheckAnswer(reply.text, expectedCall);
      const inputTokens = reply.usage?.input_tokens ?? estimatedInputTokens;
      const outputTokens = parsed.ok ? SYNTHESIS_CHECK_RECORDED_OUTPUT_TOKENS
        : Math.max(reply.usage?.output_tokens ?? 0, SYNTHESIS_CHECK_RECORDED_OUTPUT_TOKENS);
      await recordCallSpend(to, inputTokens, outputTokens);
      if (!parsed.ok) {
        const cures = SYNTHESIS_FAILURES_SENT_AGAIN.has(parsed.code);
        return { outcome: unavailableOutcome(parsed.code), failure: parsed.code, again: cures, backup: cures, slotsFull: false };
      }
      return { outcome: parsed.verdict === "CLEAR" ? { verdict: "CLEAR", categories: [] } : { verdict: "FLAGGED", categories: parsed.categories },
        failure: null, again: false, backup: false, slotsFull: false };
    };
    /**
     * The day pot, asked again before each later send by the same rule as before the first. A read that fails, or that is still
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
    /** The debate was deleted: asked no more. One that could not be read stops that send alone. */
    let gone = false;
    const debateStays = async (): Promise<boolean> => {
      if (gone || deps.mayStillSend === undefined) return !gone;
      const stays = await askedInTime(signal, () => deps.mayStillSend!(input.runId));
      if (stays === false) gone = true;
      return stays === true;
    };
    /** Whether one more send may go out at all: time left, room in the day pot, and a debate that was not deleted. */
    const mayStillSend = async (): Promise<boolean> => !signal.aborted && !(await dayPotRefuses()) && await debateStays() && !signal.aborted;

    const firstAi: Priced = { port, price };
    // The backups in their order, each with its own model's price; null for one this site cannot price, which is never sent to.
    const backups: readonly (Priced | null)[] = (deps.backups ?? []).map(backup => {
      const backupPrice = isJudgeIdentifier(backup.providerRef) && isJudgeIdentifier(backup.modelId) ? deps.priceOf(backup.modelId) : null;
      return backupPrice === null ? null : { port: backup, price: backupPrice };
    });
    if (!await debateStays()) return gone ? stopped() : unavailable(signal.aborted ? "DEADLINE" : "UNEXPECTED");
    let last = await send(firstAi);
    // One AI call that ends badly must not stop the person's task: a failure a second send may cure is sent once more to the same
    // AI, with the same packet, inside the same deadline, when the day pot still has room. Otherwise the first send's end stands.
    // A first send the gate refused because its slots stayed full for its whole slot wait goes to the first backup instead, when
    // there is one: sent to the same gate again it would most likely wait that long again, and leave the backup no time.
    if (last.failure === null) return await debateStays() || !gone ? result(last.outcome) : stopped();
    if (last.again && !(last.slotsFull && backups.some(backup => backup !== null)) && await mayStillSend()) {
      const firstFailure = last.failure;
      last = await send(firstAi);
      log(last.failure === null ? "SYNTHESIS_CHECK_SECOND_TRY_ANSWERED" : "SYNTHESIS_CHECK_SECOND_TRY_FAILED", firstFailure);
    }
    // Then the backups, in their order, each once, with the same packet: only while there is no readable verdict and the last
    // failure is one another AI may end differently, and by the same money and time rules as every send. A backup this site
    // cannot price is never sent to. The log line names the backup that answered by its place among those asked: the first one
    // asked is the first backup, even when one before it in the list could not be priced.
    let backupsAfter: SynthesisCheckFailureCode | null = null;
    let backupsAsked = 0;
    let answeredByBackup: number | null = null;
    for (const backup of backups) {
      if (backup === null) continue;
      if (last.failure === null || !last.backup || !(await mayStillSend())) break;
      backupsAfter ??= last.failure;
      last = await send(backup);
      if (last.failure === null) answeredByBackup = backupsAsked;
      backupsAsked++;
    }
    // Asked once more: a send that was already on its way when the debate was deleted decides nothing about it.
    if (!await debateStays() && gone) return stopped();
    if (backupsAfter !== null) {
      log(answeredByBackup === 0 ? "SYNTHESIS_CHECK_FIRST_BACKUP_ANSWERED" : answeredByBackup === 1 ? "SYNTHESIS_CHECK_SECOND_BACKUP_ANSWERED"
        : "SYNTHESIS_CHECK_BACKUPS_FAILED", backupsAfter);
    }
    return result(last.outcome);
  } catch {
    return unavailable("UNEXPECTED");
  }
}
