/**
 * Preview practice, mode "rescore" (R2, E12; spec §11; INTERFACE §15.3): the free re-scoring, run again on saved debates.
 *
 * Plain words: every transcript.json under --transcripts is read again. First the engine's own arithmetic must give back
 * exactly the numbers it served (no more than 0.000000001 apart); a debate where it does not is listed and not used. Then
 * each debate is scored again with engine 2's honest scores and link rules, with a "cannot assess" link counting at 0.5,
 * 0.66, 0.75 and 1.0, each with the investigations' outcomes applied and not. It says which answer then leads by honest
 * final strength, by how much, and how often the lead changes. The comparing judges are not asked (that needs AI calls).
 * No AI is called, nothing is spent, no database is opened: it runs the runner's own pure functions on what the
 * transcript recorded. A debate graded the older way (engine 1) is never rescored: it is listed as such, and the others go on.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { honestGrade, honestMedian, honestPointScore, type EngineReviewStatus, type HonestVoice } from "@debateai/judgement";
import { ENGINE_ANSWER_LETTERS, SERVED_ROOT_SELECTION_RULE_JUDGES, TypedDomainError, type EngineAnswerLetter } from "@debateai/kernel";
import { evaluate, type EvaluationSnapshot, type SnapshotArrow } from "@debateai/propagation";
import { engineReceiptSchema, engineSettingsOf, engineSettingsOfReceipt, type EngineScoring, type EngineSettings } from "@debateai/register";
import { projectJudgedStanding, selectServedRootByStrength } from "@debateai/runner";
import { engineInvestigatedStatuses } from "../../apps/runner/src/engine-investigations.js";
import { engineLinkedGraph } from "../../apps/runner/src/engine-links.js";
import { parsePracticeEnginePolicyText } from "./practice-engine.js";
import {
  PRACTICE_RESCORE_ENGINE_ONE,
  type TranscriptEngineGraph,
  type TranscriptEngineNode
} from "./practice-engine-graph.js";
import { PracticeRefusal } from "./practice-settings.js";
import { PRACTICE_TRANSCRIPT_SCHEMA } from "./practice-transcript.js";
import { PRACTICE_EXIT_CODES, type PracticeVerdict } from "./practice-verdict.js";

export const PRACTICE_RESCORE_SCHEMA = "preview-practice-rescore-v1" as const;
export const PRACTICE_RESCORE_FILES = Object.freeze({ transcript: "transcript.json", json: "rescore.json", markdown: "rescore.md" } as const);
/** E12: the four weights the owner asked for, each with the investigations' outcomes applied and not. */
export const PRACTICE_RESCORE_SWEEP = Object.freeze({
  cannotAssessWeights: Object.freeze([0.5, 0.66, 0.75, 1] as const),
  investigationsApplied: Object.freeze([true, false] as const),
  /** The check first: the recomputed and the served final strengths differ by at most this. */
  tolerance: 1e-9
});
/** The engine settings the sweep starts from when --engine-policy is not given: R1d's start file. */
export const PRACTICE_RESCORE_START_POLICY_FILE = resolve(dirname(fileURLToPath(import.meta.url)), "engine-policy-start.json");

export type PracticeRescoreRow = Readonly<{
  debate: string;
  /** The engine the debate ran with (plan deviation 22): always the new grading, the only one rescored. */
  engine: 2;
  cannotAssessWeight: number;
  investigationsApplied: boolean;
  leaderRootNodeId: string;
  leaderLetter: EngineAnswerLetter;
  /** Between consecutive answers ranked by honest final strength: [leader − second, second − third, …]. */
  gaps: readonly number[];
  /** The leader is not this debate's leader at the start setting (the policy's own weight, investigations applied). */
  leadChangedFromStart: boolean;
  /**
   * The debate's investigation rows by outcome, the same in both arms (pre-flight PF-R2a10.4): what the "applied" arm
   * applied. Every other result (unavailable, skipped, capped) changes nothing and is counted in none.
   */
  investigated: Readonly<{ holds: number; fails: number; deadEnd: number }>;
}>;
export type PracticeRescoreSummaryRow = Readonly<{
  cannotAssessWeight: number;
  investigationsApplied: boolean;
  debates: number;
  leadsChangedFromStart: number;
  /** The median of each debate's first gap (its lead's margin); null when no debate had two answers. */
  medianGap: number | null;
}>;
export type PracticeRescoreNotRescored = Readonly<{
  debate: string;
  code: "PRACTICE_RESCORE_INPUT_INCOMPLETE" | "PRACTICE_RESCORE_ENGINE1_MISMATCH" | typeof PRACTICE_RESCORE_ENGINE_ONE;
  what: string;
}>;
export type PracticeRescoreResult = Readonly<{
  schema: typeof PRACTICE_RESCORE_SCHEMA;
  writtenAt: string;
  transcripts: number;
  start: Readonly<{ cannotAssessWeight: number; investigationsApplied: true }>;
  rows: readonly PracticeRescoreRow[];
  summary: readonly PracticeRescoreSummaryRow[];
  notRescored: readonly PracticeRescoreNotRescored[];
  verdict: PracticeVerdict;
  exitCode: number;
  reasons: readonly string[];
}>;

