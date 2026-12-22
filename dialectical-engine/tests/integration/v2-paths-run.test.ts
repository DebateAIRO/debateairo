// tests/integration/v2-paths-run.test.ts — part I (V4 start step, Task 53; spec 2026-11-03 §4.2-§4.3, items wait-d1, chat-first-round,
// journey-f1, read-d3). A path debate end to end: the REAL runner composed as main.ts composes it on the preview, scripted gates,
// a migrated embedded PostgreSQL, one encrypted owner (tests/support/paths-run-harness.ts). Each chosen path is argued as its own
// branch (root i argues b<i+1>), with no map, no cross-reply and no comparing judge; its web step and gap round run before root 0;
// its progress marks are written as it moves on, best effort. Integration suites are skipped by the CI gate: run this file by
// hand, alone. Every name, question and page is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  PostgresPathResultsRepository, PostgresStartPathsStore, migrate, type PathProgressStore, type PathResultsStore, type Pool
} from "@debateai/db";
import { mapPromptContractHash } from "@debateai/map";
import {
  engineSettingsOf, engineVersionPolicyStartValues, lengthGuidancePolicyStartValues, resolveLengthGuidance
} from "@debateai/register";
import { selectDifferentMakerReviewer } from "@debateai/runner";
import { ROLE_ROTATION_RULE, type RotatedRoles } from "@debateai/scorecard";
import { LivenessRepository, ServeRepository, verdictDerivationOfPaths } from "@debateai/serve";
// Part II (Task 54): the paths' answers so far, the main answer, the story, and the run's money.
import { WEB_CONTRACT_LIMITS, debateResultText, mainAnswerTrustWordOf, trustOfPoint, type DebateResult, type PathOutcome, type PurposeLines } from "@debateai/contract";
import { CostEnvelopeGuard, PostgresModelSpendStore, attemptCeilingForPhase, parseCostEnvelopeBasis } from "@debateai/budget";
import { PREVIEW_PROVIDER_REF_MODELS, type ProviderCostEnvelopeSeam } from "@debateai/providers";
import { cheapestFirst } from "../../apps/runner/src/cheapest-first.js";
import { REPORT_ANSWER_V6_PROMPT_CONTRACT, StoryRepository } from "@debateai/story";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import { postgresPurposeLines } from "../../apps/api/src/purpose-lines.js";
import { requestedReviewEdges, reviewArtifact, withRequestDerivedBearings } from "../support/reviewBearings.js";
import {
  DEEPSEEK, FIVE_MAKER_REFS, GLM, HAIKU, MIMO, OWNER_CALL_CONCURRENCY, PANEL_REFS, QWEN, TARGETS, previewDebateHarness, rotationPick,
  type AdmittedRun, type PreviewRunnerMoney
} from "../support/preview-debate-harness.js";
import {
  FINAL_WRITER_ROOM, PATHS_SETTINGS, admittedPathsRun, composedPathsRunner, materialOf, pathTitleOf, pathsShapeOf, refusedPathsRun, runPathsDebate,
  storedPathsOf, type PathsDebateOptions
} from "../support/paths-run-harness.js";
import { scriptedShapeAnswers, shapeForTest } from "../support/debate-shape-harness.js";
import { engineContractHash } from "../../apps/runner/src/engine-contracts.js";
import { wirePacket } from "../support/framed-packet.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { stubChatBody, type GateOverride, type GateRecord, type GateRequest } from "../support/preview-gate-stubs.js";
// Part II, Task 54c: the path story's web quotes and its backup storyteller.
import { WEB_WRITER_SENTENCES } from "@debateai/kernel";
import { STORY_BACKUP_USED } from "@debateai/story";
import { stubJudgement } from "../support/preview-gate-stubs.js";
// Task 54d: the path story's charts and tables, through the runner.
import { STORY_CHARTS_CALL_SITE_KEY } from "@debateai/story";
import { laterStepContent } from "../support/gate-later-steps.js";
// Intent first, part 3a, Task 2: the result a debate hands over, built once from what the paths settled and stored once.
import { TypedDomainError } from "@debateai/kernel";
import type { ProviderCallRequest } from "@debateai/providers";
// Intent first, part 3a, Task 3: the answer carries the result.
import { readFileSync } from "node:fs";
import { AnswerSchema } from "@debateai/contract";
import { withRunContentLease } from "@debateai/db";
import { OwnerViewAdapter } from "../../apps/api/src/data-export/owner-view-adapter.js";

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
}, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); vi.restoreAllMocks(); });
afterAll(async () => {
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
  await database?.stop();
});

const q = (pool: Pool, sql: string, id: string) => pool.query(sql, [id]).then((result) => result.rows);
const pathRootRequests = (requests: readonly GateRecord[]) => requests.filter((request) => request.kind === "JUDGE"
  && materialOf(request).contractId.startsWith("judge.path-root."));
const fieldOf = (request: GateRecord, name: string): string | undefined =>
  materialOf(request).fields.find((field) => field.name === name)?.content;
/** Who wrote each node of the run: the author maker its reduced judgement records. */
const authorMakers = async (runId: string): Promise<Map<string, string>> => new Map((await q(database.pool,
  `SELECT DISTINCT node_id::text AS id, disagreement->'panel'->>'authorMaker' AS maker FROM ledger.reduced_judgement WHERE run_id=$1`, runId))
  .map((row) => [String(row.id), String(row.maker)]));
const steps = (runId: string) => q(database.pool,
  `SELECT path_id, step FROM core.path_step WHERE run_id=$1 ORDER BY recorded_at, path_id, step`, runId);
const marks = (runId: string) => q(database.pool,
  `SELECT path_id, node_id::text AS node_id, mark FROM core.path_point_mark WHERE run_id=$1 ORDER BY recorded_at, mark`, runId);
const own = (): StoryEncryptedOwner => owner!;
/**
 * Review of Task 53: a rotation pin whose storyteller is Haiku (DeepSeek opens and checks, Qwen writes the answer). Without a pin the
 * admission picks the roles from the question, so a "storyteller on Haiku" case would hold in some runs only.
 */
const HAIKU_TELLS: RotatedRoles = Object.freeze({
  rule: ROLE_ROTATION_RULE,
  answerWriter: rotationPick("preview:qwen-3-8-flash"), answerChecker: rotationPick("preview:deepseek-v4-1-flash-1017"),
  storyteller: rotationPick("preview:claude-haiku-5-5"), storyChecker: rotationPick("preview:deepseek-v4-1-flash-1017"),
  opener: rotationPick("preview:deepseek-v4-1-flash-1017"), eligibleModelIds: Object.freeze([DEEPSEEK, MIMO, QWEN, HAIKU])
});
/** Task 54d: the same roles, with Haiku in the second seat (b2's root first goes to Haiku, MiMo argues b3, Qwen is the spare). */
const HAIKU_SECOND: RotatedRoles = Object.freeze({ ...HAIKU_TELLS, eligibleModelIds: Object.freeze([DEEPSEEK, HAIKU, MIMO, QWEN]) });

