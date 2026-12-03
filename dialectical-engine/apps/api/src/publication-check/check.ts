import { PUBLICATION_PART_KINDS, type PublicDebate, type PublicationPartKind, type PublicationRefusalStatement } from "../../../../packages/contract/src/index.js";
import { TypedDomainError } from "../../../../packages/kernel/src/index.js";
import type { PromptPacket } from "../../../../packages/providers/src/index.js";
import { buildFramedPrompt } from "../../../../packages/providers/src/prompt-frame.js";
import { extractCheckedText, packJudgeCalls, type CheckedText } from "./material.js";
import { publicationCheckContract, PUBLICATION_CHECK_POLICY_VERSION } from "./policy.js";
import { personTypedDetails } from "./personal-details.js";
import { combineJudgeCalls, judgeCallValue, parseJudgeAnswer, PERSONAL_DETAILS_RULE, type JudgeCallResult, type PublicationCheckRule } from "./verdict.js";

export type JudgeFailureCause = "JUDGE_NOT_CONFIGURED" | "JUDGE_DOOR_REFUSED" | "JUDGE_TRANSPORT_FAILED"
  | "JUDGE_HTTP_STATUS" | "JUDGE_DEADLINE" | "JUDGE_ANSWER_NOT_JSON" | "JUDGE_ANSWER_SCHEMA" | "JUDGE_ANSWER_UNKNOWN_PART";
export class PublicationJudgeFailure extends Error {
  constructor(override readonly cause: JudgeFailureCause) { super(cause); this.name = "PublicationJudgeFailure"; }
}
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
type JudgeOptions = { judge: PublicationJudgePort | null; deadlineMs: number; maxMaterialCodePoints?: number; maxConcurrentCalls?: number };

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
  const sentFieldNames = new Set<string>();
  let next = 0, judgeCallCount = 0;
  const usage: { input_tokens?: number; output_tokens?: number; cost_usd?: number } = {};
  const add = (key: keyof typeof usage, value: number | undefined) => { if (value !== undefined) usage[key] = (usage[key] ?? 0) + value; };
  async function worker() {
    while (next < calls.length) {
      const index = next++, call = calls[index]!;
      if (signal.aborted) { results[index] = { ok: false, cause: "JUDGE_DEADLINE" }; continue; }
      try {
        const { packet, fence } = buildFramedPrompt({ contract: publicationCheckContract(), material: call.fields });
        const expectedCall = judgeCallValue(fence);
        judgeCallCount++;
        for (const field of call.fields) sentFieldNames.add(field.name);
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
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, calls.length) }, () => worker()));
  const combined = combineJudgeCalls(results);
  if (combined.outcome === "ALLOW") return { result: { outcome: "ALLOW" }, rules: [], partKinds: [], ground: null, judgeCallCount, usage };
  if (combined.outcome === "UNAVAILABLE") return { result: { outcome: "UNAVAILABLE", cause: combined.cause! }, rules: [], partKinds: [], ground: null, judgeCallCount, usage };
  const names = combined.outcome === "UNSURE" && combined.parts.length === 0
    ? [...sentFieldNames] : combined.parts;
  const partKinds = PUBLICATION_PART_KINDS.filter(kind => names.includes(kind.toLowerCase()));
  // Every part the personal-details rule refused or doubted, in any call: the person is told about it beside whatever ground the
  // outcome has (a question refused for personal details while the arguments were refused for hatred).
  const personalNames = new Set<string>();
  results.forEach((result, index) => {
    if (!result?.ok || result.answer.verdict === "ALLOW" || !result.answer.rules.includes(PERSONAL_DETAILS_RULE)) return;
    for (const name of result.answer.parts.length > 0 ? result.answer.parts : calls[index]!.fields.map(field => field.name)) personalNames.add(name);
  });
  const personalParts = PUBLICATION_PART_KINDS.filter(kind => personalNames.has(kind.toLowerCase()));
  // The ground follows the rules of the outcome's answers: the personal-data ground when the personal-details rule is the only one
  // they name, the content rule's otherwise (an UNSURE that names no rule keeps the Terms ground, as before).
  const personalOnly = combined.rules.length > 0 && combined.rules.every(rule => rule === PERSONAL_DETAILS_RULE);
  const ground: PublicationRefusalGround = personalOnly ? "PERSONAL_DATA"
    : combined.outcome === "BLOCK" && combined.possibly_illegal ? "TERMS_AND_POSSIBLY_ILLEGAL" : "TERMS";
  const rules = [...new Set([...combined.rules, ...(personalParts.length > 0 ? [PERSONAL_DETAILS_RULE] : [])])].sort((x, y) => x - y);
  return {
    result: { outcome: combined.outcome, statement: { outcome: combined.outcome, parts: partKinds, ground,
      ...(personalParts.length > 0 ? { personal_details: { parts: personalParts, kinds: ["IDENTIFIES_PRIVATE_PERSON" as const] } } : {}),
      automated: true, visibility: "PRIVATE" } },
    rules, partKinds: PUBLICATION_PART_KINDS.filter(kind => partKinds.includes(kind) || personalParts.includes(kind)), ground, judgeCallCount, usage
  };
}

/**
 * The detector's refusal (personal-details.ts): what the person typed carries a personal identifier, so the text is refused under
 * the personal-details rule before any AI call, and nothing is spent. It names no judge and counts no call.
 */
function refusedByDetector(snapshot: PublicDebate): JudgedParts | null {
  const found = personTypedDetails(snapshot);
  if (found === null) return null;
  return {
    result: { outcome: "BLOCK", statement: { outcome: "BLOCK", parts: [...found.partKinds], ground: "PERSONAL_DATA",
      personal_details: { parts: [...found.partKinds], kinds: [...found.details] }, automated: true, visibility: "PRIVATE" } },
    rules: [PERSONAL_DETAILS_RULE], partKinds: found.partKinds, ground: "PERSONAL_DATA", judgeCallCount: 0
  };
}

export function createPublicationContentCheck(deps: {
  judge: () => PublicationJudgePort | null;
  recorder: PublicationCheckRecorder;
  clock: () => Date;
  deadlineMs: number;
  maxMaterialCodePoints?: number;
  maxConcurrentCalls?: number;
  /** The first-run measure: what the judge reported using on this check. A failure here is no reason to fail the check. */
  recordUsage?: (row: Readonly<{ subject_id: string; attempted_at: Date; judge_call_count: number; input_tokens: number | null; output_tokens: number | null; cost_usd: number | null }>) => Promise<void>;
}): PublicationContentCheck {
  return { async check({ runId, snapshot }) {
    const attemptedAt = deps.clock(), judge = configuredJudge(deps.judge());
    const detected = refusedByDetector(snapshot);
    const judged = detected ?? await judgeParts({ ...deps, judge }, extractCheckedText(snapshot));
    const judgeNamed = detected === null ? judge : null;
    await deps.recorder.record({
      run_id: runId, attempted_at: attemptedAt, outcome: judged.result.outcome,
      failure_cause: judged.result.outcome === "UNAVAILABLE" ? judged.result.cause : null,
      rules: judged.rules, part_kinds: judged.partKinds, ground: judged.ground,
      judge_provider_ref: judgeNamed?.providerRef ?? null, judge_model_id: judgeNamed?.modelId ?? null,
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
