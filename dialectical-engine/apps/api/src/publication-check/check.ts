import { createHash } from "node:crypto";
import { PUBLICATION_PART_KINDS, type PublicDebate, type PublicationPartKind, type PublicationRefusalStatement } from "../../../../packages/contract/src/index.js";
import { TypedDomainError } from "../../../../packages/kernel/src/index.js";
import type { PromptPacket } from "../../../../packages/providers/src/index.js";
import { buildFramedPrompt } from "../../../../packages/providers/src/prompt-frame.js";
import { extractCheckedText, packJudgeCalls, type CheckedText } from "./material.js";
import { publicationCheckContract, PUBLICATION_CHECK_POLICY_VERSION } from "./policy.js";
import { combineJudgeCalls, judgeCallValue, parseJudgeAnswer, PERSONAL_DETAILS_RULE, type JudgeCallResult, type PublicationCheckRule } from "./verdict.js";

export type JudgeFailureCause = "JUDGE_NOT_CONFIGURED" | "JUDGE_DOOR_REFUSED" | "JUDGE_TRANSPORT_FAILED"
  | "JUDGE_HTTP_STATUS" | "JUDGE_DEADLINE" | "JUDGE_ANSWER_NOT_JSON" | "JUDGE_ANSWER_SCHEMA" | "JUDGE_ANSWER_UNKNOWN_PART";
export class PublicationJudgeFailure extends Error {
  /**
   * `refused`: the transport knows the same call sent again meets the same refusal (gate-transport.ts refusedAgain).
   * `noBackup`: no other AI is asked after this failure: a money stop at the gate, or a vendor that declined to answer.
   * `slotsFull`: the gate's slots stayed full for its whole slot wait (gate-transport.ts gateSlotsFull): with a backup, the call
   * goes to the backup at once instead of to this AI a second time.
   * `notSent`: the call never left (own-calls.ts), so it is not counted as one that was made.
   * `answered`: the AI did reply, and the call was paid, but the reply is no answer (it declined, was cut off or was empty).
   */
  constructor(override readonly cause: JudgeFailureCause, readonly refused = false, readonly noBackup = false, readonly slotsFull = false,
    readonly notSent = false, readonly answered = false) {
    super(cause);
    this.name = "PublicationJudgeFailure";
  }
}

/**
 * The failures a second send of the same call may end differently, so judgeParts sends such a call once more. Sent again:
 * JUDGE_TRANSPORT_FAILED (the call did not come back with an answer: a lost line, an empty reply, a busy gate),
 * JUDGE_HTTP_STATUS (the vendor was busy or failed; a status that refuses the request itself comes marked `refused`),
 * JUDGE_ANSWER_NOT_JSON, JUDGE_ANSWER_SCHEMA and JUDGE_ANSWER_UNKNOWN_PART (an answer that could not be read, was cut off,
 * was outside the answer form or named a part it was not sent: never a verdict). Never sent again: JUDGE_NOT_CONFIGURED
 * (there is no judge), JUDGE_DOOR_REFUSED (the packet itself is refused before it leaves, and would be again) and
 * JUDGE_DEADLINE (the check's time is up). A readable verdict is never sent again, whatever it says.
 */
const JUDGE_FAILURES_SENT_AGAIN: ReadonlySet<JudgeFailureCause> = new Set<JudgeFailureCause>([
  "JUDGE_TRANSPORT_FAILED", "JUDGE_HTTP_STATUS", "JUDGE_ANSWER_NOT_JSON", "JUDGE_ANSWER_SCHEMA", "JUDGE_ANSWER_UNKNOWN_PART"
]);

/**
 * Whether the calls still without a verdict may go to the next AI (a backup, gate-transport.ts PUBLICATION_CHECK_BACKUP_AIS):
 * only when no call gave a verdict that refuses or doubts, the time is not up, and every call still without a verdict failed
 * in a way another AI may end differently: a failure on JUDGE_FAILURES_SENT_AGAIN's list, including one the same AI would meet
 * again (a halted gate, a model it does not serve now, a status that refuses its request), but never a money stop at the gate
 * or a vendor that declined to answer (`noBackup`). A readable verdict is never put to another AI, whatever it says.
 */
