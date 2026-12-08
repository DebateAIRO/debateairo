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
  /** `refused`: the transport knows the same call sent again meets the same refusal (gate-transport.ts refusedAgain). */
  constructor(override readonly cause: JudgeFailureCause, readonly refused = false) { super(cause); this.name = "PublicationJudgeFailure"; }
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
export interface PublicationJudgePort {
  readonly providerRef: string;
  readonly modelId: string;
  complete(input: { packet: PromptPacket; signal: AbortSignal }): Promise<{ text: string; usage?: Readonly<{ input_tokens?: number; output_tokens?: number; cost_usd?: number }> }>;
}
export type PublicationRefusalGround = PublicationRefusalStatement["ground"];
export type PublicationCheckResult = { outcome: "ALLOW" }
  | { outcome: "BLOCK" | "UNSURE"; statement: PublicationRefusalStatement }
  | { outcome: "UNAVAILABLE"; cause: JudgeFailureCause };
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
  /** Where the check says it sent calls a second time and how that ended: an event and a code, never any text it judged. */
  report?: (line: Readonly<{ event: string; code: string }>) => void;
  /**
   * False: every call is sent once, never a second time. Only the operator's trial of the checks (tools/check-trial) sets it:
   * it shows each answer the judge gave and spends only the calls it announced. The site's checks leave it out.
   */
  secondSend?: boolean;
};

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
  /** What the judge reported across this check's calls; empty when it reported nothing. */
  usage?: Readonly<{ input_tokens?: number; output_tokens?: number; cost_usd?: number }>;
  rules: readonly PublicationCheckRule[];
  partKinds: readonly PublicationPartKind[];
  ground: PublicationRefusalGround | null;
  judgeCallCount: number;
};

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
  if (judge === null) return { result: { outcome: "UNAVAILABLE", cause: "JUDGE_NOT_CONFIGURED" }, rules: [], partKinds: [], ground: null, judgeCallCount: 0 };
  const calls = packJudgeCalls(parts, options.maxMaterialCodePoints);
  if (!Number.isSafeInteger(options.deadlineMs) || options.deadlineMs < 1) throw new RangeError("Invalid judge deadline");
  const signal = AbortSignal.timeout(options.deadlineMs);
  const concurrency = options.maxConcurrentCalls ?? PUBLICATION_CHECK_MAX_CALLS_IN_FLIGHT;
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new RangeError("Invalid judge concurrency");
  const results: JudgeCallResult[] = new Array(calls.length);
  // Each call's packet, built at its first send. A second send carries the very same packet: the same boundary marker, so the
  // vendor may read its start from its cache, and the same value the answer must carry.
  const framed: { packet: PromptPacket; expectedCall: string }[] = new Array(calls.length);
  // The calls whose last send failed in a way the transport knows the same call meets again.
  const refused = new Set<number>();
  let judgeCallCount = 0;
  const usage: { input_tokens?: number; output_tokens?: number; cost_usd?: number } = {};
  const add = (key: keyof typeof usage, value: number | undefined) => { if (value !== undefined) usage[key] = (usage[key] ?? 0) + value; };
  async function send(index: number): Promise<void> {
    const call = calls[index]!;
    refused.delete(index);
    if (signal.aborted) { results[index] = { ok: false, cause: "JUDGE_DEADLINE" }; return; }
    try {
      if (framed[index] === undefined) {
        const { packet, fence } = buildFramedPrompt({ contract: publicationCheckContract(), material: call.fields });
        framed[index] = { packet, expectedCall: judgeCallValue(fence) };
      }
      const { packet, expectedCall } = framed[index]!;
      judgeCallCount++;
      const response = await withinDeadline(judge!, packet, signal);
      add("input_tokens", response.usage?.input_tokens);
      add("output_tokens", response.usage?.output_tokens);
      add("cost_usd", response.usage?.cost_usd);
      results[index] = parseJudgeAnswer(response.text, call.fields.map(field => field.name), expectedCall);
    } catch (error) {
      const cause = error instanceof TypedDomainError && error.code.startsWith("PROMPT_") ? "JUDGE_DOOR_REFUSED"
        : signal.aborted ? "JUDGE_DEADLINE"
        : error instanceof PublicationJudgeFailure ? error.cause : "JUDGE_TRANSPORT_FAILED";
      results[index] = { ok: false, cause };
      if (error instanceof PublicationJudgeFailure && error.refused) refused.add(index);
    }
  }
  /** One wave: the calls at these indexes, in order, never more than the bound in flight. */
  async function wave(indexes: readonly number[]): Promise<void> {
    let next = 0;
    const worker = async () => { while (next < indexes.length) await send(indexes[next++]!); };
    await Promise.all(Array.from({ length: Math.min(concurrency, indexes.length) }, () => worker()));
  }
  await wave(calls.map((_call, index) => index));
  // One AI call that ends badly must not stop the person's task: when only such failures stand between the parts and an answer,
  // the failed calls are sent once more, in one second wave, inside the same deadline. Not when any call already gave a verdict
  // that refuses or doubts (that stands as given and decides), when a failure is one a second send cannot cure, or when time is up.
  const firstWave = combineJudgeCalls(results);
  const failed = results.flatMap((result, index) => result.ok ? [] : [index]);
  if (options.secondSend !== false && firstWave.outcome === "UNAVAILABLE" && !signal.aborted && failed.length > 0 && failed.every(index => {
    const result = results[index]!;
    return !result.ok && JUDGE_FAILURES_SENT_AGAIN.has(result.cause) && !refused.has(index);
  })) {
    await wave(failed);
    const answered = combineJudgeCalls(results).outcome !== "UNAVAILABLE";
    try {
      options.report?.({ event: answered ? "api.publication_check.second_try_answered" : "api.publication_check.second_try_failed",
        code: firstWave.cause! });
    } catch { /* A failing log sink never fails a check. */ }
  }
  const combined = combineJudgeCalls(results);
  if (combined.outcome === "ALLOW") return { result: { outcome: "ALLOW" }, rules: [], partKinds: [], ground: null, judgeCallCount, usage };
  if (combined.outcome === "UNAVAILABLE") return { result: { outcome: "UNAVAILABLE", cause: combined.cause! }, rules: [], partKinds: [], ground: null, judgeCallCount, usage };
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
  const ground: PublicationRefusalGround = contentParts.length === 0 ? "PERSONAL_DATA"
    : combined.outcome === "BLOCK" && combined.possibly_illegal ? "TERMS_AND_POSSIBLY_ILLEGAL" : "TERMS";
  return {
    result: { outcome: combined.outcome, statement: { outcome: combined.outcome, parts: partKinds, ground,
      ...(personalParts.length > 0 ? { personal_details: { parts: personalParts } } : {}),
      automated: true, visibility: "PRIVATE" } },
    rules: [...rules].sort((x, y) => x - y), partKinds, ground, judgeCallCount, usage
  };
}