/** One debate's missing input (`PRACTICE_RESCORE_INPUT_INCOMPLETE <what>`): caught per debate, listed, never thrown out. */
class RescoreInputIncomplete extends Error {
  constructor(readonly what: string) {
    super(`PRACTICE_RESCORE_INPUT_INCOMPLETE ${what}`);
    this.name = "RescoreInputIncomplete";
  }
}

/** One debate graded the older way: caught per debate and listed by name, never rescored, never thrown out. */
class RescoreEngineOne extends Error {
  constructor() {
    super(`${PRACTICE_RESCORE_ENGINE_ONE} engine 1`);
    this.name = "RescoreEngineOne";
  }
}

/**
 * A9's row results that are an investigator's answer, each with its counter in a row's `investigated` (pre-flight
 * PF-R2a10.4): one lookup, no branch. Every other result (unavailable, skipped, capped) is counted in none. Counting
 * only: how a result reads as a review is the runner's one rule (`engineInvestigatedStatuses`), never this table.
 */
const INVESTIGATED_COUNTER: Readonly<Record<string, "holds" | "fails" | "deadEnd">> = Object.freeze({
  HOLDS: "holds", FAILS: "fails", DEAD_END: "deadEnd"
});

/**
 * The graph as the runner materialises it (packages/graph/src/index.ts:692-790): every node with the given base strength,
 * every edge with its measured bearing, in the recorded order; every arrow target resolved to the one operator the kernel
 * knows (`accumulate`, packages/kernel/src/index.ts:328-329), at the deployment level the runner records (:4747-4779).
 */
function snapshotOf(graph: TranscriptEngineGraph, baseOf: (nodeId: string) => number | null): EvaluationSnapshot {
  const arrows = graph.edges.map((edge): SnapshotArrow => Object.freeze({
    arrowId: edge.edgeId, sourceNodeId: edge.from, targetKind: edge.targetKind, targetNodeId: edge.to, targetEdgeId: edge.targetEdgeId,
    polarity: edge.polarity, kind: edge.kind, strength: edge.bearing, magnitudeStatus: edge.bearing === null ? "UNKNOWN" : "MEASURED",
    strengthSource: edge.strengthSource, clusterKey: edge.clusterKey
  }));
  const targets = [...new Set(arrows.flatMap((arrow) => arrow.targetKind === "NODE" && arrow.targetNodeId !== null ? [arrow.targetNodeId] : []))];
  return Object.freeze({
    nodes: Object.freeze(graph.nodes.map((node) => Object.freeze({ nodeId: node.nodeId, baseStrength: baseOf(node.nodeId),
      parentNodeId: node.parentNodeId, isFolder: node.isFolder }))),
    arrows: Object.freeze(arrows),
    arrowOrder: Object.freeze(arrows.map((arrow) => arrow.arrowId)),
    operatorResolutions: Object.freeze(targets.map((parentNodeId) =>
      Object.freeze({ parentNodeId, operator: "accumulate" as const, suppliedBy: "deployment" as const }))),
    clusterRecords: Object.freeze([])
  });
}

