// tests/unit/r2-rescore.test.ts
// R2 (E12; INTERFACE §15.3): the `rescore` practice mode. It first gives back exactly what the engine served (|Δ| ≤ 1e-9,
// else PRACTICE_RESCORE_ENGINE1_MISMATCH); then it sweeps the cannot-assess weight over 0.5 / 0.66 / 0.75 / 1.0, with the
// investigations' outcomes applied and not, through the runner's own pure functions; a debate graded the older way (engine
// 1) is listed by name and never rescored; no AI call, no money, no database.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SERVED_ROOT_SELECTION_RULE, SERVED_ROOT_SELECTION_RULE_JUDGES } from "@debateai/kernel";
import { evaluate } from "@debateai/propagation";
import { engineReceipt, engineSettingsOf, engineVersionPolicyStartValues } from "@debateai/register";
import { projectJudgedStanding, selectServedRootByStrength } from "@debateai/runner";
import { engineInvestigatedStatuses } from "../../apps/runner/src/engine-investigations.js";
import { engineLinkedGraph } from "../../apps/runner/src/engine-links.js";
import { runPractice } from "../../tools/preview-practice/practice.js";
import type { TranscriptEngineGraph } from "../../tools/preview-practice/practice-engine-graph.js";
import {
  PRACTICE_RESCORE_START_POLICY_FILE,
  PRACTICE_RESCORE_SWEEP,
  reproduceServedPropagation,
  rescoreMarkdown,
  rescoreTranscripts,
  runPracticeRescore,
  type PracticeRescoreRow
} from "../../tools/preview-practice/practice-rescore.js";

const SETTINGS = engineSettingsOf(engineVersionPolicyStartValues(), { makers: 5, mapOpening: false });
const A = "node-a"; const B = "node-b"; const P1 = "node-p1"; const P2 = "node-p2";
const AUTHOR: Readonly<Record<string, string>> = { [A]: "m1", [B]: "m2", [P1]: "m1", [P2]: "m2" };
/** Another maker's grade per point (its honest score); every author grades its own point 0.1 (left out, E10). */
const GRADE: Readonly<Record<string, number>> = { [A]: 0.8, [B]: 0.8, [P1]: 0.6, [P2]: 0.9 };
/** The base strengths the runner recorded (any numbers: the sweep's honest scores come from the voices). */
const RECORDED_BASE: Readonly<Record<string, number>> = { [A]: 0.9, [B]: 0.75, [P1]: 0.5, [P2]: 0.95 };

/** Every measure at g (equal weights give 0.142857 × (6g + 1); no flag; fidelity ≥ 0.5). */
const assessment = (g: number) => ({
  steelman: { summary: "Restated.", fidelity: g },
  critic: { summary: "Countered.", counterargumentStrength: 1 - g, basis: "REAL_ATTACK" as const },
  evidence: { quality: g, relevance: g }, context: { fit: g, ambiguityFlags: [] as string[] },
  fallacy: { severity: 1 - g, fatalFlags: [] as { type: string; severity: number; description: string }[] }
});

type Graph = TranscriptEngineGraph;
type Reviews = Graph["reviews"];
const REVIEWS: Reviews = [{ nodeId: A, outcome: "agree", reviewerMaker: "m3" }, { nodeId: B, outcome: "agree", reviewerMaker: "m3" },
  { nodeId: P1, outcome: "agree", reviewerMaker: "m2" }, { nodeId: P2, outcome: "cannot-assess", reviewerMaker: "m3" }];

/**
 * A debate on the new grading: two answers; P1 attacks B (its bearing measured at 1), P2 attacks A (unmeasured, its review
 * could not assess it). Its final strengths are served as the runner serves them: the runner's own door (A8's link rules
 * on the recorded graph, then the standing, then propagation) at the receipt's settings, every investigation applied.
 * `root` names the served answer and `rule` the receipt's served-root rule (absent: none recorded).
 */