describe("a path debate argues one branch per stored path (part I)", () => {
  it("three stored paths on Plus: roots b1..b3, no map but the gap round, no comparing judge, no leg by its parent's maker, the web read per path, and its progress", async () => {
    // The storyteller is pinned to Haiku (review of Task 53: unpinned, the rotation chose it in some runs only).
    const run = await runPathsDebate(harness, database.pool, { label: "paths-three", owner: own(), web: { webPlan: "PLUS", planSearch: true },
      finalWriterTier: true, pin: HAIKU_TELLS });
    const runId = run.debate.runId;
    const roots = await q(database.pool, `SELECT path_id, root_index, maker FROM core.path_root WHERE run_id=$1 ORDER BY root_index`, runId);
    expect(roots.map((row) => [row.path_id, row.root_index])).toEqual([["b1", 0], ["b2", 1], ["b3", 2]]);
    const okKeys = run.calls.filter((call) => call.outcome === "OK").map((call) => call.call_site_key);
    // No map: its paths were chosen at Start. The gap round is the only map-shaped call.
    expect(okKeys.filter((key) => key.startsWith("MAP:") && !key.startsWith("MAP:gap-paths:"))).toEqual([]);
    expect(okKeys.some((key) => key.startsWith("MAP:gap-paths:"))).toBe(true);
    expect(okKeys.filter((key) => key.startsWith("JUDGE:cross-root:"))).toEqual([]);
    expect(run.gates.requests.filter((request) => request.kind === "VERDICT_JUDGE")).toEqual([]);
    // Each root writes its own path: its title and question, the run's question line.
    const rootRequests = pathRootRequests(run.gates.requests.filter((request) => request.answer === "OK"));
    expect(rootRequests.map((request) => fieldOf(request, "path_title")).sort()).toEqual(["T1", "T2", "T3"]);
    // A leg is never written by the maker it answers.
    const makers = await authorMakers(runId);
    const children = await q(database.pool, `SELECT node_id::text AS id, parent_node_id::text AS parent FROM core.node
      WHERE run_id=$1 AND parent_node_id IS NOT NULL`, runId);
    expect(children.length).toBeGreaterThan(0);
    expect(children.filter((child) => makers.get(child.id) === makers.get(child.parent)).map((child) => child.id)).toEqual([]);
    // The gap round is kept (Plus), and the web step planned each path's search, b1..b3, each root reading every path's pack.
    expect(await q(database.pool, `SELECT run_id FROM core.path_gap_round WHERE run_id=$1`, runId)).toHaveLength(1);
    const planned = await q(database.pool, `SELECT path_ref, status FROM identity.web_plan_path WHERE run_id=$1 ORDER BY path_ref`, runId);
    expect(planned.map((row) => [row.path_ref, row.status])).toEqual([["b1", "PLANNED"], ["b2", "PLANNED"], ["b3", "PLANNED"]]);
    const searched = await q(database.pool, `SELECT DISTINCT path_ref FROM identity.web_search WHERE run_id=$1 ORDER BY path_ref`, runId);
    expect(searched.map((row) => row.path_ref)).toEqual(["b1", "b2", "b3"]);
    for (const request of rootRequests) {
      const sources = fieldOf(request, "sources") ?? "";
      expect([1, 2, 3].filter((pathNo) => sources.includes(pathTitleOf(pathNo))).map(pathTitleOf)).toEqual(["T1", "T2", "T3"]);
    }
    // Item wait-d1: each path FINDING_SOURCES, then ARGUING, then CHECKING, in the order they were recorded.
    const rows = await steps(runId);
    for (const pathId of ["b1", "b2", "b3"]) {
      expect(rows.filter((row) => row.path_id === pathId).map((row) => row.step)).toEqual(["FINDING_SOURCES", "ARGUING", "CHECKING"]);
    }
    // Every CHECKING row is recorded after that path's last JUDGE request was sent (the run's ledger order).
    const checking = await q(database.pool, `SELECT path_id, recorded_at FROM core.path_step WHERE run_id=$1 AND step='CHECKING'`, runId);
    const judged = await q(database.pool, `SELECT call_site_key, started_at FROM ledger.ledger_entry WHERE run_id=$1
      AND action_kind='MODEL_CALL' AND call_site_key LIKE 'JUDGE:%'`, runId);
    expect(checking).toHaveLength(3);
    for (const row of checking) {
      const rootIndex = Number(String(row.path_id).slice(1)) - 1;
      const own = judged.filter((entry) => new RegExp(`^JUDGE:(defender|critic):root${String(rootIndex)}:`, "u").test(String(entry.call_site_key)));
      expect(own.length).toBeGreaterThan(0);
      const last = Math.max(...own.map((entry) => new Date(entry.started_at as string).getTime()));
      expect(new Date(row.recorded_at as string).getTime()).toBeGreaterThanOrEqual(last);
    }
    // Every point under a path's root: PUT_FORWARD, CHECKING, CHECKED, in that order.
    const pointMarks = await marks(runId);
    expect(pointMarks.length).toBeGreaterThan(0);
    const byNode = new Map<string, string[]>();
    for (const row of pointMarks) byNode.set(String(row.node_id), [...(byNode.get(String(row.node_id)) ?? []), String(row.mark)]);
    // Task 54: a point with a trust word then gets its FOUND mark, last.
    for (const [, seen] of byNode) expect(seen.filter((mark) => mark !== "FOUND")).toEqual(["PUT_FORWARD", "CHECKING", "CHECKED"]);
    for (const [, seen] of byNode) if (seen.includes("FOUND")) expect(seen.at(-1)).toBe("FOUND");
    // Review Focus 2: a v2 storyteller on Haiku asks for 81,920 output tokens.
    const story = run.gates.requests.filter((request) => request.provider === "anthropic"
      && (request.kind === "STORYTELLER" || request.kind === "STORY_PATHS"));
    expect(story.length).toBeGreaterThan(0);
    for (const request of story) expect(request.body.max_tokens).toBe(81_920);
  }, 900_000);

  it("a Free path debate makes no web call, writes no FINDING_SOURCES row and has no gap round", async () => {
    const run = await runPathsDebate(harness, database.pool, { label: "paths-free", owner: own(), plan: "free", web: { webPlan: "FREE", planSearch: true } });
    const runId = run.debate.runId;
    expect(run.calls.filter((call) => call.call_site_key.startsWith("WEB:"))).toEqual([]);
    expect(run.queries).toEqual([]);
    const planned = await q(database.pool, `SELECT path_ref, status FROM identity.web_plan_path WHERE run_id=$1 ORDER BY path_ref`, runId);
    expect(planned.map((row) => [row.path_ref, row.status])).toEqual([["b1", "NOT_ON_PLAN"], ["b2", "NOT_ON_PLAN"], ["b3", "NOT_ON_PLAN"]]);
    expect((await steps(runId)).filter((row) => row.step === "FINDING_SOURCES")).toEqual([]);
    expect(await q(database.pool, `SELECT run_id FROM core.path_gap_round WHERE run_id=$1`, runId)).toEqual([]);
    expect(run.calls.some((call) => call.call_site_key.startsWith("MAP:"))).toBe(false);
    // Review of Task 55b (owner F14): Free keeps what code finds on each path. The web part names its paths b<n>, which name no node, so
    // serve reads the points under each path's root in force; every stand-in point rests on reasoning alone, so each path offers some,
    // each hanging under its own path and made of one of that path's own points.
    const answer = await new ServeRepository(database.pool).readAnswerProjection(run.result.answerId, { ownerRef: own().ownerRef, legacyAskerId: null });
    expect(answer?.web?.paths.map((path) => path.position_ref)).toEqual(["b1", "b2", "b3"]);
    const pointsUnder = async (pathId: string): Promise<Set<string>> => new Set((await q(database.pool, `WITH RECURSIVE under AS (
        SELECT root.root_node_id AS node_id FROM core.path_root AS root WHERE root.run_id = $1 AND root.path_id = '${pathId}'
        UNION SELECT edge.source_node_id FROM core.edge AS edge JOIN under ON edge.target_node_id = under.node_id WHERE edge.run_id = $1)
      SELECT under.node_id::text AS node_id FROM under EXCEPT SELECT root.root_node_id::text FROM core.path_root AS root
        WHERE root.run_id = $1 AND root.path_id = '${pathId}'`, runId)).map((row) => String(row.node_id).toLowerCase()));
    for (const path of answer!.web!.paths) {
      const own = await pointsUnder(path.position_ref);
      const claims = new Set(answer!.nodes.filter((node) => own.has(node.node_id.toLowerCase()))
        .map((node) => node.claim.trim().slice(0, WEB_CONTRACT_LIMITS.suggestionTextMaxChars)));
      const found = path.suggestions.filter((suggestion) => suggestion.kind === "CONTRADICTING" || suggestion.kind === "UNDOCUMENTED");
      expect(found.length).toBeGreaterThan(0);
      for (const suggestion of found) {
        expect(suggestion.places).toEqual([`path:${path.position_ref}`]);
        expect(claims.has(suggestion.text)).toBe(true);
      }
    }
  }, 900_000);

  it("a path whose planner plans no search has no FINDING_SOURCES row", async () => {
    const run = await runPathsDebate(harness, database.pool, { label: "paths-no-search", owner: own(), web: { webPlan: "PLUS" } });
    const planned = await q(database.pool, `SELECT path_ref, status FROM identity.web_plan_path WHERE run_id=$1 ORDER BY path_ref`, run.debate.runId);
    expect(planned.map((row) => row.status)).toEqual(["NO_SEARCH_PLANNED", "NO_SEARCH_PLANNED", "NO_SEARCH_PLANNED"]);
    const rows = await steps(run.debate.runId);
    expect(rows.filter((row) => row.step === "FINDING_SOURCES")).toEqual([]);
    for (const pathId of ["b1", "b2", "b3"]) expect(rows.filter((row) => row.path_id === pathId).map((row) => row.step)).toEqual(["ARGUING", "CHECKING"]);
  }, 900_000);

  it("one path: one root, b1, cross-reviewed by its makers", async () => {
    const run = await runPathsDebate(harness, database.pool, { label: "paths-one", owner: own(), paths: 1 });
    const roots = await q(database.pool, `SELECT path_id FROM core.path_root WHERE run_id=$1`, run.debate.runId);
    expect(roots.map((row) => row.path_id)).toEqual(["b1"]);
    expect(pathRootRequests(run.gates.requests.filter((request) => request.answer === "OK"))).toHaveLength(1);
  }, 900_000);

  it("seven paths on four makers: roots by A, B, C, D, A, B, C, and no leg by its parent's maker", async () => {
    const run = await runPathsDebate(harness, database.pool, { label: "paths-seven", owner: own(), paths: 7, plan: "max" });
    const roots = await q(database.pool, `SELECT path_id, maker FROM core.path_root WHERE run_id=$1 ORDER BY root_index`, run.debate.runId);
    expect(roots.map((row) => row.path_id)).toEqual(["b1", "b2", "b3", "b4", "b5", "b6", "b7"]);
    const first = roots.slice(0, 4).map((row) => row.maker);
    expect(new Set(first).size).toBe(4);
    expect(roots.slice(4).map((row) => row.maker)).toEqual(first.slice(0, 3));
    const makers = await authorMakers(run.debate.runId);
    const children = await q(database.pool, `SELECT node_id::text AS id, parent_node_id::text AS parent FROM core.node
      WHERE run_id=$1 AND parent_node_id IS NOT NULL`, run.debate.runId);
    expect(children.filter((child) => makers.get(child.id) === makers.get(child.parent)).map((child) => child.id)).toEqual([]);
  }, 900_000);

  it("a run that builds its own list: the start steps before the first root, the set sealed by the AIs; a set sealed before makes none", async () => {
    const run = await runPathsDebate(harness, database.pool, { label: "paths-run-built", owner: own(), source: "RUN_BUILT" });
    const keys = run.calls.filter((call) => call.outcome === "OK").map((call) => call.call_site_key);
    const firstJudge = keys.findIndex((key) => key.startsWith("JUDGE:"));
    const before = keys.slice(0, firstJudge);
    expect(before).toEqual(expect.arrayContaining(["START:angles", "START:list:1", "START:list:4", "START:merge"]));
    const set = await new PostgresStartPathsStore(database.pool).readStartPaths(run.debate.runId);
    expect(set?.source).toBe("RUN_BUILT");
    expect(set?.chosenBy).toBe("AIS");
    // No reading level was asked: neither the start steps nor the roots carry a reader field.
    for (const request of run.gates.requests.filter((entry) => entry.answer === "OK" && (entry.kind === "START_LIST" || entry.kind === "START_MERGE"
      || (entry.kind === "JUDGE" && materialOf(entry).contractId.startsWith("judge.path-root."))))) {
      expect(fieldOf(request, "reader")).toBeUndefined();
    }
    // A copy that finds the set already sealed (a re-claim before the roots) asks no start step again.
    const { debate } = await admittedPathsRun(harness, database.pool, { label: "paths-run-built-again", owner: own(), source: "RUN_BUILT" });
    expect(await new PostgresStartPathsStore(database.pool).recordStartPaths({ ...storedPathsOf(debate.runId, 3), source: "RUN_BUILT",
      chosenBy: "AIS" })).toBe("RECORDED");
    const again = await runPathsDebate(harness, database.pool, { label: "paths-run-built-again", owner: own(), source: "RUN_BUILT", debate });
    expect(again.calls.filter((call) => call.call_site_key.startsWith("START:"))).toEqual([]);
  }, 900_000);

  it("the run's step-2 lines: the place said once in every WEB:plan: question and in every judge's question line", async () => {
    // A plain label (the fixture composition map rates only the `unknown` claim type), then the place the question says itself.
    const question = "preview-paths-purpose-417 In the north.";
    const run = await runPathsDebate(harness, database.pool, { label: "paths-purpose", owner: own(), question,
      purposeLines: { place: "The north quay", answers: [{ question: "Where?", answer: "The north" }] },
      web: { webPlan: "PLUS", planSearch: true } });
    const planners = run.gates.requests.filter((request) => request.kind === "WEB_DIG_PLAN");
    expect(planners).toHaveLength(3);
    for (const request of planners) expect(fieldOf(request, "question")).toContain("The north quay");
    const rootRequests = pathRootRequests(run.gates.requests);
    expect(rootRequests.length).toBeGreaterThanOrEqual(3);
    for (const request of rootRequests) {
      const line = fieldOf(request, "question_line") ?? "";
      expect(line).toContain("The north quay");
      expect(line.split("The north quay")).toHaveLength(2);
      // Read-d3: the answers count as said; the question's own "In the north." is the place, once.
      expect(line).not.toContain("Where? The north.");
      expect(line.split("In the north.")).toHaveLength(2);
    }
  }, 900_000);

  it("a progress store that refuses every write: the run completes, one content-free line per refusal", async () => {
    const lines: string[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation((line: unknown) => { lines.push(String(line)); });
    let refusals = 0;
    const refusing: PathProgressStore = Object.freeze({
      recordPathStep: async () => { refusals += 1; return "RUN_ERASED" as const; },
      recordPathPointMark: async () => { refusals += 1; return "RUN_ERASED" as const; },
      readPathProgress: async () => { throw new Error("test: never read by the runner"); },
      readCarryOnMark: async () => { throw new Error("test: never read by the runner"); }
    });
    const run = await runPathsDebate(harness, database.pool, { label: "paths-refusing", owner: own(), pathProgress: refusing });
    warn.mockRestore();
    expect(run.result.kind).toBe("COMPLETED");
    const progressLines = lines.filter((line) => line.includes("DEBATEAI_PATH_PROGRESS"));
    expect(refusals).toBeGreaterThan(0);
    expect(progressLines).toHaveLength(refusals);
    for (const line of progressLines) expect(JSON.parse(line)).toEqual({ kind: "DEBATEAI_PATH_PROGRESS", code: "RUN_ERASED" });
    expect(await steps(run.debate.runId)).toEqual([]);
  }, 900_000);
});

/**
 * Review of Task 53 (plan Review Focus 3; the brief's Step 1 cases the build left unwritten): paths outnumber companies, a company
 * sits out or refuses a root. Roots go to another company or the path ends without a root; legs and reviews never come from the
 * maker they answer; the debate still answers. Also depth 2, the refusals before any call, and a v1 storyteller beside a v2 one.
 */
describe("a path debate when companies are busy or refuse, at depth 2, and its refusals (review of Task 53)", () => {
  /** Who wrote each path's root, in root order. */
  const rootMakersOf = async (runId: string): Promise<(readonly [string, string])[]> => (await q(database.pool,
    `SELECT path_id, maker FROM core.path_root WHERE run_id=$1 ORDER BY root_index`, runId)).map((row) => [String(row.path_id), String(row.maker)] as const);
  const makerOfModel = (model: string): string => TARGETS.find((target) => target.model === model)!.maker;
  /** Reviews written by the maker of the node they review: none may be. */
  const sameMakerReviews = (runId: string) => q(database.pool, `SELECT review.node_id FROM ledger.node_review AS review
    JOIN ledger.raw_artifact AS author ON author.raw_artifact_id = review.author_raw_artifact_ref
    JOIN ledger.raw_artifact AS reviewer ON reviewer.raw_artifact_id = review.review_raw_artifact_ref
    WHERE review.run_id=$1 AND author.maker = reviewer.maker`, runId);
  /** Legs written by the maker of the node they answer: none may be. */
  const sameMakerLegs = async (runId: string): Promise<string[]> => {
    const makers = await authorMakers(runId);
    const children = await q(database.pool, `SELECT node_id::text AS id, parent_node_id::text AS parent FROM core.node
      WHERE run_id=$1 AND parent_node_id IS NOT NULL`, runId);
    expect(children.length).toBeGreaterThan(0);
    return children.filter((child) => makers.get(child.id) === makers.get(child.parent)).map((child) => String(child.id));
  };
  const isPathRoot = (request: GateRequest): boolean => request.kind === "JUDGE" && materialOf(request).contractId.startsWith("judge.path-root.");
  const pathTitleIn = (request: GateRequest): string | undefined => materialOf(request).fields.find((field) => field.name === "path_title")?.content;
  /** The model asked for the first path root (b1's, sent before any other root) is busy from then on: unbilled, its resend too. */
  const busyOnFirstRoot = () => {
    let busy: string | null = null;
    return {
      busy: () => busy,
      before: (request: GateRequest): GateOverride | null => {
        if (request.kind === "PROBE") return null;
        if (busy === null && isPathRoot(request)) busy = request.model;
        return busy !== null && request.model === busy ? { unbilled: true } : null;
      }
    };
  };

  it("a busy company's path roots go to other companies before their first call: a spare first, else one arguing another path", async () => {
    // Three paths on four companies: b1's company is busy; b1 opens with the next seat, and the busy seat's root goes to the spare.
    const three = busyOnFirstRoot();
    const run = await runPathsDebate(harness, database.pool, { label: "paths-busy-spare", owner: own(), resilience: true, before: three.before });
    expect(three.busy()).not.toBeNull();
    const roots = await rootMakersOf(run.debate.runId);
    expect(roots.map(([pathId]) => pathId)).toEqual(["b1", "b2", "b3"]);
    expect(roots.map(([, maker]) => maker)).not.toContain(makerOfModel(three.busy()!));
    expect(new Set(roots.map(([, maker]) => maker)).size).toBe(3);
    expect(await sameMakerLegs(run.debate.runId)).toEqual([]);
    expect(await sameMakerReviews(run.debate.runId)).toEqual([]);
    // Five paths on four companies (no spare): the busy company's roots are shared with companies already arguing another path.
    const five = busyOnFirstRoot();
    const more = await runPathsDebate(harness, database.pool, { label: "paths-busy-share", owner: own(), paths: 5, plan: "max", resilience: true,
      before: five.before });
    const fiveRoots = await rootMakersOf(more.debate.runId);
    expect(fiveRoots.map(([pathId]) => pathId)).toEqual(["b1", "b2", "b3", "b4", "b5"]);
    expect(fiveRoots.map(([, maker]) => maker)).not.toContain(makerOfModel(five.busy()!));
    expect(await sameMakerLegs(more.debate.runId)).toEqual([]);
    expect(await sameMakerReviews(more.debate.runId)).toEqual([]);
  }, 900_000);

  it("a path root refused after every repair goes to another company; refused by every company, the path ends without a root and the debate answers", async () => {
    // Task 54d: b2's first company is pinned (the second seat, `eligibleModelIds[1]`), once on each gate: Haiku, whose full re-ask
    // the Anthropic wire sends as one turn of two blocks, and MiMo on DeepInfra. Unpinned, the rotation chose it from the question,
    // and the run failed (MAKER_POSITION_UNAVAILABLE) whenever it chose Haiku: the stand-in could not read that re-ask.
    for (const [label, pin] of [["paths-refused-once-haiku", HAIKU_SECOND], ["paths-refused-once-mimo", HAIKU_TELLS]] as const) {
      // b2's first company answers its root with a reply that fails the schema, every time (original, repair, re-ask).
      let refuser: string | null = null;
      const once = await runPathsDebate(harness, database.pool, { label, owner: own(), pin, before: (request) => {
        if (!isPathRoot(request) || pathTitleIn(request) !== "T2") return null;
        refuser ??= request.model;
        return request.model === refuser ? { content: "{}" } : null;
      } });
      expect(refuser).toBe(pin.eligibleModelIds[1]);
      // Every request was read as the call it is: the refuser's re-ask too.
      expect(once.gates.requests.filter((request) => request.kind === "UNKNOWN")).toEqual([]);
      const onceRoots = await rootMakersOf(once.debate.runId);
      expect(onceRoots.map(([pathId]) => pathId)).toEqual(["b1", "b2", "b3"]);
      expect(onceRoots.find(([pathId]) => pathId === "b2")![1]).not.toBe(makerOfModel(refuser!));
      expect(await sameMakerLegs(once.debate.runId)).toEqual([]);
    }
    // Every company refuses b2's root: b2 has no root, b1 and b3 are argued, and the run completes. Three companies on one gate,
    // so every root seat is a path's and each refusal's repairs are scripted refusals too (no spare to take it).
    const every = await runPathsDebate(harness, database.pool, { label: "paths-refused-all", owner: own(), makers: 3, before: (request) =>
      isPathRoot(request) && pathTitleIn(request) === "T2" ? { content: "{}" } : null });
    expect(every.result.kind).toBe("COMPLETED");
    expect((await rootMakersOf(every.debate.runId)).map(([pathId]) => pathId)).toEqual(["b1", "b3"]);
    expect((await steps(every.debate.runId)).filter((row) => row.path_id === "b2").map((row) => row.step)).not.toContain("CHECKING");
  }, 900_000);

  // A path root whose AI could not be reached used to fail the whole debate (MAKER_POSITION_UNAVAILABLE), where a root every company
  // refused already dropped its path. It now ends the same way: the path without a root, the debate answering from the others.
  it("a path root no company's AI can be reached for, after the runner-up, the hold and the final retry: the path ends without a root and the debate answers", async () => {
    // Every answer to b2's root is a billed vendor error, from every company, every time. Three companies on one gate: no spare.
    const down = await runPathsDebate(harness, database.pool, { label: "paths-root-unreachable", owner: own(), makers: 3, before: (request) =>
      isPathRoot(request) && pathTitleIn(request) === "T2" ? { vendorStatus: 500 } : null });
    expect(down.result.kind).toBe("COMPLETED");
    expect((await rootMakersOf(down.debate.runId)).map(([pathId]) => pathId)).toEqual(["b1", "b3"]);
    expect((await steps(down.debate.runId)).filter((row) => row.path_id === "b2").map((row) => row.step)).not.toContain("CHECKING");
    // b2's root was asked more than once (its tries, the final retry after the hold), and every send failed.
    const rootSends = down.calls.filter((call) => call.call_site_key.startsWith("JUDGE:root:secondary"));
    expect(rootSends.length).toBeGreaterThan(1);
    expect(rootSends.every((call) => call.outcome === "FAILED")).toBe(true);
    // The fail is logged as it always was: the halt of b2's root at the root's own site, last of that site's records.
    const rootRecords = down.holdRecords.filter((record) => record.callSiteKey === "JUDGE:root:secondary");
    expect(rootRecords.at(-1)).toMatchObject({ kind: "ledger.could_not_do", state: "MAKER_POSITION_HALTED", transportOutcome: "FAILED",
      parentNodeId: null, plannedLegCount: 1 });
    expect(rootRecords.at(-1)!.attemptsSpent).toBe(rootSends.length);
    expect(down.holdRecords.filter((record) => record.state === "MAKER_POSITION_HALTED")).toHaveLength(1);
    // The answer is served, and the work item is done.
    const workItem = await q(database.pool, `SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1`, down.debate.workItemId);
    expect(workItem).toEqual([{ state: "DONE", terminal_reason: null }]);
  }, 900_000);

  /**
   * One copy of the path debate `debate`, lost at its first call after `lostWhen` holds for that copy's own hold records (the
   * keep-alive's time limit, the same abandon as a lost claim); every call it already sent lands, then its claim lapses.
   */
  const lostPathsCopy = async (debate: AdmittedRun, options: PathsDebateOptions,
    lostWhen: (holds: readonly { state: string; callSiteKey: string }[]) => boolean) => {
    const abort = new AbortController();
    let holds: readonly { state: string; callSiteKey: string }[] = [];
    const copy = await composedPathsRunner(harness, debate, { ...options, before: (request, chat) => {
      if (!abort.signal.aborted && request.kind !== "PROBE" && lostWhen(holds)) abort.abort();
      return options.before?.(request, chat) ?? null;
    } });
    holds = copy.composed.holdRecords;
    const ended = await copy.composed.runner.executeWorkItem(debate.workItemId, { executionLimitMs: 3_600_000, signal: abort.signal })
      .then((result) => result, (error: unknown) => error);
    expect(ended, "the copy was lost").toMatchObject({ code: "RUNNER_TIME_LIMIT_REACHED" });
    for (const until = Date.now() + 30_000; !copy.gates.arrivals.every((arrival) => arrival.answeredAt !== null);) {
      if (Date.now() > until) throw new Error("test: the lost copy's calls did not settle within 30 s");
      await new Promise((resolve) => { setTimeout(resolve, 100); });
    }
    await new Promise((resolve) => { setTimeout(resolve, 1_000); });
    await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`,
      [debate.workItemId]);
    return copy;
  };

  // A path debate whose root 1 (b2) could not be reached drops b2 and goes on. Each copy that claims the work item again (after the
  // month wall, a retired runner, a lost claim or the time limit) asks that root again until its site is spent; the copy after that
  // read the spent site as root 1's of a two-root debate and failed the work item for good. It halts it as planned now and drops b2.
  it("claimed again after b2's unreachable root spent its site: b2's root is not asked again, b2 drops again, and the debate answers", async () => {
    const options: PathsDebateOptions = { label: "paths-root-unreachable-resumed", owner: own(), makers: 3,
      before: (request) => (isPathRoot(request) && pathTitleIn(request) === "T2" ? { vendorStatus: 500 } : null) };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const rootHalted = (holds: readonly { state: string; callSiteKey: string }[]) =>
      holds.some((record) => record.state === "MAKER_POSITION_HALTED" && record.callSiteKey === "JUDGE:root:secondary");
    const rootSends = async () => (await harness.modelCalls(debate.runId)).filter((call) => call.call_site_key.startsWith("JUDGE:root:secondary"));
    // Two copies, each lost after b2's root halted: each asked it again, the second spending the site's whole allowance.
    for (const copyNo of [1, 2]) {
      const lost = await lostPathsCopy(debate, options, rootHalted);
      expect(rootHalted(lost.composed.holdRecords), `copy ${String(copyNo)}`).toBe(true);
    }
    const sendsBefore = await rootSends();
    expect(sendsBefore.every((call) => call.outcome === "FAILED")).toBe(true);
    // The third copy finishes the debate.
    const last = await composedPathsRunner(harness, debate, options);
    const result = await harness.completedRun(last.composed, debate, last.gates);
    expect(result.kind).toBe("COMPLETED");
    // b2's root was not asked again: its spent site was halted before any call, and b2 dropped.
    expect(last.gates.requests.filter((request) => isPathRoot(request) && pathTitleIn(request) === "T2")).toEqual([]);
    expect(await rootSends()).toHaveLength(sendsBefore.length);
    expect(last.composed.holdRecords.filter((record) => record.callSiteKey === "JUDGE:root:secondary").map((record) => record.state))
      .toEqual(["MAKER_POSITION_HALTED"]);
    expect((await rootMakersOf(debate.runId)).map(([pathId]) => pathId)).toEqual(["b1", "b3"]);
    const workItem = await q(database.pool, `SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1`, debate.workItemId);
    expect(workItem).toEqual([{ state: "DONE", terminal_reason: null }]);
  }, 900_000);

  it("depth 2: every path keeps a reply, and each path's CHECKING comes after its own last leg", async () => {
    const run = await runPathsDebate(harness, database.pool, { label: "paths-depth-two", owner: own(), depth: 2 });
    const ok = run.calls.filter((call) => call.outcome === "OK").map((call) => call.call_site_key);
    for (const rootIndex of [0, 1, 2]) {
      expect(ok.filter((key) => new RegExp(`^JUDGE:(defender|critic):root${String(rootIndex)}:r2:`, "u").test(key)).length).toBeGreaterThan(0);
    }
    const checking = await q(database.pool, `SELECT path_id, recorded_at FROM core.path_step WHERE run_id=$1 AND step='CHECKING'`, run.debate.runId);
    expect(checking.map((row) => row.path_id).sort()).toEqual(["b1", "b2", "b3"]);
    const judged = await q(database.pool, `SELECT call_site_key, started_at FROM ledger.ledger_entry WHERE run_id=$1
      AND action_kind='MODEL_CALL' AND call_site_key LIKE 'JUDGE:%'`, run.debate.runId);
    for (const row of checking) {
      const rootIndex = Number(String(row.path_id).slice(1)) - 1;
      const own = judged.filter((entry) => new RegExp(`^JUDGE:(defender|critic):root${String(rootIndex)}:`, "u").test(String(entry.call_site_key)));
      expect(Math.max(...own.map((entry) => new Date(entry.started_at as string).getTime()))).toBeLessThanOrEqual(new Date(row.recorded_at as string).getTime());
    }
    expect(await sameMakerLegs(run.debate.runId)).toEqual([]);
  }, 900_000);

  it("seven paths on four companies: no review by the maker of the node it reviews", async () => {
    const run = await runPathsDebate(harness, database.pool, { label: "paths-seven-reviews", owner: own(), paths: 7, plan: "max" });
    expect(await sameMakerReviews(run.debate.runId)).toEqual([]);
  }, 900_000);

  it("a menu's set Start never sealed, or a set over the receipt: refused for good before any call", async () => {
    const missing = await refusedPathsRun(harness, database.pool, { label: "paths-set-missing", owner: own(), sealSet: false });
    expect(missing).toMatchObject({ code: "PATHS_SET_MISSING", terminalReason: "PATHS_SET_MISSING" });
    expect(missing.calls.filter((call) => /^(START|MAP|WEB|JUDGE|PANEL):/u.test(call.call_site_key) || call.call_site_key === "JUDGE")).toEqual([]);
    // Priced for three paths, sealed with four.
    const { debate } = await admittedPathsRun(harness, database.pool, { label: "paths-over-receipt", owner: own(), sealSet: false });
    expect(await new PostgresStartPathsStore(database.pool).recordStartPaths(storedPathsOf(debate.runId, 4))).toBe("RECORDED");
    const over = await refusedPathsRun(harness, database.pool, { label: "paths-over-receipt", owner: own(), debate });
    expect(over).toMatchObject({ code: "PATHS_OVER_RECEIPT", terminalReason: "PATHS_OVER_RECEIPT" });
    expect(over.calls.filter((call) => /^(START|MAP|WEB|JUDGE|PANEL):/u.test(call.call_site_key) || call.call_site_key === "JUDGE")).toEqual([]);
  }, 900_000);

  it("Review Focus 2: a v1 debate's storyteller on Haiku asks 128,000 on the same runner composition (only a v2 run's terms are told)", async () => {
    const settings = PATHS_SETTINGS;
    const length = resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan: "pro", answerLength: settings.answerLength });
    const engine = engineSettingsOf(engineVersionPolicyStartValues(), { makers: PANEL_REFS.length, mapOpening: true });
    const debate = await harness.admittedRun("paths-v1-storyteller", { panelRefs: PANEL_REFS, pin: HAIKU_TELLS, depth: 1,
      shape: shapeForTest({ plan: "pro", makers: PANEL_REFS.length, settings }), settings, length, engine });
    const gates = await harness.startGates({}, undefined, scriptedShapeAnswers(debate.question));
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY,
      debateShape: { mapContractHash: mapPromptContractHash() }, engine: { engineContractHash: engineContractHash() },
      gateRemaining: { anthropic: async () => FINAL_WRITER_ROOM } });
    await harness.completedRun(composed, debate, gates);
    const story = gates.requests.filter((request) => request.provider === "anthropic" && request.kind === "STORYTELLER");
    expect(story.length).toBeGreaterThan(0);
    for (const request of story) expect(request.body.max_tokens).toBe(128_000);
  }, 900_000);
});

/**
 * V4 start step, Task 53b (the coordinator's ruling of 5 Nov on the wave-6 review; spec §4.3, the owner's "First round" answer: each
 * path fills in as soon as its own arguing and checks end, and "does not wait for the other paths"). On a path run each path saves in
 * its own order, so a slow path no longer holds back another path's CHECKING; and whichever path ends first, the paths store the same
 * nodes in the same per-path order and the same answer is served. The stand-ins answer every author, grading and review call from
 * what was asked alone (the request's messages, never the vendor body that names its model), so two runs of one question differ only
 * in timing and in what each run's own id draws (its ids, times and reviewer seats: a reviewer is drawn by the run id, and a run id,
 * even one the harness fixes, is held once per database, so the two runs have two).
 */
describe("each path saves in its own order (Task 53b)", () => {
  /** The question both runs ask (a plain label: the fixture composition map rates only the `unknown` claim type). */
  const QUESTION = "preview-paths-save-order-5303";
  /** How long the slow path's calls are held: far longer than a path's own arguing when every call is answered at once. */
  const SLOW_MS = 4_000;
  const UUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu;
  const TIMES = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/gu;
  /** What was asked, whoever was asked: the request's messages alone. */
  const askedOnly = (chat: string): string =>
    JSON.stringify({ messages: wirePacket(chat).messages.map((message) => ({ role: message.role, content: message.content })) });
  const rootTitleOf = (request: GateRequest): string | undefined =>
    request.kind === "JUDGE" && materialOf(request).contractId.startsWith("judge.path-root.")
      ? materialOf(request).fields.find((field) => field.name === "path_title")?.content : undefined;
  /**
   * One path debate of QUESTION in which the path titled `slow` is slow: once its root is written, every author call that answers
   * that root (its legs) and the root's own review are held SLOW_MS.
   */
  const runWithSlowPath = async (label: string, slow: string) => {
    const { debate } = await admittedPathsRun(harness, database.pool, { label, owner: own(), question: QUESTION });
    const scripted = scriptedShapeAnswers(debate.question);
    const slowRoot: { statement: string | null } = { statement: null };
    const answer = (request: GateRequest, chat: string): GateOverride | null => {
      // Who answers is left out of the reply: the two runs' seats differ, and their answers must not because of it.
      const debated = request.kind === "JUDGE" || request.kind === "PANEL" || request.kind === "REVIEW";
      const reply = debated ? scripted({ ...request, model: "one-model" }, askedOnly(chat)) : scripted(request, chat);
      if (slowRoot.statement === null && reply !== null && "content" in reply && rootTitleOf(request) === slow) {
        slowRoot.statement = (JSON.parse(reply.content) as { statement: string }).statement;
      }
      return reply;
    };
    const held = (request: GateRequest): number => slowRoot.statement !== null && (request.kind === "JUDGE" || request.kind === "REVIEW")
      && JSON.stringify(request.body).includes(slowRoot.statement) ? SLOW_MS : 0;
    const gates = await harness.startGates({}, undefined, answer, held);
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY,
      debateShape: { mapContractHash: mapPromptContractHash() }, engine: { engineContractHash: engineContractHash() } });
    const result = await harness.completedRun(composed, debate, gates);
    expect(slowRoot.statement).not.toBeNull();
    return { debate, result };
  };
  /** When each path's CHECKING was recorded. */
  const checkingAt = async (runId: string): Promise<Map<string, number>> => new Map((await q(database.pool,
    `SELECT path_id, recorded_at FROM core.path_step WHERE run_id=$1 AND step='CHECKING'`, runId))
    .map((row) => [String(row.path_id), new Date(row.recorded_at as string).getTime()] as const));
  /** Each path's nodes (its root, then everything under it), in the order they were saved: their place in the tree and strength. */
  const pathNodesOf = (runId: string) => q(database.pool, `WITH RECURSIVE tree AS (
      SELECT root.path_id, root.root_node_id AS node_id FROM core.path_root AS root WHERE root.run_id = $1
      UNION ALL
      SELECT tree.path_id, child.node_id FROM tree JOIN core.node AS child ON child.parent_node_id = tree.node_id)
    SELECT tree.path_id, node.materialized_path, node.child_kind, node.sibling_ordinal,
      (SELECT judgement.tau::text FROM ledger.reduced_judgement AS judgement WHERE judgement.node_id = node.node_id
        ORDER BY judgement.at_seq DESC LIMIT 1) AS tau
    FROM tree JOIN core.node AS node ON node.node_id = tree.node_id
    ORDER BY tree.path_id, node.created_at_seq`, runId);
  /** Each path's reviews in the order they were recorded: the maker of the node, and the maker that reviewed it. */
  const pathReviewsOf = (runId: string) => q(database.pool, `WITH RECURSIVE tree AS (
      SELECT root.path_id, root.root_node_id AS node_id FROM core.path_root AS root WHERE root.run_id = $1
      UNION ALL
      SELECT tree.path_id, child.node_id FROM tree JOIN core.node AS child ON child.parent_node_id = tree.node_id)
    SELECT tree.path_id, author.maker AS author_maker, reviewer.maker AS reviewer_maker
    FROM tree JOIN ledger.node_review AS review ON review.node_id = tree.node_id
    JOIN ledger.raw_artifact AS author ON author.raw_artifact_id = review.author_raw_artifact_ref
    JOIN ledger.raw_artifact AS reviewer ON reviewer.raw_artifact_id = review.review_raw_artifact_ref
    ORDER BY tree.path_id, review.at_seq`, runId);
  /** The path of the last node saved in the whole run. */
  const lastSavedPathOf = async (runId: string): Promise<string> => String((await q(database.pool, `WITH RECURSIVE tree AS (
      SELECT root.path_id, root.root_node_id AS node_id FROM core.path_root AS root WHERE root.run_id = $1
      UNION ALL
      SELECT tree.path_id, child.node_id FROM tree JOIN core.node AS child ON child.parent_node_id = tree.node_id)
    SELECT tree.path_id FROM tree JOIN core.node AS node ON node.node_id = tree.node_id ORDER BY node.created_at_seq DESC LIMIT 1`, runId))[0]!.path_id);
  /**
   * The answer served to the run's owner, as two runs of one question can share it: each node named by its claim instead of its id,
   * the run's own ids and times masked, and each review's reviewer seat left out (drawn by the run id). Task 58b: serve lists a path
   * debate's nodes path by path and its edges after their source nodes, so the nodes and the edges keep serve's own order here (Task
   * 53b sorted both, when serve listed them in the order they were saved, which across paths followed the paths' timing).
   */
  const servedOf = async (answerId: string): Promise<string> => {
    const answer = await new ServeRepository(database.pool).readAnswerProjection(answerId, { ownerRef: own().ownerRef, legacyAskerId: null });
    expect(answer).not.toBeNull();
    let text = JSON.stringify(answer);
    for (const node of answer!.nodes) text = text.split(node.node_id).join(`node:${node.claim}`);
    const served = JSON.parse(text.replace(UUIDS, "<id>").replace(TIMES, "<at>")) as {
      nodes: { claim: string; review?: Record<string, unknown> | null }[]; edges: unknown[];
      condition_mark_records: { affected_node_ids: string[] }[] };
    for (const node of served.nodes) if (node.review !== null && node.review !== undefined) delete node.review.reviewer_lineage;
    // Serve lists a record's nodes by their ids, which each run draws afresh.
    for (const record of served.condition_mark_records) record.affected_node_ids.sort();
    return JSON.stringify(served);
  };
  /**
   * Task 58b: each live node's plan position (its path and its place in that path's tree, core.node.materialized_path) by node id: what
   * two runs of one question share whichever path finished first (never the ids, which each run draws afresh).
   */
  const planPositionsOf = async (runId: string): Promise<Map<string, string>> => new Map((await q(database.pool, `WITH RECURSIVE tree AS (
      SELECT root.path_id, root.root_node_id AS node_id FROM core.path_root AS root WHERE root.run_id = $1
      UNION ALL
      SELECT tree.path_id, child.node_id FROM tree JOIN core.node AS child ON child.parent_node_id = tree.node_id)
    SELECT tree.path_id, tree.node_id::text AS node_id, node.materialized_path FROM tree JOIN core.node AS node ON node.node_id = tree.node_id`, runId))
    .map((row) => [String(row.node_id), `${String(row.path_id)}:${String(row.materialized_path)}`] as const));
  /** Task 58b: the served nodes and edges in serve's order, each node named by its plan position, each edge by its source's and target's. */
  const servedPositionsOf = async (runId: string, answerId: string) => {
    const answer = await new ServeRepository(database.pool).readAnswerProjection(answerId, { ownerRef: own().ownerRef, legacyAskerId: null });
    expect(answer).not.toBeNull();
    const positions = await planPositionsOf(runId);
    const positionOf = (nodeId: string): string => positions.get(nodeId) ?? `outside-every-path:${nodeId}`;
    return {
      nodes: answer!.nodes.map((node) => positionOf(node.node_id)),
      edges: answer!.edges.map((edge) => [positionOf(edge.from_node_ref), edge.relation,
        edge.target_kind === "NODE" ? positionOf(edge.target_ref) : "an-edge"].join(" "))
    };
  };

  it("b1 slow: b2's and b3's CHECKING come before b1's; b3 slow instead: the same nodes per path in the same order, and the same answer", async () => {
    const b1Slow = await runWithSlowPath("paths-save-order-b1", "T1");
    const first = await checkingAt(b1Slow.debate.runId);
    expect([...first.keys()].sort()).toEqual(["b1", "b2", "b3"]);
    expect(first.get("b2")!).toBeLessThan(first.get("b1")!);
    expect(first.get("b3")!).toBeLessThan(first.get("b1")!);
    expect(await lastSavedPathOf(b1Slow.debate.runId)).toBe("b1");
    // Each path's reviewer turn reads that path's own reviews only (b1's were recorded after b2's and b3's): today's turn rule,
    // path by path, never moved on by another path's reviews.
    const reviews = await pathReviewsOf(b1Slow.debate.runId);
    expect(reviews.length).toBeGreaterThan(3);
    const makers = [...new Set(reviews.flatMap((row) => [String(row.author_maker), String(row.reviewer_maker)]))].map((maker) => ({ maker }));
    for (const pathId of ["b1", "b2", "b3"]) {
      const latest = new Map<string, string>();
      for (const row of reviews.filter((entry) => entry.path_id === pathId)) {
        const author = String(row.author_maker);
        expect(String(row.reviewer_maker)).toBe(selectDifferentMakerReviewer(b1Slow.debate.runId, author, makers, latest.get(author) ?? null).maker);
        latest.set(author, String(row.reviewer_maker));
      }
    }
    const b3Slow = await runWithSlowPath("paths-save-order-b3", "T3");
    const second = await checkingAt(b3Slow.debate.runId);
    expect(second.get("b1")!).toBeLessThan(second.get("b3")!);
    expect(second.get("b2")!).toBeLessThan(second.get("b3")!);
    expect(await lastSavedPathOf(b3Slow.debate.runId)).toBe("b3");
    // Whichever path ended first: each path's nodes saved in the same order, and the same answer served.
    const firstNodes = await pathNodesOf(b1Slow.debate.runId);
    expect(firstNodes.length).toBeGreaterThan(3);
    expect(await pathNodesOf(b3Slow.debate.runId)).toEqual(firstNodes);
    expect(await servedOf(b3Slow.result.answerId)).toBe(await servedOf(b1Slow.result.answerId));
  }, 900_000);

  it("Task 58b: b2 saves before b1, then b1 before b2: both answers list every b1 node, then every b2 node, then b3's, each path in its saved order, the edges after their source nodes", async () => {
    const b1Slow = await runWithSlowPath("paths-served-order-b1", "T1");
    const first = await checkingAt(b1Slow.debate.runId);
    expect(first.get("b2")!).toBeLessThan(first.get("b1")!);
    // Saved last, b1's legs come after b2's and b3's in created_at_seq (the order serve listed before).
    expect(await lastSavedPathOf(b1Slow.debate.runId)).toBe("b1");
    const served = await servedPositionsOf(b1Slow.debate.runId, b1Slow.result.answerId);
    // Path by path in plan order, each path's nodes in their saved order (pathNodesOf: by path, then created_at_seq), none outside a path.
    expect(served.nodes.length).toBeGreaterThan(3);
    expect(served.nodes).toEqual((await pathNodesOf(b1Slow.debate.runId)).map((row) => `${String(row.path_id)}:${String(row.materialized_path)}`));
    // Each edge comes after the edges of the nodes served before its source node.
    const sources = served.edges.map((edge) => served.nodes.indexOf(edge.split(" ")[0]!));
    expect(sources.length).toBeGreaterThan(0);
    expect(sources).not.toContain(-1);
    expect(sources).toEqual([...sources].sort((left, right) => left - right));
    // b2 slow instead: b1 saves before b2, and the same plan positions are served in the same order.
    const b2Slow = await runWithSlowPath("paths-served-order-b2", "T2");
    const second = await checkingAt(b2Slow.debate.runId);
    expect(second.get("b1")!).toBeLessThan(second.get("b2")!);
    expect(await lastSavedPathOf(b2Slow.debate.runId)).toBe("b2");
    expect(await servedPositionsOf(b2Slow.debate.runId, b2Slow.result.answerId)).toEqual(served);
  }, 900_000);

  it("Task 58b: an R22 debate (receipt v1, no paths) serves its nodes and edges in the order they were saved", async () => {
    const settings = PATHS_SETTINGS;
    const length = resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan: "pro", answerLength: settings.answerLength });
    const engine = engineSettingsOf(engineVersionPolicyStartValues(), { makers: PANEL_REFS.length, mapOpening: true });
    const debate = await harness.admittedRun("paths-r22-served-order", { panelRefs: PANEL_REFS, pin: HAIKU_TELLS, depth: 1,
      shape: shapeForTest({ plan: "pro", makers: PANEL_REFS.length, settings }), settings, length, engine });
    const gates = await harness.startGates({}, undefined, scriptedShapeAnswers(debate.question));
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY,
      debateShape: { mapContractHash: mapPromptContractHash() }, engine: { engineContractHash: engineContractHash() },
      gateRemaining: { anthropic: async () => FINAL_WRITER_ROOM } });
    const result = await harness.completedRun(composed, debate, gates);
    const { answer } = await harness.servedAnswer(debate, result.answerId);
    expect(answer?.branches).toBeUndefined();
    const savedNodes = (await q(database.pool, `SELECT node_id::text AS id FROM core.node WHERE run_id=$1 AND generation_status <> 'stale'
      ORDER BY created_at_seq`, debate.runId)).map((row) => String(row.id));
    const servedNodes = answer!.nodes.map((node) => node.node_id);
    expect(servedNodes.length).toBeGreaterThan(1);
    expect(servedNodes).toEqual(savedNodes.filter((id) => servedNodes.includes(id)));
    const savedEdges = (await q(database.pool, `SELECT edge_id::text AS id FROM core.edge WHERE run_id=$1 ORDER BY created_at_seq`, debate.runId))
      .map((row) => String(row.id));
    const servedEdges = answer!.edges.map((edge) => edge.edge_id);
    expect(servedEdges.length).toBeGreaterThan(0);
    expect(servedEdges).toEqual(savedEdges.filter((id) => servedEdges.includes(id)));
  }, 900_000);
});

/**
 * Part II — V4 start step, Task 54 (spec 2026-11-03 §4.3, the owner's "First round" answer; items chat-first-round, journey-f1, wait-d1,
 * map-d2): each chosen path gets its answer so far as soon as its own arguing and checks end, beside the other paths' arguing; the main
 * answer is written once the last path is done, by the approved overall writer (Haiku writes, GLM checks, at the first debate's own
 * answer keys); the label is code's, from the paths' trust words; the story is v5, one entry per path. The five-company runs put GLM
 * on the panel by its writer ref (the gates answer it), so the final steps sit in Haiku and GLM.
 */
describe("each path's answer so far as soon as its own checks end, then the main answer and the story (part II, Task 54)", () => {
  /** The final steps' bodies stay under the 100K line (R22's owner rulings of 29 and 30 Oct). */
  const LINE = 195_904;
  const SLOW_MS = 5_000;
  const outcomesOf = (runId: string) => new PostgresPathResultsRepository(database.pool).readPathOutcomes(runId);
  type Called = Readonly<{ key: string; actor: string; outcome: string; at: number }>;
  const calledOf = async (runId: string): Promise<readonly Called[]> => (await q(database.pool, `SELECT call_site_key, actor_ref, outcome, started_at
    FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL' ORDER BY sequence`, runId))
    .map((row) => Object.freeze({ key: String(row.call_site_key), actor: String(row.actor_ref), outcome: String(row.outcome),
      at: new Date(row.started_at as string).getTime() }));
  const firstAt = (called: readonly Called[], test: (key: string) => boolean): number =>
    Math.min(...called.filter((call) => test(call.key)).map((call) => call.at));
  const lastAt = (called: readonly Called[], test: (key: string) => boolean): number =>
    Math.max(...called.filter((call) => test(call.key)).map((call) => call.at));
  /** Each path's nodes in the order they were saved: its root first, then everything under it. */
  const treeOf = async (runId: string): Promise<Map<string, string[]>> => {
    const rows = await q(database.pool, `WITH RECURSIVE tree AS (
        SELECT root.path_id, root.root_node_id AS node_id FROM core.path_root AS root WHERE root.run_id = $1
        UNION ALL
        SELECT tree.path_id, child.node_id FROM tree JOIN core.node AS child ON child.parent_node_id = tree.node_id)
      SELECT tree.path_id, tree.node_id::text AS node_id FROM tree JOIN core.node AS node ON node.node_id = tree.node_id
      ORDER BY tree.path_id, node.created_at_seq`, runId);
    const tree = new Map<string, string[]>();
    for (const row of rows) tree.set(String(row.path_id), [...(tree.get(String(row.path_id)) ?? []), String(row.node_id)]);
    return tree;
  };
  /** b<n>'s author calls (its root's legs, never a cross-root exchange) and the reviews of its nodes. */
  const pathJudgedBy = (tree: ReadonlyMap<string, readonly string[]>, pathNo: number) => (key: string): boolean =>
    new RegExp(`^(PANEL:)?JUDGE:(?!review:|cross-root:)[^:]+:root${String(pathNo - 1)}:`, "u").test(key)
    || (key.startsWith("JUDGE:review:") && (tree.get(`b${String(pathNo)}`) ?? []).includes(key.slice("JUDGE:review:".length).split(":")[0]!));
  /** Each request's body size as it left for the vendor. */
  const bodyBytes = (request: GateRequest): number => Buffer.byteLength(JSON.stringify(request.body), "utf8");
  /** The ids of the paths whose answer so far is stored now (the rows alone: nothing is opened). */
  const storedPathIds = async (runId: string): Promise<string[]> =>
    (await q(database.pool, `SELECT path_id FROM core.path_outcome WHERE run_id=$1 ORDER BY path_id`, runId)).map((row) => String(row.path_id));
  const FINAL_KINDS: ReadonlySet<string> = new Set(["PATH_OUTCOME_WRITER", "PATH_OUTCOME_CHECKER", "REPORT_ANSWER", "REPORT_ANSWER_CHECK",
    "STORY_PATHS", "STORY_PATHS_CHECK"]);

  /**
   * One path debate on the five companies (GLM by its writer ref beside the four), its set sealed at Start, the run's step-2 lines when
   * given; the path titled `slow` is slow (once its root is written, every author call answering it and every review of its nodes is held
   * SLOW_MS); `before` is asked first for every request; `money`, a hosted runner's.
   */
  const runFive = async (label: string, options: Readonly<{ plan?: "plus" | "free"; paths?: number; depth?: number; question?: string;
    purposeLines?: PurposeLines; slow?: string; before?: (request: GateRequest, chat: string) => GateOverride | null; money?: PreviewRunnerMoney;
    stored?: (runId: string) => Promise<void>; watch?: (debate: Readonly<{ runId: string; workItemId: string }>, finished: () => boolean) => Promise<void> }> = {}) => {
    const plan = options.plan ?? "plus";
    const count = options.paths ?? 3;
    const shape = pathsShapeOf(plan, count, "MENU", FIVE_MAKER_REFS.length);
    const length = resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan, answerLength: PATHS_SETTINGS.answerLength });
    const engine = engineSettingsOf(engineVersionPolicyStartValues(), { makers: FIVE_MAKER_REFS.length, mapOpening: false });
    const debate = await harness.admittedRun(label, { panelRefs: FIVE_MAKER_REFS, depth: options.depth ?? 1, shapeV2: shape, settings: PATHS_SETTINGS,
      length, engine, owner: own(), ...(options.question === undefined ? {} : { question: options.question }) });
    expect(await new PostgresStartPathsStore(database.pool).recordStartPaths(storedPathsOf(debate.runId, count))).toBe("RECORDED");
    if (options.purposeLines !== undefined) {
      expect(await postgresPurposeLines(database.pool).record(own().ownerRef, debate.runId, options.purposeLines)).toBe("RECORDED");
    }
    await options.stored?.(debate.runId);
    const scripted = scriptedShapeAnswers(debate.question);
    const slowRoot: { statement: string | null } = { statement: null };
    const answer = (request: GateRequest, chat: string): GateOverride | null => {
      const reply = options.before?.(request, chat) ?? scripted(request, chat);
      if (options.slow !== undefined && slowRoot.statement === null && reply !== null && "content" in reply && request.kind === "JUDGE"
        && materialOf(request).contractId.startsWith("judge.path-root.")
        && materialOf(request).fields.find((field) => field.name === "path_title")?.content === options.slow) {
        slowRoot.statement = (JSON.parse(reply.content) as { statement: string }).statement;
      }
      return reply;
    };
    const held = (request: GateRequest): number => slowRoot.statement !== null && (request.kind === "JUDGE" || request.kind === "REVIEW")
      && JSON.stringify(request.body).includes(slowRoot.statement) ? SLOW_MS : 0;
    // GLM answers (a debate script names no unbilled model), so the final steps sit in Haiku and GLM.
    const gates = await harness.startGates({}, { unbilled: [] }, answer, held);
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY,
      debateShape: { mapContractHash: mapPromptContractHash() }, engine: { engineContractHash: engineContractHash() },
      ...(options.money === undefined ? {} : { money: options.money }) });
    let finished = false;
    const watching = options.watch?.(debate, () => finished) ?? Promise.resolve();
    const result = await harness.completedRun(composed, debate, gates).finally(() => { finished = true; });
    await watching;
    if (options.slow !== undefined) expect(slowRoot.statement).not.toBeNull();
    return { debate, gates, result, called: await calledOf(debate.runId) };
  };

  it("b3 slow: b1's and b2's answers so far come before b3's last check and are stored while the run runs; the main answer after b3's; Haiku and GLM; the label, the story, the bodies, the FOUND marks, the place and the care sentence", async () => {
    const question = "preview-paths-early-5401 What I care about is: keeping bills low.";
    // While the run runs: the first moment b1's and b2's answers so far are both stored, the work item's state and what was stored then.
    const seen: { state: string; stored: string[] }[] = [];
    const run = await runFive("paths-early-b3-slow", { question, purposeLines: { place: "The north quay" }, slow: "T3",
      watch: async (debate, finished) => {
        while (!finished() && seen.length === 0) {
          const stored = await storedPathIds(debate.runId);
          if (stored.includes("b1") && stored.includes("b2")) {
            const state = String((await q(database.pool, `SELECT state FROM core.work_item WHERE work_item_id=$1`, debate.workItemId))[0]!.state);
            seen.push({ state, stored });
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      } });
    const runId = run.debate.runId;
    const outcomes = await outcomesOf(runId);
    expect([...outcomes.entries()].map(([pathId, outcome]) => [pathId, outcome.state])).toEqual([["b1", "READY"], ["b2", "READY"], ["b3", "READY"]]);
    // b1's and b2's answers so far were asked before b3's arguing and checks ended (its last author call or review).
    const tree = await treeOf(runId);
    const b3Last = lastAt(run.called, pathJudgedBy(tree, 3));
    expect(firstAt(run.called, (key) => key === "PATH_OUTCOME:WRITER:1:1")).toBeLessThan(b3Last);
    expect(firstAt(run.called, (key) => key === "PATH_OUTCOME:WRITER:2:1")).toBeLessThan(b3Last);
    // ... and stored while the run was still running (its work item still claimed), b3's not yet.
    expect(seen).toHaveLength(1);
    expect(seen[0]!.state).toBe("CLAIMED");
    expect(seen[0]!.stored).not.toContain("b3");
    // The main answer is asked once the last path is done.
    expect(firstAt(run.called, (key) => key === "COMPOSER:SYNTHESIZER:INITIAL:1"))
      .toBeGreaterThan(lastAt(run.called, (key) => key.startsWith("PATH_OUTCOME:") && key.split(":")[2] === "3"));
    // Each path's CHECKING comes before its first answer-so-far request.
    const checking = new Map((await q(database.pool, `SELECT path_id, recorded_at FROM core.path_step WHERE run_id=$1 AND step='CHECKING'`, runId))
      .map((row) => [String(row.path_id), new Date(row.recorded_at as string).getTime()] as const));
    for (const pathNo of [1, 2, 3]) {
      expect(checking.get(`b${String(pathNo)}`)!).toBeLessThanOrEqual(firstAt(run.called, (key) => key === `PATH_OUTCOME:WRITER:${String(pathNo)}:1`));
    }
    // Haiku writes and GLM checks: every answer so far and the main answer; no serve.synthesizer.v4 is ever sent.
    const okByKey = run.called.filter((call) => call.outcome === "OK");
    const writers = okByKey.filter((entry) => /^(PATH_OUTCOME:WRITER|COMPOSER):/u.test(entry.key));
    const checkers = okByKey.filter((entry) => /^(PATH_OUTCOME:CHECKER|POST_COMPOSE_R9):/u.test(entry.key));
    expect([writers.length > 0, checkers.length > 0]).toEqual([true, true]);
    for (const call of writers) expect([call.key, call.actor]).toEqual([call.key, expect.stringMatching(/haiku/iu)]);
    for (const call of checkers) expect([call.key, call.actor]).toEqual([call.key, expect.stringMatching(/fixture-a|glm/iu)]);
    // ... as the gates saw them: the main answer written on Anthropic, checked on DeepInfra's GLM.
    expect(run.gates.requests.filter((request) => request.kind === "REPORT_ANSWER").map((request) => request.model)).toEqual([HAIKU]);
    expect(new Set(run.gates.requests.filter((request) => request.kind === "REPORT_ANSWER_CHECK").map((request) => request.model))).toEqual(new Set([GLM]));
    expect(okByKey.filter((call) => call.key.startsWith("COMPOSER:")).map((call) => call.key)).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1"]);
    expect(run.gates.requests.filter((request) => request.kind === "COMPOSE" || request.kind === "EVALUATOR")).toEqual([]);
    const writer = run.gates.requests.filter((request) => request.kind === "REPORT_ANSWER" && request.answer === "OK");
    expect(writer).toHaveLength(1);
    // The answer writer v6 (it speaks about the question and ends with what it means for its purpose), with no follow-up debates.
    expect(materialOf(writer[0]!).contractId).toBe(REPORT_ANSWER_V6_PROMPT_CONTRACT.contractId);
    expect(wirePacket(stubChatBody(writer[0]!.provider, writer[0]!.body)).messages[0]!.content).toContain(REPORT_ANSWER_V6_PROMPT_CONTRACT.instruction);
    // The care sentence is the question's, once, in the main answer's question; the place reaches an answer so far, the main answer and
    // the story (Task 53's (a) and (b)).
    expect((materialOf(writer[0]!).fields.find((field) => field.name === "question")?.content ?? "").split("What I care about is: keeping bills low.")).toHaveLength(2);
    const carries = (kind: string) => run.gates.requests.filter((request) => request.kind === kind && JSON.stringify(request.body).includes("The north quay"));
    expect(carries("PATH_OUTCOME_WRITER").length).toBeGreaterThan(0);
    expect(carries("REPORT_ANSWER").length).toBeGreaterThan(0);
    expect(carries("STORY_PATHS").length).toBeGreaterThan(0);
    // Every final body under the line.
    const finals = run.gates.requests.filter((request) => FINAL_KINDS.has(request.kind));
    expect(finals.length).toBeGreaterThan(0);
    for (const request of finals) expect(bodyBytes(request)).toBeLessThanOrEqual(LINE);
    // The served answer: its segments, and the label by the rule (the weakest word its paths hold, in path order).
    const answer = await new ServeRepository(database.pool).readAnswerProjection(run.result.answerId, { ownerRef: own().ownerRef, legacyAskerId: null });
    expect(answer!.composed_text.length).toBeGreaterThan(0);
    const trusts = ["b1", "b2", "b3"].map((pathId) => [...outcomes].find(([stored]) => stored === pathId)?.[1].trust ?? null);
    expect(answer!.verdict_state).toBe(verdictDerivationOfPaths(mainAnswerTrustWordOf(trusts)).label);
    // The story is v5, one entry per path.
    expect(run.gates.requests.some((request) => request.kind === "STORY_PATHS" && request.answer === "OK")).toBe(true);
    const story = await new StoryRepository(database.pool).readForAnswer({ answerId: run.result.answerId, answerVersion: null,
      ownership: { ownerRef: own().ownerRef } });
    const storyPaths = (story?.body as { short?: { paths?: { position_ref: string }[] } } | null | undefined)?.short?.paths;
    expect(storyPaths?.map((path) => path.position_ref)).toEqual(["b1", "b2", "b3"]);
    // Every point of b1 with a trust word has one FOUND row with that word; none without one.
    const b1Points = (tree.get("b1") ?? []).slice(1);
    const facts = await q(database.pool, `SELECT node.node_id::text AS node_id, node.way_of_knowing, node.relevant_as_of, review.outcome FROM core.node AS node
      LEFT JOIN LATERAL (SELECT outcome FROM ledger.node_review WHERE node_id = node.node_id ORDER BY at_seq DESC LIMIT 1) AS review ON true
      WHERE node.run_id = $1`, runId);
    const liveness = new LivenessRepository(database.pool);
    const expected = new Map<string, string>();
    for (const row of facts.filter((entry) => b1Points.includes(String(entry.node_id)))) {
      const staleness = await liveness.readSubjectStaleness({ runId, subjectKind: "NODE", subjectRef: String(row.node_id), relevantAsOf: row.relevant_as_of as Date });
      const word = trustOfPoint({ review: row.outcome === null ? null : { outcome: String(row.outcome) }, staleness_state: staleness.state,
        way_of_knowing: String(row.way_of_knowing), looked_up_checked: false }, { free: false, fell: false }).trust;
      if (word !== null) expected.set(String(row.node_id), word);
    }
    expect(b1Points.length).toBeGreaterThan(0);
    expect(expected.size).toBeGreaterThan(0);
    const found = await q(database.pool, `SELECT node_id::text AS node_id, trust FROM core.path_point_mark WHERE run_id=$1 AND path_id='b1' AND mark='FOUND'`, runId);
    expect(new Map(found.map((row) => [String(row.node_id), String(row.trust)]))).toEqual(expected);
  }, 900_000);

  it("investigations: each path's own cannot-assess points, one investigation per path at least on a paid debate (Task 54e), before its own answer so far; the settle step asks none", async () => {
    // Every point's review (a point sources an edge; a root none) cannot assess it.
    const run = await runFive("paths-investigate", { question: "preview-paths-investigate-5402", before: (request, chat) =>
      request.kind === "REVIEW" && requestedReviewEdges(chat).length > 0
        ? { content: withRequestDerivedBearings(reviewArtifact("cannot-assess", ["The reviewer could not tell whether this point holds."]), chat) }
        : null });
    const runId = run.debate.runId;
    const tree = await treeOf(runId);
    const investigations = run.called.filter((call) => call.key.startsWith("VERDICT:investigate:"));
    // Task 54e (the owner's answer of 5 Nov, "One per path"): a paid debate's 3 paths hold max(cap 2, 3 paths) = 3 investigations,
    // one each in the person's order: b1 takes VERDICT:investigate:1, b2 :2, b3 :3; the receipt priced the 3.
    expect(investigations.map((call) => call.key).sort()).toEqual(["VERDICT:investigate:1", "VERDICT:investigate:2", "VERDICT:investigate:3"]);
    const basis = parseCostEnvelopeBasis((await q(database.pool, `SELECT envelope_basis FROM core.run WHERE run_id=$1`, runId))[0]!.envelope_basis);
    expect(basis.engine?.sites.investigations).toBe(3);
    const rows = await q(database.pool, `SELECT node_id::text AS node_id, investigation_order, result FROM ledger.point_investigation WHERE run_id=$1
      ORDER BY investigation_order`, runId);
    const pathOfNode = (nodeId: string): string => [...tree].find(([, nodes]) => nodes.includes(nodeId))?.[0] ?? "none";
    // Each investigated point is under its own path's root (never a root), the rows in path order.
    expect(rows.length).toBeGreaterThan(0);
    const rowPaths = rows.map((row) => pathOfNode(String(row.node_id)));
    expect(rowPaths).toEqual([...rowPaths].sort());
    for (const row of rows) expect([...tree.values()].some((nodes) => nodes[0] === String(row.node_id))).toBe(false);
    const called = rows.filter((row) => row.result !== "INVESTIGATION_CAPPED");
    // Every path is checked: one investigated point under each path's root (the air-quality path too).
    expect(called.map((row) => pathOfNode(String(row.node_id)))).toEqual(["b1", "b2", "b3"]);
    // Each investigation is asked in its own path's chain, before that path's answer so far; none after the arguing.
    expect(lastAt(run.called, (key) => key === "VERDICT:investigate:1")).toBeLessThan(firstAt(run.called, (key) => key === "PATH_OUTCOME:WRITER:1:1"));
    expect(lastAt(run.called, (key) => key === "VERDICT:investigate:2")).toBeLessThan(firstAt(run.called, (key) => key === "PATH_OUTCOME:WRITER:2:1"));
    expect(lastAt(run.called, (key) => key === "VERDICT:investigate:3")).toBeLessThan(firstAt(run.called, (key) => key === "PATH_OUTCOME:WRITER:3:1"));
    expect(lastAt(run.called, (key) => key.startsWith("VERDICT:investigate:")))
      .toBeLessThan(lastAt(run.called, (key) => key.startsWith("PATH_OUTCOME:")));
    expect(lastAt(run.called, (key) => key.startsWith("VERDICT:investigate:")))
      .toBeLessThan(firstAt(run.called, (key) => key.startsWith("COMPOSER:")));
    expect(run.gates.requests.filter((request) => request.kind === "INVESTIGATE")).toHaveLength(3);
    expect(run.result.kind).toBe("COMPLETED");
  }, 900_000);

  it("depth 2 on Plus: every path's answer so far is stored before the first main-answer request", async () => {
    const run = await runFive("paths-early-depth-two", { depth: 2 });
    const stored = await q(database.pool, `SELECT path_id, state, recorded_at FROM core.path_outcome WHERE run_id=$1 ORDER BY path_id`, run.debate.runId);
    expect(stored.map((row) => [row.path_id, row.state])).toEqual([["b1", "READY"], ["b2", "READY"], ["b3", "READY"]]);
    const composer = firstAt(run.called, (key) => key.startsWith("COMPOSER:"));
    for (const row of stored) expect(new Date(row.recorded_at as string).getTime()).toBeLessThanOrEqual(composer);
  }, 900_000);

  it("a re-claimed run whose paths already have their answers so far makes no answer-so-far call, writes their FOUND marks again and answers from them", async () => {
    const kept: PathOutcome = Object.freeze({ state: "READY", text: { line: "Kept before the copy stopped.", summary: "It was kept before the copy stopped.",
      fate: "HELD_UP" }, what_changed: ["It held."], view: null, trust: "SURE_FOR_CASE", rests_on: [] }) as PathOutcome;
    const run = await runFive("paths-early-reclaim", { stored: async (runId) => {
      const store = new PostgresPathResultsRepository(database.pool);
      for (const pathId of ["b1", "b2", "b3"] as const) expect(await store.recordPathOutcome({ runId, pathId, outcome: kept })).toBe("RECORDED");
    } });
    expect(run.called.filter((call) => call.key.startsWith("PATH_OUTCOME:"))).toEqual([]);
    expect([...(await outcomesOf(run.debate.runId)).values()]).toEqual([kept, kept, kept]);
    expect((await q(database.pool, `SELECT path_id FROM core.path_point_mark WHERE run_id=$1 AND mark='FOUND'`, run.debate.runId)).length).toBeGreaterThan(0);
    expect(run.called.some((call) => call.key === "COMPOSER:SYNTHESIZER:INITIAL:1" && call.outcome === "OK")).toBe(true);
  }, 900_000);

  it("the reserve (decision 2): Plus, five paths, every call charged through the run's guard: SERVE rows are the main answer's, the answers so far are the debate's attempts, inside its ceiling", async () => {
    // One micro-unit per token each way; a run ceiling far above the run, so nothing stops for money; the answer's reserve held (80%).
    const price = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
    const guard = new CostEnvelopeGuard({ store: new PostgresModelSpendStore(database.pool), policy: { perRunCeilingMicros: 1_000_000_000,
      dailyCeilingMicros: Number.MAX_SAFE_INTEGER, serveReserveBasisPoints: 8_000, serveOverrunBasisPoints: 0 }, inFlight: createRunInFlight() });
    const admitAll: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, recordCall: () => undefined, assertUsageReported: () => undefined };
    const money: PreviewRunnerMoney = {
      buildCostEnvelopeSeam: () => (runId, phase, sharedWall) => guard.providerSeam({ runId, price, requireReportedUsage: true, phase, sharedWall }),
      buildStoryCostEnvelopeSeam: () => () => admitAll,
      providerPrices: new Map(TARGETS.map((target) => [target.providerRef, price]))
    };
    const run = await runFive("paths-early-reserve", { paths: 5, money });
    const runId = run.debate.runId;
    const answered = run.called.filter((call) => call.outcome === "OK");
    const mainAnswer = answered.filter((call) => /^(COMPOSER|POST_COMPOSE_R9):/u.test(call.key));
    expect(mainAnswer.length).toBeGreaterThan(0);
    const serveRows = await q(database.pool, `SELECT spend_phase FROM ledger.model_spend WHERE run_id=$1 AND spend_phase='SERVE'`, runId);
    expect(serveRows).toHaveLength(mainAnswer.length);
    // The debate's (BODY) attempts, counted as the attempt ceiling counts them, less the main answer's.
    const counted = await q(database.pool, `SELECT call_site_key FROM ledger.ledger_entry
      WHERE run_id = $1 AND action_kind = 'MODEL_CALL' AND outcome <> 'REFUSED'
        AND call_site_key NOT LIKE 'STORY:%' AND call_site_key NOT LIKE 'REPAIR:STRUCTURE:STORY:%'
        AND NOT evaluator.ledger_entry_is_authenticated_scope(ledger_entry_id)`, runId);
    const body = counted.map((row) => String(row.call_site_key)).filter((key) => !key.startsWith("COMPOSER:") && !key.startsWith("POST_COMPOSE_R9:"));
    const basis = parseCostEnvelopeBasis((await q(database.pool, `SELECT envelope_basis FROM core.run WHERE run_id=$1`, runId))[0]!.envelope_basis);
    expect(body.length).toBeLessThanOrEqual(attemptCeilingForPhase(basis, "BODY"));
    const outcomeCalls = answered.filter((call) => call.key.startsWith("PATH_OUTCOME:")).map((call) => call.key);
    expect(outcomeCalls.length).toBeGreaterThanOrEqual(10);
    for (const key of outcomeCalls) expect(body).toContain(key);
    // No main-answer call was refused for the run's attempts.
    expect(run.called.filter((call) => /^(COMPOSER|POST_COMPOSE_R9):/u.test(call.key) && call.outcome !== "OK")).toEqual([]);
    expect([...(await outcomesOf(runId)).keys()]).toEqual(["b1", "b2", "b3", "b4", "b5"]);
  }, 900_000);

  // Review of Task 54: the brief's "writer FAILED → one segment per outcome line on its root" had no test, and a fallback the sealed
  // persist refused would cost the whole debate its answer.
  it("the main answer's writer fails: each path's own line is served, in path order, on its root, and the debate still answers", async () => {
    // The gate does not serve the writer's model for the main answer (refused before anything is sent; no repair, no resend).
    const run = await runFive("paths-main-answer-failed", { question: "preview-paths-main-failed-5403",
      before: (request) => request.kind === "REPORT_ANSWER" ? { gateRefuses: "MODEL_NOT_ALLOWED" } : null });
    expect(run.result.kind).toBe("COMPLETED");
    expect(run.gates.requests.some((request) => request.kind === "REPORT_ANSWER")).toBe(true);
    const outcomes = new Map([...(await outcomesOf(run.debate.runId))].map(([pathId, outcome]) => [String(pathId), outcome] as const));
    expect([...outcomes.values()].map((outcome) => outcome.state)).toEqual(["READY", "READY", "READY"]);
    const answer = await new ServeRepository(database.pool).readAnswerProjection(run.result.answerId, { ownerRef: own().ownerRef, legacyAskerId: null });
    expect(answer!.composed_text.map((segment) => [segment.segment_id, segment.text, segment.load_bearing])).toEqual(
      ["b1", "b2", "b3"].map((pathId, at) => [`s${String(at + 1)}`, outcomes.get(pathId)!.text!.line, at === 0]));
    const trusts = ["b1", "b2", "b3"].map((pathId) => outcomes.get(pathId)?.trust ?? null);
    expect(answer!.verdict_state).toBe(verdictDerivationOfPaths(mainAnswerTrustWordOf(trusts)).label);
    // Each line rests on its own path's root: the band is read from the three roots the lines cite, one each.
    const roots = await q(database.pool, `SELECT path_id, root_node_id::text AS root_node_id FROM core.path_root WHERE run_id=$1 ORDER BY path_id`,
      run.debate.runId);
    expect(roots.map((row) => String(row.path_id))).toEqual(["b1", "b2", "b3"]);
    const basis = answer!.band_ceiling!.basis;
    expect(basis.LOOKED_UP + basis.RAN + basis.REASONING).toBe(roots.length);
  }, 900_000);

  // The main answer used to have no backup writer: a Haiku draft refused after every repair left the debate with its paths' own lines
  // while other companies stood unasked. A writer of a third company now writes it, by the rule every report and dig step has.
  it("the main answer's writer refused after every repair: a writer of a third company writes it on the rounds after Haiku's, GLM checks it, and it is served", async () => {
    const logged: Record<string, unknown>[] = [];
    const warn = console.warn.bind(console);
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      if (typeof args[0] === "string" && args[0].includes("\"STORY_BACKUP_USED\"")) logged.push(JSON.parse(args[0]) as Record<string, unknown>);
      else warn(...args);
    });
    const run = await runFive("paths-main-answer-backup-writer", { question: "preview-paths-main-backup-5404",
      before: (request) => request.kind === "REPORT_ANSWER" && request.model === HAIKU ? { content: "not a main answer" } : null });
    expect(run.result.kind).toBe("COMPLETED");
    const main = run.called.filter((call) => /^(COMPOSER|POST_COMPOSE_R9):/u.test(call.key)).map((call) => [call.key, call.actor, call.outcome]);
    // The backup: the cheapest member (the reviewed rows' prices, ties in panel order) of neither Haiku's company nor GLM's.
    const backupRef = cheapestFirst(PANEL_REFS.filter((ref) => ![HAIKU, GLM].includes(PREVIEW_PROVIDER_REF_MODELS[ref]!)),
      (ref) => PREVIEW_PROVIDER_REF_MODELS[ref])[0]!;
    // Haiku twice (its own call's second send), then that backup, on round 3.
    expect(main).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1", expect.stringMatching(/haiku/iu), "FAILED"],
      ["COMPOSER:SYNTHESIZER:INITIAL:1", expect.stringMatching(/haiku/iu), "FAILED"],
      ["COMPOSER:SYNTHESIZER:RETRY:3", backupRef, "OK"],
      ["POST_COMPOSE_R9:EVALUATOR:3", expect.stringMatching(/fixture-a|glm/iu), "OK"]]);
    expect(run.gates.requests.filter((request) => request.kind === "REPORT_ANSWER").map((request) => [request.model, request.answer]))
      .toEqual([[HAIKU, "OK"], [HAIKU, "OK"], [PREVIEW_PROVIDER_REF_MODELS[backupRef], "OK"]]);
    // Served as the backup wrote it: the main answer's segments, not one line per path.
    const outcomes = await outcomesOf(run.debate.runId);
    const answer = await new ServeRepository(database.pool).readAnswerProjection(run.result.answerId, { ownerRef: own().ownerRef, legacyAskerId: null });
    expect(answer!.composed_text.length).toBeGreaterThan(0);
    expect(answer!.composed_text.map((segment) => segment.text)).not.toEqual([...outcomes.values()].map((outcome) => outcome.text?.line));
    expect(answer!.serve_state).toBe("RECOMPOSED_ONCE");
    // What the team reads: the story's backup line, codes and refs only.
    expect(logged).toEqual([expect.objectContaining({ kind: "DEBATEAI_PATH_OUTCOME", event: "STORY_BACKUP_USED", runId: run.debate.runId,
      step: "INVESTIGATION_REPORT_ANSWER", signal: "UNUSABLE", backupModel: backupRef })]);
    // And on the Team page (0240): the AI problems read says a backup answered each of Haiku's refused sends, and the read of the
    // debate's calls marks the backup writer as a backup, not as the same AI again.
    const problems = (await database.pool.query<{ read: { latest: { run_id: string; site: string; ended: string }[] } }>(
      "SELECT ledger.read_ai_problems_v2(1) AS read")).rows[0]!.read.latest.filter((send) => send.run_id === run.debate.runId && send.site.startsWith("COMPOSER:"));
    expect(problems.map((send) => [send.site, send.ended])).toEqual([["COMPOSER:SYNTHESIZER:INITIAL:1", "BACKUP"], ["COMPOSER:SYNTHESIZER:INITIAL:1", "BACKUP"]]);
    const calls = (await database.pool.query<{ read: { rows: { site: string; model: string; second_send: boolean; backup: boolean }[] } }>(
      "SELECT ledger.read_debate_ai_calls_v3($1::uuid,NULL,false,true) AS read", [run.debate.runId])).rows[0]!.read.rows;
    expect(calls.filter((call) => call.site === "COMPOSER:SYNTHESIZER:RETRY:3")).toMatchObject([{ model: backupRef, second_send: false, backup: true }]);
  }, 900_000);

  /*
   * Task 54c (owner, 4 Nov, "Keep all three"): a path debate's story keeps v4's web quotes (W1-5) and its backup storyteller (R1d),
   * through the runner as main.ts composes it. The third feature, the charts and tables call, is proven on the writer
   * (tests/unit/story-paths-v5.test.ts) and, since Task 54d, through the runner too: the last case composes its story writer with
   * `charts`, as main.ts does; every other case composes it without, as it always has.
   */
  const systemOf = (request: GateRecord): string => wirePacket(stubChatBody(request.provider, request.body)).messages[0]!.content;
  const storyPointsOf = (request: GateRecord) => JSON.parse(materialOf(request).fields.find((field) => field.name === "points")?.content ?? "[]") as
    { ref: string; extract?: { id: string; quote: string; site: string } }[];

  it("Task 54c: a Plus path debate that read the web tells its story with each looked-up root's extract and the two source sentences; a Free one with neither", async () => {
    /** Each path's root answers as looked up, its locator the first extract of the packs it was shown (one of this debate's). */
    const cited: string[] = [];
    const lookedUp = (request: GateRequest): GateOverride | null => {
      if (request.kind !== "JUDGE" || !materialOf(request).contractId.startsWith("judge.path-root.")) return null;
      const sources = JSON.parse(materialOf(request).fields.find((field) => field.name === "sources")?.content ?? "[]") as { extracts?: { id: string }[] }[];
      const id = sources.flatMap((pack) => pack.extracts ?? [])[0]?.id;
      if (id === undefined) return null;
      cited.push(id);
      const statement = `The pier queues fell by a third, reading ${String(cited.length)}.`;
      return { content: JSON.stringify({ ...(JSON.parse(stubJudgement(statement)) as object), way_of_knowing: "LOOKED_UP", locator: id }) };
    };
    const paid = await runPathsDebate(harness, database.pool, { label: "paths-story-web", owner: own(), web: { webPlan: "PLUS", planSearch: true },
      before: lookedUp });
    expect(cited.length).toBeGreaterThan(0);
    const tellers = paid.gates.requests.filter((request) => request.kind === "STORY_PATHS" && request.answer === "OK");
    expect(tellers.length).toBeGreaterThan(0);
    for (const teller of tellers) {
      const quoted = storyPointsOf(teller).filter((point) => point.extract !== undefined);
      expect(quoted.length).toBeGreaterThan(0);
      for (const point of quoted) expect(cited).toContain(point.extract!.id);
      expect(systemOf(teller)).toContain(WEB_WRITER_SENTENCES);
    }
    const checks = paid.gates.requests.filter((request) => request.kind === "STORY_PATHS_CHECK" && request.answer === "OK");
    expect(checks.length).toBeGreaterThan(0);
    for (const check of checks) expect(systemOf(check)).not.toContain(WEB_WRITER_SENTENCES);
    const story = await new StoryRepository(database.pool).readForAnswer({ answerId: paid.result.answerId, answerVersion: null,
      ownership: { ownerRef: own().ownerRef } });
    expect(story?.outcome).toBe("READY");
    // Free: no web search, so no point carries an extract and nothing tells the storyteller to cite one.
    const free = await runPathsDebate(harness, database.pool, { label: "paths-story-free", owner: own(), plan: "free",
      web: { webPlan: "FREE", planSearch: true }, before: lookedUp });
    const freeTellers = free.gates.requests.filter((request) => request.kind === "STORY_PATHS" && request.answer === "OK");
    expect(freeTellers.length).toBeGreaterThan(0);
    for (const teller of freeTellers) {
      expect(storyPointsOf(teller).filter((point) => point.extract !== undefined)).toEqual([]);
      expect(systemOf(teller)).not.toContain(WEB_WRITER_SENTENCES);
    }
  }, 900_000);

  it("Task 54c: Haiku's path story that cannot be reached goes to one backup storyteller of another company, which writes it on STORY:STORYTELLER:3, under the line", async () => {
    // The gate cannot reach Haiku's vendor for the story (unbilled, nothing sent): the first storyteller cannot be reached. (Task 54c
    // chose this signal because the gate stand-in could not read a cache-split story's repair packet; it can since Task 54d.)
    const run = await runFive("paths-story-backup", { question: "preview-paths-story-backup-5404",
      before: (request) => request.kind === "STORY_PATHS" && request.model === HAIKU ? { gateRefuses: "PROVIDER_NOT_REACHED" } : null });
    const tellers = run.gates.requests.filter((request) => request.kind === "STORY_PATHS");
    expect(tellers.filter((request) => request.model === HAIKU).length).toBeGreaterThan(0);
    const backups = tellers.filter((request) => request.model !== HAIKU && request.answer === "OK");
    expect(backups.length).toBeGreaterThan(0);
    for (const request of backups) expect([HAIKU, GLM]).not.toContain(request.model);
    expect(run.called.filter((call) => call.key === "STORY:STORYTELLER:3" && call.outcome === "OK").map((call) => call.actor))
      .toEqual([expect.not.stringMatching(/haiku|glm|fixture-a/iu)]);
    for (const request of [...tellers, ...run.gates.requests.filter((entry) => entry.kind === "STORY_PATHS_CHECK")]) {
      expect(bodyBytes(request)).toBeLessThanOrEqual(LINE);
    }
    const story = await new StoryRepository(database.pool).readForAnswer({ answerId: run.result.answerId, answerVersion: null,
      ownership: { ownerRef: own().ownerRef } });
    expect(story).toMatchObject({ outcome: "READY", backup: { code: STORY_BACKUP_USED, signal: "UNREACHABLE" } });
    expect(story!.backup!.firstModel).toMatch(/haiku/iu);
    expect(story!.storytellerLineage!.provider_ref).not.toMatch(/haiku|glm|fixture-a/iu);
    expect((story?.body as { short?: { paths?: { position_ref: string }[] } } | null | undefined)?.short?.paths?.map((path) => path.position_ref))
      .toEqual(["b1", "b2", "b3"]);
  }, 900_000);

  it("Task 54d: a path run composed with charts, whose roots' figures compare across paths, stores its charts and tables as v4 stores them, through the runner", async () => {
    /** What building the line each path's way would cost, and how many riders it would carry. */
    const FIGURES = new Map([["T1", { cost: 120, riders: "9,000 riders" }], ["T2", { cost: 95, riders: "7,500 riders" }],
      ["T3", { cost: 80, riders: "6,000 riders" }]]);
    const TITLES = [...FIGURES.keys()];
    const claimOf = (title: string): string =>
      `Building the line this way would cost ${String(FIGURES.get(title)!.cost)} million euros and carry ${FIGURES.get(title)!.riders} a day.`;
    const listOf = <T>(request: GateRequest, name: string): T[] => JSON.parse(materialOf(request).fields.find((field) => field.name === name)?.content ?? "[]") as T[];
    const figures = (request: GateRequest, chat: string): GateOverride | null => {
      // Each path's root states its figures.
      if (request.kind === "JUDGE" && materialOf(request).contractId.startsWith("judge.path-root.")) {
        return { content: stubJudgement(claimOf(materialOf(request).fields.find((field) => field.name === "path_title")!.content)) };
      }
      // The story's first reason rests on the three roots (the stand-in's own story, its other paragraphs as they are).
      if (request.kind === "STORY_PATHS") {
        const story = JSON.parse(laterStepContent("STORY_PATHS", chat, "en")) as { why: { reasons: { node_refs: string[] }[] } };
        const roots = new Set(TITLES.map(claimOf));
        story.why.reasons[0]!.node_refs = listOf<{ ref: string; text: string }>(request, "points").filter((point) => roots.has(point.text)).map((point) => point.ref);
        return { content: JSON.stringify(story) };
      }
      // One bar chart of the cost after that reason, and one table comparing cost and riders, every figure copied from its root's claim.
      if (request.kind === "STORY_CHARTS") {
        const positions = listOf<{ id: string; claim: string }>(request, "positions");
        const refOf = (title: string): string | undefined => positions.find((position) => position.claim === claimOf(title))?.id;
        return { content: JSON.stringify({ question_form: "best-way",
          charts: [{ after: "why.1", kind: "bar", title: "Cost to build each way", x: null, y: { label: "Cost (million euros)", source: "figure", log: false },
            items: TITLES.map((title) => ({ label: `The ${title} way`, node_ref: refOf(title), x: null,
              y: { value: FIGURES.get(title)!.cost, text: `${String(FIGURES.get(title)!.cost)} million` } })) }],
          tables: [{ after: "long.1.1", kind: "compare", title: "What each way costs and carries", columns: ["Cost to build", "Riders a day"],
            rows: TITLES.map((title) => ({ label: `The ${title} way`, cells: [{ text: `${String(FIGURES.get(title)!.cost)} million euros`, node_ref: refOf(title) },
              { text: FIGURES.get(title)!.riders, node_ref: refOf(title) }] })) }] }) };
      }
      return null;
    };
    // Composed as runPathsDebate composes it (its defaults: Plus, three paths, four companies, no web), with the story writer's charts on.
    const { debate } = await admittedPathsRun(harness, database.pool, { label: "paths-story-charts", owner: own(), pin: HAIKU_TELLS });
    const scripted = scriptedShapeAnswers(debate.question);
    const gates = await harness.startGates({}, undefined, (request, chat) => figures(request, chat) ?? scripted(request, chat));
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY,
      debateShape: { mapContractHash: mapPromptContractHash() }, engine: { engineContractHash: engineContractHash() }, charts: true });
    const result = await harness.completedRun(composed, debate, gates);
    // The chart call went out through the gate, after the story, to the maker that wrote the served draft (Haiku, pinned), and it read
    // each path's root as a position.
    const charts = gates.requests.filter((request) => request.kind === "STORY_CHARTS");
    expect(charts.map((request) => [request.model, request.answer])).toEqual([[HAIKU, "OK"]]);
    expect(listOf<{ claim: string }>(charts[0]!, "positions").map((position) => position.claim).sort()).toEqual(TITLES.map(claimOf).sort());
    expect((await harness.modelCalls(debate.runId)).filter((call) => call.call_site_key === STORY_CHARTS_CALL_SITE_KEY).map((call) => call.outcome))
      .toEqual(["OK"]);
    // Stored with the roots' node ids, b1's first, as v4 stores them; a path run ranks no path, so code adds no ranking table.
    const roots = (await q(database.pool, `SELECT root_node_id::text AS id FROM core.path_root WHERE run_id=$1 ORDER BY root_index`, debate.runId))
      .map((row) => String(row.id));
    expect(roots).toHaveLength(3);
    const story = await new StoryRepository(database.pool).readForAnswer({ answerId: result.answerId, answerVersion: null,
      ownership: { ownerRef: own().ownerRef } });
    expect(story?.outcome).toBe("READY");
    expect(story?.charts?.map((chart) => [chart.after, chart.kind, chart.title, chart.items.map((item) => [item.label, item.node_ref, item.y])])).toEqual([
      ["why.1", "bar", "Cost to build each way", TITLES.map((title, at) => [`The ${title} way`, roots[at],
        { value: FIGURES.get(title)!.cost, text: `${String(FIGURES.get(title)!.cost)} million` }])]]);
    expect(story?.tables).toEqual([{ after: "long.1.1", kind: "compare", title: "What each way costs and carries", columns: ["Cost to build", "Riders a day"],
      rows: TITLES.map((title, at) => ({ label: `The ${title} way`, cells: [{ text: `${String(FIGURES.get(title)!.cost)} million euros`, node_ref: roots[at] },
        { text: FIGURES.get(title)!.riders, node_ref: roots[at] }] })) }]);
  }, 900_000);
});