/**
 * The investigations' outcomes (applied) read as the reviews the points lacked (A8's `investigated`), by the runner's ONE
 * rule (`engineInvestigatedStatuses`, A14: holds = agree, fails = dispute; a dead end and every other result leave the
 * point cannot-assess); not applied: none. Only a point whose own review said "cannot assess" is read (A8 refuses any
 * other). The weights are A6's, never this file's: holds = its links at full weight; dead end = they stay at the
 * cannot-assess weight; fails = the dispute factor on its honest score AND its links stay at the cannot-assess weight
 * (controller ruling 2026-10-15, spec §4.2b/§17; holds 1 > dead end 0.66 > fails ≈ 0.46 at the start values)
 * (pre-flight PF-R2a10.3).
 */
function investigatedStatusesOf(graph: TranscriptEngineGraph, cannotAssessNodeIds: readonly string[], applied: boolean):
  ReadonlyMap<string, EngineReviewStatus> {
  if (!applied) return new Map();
  const cannotAssess = new Set(cannotAssessNodeIds);
  return engineInvestigatedStatuses(graph.investigations.filter((row) => cannotAssess.has(row.nodeId)));
}

/** Engine 2's propagation, as the runner runs it (INTERFACE §7.2): the link rules on the snapshot, then the standing, then propagation. */
function linkedStrengths(graph: TranscriptEngineGraph, baseOf: (nodeId: string) => number | null, settings: EngineSettings,
  applied: boolean): readonly Readonly<{ nodeId: string; strength: number }>[] {
  const ownReplyEdgeIds = new Map<string, readonly string[]>();
  for (const edge of graph.edges) {
    if (edge.ownReply) ownReplyEdgeIds.set(edge.from, Object.freeze([...(ownReplyEdgeIds.get(edge.from) ?? []), edge.edgeId]));
  }
  const cannotAssessNodeIds = graph.reviews.filter((review) => review.outcome === "cannot-assess").map((review) => review.nodeId);
  const investigated = investigatedStatusesOf(graph, cannotAssessNodeIds, applied);
  // The runner's own door (A8): the same facts, link rules and standing it serves from, never a copy.
  const linked = engineLinkedGraph({
    engine: settings,
    snapshot: snapshotOf(graph, baseOf),
    reviewedNodeIds: graph.reviews.filter((review) => review.outcome !== "cannot-assess").map((review) => review.nodeId),
    disputedNodeIds: graph.reviews.filter((review) => review.outcome === "dispute").map((review) => review.nodeId),
    cannotAssessNodeIds,
    ownReplyEdgeIds,
    investigated
  });
  if (linked === null) throw new RescoreInputIncomplete("engine-settings");
  return evaluate(projectJudgedStanding(linked.snapshot, linked.reviewedNodeIds).snapshot).strengths;
}

function receiptSettingsOf(graph: TranscriptEngineGraph): EngineSettings {
  const parsed = engineReceiptSchema.safeParse(graph.engineReceipt);
  if (!parsed.success) throw new RescoreInputIncomplete("engine-receipt");
  return engineSettingsOfReceipt(parsed.data);
}

/**
 * The check first (E12): the engine's arithmetic over the recorded base strengths and bearings gives back the served final
 * strengths: through the link rules at the receipt's own settings, every investigation applied (as served).
 */