function graph(investigations: Graph["investigations"] = [], root: "LEADER" | "NOT_LEADER" = "LEADER", rule?: string,
  reviews: Reviews = REVIEWS): Graph {
  const node = (nodeId: string, parentNodeId: string | null, rootIndex: number, kind: "ROOT" | "POINT") =>
    ({ nodeId, parentNodeId, rootIndex, authorMaker: AUTHOR[nodeId]!, kind, hidden: false, isFolder: false, disputeFactorApplied: false });
  const edge = (edgeId: string, from: string, to: string, bearing: number | null) => ({ edgeId, from, to, polarity: "attack" as const,
    bearing, ownReply: false, targetKind: "NODE" as const, targetEdgeId: null, kind: null, strengthSource: "REVIEWER" as const, clusterKey: null });
  const nodes = [node(A, null, 0, "ROOT"), node(B, null, 1, "ROOT"), node(P1, B, 1, "POINT"), node(P2, A, 0, "POINT")];
  const edges = [edge("e1", P1, B, 1), edge("e2", P2, A, null)];
  const arrows = edges.map((entry) => ({ arrowId: entry.edgeId, sourceNodeId: entry.from, targetKind: entry.targetKind, targetNodeId: entry.to,
    targetEdgeId: entry.targetEdgeId, polarity: entry.polarity, kind: entry.kind, strength: entry.bearing,
    magnitudeStatus: entry.bearing === null ? "UNKNOWN" as const : "MEASURED" as const, strengthSource: entry.strengthSource, clusterKey: entry.clusterKey }));
  const cannotAssess = reviews.filter((review) => review.outcome === "cannot-assess").map((review) => review.nodeId);
  const linked = engineLinkedGraph({
    engine: SETTINGS,
    snapshot: { nodes: nodes.map((entry) => ({ nodeId: entry.nodeId, baseStrength: RECORDED_BASE[entry.nodeId] ?? null,
      parentNodeId: entry.parentNodeId, isFolder: entry.isFolder })), arrows, arrowOrder: arrows.map((arrow) => arrow.arrowId),
    operatorResolutions: [...new Set(arrows.flatMap((arrow) => arrow.targetNodeId === null ? [] : [arrow.targetNodeId]))].map((parentNodeId) =>
      ({ parentNodeId, operator: "accumulate" as const, suppliedBy: "deployment" as const })), clusterRecords: [] },
    reviewedNodeIds: reviews.filter((review) => review.outcome !== "cannot-assess").map((review) => review.nodeId),
    disputedNodeIds: reviews.filter((review) => review.outcome === "dispute").map((review) => review.nodeId),
    cannotAssessNodeIds: cannotAssess,
    ownReplyEdgeIds: new Map(),
    investigated: engineInvestigatedStatuses(investigations.filter((row) => cannotAssess.includes(row.nodeId)))
  })!;
  const strengths = evaluate(projectJudgedStanding(linked.snapshot, linked.reviewedNodeIds).snapshot).strengths;
  const servable = [A, B].filter((nodeId) => strengths.some((row) => row.nodeId === nodeId)).map((nodeId) => ({ nodeId }));
  const leader = selectServedRootByStrength(servable, strengths).root.nodeId;
  const finalStrength = Object.fromEntries(strengths.map((row) => [row.nodeId, row.strength]));
  return {
    engine: 2, engineReceipt: engineReceipt(SETTINGS, 3),
    nodes: nodes.map((entry) => ({ ...entry, hidden: !Object.hasOwn(finalStrength, entry.nodeId) })), edges, reviews,
    voices: [A, B, P1, P2].flatMap((nodeId) => [
      { nodeId, judgementRef: `${nodeId}:author`, maker: AUTHOR[nodeId]!, isAuthor: true, assessment: assessment(0.1) },
      { nodeId, judgementRef: `${nodeId}:panel`, maker: "m3", isAuthor: false, assessment: assessment(GRADE[nodeId]!) }
    ]),
    investigations, unreadVoices: [],
    served: { baseStrength: { ...RECORDED_BASE }, finalStrength,
      servedRootNodeId: root === "LEADER" ? leader : leader === A ? B : A, ...(rule === undefined ? {} : { servedRootRule: rule }) }
  };
}
const REFS = ["m1", "m2", "m3"].map((maker) => ({ providerRef: `ref-${maker}`, modelId: `model-${maker}`, maker }));
/** A transcript holding `engineGraph` (null: none), with its writer's `unavailable` lines. */
const transcriptText = (engineGraph: unknown, unavailable: readonly string[] = []) => JSON.stringify({
  schema: "preview-practice-transcript-v1", writtenAt: "2026-10-16T00:00:00.000Z",
  run: { runId: "run-1", question: { id: "ro", text: "Which answer?" }, panel: REFS }, totals: {}, attempts: [],
  structure: { answer: null, inspection: null, story: null, ...(engineGraph === null ? {} : { engineGraph }) }, unavailable
});
/** What the transcript's writer says when the run served no propagation (practice-transcript.ts). */
const NO_PROPAGATION = "structure.engineGraph: the run served no propagation, so there is nothing to rescore";

