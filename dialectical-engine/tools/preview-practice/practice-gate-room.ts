/**
 * Preview practice: does each gate a formats run uses have room for it, and what may the run spend there?
 *
 * Plain words: a practice spends from the same daily pots as the site. Before the first call, a formats run works out,
 * per gate, the most its jobs may take: every send each job is allowed to make (a judging, arguing, answer-writing or
 * checking job its first try, its short follow-up and its full re-ask, up to its bound's allowance; a story job its call and
 * its one repair in each round), each priced as the site's own start-of-debate estimate prices a call
 * (apps/api/src/preview-budget-estimate.ts, the realistic worst case: its prompt at a realistic 64 KiB, a story call's at
 * the largest story request, its answer at the full length that send may ask, a later send at the longer length a retry
 * after a cut may ask, at the AI's list price), then 15% more. Beside that the gate keeps money and calls aside for calls
 * already in flight (its own number of calls at once at its largest hold), as the site's start-of-debate check keeps them.
 * The run prints, for every gate, what it may take itself, what the gate keeps aside, and what the gate has left today,
 * then refuses to start when any gate it uses has less money or fewer calls left than the two together, saying which part
 * is short. The gate's own limits are untouched: this only refuses earlier.
 */
import { exhaustive } from "@debateai/kernel";
import { lengthRetryTokenCeiling, PREVIEW_GLM_GENERATION_TOKEN_FLOOR, previewModelRow, type PreviewGateRemaining } from "@debateai/providers";
import {
  PREVIEW_ESTIMATE_MARGIN_DENOMINATOR,
  PREVIEW_ESTIMATE_MARGIN_NUMERATOR,
  previewGateEstimateCalls,
  previewGateEstimateNanoUsd,
  previewGateShortfall,
  realisticWorstCasePricer,
  type PreviewBilledCallType,
  type PreviewGateNeed
} from "../../apps/api/src/preview-budget-estimate.js";
import { PRACTICE_GATE_NAMES, type PracticeGateName } from "./practice-gate-observer.js";
import type { PracticeLane } from "./practice-lanes.js";
import type { PracticeLevelPlan } from "./practice-levels.js";
import { usd } from "./practice-report.js";
import { PracticeRefusal } from "./practice-settings.js";

/** The refusal of a run whose gate has less room than the run may take. */
export const PRACTICE_GATE_ROOM_TOO_SMALL = "PRACTICE_GATE_ROOM_TOO_SMALL" as const;

/**
 * Each lane bound's own allowance of sends (the practice's `bounds`: judge, synthesizer, evaluator; their `maxAttempts`). The
 * gateway never sends more in one call (packages/providers/src/index.ts: a call's sends are held to `bound.maxAttempts`), and
 * in formats it may send them all: a first try, then the short follow-up, then a full re-ask after it (the practice routes no
 * repair to another AI, so the full re-ask after a follow-up is open to the answer writer and checker too); a length retry
 * after a cut uses one of the same sends.
 */
export type PracticeLaneAllowances = Readonly<{ judge: number; synthesizer: number; evaluator: number }>;

/** One send a job may make: the kind of call it is priced as, and its place in the call (0: the first try). */
export type PracticeJobSend = Readonly<{ type: PreviewBilledCallType; send: number }>;

/**
 * Every send one job of a lane is allowed to make, in the order it may make them: the judging and arguing jobs one debate
 * call of their bound's whole allowance, the answer writer and checker one call of theirs, and a story job, in each round
 * the story may run, the real AI's call and its one repair (the story's own allowance of two; the other story role is a
 * local stand-in that sends nothing).
 */