export function reproduceServedPropagation(graph: TranscriptEngineGraph): Readonly<{ ok: boolean; worstDelta: number; what: string }> {
  const recorded = (nodeId: string): number | null => graph.served.baseStrength[nodeId] ?? null;
  const strengths = linkedStrengths(graph, recorded, receiptSettingsOf(graph), true);
  const computed = new Map(strengths.map((row) => [row.nodeId, row.strength] as const));
  const served = graph.served.finalStrength;
  let worstDelta = 0;
  for (const nodeId of new Set([...computed.keys(), ...Object.keys(served)])) {
    const mine = computed.get(nodeId);
    const theirs = Object.hasOwn(served, nodeId) ? served[nodeId] : undefined;
    if (mine === undefined || theirs === undefined) {
      return Object.freeze({ ok: false, worstDelta: Number.POSITIVE_INFINITY, what: `engine2 node ${nodeId}` });
    }
    worstDelta = Math.max(worstDelta, Math.abs(mine - theirs));
  }
  const ok = worstDelta <= PRACTICE_RESCORE_SWEEP.tolerance;
  if (!ok) return Object.freeze({ ok, worstDelta, what: `engine2 delta ${String(worstDelta)}` });
  // R2b B12 (ruling R2b-B12.1): under the comparing judges' rule the judges chose the served answer, so the recorded root
  // is taken as their choice and is never required to be the honest-strength leader; it must still be an answer that
  // could be served, a root with a served final strength (R2b final wave P14, B12 Minor 4). Every other rule: below.
  if (graph.served.servedRootRule === SERVED_ROOT_SELECTION_RULE_JUDGES) {
    const chosen = graph.served.servedRootNodeId;
    const servableChoice = chosen !== null && Object.hasOwn(served, chosen)
      && graph.nodes.some((node) => node.kind === "ROOT" && node.nodeId === chosen);
    return Object.freeze(servableChoice ? { ok, worstDelta, what: "" } : { ok: false, worstDelta, what: "served-root" });
  }
  // R2a final wave (Ruling (A16 Important 1) Minor 1): the served answer, by the runner's own rule over the answers that
  // could be served (those with a served final strength); a debate whose served answer is not given back is not used.
  const servable = graph.nodes.filter((node) => node.kind === "ROOT" && Object.hasOwn(served, node.nodeId));
  if (graph.served.servedRootNodeId !== null && servable.length > 0
    && selectServedRootByStrength(servable, strengths).root.nodeId !== graph.served.servedRootNodeId) {
    return Object.freeze({ ok: false, worstDelta, what: "served-root" });
  }
  return Object.freeze({ ok, worstDelta, what: "" });
}

/** Each node's honest score (A3): every grader's honest grade, the median of the other makers', the author only as last resort. */
function honestBaseOf(graph: TranscriptEngineGraph, scoring: EngineScoring): ReadonlyMap<string, number> {
  const byNode = new Map<string, HonestVoice[]>();
  for (const voice of graph.voices) {
    const list = byNode.get(voice.nodeId) ?? [];
    list.push(Object.freeze({ judgementRef: voice.judgementRef, maker: voice.maker, isAuthor: voice.isAuthor,
      grade: honestGrade(voice.assessment, scoring) }));
    byNode.set(voice.nodeId, list);
  }
  const base = new Map<string, number>();
  for (const [nodeId, voices] of byNode) {
    const score = honestPointScore(voices);
    if (score !== null) base.set(nodeId, score.score);
  }
  return base;
}

/** The leader (the runner's own rule, `selectServedRootByStrength`) and the gaps between the answers ranked by strength. */
function leadOf(graph: TranscriptEngineGraph, strengths: readonly Readonly<{ nodeId: string; strength: number }>[]):
  Readonly<{ leader: TranscriptEngineNode; gaps: readonly number[] }> {
  const byId = new Map(strengths.map((row) => [row.nodeId, row.strength] as const));
  const roots = graph.nodes.filter((node) => node.kind === "ROOT" && byId.has(node.nodeId));
  if (roots.length === 0) throw new RescoreInputIncomplete("roots");
  const leader = selectServedRootByStrength(roots, strengths).root;
  const ranked = roots.map((root) => byId.get(root.nodeId)!).sort((left, right) => right - left);
  return Object.freeze({ leader, gaps: Object.freeze(ranked.slice(1).map((strength, index) => ranked[index]! - strength)) });
}

function letterOf(node: TranscriptEngineNode): EngineAnswerLetter {
  const letter = ENGINE_ANSWER_LETTERS[node.rootIndex];
  if (letter === undefined) throw new RescoreInputIncomplete(`root-index ${node.nodeId}`);
  return letter;
}

/** The debate's investigation rows by outcome (pre-flight PF-R2a10.4); a result that is no outcome counts in none. */
function investigatedOf(graph: TranscriptEngineGraph): PracticeRescoreRow["investigated"] {
  const counts: Record<"holds" | "fails" | "deadEnd", number> = { holds: 0, fails: 0, deadEnd: 0 };
  for (const row of graph.investigations) {
    const counter = Object.hasOwn(INVESTIGATED_COUNTER, row.result) ? INVESTIGATED_COUNTER[row.result] : undefined;
    if (counter !== undefined) counts[counter] += 1;
  }
  return Object.freeze(counts);
}