const leaders = (rows: readonly PracticeRescoreRow[], debate: string, applied: boolean) =>
  PRACTICE_RESCORE_SWEEP.cannotAssessWeights.map((weight) =>
    rows.find((row) => row.debate === debate && row.cannotAssessWeight === weight && row.investigationsApplied === applied)!);

const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });
const tempFolder = () => { const folder = mkdtempSync(join(tmpdir(), "r2-rescore-")); folders.push(folder); return folder; };

describe("R2 rescore: the served numbers first, exactly", () => {
  it("gives back the served final strengths from the recorded base strengths and bearings", () => {
    const check = reproduceServedPropagation(graph());
    expect(check).toMatchObject({ ok: true, what: "" });
    expect(check.worstDelta).toBeLessThanOrEqual(1e-9);
    // Every investigation is applied, as served.
    expect(reproduceServedPropagation(graph([{ nodeId: P2, result: "FAILS" }]))).toMatchObject({ ok: true, what: "" });
  });

  it("lists a debate whose served numbers it cannot give back, and never rescores it", () => {
    const tampered = graph();
    const moved = { ...tampered, served: { ...tampered.served, finalStrength: { ...tampered.served.finalStrength, [B]: tampered.served.finalStrength[B]! + 1e-6 } } };
    expect(reproduceServedPropagation(moved)).toMatchObject({ ok: false, what: expect.stringMatching(/^engine2 delta /u) });
    const result = rescoreTranscripts([{ debate: "d3", text: transcriptText(moved) }], SETTINGS);
    expect(result.notRescored).toEqual([expect.objectContaining({ debate: "d3", code: "PRACTICE_RESCORE_ENGINE1_MISMATCH" })]);
    expect(result.rows).toEqual([]);
    expect(result.verdict).toBe("FAIL");
    expect(result.exitCode).toBe(20);
    // A node the record leaves out is not given back either.
    const { [P1]: _left, ...without } = tampered.served.finalStrength;
    expect(reproduceServedPropagation({ ...tampered, served: { ...tampered.served, finalStrength: without } }))
      .toMatchObject({ ok: false, what: `engine2 node ${P1}` });
  });
});