function backupMayAnswer(results: readonly JudgeCallResult[], noBackup: ReadonlySet<number>, signal: AbortSignal): boolean {
  if (combineJudgeCalls(results).outcome !== "UNAVAILABLE" || signal.aborted) return false;
  const failed = results.flatMap((result, index) => result.ok ? [] : [index]);
  return failed.length > 0 && failed.every(index => {
    const result = results[index]!;
    return !result.ok && JUDGE_FAILURES_SENT_AGAIN.has(result.cause) && !noBackup.has(index);
  });
}
export interface PublicationJudgePort {
  readonly providerRef: string;
  readonly modelId: string;
  complete(input: { packet: PromptPacket; signal: AbortSignal }): Promise<{ text: string; usage?: Readonly<{ input_tokens?: number; output_tokens?: number; cost_usd?: number }> }>;
}
/** A whole public copy that passed, as it is kept: the policy it passed under and the copy's digest, so a changed policy asks again. */
export function passedCopyKeyOf(publicCopyDigest: string): string {
  return createHash("sha256").update(JSON.stringify([PUBLICATION_CHECK_POLICY_VERSION, publicCopyDigest]), "utf8").digest("hex");
}
export type PublicationRefusalGround = PublicationRefusalStatement["ground"];
/** One kind of text the check did not clearly allow, and what for; UNSURE also when no AI answered on it. Codes only. */
export type RefusedKind = Readonly<{ kind: PublicationPartKind; refusedFor: readonly ("PERSONAL" | "CONTENT" | "UNSURE")[] }>;
export type PublicationCheckResult = { outcome: "ALLOW" }
  /** `refused`: every kind of text not clearly allowed. The statement names only the kinds behind the outcome, and hides a doubt beside a refusal. */
  | { outcome: "BLOCK" | "UNSURE"; statement: PublicationRefusalStatement; refused?: readonly RefusedKind[] }
  /** `not_asked`: no judge was called at all (the sweeps' waits and turns, public-tree.ts); the cause then says nothing of this text.
   *  `out_of_time`: the check's time ran out on one of its calls, and `cause` names another call's earlier failure. */
  | { outcome: "UNAVAILABLE"; cause: JudgeFailureCause; not_asked?: true; out_of_time?: true;
      /** The debate was deleted while it was checked: the check stopped, and nothing about it is kept, told or tried again. */
      debate_gone?: true };
/** Whether a check really ran out of time on the text it was given: it was asked, and its time was up on at least one of its calls. */
export const ranOutOfTime = (result: PublicationCheckResult): boolean =>
  result.outcome === "UNAVAILABLE" && (result.cause === "JUDGE_DEADLINE" || result.out_of_time === true) && result.not_asked !== true;
export interface PublicationCheckRecord {
  readonly run_id: string;
  readonly attempted_at: Date;
  readonly outcome: PublicationCheckResult["outcome"];
  readonly failure_cause: JudgeFailureCause | null;
  readonly rules: readonly PublicationCheckRule[];
  readonly part_kinds: readonly PublicationPartKind[];
  readonly ground: PublicationRefusalGround | null;
  readonly judge_provider_ref: string | null;
  readonly judge_model_id: string | null;
  readonly policy_version: string;
  readonly judge_call_count: number;
}
export interface PublicationCheckRecorder { record(row: PublicationCheckRecord): Promise<void> }
export interface PublicationContentCheck {
  /**
   * `turnKey` names the row being checked when the run id does not: every page update of one dig names the dig's run. Only
   * the sweeps' turns read it (public-tree.ts, checksInTurn); the check and its record name `runId` alone.
   */
  check(input: { runId: string; snapshot: PublicDebate; turnKey?: string }): Promise<PublicationCheckResult>;
}
/**
 * `deadlineMs` is D, the deadline of one publish check: every judge call of the attempt shares ONE
 * `AbortSignal.timeout(D)`. D is the register's `publicationCheckPolicy` row (SPEC-v2 R7's 60 s cap, ruling R-D2;
 * packages/register/src/publication-check-policy.ts), which main.ts reads at start-up and wires here. The check has
 * no deadline of its own: without a usable D it refuses rather than run unbounded.
 */