/** One debate's eight rows (four weights × applied or not), each compared with the start setting. */
export function rescoreDebate(debate: string, graph: TranscriptEngineGraph, settings: EngineSettings): readonly PracticeRescoreRow[] {
  const investigated = investigatedOf(graph);
  const base = honestBaseOf(graph, settings.scoring);
  const baseOf = (nodeId: string): number | null => base.get(nodeId) ?? null;
  const at = (cannotAssessWeight: number, applied: boolean) => leadOf(graph, linkedStrengths(graph, baseOf,
    Object.freeze({ ...settings, links: Object.freeze({ ...settings.links, cannotAssessWeight }) }), applied));
  const start = at(settings.links.cannotAssessWeight, true).leader.nodeId;
  return Object.freeze(PRACTICE_RESCORE_SWEEP.cannotAssessWeights.flatMap((cannotAssessWeight) =>
    PRACTICE_RESCORE_SWEEP.investigationsApplied.map((investigationsApplied): PracticeRescoreRow => {
      const lead = at(cannotAssessWeight, investigationsApplied);
      return Object.freeze({
        debate, engine: graph.engine, cannotAssessWeight, investigationsApplied,
        leaderRootNodeId: lead.leader.nodeId, leaderLetter: letterOf(lead.leader), gaps: lead.gaps,
        leadChangedFromStart: lead.leader.nodeId !== start,
        investigated
      });
    })));
}

export function rescoreSummary(rows: readonly PracticeRescoreRow[]): readonly PracticeRescoreSummaryRow[] {
  return Object.freeze(PRACTICE_RESCORE_SWEEP.cannotAssessWeights.flatMap((cannotAssessWeight) =>
    PRACTICE_RESCORE_SWEEP.investigationsApplied.map((investigationsApplied): PracticeRescoreSummaryRow => {
      const arm = rows.filter((row) => row.cannotAssessWeight === cannotAssessWeight && row.investigationsApplied === investigationsApplied);
      const margins = arm.flatMap((row) => row.gaps.length === 0 ? [] : [row.gaps[0]!]);
      return Object.freeze({
        cannotAssessWeight, investigationsApplied, debates: arm.length,
        leadsChangedFromStart: arm.filter((row) => row.leadChangedFromStart).length,
        medianGap: margins.length === 0 ? null : honestMedian(margins)
      });
    })));
}

/**
 * R2a final wave (Ruling (A16 Important 1) Minor 3): the minimal shape the rescore reads, so a malformed block is one
 * debate's missing input (`engineGraph`), never a batch-wide harness error.
 */
function engineGraphShaped(value: unknown): value is TranscriptEngineGraph {
  if (value === null || typeof value !== "object") return false;
  const graph = value as Record<string, unknown>;
  const served = graph.served as Record<string, unknown> | null | undefined;
  const record = (member: unknown): boolean => member !== null && typeof member === "object" && !Array.isArray(member);
  return graph.engine === 2
    && ["nodes", "edges", "reviews", "voices", "investigations", "unreadVoices"].every((key) => Array.isArray(graph[key]))
    && record(served) && record(served!.baseStrength) && record(served!.finalStrength)
    && (served!.servedRootNodeId === null || typeof served!.servedRootNodeId === "string")
    && (served!.servedRootRule === undefined || typeof served!.servedRootRule === "string");
}

/** How the transcript's writer says, in `unavailable`, why it kept no engine graph (practice-transcript.ts). */
const GRAPH_UNAVAILABLE_PREFIX = "structure.engineGraph: ";

/**
 * One transcript's graph. A debate graded the older way (engine 1) is refused by name: one whose graph says engine 1, one
 * whose writer found no engine member on the run's receipt, and one written before the transcript kept a graph at all
 * (every debate then was graded the older way; a later writer that keeps no graph says why in `unavailable`).
 */