// R2a final wave, Ruling (A16 Important 1) and its Minors (1), (3); R2b B12.
describe("R2 rescore: the served answer", () => {
  it("checks the served answer over the answers that could be served", () => {
    const wrongRoot = graph([], "NOT_LEADER");
    expect(reproduceServedPropagation(wrongRoot)).toMatchObject({ ok: false, what: "served-root" });
    const result = rescoreTranscripts([{ debate: "root", text: transcriptText(wrongRoot) }], SETTINGS);
    expect(result.notRescored).toEqual([expect.objectContaining({ debate: "root", code: "PRACTICE_RESCORE_ENGINE1_MISMATCH" })]);
    // An answer with no served final strength is no candidate: no review reached A or the point under it, so the standing
    // left A out and B was served.
    const aUnreviewed = graph([], "LEADER", undefined, REVIEWS.filter((review) => review.nodeId !== A && review.nodeId !== P2));
    expect(Object.hasOwn(aUnreviewed.served.finalStrength, A)).toBe(false);
    expect(aUnreviewed.served.servedRootNodeId).toBe(B);
    expect(reproduceServedPropagation(aUnreviewed)).toMatchObject({ ok: true });
  });

  // R2b B12 (ruling R2b-B12.1): the comparing judges chose the served answer; it need not lead by honest strength.
  it("under the judges' rule, takes the recorded served answer as the judges' choice, never requiring the strength lead", () => {
    expect(reproduceServedPropagation(graph([], "LEADER", SERVED_ROOT_SELECTION_RULE_JUDGES))).toMatchObject({ ok: true, what: "" });
    const judgesChoice = graph([], "NOT_LEADER", SERVED_ROOT_SELECTION_RULE_JUDGES);
    expect(reproduceServedPropagation(judgesChoice)).toMatchObject({ ok: true, what: "" });
    const result = rescoreTranscripts([{ debate: "judged", text: transcriptText(judgesChoice) }], SETTINGS);
    expect(result.notRescored).toEqual([]);
    expect(result.rows.length).toBe(PRACTICE_RESCORE_SWEEP.cannotAssessWeights.length * PRACTICE_RESCORE_SWEEP.investigationsApplied.length);
    // The strengths are still checked exactly under the judges' rule.
    const moved = { ...judgesChoice, served: { ...judgesChoice.served, finalStrength: { ...judgesChoice.served.finalStrength,
      [B]: judgesChoice.served.finalStrength[B]! + 1e-6 } } };
    expect(reproduceServedPropagation(moved)).toMatchObject({ ok: false, what: expect.stringMatching(/^engine2 delta /u) });
    // R2b final wave P14 (B12 Minor 4): the judges' choice must still be an answer that could be served: a root with a
    // served final strength. A recorded root that is not one, a point, or none at all is not given back.
    for (const servedRootNodeId of ["root-of-another-debate", judgesChoice.nodes.find((node) => node.kind !== "ROOT")!.nodeId, null]) {
      const notServable = { ...judgesChoice, served: { ...judgesChoice.served, servedRootNodeId } };
      expect(reproduceServedPropagation(notServable), String(servedRootNodeId)).toMatchObject({ ok: false, what: "served-root" });
    }
    // Any other rule, or none recorded (a graph written before B12): the strength leader is still required.
    expect(reproduceServedPropagation(graph([], "NOT_LEADER", SERVED_ROOT_SELECTION_RULE))).toMatchObject({ ok: false, what: "served-root" });
    expect(reproduceServedPropagation(graph([], "NOT_LEADER"))).toMatchObject({ ok: false, what: "served-root" });
    expect(reproduceServedPropagation(graph([], "LEADER"))).toMatchObject({ ok: true });
  });

  it("lists a malformed engine graph as an input it lacks, never a batch-wide harness error", () => {
    const malformed = { ...graph(), nodes: "not a list" };
    const noServed = { ...graph(), served: null };
    const result = rescoreTranscripts([
      { debate: "malformed", text: transcriptText(malformed) },
      { debate: "no-served", text: transcriptText(noServed) },
      { debate: "d1", text: transcriptText(graph()) }
    ], SETTINGS);
    expect(result.notRescored).toEqual([
      { debate: "malformed", code: "PRACTICE_RESCORE_INPUT_INCOMPLETE", what: "engineGraph" },
      { debate: "no-served", code: "PRACTICE_RESCORE_INPUT_INCOMPLETE", what: "engineGraph" }
    ]);
    expect(result.rows.every((row) => row.debate === "d1")).toBe(true);
    expect(result.verdict).toBe("PASS_WITH_WARNINGS");
  });
});