/*
 * Intent first, part 3a, Task 2 (plan decisions 1 and 3): THE RESULT IS BUILT AND STORED ONCE. A debate whose person asked for a usable
 * thing (an answer with `result`, a brief) ends with one sealed core.path_result row, built by one RESULT:BUILD call in the paths' serve
 * step before the main answer; a copy of the same run that claims it again reads the build back from the record and never buys it
 * twice; a judgement debate has no row and makes no RESULT: call; a copy whose arguing failed makes none and stores none.
 */
describe("the result a debate hands over (intent first, part 3a, Task 2)", () => {
  const RESULT_LINES: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake",
    result: true, brief: "A full panettone recipe with amounts, steps and times." }] }) as PurposeLines;
  const resultRows = (runId: string) => q(database.pool, `SELECT run_id FROM core.path_result_part WHERE run_id=$1 AND part LIKE 'endgame:%'`, runId);
  const resultCalls = (runId: string) => q(database.pool, `SELECT call_site_key, outcome FROM ledger.ledger_entry WHERE run_id=$1
    AND action_kind='MODEL_CALL' AND call_site_key LIKE 'RESULT:%' ORDER BY sequence`, runId);
  const resultRequests = (requests: readonly GateRecord[]) => requests.filter((request) => request.kind.startsWith("RESULT_"));
  /** Task 5: each call of the answer, its check, the story and its check: its kind, its contract and its `result` field (null: none). */
  const toldOf = (requests: readonly GateRecord[]) => requests
    .filter((request) => ["REPORT_ANSWER", "REPORT_ANSWER_CHECK", "STORY_PATHS", "STORY_PATHS_CHECK"].includes(request.kind))
    .map((request) => { const frame = materialOf(request);
      return [request.kind, frame.contractId, frame.fields.find((entry) => entry.name === "result")?.content ?? null] as const; });

  it("a result debate ends with one sealed result row, built by one RESULT:BUILD call before the main answer", async () => {
    // Decision 7, by behaviour: the person's brief says "6"; the build writes one line with that amount and one with an amount that is
    // nowhere in the debate's material, so the stored row lists exactly the second line.
    const brief = "A full panettone recipe for 6 people with amounts, steps and times.";
    const purposeLines = Object.freeze({ answers: [{ ...RESULT_LINES.answers![0]!, brief }] }) as PurposeLines;
    const ARGUED = "Serves 6";
    const UNARGUED = "Flour: 7319 g";
    const options: PathsDebateOptions = { label: "paths-result-built", owner: own(), endGameAttackers: 0, purposeLines,
      before: (request) => request.kind !== "RESULT_BUILD" ? null : { content: JSON.stringify({
        parts: [{ heading: null, lines: [ARGUED, UNARGUED] }], not_argued: [], still_argued: [], rests_on: [] }) } };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    // Task 6: a debate whose receipt holds no tester (end_game_attackers 0) asks none: the build alone. (Final review B-I1: a receipt with no
    // result members at all is no result debate: below.)
    expect(resultRequests(gates.requests).map((request) => [request.kind, request.answer])).toEqual([["RESULT_BUILD", "OK"]]);
    expect(await resultCalls(debate.runId)).toEqual([{ call_site_key: "RESULT:BUILD", outcome: "OK" }]);
    const built = gates.requests.findIndex((request) => request.kind === "RESULT_BUILD");
    expect(built).toBeLessThan(gates.requests.findIndex((request) => request.kind === "REPORT_ANSWER"));
    expect(await resultRows(debate.runId)).toHaveLength(1);
    // The row opens under the run's own key to the result the build wrote, no page given, with the one line whose amount nobody argued.
    const stored = await new PostgresPathResultsRepository(database.pool).readPathResult(debate.runId);
    expect(stored).toMatchObject({ still_argued: [], not_argued: [], testing_changed: null, builds_on: null, harm: false });
    expect(stored!.parts).toEqual([{ heading: null, lines: [ARGUED, UNARGUED] }]);
    expect(stored!.unargued_amount_lines).toEqual([UNARGUED]);
    // Task 5: the main answer, its check and the story are told of it (their variants, the result's text in one field); the story's
    // check stays story.paths-check.v6, reading the same shared fields.
    expect(toldOf(gates.requests)).toEqual([
      ["REPORT_ANSWER", "report.answer.result.v1", debateResultText(stored!)], ["REPORT_ANSWER_CHECK", "report.answer-check.result.v1", debateResultText(stored!)],
      ["STORY_PATHS", "story.paths.result.v1", debateResultText(stored!)], ["STORY_PATHS_CHECK", "story.paths-check.v6", debateResultText(stored!)]]);
  }, 900_000);

  /** The check's repair as a test scripts it: its parts, and what testing changed. */
  const REPAIRED_PARTS = Object.freeze([{ heading: "Dough", lines: ["Flour: 500 g", "Butter: 180 g"] },
    { heading: "Bake", lines: ["Bake at 170 °C for 50 minutes."] }]);
  const REPAIRED_CHANGED = "The recipe now says how hot the oven is and for how long.";
  const repairedReply = (): GateOverride => ({ content: JSON.stringify({ parts: REPAIRED_PARTS, not_argued: [], still_argued: [], rests_on: [],
    testing_changed: REPAIRED_CHANGED }) });

  it("Task 5: the answer's check names the part result: one repair at RESULT:REPAIR:2, no second writer call, the repaired result stored and told", async () => {
    const PROBLEM = "The recipe never says how hot the oven should be, so the person cannot bake it as it stands.";
    const options: PathsDebateOptions = { label: "paths-result-repaired", owner: own(), endGameAttackers: 0, purposeLines: RESULT_LINES,
      before: (request) => request.kind === "RESULT_REPAIR" ? repairedReply() : request.kind !== "REPORT_ANSWER_CHECK" ? null
        : { content: JSON.stringify({ satisfied: false, problem: PROBLEM, part: "result" }) } };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    expect(resultRequests(gates.requests).map((request) => [request.kind, request.answer])).toEqual([["RESULT_BUILD", "OK"], ["RESULT_REPAIR", "OK"]]);
    expect(await resultCalls(debate.runId)).toEqual([{ call_site_key: "RESULT:BUILD", outcome: "OK" }, { call_site_key: "RESULT:REPAIR:2", outcome: "OK" }]);
    // The answer stands as written: one writer call and one check on a paid plan's two rounds.
    expect(gates.requests.filter((request) => request.kind === "REPORT_ANSWER")).toHaveLength(1);
    expect(gates.requests.filter((request) => request.kind === "REPORT_ANSWER_CHECK")).toHaveLength(1);
    const repair = materialOf(gates.requests.find((request) => request.kind === "RESULT_REPAIR")!);
    expect(repair.contractId).toBe("result.repair.v1");
    expect(JSON.parse(repair.fields.find((entry) => entry.name === "findings")!.content)).toEqual([{ found: PROBLEM, why: null, fix: null }]);
    // The repaired result is the one stored (with what testing changed) and the one the story is told.
    const stored = await new PostgresPathResultsRepository(database.pool).readPathResult(debate.runId);
    // Fix round 1: the stored parts are the repair's own, and what testing changed is its sentence.
    expect(stored!.parts).toEqual(REPAIRED_PARTS);
    expect(stored!.testing_changed).toBe(REPAIRED_CHANGED);
    expect(await resultRows(debate.runId)).toHaveLength(1);
    expect(toldOf(gates.requests).filter(([kind]) => kind === "STORY_PATHS")).toEqual([["STORY_PATHS", "story.paths.result.v1", debateResultText(stored!)]]);
  }, 900_000);

  it("Task 5 fix round 1: paid, the check objects to the segments, then to the result: two writer rounds, one repair, the repaired result stored", async () => {
    let checks = 0;
    const options: PathsDebateOptions = { label: "paths-result-round-two", owner: own(), endGameAttackers: 0, purposeLines: RESULT_LINES,
      before: (request) => {
        if (request.kind === "RESULT_REPAIR") return repairedReply();
        if (request.kind !== "REPORT_ANSWER_CHECK") return null;
        checks += 1;
        return { content: JSON.stringify(checks === 1 ? { satisfied: false, problem: "It leaves out that the second path is still open.", part: "segments" }
          : { satisfied: false, problem: "The recipe never says how hot the oven should be.", part: "result" }) };
      } };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    expect(gates.requests.filter((request) => request.kind === "REPORT_ANSWER")).toHaveLength(2);
    expect(gates.requests.filter((request) => request.kind === "REPORT_ANSWER_CHECK")).toHaveLength(2);
    expect(await resultCalls(debate.runId)).toEqual([{ call_site_key: "RESULT:BUILD", outcome: "OK" }, { call_site_key: "RESULT:REPAIR:2", outcome: "OK" }]);
    const stored = await new PostgresPathResultsRepository(database.pool).readPathResult(debate.runId);
    expect(stored!.parts).toEqual(REPAIRED_PARTS);
  }, 900_000);

  it("Task 5 fix round 1: a copy lost after the repair answered and before the row: the next copy replays the repair, buys nothing twice, stores it", async () => {
    const options: PathsDebateOptions = { label: "paths-result-repair-second-copy", owner: own(), endGameAttackers: 0, purposeLines: RESULT_LINES,
      before: (request) => request.kind === "RESULT_REPAIR" ? repairedReply() : request.kind !== "REPORT_ANSWER_CHECK" ? null
        : { content: JSON.stringify({ satisfied: false, problem: "The recipe never says how hot the oven should be.", part: "result" }) } };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    // The first copy loses its claim at the row's write, right after the repair answered: the stop ends the copy, nothing is stored.
    const losing: PathResultsStore = new (class extends PostgresPathResultsRepository {
      override async recordPathResult(): ReturnType<PathResultsStore["recordPathResult"]> {
        throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
      }
    })(database.pool);
    const lost = await composedPathsRunner(harness, debate, { ...options, pathResults: losing });
    const ended = await lost.composed.runner.executeWorkItem(debate.workItemId).then((result) => result, (error: unknown) => error);
    expect(ended, "the copy was lost").toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    expect(resultRequests(lost.gates.requests).map((request) => [request.kind, request.answer])).toEqual([["RESULT_BUILD", "OK"], ["RESULT_REPAIR", "OK"]]);
    expect(await resultRows(debate.runId)).toEqual([]);
    await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`,
      [debate.workItemId]);
    const next = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(next.composed, debate, next.gates)).kind).toBe("COMPLETED");
    expect(resultRequests(next.gates.requests)).toEqual([]);
    expect(await resultCalls(debate.runId)).toEqual([{ call_site_key: "RESULT:BUILD", outcome: "OK" }, { call_site_key: "RESULT:REPAIR:2", outcome: "OK" }]);
    expect(await resultRows(debate.runId)).toHaveLength(1);
    const stored = await new PostgresPathResultsRepository(database.pool).readPathResult(debate.runId);
    expect(stored!.parts).toEqual(REPAIRED_PARTS);
    expect(stored!.testing_changed).toBe(REPAIRED_CHANGED);
  }, 900_000);

  /*
   * Task 6 (plan decision 3): on a paid plan the receipt's testers, AIs of other companies, test the built result before the main answer;
   * with a finding the builder repairs it once at RESULT:REPAIR:1; the stored row holds the repaired parts and what testing changed.
   */
  const BUILT_PARTS = Object.freeze([{ heading: "Dough", lines: ["Flour: 500 g", "Butter: 180 g"] }]);
  const builtReply = (): GateOverride => ({ content: JSON.stringify({ parts: BUILT_PARTS, not_argued: [], still_argued: [], rests_on: [] }) });
  const testerFinding = (model: string) => ({ found: `The oven heat is missing (${model}).`, why: "The person cannot bake it as it stands.",
    fix: "Bake at 170 °C for 50 minutes." });
  const testerReply = (request: GateRequest): GateOverride => ({ content: JSON.stringify(testerFinding(request.model)) });
  const ledgerKeys = async (runId: string) => (await resultCalls(runId)).map((row) => `${String(row.call_site_key)} ${String(row.outcome)}`).sort();
  const storedResult = (runId: string) => new PostgresPathResultsRepository(database.pool).readPathResult(runId);

  it("Task 6: Plus, two testers on the receipt: two of other companies test the result, one repair at RESULT:REPAIR:1 with both findings, its result stored and told", async () => {
    const options: PathsDebateOptions = { label: "paths-result-tested", owner: own(), purposeLines: RESULT_LINES, endGameAttackers: 2,
      before: (request) => request.kind === "RESULT_BUILD" ? builtReply() : request.kind === "RESULT_TEST" ? testerReply(request)
        : request.kind === "RESULT_REPAIR" ? repairedReply() : null };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    const tests = gates.requests.filter((request) => request.kind === "RESULT_TEST");
    expect(tests).toHaveLength(2);
    // Two companies, neither the builder's (the main answer's writer builds the result; each model here is its own company).
    const builder = gates.requests.find((request) => request.kind === "RESULT_BUILD")!.model;
    expect(builder).toBe(gates.requests.find((request) => request.kind === "REPORT_ANSWER")!.model);
    expect(new Set(tests.map((request) => request.model)).size).toBe(2);
    expect(tests.map((request) => request.model)).not.toContain(builder);
    for (const request of tests) {
      const frame = materialOf(request);
      expect(frame.contractId).toBe("result.test.v1");
      // The run's own reader and locked-language fields close it, as every step's material.
      expect(frame.fields.map((entry) => entry.name).slice(0, 3)).toEqual(["question", "wanted", "result"]);
      expect(frame.fields.slice(3).every((entry) => entry.name === "reader" || entry.name === "question_language")).toBe(true);
      expect(frame.fields.find((entry) => entry.name === "result")!.content)
        .toBe(debateResultText({ parts: [...BUILT_PARTS], still_argued: [], not_argued: [], testing_changed: null, unargued_amount_lines: [], builds_on: null, harm: false }));
    }
    expect(await ledgerKeys(debate.runId)).toEqual(["RESULT:BUILD OK", "RESULT:REPAIR:1 OK", "RESULT:TEST:1 OK", "RESULT:TEST:2 OK"]);
    const repairs = gates.requests.filter((request) => request.kind === "RESULT_REPAIR");
    expect(repairs).toHaveLength(1);
    expect(repairs[0]!.model).toBe(builder);
    expect(JSON.parse(materialOf(repairs[0]!).fields.find((entry) => entry.name === "findings")!.content))
      .toEqual(expect.arrayContaining(tests.map((request) => testerFinding(request.model))));
    expect(JSON.parse(materialOf(repairs[0]!).fields.find((entry) => entry.name === "findings")!.content)).toHaveLength(2);
    // The testers and the repair come before the main answer, which is told the repaired result; the row holds it.
    const writerAt = gates.requests.findIndex((request) => request.kind === "REPORT_ANSWER");
    expect(gates.requests.findIndex((request) => request.kind === "RESULT_REPAIR")).toBeLessThan(writerAt);
    const stored = await storedResult(debate.runId);
    expect(stored!.parts).toEqual(REPAIRED_PARTS);
    expect(stored!.testing_changed).toBe(REPAIRED_CHANGED);
    expect(toldOf(gates.requests).filter(([kind]) => kind === "REPORT_ANSWER")).toEqual([["REPORT_ANSWER", "report.answer.result.v1", debateResultText(stored!)]]);
  }, 900_000);

  it("Task 6: the receipt's count is the testers' count: one on the receipt of a Plus debate (whose plan starts at two) asks one", async () => {
    const options: PathsDebateOptions = { label: "paths-result-one-tester", owner: own(), purposeLines: RESULT_LINES, endGameAttackers: 1,
      before: (request) => request.kind === "RESULT_TEST" ? testerReply(request) : request.kind === "RESULT_REPAIR" ? repairedReply() : null };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    expect(gates.requests.filter((request) => request.kind === "RESULT_TEST")).toHaveLength(1);
    expect(await ledgerKeys(debate.runId)).toEqual(["RESULT:BUILD OK", "RESULT:REPAIR:1 OK", "RESULT:TEST:1 OK"]);
  }, 900_000);

  it("Task 6: one tester refused after its repair gives no finding: the repair gets the other's one finding", async () => {
    let refusedModel: string | null = null;
    const options: PathsDebateOptions = { label: "paths-result-one-refused", owner: own(), purposeLines: RESULT_LINES, endGameAttackers: 2,
      before: (request) => {
        if (request.kind === "RESULT_REPAIR") return repairedReply();
        if (request.kind !== "RESULT_TEST") return null;
        refusedModel ??= request.model;
        return request.model === refusedModel ? { content: "not a finding" } : testerReply(request);
      } };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    const kept = gates.requests.find((request) => request.kind === "RESULT_TEST" && request.model !== refusedModel)!;
    const repair = gates.requests.find((request) => request.kind === "RESULT_REPAIR")!;
    expect(JSON.parse(materialOf(repair).fields.find((entry) => entry.name === "findings")!.content)).toEqual([testerFinding(kept.model)]);
    expect((await storedResult(debate.runId))!.parts).toEqual(REPAIRED_PARTS);
  }, 900_000);

  it("Task 6: every tester refused: no RESULT:REPAIR:1, the built result stored as built", async () => {
    const options: PathsDebateOptions = { label: "paths-result-all-refused", owner: own(), purposeLines: RESULT_LINES, endGameAttackers: 2,
      before: (request) => request.kind === "RESULT_BUILD" ? builtReply() : request.kind === "RESULT_TEST" ? { content: "not a finding" } : null };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    expect(gates.requests.filter((request) => request.kind === "RESULT_TEST").length).toBeGreaterThanOrEqual(2);
    expect(gates.requests.filter((request) => request.kind === "RESULT_REPAIR")).toEqual([]);
    expect((await ledgerKeys(debate.runId)).filter((key) => key.startsWith("RESULT:REPAIR"))).toEqual([]);
    const stored = await storedResult(debate.runId);
    expect(stored!.parts).toEqual(BUILT_PARTS);
    expect(stored!.testing_changed).toBeNull();
  }, 900_000);

  it("Task 6: the testers' repair refused: the built result stored, with no testing_changed", async () => {
    const options: PathsDebateOptions = { label: "paths-result-repair-refused", owner: own(), purposeLines: RESULT_LINES, endGameAttackers: 2,
      before: (request) => request.kind === "RESULT_BUILD" ? builtReply() : request.kind === "RESULT_TEST" ? testerReply(request)
        : request.kind === "RESULT_REPAIR" ? { content: "not a result" } : null };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    expect(gates.requests.filter((request) => request.kind === "RESULT_REPAIR").length).toBeGreaterThanOrEqual(1);
    const stored = await storedResult(debate.runId);
    expect(stored!.parts).toEqual(BUILT_PARTS);
    expect(stored!.testing_changed).toBeNull();
    expect(await resultRows(debate.runId)).toHaveLength(1);
  }, 900_000);

  it("Task 6, decision 11: the testers' repair and then the check's: what testing changed is the first's sentence then the second's", async () => {
    const FIRST = "The recipe now says how hot the oven is.";
    const SECOND = "The second rise now has its time.";
    let repairs = 0;
    const options: PathsDebateOptions = { label: "paths-result-two-repairs", owner: own(), purposeLines: RESULT_LINES, endGameAttackers: 2,
      before: (request) => {
        if (request.kind === "RESULT_TEST") return testerReply(request);
        if (request.kind === "RESULT_REPAIR") {
          repairs += 1;
          return { content: JSON.stringify({ parts: REPAIRED_PARTS, not_argued: [], still_argued: [], rests_on: [], testing_changed: repairs === 1 ? FIRST : SECOND }) };
        }
        return request.kind !== "REPORT_ANSWER_CHECK" ? null
          : { content: JSON.stringify({ satisfied: false, problem: "The second rise has no time.", part: "result" }) };
      } };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    expect(await ledgerKeys(debate.runId)).toEqual(["RESULT:BUILD OK", "RESULT:REPAIR:1 OK", "RESULT:REPAIR:2 OK", "RESULT:TEST:1 OK", "RESULT:TEST:2 OK"]);
    expect((await storedResult(debate.runId))!.testing_changed).toBe(`${FIRST} ${SECOND}`);
  }, 900_000);

  it("Task 6: a copy lost after the testers and their repair answered, before the row: the next copy replays them all, buys nothing twice", async () => {
    const options: PathsDebateOptions = { label: "paths-result-tested-second-copy", owner: own(), purposeLines: RESULT_LINES, endGameAttackers: 2,
      before: (request) => request.kind === "RESULT_TEST" ? testerReply(request) : request.kind === "RESULT_REPAIR" ? repairedReply() : null };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const losing: PathResultsStore = new (class extends PostgresPathResultsRepository {
      override async recordPathResult(): ReturnType<PathResultsStore["recordPathResult"]> {
        throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
      }
    })(database.pool);
    const lost = await composedPathsRunner(harness, debate, { ...options, pathResults: losing });
    const ended = await lost.composed.runner.executeWorkItem(debate.workItemId).then((result) => result, (error: unknown) => error);
    expect(ended, "the copy was lost").toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    expect(resultRequests(lost.gates.requests).map((request) => request.kind).sort()).toEqual(["RESULT_BUILD", "RESULT_REPAIR", "RESULT_TEST", "RESULT_TEST"]);
    expect(await resultRows(debate.runId)).toEqual([]);
    await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`,
      [debate.workItemId]);
    const next = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(next.composed, debate, next.gates)).kind).toBe("COMPLETED");
    expect(resultRequests(next.gates.requests)).toEqual([]);
    expect(await ledgerKeys(debate.runId)).toEqual(["RESULT:BUILD OK", "RESULT:REPAIR:1 OK", "RESULT:TEST:1 OK", "RESULT:TEST:2 OK"]);
    expect((await storedResult(debate.runId))!.parts).toEqual(REPAIRED_PARTS);
  }, 900_000);

  it("Task 6 fix round 1: seat 1 refused, seat 2 answered, the copy lost before the row: the next copy asks only seat 1's AI at RESULT:TEST:1 and replays seat 2", async () => {
    // Seat 1 of the first copy: the cheapest member of another company than the builder's (each model is its own company). The builder is
    // the run's answer writer, so the roles are pinned (Qwen writes): unpinned, admission picks them from the question, and seat 1 would be
    // a different AI in some runs.
    const order = cheapestFirst(PANEL_REFS.filter((ref) => ref !== HAIKU_TELLS.answerWriter.providerRef), (ref) => PREVIEW_PROVIDER_REF_MODELS[ref]);
    const seatOne = order[0]!;
    const seatOneModel = PREVIEW_PROVIDER_REF_MODELS[seatOne]!;
    let copy = 1;
    const options: PathsDebateOptions = { label: "paths-result-tester-seats", owner: own(), purposeLines: RESULT_LINES, endGameAttackers: 2, pin: HAIKU_TELLS,
      before: (request) => {
        if (request.kind === "RESULT_REPAIR") return repairedReply();
        if (request.kind !== "RESULT_TEST") return null;
        return copy === 1 && request.model === seatOneModel ? { content: "not a finding" } : testerReply(request);
      } };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const losing: PathResultsStore = new (class extends PostgresPathResultsRepository {
      override async recordPathResult(): ReturnType<PathResultsStore["recordPathResult"]> {
        throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
      }
    })(database.pool);
    const lost = await composedPathsRunner(harness, debate, { ...options, pathResults: losing });
    const ended = await lost.composed.runner.executeWorkItem(debate.workItemId).then((result) => result, (error: unknown) => error);
    expect(ended, "the copy was lost").toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    const testRows = async () => (await harness.modelCalls(debate.runId)).filter((call) => call.call_site_key.startsWith("RESULT:TEST:"));
    // The first copy: seat 1 (the cheapest other company) refused at RESULT:TEST:1, seat 2 answered at RESULT:TEST:2.
    const first = await testRows();
    expect(first.filter((call) => call.call_site_key === "RESULT:TEST:1").every((call) => call.actor_ref === seatOne && call.outcome !== "OK")).toBe(true);
    const seatTwo = first.find((call) => call.call_site_key === "RESULT:TEST:2")!;
    expect(seatTwo).toMatchObject({ outcome: "OK" });
    expect(seatTwo.actor_ref).not.toBe(seatOne);
    expect(await resultRows(debate.runId)).toEqual([]);
    await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`,
      [debate.workItemId]);
    copy = 2;
    const next = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(next.composed, debate, next.gates)).kind).toBe("COMPLETED");
    // The second copy asks only seat 1's AI, at seat 1's key; seat 2's answer comes back from the record and is never bought again.
    expect(next.gates.requests.filter((request) => request.kind === "RESULT_TEST").map((request) => request.model)).toEqual([seatOneModel]);
    const second = await testRows();
    expect(second.filter((call) => call.call_site_key === "RESULT:TEST:2")).toEqual([seatTwo]);
    expect(second.filter((call) => call.call_site_key === "RESULT:TEST:1" && call.outcome === "OK").map((call) => call.actor_ref)).toEqual([seatOne]);
    expect(second.filter((call) => call.outcome === "OK")).toHaveLength(2);
    // The repair's findings in seat order: seat 1's, then seat 2's.
    const repair = next.gates.requests.find((request) => request.kind === "RESULT_REPAIR")!;
    expect(JSON.parse(materialOf(repair).fields.find((entry) => entry.name === "findings")!.content))
      .toEqual([testerFinding(seatOneModel), testerFinding(PREVIEW_PROVIDER_REF_MODELS[seatTwo.actor_ref]!)]);
    expect((await storedResult(debate.runId))!.parts).toEqual(REPAIRED_PARTS);
  }, 900_000);

  it("Task 5: a result read back from its row is final: the check's objection to it asks no repair, and the row stays", async () => {
    const STORED: DebateResult = Object.freeze({ parts: [{ heading: "Dough", lines: ["Flour and butter, folded in three stages."] }], still_argued: [],
      not_argued: [], testing_changed: null, unargued_amount_lines: [], builds_on: null, harm: false });
    // Task 6: with testers on the receipt too: a result read back from its row asks no tester and no repair.
    const options: PathsDebateOptions = { label: "paths-result-stored-final", owner: own(), purposeLines: RESULT_LINES, endGameAttackers: 2,
      before: (request) => request.kind !== "REPORT_ANSWER_CHECK" ? null
        : { content: JSON.stringify({ satisfied: false, problem: "The recipe never says how hot the oven should be.", part: "result" }) } };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const repository = new PostgresPathResultsRepository(database.pool);
    expect(await repository.recordPathResult({ runId: debate.runId, result: STORED })).toBe("RECORDED");
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    expect(resultRequests(gates.requests)).toEqual([]);
    expect(await resultCalls(debate.runId)).toEqual([]);
    expect(await repository.readPathResult(debate.runId)).toEqual(STORED);
    // The answer and the story are still told of it.
    expect(toldOf(gates.requests).map(([kind, contract]) => [kind, contract])).toEqual([["REPORT_ANSWER", "report.answer.result.v1"],
      ["REPORT_ANSWER_CHECK", "report.answer-check.result.v1"], ["STORY_PATHS", "story.paths.result.v1"], ["STORY_PATHS_CHECK", "story.paths-check.v6"]]);
  }, 900_000);

  it("Task 5: a build that is refused leaves no row, and the answer, its check and the story ask today's contracts with no result", async () => {
    const options: PathsDebateOptions = { label: "paths-result-refused", owner: own(), endGameAttackers: 0, purposeLines: RESULT_LINES,
      before: (request) => request.kind === "RESULT_BUILD" ? { content: "not a result" } : null };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    expect(await resultRows(debate.runId)).toEqual([]);
    expect(resultRequests(gates.requests).map((request) => request.kind)).not.toContain("RESULT_REPAIR");
    expect(toldOf(gates.requests)).toEqual([["REPORT_ANSWER", "report.answer.v6", null], ["REPORT_ANSWER_CHECK", "report.answer-check.v5", null],
      ["STORY_PATHS", "story.paths.v7", null], ["STORY_PATHS_CHECK", "story.paths-check.v6", null]]);
  }, 900_000);

  it("Task 5, decision 8: on Free a long result lowers the answer's words to the floor of 60", async () => {
    const line = Array.from({ length: 50 }, (_, at) => `fold${String(at)}`).join(" ");
    // Task 6: Free's receipt holds no tester (`end_game_attackers: 0`): none is asked, and no repair.
    const options: PathsDebateOptions = { label: "paths-result-free-words", owner: own(), plan: "free", purposeLines: RESULT_LINES, endGameAttackers: 0,
      before: (request) => request.kind !== "RESULT_BUILD" ? null : { content: JSON.stringify({
        parts: [{ heading: null, lines: Array.from({ length: 24 }, () => line) }], not_argued: [], still_argued: [], rests_on: [] }) } };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    const writer = materialOf(gates.requests.find((request) => request.kind === "REPORT_ANSWER")!);
    expect(writer.contractId).toBe("report.answer.result.v1");
    expect(writer.fields.find((entry) => entry.name === "answer_length")?.content).toBe("about 60 words");
    expect(resultRequests(gates.requests).map((request) => request.kind)).toEqual(["RESULT_BUILD"]);
  }, 900_000);

  it("a second copy of the same run, after the first was lost past its build: the build is read back, never bought again, and stored once", async () => {
    const options: PathsDebateOptions = { label: "paths-result-second-copy", owner: own(), endGameAttackers: 0, purposeLines: RESULT_LINES };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    // The first copy is lost at its first call after the main answer's writer was asked (after the build answered, before its row).
    const abort = new AbortController();
    const lost = await composedPathsRunner(harness, debate, { ...options, before: (request) => {
      if (!abort.signal.aborted && request.kind === "REPORT_ANSWER") abort.abort();
      return null;
    } });
    const ended = await lost.composed.runner.executeWorkItem(debate.workItemId, { executionLimitMs: 3_600_000, signal: abort.signal })
      .then((result) => result, (error: unknown) => error);
    expect(ended, "the copy was lost").toMatchObject({ code: "RUNNER_TIME_LIMIT_REACHED" });
    for (const until = Date.now() + 30_000; !lost.gates.arrivals.every((arrival) => arrival.answeredAt !== null);) {
      if (Date.now() > until) throw new Error("test: the lost copy's calls did not settle within 30 s");
      await new Promise((resolve) => { setTimeout(resolve, 100); });
    }
    await new Promise((resolve) => { setTimeout(resolve, 1_000); });
    expect(resultRequests(lost.gates.requests).map((request) => request.kind)).toEqual(["RESULT_BUILD"]);
    expect(await resultRows(debate.runId)).toEqual([]);
    await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`,
      [debate.workItemId]);
    // The next copy finishes: it sends no build, and the one charge stays the first copy's.
    const next = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(next.composed, debate, next.gates)).kind).toBe("COMPLETED");
    expect(resultRequests(next.gates.requests)).toEqual([]);
    expect(await resultCalls(debate.runId)).toEqual([{ call_site_key: "RESULT:BUILD", outcome: "OK" }]);
    expect(await resultRows(debate.runId)).toHaveLength(1);
    expect(await new PostgresPathResultsRepository(database.pool).readPathResult(debate.runId)).not.toBeNull();
  }, 900_000);

  // Final review B-I1: the runner reads a result debate back from the receipt it was minted with. A run admitted under a settings version
  // that builds no result (its receipt has no result members) whose lines ask for a thing is argued, told and stored as today.
  it("a receipt without the result's members (a version that builds no result): no RESULT: call, no row, today's contracts", async () => {
    const options: PathsDebateOptions = { label: "paths-result-version-before", owner: own(), purposeLines: RESULT_LINES };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    expect(resultRequests(gates.requests)).toEqual([]);
    expect(await resultCalls(debate.runId)).toEqual([]);
    expect(await resultRows(debate.runId)).toEqual([]);
    const contracts = gates.requests.filter((request) => request.kind === "REPORT_ANSWER").map((request) => materialOf(request).contractId);
    expect(contracts.length).toBeGreaterThan(0);
    for (const contract of contracts) expect(contract).not.toMatch(/result/u);
  }, 900_000);

  it("a stored row that does not read as a result is never built over: no RESULT: call, the row stays as it was", async () => {
    const options: PathsDebateOptions = { label: "paths-result-unparsed-row", owner: own(), endGameAttackers: 0, purposeLines: RESULT_LINES };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const repository = new PostgresPathResultsRepository(database.pool);
    expect(await repository.recordPathResult({ runId: debate.runId, result: { parts: [] } as unknown as DebateResult })).toBe("RECORDED");
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    expect(resultRequests(gates.requests)).toEqual([]);
    expect(await resultCalls(debate.runId)).toEqual([]);
    expect(await resultRows(debate.runId)).toHaveLength(1);
    expect(await repository.readPathResultRow(debate.runId)).toEqual({ kind: "UNPARSED" });
  }, 900_000);

  it("a judgement debate (no answer asks for a result) has no result row and makes no RESULT: call", async () => {
    const options: PathsDebateOptions = { label: "paths-result-judgement", owner: own(),
      purposeLines: { answers: [{ question: "What matters most?", answer: "Keeping bills low" }] } as PurposeLines };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    expect(resultRequests(gates.requests)).toEqual([]);
    expect(await resultCalls(debate.runId)).toEqual([]);
    expect(await resultRows(debate.runId)).toEqual([]);
  }, 900_000);

  it("a copy whose arguing ended in a failure makes no RESULT: call and stores no result", async () => {
    const options: PathsDebateOptions = { label: "paths-result-arguing-failed", owner: own(), endGameAttackers: 0, purposeLines: RESULT_LINES,
      // A failure that ends a debate, met by every reply of the arguing before the call reaches the vendor.
      reword: (request: ProviderCallRequest) => {
        if (/^JUDGE:(defender|critic|cross-root):/u.test(request.callSiteKey)) {
          throw new TypedDomainError("DATABASE_POOL_FAILED", "test-layer: the arguing fails here");
        }
        return request;
      } };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    const ended = await composed.runner.executeWorkItem(debate.workItemId)
      .then((result) => result.kind, (error: unknown) => String((error as { code?: unknown }).code));
    expect(ended).toBe("DATABASE_POOL_FAILED");
    expect(resultRequests(gates.requests)).toEqual([]);
    expect(await resultCalls(debate.runId)).toEqual([]);
    expect(await resultRows(debate.runId)).toEqual([]);
  }, 900_000);
});