export function practiceLaneSends(lane: PracticeLane, storyRounds: number, allowances: PracticeLaneAllowances): readonly PracticeJobSend[] {
  const sends = (type: PreviewBilledCallType, count: number): PracticeJobSend[] =>
    Array.from({ length: Math.max(1, count) }, (_unused, send) => Object.freeze({ type, send }));
  const story = (first: PreviewBilledCallType, repair: PreviewBilledCallType): PracticeJobSend[] =>
    Array.from({ length: storyRounds }, () => [Object.freeze({ type: first, send: 0 }), Object.freeze({ type: repair, send: 1 })]).flat();
  switch (lane) {
    case "JUDGE_POSITION": case "JUDGE_ATTACK": case "JUDGE_CROSS": case "PANEL": case "REVIEW": return sends("DEBATE", allowances.judge);
    case "SYNTHESIZER": return sends("ANSWER_WRITER", allowances.synthesizer);
    case "EVALUATOR": return sends("ANSWER_CHECKER", allowances.evaluator);
    case "STORYTELLER": return story("STORYTELLER", "STORYTELLER_RETRY");
    case "STORY_CHECKER": return story("STORY_CHECKER", "STORY_CHECKER_RETRY");
    default: return exhaustive(lane);
  }
}

const withMargin = (value: bigint): bigint =>
  (value * PREVIEW_ESTIMATE_MARGIN_NUMERATOR + PREVIEW_ESTIMATE_MARGIN_DENOMINATOR - 1n) / PREVIEW_ESTIMATE_MARGIN_DENOMINATOR;

/**
 * Each gate's need for a formats run, in the site's own shape (PreviewGateNeed): its models, every send their jobs may make
 * (each model does every lane `samples` times, once per `--levels` run of it), the sends with the 15% margin, and their money
 * at the realistic worst case with the margin. `judgeTokenCeiling` is the arguing jobs' first answer length (the judge bound
 * the practice asks with); a later send of the same call is priced at the length a retry after that many cuts may ask
 * (lengthRetryTokenCeiling), held to the row's own bound. A gate with no model gets no need.
 */
export function practiceFormatsGateNeeds(input: Readonly<{
  models: readonly string[];
  lanes: readonly PracticeLane[];
  samples: number;
  levels?: PracticeLevelPlan;
  judgeTokenCeiling: number;
  storyRounds: number;
  allowances: PracticeLaneAllowances;
}>): readonly PreviewGateNeed[] {
  const debate = Math.max(input.judgeTokenCeiling, PREVIEW_GLM_GENERATION_TOKEN_FLOOR);
  // Every story kind at its most: the pricer reads a non-zero story size as "this register has a story".
  const priceOf = (send: number) => {
    const ask = lengthRetryTokenCeiling(debate, send);
    return realisticWorstCasePricer({ debate: ask, storyteller: debate, storytellerRetry: debate, storyChecker: debate });
  };
  const perJob = input.lanes.flatMap((lane) => practiceLaneSends(lane, input.storyRounds, input.allowances));
  const needs: PreviewGateNeed[] = [];
  for (const gate of PRACTICE_GATE_NAMES) {
    const models = input.models.filter((model) => previewModelRow(model)?.provider === gate);
    if (models.length === 0) continue;
    let calls = 0;
    let nanoUsd = 0n;
    for (const model of models) {
      const row = previewModelRow(model)!;
      const jobs = input.samples * (input.levels?.[model]?.length ?? 1);
      calls += jobs * perJob.length;
      nanoUsd += BigInt(jobs) * perJob.reduce((sum, one) => sum + priceOf(one.send)(row, one.type), 0n);
    }
    needs.push(Object.freeze({ gate, modelIds: Object.freeze([...models]), expectedCalls: calls,
      callsWithMargin: Number(withMargin(BigInt(calls))), callsNanoUsd: withMargin(nanoUsd) }));
  }
  return Object.freeze(needs);
}

/**
 * One gate's room before the run, in its three parts: what the run itself may take (its sends and their money, 15% added),
 * what the gate keeps aside for calls already in flight (its calls at once, each at its largest hold), and what it has left
 * today; and which of money and calls fall short of the first two together.
 */
export type PracticeGateRoom = Readonly<{
  gate: PracticeGateName;
  models: readonly string[];
  runCalls: number;
  runNanoUsd: bigint;
  heldCalls: number;
  heldNanoUsd: bigint;
  leftCalls: number;
  leftNanoUsd: bigint;
  moneyShort: boolean;
  callsShort: boolean;
}>;