describe("R2 rescore: the sweep (E12)", () => {
  it("scores every weight with the honest scores and the link rules, the author left out", () => {
    const result = rescoreTranscripts([{ debate: "d1", text: transcriptText(graph()) }], SETTINGS);
    expect(result.notRescored).toEqual([]);
    expect(result.rows).toHaveLength(8);
    for (const applied of [true, false]) {
      const rows = leaders(result.rows, "d1", applied);
      expect(rows.map((row) => row.leaderRootNodeId)).toEqual([A, A, B, B]);
      expect(rows.map((row) => row.leaderLetter)).toEqual(["A", "A", "B", "B"]);
      expect(rows.map((row) => row.leadChangedFromStart)).toEqual([false, false, true, true]);
      for (const row of rows) {
        expect(row.engine).toBe(2);
        expect(row.gaps).toHaveLength(1);
        expect(row.gaps[0]!).toBeGreaterThan(0);
        // The report's old column, the lead against the older grading's served answer, is gone.
        expect(Object.keys(row)).toEqual(["debate", "engine", "cannotAssessWeight", "investigationsApplied", "leaderRootNodeId",
          "leaderLetter", "gaps", "leadChangedFromStart", "investigated"]);
      }
    }
    expect(result.start).toEqual({ cannotAssessWeight: 0.66, investigationsApplied: true });
    expect(result.verdict).toBe("PASS");
  });

  it("applies an investigation's outcome only in its own arm", () => {
    const result = rescoreTranscripts([{ debate: "d2", text: transcriptText(graph([{ nodeId: P2, result: "FAILS" }])) }], SETTINGS);
    expect(result.notRescored).toEqual([]);
    expect(leaders(result.rows, "d2", true).map((row) => row.leaderRootNodeId)).toEqual([A, A, A, A]);
    expect(leaders(result.rows, "d2", false).map((row) => row.leaderRootNodeId)).toEqual([A, A, B, B]);
    expect(leaders(result.rows, "d2", false).map((row) => row.leadChangedFromStart)).toEqual([false, false, true, true]);
  });

  // (pre-flight PF-R2a10.3, PF-R2a10.4) The controller-corrected investigation weight, told apart from the old rule.
  it("weighs the three outcomes as ruled: holds > dead end > fails (a failed point is disputed AND stays at the swept weight)", () => {
    // P2's grader at 1.0 (honest 0.999999): not applied, its attack on A counts at w, so A leads only while w < 0.657.
    const strong = (investigations: Graph["investigations"]): Graph => {
      const base = graph(investigations);
      return { ...base, voices: base.voices.map((voice) => voice.nodeId === P2 && !voice.isAuthor ? { ...voice, assessment: assessment(1) } : voice) };
    };
    const rescored = (debate: string, investigations: Graph["investigations"]) =>
      rescoreTranscripts([{ debate, text: transcriptText(strong(investigations)) }], SETTINGS);
    const arm = (debate: string, investigations: Graph["investigations"], applied: boolean) =>
      leaders(rescored(debate, investigations).rows, debate, applied).map((row) => row.leaderRootNodeId);
    expect(arm("none", [], false)).toEqual([A, B, B, B]);
    expect(arm("holds", [{ nodeId: P2, result: "HOLDS" }], true)).toEqual([B, B, B, B]);    // full weight: 1.0 > 0.657
    expect(arm("dead", [{ nodeId: P2, result: "DEAD_END" }], true)).toEqual([A, B, B, B]);  // stays at w
    expect(arm("fails", [{ nodeId: P2, result: "FAILS" }], true)).toEqual([A, A, A, B]);    // 0.7 w: 0.35 / 0.462 / 0.525 / 0.7
    // The outcome counts each row carries (the same in both arms; PF-R2a10.4).
    expect(rescored("none", []).rows.map((row) => row.investigated)).toEqual(Array(8).fill({ holds: 0, fails: 0, deadEnd: 0 }));
    expect(rescored("holds", [{ nodeId: P2, result: "HOLDS" }]).rows[0]!.investigated).toEqual({ holds: 1, fails: 0, deadEnd: 0 });
    expect(rescored("dead", [{ nodeId: P2, result: "DEAD_END" }]).rows[0]!.investigated).toEqual({ holds: 0, fails: 0, deadEnd: 1 });
    expect(rescored("fails", [{ nodeId: P2, result: "FAILS" }]).rows.map((row) => row.investigated))
      .toEqual(Array(8).fill({ holds: 0, fails: 1, deadEnd: 0 }));
  });

  it("sums each setting up: debates, leads changed, the median gap", () => {
    const result = rescoreTranscripts([
      { debate: "d1", text: transcriptText(graph()) },
      { debate: "d2", text: transcriptText(graph([{ nodeId: P2, result: "FAILS" }])) }
    ], SETTINGS);
    expect(result.summary.map((row) => [row.cannotAssessWeight, row.investigationsApplied])).toEqual(
      [[0.5, true], [0.5, false], [0.66, true], [0.66, false], [0.75, true], [0.75, false], [1, true], [1, false]]);
    expect(result.summary.find((row) => row.cannotAssessWeight === 0.75 && !row.investigationsApplied)).toEqual(
      { cannotAssessWeight: 0.75, investigationsApplied: false, debates: 2, leadsChangedFromStart: 2, medianGap: expect.any(Number) });
    expect(result.summary.find((row) => row.cannotAssessWeight === 0.75 && row.investigationsApplied)).toEqual(
      { cannotAssessWeight: 0.75, investigationsApplied: true, debates: 2, leadsChangedFromStart: 1, medianGap: expect.any(Number) });
    for (const row of result.summary) expect(row.medianGap).toBeGreaterThan(0);
  });
});