/*
 * Intent first, part 3a, Task 3 (plan decision 2): THE ANSWER CARRIES THE RESULT. The stored first result is served as `Answer.result`,
 * last, read inside the answer's own lease (so a read inside a caller's lease, the publication's, carries it too), and the data export's
 * own answer read holds it. Without a row the answer is today's: the judgement debate's answer has the shape read before this task (every
 * member in its order, tests/fixtures/serve-answer-result), and a stored value that does not parse changes none of its bytes.
 */
describe("the answer carries the result (intent first, part 3a, Task 3)", () => {
  const RESULT_LINES: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake",
    result: true, brief: "A full panettone recipe with amounts, steps and times." }] }) as PurposeLines;
  /** A value's shape: every key in its order, each leaf its type word (no text, no number, no id). */
  const shapeOf = (value: unknown): unknown => Array.isArray(value) ? value.map(shapeOf) : value === null ? null
    : typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shapeOf(inner)])) : typeof value;
  /**
   * The served answer's shape as the fixture keeps it, read from its JSON: every member in its order and its whole shape, but `nodes` and `edges` as one word
   * each, since the stand-ins' points differ in number and sources from run to run, and the edges follow the points (this task does not touch either read).
   */
  const answerShape = (answer: object): string => `${JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(answer)) as object).map(([key, value]) =>
    [key, key === "nodes" || key === "edges" ? (Array.isArray(value) ? "array" : typeof value) : shapeOf(value)])), null, 1)}\n`;
  // Made from two reads of this debate's answer BEFORE Task 3 (both gave the same shape), never written by a test.
  const NO_RESULT_FIXTURE = new URL("../fixtures/serve-answer-result/judgement-paths-answer-skeleton.json", import.meta.url);
  const serve = () => new ServeRepository(database.pool);
  const ownership = () => ({ ownerRef: own().ownerRef, legacyAskerId: null });

  it("a result debate: the answer serves the stored result last, the whole answer parses, a read inside a caller's lease carries it, and the export's answer read holds it", async () => {
    const options: PathsDebateOptions = { label: "paths-result-served", owner: own(), endGameAttackers: 0, purposeLines: RESULT_LINES };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    const run = await harness.completedRun(composed, debate, gates);
    expect(run.kind).toBe("COMPLETED");
    const stored = await new PostgresPathResultsRepository(database.pool).readPathResult(debate.runId);
    expect(stored).not.toBeNull();
    const answer = await serve().readAnswerProjection(run.answerId, ownership());
    expect(answer?.result).toEqual(stored);
    expect(Object.keys(answer!).at(-1)).toBe("result");
    expect(AnswerSchema.safeParse(answer).success).toBe(true);
    // The publication reads the answer inside its own lease over the run: no main-answer version is read there, the first row is.
    const leased = await withRunContentLease(database.pool, [debate.runId], () => serve().readAnswerProjection(run.answerId, ownership()));
    expect(leased?.result).toEqual(stored);
    // The data export reads each answer through the owner's read (apps/api/src/data-export/owner-view-adapter.ts), parsed by AnswerSchema.
    const exported = await new OwnerViewAdapter({ application: { readAnswer: (answerId: string, _session: unknown, version: number | undefined,
      access: { ownerRef: string; legacyAskerId: null }) => serve().readAnswerProjection(answerId, access, version) } } as never,
    { exists: async () => true }, { readStates: async () => [] }).readAnswer(own().ownerRef, run.answerId, answer!.answer_version);
    expect((exported as { result?: unknown }).result).toEqual(stored);
  }, 900_000);

  it("a judgement debate: the answer is today's byte for byte; a stored value that does not parse serves no result and changes no byte", async () => {
    const options: PathsDebateOptions = { label: "paths-result-judgement", owner: own(),
      purposeLines: { answers: [{ question: "What matters most?", answer: "Keeping bills low" }] } as PurposeLines };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    const run = await harness.completedRun(composed, debate, gates);
    expect(run.kind).toBe("COMPLETED");
    const before = await serve().readAnswerProjection(run.answerId, ownership());
    expect(before).not.toBeNull();
    expect(Object.hasOwn(before!, "result")).toBe(false);
    expect(answerShape(before!)).toBe(readFileSync(NO_RESULT_FIXTURE, "utf8"));
    // A row whose value DebateResultSchema refuses (written straight to the store, which seals what it is given).
    expect(await new PostgresPathResultsRepository(database.pool).recordPathResult({ runId: debate.runId,
      result: { parts: "not a result" } as never })).toBe("RECORDED");
    expect(await new PostgresPathResultsRepository(database.pool).readPathResult(debate.runId)).toBeNull();
    const after = await serve().readAnswerProjection(run.answerId, ownership());
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));
  }, 900_000);
});

