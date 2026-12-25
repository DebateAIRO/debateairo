// tests/integration/v2-paths-run.test.ts — part I (V4 start step, Task 53; spec 2026-11-03 §4.2-§4.3, items wait-d1, chat-first-round,
// journey-f1, read-d3). A path debate end to end: the REAL runner composed as main.ts composes it on the preview, scripted gates,
// a migrated embedded PostgreSQL, one encrypted owner (tests/support/paths-run-harness.ts). Each chosen path is argued as its own
// branch (root i argues b<i+1>), with no map, no cross-reply and no comparing judge; its web step and gap round run before root 0;
// its progress marks are written as it moves on, best effort. CI's integration job runs this file on every
// change (tests/ci-integration-auth.txt). Every name, question and page is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  PostgresDigModelRepository, PostgresDigModelRunnerRepository, PostgresPathProgressRepository, PostgresPathResultsRepository, PostgresStartPathsStore, migrate, type PathProgressStore, type PathResultsStore, type Pool
} from "@debateai/db";
import { mapPromptContractHash } from "@debateai/map";
import {
  engineSettingsOf, engineVersionPolicyStartValues, lengthGuidancePolicyStartValues, resolveLengthGuidance
} from "@debateai/register";
import { runnerTerminalFailureReason, selectDifferentMakerReviewer } from "@debateai/runner";
import { ROLE_ROTATION_RULE, type RotatedRoles } from "@debateai/scorecard";
import { LivenessRepository, ServeRepository, verdictDerivationOfPaths } from "@debateai/serve";
// Part II (Task 54): the paths' answers so far, the main answer, the story, and the run's money.
import { WEB_CONTRACT_LIMITS, endGamePlainTexts, mainAnswerTrustWordOf, trustOfPoint, type PathOutcome, type PurposeLines } from "@debateai/contract";
import { BudgetRepository, CostEnvelopeGuard, PostgresModelSpendStore, attemptCeilingForPhase, parseCostEnvelopeBasis } from "@debateai/budget";
import { PREVIEW_PROVIDER_REF_MODELS, readPromptFrame, type ProviderCostEnvelopeSeam } from "@debateai/providers";
import { cheapestFirst } from "../../apps/runner/src/cheapest-first.js";
import { REPORT_ANSWER_V6_PROMPT_CONTRACT, StoryRepository, endGameText } from "@debateai/story";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import { postgresPurposeLines } from "../../apps/api/src/purpose-lines.js";
import { requestedReviewEdges, reviewArtifact, withRequestDerivedBearings } from "../support/reviewBearings.js";
import { OLDER_RELEASE_HASH,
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
import { postgresPathRewriteSources } from "../../apps/runner/src/path-rewrite-sources.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { stubChatBody, type GateOverride, type GateRecord, type GateRequest } from "../support/preview-gate-stubs.js";
// Part II, Task 54c: the path story's web quotes and its backup storyteller.
import { WEB_WRITER_SENTENCES } from "@debateai/kernel";
import { STORY_BACKUP_USED } from "@debateai/story";
import { stubJudgement } from "../support/preview-gate-stubs.js";
// Task 54d: the path story's charts and tables, through the runner.
import { STORY_CHARTS_CALL_SITE_KEY } from "@debateai/story";
import { WIDEST_ITEMS, laterStepContent, settlesOfLines } from "../support/gate-later-steps.js";
// The end game, stage 1: the answer is what the person asked for; a debate that failed is retried and carried on.
import { WorkItemRepository } from "@debateai/battery";
import { TypedDomainError, type PathId } from "@debateai/kernel";
import type { ProviderCallRequest } from "@debateai/providers";
// Intent first, part 3a, Task 3: the answer carries the result.
import { readFileSync } from "node:fs";
import { AnswerSchema } from "@debateai/contract";
import { withRunContentLease } from "@debateai/db";
import { OwnerViewAdapter } from "../../apps/api/src/data-export/owner-view-adapter.js";
import { endGameAnsweredBy, ordinaryAnswerOnRecord } from "../../apps/runner/src/end-game.js";
import { PATHS_MAIN_ANSWER_SUBJECT } from "../../apps/runner/src/paths-main-answer.js";
import { readReplayBook } from "../../apps/runner/src/run-replay.js";
// Repairs of stage 1, Tasks 21 and 30: a stop is never stored as a result.
import { continuePausedRun } from "../../apps/api/src/month-pause.js";
import { monthPausedStop } from "../../apps/runner/src/month-pause.js";
import { createRunnerRetirementSignal } from "../../apps/runner/src/runner-retirement.js";
// Stage 2, Task 35a: half of a thorough debate's extra rounds are held.
import { RunRepository } from "@debateai/db";

/** The end game, stage 1: `gone`, no AI is left that may write or check the answer, as when they all sit out. */
const finalSeats = vi.hoisted(() => ({ gone: false }));
vi.mock("../../apps/runner/src/path-outcomes.js", async (original) => {
  const real = await original<typeof import("../../apps/runner/src/path-outcomes.js")>();
  // The run asks this once for its seats, over the members it may call; with none of them left its own fallback finds none either.
  return { ...real, pathsFinalSeatsOf: (members: Parameters<typeof real.pathsFinalSeatsOf>[0]) => {
    if (finalSeats.gone) (members as unknown[]).splice(0);
    return real.pathsFinalSeatsOf(members);
  } };
});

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
 * The end game (design 2026-12-22, stage 1): THE ANSWER IS WHAT THE PERSON ASKED FOR. A debate whose person asked for a thing (an answer
 * with `result`, a brief) and whose receipt holds the end game's attackers writes that thing as its one main answer, on the main answer's
 * own keys: one writer, code's checks and another AI's against the notebook, on a paid plan the attackers, at most one repair, and on a paid
 * plan the checker once more. Its structure and its notebook are two sealed parts stored once, its two plain texts what the answer serves.
 * No copy buys a call twice or stores a part twice; an answer nobody could write stops the debate, which goes on in a new turn of keys, and
 * the person never pays for the turn that failed. A judgement debate, and one whose receipt holds no end game, runs as before.
 */
describe("the answer is what the person asked for (the end game, stage 1)", () => {
  const RESULT_LINES: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake",
    result: true, brief: "A full panettone recipe with amounts, steps and times." }] }) as PurposeLines;
  const END_GAME_KINDS: ReadonlySet<string> = new Set(["END_GAME_WRITE", "END_GAME_CHECK", "END_GAME_ATTACK", "END_GAME_REPAIR"]);
  const endGameRequests = (requests: readonly GateRecord[]) => requests.filter((request) => END_GAME_KINDS.has(request.kind));
  const kindsOf = (requests: readonly GateRecord[]) => endGameRequests(requests).map((request) => request.kind);
  const repository = () => new PostgresPathResultsRepository(database.pool);
  const storedEndGame = (runId: string) => repository().readEndGame(runId, "first");
  const storedNotebook = (runId: string) => repository().readNotebook(runId, "first");
  const parts = async (runId: string) => (await q(database.pool, `SELECT part FROM core.path_result_part WHERE run_id=$1
    AND (part LIKE 'endgame:%' OR part LIKE 'notebook:%') ORDER BY part`, runId)).map((row) => String(row.part));
  /** The answer's own calls in the ledger, in order: the writer's, the checks' and the attackers', "KEY OUTCOME". */
  const answerCalls = async (runId: string) => (await harness.modelCalls(runId))
    .filter((call) => /^(?:REPAIR:STRUCTURE:)?(?:COMPOSER|POST_COMPOSE_R9|ENDGAME|RESULT):/u.test(call.call_site_key));
  const answerKeys = async (runId: string) => (await answerCalls(runId)).map((call) => `${call.call_site_key} ${call.outcome}`);
  const servedTexts = async (answerId: string) => (await new ServeRepository(database.pool).readAnswerProjection(answerId,
    { ownerRef: own().ownerRef, legacyAskerId: null }))!.composed_text.map((segment) => segment.text);
  const compositions = (runId: string) => q(database.pool, `SELECT composed.raw_artifact_ref, composed.attempt FROM serve.composed_text AS composed
    JOIN serve.fact_bundle AS bundle USING (fact_bundle_id) WHERE bundle.run_id=$1`, runId);
  const workItem = async (workItemId: string) => (await q(database.pool, `SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1`, workItemId))[0]!;
  /** The next copy may claim the item: the lost copy's claim lapsed. */
  const lapse = (workItemId: string) => database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second'
    WHERE work_item_id = $1`, [workItemId]);
  const endedWith = (composed: Awaited<ReturnType<typeof composedPathsRunner>>["composed"], workItemId: string) =>
    composed.runner.executeWorkItem(workItemId).then((result): unknown => result, (error: unknown) => error);
  /** One debate that asks for a recipe, run to its answer; `noEndGame`: its receipt holds no end game. */
  const recipeRun = async (label: string, options: Partial<PathsDebateOptions> = {}, noEndGame = false) => {
    const all: PathsDebateOptions = { label, owner: own(), ...(noEndGame ? {} : { endGameAttackers: 2 }), purposeLines: RESULT_LINES, ...options };
    const { debate } = await admittedPathsRun(harness, database.pool, all);
    const { gates, composed } = await composedPathsRunner(harness, debate, all);
    const result = await harness.completedRun(composed, debate, gates);
    return { debate, gates, result, runId: debate.runId };
  };

  /*
   * Every path settles two amounts. The writer takes what the notebook settled and shows what it leaves open; `whole` false: it forgets the
   * butter and says it used it.
   */
  const FORGOTTEN = "Butter: 180 g";
  const settling = (request: GateRequest, chat: string): GateOverride | null => request.kind !== "PATH_OUTCOME_WRITER" ? null
    : { content: JSON.stringify({ ...JSON.parse(laterStepContent("PATH_OUTCOME_WRITER", chat, "en")) as object, ...settlesOfLines(["Flour: 500 g", FORGOTTEN]) }) };
  type Told = Readonly<{ ref: string; kind: string; status: string; text: string }>;
  const notebookOfRequest = (request: GateRequest): Told[] => JSON.parse(materialOf(request).fields.find((entry) => entry.name === "notebook")!.content) as Told[];
  const CHECK_GAP = "The answer never says how long the dough rests.";
  const CHECK_CHANGE = "Add a line that says the dough rests overnight.";
  const FOUND = "The first line cannot be followed as it stands.";
  const FOUND_WHY = "It names no order of work.";
  const FOUND_FIX = "Say what comes first.";
  const CHANGED = "Checking added what had been left out and put the work in order.";
  const OPEN_WHY = "The paths did not agree on it.";
  const OPEN_OTHER = "The other way round";
  const answerOf = (request: GateRequest, { whole, repaired }: Readonly<{ whole: boolean; repaired: boolean }>): GateOverride => {
    const entries = notebookOfRequest(request);
    const taken = entries.filter((entry) => entry.kind === "settled by a path" && (whole || entry.text !== FORGOTTEN))
      .map((entry) => ({ text: entry.text, state: "settled", other: null as string | null, why: null as string | null, rests_on: [entry.ref] }));
    const open = entries.filter((entry) => entry.status === "still open")
      .map((entry, at) => ({ text: entry.text, state: "still_open", other: at === 0 ? OPEN_OTHER : null, why: OPEN_WHY, rests_on: [entry.ref] }));
    return { content: JSON.stringify({ title: "Panettone at home", parts: [{ heading: "The work", lines: [...taken, ...open] }],
      choices: [{ choice: "One rise overnight", why: "It asks for no work at night.", rests_on: [taken[0]!.rests_on[0]] }],
      entries: entries.map((entry) => ({ entry: entry.ref, used: true, why: null })),
      why_this_version: "It keeps what the paths settled.", stands_against: "A bakery's panettone rises for longer.", what_next: "Bake it once and note the times.",
      ...(repaired ? { checking_changed: CHANGED } : {}) }) };
  };
  const rewriteOf = (request: GateRequest): GateOverride => answerOf(request, { whole: true, repaired: true });
  /** An answer nothing is found in. */
  const faultless = (request: GateRequest, chat: string): GateOverride | null => request.kind === "END_GAME_WRITE" ? answerOf(request, { whole: true, repaired: false })
    : settling(request, chat);
  /** The first check names a gap, the first attacker asked finds something and the others nothing; the second reading is content. */
  const argued = (repair: (request: GateRequest) => GateOverride = rewriteOf) => {
    let checks = 0;
    let attacks = 0;
    return (request: GateRequest, chat: string): GateOverride | null => {
      if (request.kind === "END_GAME_WRITE") return answerOf(request, { whole: false, repaired: false });
      if (request.kind === "END_GAME_REPAIR") return repair(request);
      if (request.kind === "END_GAME_CHECK") {
        checks += 1;
        return checks > 1 ? null : { content: JSON.stringify({ gaps: [{ gap: CHECK_GAP, entry: null, line: "L1", change: CHECK_CHANGE }] }) };
      }
      if (request.kind !== "END_GAME_ATTACK") return settling(request, chat);
      attacks += 1;
      return attacks > 1 ? null : { content: JSON.stringify({ found: FOUND, why: FOUND_WHY, fix: FOUND_FIX, line: "L1" }) };
    };
  };
  /**
   * One attack on a path's opening is disputed by its reviewer, so the notebook holds something still open whatever words the judges are asked
   * in (a scripted reviewer's verdict is otherwise read off those words, and off the AIs the run's id seats).
   */
  const withOneDisputed = (before: (request: GateRequest, chat: string) => GateOverride | null) => {
    let openings = 0;
    let disputed = false;
    return (request: GateRequest, chat: string): GateOverride | null => {
      if (request.kind === "JUDGE" && materialOf(request).contractId.startsWith("judge.path-root.")) {
        openings += 1;
        return { content: stubJudgement(`Opening ${String(openings)}.`) };
      }
      if (request.kind === "REVIEW" && !disputed
        && requestedReviewEdges(chat).some((edge) => edge.relation === "attack" && edge.target_statement.startsWith("Opening "))) {
        disputed = true;
        return { content: withRequestDerivedBearings(reviewArtifact("dispute", ["The reviewer holds that this does not follow."]), chat) };
      }
      return before(request, chat);
    };
  };
  const findingsOf = (request: GateRecord) => JSON.parse(materialOf(request).fields.find((entry) => entry.name === "findings")!.content) as
    { line: string | null; entry: string | null; found: string; why: string | null; change: string | null }[];

  it("Plus, two attackers: write, check, two attacks, one repair with every finding, the second reading; six calls, two sealed parts, their texts served and the story told", async () => {
    const run = await recipeRun("end-game-plus", { before: withOneDisputed(argued()) });
    expect([...await answerKeys(run.runId)].sort()).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1 OK", "COMPOSER:SYNTHESIZER:RETRY:2 OK", "ENDGAME:ATTACK:1 OK",
      "ENDGAME:ATTACK:2 OK", "POST_COMPOSE_R9:EVALUATOR:1 OK", "POST_COMPOSE_R9:EVALUATOR:2 OK"]);
    // What the gateway saw is what the receipt was priced for: two attackers, six calls.
    expect(endGameRequests(run.gates.requests)).toHaveLength(6);
    expect(kindsOf(run.gates.requests).filter((kind) => kind === "END_GAME_ATTACK")).toHaveLength(2);
    expect(run.gates.requests.filter((request) => ["REPORT_ANSWER", "REPORT_ANSWER_CHECK"].includes(request.kind))).toEqual([]);
    // Three AIs of three companies beside the writer: its own answer is attacked by neither the writer nor the same AI twice.
    const of = (kind: string) => run.gates.requests.filter((request) => request.kind === kind);
    const writer = of("END_GAME_WRITE")[0]!.model;
    expect(new Set(of("END_GAME_ATTACK").map((request) => request.model)).size).toBe(2);
    for (const request of [...of("END_GAME_ATTACK"), ...of("END_GAME_CHECK")]) expect(request.model).not.toBe(writer);
    expect(of("END_GAME_REPAIR").map((request) => request.model)).toEqual([writer]);
    expect([...of("END_GAME_WRITE"), ...of("END_GAME_CHECK"), ...of("END_GAME_ATTACK"), ...of("END_GAME_REPAIR")].map((request) => materialOf(request).contractId))
      .toEqual(["end-game.write.v2", "end-game.check.v1", "end-game.check.v1", "end-game.attack.v1", "end-game.attack.v1", "end-game.repair.v2"]);
    // The one repair is given everything found together: the entry left out (code), the checker's gap and the attacker's finding.
    const findings = findingsOf(of("END_GAME_REPAIR")[0]!);
    expect(findings.some((finding) => finding.found.startsWith("The notebook settled this and the answer leaves it out: "))).toBe(true);
    expect(findings).toContainEqual({ line: "L1", entry: null, found: CHECK_GAP, why: null, change: CHECK_CHANGE });
    expect(findings).toContainEqual({ line: "L1", entry: null, found: FOUND, why: FOUND_WHY, change: FOUND_FIX });

    // Stage 2, Task 23: its two gap rounds look for what the answer still needs.
    const gaps = of("PATH_GAP").filter((request) => request.answer === "OK");
    expect(gaps.map((request) => materialOf(request).contractId)).toEqual(["map.gap-paths.end-game.v1", "map.gap-paths.end-game.v1"]);
    expect(gaps.map((request) => fieldOf(request, "wanted"))).toEqual([RESULT_LINES.answers![0]!.brief, RESULT_LINES.answers![0]!.brief]);

    // Stored once, sealed: the structure and the notebook. Every entry of the notebook is in the answer, still open, or set aside.
    expect(await parts(run.runId)).toEqual(["endgame:first", "notebook:first"]);
    const endGame = (await storedEndGame(run.runId))!;
    const notebook = (await storedNotebook(run.runId))!;
    expect(endGame).toMatchObject({ asked_for: "A recipe I can bake", title: "Panettone at home", checking_changed: CHANGED, harm: false });
    const openLines = endGame.parts[0]!.lines.filter((line) => line.state === "STILL_OPEN");
    expect(openLines[0]).toMatchObject({ other: OPEN_OTHER, why: OPEN_WHY });
    expect(openLines.map((line) => line.text)).toEqual(notebook.entries.filter((entry) => entry.status === "OPEN").map((entry) => entry.text));
    // What no path argued is listed, never dropped: what a path refused (stage 2, Task 33a) is set aside with that path's reason; else still open.
    const refused = notebook.entries.filter((one) => one.kind === "ATTACK" && one.status === "SET_ASIDE");
    expect(refused.length).toBeGreaterThan(0);
    for (const entry of refused) {
      expect(entry.reason).not.toBeNull();
      expect(endGame.set_aside).toContainEqual({ what: entry.what ?? entry.text, why: entry.reason, reason: null });
    }
    for (const entry of notebook.entries.filter((one) => one.status === "NOT_ARGUED")) {
      expect(entry.reason).toBeNull();
      expect(endGame.open).toContainEqual({ text: entry.text, mark: "NOT_CHECKED", would_change: null, dig: { ref: entry.ref, path_id: entry.belongs_to ?? entry.path_id } });
    }
    expect(notebook.entries.filter((entry) => entry.kind === "SETTLED").every((entry) => endGame.parts[0]!.lines.some((line) => line.text === entry.text))).toBe(true);
    // Neither the exact change an AI asked for nor its words are in what a person may read.
    for (const told of [CHECK_CHANGE, FOUND_FIX, CHECK_GAP, FOUND]) expect(JSON.stringify(endGame)).not.toContain(told);
    expect(await servedTexts(run.result.answerId)).toEqual([...endGamePlainTexts(endGame)]);
    // The composition is the repaired reply's, and it was read again and found whole.
    expect(notebook.written).toMatchObject({ attempt: 2, checked: true });
    expect(await compositions(run.runId)).toEqual([{ raw_artifact_ref: notebook.written!.artifact_ref, attempt: 2 }]);
    // The story and its check read the answer in the one field.
    const told = run.gates.requests.filter((request) => request.kind === "STORY_PATHS" || request.kind === "STORY_PATHS_CHECK").map((request) => materialOf(request));
    expect(told.map((frame) => frame.contractId)).toEqual(["story.paths.end-game.v1", "story.paths-check.v6"]);
    for (const frame of told) {
      expect(frame.fields.find((entry) => entry.name === "answer_asked_for")?.content).toBe(endGameText(endGame));
      expect(frame.fields.map((entry) => entry.name)).not.toContain("result");
    }
  }, 900_000);

  it("the receipt's count is the attackers' count: one asks one, three ask three, seven calls at most; Free asks none and reads once, three calls at most", async () => {
    const one = await recipeRun("end-game-one-attacker", { endGameAttackers: 1, before: faultless });
    // Nothing was found: no repair and no second reading.
    expect([...await answerKeys(one.runId)].sort()).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1 OK", "ENDGAME:ATTACK:1 OK", "POST_COMPOSE_R9:EVALUATOR:1 OK"]);
    const three = await recipeRun("end-game-three-attackers", { endGameAttackers: 3, before: argued() });
    expect(kindsOf(three.gates.requests).filter((kind) => kind === "END_GAME_ATTACK")).toHaveLength(3);
    expect(endGameRequests(three.gates.requests)).toHaveLength(7);
    const free = await recipeRun("end-game-free", { plan: "free", endGameAttackers: 0, before: argued() });
    expect(await answerKeys(free.runId)).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1 OK", "POST_COMPOSE_R9:EVALUATOR:1 OK", "COMPOSER:SYNTHESIZER:RETRY:2 OK"]);
    expect(endGameRequests(free.gates.requests)).toHaveLength(3);
    expect(free.gates.requests.filter((request) => request.kind === "PATH_GAP")).toEqual([]);
    expect((await storedNotebook(free.runId))!.written).toMatchObject({ attempt: 2 });
    expect((await storedEndGame(free.runId))!.checking_changed).toBe(CHANGED);
  }, 900_000);

  it("the repair is refused: the first answer is served and says what still stands, never a sentence written for an AI", async () => {
    const run = await recipeRun("end-game-repair-refused", { before: argued(() => ({ content: "not an answer" })) });
    const endGame = (await storedEndGame(run.runId))!;
    const stored = JSON.stringify(endGame);
    expect(stored).not.toMatch(/The notebook (?:settled|leaves|holds)/u);
    for (const told of [CHECK_CHANGE, FOUND_FIX]) expect(stored).not.toContain(told);
    // What the checker and the attacker found stands beside the line they named; the entry the answer forgot is listed.
    expect(stored).toContain(CHECK_GAP);
    expect(stored).toContain(`${FOUND} ${FOUND_WHY}`);
    const notebook = (await storedNotebook(run.runId))!;
    expect(endGame.open.filter((item) => item.text === FORGOTTEN)).toEqual(notebook.entries.filter((entry) => entry.text === FORGOTTEN)
      .map(() => ({ text: FORGOTTEN, mark: "SETTLED_LEFT_OUT", would_change: null })));
    expect(endGame.checking_changed).toBeNull();
    expect(await servedTexts(run.result.answerId)).toEqual([...endGamePlainTexts(endGame)]);
    expect(notebook.written).toMatchObject({ attempt: 1 });
  }, 900_000);

  /** A store that ends its copy at the answer's write: before the parts are stored, or right after. */
  const losingStore = (when: "BEFORE" | "AFTER"): PathResultsStore => new (class extends PostgresPathResultsRepository {
    override async recordEndGame(input: Parameters<PathResultsStore["recordEndGame"]>[0]): ReturnType<PathResultsStore["recordEndGame"]> {
      if (when === "AFTER") await super.recordEndGame(input);
      throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
    }
  })(database.pool);

  it.each(["BEFORE", "AFTER"] as const)("a copy lost right %s its answer is stored: the next copy makes no call of the answer again and serves the same reply", async (when) => {
    const options: PathsDebateOptions = { label: `end-game-lost-${when.toLowerCase()}`, owner: own(), endGameAttackers: 2, purposeLines: RESULT_LINES, before: argued() };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const lost = await composedPathsRunner(harness, debate, { ...options, pathResults: losingStore(when) });
    expect(await endedWith(lost.composed, debate.workItemId), "the copy was lost").toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    expect(endGameRequests(lost.gates.requests)).toHaveLength(6);
    expect(await parts(debate.runId)).toEqual(when === "AFTER" ? ["endgame:first", "notebook:first"] : []);
    const bought = await answerKeys(debate.runId);
    await lapse(debate.workItemId);
    const next = await composedPathsRunner(harness, debate, options);
    const result = await harness.completedRun(next.composed, debate, next.gates);
    expect(endGameRequests(next.gates.requests)).toEqual([]);
    expect(await answerKeys(debate.runId)).toEqual(bought);
    expect(await workItem(debate.workItemId)).toMatchObject({ state: "DONE" });
    expect(await parts(debate.runId)).toEqual(["endgame:first", "notebook:first"]);
    const written = (await storedNotebook(debate.runId))!.written!;
    expect(await compositions(debate.runId)).toEqual([{ raw_artifact_ref: written.artifact_ref, attempt: written.attempt }]);
    expect(await servedTexts(result.answerId)).toEqual([...endGamePlainTexts((await storedEndGame(debate.runId))!)]);
  }, 900_000);

  it("a copy lost between the first check and the attacks' end: the next copy asks only the attacker that never answered, the same AI at the same key", async () => {
    // The writer is pinned (Qwen), so the seats' order is known: the cheapest AIs of other companies.
    const order = cheapestFirst(PANEL_REFS.filter((ref) => ref !== HAIKU_TELLS.answerWriter.providerRef), (ref) => PREVIEW_PROVIDER_REF_MODELS[ref]);
    const [seatOne, seatTwo] = [order[0]!, order[1]!];
    let copy = 1;
    const script = argued();
    const options: PathsDebateOptions = { label: "end-game-attack-seats", owner: own(), endGameAttackers: 2, purposeLines: RESULT_LINES, pin: HAIKU_TELLS,
      before: (request, chat) => {
        if (request.kind !== "END_GAME_ATTACK") return script(request, chat);
        if (copy === 1 && request.model === PREVIEW_PROVIDER_REF_MODELS[seatOne]) return { content: "not a finding" };
        return { content: JSON.stringify({ found: `${FOUND} (${request.model})`, why: FOUND_WHY, fix: FOUND_FIX, line: "L1" }) };
      } };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    // The first copy is lost before its repair is asked.
    const lost = await composedPathsRunner(harness, debate, { ...options, reword: (request) => {
      if (request.callSiteKey === "COMPOSER:SYNTHESIZER:RETRY:2") throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
      return request;
    } });
    expect(await endedWith(lost.composed, debate.workItemId), "the copy was lost").toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    expect(await parts(debate.runId)).toEqual([]);
    const attacks = async () => (await answerCalls(debate.runId)).filter((call) => call.call_site_key.startsWith("ENDGAME:ATTACK:"));
    const first = await attacks();
    expect(first.filter((call) => call.outcome === "OK")).toEqual([{ call_site_key: "ENDGAME:ATTACK:2", actor_ref: seatTwo, outcome: "OK" }]);
    expect(first.filter((call) => call.outcome !== "OK").every((call) => call.call_site_key === "ENDGAME:ATTACK:1" && call.actor_ref === seatOne)).toBe(true);
    await lapse(debate.workItemId);
    copy = 2;
    const next = await composedPathsRunner(harness, debate, options);
    await harness.completedRun(next.composed, debate, next.gates);
    expect(next.gates.requests.filter((request) => request.kind === "END_GAME_WRITE")).toEqual([]);
    expect(next.gates.requests.filter((request) => request.kind === "END_GAME_ATTACK").map((request) => request.model)).toEqual([PREVIEW_PROVIDER_REF_MODELS[seatOne]]);
    expect((await attacks()).filter((call) => call.outcome === "OK").map((call) => [call.call_site_key, call.actor_ref]).sort())
      .toEqual([["ENDGAME:ATTACK:1", seatOne], ["ENDGAME:ATTACK:2", seatTwo]]);
    // The repair reads both, in seat order.
    const repair = next.gates.requests.find((request) => request.kind === "END_GAME_REPAIR")!;
    expect(findingsOf(repair).filter((finding) => finding.change === FOUND_FIX).map((finding) => finding.found))
      .toEqual([seatOne, seatTwo].map((ref) => `${FOUND} (${PREVIEW_PROVIDER_REF_MODELS[ref]!})`));
    expect(await parts(debate.runId)).toEqual(["endgame:first", "notebook:first"]);
  }, 900_000);

  it("a copy lost after its repair, one attacker refused: the next copy asks that attacker no more, so the repair it holds is never bought twice", async () => {
    let refused: string | null = null;
    const script = argued();
    const options: PathsDebateOptions = { label: "end-game-attacker-refused-lost", owner: own(), endGameAttackers: 2, purposeLines: RESULT_LINES,
      before: (request, chat) => {
        if (request.kind !== "END_GAME_ATTACK") return script(request, chat);
        refused ??= request.model;
        return request.model === refused ? { content: "not a finding" } : { content: JSON.stringify({ found: FOUND, why: FOUND_WHY, fix: FOUND_FIX, line: "L1" }) };
      } };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const lost = await composedPathsRunner(harness, debate, { ...options, pathResults: losingStore("BEFORE") });
    expect(await endedWith(lost.composed, debate.workItemId), "the copy was lost").toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    const bought = await answerKeys(debate.runId);
    expect(bought).toContain("COMPOSER:SYNTHESIZER:RETRY:2 OK");
    await lapse(debate.workItemId);
    const next = await composedPathsRunner(harness, debate, options);
    await harness.completedRun(next.composed, debate, next.gates);
    expect(endGameRequests(next.gates.requests)).toEqual([]);
    expect(await answerKeys(debate.runId)).toEqual(bought);
    expect((await storedEndGame(debate.runId))!.checking_changed).toBe(CHANGED);
  }, 900_000);

  it("a stored part that does not read is never written over: the answer just written is served and the row stays", async () => {
    const options: PathsDebateOptions = { label: "end-game-unparsed-row", owner: own(), endGameAttackers: 0, purposeLines: RESULT_LINES, before: faultless };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    expect(await repository().recordEndGame({ runId: debate.runId, version: "first", endGame: { parts: [] }, notebook: { v: 1 } } as never)).toBe("RECORDED");
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    const result = await harness.completedRun(composed, debate, gates);
    expect(kindsOf(gates.requests)).toEqual(["END_GAME_WRITE", "END_GAME_CHECK"]);
    expect(await storedEndGame(debate.runId)).toBeNull();
    expect(await parts(debate.runId)).toEqual(["endgame:first", "notebook:first"]);
    expect((await servedTexts(result.answerId)).length).toBe(2);
  }, 900_000);

  it("a stored answer is final: no call of the answer is made, and it is what is served and told", async () => {
    const first = await recipeRun("end-game-donor", { endGameAttackers: 0 });
    const [endGame, notebook] = [(await storedEndGame(first.runId))!, (await storedNotebook(first.runId))!];
    const options: PathsDebateOptions = { label: "end-game-stored-final", owner: own(), endGameAttackers: 2, purposeLines: RESULT_LINES };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const kept = { ...endGame, title: "Stored before this copy" };
    expect(await repository().recordEndGame({ runId: debate.runId, version: "first", endGame: kept, notebook })).toBe("RECORDED");
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    const result = await harness.completedRun(composed, debate, gates);
    expect(endGameRequests(gates.requests)).toEqual([]);
    expect(await answerCalls(debate.runId)).toEqual([]);
    expect(await servedTexts(result.answerId)).toEqual([...endGamePlainTexts(kept)]);
    const story = gates.requests.find((request) => request.kind === "STORY_PATHS")!;
    expect(materialOf(story).fields.find((entry) => entry.name === "answer_asked_for")?.content).toBe(endGameText(kept));
  }, 900_000);

  it("the answer's parts are too large to store: the debate stops with END_GAME_WRITE_FAILED and nothing is served", async () => {
    const refusing: PathResultsStore = new (class extends PostgresPathResultsRepository {
      override async recordEndGame(): ReturnType<PathResultsStore["recordEndGame"]> {
        throw new TypedDomainError("END_GAME_PART_TOO_LARGE", "test-layer: over the row's bound");
      }
    })(database.pool);
    const refused = await refusedPathsRun(harness, database.pool, { label: "end-game-too-large", owner: own(), endGameAttackers: 0, purposeLines: RESULT_LINES,
      pathResults: refusing });
    expect(refused.code).toBe("END_GAME_WRITE_FAILED");
    expect(await parts(refused.runId)).toEqual([]);
    expect(await compositions(refused.runId)).toEqual([]);
  }, 900_000);

  /* Money: every call charged through the run's own guard, one micro-unit per token each way (100 in, 50 out: 150 a call). */
  const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
  const chargedMoney = (): PreviewRunnerMoney => {
    const guard = new CostEnvelopeGuard({ store: new PostgresModelSpendStore(database.pool), policy: { perRunCeilingMicros: 1_000_000_000,
      dailyCeilingMicros: Number.MAX_SAFE_INTEGER, serveReserveBasisPoints: 8_000, serveOverrunBasisPoints: 0 }, inFlight: createRunInFlight() });
    const admitAll: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, recordCall: () => undefined, assertUsageReported: () => undefined };
    return { buildCostEnvelopeSeam: () => (runId, phase, sharedWall) => guard.providerSeam({ runId, price: PRICE, requireReportedUsage: true, phase, sharedWall }),
      buildStoryCostEnvelopeSeam: () => () => admitAll, providerPrices: new Map(TARGETS.map((target) => [target.providerRef, PRICE])) };
  };
  /** The answer's charges: the phase each was booked in, and whether the person still pays it (no waiver). */
  const answerCharges = async (runId: string) => (await q(database.pool, `SELECT entry.call_site_key AS key, spend.spend_phase AS phase, spend.charge_micros::int AS micros,
      NOT EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS waiver WHERE waiver.attempt_id = spend.attempt_id) AS person
    FROM ledger.model_spend AS spend JOIN ledger.ledger_entry AS entry ON entry.run_id = spend.run_id AND entry.attempt_id = spend.attempt_id
    WHERE spend.run_id=$1 AND entry.action_kind='MODEL_CALL' AND entry.call_site_key ~ '^(REPAIR:STRUCTURE:)?(COMPOSER|POST_COMPOSE_R9|ENDGAME):'
    ORDER BY entry.sequence`, runId)).map((row) => row as { key: string; phase: string; micros: number; person: boolean });

  it.each([
    ["Plus", { endGameAttackers: 2 }, ["COMPOSER:SYNTHESIZER:RETRY:9", "ENDGAME:ATTACK:7", "ENDGAME:ATTACK:8", "POST_COMPOSE_R9:EVALUATOR:9"],
      ["COMPOSER:SYNTHESIZER:INITIAL:1", "ENDGAME:ATTACK:1", "ENDGAME:ATTACK:2", "POST_COMPOSE_R9:EVALUATOR:1"]],
    ["Free", { plan: "free" as const, endGameAttackers: 0 }, ["COMPOSER:SYNTHESIZER:RETRY:9", "POST_COMPOSE_R9:EVALUATOR:9"],
      ["COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1"]]
  ])("%s: every writer fails, the automatic retry too: END_GAME_WRITE_FAILED and nothing served; carried on, the third turn's keys answer and the person pays one answer once", async (planName, plan, thirdTurn, firstTurn) => {
    let down = true;
    const options: PathsDebateOptions = { label: `end-game-carried-on-${planName.toLowerCase()}`, owner: own(), ...plan, purposeLines: RESULT_LINES, money: chargedMoney(),
      before: (request, chat) => down && request.kind === "END_GAME_WRITE" ? { content: "not an answer" } : faultless(request, chat) };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const work = new WorkItemRepository(database.pool, { releaseKey: "legacy", workerId: "runner:preview-busy-model" });
    const once = async () => {
      const copy = await composedPathsRunner(harness, debate, options);
      const error = await endedWith(copy.composed, debate.workItemId);
      expect(error).toMatchObject({ code: "END_GAME_WRITE_FAILED" });
      return error;
    };
    // The task's catch parks the debate for its one retry, then records it FAILED when the retry stops too.
    await once();
    expect(await work.parkForRetry({ runId: debate.runId, workItemId: debate.workItemId, delaySeconds: 1 })).toBe("PARKED");
    await lapse(debate.workItemId);
    const again = await once();
    expect(await work.parkForRetry({ runId: debate.runId, workItemId: debate.workItemId, delaySeconds: 1 })).toBe("RETRIED");
    expect(await work.recordTerminalFailure({ runId: debate.runId, workItemId: debate.workItemId, reason: runnerTerminalFailureReason(again) })).toBe(true);
    expect(await workItem(debate.workItemId)).toMatchObject({ state: "FAILED", terminal_reason: "RUNNER_EXECUTION_FAILED:END_GAME_WRITE_FAILED" });
    expect(await parts(debate.runId)).toEqual([]);
    expect(await compositions(debate.runId)).toEqual([]);
    // Two turns of keys, each with its writer and its backup writer; no check, no attack.
    expect([...new Set((await answerCalls(debate.runId)).map((call) => call.call_site_key))]).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1", "COMPOSER:SYNTHESIZER:RETRY:3",
      "COMPOSER:SYNTHESIZER:RETRY:5", "COMPOSER:SYNTHESIZER:RETRY:7"]);
    const failedCharges = await answerCharges(debate.runId);
    expect(failedCharges.length).toBeGreaterThan(0);

    // The person carries the debate on, and the writers are back.
    expect(await new PostgresDigModelRepository(database.pool).continueFailedRun(own().ownerRef, debate.runId, null, null)).toBe("RECORDED");
    down = false;
    const next = await composedPathsRunner(harness, debate, options);
    const result = await harness.completedRun(next.composed, debate, next.gates);
    expect((await answerCalls(debate.runId)).filter((call) => call.outcome === "OK").map((call) => call.call_site_key).sort())
      .toEqual(thirdTurn);
    expect(await servedTexts(result.answerId)).toEqual([...endGamePlainTexts((await storedEndGame(debate.runId))!)]);
    // No call the debate had answered before was bought again.
    const answered = (await harness.modelCalls(debate.runId)).filter((call) => call.outcome === "OK").map((call) => `${call.call_site_key}|${call.actor_ref}`);
    expect(answered.filter((call, at) => answered.indexOf(call) !== at)).toEqual([]);
    // The money: every failed turn's charge is the site's; the person pays what a debate that never broke pays for its answer.
    const charges = await answerCharges(debate.runId);
    expect(charges.slice(0, failedCharges.length).every((charge) => !charge.person)).toBe(true);
    const unbroken = await recipeRun(`end-game-unbroken-${planName.toLowerCase()}`, { ...plan, money: chargedMoney(), before: faultless });
    const paid = (all: readonly { micros: number; person: boolean }[]) => all.filter((charge) => charge.person).reduce((sum, charge) => sum + charge.micros, 0);
    const unbrokenCharges = await answerCharges(unbroken.runId);
    expect(paid(charges)).toBe(paid(unbrokenCharges));
    // Every call, the attackers' too, in the phase it was reserved in.
    expect(unbrokenCharges.map((charge) => charge.key).sort()).toEqual(firstTurn);
    expect([...charges, ...unbrokenCharges].every((charge) => charge.phase === "SERVE")).toBe(true);
  }, 900_000);

  /*
   * Stage 2, Task 33a. The answer was written, and the copy lost before it was checked, by a release whose notebook did not say what is left
   * over; this release's says that the two paths settled two amounts of butter. That older answer is unfit (Ruling 173): the writer is asked
   * once more, and the person pays one writing and one check, as if nothing had happened.
   */
  it.each([["under the same seal", false], ["under an older seal", true]] as const)(
    "two paths settle two amounts for one thing: the notebook says so, and an answer written %s without it is asked for again, the person charged once", async (_, olderSeal) => {
      let paths = 0;
      const [first, second] = ["Butter: 180 g", "Butter: 200 g"];
      const disagreeing = (request: GateRequest, chat: string): GateOverride | null => request.kind !== "PATH_OUTCOME_WRITER" ? faultless(request, chat)
        : { content: JSON.stringify({ ...JSON.parse(laterStepContent("PATH_OUTCOME_WRITER", chat, "en")) as object, ...settlesOfLines([paths++ === 0 ? first : second, "Flour: 500 g"]) }) };
      const options: PathsDebateOptions = { label: `end-game-left-over-${olderSeal ? "older" : "same"}-seal`, owner: own(), paths: 2, endGameAttackers: 0,
        purposeLines: RESULT_LINES, money: chargedMoney(), before: disagreeing };
      const { debate } = await admittedPathsRun(harness, database.pool, options);
      const without = (request: ProviderCallRequest): ProviderCallRequest => {
        const now = readPromptFrame(request.packet).fields.find((field) => field.name === "notebook")!.content;
        const then = JSON.stringify((JSON.parse(now) as Told[]).filter((entry) => !entry.text.includes(first) || !entry.text.includes(second)));
        expect(then.length, "this release's notebook holds the entry the older one did not").toBeLessThan(now.length);
        const messages = request.packet.messages.map((message) => ({ ...message, content: message.content.replace(JSON.stringify(now), () => JSON.stringify(then)) }));
        expect(readPromptFrame({ messages }).fields.find((field) => field.name === "notebook")!.content).toBe(then);
        return { ...request, ...(olderSeal ? { contractHash: OLDER_RELEASE_HASH } : {}), packet: Object.assign({}, request.packet, { messages }) };
      };
      const lost = await composedPathsRunner(harness, debate, { ...options, reword: (request) => {
        if (request.callSiteKey.startsWith("POST_COMPOSE_R9:")) throw new TypedDomainError("RUNNER_CLAIM_LOST", "test: this copy is gone before the check");
        return request.callSiteKey.startsWith("COMPOSER:") ? without(request) : request;
      } });
      expect(await endedWith(lost.composed, debate.workItemId)).toMatchObject({ code: "RUNNER_CLAIM_LOST" });
      expect((await answerCharges(debate.runId)).map(({ key, person }) => [key, person])).toEqual([["COMPOSER:SYNTHESIZER:INITIAL:1", true]]);
      await lapse(debate.workItemId);

      const next = await composedPathsRunner(harness, debate, options);
      const result = await harness.completedRun(next.composed, debate, next.gates);
      expect(kindsOf(next.gates.requests)).toEqual(["END_GAME_WRITE", "END_GAME_CHECK"]);
      const charges = await answerCharges(debate.runId);
      expect(charges.map(({ key, person }) => [key, person])).toEqual([["COMPOSER:SYNTHESIZER:INITIAL:1", false], ["COMPOSER:SYNTHESIZER:INITIAL:1", true], ["POST_COMPOSE_R9:EVALUATOR:1", true]]);
      const [entry] = (await storedNotebook(debate.runId))!.entries.filter((one) => one.kind === "CONFLICT");
      expect([entry!.status, entry!.leftover, entry!.about?.length]).toEqual(["NOT_ARGUED", "CONFLICT", 2]);
      expect([entry!.text.includes(first), entry!.text.includes(second)]).toEqual([true, true]);
      const endGame = (await storedEndGame(debate.runId))!;
      expect(endGame.open).toContainEqual(expect.objectContaining({ text: entry!.text, mark: "NOT_CHECKED" }));
      expect(await servedTexts(result.answerId)).toEqual([...endGamePlainTexts(endGame)]);
    }, 900_000);

  /** What a debate without an end game asks for its answer and its story, as it always has: each step, its contract and its fields. */
  const TODAY = [["REPORT_ANSWER", "report.answer.v6"], ["REPORT_ANSWER_CHECK", "report.answer-check.v5"], ["STORY_PATHS", "story.paths.v7"],
    ["STORY_PATHS_CHECK", "story.paths-check.v6"]];
  it.each([
    ["a judgement debate (no answer asks for a thing)", { purposeLines: { answers: [{ question: "What matters most?", answer: "Keeping bills low" }] } as PurposeLines }],
    ["a debate that asks for a thing whose receipt holds no end game (the switch off, or started before it)", { purposeLines: RESULT_LINES }]
  ])("%s: today's calls on today's keys and contracts, no part stored", async (what, options) => {
    const run = await recipeRun(`end-game-none-${what.startsWith("a judgement") ? "judgement" : "switch-off"}`, options, true);
    expect(endGameRequests(run.gates.requests)).toEqual([]);
    expect(await answerKeys(run.runId)).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1 OK", "POST_COMPOSE_R9:EVALUATOR:1 OK"]);
    expect(await q(database.pool, `SELECT part FROM core.path_result_part WHERE run_id=$1`, run.runId)).toEqual([]);
    const asked = run.gates.requests.filter((request) => TODAY.some(([kind]) => kind === request.kind));
    expect(asked.map((request) => [request.kind, materialOf(request).contractId])).toEqual(TODAY);
    for (const request of run.gates.requests) {
      if (request.kind === "STORY_CHARTS") continue;
      expect(JSON.stringify(request.body)).not.toMatch(/end-game\.|path\.outcome\.result|answer_asked_for/u);
    }
    expect((await servedTexts(run.result.answerId)).length).toBeGreaterThan(0);
  }, 900_000);

  /** Six paths that each settle the most a path may: a notebook that no cut brings under the size line, while the ordinary answer's material fits. */
  const tooWide = (request: GateRequest, chat: string): GateOverride | null => request.kind !== "PATH_OUTCOME_WRITER" ? null
    : { content: JSON.stringify({ ...JSON.parse(laterStepContent("PATH_OUTCOME_WRITER", chat, "en")) as object, ...settlesOfLines(WIDEST_ITEMS) }) };

  it("a debate too wide for the end game gets the ordinary answer: its calls, keys, contracts and money, no part stored, the story told of none, the advice line kept; a lost copy decides the same", async () => {
    const options: PathsDebateOptions = { label: "end-game-too-wide", owner: own(), paths: 6, endGameAttackers: 2, before: tooWide, money: chargedMoney(),
      purposeLines: { ...RESULT_LINES, harm: true } as PurposeLines };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const step = () => new ServeRepository(database.pool).readRunAnswerStep(debate.runId, { ownerRef: own().ownerRef, legacyAskerId: null });
    // The first copy is lost after the answer's writer, before its check.
    const lost = await composedPathsRunner(harness, debate, { ...options, reword: (request) => {
      if (request.callSiteKey === "POST_COMPOSE_R9:EVALUATOR:1") throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
      return request;
    } });
    expect(await endedWith(lost.composed, debate.workItemId), "the copy was lost").toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    // The progress goes on from writing: the ordinary answer is asked at the end game's own keys.
    expect(await step()).toBe("CHECKING");
    await lapse(debate.workItemId);
    const next = await composedPathsRunner(harness, debate, options);
    const result = await harness.completedRun(next.composed, debate, next.gates);
    const requests = [...lost.gates.requests, ...next.gates.requests];
    expect(endGameRequests(requests)).toEqual([]);
    // The answer written before the loss is read back, never bought again: exactly today's calls, on today's keys and contracts.
    expect(await answerKeys(debate.runId)).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1 OK", "POST_COMPOSE_R9:EVALUATOR:1 OK"]);
    expect(requests.filter((request) => TODAY.some(([kind]) => kind === request.kind)).map((request) => [request.kind, materialOf(request).contractId])).toEqual(TODAY);
    // Its gap round names the end game, by that one instruction: it was asked before the arguing, for what the person asked for (stage 2, Task 23).
    // Each path's answer so far is asked as in any debate that asks for a thing (Task 24); the answer and the story as in one that does not.
    const GAP = "map.gap-paths.end-game.v1";
    expect(requests.filter((request) => request.kind === "PATH_GAP").map((request) => materialOf(request).contractId)).toEqual([GAP, GAP]);
    for (const request of requests.filter(({ kind }) => kind !== "STORY_CHARTS")) {
      const body = JSON.stringify(request.body);
      const rest = request.kind === "PATH_GAP" ? body.replaceAll(GAP, "")
        : request.kind.startsWith("PATH_OUTCOME_") ? body.replace(/path\.outcome(-check)?\.end-game\.v1/gu, "") : body;
      expect(rest, request.kind).not.toMatch(/end-game\.|answer_asked_for/u);
    }
    expect(await parts(debate.runId)).toEqual([]);
    // Its money: the answer's own, all the person's, in the phase that was held back for the answer; the attackers' share is never touched.
    expect((await answerCharges(debate.runId)).map(({ key, phase, person }) => [key, phase, person])).toEqual([["COMPOSER:SYNTHESIZER:INITIAL:1", "SERVE", true],
      ["POST_COMPOSE_R9:EVALUATOR:1", "SERVE", true]]);
    const answer = (await new ServeRepository(database.pool).readAnswerProjection(result.answerId, { ownerRef: own().ownerRef, legacyAskerId: null }))!;
    expect(answer.composed_text.length).toBeGreaterThan(0);
    expect(answer.advice_line).toBe(true);
    expect(Object.hasOwn(answer, "end_game")).toBe(false);
    expect(AnswerSchema.safeParse(answer).success).toBe(true);
    // A dig of it plans no end game written again: there is none.
    expect(await new PostgresDigModelRepository(database.pool).readDigRootHasEndGame(debate.runId)).toBe(false);
  }, 900_000);

  /** Failed attempts, as failed turns leave them, until the run has used `attempts` of them. */
  const useUp = async (runId: string, attempts: number): Promise<void> => {
    const seed = await database.pool.connect();
    try {
      await seed.query("BEGIN");
      await seed.query("SET LOCAL session_replication_role = 'replica'");
      await seed.query(`INSERT INTO ledger.ledger_entry SELECT (jsonb_populate_record(NULL::ledger.ledger_entry, to_jsonb(entry) || jsonb_build_object('ledger_entry_id', gen_random_uuid(),
          'attempt_id', gen_random_uuid(), 'sequence', ledger.allocate_sequence(), 'call_site_key', 'JUDGE:used-up:' || n, 'outcome', 'FAILED', 'raw_artifact_ref', NULL))).*
        FROM (SELECT * FROM ledger.ledger_entry WHERE run_id = $1 AND action_kind = 'MODEL_CALL' ORDER BY sequence LIMIT 1) AS entry, generate_series(1, $2::int) AS n`,
      [runId, attempts - await new BudgetRepository(database.pool).countRunModelAttempts(runId)]);
      await seed.query("COMMIT");
    } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
  };

  it("at the run's ceiling of attempts, on its first turn: no AI may be asked now or later, so the debate ends in its paths' own lines, with no call and no part stored", async () => {
    const options: PathsDebateOptions = { label: "end-game-at-the-ceiling", owner: own(), plan: "free", endGameAttackers: 0, purposeLines: RESULT_LINES, before: faultless };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const lost = await composedPathsRunner(harness, debate, { ...options, reword: (request) => {
      if (request.callSiteKey.startsWith("COMPOSER:")) throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
      return request;
    } });
    expect(await endedWith(lost.composed, debate.workItemId), "the copy was lost").toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    // The run's attempts are used up: failed ones, as failed turns leave them, up to its receipt's ceiling.
    const budget = new BudgetRepository(database.pool);
    const ceiling = attemptCeilingForPhase(await budget.readPinnedBasis(debate.runId), "SERVE");
    await useUp(debate.runId, ceiling);
    expect(await budget.countRunModelAttempts(debate.runId)).toBe(ceiling);
    await lapse(debate.workItemId);
    const told = lastTries();
    const next = await composedPathsRunner(harness, debate, options);
    const result = await harness.completedRun(next.composed, debate, next.gates);
    expect(told).toEqual([{ runId: debate.runId, reason: "ATTEMPT_CEILING", turn: 0, kind: "DEBATEAI_PATH_OUTCOME", event: "END_GAME_LAST_TRY" }]);
    expect(next.gates.requests.filter((request) => END_GAME_KINDS.has(request.kind) || request.kind === "REPORT_ANSWER" || request.kind === "REPORT_ANSWER_CHECK")).toEqual([]);
    expect(await budget.countRunModelAttempts(debate.runId)).toBe(ceiling);
    expect(await parts(debate.runId)).toEqual([]);
    expect(await servedTexts(result.answerId)).toEqual(await pathLines(debate.runId));
  }, 900_000);

  it("taken on by another copy: the debate's first dig is told which points each item rests on, by the names its points have now", async () => {
    // Every path rests its one item on the first point its writer was given that it did not refuse.
    const resting = (request: GateRequest, chat: string): GateOverride | null => {
      if (request.kind !== "PATH_OUTCOME_WRITER") return faultless(request, chat);
      const points = JSON.parse(materialOf(request).fields.find((entry) => entry.name === "points")!.content) as { ref: string; on: string; side?: string }[];
      const taken = points.find((point) => !(point.on === "path" && point.side === "against"))!;
      return { content: JSON.stringify({ ...JSON.parse(laterStepContent("PATH_OUTCOME_WRITER", chat, "en")) as object, nothing_settled: null,
        items: [{ item: FORGOTTEN, rests_on: [taken.ref], disputed: false, other: null }] }) };
    };
    const options: PathsDebateOptions = { label: "end-game-first-dig-names", owner: own(), endGameAttackers: 0, purposeLines: RESULT_LINES, before: resting };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const lost = await composedPathsRunner(harness, debate, { ...options, reword: (request) => {
      if (request.callSiteKey.startsWith("COMPOSER:")) throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
      return request;
    } });
    expect(await endedWith(lost.composed, debate.workItemId), "the copy was lost").toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    await lapse(debate.workItemId);
    const next = await composedPathsRunner(harness, debate, options);
    await harness.completedRun(next.composed, debate, next.gates);
    // No path was answered again, so its stored answer names the points as the lost copy saved them.
    expect(next.gates.requests.filter((request) => request.kind === "PATH_OUTCOME_WRITER")).toEqual([]);
    const claims = new Map((await q(database.pool, `SELECT node_id::text AS id, provenance_ref::text AS reply FROM core.node WHERE run_id=$1`, debate.runId))
      .map((row) => [String(row.id), String(row.reply)] as const));
    for (const [pathId, outcome] of await repository().readPathOutcomes(debate.runId)) {
      const [stored] = outcome.settles!.items[0]!.rests_on;
      const read = await postgresPathRewriteSources(database.pool).parentPathOf({ parentRunId: debate.runId, positionRef: pathId, baseRewriteId: null, items: true });
      const points = read.points.map((point) => point.id);
      expect(points, "the stored name is an earlier copy's").not.toContain(stored);
      const named = read.settles!.items.map((item) => item.rests_on);
      expect(named, pathId).toEqual([[points.find((id) => claims.get(id) === claims.get(stored!))]]);
      expect(named[0]![0], pathId).toBeDefined();
    }
  }, 900_000);

  /** The paths' own lines, in path order: what a debate nobody can write an answer for serves. */
  const pathLines = async (runId: string) => [...(await repository().readPathOutcomes(runId))].sort(([one], [other]) => one.localeCompare(other)).map(([, outcome]) => outcome.text!.line);
  /** The log lines that say an end game had its last try. */
  const lastTries = (): Record<string, unknown>[] => toldOf("END_GAME_LAST_TRY");
  /** The log lines of these events, in order. */
  const toldOf = (...events: readonly string[]): Record<string, unknown>[] => {
    const told: Record<string, unknown>[] = [];
    const warn = console.warn.bind(console);
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      if (typeof args[0] === "string" && events.some((event) => (args[0] as string).includes(`"${event}"`))) told.push(JSON.parse(args[0]) as Record<string, unknown>);
      else warn(...args);
    });
    return told;
  };
  /**
   * A debate whose end game nobody can write, up to its person's last turn: the first turn, its automatic retry and the first Continue each stop
   * with END_GAME_WRITE_FAILED (or `endsWith`) and serve nothing; the second Continue is given back, not run yet. `before`: called before each turn.
   */
  const toTheLastTurn = async (options: PathsDebateOptions, endsWith: object = { code: "END_GAME_WRITE_FAILED" }, before: (turn: number) => void = () => undefined) => {
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const work = new WorkItemRepository(database.pool, { releaseKey: "legacy", workerId: "runner:preview-busy-model" });
    for (let turn = 0; turn < 3; turn += 1) {
      before(turn);
      const copy = await composedPathsRunner(harness, debate, options);
      const error = await endedWith(copy.composed, debate.workItemId);
      expect(error, `turn ${String(turn)}`).toMatchObject(endsWith);
      expect([await parts(debate.runId), await compositions(debate.runId)]).toEqual([[], []]);
      expect(await work.parkForRetry({ runId: debate.runId, workItemId: debate.workItemId, delaySeconds: 1 })).toBe(turn === 0 ? "PARKED" : "RETRIED");
      if (turn === 0) { await lapse(debate.workItemId); continue; }
      expect(await work.recordTerminalFailure({ runId: debate.runId, workItemId: debate.workItemId, reason: runnerTerminalFailureReason(error) })).toBe(true);
      expect(await new PostgresDigModelRepository(database.pool).continueFailedRun(own().ownerRef, debate.runId, null, null)).toBe("RECORDED");
    }
    return debate;
  };

  it("the last turn a person is allowed, every writer still down: the debate ends in its paths' own lines, nothing stored, and the person pays no more than for a judgement debate as unlucky", async () => {
    const WRITES: ReadonlySet<string> = new Set(["END_GAME_WRITE", "REPORT_ANSWER"]);
    const down = (request: GateRequest): GateOverride | null => WRITES.has(request.kind) ? { content: "not an answer" } : null;
    const before = (request: GateRequest, chat: string): GateOverride | null => down(request) ?? faultless(request, chat);
    const options: PathsDebateOptions = { label: "end-game-last-turn", owner: own(), endGameAttackers: 2, purposeLines: RESULT_LINES, money: chargedMoney(), before };
    const debate = await toTheLastTurn(options);
    const told = lastTries();
    const last = await composedPathsRunner(harness, debate, options);
    const result = await harness.completedRun(last.composed, debate, last.gates);
    expect(told).toEqual([{ runId: debate.runId, reason: "LAST_TURN", turn: 3, kind: "DEBATEAI_PATH_OUTCOME", event: "END_GAME_LAST_TRY" }]);
    expect(await workItem(debate.workItemId)).toMatchObject({ state: "DONE" });
    expect(await parts(debate.runId)).toEqual([]);
    expect(await servedTexts(result.answerId)).toEqual(await pathLines(debate.runId));
    // The story is told of no answer asked for.
    expect(last.gates.requests.filter((request) => request.kind === "STORY_PATHS").map((request) => materialOf(request).contractId)).toEqual(["story.paths.v7"]);
    const judgement = await recipeRun("end-game-last-turn-judgement", { money: chargedMoney(), before: down,
      purposeLines: { answers: [{ question: "What matters most?", answer: "Keeping bills low" }] } as PurposeLines }, true);
    expect(await servedTexts(judgement.result.answerId)).toEqual(await pathLines(judgement.runId));
    const paid = (all: readonly { micros: number; person: boolean }[]) => all.filter((charge) => charge.person).reduce((sum, charge) => sum + charge.micros, 0);
    const charges = await answerCharges(debate.runId);
    expect(charges.length).toBeGreaterThan(0);
    const judged = paid(await answerCharges(judgement.runId));
    expect(paid(charges)).toBeLessThanOrEqual(judged);
  }, 1_800_000);

  it("the last turn, only the end game cannot be written: the ordinary answer is, on its own keys, and the person pays for that answer alone", async () => {
    // The gate refuses the end game before anything is sent, so the AIs' tries at the answer's keys are not used up.
    const options: PathsDebateOptions = { label: "end-game-last-turn-ordinary", owner: own(), endGameAttackers: 2, purposeLines: RESULT_LINES, money: chargedMoney(),
      before: (request, chat) => request.kind === "END_GAME_WRITE" ? { gateRefuses: "MODEL_NOT_ALLOWED" } : faultless(request, chat) };
    const debate = await toTheLastTurn(options);
    const last = await composedPathsRunner(harness, debate, options);
    const result = await harness.completedRun(last.composed, debate, last.gates);
    expect(last.gates.requests.filter((request) => TODAY.some(([kind]) => kind === request.kind)).map((request) => [request.kind, materialOf(request).contractId])).toEqual(TODAY);
    expect(await parts(debate.runId)).toEqual([]);
    expect(await servedTexts(result.answerId)).not.toEqual(await pathLines(debate.runId));
    expect((await answerCharges(debate.runId)).filter((charge) => charge.person).map((charge) => charge.key)).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1"]);
    // The book tells the ordinary answer's calls by the contract their prompts name.
    const book = await withRunContentLease(database.pool, [debate.runId], () => readReplayBook(database.pool, debate.runId, PATHS_MAIN_ANSWER_SUBJECT));
    expect([ordinaryAnswerOnRecord(book), endGameAnsweredBy(book, { contractHash: engineContractHash(), notebookHash: null })(() => true)]).toEqual([true, []]);
  }, 1_800_000);

  it("a fault of our own on every turn: the last one still ends in the ordinary answer, told by its class alone and paid as that answer; a stop of the copy and an erased debate still end it", async () => {
    /** A store whose write of the end game fails each time, after every call of it was answered. */
    const failing = (error: () => Error): PathResultsStore => new (class extends PostgresPathResultsRepository {
      override async recordEndGame(): ReturnType<PathResultsStore["recordEndGame"]> { throw error(); }
    })(database.pool);
    const options: PathsDebateOptions = { label: "end-game-own-fault", owner: own(), endGameAttackers: 2, purposeLines: RESULT_LINES, money: chargedMoney(), before: faultless,
      pathResults: failing(() => new RangeError("words of a person")) };
    const debate = await toTheLastTurn(options, { code: "SERVE_GATE_CHAIN_FAILED" });
    const told = toldOf("END_GAME_LAST_TRY", "END_GAME_UNEXPECTED_ERROR");
    for (const code of ["PRIVATE_CONTENT_ERASED", "RUNNER_CLAIM_LOST"]) {
      const stopped = await composedPathsRunner(harness, debate, { ...options, pathResults: failing(() => new TypedDomainError(code, "test-layer")) });
      expect(await endedWith(stopped.composed, debate.workItemId)).toMatchObject({ code });
      expect([told, await compositions(debate.runId)]).toEqual([[], []]);
      await lapse(debate.workItemId);
    }
    const last = await composedPathsRunner(harness, debate, options);
    const result = await harness.completedRun(last.composed, debate, last.gates);
    expect(told).toEqual([{ runId: debate.runId, code: "RangeError", kind: "DEBATEAI_PATH_OUTCOME", event: "END_GAME_UNEXPECTED_ERROR" },
      { runId: debate.runId, reason: "LAST_TURN", turn: 3, kind: "DEBATEAI_PATH_OUTCOME", event: "END_GAME_LAST_TRY" }]);
    expect(await parts(debate.runId)).toEqual([]);
    expect(last.gates.requests.filter((request) => TODAY.some(([kind]) => kind === request.kind)).map((request) => [request.kind, materialOf(request).contractId])).toEqual(TODAY);
    expect(await servedTexts(result.answerId)).not.toEqual(await pathLines(debate.runId));
    expect((await answerCharges(debate.runId)).filter((charge) => charge.person).map((charge) => charge.key)).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1"]);
  }, 1_800_000);

  it("no writer and checker at all: an earlier turn still ends END_GAME_WRITE_FAILED, the last one in the paths' own lines, nobody asked", async () => {
    const options: PathsDebateOptions = { label: "end-game-no-seats", owner: own(), endGameAttackers: 2, purposeLines: RESULT_LINES,
      before: (request, chat) => request.kind === "END_GAME_WRITE" ? { gateRefuses: "MODEL_NOT_ALLOWED" } : faultless(request, chat) };
    try {
      // The paths are answered on the first turn; from the third on no AI is left for the answer.
      const debate = await toTheLastTurn(options, undefined, (turn) => { finalSeats.gone = turn === 2; });
      const asked = await answerKeys(debate.runId);
      const told = lastTries();
      const last = await composedPathsRunner(harness, debate, options);
      const result = await harness.completedRun(last.composed, debate, last.gates);
      expect(told).toEqual([{ runId: debate.runId, reason: "LAST_TURN", turn: 3, kind: "DEBATEAI_PATH_OUTCOME", event: "END_GAME_LAST_TRY" }]);
      expect(await answerKeys(debate.runId)).toEqual(asked);
      expect(await parts(debate.runId)).toEqual([]);
      const lines = await pathLines(debate.runId);
      expect(lines).toHaveLength(3);
      expect(await servedTexts(result.answerId)).toEqual(lines);
    } finally { finalSeats.gone = false; }
  }, 1_800_000);

  it("a copy lost after it bought the ordinary answer at the ceiling: the next copy, which has attempts again, serves that answer, and the person pays it once and nothing else", async () => {
    const options: PathsDebateOptions = { label: "end-game-ceiling-resumed", owner: own(), plan: "free", endGameAttackers: 0, purposeLines: RESULT_LINES, money: chargedMoney(),
      before: (request, chat) => request.kind === "END_GAME_WRITE" ? { content: "not an answer" } : faultless(request, chat) };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const losing = (at: string) => (request: ProviderCallRequest): ProviderCallRequest => {
      if (request.callSiteKey.startsWith(at)) throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
      return request;
    };
    const lost = async (at: string) => {
      const copy = await composedPathsRunner(harness, debate, { ...options, reword: losing(at) });
      expect(await endedWith(copy.composed, debate.workItemId), "the copy was lost").toMatchObject({ code: "RUNNER_CLAIM_LOST" });
      await lapse(debate.workItemId);
    };
    await lost("COMPOSER:");
    // Four attempts are left: the end game's own failures use them up.
    const budget = new BudgetRepository(database.pool);
    const ceiling = attemptCeilingForPhase(await budget.readPinnedBasis(debate.runId), "SERVE");
    await useUp(debate.runId, ceiling - 4);
    const told = lastTries();
    await lost("POST_COMPOSE_R9:");
    expect(told.map(({ reason, turn }) => [reason, turn])).toEqual([["ATTEMPT_CEILING", 0]]);
    // The site took those over, so the run has attempts again, and this turn is not its last.
    expect(await budget.countRunModelAttempts(debate.runId)).toBeLessThan(ceiling);
    // The end game's writers would still answer nothing usable: asked again, they would use those attempts up and leave none for the answer's check.
    const next = await composedPathsRunner(harness, debate, options);
    const result = await harness.completedRun(next.composed, debate, next.gates);
    expect(told.map(({ reason, turn }) => [reason, turn])).toEqual([["ATTEMPT_CEILING", 0], ["ORDINARY_ANSWER_ON_RECORD", 0]]);
    expect(next.gates.requests.filter((request) => ["END_GAME_WRITE", "REPORT_ANSWER", "REPORT_ANSWER_CHECK"].includes(request.kind)).map((request) => request.kind)).toEqual(["REPORT_ANSWER_CHECK"]);
    expect(await servedTexts(result.answerId)).not.toEqual(await pathLines(debate.runId));
    expect((await answerCharges(debate.runId)).filter((charge) => charge.person).map((charge) => charge.key)).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1"]);
  }, 1_800_000);

  it("an end game another copy stores while this one writes the ordinary answer: its texts and its structure are served and told, never ordinary text beside it", async () => {
    const other = await recipeRun("end-game-meanwhile-other", { before: faultless });
    const theirs = (await storedEndGame(other.runId))!;
    const notebook = { ...(await storedNotebook(other.runId))!, written: null };
    const book = await withRunContentLease(database.pool, [other.runId], () => readReplayBook(database.pool, other.runId, PATHS_MAIN_ANSWER_SUBJECT));
    expect([ordinaryAnswerOnRecord(book), endGameAnsweredBy(book, { contractHash: engineContractHash(), notebookHash: null })((key) => key === "COMPOSER:SYNTHESIZER:INITIAL:1").length]).toEqual([false, 1]);
    // This copy finds the debate too wide; the other copy's end game is stored while its ordinary answer is checked.
    const options: PathsDebateOptions = { label: "end-game-meanwhile", owner: own(), paths: 6, endGameAttackers: 2, purposeLines: RESULT_LINES };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    let stored: Promise<unknown> | null = null;
    const waiting = new (class extends PostgresPathResultsRepository {
      override async readEndGame(...asked: Parameters<PathResultsStore["readEndGame"]>): ReturnType<PathResultsStore["readEndGame"]> {
        await stored;
        return super.readEndGame(...asked);
      }
    })(database.pool);
    const copy = await composedPathsRunner(harness, debate, { ...options, pathResults: waiting, before: (request, chat) => {
      if (request.kind === "REPORT_ANSWER_CHECK") stored ??= repository().recordEndGame({ runId: debate.runId, version: "first", endGame: theirs, notebook });
      return tooWide(request, chat);
    } });
    const result = await harness.completedRun(copy.composed, debate, copy.gates);
    expect(await stored).toBe("RECORDED");
    expect(copy.gates.requests.filter((request) => request.kind === "REPORT_ANSWER")).toHaveLength(1);
    expect(await servedTexts(result.answerId)).toEqual([...endGamePlainTexts(theirs)]);
    const answer = (await new ServeRepository(database.pool).readAnswerProjection(result.answerId, { ownerRef: own().ownerRef, legacyAskerId: null }))!;
    expect(answer.end_game).toMatchObject({ title: theirs.title });
    expect(copy.gates.requests.filter((request) => request.kind === "STORY_PATHS").map((request) => materialOf(request).contractId)).toEqual(["story.paths.end-game.v1"]);
  }, 900_000);

  it("an end game stored while an ordinary answer is on record too: the next copy reads it first, buys no call of the answer and serves it", async () => {
    const other = await recipeRun("end-game-both-on-record-other", { before: faultless });
    const theirs = (await storedEndGame(other.runId))!;
    const options: PathsDebateOptions = { label: "end-game-both-on-record", owner: own(), paths: 6, endGameAttackers: 2, purposeLines: RESULT_LINES, before: tooWide };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    // One copy is lost after it bought the ordinary answer's writing; another stored its end game and was lost too.
    const lost = await composedPathsRunner(harness, debate, { ...options, reword: (request) => {
      if (request.callSiteKey.startsWith("POST_COMPOSE_R9:")) throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
      return request;
    } });
    expect(await endedWith(lost.composed, debate.workItemId), "the copy was lost").toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    expect(lost.gates.requests.filter((request) => ["END_GAME_WRITE", "REPORT_ANSWER"].includes(request.kind)).map((request) => request.kind)).toEqual(["REPORT_ANSWER"]);
    expect(await repository().recordEndGame({ runId: debate.runId, version: "first", endGame: theirs, notebook: (await storedNotebook(other.runId))! })).toBe("RECORDED");
    await lapse(debate.workItemId);
    const before = await answerKeys(debate.runId);
    expect(before).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1 OK"]);
    const next = await composedPathsRunner(harness, debate, options);
    const result = await harness.completedRun(next.composed, debate, next.gates);
    expect(await answerKeys(debate.runId)).toEqual(before);
    expect(await servedTexts(result.answerId)).toEqual([...endGamePlainTexts(theirs)]);
  }, 900_000);

  it("a copy whose arguing ended in a failure writes no answer and stores none", async () => {
    const options: PathsDebateOptions = { label: "end-game-arguing-failed", owner: own(), endGameAttackers: 0, purposeLines: RESULT_LINES,
      // A failure that ends a debate, met by every reply of the arguing before the call reaches the vendor.
      reword: (request: ProviderCallRequest) => {
        if (/^JUDGE:(defender|critic|cross-root):/u.test(request.callSiteKey)) {
          throw new TypedDomainError("DATABASE_POOL_FAILED", "test-layer: the arguing fails here");
        }
        return request;
      } };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    expect(await endedWith(composed, debate.workItemId)).toMatchObject({ code: "DATABASE_POOL_FAILED" });
    expect(endGameRequests(gates.requests)).toEqual([]);
    expect(await answerCalls(debate.runId)).toEqual([]);
    expect(await parts(debate.runId)).toEqual([]);
  }, 900_000);

  /** The upload that comes once this copy goes on to the answer, before its next call. */
  const beforeTheAnswer = (then: () => void): PathResultsStore => new (class extends PostgresPathResultsRepository {
    override async readEndGameTurn(...asked: Parameters<PathResultsStore["readEndGameTurn"]>): ReturnType<PathResultsStore["readEndGameTurn"]> {
      const turn = await super.readEndGameTurn(...asked);
      then();
      return turn;
    }
  })(database.pool);
  // Repairs of stage 1, Task 30.
  it.each(["last", "first"] as const)("a debate that asks for a thing does not use up its %s try on a stop", async (which) => {
    let down = true;
    const options: PathsDebateOptions = { label: `end-game-stop-${which}-try`, owner: own(), endGameAttackers: 0, purposeLines: RESULT_LINES, money: chargedMoney(),
      before: (request, chat) => down && request.kind === "END_GAME_WRITE" ? { content: "not an answer" } : faultless(request, chat) };
    const debate = which === "last" ? await toTheLastTurn(options) : (await admittedPathsRun(harness, database.pool, options)).debate;
    down = false;
    // On this try the answer is written, and the copy is lost before it is checked: the writing is on record.
    const lost = await composedPathsRunner(harness, debate, { ...options, reword: (request) => {
      if (request.callSiteKey.startsWith("POST_COMPOSE_R9:")) throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
      return request;
    } });
    expect(await endedWith(lost.composed, debate.workItemId), "the copy was lost").toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    await lapse(debate.workItemId);
    const told = lastTries();
    const upload = createRunnerRetirementSignal();
    const stopped = await composedPathsRunner(harness, debate, { ...options, retirement: upload, pathResults: beforeTheAnswer(() => { upload.stopCalls(); }) });
    expect(await endedWith(stopped.composed, debate.workItemId)).toMatchObject({ code: "RUNNER_RETIRING" });
    expect([told, await compositions(debate.runId), await parts(debate.runId)]).toEqual([[], [], []]);
    await lapse(debate.workItemId);
    const paidBefore = await answerCharges(debate.runId);
    const next = await composedPathsRunner(harness, debate, options);
    const result = await harness.completedRun(next.composed, debate, next.gates);
    expect(kindsOf(next.gates.requests), "the writing is read back, only its check is asked").toEqual(["END_GAME_CHECK"]);
    expect(await servedTexts(result.answerId)).toEqual([...endGamePlainTexts((await storedEndGame(debate.runId))!)]);
    // One writing and one check are the person's, whatever tries went before.
    const person = (await answerCharges(debate.runId)).filter((charge) => charge.person).map((charge) => charge.key);
    expect(person).toHaveLength(2);
    expect(paidBefore.filter((charge) => charge.person)).toHaveLength(1);
  }, 1_800_000);

  /*
   * Stage 2, Task 35a. A thorough debate marked at Start (`held_rounds`) argues one of its two extra rounds; the other waits for what is left
   * open. Every call is charged as it is made, so a round nobody argues costs nobody anything.
   */
  describe("half of the extra rounds are held", () => {
    const THOROUGH = Object.freeze({ depth: 2, settings: Object.freeze({ ...PATHS_SETTINGS, scrutiny: "deep" as const }) });
    const MARK = Object.freeze({ held_rounds: true });
    const SCRUTINY = pathsShapeOf("plus", 3, "MENU", PANEL_REFS.length, THOROUGH.settings);
    /** Which extra round a call argues, 1 or 2 (its key names the round, counted on from the debate's depth); null for any other call. */
    const extraRoundOf = (key: string): number | null => {
      const round = Number(/^JUDGE:(?:defender|critic):root\d+:r(\d+):p\d+/u.exec(key)?.[1] ?? 0) - THOROUGH.depth;
      return round > 0 ? round : null;
    };
    /** The answered calls of the first and of the second extra round: a reply and a defence on six points are twelve. */
    const extraCalls = async (runId: string) => {
      const rounds = (await harness.modelCalls(runId)).filter((call) => call.outcome === "OK").map((call) => extraRoundOf(call.call_site_key));
      expect(rounds.every((round) => round === null || round <= 2)).toBe(true);
      return [1, 2].map((round) => rounds.filter((one) => one === round).length);
    };
    /** Every charge of the run beside the call it is for, and whether the person pays it. */
    const charges = async (runId: string) => (await q(database.pool, `SELECT entry.call_site_key AS key, entry.outcome, spend.charge_micros::int AS micros,
        NOT EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS waiver WHERE waiver.attempt_id = spend.attempt_id) AS person
      FROM ledger.model_spend AS spend JOIN ledger.ledger_entry AS entry ON entry.run_id = spend.run_id AND entry.attempt_id = spend.attempt_id
      WHERE spend.run_id=$1 AND entry.action_kind='MODEL_CALL'`, runId)).map((row) => row as { key: string; outcome: string; micros: number; person: boolean });
    const extraMicros = async (runId: string) => (await charges(runId)).filter((charge) => charge.person && extraRoundOf(charge.key) !== null)
      .reduce((sum, charge) => sum + charge.micros, 0);
    const answeredTwice = async (runId: string) => {
      const answered = (await harness.modelCalls(runId)).filter((call) => call.outcome === "OK").map((call) => call.call_site_key);
      return answered.filter((key, at) => answered.indexOf(key) !== at);
    };

    it("a thorough debate with the mark argues the first round alone and is charged for it alone; without it, both; the receipt says two in both", async () => {
      expect([SCRUTINY.scrutinyRoundsPerPoint, SCRUTINY.scrutinyPointsPerDebate]).toEqual([2, 6]);
      const marked = await recipeRun("held-rounds-marked", { ...THOROUGH, askContract: MARK, money: chargedMoney(), before: faultless });
      const unmarked = await recipeRun("held-rounds-unmarked", { ...THOROUGH, money: chargedMoney(), before: faultless });
      expect(await extraCalls(marked.runId)).toEqual([12, 0]);
      expect(await extraCalls(unmarked.runId)).toEqual([12, 12]);
      // One call is 150 (above): the person pays the round that was argued, and no charge stands for the one that was not.
      expect([await extraMicros(marked.runId), await extraMicros(unmarked.runId)]).toEqual([12 * 150, 24 * 150]);
      const total = async (runId: string) => (await charges(runId)).filter((charge) => charge.person).reduce((sum, charge) => sum + charge.micros, 0);
      expect(await total(marked.runId)).toBeLessThan(await total(unmarked.runId));
      for (const run of [marked, unmarked]) {
        // One charge for each call the run made, and none beside them (the story's calls have a purse of their own in this test).
        expect((await charges(run.runId)).length).toBe((await harness.modelCalls(run.runId)).filter((call) => !call.call_site_key.startsWith("STORY")).length);
        expect(await answeredTwice(run.runId)).toEqual([]);
        expect(await parts(run.runId)).toEqual(["endgame:first", "notebook:first"]);
        // What was paid for stays the ceiling: the receipt's rounds are the same.
        const [basis] = await q(database.pool, `SELECT envelope_basis FROM core.run WHERE run_id=$1`, run.runId);
        expect(JSON.stringify(basis)).toContain('"scrutiny_rounds_per_point":2');
      }
    }, 900_000);

    it.each([["Free", { plan: "free" as const, endGameAttackers: 0 }], ["a quick look on Plus", {}]] as const)(
      "%s has no extra round to hold: the same calls with the mark as without", async (name, plan) => {
        const kindsOfCalls = async (runId: string) => {
          const counted: Record<string, number> = {};
          for (const call of await harness.modelCalls(runId)) {
            // A close score asks one AI more, by whichever AIs the run's id seats; a review's key names the point by its id.
            if (call.call_site_key.startsWith("PANEL")) continue;
            const kind = `${/^JUDGE:review/u.exec(call.call_site_key)?.[0] ?? call.call_site_key} ${call.outcome}`;
            counted[kind] = (counted[kind] ?? 0) + 1;
          }
          return counted;
        };
        const label = `held-rounds-none-${name === "Free" ? "free" : "quick"}`;
        const marked = await recipeRun(`${label}-marked`, { ...plan, askContract: MARK, before: faultless });
        const unmarked = await recipeRun(label, { ...plan, before: faultless });
        expect(await kindsOfCalls(marked.runId)).toEqual(await kindsOfCalls(unmarked.runId));
      }, 900_000);

    /** A copy lost after eight calls of extra round `round` (six replies at most go together, so one at least was answered); `older`: a release that knows no held round. */
    const lostIn = async (debate: AdmittedRun, options: PathsDebateOptions, round: number, older = false) => {
      const asked = new Set<string>();
      const read = RunRepository.prototype.readStoredAsk;
      const spy = older ? vi.spyOn(RunRepository.prototype, "readStoredAsk").mockImplementation(async function (this: RunRepository, runId: string) {
        const stored = await read.call(this, runId);
        if (stored === null) return null;
        const { held_rounds: _unknown, ...askContract } = stored.askContract;
        return { ...stored, askContract };
      }) : null;
      try {
        const lost = await composedPathsRunner(harness, debate, { ...options, reword: (request) => {
          if (extraRoundOf(request.callSiteKey) === round) asked.add(request.callSiteKey);
          if (asked.size > 8) throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
          return request;
        } });
        expect(await endedWith(lost.composed, debate.workItemId), "the copy was lost").toMatchObject({ code: "RUNNER_CLAIM_LOST" });
        // What it had already sent lands before the next copy looks, as in `lostPathsCopy`.
        for (const until = Date.now() + 30_000; !lost.gates.arrivals.every((arrival) => arrival.answeredAt !== null);) {
          if (Date.now() > until) throw new Error("test: the lost copy's calls did not settle within 30 s");
          await new Promise((resolve) => { setTimeout(resolve, 100); });
        }
        await new Promise((resolve) => { setTimeout(resolve, 1_000); });
      } finally {
        spy?.mockRestore();
      }
      await lapse(debate.workItemId);
    };

    it("stopped inside its extra round and taken on by another copy: the mark is read again, one round in all, and no call is paid twice", async () => {
      const options: PathsDebateOptions = { label: "held-rounds-resumed", owner: own(), endGameAttackers: 2, purposeLines: RESULT_LINES, ...THOROUGH, askContract: MARK,
        money: chargedMoney(), before: faultless };
      const { debate } = await admittedPathsRun(harness, database.pool, options);
      await lostIn(debate, options, 1);
      const [first] = await extraCalls(debate.runId);
      expect(first).toBeGreaterThan(0);
      expect(first).toBeLessThan(12);
      const next = await composedPathsRunner(harness, debate, options);
      await harness.completedRun(next.composed, debate, next.gates);
      expect(await extraCalls(debate.runId)).toEqual([12, 0]);
      expect(await answeredTwice(debate.runId)).toEqual([]);
      expect(await extraMicros(debate.runId)).toBe(12 * 150);
    }, 900_000);

    it("begun by a release that knows no held round and stopped in its second: this release keeps both, so what the person paid for is used", async () => {
      const options: PathsDebateOptions = { label: "held-rounds-older-release", owner: own(), endGameAttackers: 2, purposeLines: RESULT_LINES, ...THOROUGH, askContract: MARK,
        money: chargedMoney(), before: faultless };
      const { debate } = await admittedPathsRun(harness, database.pool, options);
      await lostIn(debate, options, 2, true);
      const [, second] = await extraCalls(debate.runId);
      expect(second).toBeGreaterThan(0);
      expect(second).toBeLessThan(12);
      const next = await composedPathsRunner(harness, debate, options);
      await harness.completedRun(next.composed, debate, next.gates);
      expect(await extraCalls(debate.runId)).toEqual([12, 12]);
      expect(await answeredTwice(debate.runId)).toEqual([]);
      expect(await extraMicros(debate.runId)).toBe(24 * 150);
    }, 900_000);
  });
});

/*
 * Repairs of stage 1, Tasks 21 and 30: A STOP IS NEVER STORED AS A RESULT. A copy that must stop (its release retiring for an upload, its
 * claim lost, its time up, the month's pause) leaves nothing of what it was in the middle of: the next copy reads back what was answered and
 * asks what was not, each question paid once. A copy that is killed stores nothing by itself (the control).
 */
describe("a stop is never stored as a result (repairs of stage 1, Tasks 21 and 30)", () => {
  const ROUND_ONE = "MAP:gap-paths:1";
  const ROUND_TWO = "MAP:gap-paths:2";
  const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
  /** The pause is on record before the debate stops, as `MonthPause` does it: a runner takes a debate with no pause on record up again by itself. */
  const stopAtTheMonthWall = async (runId: string): Promise<never> => {
    expect(["RECORDED", "ALREADY_PAUSED"]).toContain(await new PostgresDigModelRunnerRepository(database.pool).recordPause({ runId, reason: "MONTH_WALL",
      resumableAt: new Date(Date.now() + 3_600_000), plannedCalls: 1, plannedSearches: 0, plannedMicros: 1 }));
    throw monthPausedStop();
  };
  /** The person's own Continue, once their month has room again. */
  const pressContinue = async (debate: AdmittedRun): Promise<void> => {
    expect(await continuePausedRun({ ownerRef: own().ownerRef, runId: debate.runId, now: new Date(Date.now() + 7_200_000) },
      new PostgresDigModelRepository(database.pool), { monthHasRoom: async () => true })).toEqual({ kind: "CONTINUING" });
  };
  /** Every call charged through the run's guard; `paused()`: the month wall refuses the next try, as `withMonthPause` does. */
  const money = (paused: () => boolean = () => false): PreviewRunnerMoney => {
    const guard = new CostEnvelopeGuard({ store: new PostgresModelSpendStore(database.pool), policy: { perRunCeilingMicros: 1_000_000_000,
      dailyCeilingMicros: Number.MAX_SAFE_INTEGER, serveReserveBasisPoints: 8_000, serveOverrunBasisPoints: 0 }, inFlight: createRunInFlight() });
    const admitAll: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, recordCall: () => undefined, assertUsageReported: () => undefined };
    return { buildCostEnvelopeSeam: () => (runId, phase, sharedWall) => {
      const seam = guard.providerSeam({ runId, price: PRICE, requireReportedUsage: true, phase, sharedWall });
      return { ...seam, assertCallAllowed: async (projection: Parameters<ProviderCostEnvelopeSeam["assertCallAllowed"]>[0]) => {
        if (paused()) await stopAtTheMonthWall(runId);
        return seam.assertCallAllowed(projection);
      } };
    }, buildStoryCostEnvelopeSeam: () => () => admitAll, providerPrices: new Map(TARGETS.map((target) => [target.providerRef, PRICE])) };
  };
  const repository = () => new PostgresPathResultsRepository(database.pool);
  const gapRows = (runId: string) => q(database.pool, `SELECT run_id FROM core.path_gap_round WHERE run_id=$1`, runId);
  const gapPoints = async (runId: string) => (await repository().readPathGapRound(runId))!.round.points.map((point) => point.text);
  /** The charged tries at the sites `sites` names, in order: "KEY person" while the person pays the try, "KEY site" once the site took it over. */
  const chargesAt = async (runId: string, sites: RegExp) => (await q(database.pool, `SELECT entry.call_site_key AS key, EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver
      AS waiver WHERE waiver.attempt_id = spend.attempt_id) AS site
    FROM ledger.model_spend AS spend JOIN ledger.ledger_entry AS entry ON entry.run_id = spend.run_id AND entry.attempt_id = spend.attempt_id
    WHERE spend.run_id=$1 AND entry.action_kind='MODEL_CALL' ORDER BY entry.sequence`, runId))
    .filter((row) => sites.test(String(row.key))).map((row) => `${String(row.key)} ${row.site === true ? "site" : "person"}`);
  const gapCharges = (runId: string) => chargesAt(runId, /^MAP:gap-paths:/u);
  /** The gap questions that reached a gate. */
  const gapAsked = (requests: readonly GateRecord[]) => requests.filter((request) => request.kind === "PATH_GAP").length;
  const lapse = (workItemId: string) => database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second'
    WHERE work_item_id = $1`, [workItemId]);
  type Copy = Awaited<ReturnType<typeof composedPathsRunner>>;
  const ended = (copy: Copy, debate: AdmittedRun, task?: Parameters<Copy["composed"]["runner"]["executeWorkItem"]>[1]) =>
    copy.composed.runner.executeWorkItem(debate.workItemId, task).then((result): unknown => result, (error: unknown) => error);
  const admitted = async (label: string) => {
    const options: PathsDebateOptions = { label, owner: own(), money: money() };
    return { options, debate: (await admittedPathsRun(harness, database.pool, options)).debate };
  };
  /** The copy that goes on, to the debate's answer. */
  const goesOn = async (debate: AdmittedRun, options: PathsDebateOptions) => {
    await lapse(debate.workItemId);
    const next = await composedPathsRunner(harness, debate, options);
    const result = await harness.completedRun(next.composed, debate, next.gates);
    return { ...next, result };
  };
  /** A store that tells when the gap round is about to be asked. */
  const beforeTheGapRound = (then: () => void): PathResultsStore => new (class extends PostgresPathResultsRepository {
    override async readPathGapRound(...asked: Parameters<PathResultsStore["readPathGapRound"]>): ReturnType<PathResultsStore["readPathGapRound"]> {
      const stored = await super.readPathGapRound(...asked);
      then();
      return stored;
    }
  })(database.pool);

  it("a copy stopped in round 1 of the gap round stores no round; the next copy asks both and each is charged once", async () => {
    const { debate, options } = await admitted("gap-stopped-one");
    const upload = createRunnerRetirementSignal();
    const stopped = await composedPathsRunner(harness, debate, { ...options, retirement: upload, pathResults: beforeTheGapRound(() => { upload.stopCalls(); }) });
    expect(await ended(stopped, debate)).toMatchObject({ code: "RUNNER_RETIRING" });
    expect(gapAsked(stopped.gates.requests)).toBe(0);
    expect(await gapRows(debate.runId), "a stop is no round").toEqual([]);
    const next = await goesOn(debate, options);
    expect(gapAsked(next.gates.requests)).toBe(2);
    expect(new Set(await gapPoints(debate.runId)).size).toBe(2);
    expect(await gapCharges(debate.runId)).toEqual([`${ROUND_ONE} person`, `${ROUND_TWO} person`]);
  }, 900_000);

  it("a copy stopped in round 2 stores no round; the next copy reads round 1 back and asks round 2 alone", async () => {
    const { debate, options } = await admitted("gap-stopped-two");
    const upload = createRunnerRetirementSignal();
    // The upload comes while round 1's question is with its AI: that call settles, round 2's is never sent.
    const stopped = await composedPathsRunner(harness, debate, { ...options, retirement: upload,
      before: (request) => { if (request.kind === "PATH_GAP") upload.stopCalls(); return null; } });
    expect(await ended(stopped, debate)).toMatchObject({ code: "RUNNER_RETIRING" });
    expect(gapAsked(stopped.gates.requests)).toBe(1);
    expect(await gapRows(debate.runId), "half a round is no round").toEqual([]);
    expect(await gapCharges(debate.runId)).toEqual([`${ROUND_ONE} person`]);
    const next = await goesOn(debate, options);
    expect(gapAsked(next.gates.requests)).toBe(1);
    expect(new Set(await gapPoints(debate.runId)).size).toBe(2);
    expect(await gapCharges(debate.runId)).toEqual([`${ROUND_ONE} person`, `${ROUND_TWO} person`]);
  }, 900_000);

  it("a copy killed between the rounds: round 1 is read back, only round 2 is asked", async () => {
    const { debate, options } = await admitted("gap-killed");
    const died = new Error("test-layer: the process died here");
    // A copy that is killed writes nothing more.
    const dead = new (class extends PostgresPathResultsRepository {
      override async recordPathGapRound(): ReturnType<PathResultsStore["recordPathGapRound"]> { throw died; }
    })(database.pool);
    const killed = await composedPathsRunner(harness, debate, { ...options, pathResults: dead,
      reword: (request) => { if (request.callSiteKey === ROUND_TWO) throw died; return request; } });
    expect(await ended(killed, debate)).toBeInstanceOf(Error);
    expect(await gapRows(debate.runId)).toEqual([]);
    const next = await goesOn(debate, options);
    expect(gapAsked(next.gates.requests)).toBe(1);
    expect(new Set(await gapPoints(debate.runId)).size).toBe(2);
    expect(await gapCharges(debate.runId)).toEqual([`${ROUND_ONE} person`, `${ROUND_TWO} person`]);
  }, 900_000);

  it.each(["a lost claim", "the time limit", "the month's pause"] as const)("%s in round 2: no round is stored either", async (stop) => {
    const { debate, options } = await admitted(`gap-stop-${stop.replace(/[^a-z]+/gu, "-")}`);
    const late = new AbortController();
    let paused = false;
    const copy = await composedPathsRunner(harness, debate, { ...options, money: money(() => paused),
      before: (request) => {
        if (request.kind !== "PATH_GAP") return null;
        if (stop === "the time limit") late.abort();
        paused = stop === "the month's pause";
        return null;
      },
      reword: (request) => {
        if (request.callSiteKey !== ROUND_TWO || stop !== "a lost claim") return request;
        throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
      } });
    expect(await ended(copy, debate, { executionLimitMs: 3_600_000, signal: late.signal })).toMatchObject(stop === "a lost claim" ? { code: "RUNNER_CLAIM_LOST" }
      : stop === "the time limit" ? { code: "RUNNER_TIME_LIMIT_REACHED" } : { kind: "MONTH_PAUSED" });
    expect(gapAsked(copy.gates.requests)).toBe(1);
    expect(await gapRows(debate.runId)).toEqual([]);
  }, 900_000);

  it("round 1 cut off after a charged try: the same AI answers on the next copy, the site takes the old charge and the person pays the new one", async () => {
    const { debate, options } = await admitted("gap-cut-off");
    let paused = false;
    const cut = await composedPathsRunner(harness, debate, { ...options, money: money(() => paused), before: (request) => {
      if (request.kind !== "PATH_GAP") return null;
      paused = true;
      return { content: "not a list of points" };
    } });
    expect(await ended(cut, debate)).toMatchObject({ kind: "MONTH_PAUSED" });
    expect(await gapRows(debate.runId)).toEqual([]);
    expect(await gapCharges(debate.runId)).toEqual([`${ROUND_ONE} person`]);
    await pressContinue(debate);
    const next = await goesOn(debate, options);
    expect(gapAsked(next.gates.requests)).toBe(2);
    expect(await gapCharges(debate.runId)).toEqual([`${ROUND_ONE} site`, `${ROUND_ONE} person`, `${ROUND_TWO} person`]);
  }, 900_000);

  it("round 1 cut off after a charged try, and nobody answers it when the debate goes on: the round is stored, and the old charge is the site's", async () => {
    const { debate, options } = await admitted("gap-cut-off-nobody");
    let paused = false;
    const cut = await composedPathsRunner(harness, debate, { ...options, money: money(() => paused), before: (request) => {
      if (request.kind !== "PATH_GAP") return null;
      paused = true;
      return { content: "not a list of points" };
    } });
    expect(await ended(cut, debate)).toMatchObject({ kind: "MONTH_PAUSED" });
    expect(await gapCharges(debate.runId)).toEqual([`${ROUND_ONE} person`]);
    await pressContinue(debate);
    await goesOn(debate, { ...options, before: (request) => request.kind === "PATH_GAP" ? { gateRefuses: "MODEL_NOT_ALLOWED" } : null });
    expect(await gapRows(debate.runId)).toHaveLength(1);
    expect(await gapPoints(debate.runId)).toEqual([]);
    expect((await gapCharges(debate.runId)).filter((charge) => charge.endsWith(" person"))).toEqual([]);
    expect((await gapCharges(debate.runId))[0]).toBe(`${ROUND_ONE} site`);
  }, 900_000);

  it("a copy lost after its gap round is stored: the next one reads the round, and its questions stay the person's", async () => {
    const { debate, options } = await admitted("gap-stored-then-lost");
    await lostAt(debate, options, "JUDGE");
    expect(await gapRows(debate.runId)).toHaveLength(1);
    await goesOn(debate, options);
    expect(await gapCharges(debate.runId)).toEqual([`${ROUND_ONE} person`, `${ROUND_TWO} person`]);
  }, 900_000);

  it("a round no AI answered is still a round: an ordinary failure is stored and never asked again", async () => {
    const { debate, options } = await admitted("gap-ordinary-failure");
    const run = await goesOn(debate, { ...options, before: (request) => request.kind === "PATH_GAP" ? { gateRefuses: "MODEL_NOT_ALLOWED" } : null });
    expect(run.result.kind).toBe("COMPLETED");
    expect(await gapRows(debate.runId)).toHaveLength(1);
    expect(await gapPoints(debate.runId)).toEqual([]);
  }, 900_000);

  /** One path, so that no other path's calls are still being made when the stop comes. */
  const onePath = async (label: string) => {
    const options: PathsDebateOptions = { label, owner: own(), paths: 1, money: money() };
    return { options, debate: (await admittedPathsRun(harness, database.pool, options)).debate };
  };
  /** A first copy lost at its first call whose site starts with `site`: what it got answered before stays on record, and so does what it had sent. */
  const lostAt = async (debate: AdmittedRun, options: PathsDebateOptions, site: string) => {
    const copy = await composedPathsRunner(harness, debate, { ...options, reword: (request) => {
      if (request.callSiteKey.startsWith(site)) throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
      return request;
    } });
    expect(await ended(copy, debate), "the first copy was lost").toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    // A lost copy leaves the calls it sent running: they land before the next copy reads the record, as `lostPathsCopy` waits for them.
    for (const until = Date.now() + 30_000; !copy.gates.arrivals.every((arrival) => arrival.answeredAt !== null);) {
      if (Date.now() > until) throw new Error("test: the lost copy's calls did not settle within 30 s");
      await new Promise((resolve) => { setTimeout(resolve, 100); });
    }
    await new Promise((resolve) => { setTimeout(resolve, 1_000); });
    await lapse(debate.workItemId);
  };
  const outcomeRows = async (runId: string) => (await q(database.pool, `SELECT path_id, state FROM core.path_outcome WHERE run_id=$1 ORDER BY path_id`, runId))
    .map((row) => `${String(row.path_id)} ${String(row.state)}`);
  const answersOf = (runId: string) => q(database.pool, `SELECT fact_bundle_id FROM serve.fact_bundle WHERE run_id=$1`, runId);
  /** The upload that comes once the path's answer is about to be written: its row was looked for twice, by its chain and by its writing. */
  const beforeThePathIsWritten = (then: () => void): PathResultsStore => {
    let looked = 0;
    return new (class extends PostgresPathResultsRepository {
      override async readPathOutcomes(...asked: Parameters<PathResultsStore["readPathOutcomes"]>): ReturnType<PathResultsStore["readPathOutcomes"]> {
        const stored = await super.readPathOutcomes(...asked);
        looked += 1;
        if (looked === 2) then();
        return stored;
      }
    })(database.pool);
  };

  it("a stop met while a path's recorded answers are read back is kept: nothing is stored for the path, and the copy ends with that stop; the next copy then writes that path from the recorded answer: no second call, no second charge", async () => {
    const { debate, options } = await onePath("stop-path-read-back");
    await lostAt(debate, options, "PATH_OUTCOME:CHECKER:");
    expect(await chargesAt(debate.runId, /PATH_OUTCOME:/u)).toEqual(["PATH_OUTCOME:WRITER:1:1 person"]);
    expect(await outcomeRows(debate.runId)).toEqual([]);
    const upload = createRunnerRetirementSignal();
    const stopped = await composedPathsRunner(harness, debate, { ...options, retirement: upload, pathResults: beforeThePathIsWritten(() => { upload.stopCalls(); }) });
    expect(await ended(stopped, debate)).toMatchObject({ code: "RUNNER_RETIRING" });
    expect(await outcomeRows(debate.runId), "a stop is no answer of the path").toEqual([]);
    expect(await answersOf(debate.runId)).toEqual([]);
    const next = await goesOn(debate, options);
    expect(next.gates.requests.filter((request) => request.kind.startsWith("PATH_OUTCOME_")).map((request) => request.kind)).toEqual(["PATH_OUTCOME_CHECKER"]);
    expect(await outcomeRows(debate.runId)).toEqual(["b1 READY"]);
    expect(await chargesAt(debate.runId, /PATH_OUTCOME:/u)).toEqual(["PATH_OUTCOME:WRITER:1:1 person", "PATH_OUTCOME:CHECKER:1:1 person"]);
  }, 900_000);

  it("a stop before the main answer's next call: no answer is served, never the paths' own lines; the next copy finishes the answer it holds", async () => {
    const { debate, options } = await onePath("stop-main-answer");
    await lostAt(debate, options, "POST_COMPOSE_R9:");
    const MAIN = /^(?:REPAIR:STRUCTURE:)?(?:COMPOSER|POST_COMPOSE_R9):/u;
    expect(await chargesAt(debate.runId, MAIN)).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1 person"]);
    // The upload comes once the path is done (its last marks are written) and before the main answer's first call.
    const upload = createRunnerRetirementSignal();
    const marked = new (class extends PostgresPathProgressRepository {
      override async recordPathPointMark(...asked: Parameters<PathProgressStore["recordPathPointMark"]>): ReturnType<PathProgressStore["recordPathPointMark"]> {
        const recorded = await super.recordPathPointMark(...asked);
        if (asked[0].mark === "FOUND") upload.stopCalls();
        return recorded;
      }
    })(database.pool);
    const stopped = await composedPathsRunner(harness, debate, { ...options, retirement: upload, pathProgress: marked });
    expect(await ended(stopped, debate)).toMatchObject({ code: "RUNNER_RETIRING" });
    expect(upload.callsStopped()).toBe(true);
    expect(await answersOf(debate.runId), "nothing is served").toEqual([]);
    const next = await goesOn(debate, options);
    expect(next.gates.requests.filter((request) => request.kind.startsWith("REPORT_ANSWER")).map((request) => request.kind)).toEqual(["REPORT_ANSWER_CHECK"]);
    const served = (await new ServeRepository(database.pool).readAnswerProjection(next.result.answerId, { ownerRef: own().ownerRef, legacyAskerId: null }))!;
    const line = (await repository().readPathOutcomes(debate.runId)).get("b1" as PathId)!.text!.line;
    expect(served.composed_text.map((segment) => segment.text)).not.toEqual([line]);
    expect(await chargesAt(debate.runId, MAIN)).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1 person", "POST_COMPOSE_R9:EVALUATOR:1 person"]);
  }, 900_000);

  it("a stop met by the arguing's recorded answers ends the arguing, and no judge is recorded as failed for it", async () => {
    const { debate, options } = await onePath("stop-arguing");
    await lostAt(debate, options, "JUDGE:review:");
    const nodes = () => q(database.pool, `SELECT node_id FROM core.node WHERE run_id=$1`, debate.runId);
    const judged = () => q(database.pool, `SELECT node_id FROM ledger.reduced_judgement WHERE run_id=$1`, debate.runId);
    const panel = async () => (await harness.modelCalls(debate.runId)).filter((call) => call.call_site_key.startsWith("PANEL:"));
    const before = { nodes: (await nodes()).length, judged: (await judged()).length };
    expect(await panel()).not.toEqual([]);
    // The path's opening is read back from the record; the upload comes before its first judge is.
    let asked = 0;
    const stopped = await composedPathsRunner(harness, debate, { ...options, retirement: { claimsStopped: () => false, callsStopped: () => (asked += 1) > 1 } });
    expect(await ended(stopped, debate)).toMatchObject({ code: "RUNNER_RETIRING" });
    expect(asked).toBeGreaterThan(1);
    expect(stopped.gates.requests.filter((request) => request.kind !== "PROBE")).toEqual([]);
    expect({ nodes: (await nodes()).length, judged: (await judged()).length }, "nothing of this copy is saved").toEqual(before);
    expect(await outcomeRows(debate.runId)).toEqual([]);
    expect(await answersOf(debate.runId)).toEqual([]);
    await goesOn(debate, options);
    const answered = (await panel()).filter((call) => call.outcome === "OK").map((call) => `${call.call_site_key} ${call.actor_ref}`);
    expect(answered.filter((call, at) => answered.indexOf(call) !== at), "no judge is asked twice").toEqual([]);
  }, 900_000);
});