describe("R2 rescore: a debate graded the older way (engine 1)", () => {
  /** Written before the transcript kept a graph: only the answer and the calls, and no word on a graph. */
  const beforeTheGraph = JSON.stringify({
    schema: "preview-practice-transcript-v1", writtenAt: "2026-10-14T00:00:00.000Z",
    run: { runId: "run-old", question: { id: "ro", text: "Which answer?" }, panel: REFS }, totals: {}, attempts: [],
    structure: { answer: { nodes: [], edges: [] }, inspection: null, story: null }, unavailable: []
  });
  const ENGINE_ONE = { code: "PRACTICE_RESCORE_ENGINE_ONE", what: "engine 1" };

  it("is listed by name, never rescored, and the others go on", () => {
    const result = rescoreTranscripts([
      { debate: "graph-engine-1", text: transcriptText({ ...graph(), engine: 1, engineReceipt: null }) },
      { debate: "before-the-graph", text: beforeTheGraph },
      { debate: "receipt-without-engine", text: transcriptText(null, ["structure.engineGraph: PRACTICE_RESCORE_ENGINE_ONE"]) },
      { debate: "no-propagation", text: transcriptText(null, [NO_PROPAGATION]) },
      { debate: "d1", text: transcriptText(graph()) }
    ], SETTINGS);
    expect(result.notRescored).toEqual([
      { debate: "graph-engine-1", ...ENGINE_ONE },
      { debate: "before-the-graph", ...ENGINE_ONE },
      { debate: "receipt-without-engine", ...ENGINE_ONE },
      // A run on the new grading that served nothing is an input it lacks, not the older grading.
      { debate: "no-propagation", code: "PRACTICE_RESCORE_INPUT_INCOMPLETE", what: "engineGraph" }
    ]);
    expect(new Set(result.rows.map((row) => row.debate))).toEqual(new Set(["d1"]));
    expect(result.rows).toHaveLength(8);
    expect(result.verdict).toBe("PASS_WITH_WARNINGS");
    expect(result.exitCode).toBe(10);
    expect(result.reasons).toEqual(["RESCORE_INPUT_INCOMPLETE:no-propagation:engineGraph", "RESCORE_ENGINE_ONE:graph-engine-1",
      "RESCORE_ENGINE_ONE:before-the-graph", "RESCORE_ENGINE_ONE:receipt-without-engine"]);
    const markdown = rescoreMarkdown(result);
    expect(markdown).toContain("Not rescored (codes only):\n\n- graph-engine-1: PRACTICE_RESCORE_ENGINE_ONE engine 1\n");
    expect(markdown).toContain("- before-the-graph: PRACTICE_RESCORE_ENGINE_ONE engine 1\n");
    expect(markdown).not.toContain("changed from engine 1");
  });

  it("beside a debate rescored: a warning (PASS_WITH_WARNINGS, exit 10); alone: nothing rescored (NOT_PROVEN, exit 30)", () => {
    const beside = rescoreTranscripts([{ debate: "old", text: beforeTheGraph }, { debate: "d1", text: transcriptText(graph()) }], SETTINGS);
    expect(beside.notRescored).toEqual([{ debate: "old", ...ENGINE_ONE }]);
    expect(beside.rows).toHaveLength(8);
    expect(beside.verdict).toBe("PASS_WITH_WARNINGS");
    expect(beside.exitCode).toBe(10);
    expect(beside.reasons).toEqual(["RESCORE_ENGINE_ONE:old"]);
    const result = rescoreTranscripts([{ debate: "old", text: beforeTheGraph }], SETTINGS);
    expect(result.notRescored).toEqual([{ debate: "old", ...ENGINE_ONE }]);
    expect(result.rows).toEqual([]);
    expect(result.verdict).toBe("NOT_PROVEN");
    expect(result.exitCode).toBe(30);
    expect(result.reasons).toEqual(["RESCORE_NOTHING_RESCORED", "RESCORE_ENGINE_ONE:old"]);
  });

  it("the practice tool calls nothing of the older grading", () => {
    const folder = new URL("../../tools/preview-practice/", import.meta.url);
    for (const file of readdirSync(folder).filter((name) => name.endsWith(".ts"))) {
      const source = readFileSync(new URL(file, folder), "utf8");
      expect(source, file).not.toMatch(/\bengineInForce\b|\bengineOfRun\b|\bENGINE_ONE\b|engine1Ladder|ladderLabel|engine1LadderOf/u);
    }
  });
});