export function engineGraphOfTranscript(value: unknown): TranscriptEngineGraph {
  const transcript = value as { schema?: unknown; structure?: { engineGraph?: unknown }; unavailable?: unknown } | null;
  if (transcript === null || typeof transcript !== "object" || transcript.schema !== PRACTICE_TRANSCRIPT_SCHEMA) {
    throw new RescoreInputIncomplete("schema");
  }
  const graph = transcript.structure?.engineGraph;
  if (graph === undefined) {
    const why = (Array.isArray(transcript.unavailable) ? transcript.unavailable : [])
      .filter((line): line is string => typeof line === "string" && line.startsWith(GRAPH_UNAVAILABLE_PREFIX));
    if (why.length === 0 || why.includes(`${GRAPH_UNAVAILABLE_PREFIX}${PRACTICE_RESCORE_ENGINE_ONE}`)) throw new RescoreEngineOne();
    throw new RescoreInputIncomplete("engineGraph");
  }
  if ((graph as { engine?: unknown } | null)?.engine === 1) throw new RescoreEngineOne();
  if (!engineGraphShaped(graph)) throw new RescoreInputIncomplete("engineGraph");
  if (graph.unreadVoices.length > 0) throw new RescoreInputIncomplete(`voices ${[...new Set(graph.unreadVoices.map((voice) => voice.nodeId))].join(",")}`);
  return graph;
}

function rescoreVerdict(rows: readonly PracticeRescoreRow[], notRescored: readonly PracticeRescoreNotRescored[]):
  Readonly<{ verdict: PracticeVerdict; reasons: readonly string[] }> {
  const mismatch = notRescored.filter((row) => row.code === "PRACTICE_RESCORE_ENGINE1_MISMATCH").map((row) => `RESCORE_ENGINE1_MISMATCH:${row.debate}`);
  const incomplete = notRescored.filter((row) => row.code === "PRACTICE_RESCORE_INPUT_INCOMPLETE")
    .map((row) => `RESCORE_INPUT_INCOMPLETE:${row.debate}:${row.what}`);
  const engineOne = notRescored.filter((row) => row.code === PRACTICE_RESCORE_ENGINE_ONE).map((row) => `RESCORE_ENGINE_ONE:${row.debate}`);
  const nothing = rows.length === 0 ? ["RESCORE_NOTHING_RESCORED"] : [];
  const verdict: PracticeVerdict = mismatch.length > 0 ? "FAIL" : nothing.length > 0 ? "NOT_PROVEN"
    : incomplete.length > 0 || engineOne.length > 0 ? "PASS_WITH_WARNINGS" : "PASS";
  return Object.freeze({ verdict, reasons: Object.freeze([...mismatch, ...nothing, ...incomplete, ...engineOne]) });
}

/**
 * Pure: every debate checked, then swept; each one that cannot be is listed with its code and what it lacks, and a debate
 * graded the older way with `PRACTICE_RESCORE_ENGINE_ONE engine 1`.
 */
export function rescoreTranscripts(inputs: readonly Readonly<{ debate: string; text: string }>[], settings: EngineSettings,
  now: Date = new Date()): PracticeRescoreResult {
  const rows: PracticeRescoreRow[] = [];
  const notRescored: PracticeRescoreNotRescored[] = [];
  for (const input of inputs) {
    try {
      let value: unknown;
      try { value = JSON.parse(input.text) as unknown; } catch { throw new RescoreInputIncomplete("json"); }
      const graph = engineGraphOfTranscript(value);
      const check = reproduceServedPropagation(graph);
      if (!check.ok) {
        notRescored.push(Object.freeze({ debate: input.debate, code: "PRACTICE_RESCORE_ENGINE1_MISMATCH", what: check.what }));
        continue;
      }
      rows.push(...rescoreDebate(input.debate, graph, settings));
    } catch (error) {
      if (error instanceof RescoreEngineOne) {
        notRescored.push(Object.freeze({ debate: input.debate, code: PRACTICE_RESCORE_ENGINE_ONE, what: "engine 1" }));
        continue;
      }
      // A graph the arithmetic refuses (a cycle, an endpoint that is not there) is an input that cannot be used, said so.
      const what = error instanceof RescoreInputIncomplete ? error.what
        : error instanceof TypedDomainError ? `graph ${error.code}` : null;
      if (what === null) throw error;
      notRescored.push(Object.freeze({ debate: input.debate, code: "PRACTICE_RESCORE_INPUT_INCOMPLETE", what }));
    }
  }
  const { verdict, reasons } = rescoreVerdict(rows, notRescored);
  return Object.freeze({
    schema: PRACTICE_RESCORE_SCHEMA, writtenAt: now.toISOString(), transcripts: inputs.length,
    start: Object.freeze({ cannotAssessWeight: settings.links.cannotAssessWeight, investigationsApplied: true as const }),
    rows: Object.freeze(rows), summary: rescoreSummary(rows), notRescored: Object.freeze(notRescored),
    verdict, exitCode: PRACTICE_EXIT_CODES[verdict], reasons
  });
}