/** Each need beside its gate's "what is left today" (read before the run); a gate without an answer refuses. */
export function practiceGateRooms(needs: readonly PreviewGateNeed[],
  before: Readonly<Partial<Record<PracticeGateName, PreviewGateRemaining | null>>>): readonly PracticeGateRoom[] {
  return Object.freeze(needs.map((need) => {
    const remaining = before[need.gate];
    if (remaining === null || remaining === undefined) throw new PracticeRefusal("PRACTICE_GATE_UNREACHABLE", need.gate);
    const totalCalls = previewGateEstimateCalls(need, remaining);
    const totalNanoUsd = previewGateEstimateNanoUsd(need, remaining);
    // The site's own check decides; the parts only say which one is short.
    const short = previewGateShortfall(need, remaining) !== null;
    const callsShort = short && remaining.remainingCalls < totalCalls;
    return Object.freeze({ gate: need.gate, models: need.modelIds,
      runCalls: need.callsWithMargin, runNanoUsd: need.callsNanoUsd,
      heldCalls: totalCalls - need.callsWithMargin, heldNanoUsd: totalNanoUsd - need.callsNanoUsd,
      leftCalls: remaining.remainingCalls, leftNanoUsd: remaining.remainingNanoUsd,
      callsShort, moneyShort: short && remaining.remainingNanoUsd < totalNanoUsd });
  }));
}

/** The line printed for one gate before the first call: the three parts, and "NOT ENOUGH" when they do not fit. */
export function practiceGateRoomLine(room: PracticeGateRoom): string {
  return `room: ${room.gate} (${room.models.join(", ")}): this run may take up to $${usd(room.runNanoUsd)} and `
    + `${String(room.runCalls)} calls itself (every send each job may make, at its worst size, 15% more); the gate keeps `
    + `$${usd(room.heldNanoUsd)} and ${String(room.heldCalls)} calls aside for calls already in flight; it has `
    + `$${usd(room.leftNanoUsd)} and ${String(room.leftCalls)} calls left today`
    + (room.moneyShort || room.callsShort ? ": NOT ENOUGH" : "");
}

/**
 * Why one gate has too little room, in plain words: for money and for calls, whichever is short, what the run itself may
 * take, what the gate keeps aside for calls already in flight, the two together and what is left today; and, when the run
 * alone would fit, that the rest is the part kept aside.
 */
export function practiceGateRoomShortfall(room: PracticeGateRoom): string {
  const parts: string[] = [];
  if (room.moneyShort) {
    const fitsAlone = room.runNanoUsd <= room.leftNanoUsd;
    parts.push(`not enough money: the run itself may take up to $${usd(room.runNanoUsd)}, the gate keeps $${usd(room.heldNanoUsd)} `
      + `aside for calls already in flight, together $${usd(room.runNanoUsd + room.heldNanoUsd)}, and it has $${usd(room.leftNanoUsd)} `
      + `left today${fitsAlone ? " (the run alone would fit; what is missing is the part kept aside for calls in flight)" : ""}`);
  }
  if (room.callsShort) {
    const fitsAlone = room.runCalls <= room.leftCalls;
    parts.push(`not enough calls: the run itself may make up to ${String(room.runCalls)}, the gate keeps ${String(room.heldCalls)} `
      + `aside for calls already in flight, together ${String(room.runCalls + room.heldCalls)}, and it has ${String(room.leftCalls)} `
      + `left today${fitsAlone ? " (the run alone would fit; what is missing is the part kept aside for calls in flight)" : ""}`);
  }
  return `${room.gate}: ${parts.join("; ")}`;
}

/** Refuses the run when any gate it uses has less room than it may take, naming every such gate and the part that is short. */
export function assertPracticeGateRooms(rooms: readonly PracticeGateRoom[]): void {
  const short = rooms.filter((room) => room.moneyShort || room.callsShort);
  if (short.length === 0) return;
  throw new PracticeRefusal(PRACTICE_GATE_ROOM_TOO_SMALL,
    `${short.map(practiceGateRoomShortfall).join(" | ")} (fewer --samples, --lanes or --levels runs need less)`);
}