describe("R2 rescore: what it reads", () => {
  it("lists what an input lacks, never skipped silently", () => {
    const unread = { ...graph(), unreadVoices: [{ nodeId: P2, judgementRef: "x" }] };
    const result = rescoreTranscripts([
      { debate: "broken", text: "{" },
      { debate: "no-graph", text: transcriptText(null, [NO_PROPAGATION]) },
      { debate: "unread", text: transcriptText(unread) },
      { debate: "d1", text: transcriptText(graph()) }
    ], SETTINGS);
    expect(result.notRescored).toEqual([
      { debate: "broken", code: "PRACTICE_RESCORE_INPUT_INCOMPLETE", what: "json" },
      { debate: "no-graph", code: "PRACTICE_RESCORE_INPUT_INCOMPLETE", what: "engineGraph" },
      { debate: "unread", code: "PRACTICE_RESCORE_INPUT_INCOMPLETE", what: `voices ${P2}` }
    ]);
    expect(result.rows.every((row) => row.debate === "d1")).toBe(true);
    expect(result.verdict).toBe("PASS_WITH_WARNINGS");
  });

  it("refuses a folder with no transcript", () => {
    const policy = readFileSync(PRACTICE_RESCORE_START_POLICY_FILE, "utf8");
    expect(() => runPracticeRescore({ transcripts: tempFolder(), out: tempFolder(), enginePolicyText: policy }))
      .toThrow(expect.objectContaining({ code: "PRACTICE_RESCORE_NO_INPUT" }));
  });

  it("writes rescore.json and rescore.md, and calls nothing", () => {
    const transcripts = tempFolder();
    mkdirSync(join(transcripts, "ro", "today"), { recursive: true });
    writeFileSync(join(transcripts, "ro", "today", "transcript.json"), transcriptText(graph()));
    const out = tempFolder();
    const result = runPracticeRescore({ transcripts, out, enginePolicyText: readFileSync(PRACTICE_RESCORE_START_POLICY_FILE, "utf8") });
    expect(result.rows.every((row) => row.debate === "ro/today")).toBe(true);
    expect(JSON.parse(readFileSync(join(out, "rescore.json"), "utf8"))).toMatchObject({ schema: "preview-practice-rescore-v1", transcripts: 1 });
    const markdown = readFileSync(join(out, "rescore.md"), "utf8");
    expect(markdown).toContain("| cannot-assess weight | investigations applied | debates | lead changed from start | median gap |");
    expect(markdown).toContain("| debate | engine | weight | applied | lead | gaps | changed from start | investigations (holds/fails/dead end) |");
    expect(markdown).not.toMatch(/engine 1/u);
    expect(markdown).toContain("ro/today");
    expect(markdown).toContain("| investigations (holds/fails/dead end) |");   // (pre-flight PF-R2a10.4)
    expect(markdown).toContain("| 0/0/0 |");
    // R2b B12 (ruling R2b-B12.1): the summary says the strength lead is not the served answer under engine 2.
    expect(markdown).toContain("Under engine 2 the served answer is the comparing judges' choice, so a change of the strength lead");
    expect(existsSync(join(out, "report.json"))).toBe(false);
    const source = readFileSync(new URL("../../tools/preview-practice/practice-rescore.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/createPreviewBudgetRpcPort|practiceSocketsFromEnvironment|readPracticeSettings|@debateai\/db|ProviderGateway/u);
  });

  it("runs as a practice mode and refuses a flag it does not read", async () => {
    const transcripts = tempFolder();
    writeFileSync(join(transcripts, "transcript.json"), transcriptText(graph()));
    const quiet = { log: () => undefined };
    const ran = await runPractice(["rescore", "--transcripts", transcripts, "--out", tempFolder()], {}, quiet);
    expect(ran.exitCode).toBe(0);
    expect(ran.report).toMatchObject({ mode: "rescore", verdict: "PASS" });
    const refused = await runPractice(["rescore", "--transcripts", transcripts, "--out", tempFolder(), "--depth", "1"], {}, quiet);
    expect(refused.exitCode).toBe(40);
    expect(refused.report.reasons).toEqual(["HARNESS_ERROR:PRACTICE_FLAG_VALUE_INVALID"]);
  });
});