export function createPublicationContentCheck(deps: {
  judge: () => PublicationJudgePort | null;
  recorder: PublicationCheckRecorder;
  clock: () => Date;
  deadlineMs: number;
  maxMaterialCodePoints?: number;
  maxConcurrentCalls?: number;
  /** Where the check says it sent calls a second time and how that ended (judgeParts). */
  report?: (line: Readonly<{ event: string; code: string }>) => void;
  /** The first-run measure: what the judge reported using on this check. A failure here is no reason to fail the check. */
  recordUsage?: (row: Readonly<{ subject_id: string; attempted_at: Date; judge_call_count: number; input_tokens: number | null; output_tokens: number | null; cost_usd: number | null }>) => Promise<void>;
}): PublicationContentCheck {
  return { async check({ runId, snapshot }) {
    const attemptedAt = deps.clock(), judge = configuredJudge(deps.judge());
    const judged = await judgeParts({ ...deps, judge }, extractCheckedText(snapshot));
    await deps.recorder.record({
      run_id: runId, attempted_at: attemptedAt, outcome: judged.result.outcome,
      failure_cause: judged.result.outcome === "UNAVAILABLE" ? judged.result.cause : null,
      rules: judged.rules, part_kinds: judged.partKinds, ground: judged.ground,
      judge_provider_ref: judge?.providerRef ?? null, judge_model_id: judge?.modelId ?? null,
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