type JudgeOptions = {
  judge: PublicationJudgePort | null; deadlineMs: number; maxMaterialCodePoints?: number; maxConcurrentCalls?: number;
  /**
   * The AIs asked, in turn, once the first AI's two sends left calls without a verdict (backupMayAnswer): each gets only the
   * calls still without one, in one wave, under the same bound of calls in flight and the same deadline. Only a site with the
   * gates has any (main.ts); without them the check asks its one judge, as before.
   */
  backups?: readonly PublicationJudgePort[];
  /** Where the check says it sent calls a second time, or to a backup, and how that ended: an event and a code, never any text it judged. */
  report?: (line: Readonly<{ event: string; code: string }>) => void;
  /**
   * False: every call is sent once, to the first AI only: never a second time, never to a backup. Only the operator's trial of
   * the checks (tools/check-trial) sets it: it shows each answer the judge gave and spends only the calls it announced. The
   * site's checks leave it out.
   */
  secondSend?: boolean;
  /**
   * Asked before every call, the first ones, the second sends and the backups alike, and once more before the check answers: false (the
   * debate was deleted meanwhile) and no further call leaves. What was sent already is waited for and counted; a call not sent costs nothing.
   * When it cannot be read, that call is not sent either and counts as one that could not be made.
   */
  mayStillSend?: () => Promise<boolean>;
  /**
   * For a check that is made again when no AI answered (publish-request.ts): the calls an earlier attempt already had allowed, by key,
   * which stand and are not sent again, and where each newly allowed call's key goes. A key names the rule and the very text of its call
   * (callKeyOf), so a changed text is always asked about.
   */
  allowedBefore?: ReadonlySet<string>;
  allowed?: (key: string) => void;
};

/** What one call asked: the policy it was asked under and the texts it carried. */
function callKeyOf(fields: readonly Readonly<{ name: string; content: string }>[]): string {
  return createHash("sha256").update(JSON.stringify([PUBLICATION_CHECK_POLICY_VERSION, fields.map(({ name, content }) => [name, content])]), "utf8").digest("hex");
}