/*
 * The end game, stage 1, Task 10: THE ANSWER CARRIES THE RESULT, WHICH IS THE ANSWER. What the run stored for the version whose text is served is
 * served as `Answer.end_game`, last, read inside the answer's own lease (so a read inside a caller's lease, the publication's, carries it too),
 * and the data export's own answer read holds it. A judgement debate's answer is today's: it has the shape read before the answer carried anything
 * (every member in its order, tests/fixtures/serve-answer-result). The versions, the advice line and the refusals run on stored rows in
 * tests/integration/end-game-serve-database.test.ts.
 */
describe("the answer carries the result (the end game, stage 1, Task 10)", () => {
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

  it("a debate that asks for a thing: the answer serves the stored end game last, beside its own plain texts, the whole answer parses, a read inside a caller's lease carries it, and the export's answer read holds it", async () => {
    const options: PathsDebateOptions = { label: "paths-result-served", owner: own(), endGameAttackers: 0, purposeLines: RESULT_LINES };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    const run = await harness.completedRun(composed, debate, gates);
    expect(run.kind).toBe("COMPLETED");
    const stored = await new PostgresPathResultsRepository(database.pool).readEndGame(debate.runId, "first");
    expect(stored).not.toBeNull();
    const answer = await serve().readAnswerProjection(run.answerId, ownership());
    expect(answer?.end_game).toEqual(stored);
    expect(answer!.composed_text.map((segment) => segment.text)).toEqual([...endGamePlainTexts(stored!)]);
    expect(Object.keys(answer!).at(-1)).toBe("end_game");
    for (const key of ["advice_line", "result"]) expect(Object.hasOwn(answer!, key)).toBe(false);
    expect(AnswerSchema.safeParse(answer).success).toBe(true);
    // The publication reads the answer inside its own lease over the run: no main-answer version is read there, so the first's text and structure are.
    const leased = await withRunContentLease(database.pool, [debate.runId], () => serve().readAnswerProjection(run.answerId, ownership()));
    expect(leased?.end_game).toEqual(stored);
    // The data export reads each answer through the owner's read (apps/api/src/data-export/owner-view-adapter.ts), parsed by AnswerSchema.
    const exported = await new OwnerViewAdapter({ application: { readAnswer: (answerId: string, _session: unknown, version: number | undefined,
      access: { ownerRef: string; legacyAskerId: null }) => serve().readAnswerProjection(answerId, access, version) } } as never,
    { exists: async () => true }, { readStates: async () => [] }).readAnswer(own().ownerRef, run.answerId, answer!.answer_version);
    expect((exported as { end_game?: unknown }).end_game).toEqual(stored);
    expect(JSON.stringify(exported)).not.toContain("notebook");
  }, 900_000);

  it("a judgement debate: the answer is today's byte for byte, with no end game, no advice line and no result", async () => {
    const options: PathsDebateOptions = { label: "paths-result-judgement", owner: own(),
      purposeLines: { answers: [{ question: "What matters most?", answer: "Keeping bills low" }] } as PurposeLines };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { gates, composed } = await composedPathsRunner(harness, debate, options);
    const run = await harness.completedRun(composed, debate, gates);
    expect(run.kind).toBe("COMPLETED");
    const before = await serve().readAnswerProjection(run.answerId, ownership());
    expect(before).not.toBeNull();
    for (const key of ["end_game", "advice_line", "result"]) expect(Object.hasOwn(before!, key)).toBe(false);
    expect(answerShape(before!)).toBe(readFileSync(NO_RESULT_FIXTURE, "utf8"));
    // Its two gap rounds ask what they asked before there were end games.
    const gaps = gates.requests.filter((request) => request.kind === "PATH_GAP" && request.answer === "OK");
    expect(gaps.map((request) => materialOf(request).contractId)).toEqual(["map.gap-paths.v1", "map.gap-paths.v1"]);
    expect(gaps.map((request) => fieldOf(request, "wanted"))).toEqual([undefined, undefined]);
    // Its run read had no word on writing or checking either: nothing of an end game is stored or minted for it.
    expect(await new ServeRepository(database.pool).readRunAnswerStep(debate.runId, ownership())).toBeNull();
  }, 900_000);
});