/** The short summary a person reads first: counts and letters only, never any debate text. */
export function rescoreMarkdown(result: PracticeRescoreResult): string {
  const yes = (value: boolean) => (value ? "yes" : "no");
  const lines = [`# Preview practice (rescore): ${result.verdict}`, "",
    `${String(result.transcripts)} transcript(s). Start setting: a "cannot assess" link at ${String(result.start.cannotAssessWeight)}, `
      + "investigations applied. No AI was called and nothing was spent; the comparing judges are not asked here.", "",
    "Under engine 2 the served answer is the comparing judges' choice, so a change of the strength lead below is not a change "
      + "of the served answer.", ""];
  if (result.reasons.length > 0) lines.push("Why:", "", ...result.reasons.map((reason) => `- ${reason}`), "");
  lines.push("Per setting (the lead is the answer with the highest honest final strength):", "",
    "| cannot-assess weight | investigations applied | debates | lead changed from start | median gap |",
    "|---|---|---|---|---|");
  for (const row of result.summary) {
    lines.push(`| ${String(row.cannotAssessWeight)} | ${yes(row.investigationsApplied)} | ${String(row.debates)} | `
      + `${String(row.leadsChangedFromStart)} | ${row.medianGap === null ? "-" : row.medianGap.toFixed(4)} |`);
  }
  // (pre-flight PF-R2a10.4) The last column shows which outcomes the "applied" arm applied (controller ruling: the sweep
  // shows all three).
  lines.push("", "Per debate:", "",
    "| debate | engine | weight | applied | lead | gaps | changed from start | investigations (holds/fails/dead end) |",
    "|---|---|---|---|---|---|---|---|");
  for (const row of result.rows) {
    lines.push(`| ${row.debate} | ${String(row.engine)} | ${String(row.cannotAssessWeight)} | ${yes(row.investigationsApplied)} | `
      + `${row.leaderLetter} | ${row.gaps.map((gap) => gap.toFixed(4)).join(", ")} | ${yes(row.leadChangedFromStart)} | `
      + `${String(row.investigated.holds)}/${String(row.investigated.fails)}/${String(row.investigated.deadEnd)} |`);
  }
  if (result.notRescored.length > 0) {
    lines.push("", "Not rescored (codes only):", "", ...result.notRescored.map((row) => `- ${row.debate}: ${row.code} ${row.what}`));
  }
  return `${lines.join("\n")}\n`;
}

/** The mode: every transcript.json under `transcripts` (sorted), the settings from the policy text; rescore.json and rescore.md. */
export function runPracticeRescore(input: Readonly<{ transcripts: string; out: string; enginePolicyText: string; now?: Date }>): PracticeRescoreResult {
  const policy = parsePracticeEnginePolicyText(input.enginePolicyText);
  let entries: readonly string[];
  try { entries = readdirSync(input.transcripts, { recursive: true, encoding: "utf8" }); } catch {
    throw new PracticeRefusal("PRACTICE_RESCORE_NO_INPUT", "the --transcripts folder cannot be read");
  }
  const files = entries.filter((entry) => entry.split(sep).at(-1) === PRACTICE_RESCORE_FILES.transcript).sort();
  if (files.length === 0) throw new PracticeRefusal("PRACTICE_RESCORE_NO_INPUT", `no ${PRACTICE_RESCORE_FILES.transcript} under --transcripts`);
  // `makers` only sizes the engine's estimate sites, which the rescore never reads; the preview argues with five.
  const settings = engineSettingsOf(policy, { makers: 5, mapOpening: false });
  const result = rescoreTranscripts(files.map((file) => Object.freeze({
    debate: dirname(file).split(sep).join("/"), text: readFileSync(join(input.transcripts, file), "utf8")
  })), settings, input.now);
  mkdirSync(input.out, { recursive: true, mode: 0o700 });
  writeFileSync(join(input.out, PRACTICE_RESCORE_FILES.json), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  writeFileSync(join(input.out, PRACTICE_RESCORE_FILES.markdown), rescoreMarkdown(result), { mode: 0o600 });
  return result;
}