/** What `ask` answers; UNREAD when it fails or when the check's time runs out first. */
export async function askedInTime(signal: AbortSignal, ask: () => Promise<boolean>): Promise<boolean | "UNREAD"> {
  if (signal.aborted) return "UNREAD";
  let onAbort = () => {};
  const timeUp = new Promise<"UNREAD">(resolve => {
    onAbort = () => resolve("UNREAD");
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try { return await Promise.race([(async () => await ask())().catch(() => "UNREAD" as const), timeUp]); }
  finally { signal.removeEventListener("abort", onAbort); }
}

/**
 * FIX-HS2-t-r1 (TEST rehearsal 2): every judge call of an attempt runs in ONE wave, up to this bound. With one part
 * kind per call (D-S02-28) a served debate needs 5–7 calls; at 4 in flight the 5th and 6th calls waited for a free
 * slot, so the wall-clock was two call latencies. Measured on the served relay at host load ~35: two waves took
 * 42.4 s, 50.2 s and then JUDGE_DEADLINE at 60 s; one wave took 24.5 s, 23.1 s and 21.4 s. 8 covers the debates the
 * stack builds (up to two chunks of arguments and of reviews) and bounds the CLI processes the dev relay spawns (one
 * per request). What one wave cannot remove: a single call slower than D (the dev-relay tail, V-15/V-20).
 * Module-private: the source-purity law (tools/orphan-audit auditSourceRules) refuses an exported numeric literal;
 * tests/unit/hs-s02-check.test.ts pins the bound by behaviour (peak in flight).
 */
const PUBLICATION_CHECK_MAX_CALLS_IN_FLIGHT = 8;

/**
 * FIX-HS2-p1 sd-N1: the record's `judge_provider_ref` / `judge_model_id` hold operator identifiers, never text.
 * The same grammar is a CHECK on the table (migrations/0082_publication_check_record_identifiers.sql): no space,
 * no `@`, 1–256 characters, and never uuid-shaped. A judge whose identifiers fail it is not a configured judge.
 */
const JUDGE_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,255}$/u;
const UUID_SHAPED = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/iu;
export function isJudgeIdentifier(value: string): boolean {
  return JUDGE_IDENTIFIER.test(value) && !UUID_SHAPED.test(value);
}
function configuredJudge(judge: PublicationJudgePort | null): PublicationJudgePort | null {
  return judge !== null && isJudgeIdentifier(judge.providerRef) && isJudgeIdentifier(judge.modelId) ? judge : null;
}
export type JudgedParts = {
  result: PublicationCheckResult;
  /** What the judges reported across this check's calls; empty when they reported nothing. */
  usage?: Readonly<{ input_tokens?: number; output_tokens?: number; cost_usd?: number }>;
  rules: readonly PublicationCheckRule[];
  partKinds: readonly PublicationPartKind[];
  ground: PublicationRefusalGround | null;
  judgeCallCount: number;
  /**
   * The AIs the result rests on, in the order they were asked: for ALLOW, every AI that allowed a part; for BLOCK or UNSURE,
   * every AI that refused or doubted one; for UNAVAILABLE, every AI that was asked (the first AI when none was sent to). Empty
   * when there is no judge.
   */
  judges: readonly PublicationJudgePort[];
};

/**
 * The record's one `judge_provider_ref` / `judge_model_id` for the AIs a result rests on: each AI's identifier joined by "+", in
 * the order they were asked, so the two stay aligned ("anthropic+deepinfra", "claude-haiku-5-5+deepseek-ai/…"). With the first
 * AI alone, its own identifiers, exactly as before there were backups. The "+" is in the identifier grammar the table checks
 * (migrations/0082), so the record needs no change of its own.
 */
export function judgeIdentifiersOf(judges: readonly PublicationJudgePort[]): Readonly<{ providerRef: string; modelId: string }> | null {
  if (judges.length === 0) return null;
  return Object.freeze({ providerRef: judges.map(judge => judge.providerRef).join("+"), modelId: judges.map(judge => judge.modelId).join("+") });
}

/** Race even a non-cooperating port; always detach this call's abort listener. */
async function withinDeadline(judge: PublicationJudgePort, packet: PromptPacket, signal: AbortSignal): Promise<Awaited<ReturnType<PublicationJudgePort["complete"]>>> {
  if (signal.aborted) throw new PublicationJudgeFailure("JUDGE_DEADLINE");
  let onAbort = () => {};
  const deadline = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(new PublicationJudgeFailure("JUDGE_DEADLINE"));
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try { return await Promise.race([judge.complete({ packet, signal }), deadline]); }
  finally { signal.removeEventListener("abort", onAbort); }
}

export async function judgeParts(options: JudgeOptions, parts: readonly CheckedText[]): Promise<JudgedParts> {
  const judge = configuredJudge(options.judge);
  if (judge === null) return { result: { outcome: "UNAVAILABLE", cause: "JUDGE_NOT_CONFIGURED" }, rules: [], partKinds: [], ground: null, judgeCallCount: 0, judges: [] };
  const backups = options.secondSend === false ? [] : (options.backups ?? []).flatMap(backup => configuredJudge(backup) ?? []);
  const calls = packJudgeCalls(parts, options.maxMaterialCodePoints);
  if (!Number.isSafeInteger(options.deadlineMs) || options.deadlineMs < 1) throw new RangeError("Invalid judge deadline");
  const signal = AbortSignal.timeout(options.deadlineMs);
  const concurrency = options.maxConcurrentCalls ?? PUBLICATION_CHECK_MAX_CALLS_IN_FLIGHT;
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new RangeError("Invalid judge concurrency");
  const results: JudgeCallResult[] = new Array(calls.length);
  // Each call's packet, built at its first send. A second send carries the very same packet: the same boundary marker, so the
  // vendor may read its start from its cache, and the same value the answer must carry. A backup is sent the same packet too.
  const framed: { packet: PromptPacket; expectedCall: string }[] = new Array(calls.length);
  // The calls whose last send failed in a way the transport knows the same call meets again.
  const refused = new Set<number>();
  // The calls whose last send failed in a way after which no other AI is asked (a money stop, a vendor that declined).
  const noBackup = new Set<number>();
  // The calls whose last send met the gate's slots full for its whole slot wait.
  const slotsFull = new Set<number>();
  // The AI whose readable answer each call holds.
  const answeredBy: (PublicationJudgePort | undefined)[] = new Array(calls.length);
  let judgeCallCount = 0;
  // The debate was deleted: asked no more, and no other call is tried.
  let gone = false;
  const mayStillSend = async (): Promise<boolean> => {
    if (gone || options.mayStillSend === undefined) return !gone;
    const stays = await askedInTime(signal, options.mayStillSend);
    if (stays === false) gone = true;
    return stays === true;
  };
  const usage: { input_tokens?: number; output_tokens?: number; cost_usd?: number } = {};
  const add = (key: keyof typeof usage, value: number | undefined) => { if (value !== undefined) usage[key] = (usage[key] ?? 0) + value; };
  const report = (event: string, code: JudgeFailureCause | "PRIVATE_CONTENT_ERASED"): void => {
    try { options.report?.({ event, code }); } catch { /* A failing log sink never fails a check. */ }
  };
  async function send(index: number, by: PublicationJudgePort): Promise<void> {
    const call = calls[index]!;
    if (!await mayStillSend()) {
      results[index] ??= { ok: false, cause: signal.aborted ? "JUDGE_DEADLINE" : "JUDGE_TRANSPORT_FAILED" };
      return;
    }
    refused.delete(index);
    noBackup.delete(index);
    slotsFull.delete(index);
    if (signal.aborted) { results[index] = { ok: false, cause: "JUDGE_DEADLINE" }; return; }
    try {
      if (framed[index] === undefined) {
        const { packet, fence } = buildFramedPrompt({ contract: publicationCheckContract(), material: call.fields });
        framed[index] = { packet, expectedCall: judgeCallValue(fence) };
      }
      const { packet, expectedCall } = framed[index]!;
      judgeCallCount++;
      const response = await withinDeadline(by, packet, signal);
      add("input_tokens", response.usage?.input_tokens);
      add("output_tokens", response.usage?.output_tokens);
      add("cost_usd", response.usage?.cost_usd);
      const result = parseJudgeAnswer(response.text, call.fields.map(field => field.name), expectedCall);
      results[index] = result;
      if (result.ok) answeredBy[index] = by;
      if (result.ok && result.answer.verdict === "ALLOW") options.allowed?.(callKeyOf(call.fields));
    } catch (error) {
      const cause = error instanceof TypedDomainError && error.code.startsWith("PROMPT_") ? "JUDGE_DOOR_REFUSED"
        : signal.aborted ? "JUDGE_DEADLINE"
        : error instanceof PublicationJudgeFailure ? error.cause : "JUDGE_TRANSPORT_FAILED";
      results[index] = { ok: false, cause };
      if (error instanceof PublicationJudgeFailure && error.notSent) judgeCallCount--;
      if (error instanceof PublicationJudgeFailure && error.refused) refused.add(index);
      if (error instanceof PublicationJudgeFailure && error.noBackup) noBackup.add(index);
      if (error instanceof PublicationJudgeFailure && error.slotsFull) slotsFull.add(index);
    }
  }
  /** One wave to one AI: the calls at these indexes, in order, never more than the bound in flight. */
  async function wave(indexes: readonly number[], by: PublicationJudgePort): Promise<void> {
    let next = 0;
    const worker = async () => { while (next < indexes.length) await send(indexes[next++]!, by); };
    await Promise.all(Array.from({ length: Math.min(concurrency, indexes.length) }, () => worker()));
  }
  const failedCalls = (): number[] => results.flatMap((result, index) => result.ok ? [] : [index]);
  calls.forEach((call, index) => {
    if (options.allowedBefore?.has(callKeyOf(call.fields)) === true) {
      results[index] = { ok: true, answer: { verdict: "ALLOW", rules: [], parts: [], possibly_illegal: false } };
    }
  });
  await wave(calls.flatMap((_call, index) => results[index] === undefined ? [index] : []), judge);
  // One AI call that ends badly must not stop the person's task: when only such failures stand between the parts and an answer,
  // the failed calls are sent once more, in one second wave, inside the same deadline. Not when any call already gave a verdict
  // that refuses or doubts (that stands as given and decides), when a failure is one a second send cannot cure, or when time is up.
  // A call the gate refused because its slots stayed full for its whole slot wait goes to the first backup instead, when there is
  // one: sent to the same gate again it would most likely wait that long again, and leave the backup no time.
  const firstWave = combineJudgeCalls(results);
  const failed = failedCalls();
  if (options.secondSend !== false && firstWave.outcome === "UNAVAILABLE" && !signal.aborted && failed.length > 0 && failed.every(index => {
    const result = results[index]!;
    return !result.ok && JUDGE_FAILURES_SENT_AGAIN.has(result.cause) && !refused.has(index);
  }) && await mayStillSend()) {
    const again = failed.filter(index => !(backups.length > 0 && slotsFull.has(index)));
    if (again.length > 0) {
      await wave(again, judge);
      if (!gone) report(combineJudgeCalls(results).outcome !== "UNAVAILABLE" ? "api.publication_check.second_try_answered"
        : "api.publication_check.second_try_failed", firstWave.cause!);
    }
  }
  // Then the backups, in their order, each once: only the calls still without a verdict, in one wave, inside the same deadline,
  // and only while backupMayAnswer holds. A verdict a backup gives stands as given, as the first AI's does.
  const asked: PublicationJudgePort[] = [judge];
  const beforeBackups = combineJudgeCalls(results);
  let answeredByBackup: number | null = null;
  for (const [position, backup] of backups.entries()) {
    if (!backupMayAnswer(results, noBackup, signal) || !await mayStillSend()) break;
    asked.push(backup);
    await wave(failedCalls(), backup);
    if (combineJudgeCalls(results).outcome !== "UNAVAILABLE") { answeredByBackup = position; break; }
  }
  // Asked once more: calls that were already on their way when the debate was deleted decide nothing about it.
  await mayStillSend();
  if (gone) {
    report("api.publication_check.stopped", "PRIVATE_CONTENT_ERASED");
    return { result: { outcome: "UNAVAILABLE", cause: "JUDGE_TRANSPORT_FAILED", debate_gone: true }, rules: [], partKinds: [], ground: null, judgeCallCount, usage, judges: asked };
  }
  if (asked.length > 1) {
    report(answeredByBackup === 0 ? "api.publication_check.first_backup_answered" : answeredByBackup === 1
      ? "api.publication_check.second_backup_answered" : "api.publication_check.backups_failed", beforeBackups.cause!);
  }
  const combined = combineJudgeCalls(results);
  /** The AIs whose answers at these calls the result rests on, in the order they were asked. */
  const judgesOf = (indexes: readonly number[]): readonly PublicationJudgePort[] =>
    asked.filter(ai => indexes.some(index => answeredBy[index] === ai));
  if (combined.outcome === "ALLOW") {
    return { result: { outcome: "ALLOW" }, rules: [], partKinds: [], ground: null, judgeCallCount, usage, judges: judgesOf(calls.map((_call, index) => index)) };
  }
  if (combined.outcome === "UNAVAILABLE") {
    // The record keeps the first failed call's cause; a call that ran out of time beside it is told apart (`ranOutOfTime`).
    const outOfTime = combined.cause !== "JUDGE_DEADLINE" && results.some(result => !result.ok && result.cause === "JUDGE_DEADLINE");
    return { result: { outcome: "UNAVAILABLE", cause: combined.cause!, ...(outOfTime ? { out_of_time: true as const } : {}) }, rules: [], partKinds: [], ground: null, judgeCallCount, usage, judges: asked };
  }
  // Every part any call refused or doubted is told, each with what it was refused or doubted for. A call that named no part
  // stands for its own fields (one part kind per call), never for the parts the other calls carried. The personal-details rule's
  // parts are told as personal details; every other refused or doubted part (under rule 1 or 2, or a doubt that named no rule)
  // keeps the content rule's ground.
  const contentNames = new Set<string>(), personalNames = new Set<string>();
  const rules = new Set<PublicationCheckRule>();
  results.forEach((result, index) => {
    if (!result?.ok || result.answer.verdict === "ALLOW") return;
    const names = result.answer.parts.length > 0 ? result.answer.parts : calls[index]!.fields.map(field => field.name);
    const personal = result.answer.rules.includes(PERSONAL_DETAILS_RULE);
    const content = result.answer.rules.length === 0 || result.answer.rules.some(rule => rule !== PERSONAL_DETAILS_RULE);
    for (const name of names) {
      if (personal) personalNames.add(name);
      if (content) contentNames.add(name);
    }
    for (const rule of result.answer.rules) rules.add(rule);
  });
  const partsOf = (names: ReadonlySet<string>) => PUBLICATION_PART_KINDS.filter(kind => names.has(kind.toLowerCase()));
  const personalParts = partsOf(personalNames), contentParts = partsOf(contentNames);
  const partKinds = PUBLICATION_PART_KINDS.filter(kind => personalParts.includes(kind) || contentParts.includes(kind));
  const refusedFor = new Map<PublicationPartKind, Set<RefusedKind["refusedFor"][number]>>();
  results.forEach((result, index) => {
    if (result?.ok && result.answer.verdict === "ALLOW") return;
    const named = result?.ok ? result.answer.parts : [];
    for (const name of named.length > 0 ? named : calls[index]!.fields.map(field => field.name)) {
      const kind = PUBLICATION_PART_KINDS.find(one => one.toLowerCase() === name);
      if (kind === undefined) continue;
      const whys = refusedFor.get(kind) ?? new Set();
      refusedFor.set(kind, whys);
      if (!result?.ok || result.answer.rules.length === 0) whys.add("UNSURE");
      else for (const rule of result.answer.rules) whys.add(rule === PERSONAL_DETAILS_RULE ? "PERSONAL" : "CONTENT");
    }
  });
  const ground: PublicationRefusalGround = contentParts.length === 0 ? "PERSONAL_DATA"
    : combined.outcome === "BLOCK" && combined.possibly_illegal ? "TERMS_AND_POSSIBLY_ILLEGAL" : "TERMS";
  return {
    result: { outcome: combined.outcome, statement: { outcome: combined.outcome, parts: partKinds, ground,
      ...(personalParts.length > 0 ? { personal_details: { parts: personalParts } } : {}),
      automated: true, visibility: "PRIVATE" },
      refused: PUBLICATION_PART_KINDS.flatMap(kind => refusedFor.has(kind) ? [{ kind, refusedFor: [...refusedFor.get(kind)!] }] : []) },
    rules: [...rules].sort((x, y) => x - y), partKinds, ground, judgeCallCount, usage,
    judges: judgesOf(results.flatMap((result, index) => result?.ok && result.answer.verdict !== "ALLOW" ? [index] : []))
  };
}

export function createPublicationContentCheck(deps: {
  judge: () => PublicationJudgePort | null;
  recorder: PublicationCheckRecorder;
  clock: () => Date;
  deadlineMs: number;
  maxMaterialCodePoints?: number;
  maxConcurrentCalls?: number;
  /** The AIs asked after the judge, in turn (judgeParts); none without the gates. */
  backups?: readonly PublicationJudgePort[];
  /** What an earlier attempt of this check already had allowed, and where newly allowed calls go (judgeParts). */
  allowedBefore?: ReadonlySet<string>;
  allowed?: (key: string) => void;
  /** Where the check says it sent calls a second time, or to a backup, and how that ended (judgeParts). */
  report?: (line: Readonly<{ event: string; code: string }>) => void;
  /** Whether this debate or dig still has its private content (judgeParts): not once its person deleted it. */
  mayStillSend?: (runId: string) => Promise<boolean>;
  /** The first-run measure: what the judges reported using on this check. A failure here is no reason to fail the check. */
  recordUsage?: (row: Readonly<{ subject_id: string; attempted_at: Date; judge_call_count: number; input_tokens: number | null; output_tokens: number | null; cost_usd: number | null }>) => Promise<void>;
}): PublicationContentCheck {
  return { async check({ runId, snapshot }) {
    const attemptedAt = deps.clock(), judge = configuredJudge(deps.judge());
    const { mayStillSend, ...options } = deps;
    const judged = await judgeParts({ ...options, judge, ...(mayStillSend === undefined ? {} : { mayStillSend: () => mayStillSend(runId) }) },
      extractCheckedText(snapshot));
    const gone = judged.result.outcome === "UNAVAILABLE" && judged.result.debate_gone === true;
    // The record names the AIs the result rests on (JudgedParts.judges); with the first AI alone, its own identifiers.
    const named = judgeIdentifiersOf(judged.judges);
    // Every call was allowed before, each written in the record of its own attempt: this one asked nobody and adds no record.
    if (judged.result.outcome === "ALLOW" && judged.judgeCallCount === 0) return judged.result;
    if (!gone) await deps.recorder.record({
      run_id: runId, attempted_at: attemptedAt, outcome: judged.result.outcome,
      failure_cause: judged.result.outcome === "UNAVAILABLE" ? judged.result.cause : null,
      rules: judged.rules, part_kinds: judged.partKinds, ground: judged.ground,
      judge_provider_ref: named?.providerRef ?? null, judge_model_id: named?.modelId ?? null,
      policy_version: PUBLICATION_CHECK_POLICY_VERSION, judge_call_count: judged.judgeCallCount
    });
    if (judged.judgeCallCount > 0) {
      try {
        await deps.recordUsage?.({ subject_id: runId, attempted_at: attemptedAt, judge_call_count: judged.judgeCallCount, input_tokens: judged.usage?.input_tokens ?? null, output_tokens: judged.usage?.output_tokens ?? null, cost_usd: judged.usage?.cost_usd ?? null });
      } catch { /* Only a measure: the check's answer stands without it. */ }
    }
    return judged.result;
  } };
}
