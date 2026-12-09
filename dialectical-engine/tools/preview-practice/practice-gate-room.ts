/**
 * Preview practice: does each gate a formats run uses have room for it, and what may the run spend there?
 *
 * Plain words: a practice spends from the same daily pots as the site. Before the first call, a formats run works out,
 * per gate, the most its jobs may take, by the site's own start-of-debate rule (apps/api/src/preview-budget-estimate.ts,
 * the realistic worst case): every step's call once, its prompt at a realistic 64 KiB (a story call's at the largest
 * story request), its answer at the full length that call may ask, at the AI's list price; then 15% more, and what the
 * gate may hold at once for its calls in flight (its own number of calls at once at its largest hold). The run prints
 * that figure beside what the gate says is left today, for every gate, then refuses to start when any gate it uses has
 * less money or fewer calls left than that. The gate's own limits are untouched: this only refuses earlier.
 */
import { exhaustive } from "@debateai/kernel";
import { PREVIEW_GLM_GENERATION_TOKEN_FLOOR, previewModelRow, type PreviewGateRemaining } from "@debateai/providers";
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
 * The calls one job of a lane makes, each step once, as the site's estimate counts a debate's (a repeat try is left to the
 * 15% margin): one debate call for the arguing, panel and review jobs; one answer writer or answer checker call; and, for
 * the story jobs, the real AI's call and its one repair in each round the story may run (the other story role is a
 * local stand-in that sends nothing).
 */
export function practiceLaneCallTypes(lane: PracticeLane, storyRounds: number): readonly PreviewBilledCallType[] {
  switch (lane) {
    case "JUDGE_POSITION": case "JUDGE_ATTACK": case "JUDGE_CROSS": case "PANEL": case "REVIEW": return ["DEBATE"];
    case "SYNTHESIZER": return ["ANSWER_WRITER"];
    case "EVALUATOR": return ["ANSWER_CHECKER"];
    case "STORYTELLER": return Array.from({ length: storyRounds }, () => ["STORYTELLER", "STORYTELLER_RETRY"] as const).flat();
    case "STORY_CHECKER": return Array.from({ length: storyRounds }, () => ["STORY_CHECKER", "STORY_CHECKER_RETRY"] as const).flat();
    default: return exhaustive(lane);
  }
}

const withMargin = (value: bigint): bigint =>
  (value * PREVIEW_ESTIMATE_MARGIN_NUMERATOR + PREVIEW_ESTIMATE_MARGIN_DENOMINATOR - 1n) / PREVIEW_ESTIMATE_MARGIN_DENOMINATOR;

/**
 * Each gate's need for a formats run, in the site's own shape (PreviewGateNeed): its models, the calls of their jobs
 * (each model does every lane `samples` times, once per `--levels` run of it), the calls with the 15% margin, and their
 * money at the realistic worst case with the margin. `judgeTokenCeiling` is the arguing jobs' answer length (the judge
 * bound the practice asks with); the story jobs run `storyRounds` rounds at most. A gate with no model gets no need.
 */
export function practiceFormatsGateNeeds(input: Readonly<{
  models: readonly string[];
  lanes: readonly PracticeLane[];
  samples: number;
  levels?: PracticeLevelPlan;
  judgeTokenCeiling: number;
  storyRounds: number;
}>): readonly PreviewGateNeed[] {
  const debate = Math.max(input.judgeTokenCeiling, PREVIEW_GLM_GENERATION_TOKEN_FLOOR);
  // Every story kind at its most: the pricer reads a non-zero story size as "this register has a story".
  const price = realisticWorstCasePricer({ debate, storyteller: debate, storytellerRetry: debate, storyChecker: debate });
  const perJob = input.lanes.flatMap((lane) => practiceLaneCallTypes(lane, input.storyRounds));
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
      nanoUsd += BigInt(jobs) * perJob.reduce((sum, type) => sum + price(row, type), 0n);
    }
    needs.push(Object.freeze({ gate, modelIds: Object.freeze([...models]), expectedCalls: calls,
      callsWithMargin: Number(withMargin(BigInt(calls))), callsNanoUsd: withMargin(nanoUsd) }));
  }
  return Object.freeze(needs);
}

/** One gate's room before the run: what the run may take (calls and money, the gate's in-flight hold included) and what is left. */
export type PracticeGateRoom = Readonly<{
  gate: PracticeGateName;
  models: readonly string[];
  needCalls: number;
  needNanoUsd: bigint;
  leftCalls: number;
  leftNanoUsd: bigint;
  /** Null when the gate has room; else why not, in the site's own words. */
  shortfall: string | null;
}>;

/** Each need beside its gate's "what is left today" (read before the run); a gate without an answer refuses. */
export function practiceGateRooms(needs: readonly PreviewGateNeed[],
  before: Readonly<Partial<Record<PracticeGateName, PreviewGateRemaining | null>>>): readonly PracticeGateRoom[] {
  return Object.freeze(needs.map((need) => {
    const remaining = before[need.gate];
    if (remaining === null || remaining === undefined) throw new PracticeRefusal("PRACTICE_GATE_UNREACHABLE", need.gate);
    return Object.freeze({ gate: need.gate, models: need.modelIds,
      needCalls: previewGateEstimateCalls(need, remaining), needNanoUsd: previewGateEstimateNanoUsd(need, remaining),
      leftCalls: remaining.remainingCalls, leftNanoUsd: remaining.remainingNanoUsd,
      shortfall: previewGateShortfall(need, remaining)?.reason ?? null });
  }));
}

/** The line printed for one gate before the first call. */
export function practiceGateRoomLine(room: PracticeGateRoom): string {
  return `room: ${room.gate} (${room.models.join(", ")}): this run may take up to $${usd(room.needNanoUsd)} and `
    + `${String(room.needCalls)} calls there (the site's start-of-debate rule: every step's call at its worst size, 15% more, `
    + `and the gate's calls in flight at its largest hold); the gate has $${usd(room.leftNanoUsd)} and `
    + `${String(room.leftCalls)} calls left today${room.shortfall === null ? "" : ": NOT ENOUGH"}`;
}

/** Refuses the run when any gate it uses has less room than it may take, naming every such gate. */
export function assertPracticeGateRooms(rooms: readonly PracticeGateRoom[]): void {
  const short = rooms.filter((room) => room.shortfall !== null);
  if (short.length === 0) return;
  throw new PracticeRefusal(PRACTICE_GATE_ROOM_TOO_SMALL, short.map((room) => `${room.gate}: the run may take up to `
    + `$${usd(room.needNanoUsd)} and ${String(room.needCalls)} calls, the gate has $${usd(room.leftNanoUsd)} and `
    + `${String(room.leftCalls)} calls left today`).join("; ") + " (fewer --samples, --lanes or --levels runs need less)");
}
