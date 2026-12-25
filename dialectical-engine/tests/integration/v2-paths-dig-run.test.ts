// tests/integration/v2-paths-dig-run.test.ts (V4 start step, Task 55; spec 2026-11-03 §4.4 "Digs work the same way"). A dig of a
// path debate, end to end: the REAL runner composed as main.ts composes it on the preview (the path rewrite switched on), scripted
// gates, a migrated embedded PostgreSQL, one encrypted owner (tests/support/paths-run-harness.ts). The parent is a path debate on
// three paths; the dig joins its investigation under the parent's path b2 with three picks combined into two paths ([1, 2] and
// [3]). Each of the dig's paths is argued as its own branch with its own web search, in dig mode, its planner handed the
// investigation's digest (Task 55d: read inside the dig's own lease, each other debate under a lease of its own); no gap round; no story: the parent's
// path b2 is rewritten in its place, with the dig's own
// paths named b1 and b2, and the parent's path read from its own root in force: every point under it, without the root itself,
// whichever points its story names, and also when the parent has no story. A Free dig makes no web call and no gap call.
// CI's integration job runs this file on every change (tests/ci-integration-auth.txt). Every name, question and page is made up.
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AskRequestSchema, EndGameSchema, NotebookSchema, PublicMaterialSchema, StoryBodySchema, endGamePlainTexts, type EndGame, type Notebook, type NotebookEntry, type StartPaths
} from "@debateai/contract";
import {
  MAIN_ANSWER_UPDATE_CARRIER, PATH_RESULT_CARRIERS, PATH_REWRITE_CARRIER, PUBLIC_MATERIAL_CARRIER, PostgresDigModelRunnerRepository, PostgresTreeUpdateRunnerRepository,
  PostgresDigPicksRunnerRepository, PostgresPathResultsRepository, PostgresStartPathsStore, decryptContentForRun, encryptAttestedContentForRun, endGamePartOf,
  migrate, notebookPartOf, withRunContentLease, type CryptoEnvelope, type Pool
} from "@debateai/db";
import { CostEnvelopeGuard, DIG_UPDATE_CALL_ALLOWANCES, PostgresModelSpendStore, estimateDigUpdatesMicros } from "@debateai/budget";
import { INVESTIGATION_REPORT_POLICY } from "@debateai/register";
import { TypedDomainError } from "@debateai/kernel";
import type { ProviderCallRequest, ProviderCostEnvelopeSeam } from "@debateai/providers";
import { ServeRepository } from "@debateai/serve";

/** What the runner handed the paths' web step and each path's answer so far, and each look a dig took for its public page; all pass through. */
const seen = vi.hoisted(() => ({ modes: new Map<string, Record<string, unknown>>(), others: new Map<string, unknown[]>(), looks: new Map<string, unknown[]>() }));
vi.mock("../../apps/runner/src/web-step.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../apps/runner/src/web-step.js")>();
  return { ...real, runRunnerWebStep: (input: Parameters<typeof real.runRunnerWebStep>[0]) => {
    if (input.pathsMode !== undefined && input.pathsMode !== null) seen.modes.set(input.runId, input.pathsMode as unknown as Record<string, unknown>);
    return real.runRunnerWebStep(input);
  } };
});
vi.mock("../../apps/runner/src/path-outcomes.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../apps/runner/src/path-outcomes.js")>();
  return { ...real, runPathOutcomeFor: (job: Parameters<typeof real.runPathOutcomeFor>[0], ...rest: never[]) => {
    seen.others.set(job.runId, [...(seen.others.get(job.runId) ?? []), job.otherPaths]);
    return (real.runPathOutcomeFor as (...all: unknown[]) => ReturnType<typeof real.runPathOutcomeFor>)(job, ...rest);
  } };
});
vi.mock("../../apps/runner/src/public-dig-wish.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../apps/runner/src/public-dig-wish.js")>();
  return { ...real, publicDigWish: async (...input: Parameters<typeof real.publicDigWish>) => {
    const answer = await real.publicDigWish(...input);
    seen.looks.set(input[1], [...(seen.looks.get(input[1]) ?? []), answer]);
    return answer;
  } };
});
import { endGameText } from "@debateai/story";
import { pointsOf, postgresPathRewriteSources } from "../../apps/runner/src/path-rewrite-sources.js";
import { advanceTree } from "../../apps/runner/src/path-climb.js";
import { postgresTreeUpdatePorts } from "../../apps/runner/src/path-climb-sources.js";
import { copyDigFacts } from "../../apps/runner/src/held-copy-dig.js";
import { giveBackEmptyDig, postgresEmptyDigPorts, sweepEmptyDigs, type EmptyDigPorts } from "../../apps/runner/src/empty-dig.js";
import { PATH_REWRITE_CHECKER_MODEL, PATH_REWRITE_WRITER_MODEL, composePathRewrite } from "../../apps/runner/src/path-rewrite-composition.js";
import { postgresInvestigationCloseSources } from "../../apps/runner/src/investigation-close-sources.js";
import { postgresWebStepRunReaders } from "../../apps/runner/src/web-step.js";
import { signBriefCandidatePaths, storedSetOf, verifyStartPathsAtAsk } from "../../apps/api/src/start-paths-at-ask.js";
import { newStartStepKey } from "../../apps/api/src/start-step/signing.js";
import { PICKS, CANDIDATES, digRunHarness, digSet, type LeftOutPick } from "../support/dig-run-harness.js";
import { WIDEST_ITEMS, laterStepContent, settlesOfLines } from "../support/gate-later-steps.js";
import { chargedCall, chargedDig, chargesOf, quotaOf } from "../support/empty-dig-fixture.js";
import { contractOf, team } from "../support/investigation-close-world.js";
import { OLDER_RELEASE_HASH, OWNER_CALL_CONCURRENCY, TARGETS, olderReleaseNotebook, previewDebateHarness, type PreviewRunnerMoney } from "../support/preview-debate-harness.js";
import { publicEndGame } from "../support/public-end-game-fixture.js";
import { materialOf, pathQuestionOf, pathsMenuOf, storedPathsOf } from "../support/paths-run-harness.js";
import type { GateOverride, GateRecord, GateRequest } from "../support/preview-gate-stubs.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { reviewArtifact, withRequestDerivedBearings } from "../support/reviewBearings.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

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

const own = (): StoryEncryptedOwner => owner!;
const q = (pool: Pool, sql: string, id: string) => pool.query(sql, [id]).then((result) => result.rows);
const fieldOf = (request: GateRecord, name: string): string | undefined =>
  materialOf(request).fields.find((field) => field.name === name)?.content;

/** The stand-in storyteller's line for every path (tests/support/gate-later-steps.ts): what the parent's story says of each path. */
const STORY_PATH_LINE = "This path came out where its answer so far says.";
/** The stand-in's answer so far on every path: what a path b<n> nothing rewrote yet reads as (Task 55b). */
const OUTCOME_LINE = "This path holds up so far.";
/**
 * The parent's story names every point under each of its paths (the stand-in names only the first point), so each path's points
 * hold that path's own root too, as a real storyteller's may.
 */
const citeEveryPoint = (request: GateRequest, chat: string): GateOverride | null => {
  if (request.kind !== "STORY_PATHS") return null;
  const story = JSON.parse(laterStepContent("STORY_PATHS", chat, "en")) as { short: { paths: { node_refs: string[] }[] } };
  const refs = (JSON.parse(materialOf(request).fields.find((field) => field.name === "points")?.content ?? "[]") as { ref: string }[])
    .map((point) => point.ref).slice(0, 40);
  for (const path of story.short.paths) path.node_refs = refs;
  return { content: JSON.stringify(story) };
};

const runs = digRunHarness({ harness, pool: () => database.pool, owner: own });
const { runOnFive } = runs;

/** The Plus dig's planner requests, kept for the digest case below (Task 55d). */
let plusDigPlanners: readonly GateRecord[] = [];

/** The parent path debate (Plus, three paths, no web), argued once for the whole file. */
let parentMade: ReturnType<typeof runOnFive> | null = null;
const parentDebate = () => parentMade ??= runOnFive("v2-dig-parent", { plan: "plus", count: 3, set: (runId) => storedPathsOf(runId, 3),
  before: citeEveryPoint });

/** A run's newest story: each path's id and the node ids it names. */
async function storyPathRefs(runId: string): Promise<ReadonlyMap<string, readonly string[]>> {
  const row = (await database.pool.query<{ story_id: string; content: unknown; content_ciphertext: CryptoEnvelope | null }>(
    `SELECT story_id::text AS story_id, content, content_ciphertext FROM serve.answer_story WHERE run_id=$1
      ORDER BY answer_version DESC, created_at DESC LIMIT 1`, [runId])).rows[0];
  expect(row).toBeDefined();
  const content = await withRunContentLease(database.pool, [runId], () =>
    decryptContentForRun<unknown>(database.pool, runId, "serve.answer_story", row!.story_id, row!.content_ciphertext, row!.content));
  const body = StoryBodySchema.parse((content as { body: unknown }).body);
  return new Map(body.short.paths.map((path) => [path.position_ref, path.node_refs] as const));
}

const lower = (ids: readonly string[]): string[] => ids.map((id) => id.toLowerCase());

/** Every node under `rootNodeId`, following the arrows down (core.edge), the root itself left out; lower case, sorted. */
async function idsUnderRoot(runId: string, rootNodeId: string): Promise<string[]> {
  const rows = (await database.pool.query<{ node_id: string }>(
    `WITH RECURSIVE under AS (
       SELECT edge.source_node_id FROM core.edge AS edge WHERE edge.run_id = $1 AND edge.target_node_id = $2::uuid
       UNION
       SELECT edge.source_node_id FROM core.edge AS edge JOIN under ON edge.target_node_id = under.source_node_id WHERE edge.run_id = $1)
     SELECT source_node_id::text AS node_id FROM under`, [runId, rootNodeId])).rows;
  return lower(rows.map((row) => row.node_id)).filter((id) => id !== rootNodeId.toLowerCase()).sort();
}

/** The storyteller's reply is no story at all, on every try and from every maker: the debate settles with no story to read. */
const noStory = (request: GateRequest): GateOverride | null => request.kind === "STORY_PATHS" ? { content: "This is not a story." } : null;

describe("a dig of a path debate argues its picks as paths (Task 55)", () => {
  it("the parent's path b<n>, read for a rewrite, holds every point under its own root, whichever points its story names, without that root", async () => {
    const parent = await parentDebate();
    const parentId = parent.debate.runId;
    const roots = await new PostgresPathResultsRepository(database.pool).readPathRoots(parentId);
    expect(roots.map((root) => root.pathId)).toEqual(["b1", "b2", "b3"]);
    const named = await storyPathRefs(parentId);
    const sources = postgresPathRewriteSources(database.pool);
    for (const root of roots) {
      const refs = named.get(root.pathId) ?? [];
      // The story names the path's root under it, and the other paths' roots too (every point is named under every path here).
      for (const any of roots) expect(lower(refs)).toContain(any.rootNodeId.toLowerCase());
      const path = await sources.parentPathOf({ parentRunId: parentId, positionRef: root.pathId, baseRewriteId: null });
      expect(path.positionRef).toBe(root.pathId);
      // Task 55b: nothing rewrote it yet, so its text is its answer so far, not the story's line.
      expect(path.line).toBe(OUTCOME_LINE);
      // The path is read from the debate, as the report reads it: every point under its root in force, and none of another path's.
      const read = lower(path.points.map((point) => point.id));
      const under = await idsUnderRoot(parentId, root.rootNodeId);
      expect(under.length).toBeGreaterThan(0);
      expect([...read].sort()).toEqual(under);
      for (const any of roots) expect(read).not.toContain(any.rootNodeId.toLowerCase());
    }
  }, 1_800_000);

  it("a path debate with no story is still read for a rewrite: each path's answer so far and every point under its root", async () => {
    const parent = await runOnFive("v2-dig-parent-no-story", { plan: "plus", count: 3, set: (runId) => storedPathsOf(runId, 3), before: noStory });
    const parentId = parent.debate.runId;
    // No story body was written: the storyteller never gave one.
    const stories = await database.pool.query<{ story_id: string; content: unknown; content_ciphertext: CryptoEnvelope | null }>(
      "SELECT story_id::text AS story_id, content, content_ciphertext FROM serve.answer_story WHERE run_id=$1", [parentId]);
    for (const row of stories.rows) {
      const content = await withRunContentLease(database.pool, [parentId], () =>
        decryptContentForRun<unknown>(database.pool, parentId, "serve.answer_story", row.story_id, row.content_ciphertext, row.content));
      expect((content as { body?: unknown } | null)?.body ?? null).toBeNull();
    }
    const roots = (await new PostgresPathResultsRepository(database.pool).readPathRoots(parentId)).filter((root) => !root.stale);
    expect(roots.map((root) => root.pathId)).toEqual(["b1", "b2", "b3"]);
    const sources = postgresPathRewriteSources(database.pool);
    for (const root of roots) {
      const path = await sources.parentPathOf({ parentRunId: parentId, positionRef: root.pathId, baseRewriteId: null });
      expect(path.positionRef).toBe(root.pathId);
      expect(path.line).toBe(OUTCOME_LINE);
      expect(path.answerVersion).toBeGreaterThanOrEqual(1);
      const under = await idsUnderRoot(parentId, root.rootNodeId);
      expect(under.length).toBeGreaterThan(0);
      expect(lower(path.points.map((point) => point.id)).sort()).toEqual(under);
    }
  }, 1_800_000);

  it("Plus, picks [[1, 2], [3]] under b2: roots b1 and b2, a planner a path searching in dig mode, the dig's digest, no gap round, no story, and b2 rewritten with the dig's paths b1 and b2", async () => {
    const parent = await parentDebate();
    const parentId = parent.debate.runId;
    const dig = await runOnFive("v2-dig-plus", { plan: "plus", count: 2, set: digSet, dig: { parentRunId: parentId, positionRef: "b2" }, web: "PLUS" });
    const digId = dig.debate.runId;
    // Each pick group is a path, argued from its own root.
    const roots = await q(database.pool, `SELECT path_id, root_index FROM core.path_root WHERE run_id=$1 ORDER BY root_index`, digId);
    expect(roots.map((row) => [row.path_id, row.root_index])).toEqual([["b1", 0], ["b2", 1]]);
    // Each path has its own planner (web.plan-dig, one call site a path), handed the investigation's digest field.
    const planners = dig.gates.requests.filter((request) => request.kind === "WEB_DIG_PLAN" && request.answer === "OK");
    expect(planners).toHaveLength(2);
    for (const request of planners) expect(fieldOf(request, "already_investigated")).toBeDefined();
    // The digest, as the runner's readers read the dig (outside any lease): what the investigation already looked into, the parent's story.
    const known = await postgresWebStepRunReaders(database.pool).dig(digId);
    expect(known?.mode).toBe("quick");
    expect(known?.alreadyInvestigated).not.toBe("[]");
    expect(known?.alreadyInvestigated).toContain(STORY_PATH_LINE);
    // Review of Task 55d (the b<n> rule, as read): each of the parent's paths b<n> brings the points its story names under it, without
    // that path's own root (its answer, 0160's root in force), though the story names it there too.
    const parentRoots = (await new PostgresPathResultsRepository(database.pool).readPathRoots(parentId)).filter((root) => !root.stale);
    const pointsWithoutOwnRoot: string[] = [];
    for (const [pathId, refs] of await storyPathRefs(parentId)) {
      const ownRoot = parentRoots.find((root) => root.pathId === pathId)?.rootNodeId.toLowerCase();
      expect(ownRoot).toBeDefined();
      expect(lower(refs)).toContain(ownRoot);
      pointsWithoutOwnRoot.push(...(await pointsOf(database.pool, parentId, refs.filter((id) => id.toLowerCase() !== ownRoot))).map((point) => point.text));
    }
    const digestPoints = (JSON.parse(known!.alreadyInvestigated) as { paths: { points: { text: string }[] }[] }[])
      .flatMap((debate) => debate.paths.flatMap((path) => path.points.map((point) => point.text)));
    expect([...digestPoints].sort()).toEqual([...pointsWithoutOwnRoot].sort());
    plusDigPlanners = planners;
    // Its searches are a dig's (five results each), each kept under its own path.
    expect(dig.searchModes.length).toBeGreaterThan(0);
    expect([...new Set(dig.searchModes)]).toEqual(["DIG"]);
    const searched = await q(database.pool, `SELECT DISTINCT path_ref FROM identity.web_search WHERE run_id=$1 ORDER BY path_ref`, digId);
    expect(searched.map((row) => row.path_ref)).toEqual(["b1", "b2"]);
    // No gap round, no map call.
    expect(await q(database.pool, `SELECT run_id FROM core.path_gap_round WHERE run_id=$1`, digId)).toEqual([]);
    expect(dig.calls.filter((call) => call.call_site_key.startsWith("MAP:"))).toEqual([]);
    // No story: the parent's path is rewritten in its place.
    expect(await q(database.pool, `SELECT story_id FROM serve.answer_story WHERE run_id=$1`, digId)).toEqual([]);
    expect(dig.gates.requests.filter((request) => request.kind === "STORY_PATHS" || request.kind === "STORYTELLER")).toEqual([]);
    // The rewrite's input: the dig's own paths, b1 and b2, in the person's order.
    const input = (await new PostgresDigPicksRunnerRepository(database.pool).read(digId))?.input?.value as { dig_paths: { positionRef: string }[] };
    expect(input.dig_paths.map((path) => path.positionRef)).toEqual(["b1", "b2"]);
    // The rewrite of the parent's b2: READY, its text naming the dig's paths b1 and b2.
    const rewrites = await new PostgresDigModelRunnerRepository(database.pool).readPathRewrites(parentId);
    const entry = rewrites?.paths.find((candidate) => candidate.run_id.toLowerCase() === digId.toLowerCase());
    expect(entry).toMatchObject({ position_ref: "b2", state: "READY" });
    const content = await withRunContentLease(database.pool, [digId], () => decryptContentForRun<unknown>(database.pool, digId,
      PATH_REWRITE_CARRIER, entry!.rewrite_id!, entry!.content as CryptoEnvelope, null)) as { dig_paths: { position_ref: string }[]; result?: string };
    expect(content.dig_paths.map((path) => path.position_ref)).toEqual(["b1", "b2"]);
    // What the dig gave back: the stand-in writer settled nothing and left nothing open, and b2's text moved, so code's word is NARROWED.
    expect(content.result).toBe("NARROWED");
    expect(content).not.toHaveProperty("settled");
    expect(content).not.toHaveProperty("still_open");
    // The owner's read of the parent serves it on b2's rewrite.
    const answerId = (await q(database.pool, `SELECT answer_id FROM serve.answer WHERE run_id=$1 ORDER BY answer_version DESC LIMIT 1`, parentId))[0]!.answer_id as string;
    const served = (await new ServeRepository(database.pool).readAnswerProjection(answerId, { ownerRef: own().ownerRef, legacyAskerId: null }))!;
    const b2 = served.path_rewrites?.paths.find((path) => path.position_ref === "b2");
    expect(b2?.history.find((rewrite) => rewrite.dig_run_id.toLowerCase() === digId.toLowerCase())).toMatchObject({ state: "READY", result: "NARROWED" });
    // Once a dig gave back a result, the answer says what would change it now: the cards nobody dug, the first answer's text kept.
    expect(served.open_now?.some((item) => item.kind === "CARD" && item.place === "w")).toBe(true);
    // The writer read the parent's b2 from its own root in force: every point under it, without the root itself.
    const writers = dig.gates.requests.filter((request) => request.kind === "PATH_REWRITE_WRITER" && request.answer === "OK");
    expect(writers.length).toBeGreaterThan(0);
    // The dig's own rewrite asks the v4 writer, told the point dug: three picks, so the whole path b2.
    expect(JSON.parse(fieldOf(writers[0]!, "dug") ?? "{}")).toMatchObject({ kind: "a whole path" });
    const b2Root = (await new PostgresPathResultsRepository(database.pool).readPathRoots(parentId)).find((root) => root.pathId === "b2")!;
    const [rootPoint] = await pointsOf(database.pool, parentId, [b2Root.rootNodeId]);
    const read = await postgresPathRewriteSources(database.pool).parentPathOf({ parentRunId: parentId, positionRef: "b2", baseRewriteId: null });
    const sent = JSON.parse(fieldOf(writers[0]!, "path") ?? "{}") as { points: { text: string }[] };
    expect(sent.points.map((point) => point.text)).toEqual(read.points.map((point) => point.text));
    expect(sent.points.map((point) => point.text)).not.toContain(rootPoint!.text);
    expect(JSON.parse(fieldOf(writers[0]!, "dig_paths") ?? "[]")).toHaveLength(2);
  }, 1_800_000);

  /**
   * Task 55d (the known defect Task 55's ruling left open): the runner runs the web step inside the dig's own content lease, which may
   * not widen to another debate (CONTENT_LEASE_SCOPE_EXPANSION_FORBIDDEN); the digest now reads each other debate under a lease of its
   * own, outside the dig's, so every planner the real runner calls is told what the investigation already looked into. R22 digs read
   * it the same way (tests/integration/dig-digest-in-lease.test.ts).
   */
  it("each planner of the Plus dig is told what the investigation already looked into (the parent's story)", () => {
    expect(plusDigPlanners).toHaveLength(2);
    for (const request of plusDigPlanners) {
      const digest = fieldOf(request, "already_investigated") ?? "";
      expect(digest).not.toBe("[]");
      expect(digest).toContain(STORY_PATH_LINE);
    }
  });

  /**
   * The dig brief: a dig started from its brief carries the brief's note for the debaters as a line of its question (after the person's
   * answers; apps/ui/lib/v4/askText.ts digQuestion). No sealed prompt changed: every debater and each path's answer writer read the run's
   * question line whole, and the path writer reads the dig's own question in its `dig_question` field (code's material, outside the seal).
   */
  it("a dig asked from its brief: its note for the debaters reaches every debater, each path's answer writer and the path writer", async () => {
    const parent = await parentDebate();
    // Plain labels around the note, as the harness's own questions are (its fixture composition rates only the `unknown` claim type).
    const note = "Already found: queues peak on winter mornings. Candidates to weigh: a second pier, more night ferries. Settled when one halves the morning queue.";
    const question = `preview-dig-brief-goal\n\n“preview-dig-brief-parent”\nWhich mornings? Winter mornings.\n${note}`;
    const dig = await runOnFive("v2-dig-brief", { plan: "plus", count: 2, set: digSet, dig: { parentRunId: parent.debate.runId, positionRef: "b3" }, question });
    const said = (request: GateRecord): boolean => materialOf(request).fields.some((field) => field.content.includes(note));
    const debaters = dig.gates.requests.filter((request) => request.kind === "JUDGE" && request.answer === "OK");
    expect(debaters.length).toBeGreaterThan(0);
    expect(debaters.filter((request) => !said(request))).toEqual([]);
    const answerWriters = dig.gates.requests.filter((request) => request.kind === "PATH_OUTCOME_WRITER" && request.answer === "OK");
    expect(answerWriters.length).toBeGreaterThan(0);
    expect(answerWriters.filter((request) => !said(request))).toEqual([]);
    const pathWriters = dig.gates.requests.filter((request) => request.kind === "PATH_REWRITE_WRITER" && request.answer === "OK");
    expect(pathWriters.length).toBeGreaterThan(0);
    for (const request of pathWriters) expect(fieldOf(request, "dig_question")).toBe(question);
  }, 1_800_000);

  /**
   * How wide in the dig brief, one path per candidate: a dig of the parent's "what would change the answer" card, sent with the brief's three
   * candidates signed by the brief's route and verified at Start exactly as POST /v1/asks verifies them (the set below is the verifier's own,
   * sealed as Start seals it). The real runner argues exactly those three paths, each the AI's suggestion and none the person's words, and the
   * dig writes its result: the main answer's version for the path it added (PATH_ADDED), with what the dig gave back.
   */
  it("a card dig of one path per candidate: exactly the candidates as paths, the AI's suggestions, and the dig's result written", async () => {
    const parent = await parentDebate();
    const parentId = parent.debate.runId;
    const key = newStartStepKey();
    const ownerScope = `owner:${own().ownerRef}`;
    const goal = "Which kind of winter queue is the most likely, how likely is each, and what follows from each?";
    const signed = signBriefCandidatePaths(key, { ownerScope, parentRunId: parentId, place: "w" }, CANDIDATES);
    const startPaths: StartPaths = { source: "DIG_PICKS", width: 3, chosen_by: "PERSON",
      paths: signed.map((path, at) => ({ title: path.title, question: path.question, members: [{ candidate_no: at + 1 }], combine_ref: path.ref })) };
    const ask = AskRequestSchema.parse({ question_line: goal, risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker:brief",
      composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "brief", as_of: "2026-12-03T00:00:00.000Z", steering_presets: [],
      plan_tier: "premium", steering_annotations: [], parent: { parent_run_id: parentId, places: ["w"], mode: "quick" }, start_paths: startPaths });
    const verified = verifyStartPathsAtAsk({ key, ownerScope, ask, planKey: "plus", settingsVersion: 1, widths: { options: [3, 5, 7], default: 5 },
      dig: { parentRunId: parentId, picks: [], pickAuthors: [], place: "w" }, now: new Date() });
    const dig = await runOnFive("v2-dig-brief-candidates", { plan: "plus", count: 3, set: (runId) => storedSetOf(runId, verified),
      card: { parentRunId: parentId, place: "w" }, question: goal });
    const digId = dig.debate.runId;
    // Exactly the three candidates, each argued as its own path from its own root, each the AI's suggestion with no own words.
    const roots = await q(database.pool, `SELECT path_id FROM core.path_root WHERE run_id=$1 ORDER BY root_index`, digId);
    expect(roots.map((row) => row.path_id)).toEqual(["b1", "b2", "b3"]);
    const kept = (await new PostgresStartPathsStore(database.pool).readStartPaths(digId))!;
    expect(kept.paths.map((path) => [path.pathId, path.author, path.question, path.ownWords.length])).toEqual(
      CANDIDATES.map((text, at) => [`b${String(at + 1)}`, "AI_SUGGESTION", text, 0]));
    expect(kept.paths.flatMap((path) => path.viewpoints).every((viewpoint) => !viewpoint.own)).toBe(true);
    // Every candidate reaches the debaters as the path they argue.
    const debaters = dig.gates.requests.filter((request) => request.kind === "JUDGE" && request.answer === "OK");
    for (const candidate of CANDIDATES) {
      expect(debaters.some((request) => materialOf(request).fields.some((field) => field.content.includes(candidate)))).toBe(true);
    }
    // Each path has its answer so far, and the dig's result is written: the main answer's version for the path it added, with what it gave back.
    const outcomes = await new PostgresPathResultsRepository(database.pool).readPathOutcomes(digId);
    expect([...outcomes.keys()].sort()).toEqual(["b1", "b2", "b3"]);
    const versions = ((await new PostgresTreeUpdateRunnerRepository(database.pool).readMainAnswers(parentId)) ?? [])
      .filter((row) => row.trigger_kind === "PATH_ADDED" && row.trigger_run_id.toLowerCase() === digId.toLowerCase());
    expect(versions.map((row) => row.outcome)).toEqual(["READY"]);
    const content = await withRunContentLease(database.pool, [parentId], () => decryptContentForRun<unknown>(database.pool, parentId,
      MAIN_ANSWER_UPDATE_CARRIER, versions[0]!.update_id, versions[0]!.content as CryptoEnvelope, null)) as { trigger?: string; dig_result?: { result?: string } };
    expect(content.trigger).toBe("PATH_ADDED");
    expect(content.dig_result?.result).toBeDefined();
  }, 1_800_000);

  it("a Free dig of the same debate makes no web call and no gap call, and still argues its picks as paths b1 and b2", async () => {
    const parent = await parentDebate();
    const free = await runOnFive("v2-dig-free", { plan: "free", count: 2, set: digSet, dig: { parentRunId: parent.debate.runId, positionRef: "b1" },
      web: "FREE" });
    const freeId = free.debate.runId;
    const roots = await q(database.pool, `SELECT path_id FROM core.path_root WHERE run_id=$1 ORDER BY root_index`, freeId);
    expect(roots.map((row) => row.path_id)).toEqual(["b1", "b2"]);
    expect(free.calls.filter((call) => call.call_site_key.startsWith("WEB:"))).toEqual([]);
    expect(free.gates.requests.filter((request) => request.kind.startsWith("WEB_"))).toEqual([]);
    expect(free.queries).toEqual([]);
    expect(free.searchModes).toEqual([]);
    expect(await q(database.pool, `SELECT run_id FROM core.path_gap_round WHERE run_id=$1`, freeId)).toEqual([]);
    expect(free.calls.filter((call) => call.call_site_key.startsWith("MAP:"))).toEqual([]);
    expect(free.gates.requests.filter((request) => request.kind === "PATH_GAP")).toEqual([]);
  }, 1_800_000);
});

/**
 * The end game, stage 1, Task 11: A DIG WRITES THE WHOLE ANSWER AGAIN. The parent asks for a usable thing, so its answer is an end game beside a
 * notebook. A card dig of it adds a path to the question, and the main-answer update written for that dig writes the whole answer again on
 * the dig's run, at the update's own keys, from the notebook as the dig changed it; its version keeps its own structure and notebook as two
 * sealed parts, and is what the owner's answer then serves. No version before it is changed, and a dig that cannot write one takes nothing away.
 */
describe("a dig writes the whole answer again (the end game, stage 1, Task 11)", () => {
  const { SETTLED, answerAs, cardDigOf, leftOutDigOf, longPage, notebookOf, parentOf, servedAnswer, updateCalls, updates, versionOf, versionsOf } = runs;
  const results = () => new PostgresPathResultsRepository(database.pool);
  const openedVersion = async (rootId: string, version: Readonly<{ update_id: string; content: CryptoEnvelope | null }>) =>
    await withRunContentLease(database.pool, [rootId], () => decryptContentForRun<unknown>(database.pool, rootId, MAIN_ANSWER_UPDATE_CARRIER,
      version.update_id, version.content!, null)) as Record<string, unknown>;
  const partsOf = async (rootId: string) => (await q(database.pool, `SELECT part FROM core.path_result_part WHERE run_id=$1
    AND (part LIKE 'endgame:%' OR part LIKE 'notebook:%') ORDER BY part`, rootId)).map((row) => String(row.part));
  const UPDATE_KEYS = ["ANSWER_UPDATE:ANSWER:1 OK", "ANSWER_UPDATE:ANSWER_CHECK:1 OK"];
  const keysOf = async (digId: string) => (await updateCalls(digId)).map((call) => `${call.call_site_key} ${call.outcome}`);
  const contractsOf = (dig: Awaited<ReturnType<typeof runOnFive>>) => dig.gates.requests
    .filter((request) => /^(?:REPORT_ANSWER|RESULT_|END_GAME_)/u.test(request.kind)).map((request) => materialOf(request).contractId);
  const wroteOn = (dig: Awaited<ReturnType<typeof runOnFive>>) => dig.gates.requests.filter((request) => request.kind === "END_GAME_WRITE");

  /** The debate whose paths read the web, argued once for the cases that need its pages. */
  let withPagesMade: ReturnType<typeof runOnFive> | null = null;
  const withPages = () => withPagesMade ??= parentOf("v2-dig-again-parent", { web: "PLUS", pageText: longPage });

  it("a card dig: one writing and one check on the dig's run, from the notebook; the version keeps its own parts beside its text, and the served answer is it", async () => {
    const parentId = (await withPages()).debate.runId;
    const [first, book] = [await results().readEndGame(parentId, "first"), await results().readNotebook(parentId, "first")];
    expect((await servedAnswer(parentId)).end_game).toEqual(first);
    const dig = await cardDigOf(parentId, "v2-dig-again-card", answerAs("The quay plan, again"));
    const digId = dig.debate.runId;
    // The debate's receipt names an end game, the dig's names none: what the debate was started as decides.
    expect([await receiptShapeOf(parentId), await receiptShapeOf(digId)].map((shape) => "end_game_attackers" in shape)).toEqual([true, false]);
    expect(await keysOf(digId)).toEqual(UPDATE_KEYS);
    const asked = dig.gates.requests.filter((request) => request.kind.startsWith("END_GAME_"));
    expect(asked.map((request) => materialOf(request).contractId)).toEqual(["end-game.write.after-dig.v2", "end-game.check.v1"]);
    expect(contractsOf(dig).filter((id) => /^(?:answer-update|result\.|end-game\.attack)/u.test(id))).toEqual([]);
    expect([fieldOf(asked[0]!, "wanted"), fieldOf(asked[0]!, "earlier_answer")]).toEqual(["A plan for the quay with each step in order.", endGameText(first!)]);
    const [version, ...others] = await versionOf(parentId, digId);
    expect([version!.outcome, others]).toEqual(["READY", []]);
    const [again, bookAgain] = [(await results().readEndGame(parentId, version!.update_id))!, (await results().readNotebook(parentId, version!.update_id))!];
    expect([again.title, again.asked_for]).toEqual(["The quay plan, again", first!.asked_for]);
    // The notebook goes on: every entry of the first, and what each path the dig added settles.
    expect(bookAgain.entries.slice(0, book!.entries.length)).toEqual(book!.entries);
    expect([...new Set(bookAgain.entries.slice(book!.entries.length).filter((entry) => entry.kind === "SETTLED").map((entry) => entry.path_id))].sort())
      .toEqual(["b1", "b2", "b3"].map((path) => `${path}@${digId.toLowerCase()}`));
    // The content row holds the two texts and what the dig gave back, never the parts.
    const content = await openedVersion(parentId, version!);
    expect(content.segments).toEqual([...endGamePlainTexts(again)]);
    expect(content).toMatchObject({ trigger: "PATH_ADDED", moved: "The dig added a path.", dig_result: { settled: "The queues follow the season." } });
    for (const member of ["end_game", "notebook", "result"]) expect(content).not.toHaveProperty(member);
    expect(await partsOf(parentId)).toEqual(["endgame:first", `endgame:${version!.update_id}`, "notebook:first", `notebook:${version!.update_id}`].sort());
    // The owner reads the new version, text and structure of one reply; the first is as it was.
    const served = await servedAnswer(parentId);
    expect(served.end_game).toEqual(again);
    expect(served.main_answer?.current?.segments.map((segment) => segment.text)).toEqual([...endGamePlainTexts(again)]);
    expect([await results().readEndGame(parentId, "first"), await results().readNotebook(parentId, "first")]).toEqual([first, book]);
  }, 2_400_000);

  it("a dig nobody can write takes nothing away; the next one is written from what both found; a dig nobody could check is finished later, its writing paid once", async () => {
    const parentId = (await parentOf("v2-dig-again-twice-parent")).debate.runId;
    const first = await servedAnswer(parentId);
    expect(first.end_game?.title).toBe("The quay plan");
    const unwritten = await cardDigOf(parentId, "v2-dig-again-unwritten", (request) => request.kind === "END_GAME_WRITE" ? { content: "This is not an answer." } : null);
    expect(wroteOn(unwritten).length).toBeGreaterThan(0);
    expect((await versionsOf(parentId)).filter((row) => row.outcome !== "FAILED")).toEqual([]);
    expect(await partsOf(parentId)).toEqual(["endgame:first", "notebook:first"]);
    const still = await servedAnswer(parentId);
    expect([still.end_game, still.composed_text]).toEqual([first.end_game, first.composed_text]);

    const held = await cardDigOf(parentId, "v2-dig-again-held", answerAs("Written after both"));
    const [version] = await versionOf(parentId, held.debate.runId);
    expect(version!.outcome).toBe("READY");
    const paths = new Set((await results().readNotebook(parentId, version!.update_id))!.entries.filter((entry) => entry.kind === "SETTLED").map((entry) => entry.path_id));
    expect([...paths].sort()).toEqual([...["b1", "b2", "b3"], ...[unwritten, held].flatMap((dig) => ["b1", "b2", "b3"].map((path) => `${path}@${dig.debate.runId.toLowerCase()}`))].sort());
    expect((await servedAnswer(parentId)).end_game?.title).toBe("Written after both");

    // Written, but no check is to be had: the version waits, and the answer before it stays.
    const unchecked = await cardDigOf(parentId, "v2-dig-again-unchecked", (request) => request.kind === "END_GAME_CHECK" ? { content: "This is not a check." }
      : answerAs("Checked later")(request));
    const digId = unchecked.debate.runId;
    expect(await versionOf(parentId, digId)).toEqual([]);
    expect((await servedAnswer(parentId)).end_game?.title).toBe("Written after both");
    const calls = await updateCalls(digId);
    const writes = calls.filter((call) => call.call_site_key === "ANSWER_UPDATE:ANSWER:1");
    expect(writes.map((call) => call.outcome)).toEqual(["OK"]);
    // A later copy, composed as main.ts composes the tree's sweep: it has it checked, and buys no writing.
    const vendors = team({ haiku: () => { throw new Error("test: the writing is on record"); }, glm: () => JSON.stringify({ gaps: [] }) });
    const [writerRef, checkerRef] = [writes[0]!.actor_ref, calls.find((call) => call.call_site_key === "ANSWER_UPDATE:ANSWER_CHECK:1")!.actor_ref];
    const composed = composePathRewrite({ pool: database.pool,
      targets: [{ providerRef: writerRef, model: PATH_REWRITE_WRITER_MODEL }, { providerRef: checkerRef, model: PATH_REWRITE_CHECKER_MODEL }],
      members: [{ provider: vendors.haiku.provider, providerRef: writerRef, maker: "Anthropic" }, { provider: vendors.glm.provider, providerRef: checkerRef, maker: "Z.AI" }],
      log: () => undefined })!;
    for (let copy = 0; copy < 2; copy += 1) {
      expect(await advanceTree(composed.treeSweep.tree, digId)).toBe("ANSWER_UPDATED");
      expect(vendors.haiku.requests).toEqual([]);
      expect(vendors.glm.requests.map((request) => [request.callSiteKey, contractOf(request.packet)])).toEqual([["ANSWER_UPDATE:ANSWER_CHECK:1", "end-game.check.v1"]]);
      expect((await versionOf(parentId, digId)).map((row) => row.outcome)).toEqual(["READY"]);
    }
    expect((await servedAnswer(parentId)).end_game?.title).toBe("Checked later");
  }, 3_600_000);

  // Repairs of stage 1, Task 15: what is asked anew is charged once, on a person's own digs too.
  it("a dig's version written, not stored, and written again under another seal is charged once", async () => {
    const parentId = (await parentOf("v2-dig-again-sealed-parent")).debate.runId;
    const price = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
    const guard = new CostEnvelopeGuard({ store: new PostgresModelSpendStore(database.pool), policy: { perRunCeilingMicros: 1_000_000_000,
      closingCeilingMicros: 1_000_000_000, dailyCeilingMicros: Number.MAX_SAFE_INTEGER, perStoryCeilingMicros: 1_000_000_000 } });
    const admitAll: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, recordCall: () => undefined, assertUsageReported: () => undefined };
    const money: PreviewRunnerMoney = { buildCostEnvelopeSeam: () => () => admitAll, buildStoryCostEnvelopeSeam: () => () => admitAll,
      buildDigStepsCostEnvelopeSeam: () => (runId) => guard.answerUpdateSeam({ runId, price, requireReportedUsage: true }),
      providerPrices: new Map(TARGETS.map((target) => [target.providerRef, price])) };
    /** The release before, whose copy is gone before it can have the answer checked. */
    const older = (request: ProviderCallRequest): ProviderCallRequest => {
      if (request.callSiteKey.startsWith("ANSWER_UPDATE:ANSWER_CHECK:")) throw new TypedDomainError("RUNNER_CLAIM_LOST", "test: this copy is gone");
      return request.callSiteKey.startsWith("ANSWER_UPDATE:") ? olderReleaseNotebook(request) : request;
    };
    const dig = await cardDigOf(parentId, "v2-dig-again-sealed", answerAs("Written by the release before"), { money, reword: older });
    const digId = dig.debate.runId;
    /** The update's calls in order: the call, its seal, and who pays it. */
    const charged = async () => (await q(database.pool, `SELECT entry.call_site_key AS key, entry.contract_hash AS seal,
        EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS waiver WHERE waiver.attempt_id = spend.attempt_id) AS site
      FROM ledger.model_spend AS spend JOIN ledger.ledger_entry AS entry ON entry.run_id = spend.run_id AND entry.attempt_id = spend.attempt_id
      WHERE spend.run_id=$1 AND entry.action_kind='MODEL_CALL' AND entry.call_site_key LIKE 'ANSWER_UPDATE:%' ORDER BY entry.sequence`, digId))
      .map((row) => `${String(row.key)} ${row.seal === OLDER_RELEASE_HASH ? "old" : "new"} ${row.site === true ? "site" : "person"}`);
    expect([await charged(), await versionOf(parentId, digId)]).toEqual([["ANSWER_UPDATE:ANSWER:1 old person"], []]);

    const gates = await harness.startGates({}, { unbilled: [] }, answerAs("Written by this release"));
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY, pathRewrite: true, money });
    expect(await advanceTree(composed.treeSweep!.tree, digId)).toBe("ANSWER_UPDATED");
    expect(await charged()).toEqual(["ANSWER_UPDATE:ANSWER:1 old site", "ANSWER_UPDATE:ANSWER:1 new person", "ANSWER_UPDATE:ANSWER_CHECK:1 new person"]);
    expect((await servedAnswer(parentId)).end_game?.title).toBe("Written by this release");
  }, 2_400_000);

  it("a debate that fell back on the ordinary answer: its dig is an ordinary dig, end to end", async () => {
    // Six paths that each settle the most a path may: no notebook of it fits, while the ordinary answer's material does.
    const tooWide = (request: GateRequest, chat: string): GateOverride | null => request.kind !== "PATH_OUTCOME_WRITER" ? null
      : { content: JSON.stringify({ ...JSON.parse(laterStepContent("PATH_OUTCOME_WRITER", chat, "en")) as object, ...settlesOfLines(WIDEST_ITEMS) }) };
    const parentId = (await parentOf("v2-dig-again-ordinary-parent", { count: 6, set: (runId) => storedPathsOf(runId, 6), before: tooWide })).debate.runId;
    expect(await partsOf(parentId)).toEqual([]);
    const dig = await cardDigOf(parentId, "v2-dig-again-ordinary", () => null);
    expect(await keysOf(dig.debate.runId)).toEqual(UPDATE_KEYS);
    // Its own answer's calls, then the ordinary update's: none of an end game, none of a result.
    expect(contractsOf(dig)).toEqual(["report.answer.v6", "report.answer-check.v5", "answer-update.v1", "answer-update-check.v1"]);
    expect((await versionOf(parentId, dig.debate.runId)).map((row) => row.outcome)).toEqual(["READY"]);
    expect(await partsOf(parentId)).toEqual([]);
    const served = await servedAnswer(parentId);
    expect(served).not.toHaveProperty("end_game");
    expect(served.main_answer?.current?.segments.length).toBeGreaterThan(0);
  }, 2_400_000);

  /** Rows written past their triggers and references, as the database's own fixtures write them. */
  async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
    const seed = await database.pool.connect();
    try {
      await seed.query("BEGIN");
      await seed.query("SET LOCAL session_replication_role = 'replica'");
      for (const [sql, values] of statements) await seed.query(sql, [...values]);
      await seed.query("COMMIT");
    } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
  }

  const lineage = { maker: "maker-a", model_id: "model-a", transport: "openai-compatible-http", provider_ref: "provider:a" };
  /** Whoever a visitor's dig charges, an account of its own: not the debate's owner. */
  const A_VISITOR = randomUUID();
  beforeAll(async () => {
    const userId = randomUUID();
    await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
      VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`, [userId, createHash("sha256").update(userId).digest(), `name-${userId.slice(0, 8)}`, randomUUID(), A_VISITOR]);
  });
  /** A version stored as a dig of its owner or of a visitor stores one, its parts sealed beside its text and `payer` the dig's own person. */
  const store = async (parentId: string, digRunId: string, endGame: EndGame, notebook: Notebook, positionRef: string, payer = own().ownerRef): Promise<void> => {
    const updateId = randomUUID();
    const sealed = (carrier: typeof MAIN_ANSWER_UPDATE_CARRIER | typeof PATH_RESULT_CARRIERS.part, id: string, value: unknown) =>
      withRunContentLease(database.pool, [parentId], () => encryptAttestedContentForRun(database.pool, parentId, carrier, id, value)).then((kept) => kept!);
    expect(await updates().recordMainAnswer({ updateId, rootRunId: parentId, basedOnUpdateId: (await versionsOf(parentId)).filter((row) => row.outcome !== "FAILED").at(-1)?.update_id ?? null, triggerKind: "PATH_UPDATE",
      triggerId: randomUUID(), triggerRunId: digRunId, paidByOwnerRef: payer, outcome: "READY", failureCode: null, writerLineage: lineage, checkerLineage: lineage,
      rounds: 1, artifactRefs: [], spentMicros: 1, settingsVersion: 1,
      content: await sealed(MAIN_ANSWER_UPDATE_CARRIER, updateId, { v: 1, segments: endGamePlainTexts(endGame), position_ref: positionRef, trigger: "PATH_REWRITE" }),
      endGameParts: { endGame: await sealed(PATH_RESULT_CARRIERS.part, endGamePartOf(updateId), endGame),
        notebook: await sealed(PATH_RESULT_CARRIERS.part, notebookPartOf(updateId), NotebookSchema.parse(notebook)) } })).toMatchObject({ outcome: "RECORDED" });
  };

  const receiptShapeOf = async (runId: string) => (await q(database.pool, `SELECT envelope_basis->'shape' AS shape FROM core.run WHERE run_id=$1`, runId))[0]!.shape as Record<string, unknown>;
  const OPEN = Object.freeze({ text: "Whether the night ferries run half empty.", would_settle: "A count on ten winter nights." });
  /** Every path's writer, or the one of the path whose question holds `question`, answers nothing that reads, on every try and from every AI. */
  const noAnswerSoFar = (question = "") => (request: GateRequest): GateOverride | null => request.kind === "PATH_OUTCOME_WRITER"
    && materialOf(request).fields.find((field) => field.name === "path")!.content.includes(question) ? { content: "This is not an answer so far." } : null;

  it("a dig none of whose paths has an answer writes no version; the next dig, its first path without one, says so of them all; what it left open reaches the dig after it", async () => {
    const parentId = (await parentOf("v2-dig-again-failed-parent")).debate.runId;
    const first = await servedAnswer(parentId);
    const alarms: string[] = [];
    const none = await cardDigOf(parentId, "v2-dig-again-none", (request) => noAnswerSoFar()(request) ?? answerAs("Never written")(request),
      { treeLog: (event) => { alarms.push(event); } });
    expect(alarms).toContain("MAIN_ANSWER_STORED");
    expect([await updateCalls(none.debate.runId), wroteOn(none)]).toEqual([[], []]);
    expect((await versionOf(parentId, none.debate.runId)).map((row) => [row.outcome, row.failure_code])).toEqual([["FAILED", "MAIN_ANSWER_INPUT_EMPTY"]]);
    expect((await servedAnswer(parentId)).end_game).toEqual(first.end_game);
    expect(await partsOf(parentId)).toEqual(["endgame:first", "notebook:first"]);
    expect(alarms.filter((event) => event === "DIG_RESULT_NEEDS_A_PERSON")).toEqual([]);
    // Its person received nothing: their quota is as it was before it. The rows stand, and a second pass changes nothing.
    const before = await quota();
    const took = await chargedDig(database.pool, none.debate.runId, own().ownerRef);
    expect(await quota()).toBe(before + took);
    for (const pass of [1, 2]) {
      await emptyDigPass();
      expect(await quota(), `pass ${String(pass)}`).toBe(before);
      expect(await chargesOf(database.pool, none.debate.runId)).toEqual({ rows: 4, micros: took, waived: 4 });
    }

    const some = await cardDigOf(parentId, "v2-dig-again-some", (request) => noAnswerSoFar(CANDIDATES[0])(request) ?? answerAs("With what is open", [], { still_open: OPEN })(request));
    const on = (dig: typeof some, ...paths: readonly string[]) => paths.map((path) => `${path}@${dig.debate.runId.toLowerCase()}`);
    const [version] = await versionOf(parentId, some.debate.runId);
    expect(version!.outcome).toBe("READY");
    const [endGame, book] = [(await results().readEndGame(parentId, version!.update_id))!, (await results().readNotebook(parentId, version!.update_id))!];
    const pathsOf = (kind: string) => book.entries.filter((entry) => entry.kind === kind).map((entry) => entry.path_id).sort();
    // The first dig's second and third question, asked again word for word, have their answer now; the first one was asked twice and has none.
    expect(pathsOf("PATH_FAILED")).toEqual([...on(none, "b1"), ...on(some, "b1")].sort());
    expect([...new Set(pathsOf("SETTLED"))]).toEqual([...["b1", "b2", "b3"], ...on(some, "b2", "b3")].sort());
    const failed = book.entries.filter((entry) => entry.kind === "PATH_FAILED");
    expect(failed.every((entry) => entry.status === "NOT_ARGUED" && entry.text === entry.path)).toBe(true);
    const content = await openedVersion(parentId, version!);
    expect(content).toMatchObject({ position_ref: on(some, "b2")[0], dig_result: { still_open: OPEN } });
    expect(content.segments).toEqual([...endGamePlainTexts(endGame)]);
    expect(book.entries.filter((entry) => entry.text === OPEN.text)).toMatchObject([{ kind: "GAP", status: "OPEN", path_id: on(some, "b2")[0] }]);
    expect(new Set(book.entries.map((entry) => entry.ref)).size).toBe(book.entries.length);

    const after = await cardDigOf(parentId, "v2-dig-again-after-open", answerAs("After what was open"));
    expect(notebookOf(wroteOn(after)[0]!).filter((entry) => entry.text === OPEN.text).map((entry) => entry.status)).toEqual(["still open"]);
    const [last] = await versionOf(parentId, after.debate.runId);
    const lastBook = (await results().readNotebook(parentId, last!.update_id))!;
    // Its first path is the question asked twice without an answer, word for word: it has one now, and nothing else went.
    const kept = book.entries.filter((entry) => entry.kind !== "PATH_FAILED");
    expect(lastBook.entries.slice(0, kept.length)).toEqual(kept);
    expect(lastBook.entries.filter((entry) => entry.kind === "PATH_FAILED")).toEqual([]);
    expect((await servedAnswer(parentId)).end_game?.title).toBe("After what was open");
  }, 3_600_000);

  /* What a dig in which its person received nothing takes from their quota (apps/runner/src/empty-dig.ts). */
  const quota = () => quotaOf(database.pool, own().ownerRef);
  const emptyDigPorts = (over: Partial<EmptyDigPorts> = {}): EmptyDigPorts => ({ ...postgresEmptyDigPorts(database.pool, { copies: copyDigFacts(database.pool), log: () => undefined }), ...over });
  /** One pass of the sweep an hour later, as a runner that just started makes it. */
  const emptyDigPass = (over: Partial<EmptyDigPorts> = {}) => sweepEmptyDigs({ ...emptyDigPorts(over), now: () => new Date(Date.now() + 60 * 60_000) });
  let emptyParent: ReturnType<typeof parentOf> | null = null;
  const theirParent = async () => (await (emptyParent ??= parentOf("v2-dig-empty-parent"))).debate.runId;

  it("a dig with one answered path is charged as before", async () => {
    const parentId = await theirParent();
    const dig = await cardDigOf(parentId, "v2-dig-empty-one-answered", (request) => noAnswerSoFar(CANDIDATES[0])(request) ?? noAnswerSoFar(CANDIDATES[1])(request)
      ?? answerAs("One of three")(request));
    expect([...(await results().readPathOutcomes(dig.debate.runId)).values()].map((outcome) => outcome.state).sort()).toEqual(["FAILED", "FAILED", "READY"]);
    const before = await quota();
    const took = await chargedDig(database.pool, dig.debate.runId, own().ownerRef);
    await emptyDigPass();
    expect(await quota()).toBe(before + took);
    expect((await chargesOf(database.pool, dig.debate.runId)).waived).toBe(0);
    expect(await giveBackEmptyDig(emptyDigPorts(), dig.debate.runId)).toBe("RECEIVED");
  }, 3_600_000);

  it("every path failed but a text was stored: charged as before", async () => {
    // A debate with an ordinary answer: its update is written from the dig all the same, and the person reads it.
    const parentId = (await runOnFive("v2-dig-empty-ordinary-parent", { plan: "plus", count: 3, set: (runId) => storedPathsOf(runId, 3) })).debate.runId;
    const dig = await cardDigOf(parentId, "v2-dig-empty-text-stored", noAnswerSoFar());
    expect([...new Set([...(await results().readPathOutcomes(dig.debate.runId)).values()].map((outcome) => outcome.state))]).toEqual(["FAILED"]);
    expect((await versionOf(parentId, dig.debate.runId)).map((row) => row.outcome)).toEqual(["READY"]);
    const before = await quota();
    const took = await chargedDig(database.pool, dig.debate.runId, own().ownerRef);
    await emptyDigPass();
    expect(await quota()).toBe(before + took);
    expect(await giveBackEmptyDig(emptyDigPorts(), dig.debate.runId)).toBe("RECEIVED");
  }, 3_600_000);

  let emptyDig: Promise<Readonly<{ runId: string; before: number; took: number }>> | null = null;
  /** A dig none of whose paths has an answer, charged to its person and not looked at yet. */
  const anEmptyDig = () => emptyDig ??= (async () => {
    const dig = await cardDigOf(await theirParent(), "v2-dig-empty-none", noAnswerSoFar());
    const before = await quota();
    return { runId: dig.debate.runId, before, took: await chargedDig(database.pool, dig.debate.runId, own().ownerRef) };
  })();

  it("the give-back fails once: an alarm, and the next pass gives it back", async () => {
    const { runId, before, took } = await anEmptyDig();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await emptyDigPass({ waive: async (run, ids) => { if (run === runId) throw Object.assign(new Error("test: not written"), { code: "57014" }); return emptyDigPorts().waive(run, ids); } });
    const alarms = warned.mock.calls.map(([line]) => String(line)).filter((line) => line.includes("CALL_WAIVER_NOT_WRITTEN"));
    warned.mockRestore();
    expect(alarms.map((line) => JSON.parse(line) as object)).toEqual([expect.objectContaining({ alarm: "CALL_WAIVER_NOT_WRITTEN", code: "57014", runId, attempts: 4 })]);
    expect(await quota()).toBe(before + took);
    await emptyDigPass();
    expect(await quota()).toBe(before);
  }, 3_600_000);

  it("tried again and answered after a give-back: only the new calls are charged", async () => {
    const { runId, before, took } = await anEmptyDig();
    const memory = new Map<string, number>();
    const passes = () => sweepEmptyDigs({ ...emptyDigPorts(), now: () => new Date(Date.now() + 60 * 60_000) }, memory);
    await passes();
    expect(await quota()).toBe(before);
    // Its answer is written on a later try: one new call, and a finished version that names it.
    await chargedCall(database.pool, runId, "ANSWER_UPDATE:ANSWER:1", 9);
    const parentId = await theirParent();
    await store(parentId, runId, (await results().readEndGame(parentId, "first"))!, (await results().readNotebook(parentId, "first"))!, "w");
    // The same process looks at it again: its last call is a new one.
    await passes();
    expect(await quota()).toBe(before + 9);
    expect(await chargesOf(database.pool, runId)).toEqual({ rows: 5, micros: took + 9, waived: 4 });
  }, 3_600_000);

  it("a first debate whose paths all failed is not touched", async () => {
    const parentId = await theirParent();
    const before = await quota();
    const took = await chargedDig(database.pool, parentId, own().ownerRef);
    // Whatever is stored of its paths: it keeps no picks, so it is no dig, is not listed, and is not one when asked by name.
    const listed: string[] = [];
    await emptyDigPass({ pathStates: async () => ["FAILED"], textStands: async () => false, waive: async (run) => { listed.push(run); return 0; } });
    expect(listed).not.toContain(parentId);
    expect(await giveBackEmptyDig(emptyDigPorts({ pathStates: async () => ["FAILED"], textStands: async () => false }), parentId)).toBe("NOT_ENDED");
    expect(await quota()).toBe(before + took);
  }, 3_600_000);

  it("two left-out paths dug together, the first without an answer: the second's card is the dig's, the first stays on offer; dug again it is told by its own new path, and a dig below climbs there", async () => {
    const items = [3, 4].map((at): LeftOutPick => ({ place: `more-kp0${String(at)}`, text: pathQuestionOf(at + 1) }));
    const [first, second] = [items[0]!, items[1]!];
    const parentId = (await parentOf("v2-dig-left-out-parent", { set: (runId) => ({ ...storedPathsOf(runId, 3), menu: { menu: pathsMenuOf(4), lateLists: [] } }) })).debate.runId;
    const onOffer = async () => {
      const served = await servedAnswer(parentId);
      const dug = (served.dug_cards ?? []).map((card) => card.place);
      return { dug, more: (served.branches?.more ?? []).map((item) => item.more_id).filter((place) => !dug.includes(place)) };
    };
    expect(await onOffer()).toEqual({ dug: [], more: [first.place, second.place] });
    const stored = async (digId: string) => {
      const [version] = (await versionsOf(parentId)).filter((row) => row.trigger_run_id.toLowerCase() === digId.toLowerCase());
      expect(version!.outcome).toBe("READY");
      const book = (await results().readNotebook(parentId, version!.update_id))!;
      const on = (ref: string) => book.entries.filter((entry) => entry.path_id === ref);
      return { content: await openedVersion(parentId, version!), book, on, kinds: (ref: string) => [...new Set(on(ref).map((entry) => entry.kind))] };
    };

    const both = await leftOutDigOf(parentId, "v2-dig-left-out-both", items, (request) => noAnswerSoFar(first.text)(request) ?? answerAs("After both", [], { settled: "" })(request));
    const afterBoth = await stored(both.debate.runId);
    expect(afterBoth.content).toMatchObject({ position_ref: second.place, dig_result: { place: second.place, result: "SETTLED" } });
    expect([...new Set(afterBoth.on(second.place).map((entry) => `${entry.kind} ${String(entry.path)}`))]).toEqual([`SETTLED ${second.text}`]);
    expect(afterBoth.on(first.place)).toMatchObject([{ kind: "PATH_FAILED", text: first.text }]);
    expect(fieldOf(wroteOn(both)[0]!, "this_dig")).toContain(second.text);
    expect(fieldOf(wroteOn(both)[0]!, "this_dig")).not.toContain(first.text);
    expect(await onOffer()).toEqual({ dug: [second.place], more: [first.place] });

    // Dug again, the item has its answer: on the new path, with what it left open; nothing says any more that it has none.
    const again = await leftOutDigOf(parentId, "v2-dig-left-out-again", [first], answerAs("Dug again", [], { settled: "", still_open: OPEN }));
    const afterAgain = await stored(again.debate.runId);
    expect([afterAgain.kinds(first.place), afterAgain.kinds(`${first.place}#2`)]).toEqual([[], ["SETTLED", "GAP"]]);
    expect(afterAgain.content).toMatchObject({ position_ref: first.place, dig_result: { place: first.place, result: "NARROWED", still_open: OPEN } });
    expect(afterAgain.on(`${first.place}#2`).filter((entry) => entry.kind === "GAP")).toMatchObject([{ status: "OPEN", text: OPEN.text, path: first.text }]);
    expect(await onOffer()).toEqual({ dug: [second.place, first.place], more: [] });

    // Below it: what that dig changes is the new path's, and the first dig's stays gone.
    const below = await runOnFive("v2-dig-left-out-below", { plan: "plus", count: 2, set: digSet, dig: { parentRunId: again.debate.runId, positionRef: "b1", level: 2 },
      before: (request) => answerAs("After the dig below")(request) });
    const afterBelow = await stored(below.debate.runId);
    expect(afterBelow.content).toMatchObject({ position_ref: first.place, trigger: "PATH_REWRITE" });
    expect(afterBelow.on(first.place)).toEqual([]);
    const settledOn = (held: typeof afterAgain) => held.on(`${first.place}#2`).filter((entry) => entry.kind === "SETTLED").map((entry) => entry.text);
    expect(settledOn(afterBelow).length).toBeGreaterThan(0);
    expect(settledOn(afterBelow)).not.toEqual(settledOn(afterAgain));
  }, 3_600_000);

  it("two left-out paths dug together, the second without an answer: the first's card is the dig's, the second is said to have none and stays on offer", async () => {
    const [first, second] = [3, 4].map((at): LeftOutPick => ({ place: `more-kp0${String(at)}`, text: pathQuestionOf(at + 1) })) as [LeftOutPick, LeftOutPick];
    const parentId = (await parentOf("v2-dig-second-failed-parent", { set: (runId) => ({ ...storedPathsOf(runId, 3), menu: { menu: pathsMenuOf(4), lateLists: [] } }) })).debate.runId;
    const dig = await leftOutDigOf(parentId, "v2-dig-second-failed", [first, second], (request) => noAnswerSoFar(second.text)(request) ?? answerAs("After both", [], { settled: "" })(request));
    const [version] = await versionOf(parentId, dig.debate.runId);
    expect(version!.outcome).toBe("READY");
    expect(await openedVersion(parentId, version!)).toMatchObject({ position_ref: first.place, dig_result: { place: first.place, result: "SETTLED" } });
    const book = (await results().readNotebook(parentId, version!.update_id))!;
    expect(book.entries.filter((entry) => entry.kind === "PATH_FAILED")).toMatchObject([{ path_id: second.place, text: second.text }]);
    const served = await servedAnswer(parentId);
    expect((served.dug_cards ?? []).map((card) => card.place)).toEqual([first.place]);
    expect((served.branches?.more ?? []).map((item) => item.more_id)).toContain(second.place);
  }, 3_600_000);

  it("an open point dug twice from its brief: the first dig without an answer, the second with one, and nothing says any more that it has none", async () => {
    const parentId = (await parentOf("v2-dig-open-point-parent")).debate.runId;
    const none = await cardDigOf(parentId, "v2-dig-open-point-none", noAnswerSoFar(), {}, "o:0");
    expect((await versionOf(parentId, none.debate.runId)).map((row) => row.outcome)).toEqual(["FAILED"]);
    const other = await cardDigOf(parentId, "v2-dig-open-point-other", answerAs("Another point"), {}, "o:1");
    const failedIn = async (digId: string) => (await results().readNotebook(parentId, (await versionOf(parentId, digId))[0]!.update_id))!.entries
      .filter((entry) => entry.kind === "PATH_FAILED").map((entry) => entry.path_id);
    expect(await failedIn(other.debate.runId)).toEqual(["b1", "b2", "b3"].map((path) => `${path}@${none.debate.runId.toLowerCase()}`));
    const again = await cardDigOf(parentId, "v2-dig-open-point-again", answerAs("The point again"), {}, "o:0");
    expect(await failedIn(again.debate.runId)).toEqual([]);
  }, 3_600_000);

  it("a private dig of a path whose new text says nothing in items: the path keeps its items, its new words and what that dig left open are in the notebook; notebooks that are gone give way to the owner's older one", async () => {
    const parentId = (await parentOf("v2-dig-again-private-parent")).debate.runId;
    const book = (await results().readNotebook(parentId, "first"))!;
    let newWords = "";
    const leavingOpen = (request: GateRequest, chat: string): GateOverride | null => {
      if (request.kind !== "PATH_REWRITE_WRITER") return null;
      const usual = JSON.parse(laterStepContent("PATH_REWRITE_WRITER", chat, "en")) as { line: string };
      newWords = usual.line;
      return { content: JSON.stringify({ ...usual, still_open: OPEN }) };
    };
    const dig = await runOnFive("v2-dig-again-private", { plan: "plus", count: 2, set: digSet, dig: { parentRunId: parentId, positionRef: "b2" },
      before: (request, chat) => answerAs("After the private dig")(request) ?? leavingOpen(request, chat) });
    expect(await keysOf(dig.debate.runId)).toEqual(UPDATE_KEYS);
    expect(contractsOf(dig).filter((id) => /^(?:answer-update|end-game)\./u.test(id))).toEqual(["end-game.write.after-dig.v2", "end-game.check.v1"]);
    const [version, ...others] = (await versionsOf(parentId)).filter((row) => row.trigger_run_id.toLowerCase() === dig.debate.runId.toLowerCase());
    expect([version!.trigger_kind, version!.outcome, others]).toEqual(["PATH_REWRITE", "READY", []]);
    const [endGame, bookAgain] = [(await results().readEndGame(parentId, version!.update_id))!, (await results().readNotebook(parentId, version!.update_id))!];
    const content = await openedVersion(parentId, version!);
    expect(content).toMatchObject({ position_ref: "b2", trigger: "PATH_REWRITE" });
    expect(content).not.toHaveProperty("dig_result");
    expect(content.segments).toEqual([...endGamePlainTexts(endGame)]);
    // Nothing gave way (Ruling 95): every entry is the first notebook's own, and what the dig brought stands after them.
    expect(bookAgain.entries.slice(0, book.entries.length)).toEqual(book.entries);
    const added = bookAgain.entries.slice(book.entries.length);
    expect(added.every((entry) => entry.path_id === "b2")).toBe(true);
    expect(added.filter((entry) => entry.kind === "GAP")).toMatchObject([{ status: "OPEN", text: OPEN.text }]);
    expect(newWords).not.toBe("");
    expect(added.filter((entry) => entry.kind !== "GAP" && entry.kind !== "ATTACK")).toMatchObject([{ kind: "SETTLED", status: "SETTLED", text: newWords }]);
    const served = await servedAnswer(parentId);
    expect(served.end_game).toEqual(endGame);
    expect(served.main_answer?.current?.segments.map((segment) => segment.text)).toEqual([...endGamePlainTexts(endGame)]);

    // The next dig's base, once that version's notebook is gone: the version in force, and the owner's notebook before it.
    const logged: string[] = [];
    const basis = async () => (await postgresInvestigationCloseSources(database.pool, (event, detail) => { logged.push(`${event} ${String(detail.version)}`); })
      .investigationInputOf(parentId, null))!.endGame;
    expect(await basis()).toEqual({ endGame, notebook: bookAgain, version: version!.update_id, ownersEndGame: endGame });
    const gone = (part: string) => seeded([[`DELETE FROM core.path_result_part WHERE run_id=$1 AND part=$2`, [parentId, part]]]);
    await gone(`notebook:${version!.update_id}`);
    expect(await basis()).toEqual({ endGame, notebook: book, version: version!.update_id, ownersEndGame: await results().readEndGame(parentId, "first") });
    expect(logged).toEqual([`END_GAME_NOTEBOOK_PASSED_OVER ${version!.update_id}`]);
    await gone("notebook:first");
    await expect(basis()).rejects.toMatchObject({ code: "END_GAME_NOTEBOOK_UNREAD" });
  }, 2_400_000);

  it("a marked dig of a path follows it item by item: its new amounts take the old ones' place, the point it was started from goes, another amount than its neighbours' is a disagreement, and its page's example reaches the writer; nothing of it once it is a visitor's", async () => {
    const parentId = (await parentOf("v2-dig-items-parent")).debate.runId;
    const book = (await results().readNotebook(parentId, "first"))!;
    const dugFrom = book.entries.find((entry) => entry.path_id === "b2" && entry.kind === "ATTACK");
    expect(dugFrom, "an objection to dig").toBeDefined();
    const inItems = (request: GateRequest, chat: string): GateOverride | null => {
      if (request.kind !== "PATH_REWRITE_WRITER") return null;
      const usual = JSON.parse(laterStepContent("PATH_REWRITE_WRITER", chat, "en")) as { items: { item: string }[]; not_taken: { point: string }[] };
      // A point of the dig that held up, or the old amount stays: not disputed, with no point against it that is not disputed either.
      const digPaths = JSON.parse(materialOf(request).fields.find((field) => field.name === "dig_paths")!.content) as { points: { ref: string; on: string; side?: string; disputed?: true }[] }[];
      const points = digPaths.flatMap((path) => path.points);
      const { ref } = points.find((point) => point.disputed !== true && !points.some((other) => other.on === point.ref && other.side === "against" && other.disputed !== true))!;
      return { content: JSON.stringify({ ...usual, not_taken: usual.not_taken.filter((left) => left.point !== ref), items: usual.items.map((one) => (one.item.startsWith("Quay") ? { ...one, item: "Quay: 45 metres", rests_on: [ref] } : one)), settled: "Forty-five metres are enough." }) };
    };
    // The usual reviews go by the run's own words, so that some runs would leave every point of the dig disputed.
    const agreeing = (request: GateRequest, chat: string): GateOverride | null => (request.kind !== "REVIEW" ? null
      : { content: withRequestDerivedBearings(reviewArtifact("agree", ["The point holds."], { support: 0.6, attack: 0.6 }), chat) });
    const dig = await runOnFive("v2-dig-items", { plan: "plus", count: 2, set: digSet, dig: { parentRunId: parentId, positionRef: "b2" }, web: "PLUS", pageText: longPage, purposeLines: runs.RESULT_LINES,
      askContract: { ...MARKED, dig_end_game: { version: "first", ref: dugFrom!.ref } }, before: (request, chat) => answerAs("After the marked dig")(request) ?? inItems(request, chat) ?? agreeing(request, chat) });
    const digId = dig.debate.runId;
    expect((await new PostgresDigModelRunnerRepository(database.pool).readPathRewrites(parentId))!.paths.map((row) => [row.state, row.failure_code])).toEqual([["READY", null]]);
    // The same two calls as ever; and what a debate left over is argued in no dig.
    expect(await keysOf(digId)).toEqual(UPDATE_KEYS);
    expect(dig.gates.requests.filter((request) => request.kind.startsWith("LEFTOVER_"))).toEqual([]);
    const version = (await versionsOf(parentId)).find((row) => row.trigger_run_id.toLowerCase() === digId.toLowerCase())!;
    const after = (await results().readNotebook(parentId, version.update_id))!;
    expect(after.entries.filter((entry) => entry.path_id === "b2" && entry.kind === "SETTLED").map((entry) => entry.text)).toEqual(["Quay: 45 metres", "Lanes: 3"]);
    expect(after.entries.some((entry) => entry.ref === dugFrom!.ref)).toBe(false);
    expect(after.entries.filter((entry) => entry.kind === "CONFLICT").map((entry) => entry.about!.map((ref) => after.entries.find((one) => one.ref === ref)!.text).sort())).toEqual([["Quay: 40 metres", "Quay: 45 metres"], ["Quay: 40 metres", "Quay: 45 metres"]]);
    const examples = after.entries.filter((entry) => entry.kind === "EXAMPLE");
    expect(examples.length).toBeGreaterThan(0);
    expect(examples.every((entry) => entry.extract?.dig === digId && entry.path_id === "b2" && entry.status === "FOUND")).toBe(true);
    const [write] = wroteOn(dig);
    expect(fieldOf(write!, "pages")).toContain("in step 7 the crew marks 16 metres of the quay");
    // What is read of the tree, and what is read once the page's own tables say that the dig is a visitor's.
    const finds = async () => {
      const ports = postgresTreeUpdatePorts(database.pool);
      return ports.digFindsOf!(parentId, (await ports.answerInputOf(parentId, null))!.input);
    };
    const own = await finds();
    expect([...own.keys()]).toEqual(["b2"]);
    expect(own.get("b2")).toMatchObject({ runId: digId, settled: "Forty-five metres are enough.", dug: { path_id: "b2", text: dugFrom!.text } });
    expect(own.get("b2")!.packs.length).toBeGreaterThan(0);
    await visitorsDig(parentId, digId);
    expect((await finds()).size).toBe(0);
  }, 2_400_000);

  it("a marked dig on an open point of a path that settles it by confirming what the path already says: the path stays as it was, the answer is written again by one writing and one check, and the point is on its list no more; a second copy buys nothing", async () => {
    // Every review disputes, so that the path has an open point whatever the run's own words are.
    const disputing = (request: GateRequest, chat: string): GateOverride | null => (request.kind !== "REVIEW" ? null
      : { content: withRequestDerivedBearings(reviewArtifact("dispute", ["Nobody measured it."], { support: 0.6, attack: 0.6 }), chat) });
    const parentId = (await parentOf("v2-dig-confirm-parent", { before: (request, chat) => answerAs("The quay plan")(request) ?? runs.settling(request, chat) ?? disputing(request, chat) })).debate.runId;
    const first = [(await results().readEndGame(parentId, "first"))!, (await results().readNotebook(parentId, "first"))!] as const;
    const point = first[1].entries.find((one) => one.path_id === "b2" && first[0].open.some((item) => item.dig?.ref === one.ref));
    expect(point, "an open point of the path").toBeDefined();
    const SETTLES = "The path had it right.";
    const confirming = (settled: string) => (request: GateRequest, chat: string): GateOverride | null => {
      if (request.kind !== "PATH_REWRITE_WRITER") return null;
      const path = JSON.parse(materialOf(request).fields.find((field) => field.name === "path")!.content) as { line: string; summary?: string; fate: string };
      return { content: JSON.stringify({ ...JSON.parse(laterStepContent("PATH_REWRITE_WRITER", chat, "en")) as object, line: path.line, summary: path.summary ?? path.line, fate: path.fate, settled, still_open: null }) };
    };
    const digOn = (label: string, settled: string) => runOnFive(label, { plan: "plus", count: 2, set: digSet, dig: { parentRunId: parentId, positionRef: "b2" }, purposeLines: runs.RESULT_LINES,
      askContract: { ...MARKED, dig_end_game: { version: "first", ref: point!.ref } }, before: (request, chat) => answerAs("After the confirming dig")(request) ?? confirming(settled)(request, chat) });
    const listed = async () => (await servedAnswer(parentId)).end_game as EndGame;

    // One that settled nothing stops there: no call, no version, the point as open as it was.
    const idle = (await digOn("v2-dig-confirm-idle", "")).debate.runId;
    expect([await keysOf(idle), await versionsOf(parentId)]).toEqual([[], []]);
    expect(await listed()).toEqual(first[0]);

    const digId = (await digOn("v2-dig-confirm", SETTLES)).debate.runId;
    expect(await keysOf(digId)).toEqual(UPDATE_KEYS);
    const [version, ...others] = await versionsOf(parentId);
    expect([version!.outcome, version!.trigger_run_id.toLowerCase(), others]).toEqual(["READY", digId.toLowerCase(), []]);
    const after = (await results().readNotebook(parentId, version!.update_id))!;
    // The path settles what it settled, and the point it was started from is open nowhere.
    const settledOn = (book: Notebook) => book.entries.filter((one) => one.path_id === "b2" && one.kind === "SETTLED").map((one) => one.text);
    expect(settledOn(after)).toEqual(settledOn(first[1]));
    expect(after.entries.filter((one) => one.text === point!.text && one.status !== "ARGUED")).toEqual([]);
    expect(JSON.stringify((await listed()).open)).not.toContain(point!.text);
    const gates = await harness.startGates({}, { unbilled: [] }, answerAs("Never asked"));
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY, pathRewrite: true });
    expect(await advanceTree(composed.treeSweep!.tree, digId)).toBe("ANSWER_UPDATED");
    expect([gates.requests.filter((request) => request.kind !== "PROBE"), await keysOf(digId), (await versionsOf(parentId)).length]).toEqual([[], UPDATE_KEYS, 1]);
  }, 2_400_000);

  // The join of 25 Dec 2026, case 3 of the re-review: the same dig started from the path's own map, where the point has no entry named in the ask.
  it("a marked dig started from the map on an objection nobody checked, which it settles by confirming the path: the answer is written again by one writing and one check, and tells the objection as not checked no more; one that settled nothing, or was started on something else, stops there; a second copy buys nothing", async () => {
    const agreeing = (request: GateRequest, chat: string): GateOverride | null => (request.kind !== "REVIEW" ? null
      : { content: withRequestDerivedBearings(reviewArtifact("agree", ["The point holds."], { support: 0.6, attack: 0.6 }), chat) });
    // No path says why it did not take an objection.
    const silent = (request: GateRequest, chat: string): GateOverride | null => {
      const usual = runs.settling(request, chat) as { content: string } | null;
      return usual === null ? null : { content: JSON.stringify({ ...JSON.parse(usual.content) as object, not_taken: [] }) };
    };
    const parentId = (await parentOf("v2-dig-refuse-parent", { before: (request, chat) => answerAs("The quay plan")(request) ?? silent(request, chat) ?? agreeing(request, chat) })).debate.runId;
    const first = [(await results().readEndGame(parentId, "first"))!, (await results().readNotebook(parentId, "first"))!] as const;
    const unchecked = (of: EndGame, text: string) => of.open.filter((item) => item.mark === "NOT_CHECKED" && item.text === text).length;
    const objections = first[1].entries.filter((one) => one.kind === "ATTACK" && one.attack === "UNANSWERED" && unchecked(first[0], one.text) > 0);
    const objection = objections.find((one) => one.path_id === "b2")!;
    expect(objection, "an objection of the path that nobody checked").toBeDefined();
    const confirming = (settled: string) => (request: GateRequest, chat: string): GateOverride | null => {
      if (request.kind !== "PATH_REWRITE_WRITER") return null;
      const path = JSON.parse(materialOf(request).fields.find((field) => field.name === "path")!.content) as { line: string; summary?: string; fate: string };
      return { content: JSON.stringify({ ...JSON.parse(laterStepContent("PATH_REWRITE_WRITER", chat, "en")) as object, line: path.line, summary: path.summary ?? path.line, fate: path.fate, settled, still_open: null }) };
    };
    // Another objection of that path is picked too, and the dig's own path that argues it (`digSet`'s b2) gets no answer.
    const alsoPicked = objections.find((one) => one.path_id === "b2" && one !== objection)!;
    expect(alsoPicked, "a second objection of the path that nobody checked").toBeDefined();
    const digOn = async (label: string, start: string, settled: string, last = PICKS[2]!) => (await runOnFive(label, { plan: "plus", count: 2, set: digSet, dig: { parentRunId: parentId, positionRef: "b2", picks: [start, PICKS[1]!, last] },
      purposeLines: runs.RESULT_LINES, askContract: MARKED, before: (request, chat) => answerAs("After the map dig")(request) ?? (last === PICKS[2] ? null : noAnswerSoFar(PICKS[2])(request)) ?? confirming(settled)(request, chat) })).debate.runId;

    for (const [label, start, settled] of [["v2-dig-refuse-idle", objection.text, " "], ["v2-dig-refuse-other", PICKS[0]!, "The path had it right."]] as const) {
      const idle = await digOn(label, start, settled);
      expect([await keysOf(idle), await versionsOf(parentId)], label).toEqual([[], []]);
    }

    // The one path of it that settled something argued another pick: the objection's own path failed, so nothing says it was checked.
    const failed = await digOn("v2-dig-refuse-failed", PICKS[0]!, "The path had it right.", objection.text);
    expect([await keysOf(failed), await versionsOf(parentId)]).toEqual([[], []]);

    const digId = await digOn("v2-dig-refuse", objection.text, "The path had it right.", alsoPicked.text);
    expect([...await results().readPathOutcomes(digId)].map(([pathId, outcome]) => [pathId, outcome.state === "FAILED"])).toEqual([["b1", false], ["b2", true]]);
    expect(await keysOf(digId)).toEqual(UPDATE_KEYS);
    const [version, ...others] = await versionsOf(parentId);
    expect([version!.outcome, version!.trigger_run_id.toLowerCase(), others]).toEqual(["READY", digId.toLowerCase(), []]);
    const after = (await results().readNotebook(parentId, version!.update_id))!;
    // The path settles what it settled; the objection is argued under its own number and listed nowhere; every other one is as it was, the picked one whose path failed too.
    const settledOn = (book: Notebook) => book.entries.filter((one) => one.path_id === "b2" && one.kind === "SETTLED").map((one) => one.text);
    expect(settledOn(after)).toEqual(settledOn(first[1]));
    expect(after.entries.find((one) => one.ref === objection.ref)).toMatchObject({ text: objection.text, status: "ARGUED", attack: null });
    const served = (await servedAnswer(parentId)).end_game as EndGame;
    expect(served.open.filter((item) => item.dig?.ref === objection.ref)).toEqual([]);
    expect(objections.filter((one) => one !== objection).map((one) => after.entries.find((other) => other.ref === one.ref))).toEqual(objections.filter((one) => one !== objection));
    expect(unchecked(served, objection.text)).toBe(objections.filter((one) => one !== objection && one.text === objection.text).length);
    const gates = await harness.startGates({}, { unbilled: [] }, answerAs("Never asked"));
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY, pathRewrite: true });
    await advanceTree(composed.treeSweep!.tree, digId);
    expect([gates.requests.filter((request) => request.kind !== "PROBE"), await keysOf(digId), (await versionsOf(parentId)).length]).toEqual([[], UPDATE_KEYS, 1]);
  }, 2_400_000);

  // Stage 2, Task 36 (Ruling 132): the case of answer 4, a disagreement dug and settled that stood in the list again.
  it("an open point of the answer that belongs to no path of the debate, dug: it leaves the list once the dig settled it, stays in the notebook as argued, and no later dig brings it back", async () => {
    const differing = (request: GateRequest, chat: string): GateOverride | null => {
      const usual = runs.settling(request, chat);
      return usual === null || !fieldOf({ ...request } as GateRecord, "path")!.includes(pathQuestionOf(2)) ? usual : { content: (usual as { content: string }).content.replaceAll("Quay: 40 metres", "Quay: 45 metres") };
    };
    const parentId = (await parentOf("v2-dig-point-parent", { before: (request, chat) => answerAs("The quay plan")(request) ?? differing(request, chat) })).debate.runId;
    const stored = async (version: string) => ({ endGame: (await results().readEndGame(parentId, version))!, notebook: (await results().readNotebook(parentId, version))! });
    const [first] = [await stored("first")];
    const conflict = first.notebook.entries.find((entry) => entry.kind === "CONFLICT")!;
    expect(conflict).toMatchObject({ path_id: null });
    const placeOf = (version: string, of: EndGame, ref: string): string => {
      const at = of.open.findIndex((item) => item.dig?.ref === ref);
      expect(at, "listed as open").toBeGreaterThanOrEqual(0);
      return `eg:${version}:${String(at)}`;
    };
    /** The stand-in's answer, with no line of its own that says `text` is still open. */
    const without = (text: string, answer: ReturnType<typeof answerAs>) => (request: GateRequest): GateOverride | null => {
      const usual = answer(request) as { content: string } | null;
      if (usual === null) return null;
      const said = JSON.parse(usual.content) as { parts: { lines: { text: string }[] }[] };
      return { content: JSON.stringify({ ...said, parts: said.parts.map((part) => ({ ...part, lines: part.lines.filter((line) => line.text !== text) })) }) };
    };
    /** A dig on that item of the list, as the asks route joins and marks one. */
    const digOn = async (label: string, version: string, ref: string, change: Readonly<Record<string, unknown>>) => {
      const { endGame, notebook } = await stored(version);
      const place = placeOf(version, endGame, ref);
      const dig = await cardDigOf(parentId, label, without(notebook.entries.find((entry) => entry.ref === ref)!.text, answerAs("After the dig", [], change)), { askContract: { ...MARKED, dig_end_game: { version, ref } } }, place);
      const [row] = await versionOf(parentId, dig.debate.runId);
      expect(row!.outcome).toBe("READY");
      return { dig, place, version: row!.update_id, content: await openedVersion(parentId, row!), ...await stored(row!.update_id) };
    };
    const entryOf = (notebook: Notebook, text: string) => notebook.entries.filter((entry) => entry.text === text);
    const listed = (of: EndGame, text: string) => of.open.some((item) => item.text.includes(text));

    // A dig on it whose answer nobody could write takes nothing away: the point is on the list as before, and no line is marked.
    const nothing = await cardDigOf(parentId, "v2-dig-point-nothing", (request) => request.kind === "END_GAME_WRITE" ? { content: "This is not an answer." } : null,
      { askContract: { ...MARKED, dig_end_game: { version: "first", ref: conflict.ref } } }, placeOf("first", first.endGame, conflict.ref));
    expect(wroteOn(nothing).length).toBeGreaterThan(0);
    expect(await stored("first")).toEqual(first);
    expect((await servedAnswer(parentId)).end_game).toEqual(first.endGame);

    const one = await digOn("v2-dig-point-one", "first", conflict.ref, { settled: "Forty metres are enough.", still_open: OPEN });
    expect(await keysOf(one.dig.debate.runId)).toEqual(UPDATE_KEYS);
    expect(JSON.parse(fieldOf(wroteOn(one.dig)[0]!, "this_dig")!)).toMatchObject({ adds_path: true, dug: { kind: "a point the answer left open", text: conflict.text } });
    expect(one.content).toMatchObject({ dig_result: { place: one.place, settled: "Forty metres are enough." } });
    expect(listed(one.endGame, conflict.text)).toBe(false);
    expect(entryOf(one.notebook, conflict.text)).toMatchObject([{ ref: conflict.ref, status: "ARGUED", argument: "Forty metres are enough." }]);
    expect((await servedAnswer(parentId)).end_game).toEqual(one.endGame);
    // The lines the dig brought are marked in what the owner reads, and no line that stood before is.
    const linesOf = (of: EndGame) => of.parts.flatMap((part) => part.lines);
    const stood = new Set(linesOf(first.endGame).map((line) => line.text));
    expect(linesOf(first.endGame).filter((line) => "changed" in line)).toEqual([]);
    expect(linesOf(one.endGame).filter((line) => line.changed === true).length).toBeGreaterThan(0);
    // Only one that rests on what this dig brought or closed: an entry of a path it added, or the point it was started from. A line that comes in now
    // from the dig before, whose answer nobody could write, is new and not marked: this dig did not bring it.
    const its = new Set([conflict.ref, ...one.notebook.entries.filter((entry) => entry.path_id?.endsWith(`@${one.dig.debate.runId.toLowerCase()}`) === true).map((entry) => entry.ref)]);
    const brought = one.endGame.parts.flatMap((part, partAt) => part.lines.map((line, lineAt) => ({ line, isNew: !stood.has(line.text)
      && one.notebook.rests_on.find((held) => held.part === partAt && held.line === lineAt)!.refs.some((ref) => its.has(ref)) })));
    expect(brought.some(({ line, isNew }) => !isNew && !stood.has(line.text))).toBe(true);
    for (const { line, isNew } of brought) expect([line.text, line.changed ?? false]).toEqual([line.text, isNew]);

    // What that dig left open stands on the path it added, and is in the list from the next version on: here one of a dig on a card.
    const [left] = entryOf(one.notebook, OPEN.text);
    /** The narrower points the map offers. */
    const onMap = async () => (await servedAnswer(parentId)).open_now!.flatMap((item) => (item.kind === "STILL_OPEN" ? [item.text] : []));
    expect(await onMap()).toEqual([OPEN.text]);
    expect(left).toMatchObject({ status: "OPEN", path_id: `b1@${one.dig.debate.runId.toLowerCase()}` });
    const card = await cardDigOf(parentId, "v2-dig-point-card", answerAs("After a card"), { askContract: MARKED });
    const between = (await versionOf(parentId, card.debate.runId))[0]!.update_id;
    const same = (of: Notebook) => entryOf(of, conflict.text).map(({ about: _about, node_ids: _nodes, ...entry }) => entry);
    expect(same((await stored(between)).notebook)).toEqual(same(one.notebook));
    // A dig on it hangs under the main question too.
    const NEXT = Object.freeze({ text: "Whether the crews agree to it.", would_settle: "Asking the crews." });
    const two = await digOn("v2-dig-point-two", between, left!.ref, { settled: "The ferries run half empty.", still_open: NEXT });
    expect(JSON.parse(fieldOf(wroteOn(two.dig)[0]!, "this_dig")!)).toMatchObject({ dug: { kind: "a point the answer left open", text: OPEN.text } });
    expect([listed(two.endGame, OPEN.text), listed(two.endGame, conflict.text)]).toEqual([false, false]);
    expect(entryOf(two.notebook, OPEN.text)).toMatchObject([{ ref: left!.ref, status: "ARGUED" }]);
    expect(same(two.notebook)).toEqual(same(one.notebook));
    // The map offers it no more either, only what this dig left open.
    expect(await onMap()).toEqual([NEXT.text]);

    // A finished dig is a path of the debate for every later writer, told by the point it was started from, and no card beside the paths.
    expect(fieldOf(wroteOn(two.dig)[0]!, "follow_ups")).toBe("[]");

    // A dig on that added path itself closes its point by its own new text, never by the reply of the answer.
    const [last] = entryOf(two.notebook, NEXT.text);
    const under = await runOnFive("v2-dig-point-under", { plan: "plus", count: 2, set: digSet, dig: { parentRunId: two.dig.debate.runId, positionRef: "b1", level: 2 },
      askContract: { ...MARKED, dig_end_game: { version: two.version, ref: last!.ref } },
      before: (request, chat) => without(NEXT.text, answerAs("After the dig below", [], { settled: "" }))(request) ?? (request.kind !== "PATH_REWRITE_WRITER" ? null
        : { content: JSON.stringify({ ...JSON.parse(laterStepContent("PATH_REWRITE_WRITER", chat, "en")) as object, settled: "The crews agreed." }) }) });
    const [row] = (await versionsOf(parentId)).filter((version) => version.trigger_run_id.toLowerCase() === under.debate.runId.toLowerCase());
    expect(row!.outcome).toBe("READY");
    const three = await stored(row!.update_id);
    expect(listed(three.endGame, NEXT.text)).toBe(false);
    expect(entryOf(three.notebook, NEXT.text)).toMatchObject([{ ref: last!.ref, status: "ARGUED" }]);
    expect(await onMap()).toEqual([]);
  }, 3_600_000);

  /*
   * The review of Task 33b, point 6. A dig's finds and its page's example go into the writer's packet, which is larger than before. Here every
   * call reports what it read as a token for three bytes (more than English takes), and every token costs one micro-unit.
   */
  it("a dig that brought items and an example is charged for its one writing and its one check and no more, inside what was told before it", async () => {
    const price = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
    const guard = new CostEnvelopeGuard({ store: new PostgresModelSpendStore(database.pool), policy: { perRunCeilingMicros: 1_000_000_000,
      closingCeilingMicros: 1_000_000_000, dailyCeilingMicros: Number.MAX_SAFE_INTEGER, perStoryCeilingMicros: 1_000_000_000 } });
    const admitAll: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, recordCall: () => undefined, assertUsageReported: () => undefined };
    const money: PreviewRunnerMoney = { buildCostEnvelopeSeam: () => () => admitAll, buildStoryCostEnvelopeSeam: () => () => admitAll,
      buildDigStepsCostEnvelopeSeam: () => (runId) => guard.answerUpdateSeam({ runId, price, requireReportedUsage: true }),
      providerPrices: new Map(TARGETS.map((target) => [target.providerRef, price])) };
    const OUTPUT = 500;
    const readTokens = (request: GateRequest): number => Math.ceil(Buffer.byteLength(JSON.stringify(request.body), "utf8") / 3);
    const usage = (request: GateRequest) => ({ input: readTokens(request), output: OUTPUT });
    const parentId = (await parentOf("v2-dig-charge-parent")).debate.runId;
    const items = (request: GateRequest, chat: string): GateOverride | null => request.kind !== "PATH_REWRITE_WRITER" ? null
      : { content: JSON.stringify({ ...JSON.parse(laterStepContent("PATH_REWRITE_WRITER", chat, "en")) as object, settled: "Forty-five metres are enough." }) };
    const digOf = (label: string, positionRef: string, over: Partial<Parameters<typeof runOnFive>[1]> = {}) => runOnFive(label, { plan: "plus", count: 2, set: digSet,
      dig: { parentRunId: parentId, positionRef }, purposeLines: runs.RESULT_LINES, askContract: { dig_run: true, dig_end_game: { version: null, ref: null }, dig_on_page: false },
      money, usage, before: (request, chat) => answerAs("After the dig")(request) ?? items(request, chat), ...over });
    // Beside it, a dig that read no page: nothing of a page is in its packet.
    const plain = await digOf("v2-dig-charge-plain", "b1");
    const rich = await digOf("v2-dig-charge-example", "b2", { web: "PLUS", pageText: longPage });
    const asked = (dig: typeof rich) => dig.gates.requests.filter((request) => request.kind.startsWith("END_GAME_"));
    const charged = async (runId: string) => (await q(database.pool, `SELECT entry.call_site_key AS key, spend.charge_micros::int AS micros, spend.attempt_id::text AS attempt,
        EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS waiver WHERE waiver.attempt_id = spend.attempt_id) AS site
      FROM ledger.model_spend AS spend JOIN ledger.ledger_entry AS entry ON entry.run_id = spend.run_id AND entry.attempt_id = spend.attempt_id
      WHERE spend.run_id=$1 AND entry.action_kind='MODEL_CALL' ORDER BY entry.sequence`, runId)) as { key: string; micros: number; attempt: string; site: boolean }[];
    const answerCharges = async (runId: string) => (await charged(runId)).filter((row) => row.key.startsWith("ANSWER_UPDATE:"));

    // The packet did grow, by the example; the calls did not: one writing and one check, whatever the dig brought.
    expect(fieldOf(asked(rich)[0]!, "pages")).toContain("in step 7 the crew marks 16 metres of the quay");
    expect(readTokens(asked(rich)[0]!)).toBeGreaterThan(readTokens(asked(plain)[0]!));
    for (const dig of [plain, rich]) {
      expect(await keysOf(dig.debate.runId)).toEqual(UPDATE_KEYS);
      expect(asked(dig).map((request) => request.kind)).toEqual(["END_GAME_WRITE", "END_GAME_CHECK"]);
      // Each call is charged once, for what it read and wrote, to the dig's person; the site takes none over.
      const rows = await answerCharges(dig.debate.runId);
      expect(rows.map((row) => [row.key, row.micros, row.site])).toEqual([["ANSWER_UPDATE:ANSWER:1", readTokens(asked(dig)[0]!) + OUTPUT, false],
        ["ANSWER_UPDATE:ANSWER_CHECK:1", readTokens(asked(dig)[1]!) + OUTPUT, false]]);
      expect(new Set(rows.map((row) => row.attempt)).size).toBe(2);
    }
    // Nothing of a dig is charged to the debate it is of.
    expect(await answerCharges(parentId)).toEqual([]);

    // The most one answer can cost is what it was: the same limit on what each call writes, the same tries and the same rounds.
    const limits = (dig: typeof rich) => asked(dig).map((request) => (request.body as { max_tokens?: number }).max_tokens);
    expect(limits(rich)).toEqual(limits(plain));
    expect(limits(rich).every((limit) => typeof limit === "number")).toBe(true);
    expect(INVESTIGATION_REPORT_POLICY).toMatchObject({ maxRounds: 2, freeMaxRounds: 1, answerBound: { maxAttempts: 3, tokenCeiling: 16_384 },
      checkerBound: { maxAttempts: 3, tokenCeiling: 32_768 } });

    // What the person was told before the dig holds: its rewrite and its answer took less, and the writer read less than was reckoned for it.
    const told = estimateDigUpdatesMicros({ level: 1, free: false }, { readerOne: price, topReaders: price });
    const took = await charged(rich.debate.runId);
    expect(took.map((row) => row.key).filter((key) => !key.startsWith("PATH_REWRITE:SUGGEST:")))
      .toEqual(["PATH_REWRITE:WRITER:1", "PATH_REWRITE:CHECKER:1", "ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_CHECK:1"]);
    // All of its own steps together, the path's next suggestions among them, which the figure counts elsewhere.
    expect(took.reduce((sum, row) => sum + row.micros, 0)).toBeLessThanOrEqual(told);
    expect(readTokens(asked(rich)[0]!)).toBeLessThanOrEqual(DIG_UPDATE_CALL_ALLOWANCES.answerInputTokens);

    // The same step again, by another copy: no call, and no charge.
    const before = [await charged(rich.debate.runId), await charged(parentId)];
    const gates = await harness.startGates({}, { unbilled: [] }, answerAs("Never asked"), undefined, usage);
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY, pathRewrite: true, money });
    expect(await advanceTree(composed.treeSweep!.tree, rich.debate.runId)).toBe("ANSWER_UPDATED");
    expect(gates.requests.filter((request) => request.kind !== "PROBE")).toEqual([]);
    expect([await charged(rich.debate.runId), await charged(parentId)]).toEqual(before);
  }, 2_400_000);

  it("a notebook too large for one writing: the ordinary update, one writing and one check, and the person gets its text without a structure", async () => {
    const parentId = (await parentOf("v2-dig-again-large-parent")).debate.runId;
    const [first, book] = [(await results().readEndGame(parentId, "first"))!, (await results().readNotebook(parentId, "first"))!];
    const wide: Notebook = { ...book, rests_on: [], entries: [...book.entries, ...Array.from({ length: 60 }, (_, at): NotebookEntry => ({ ref: `N${String(book.entries.length + at + 40)}`,
      kind: "GAP", status: "OPEN", path_id: null, path: null, text: `Gap ${String(at)} ${"words ".repeat(1_600)}`.trim(), attack: null, page: null, reason: null, node_ids: [] }))] };
    await store(parentId, randomUUID(), first, wide, "b1");
    const logged: { event: string; detail: Record<string, unknown> }[] = [];
    const dig = await cardDigOf(parentId, "v2-dig-again-large", answerAs("Never written"), { treeLog: (event, detail) => { logged.push({ event, detail }); } });
    expect(logged.filter(({ event }) => event === "END_GAME_MATERIAL_TOO_LARGE")).toHaveLength(1);
    expect(logged.filter(({ event }) => event === "END_GAME_AFTER_DIG_ORDINARY").map(({ detail }) => detail.reason)).toEqual(["MATERIAL_TOO_LARGE"]);
    expect(JSON.stringify(logged)).not.toContain("words words");
    expect(await keysOf(dig.debate.runId)).toEqual(UPDATE_KEYS);
    expect(wroteOn(dig)).toEqual([]);
    // The debate has a version before this one, so the update is the later one's.
    expect(contractsOf(dig).slice(-2)).toEqual(["answer-update.later.v1", "answer-update-check.v1"]);
    const [version] = await versionOf(parentId, dig.debate.runId);
    expect([version!.outcome, await results().readEndGame(parentId, version!.update_id), await results().readNotebook(parentId, version!.update_id)]).toEqual(["READY", null, null]);
    const served = await servedAnswer(parentId);
    expect(served).not.toHaveProperty("end_game");
    expect(served.main_answer?.current?.segments.map((segment) => segment.text)).toEqual((await openedVersion(parentId, version!)).segments);
  }, 2_400_000);

  it("a judgement debate: its dig writes the ordinary update, with today's calls, fields and stored members", async () => {
    const parentId = (await runOnFive("v2-dig-again-judgement-parent", { plan: "plus", count: 3, set: (runId) => storedPathsOf(runId, 3) })).debate.runId;
    expect(await receiptShapeOf(parentId)).not.toHaveProperty("end_game_attackers");
    const dig = await cardDigOf(parentId, "v2-dig-again-judgement", () => null);
    expect(await keysOf(dig.debate.runId)).toEqual(UPDATE_KEYS);
    expect(contractsOf(dig)).toEqual(["report.answer.v6", "report.answer-check.v5", "answer-update.v1", "answer-update-check.v1"]);
    const asked = dig.gates.requests.filter((request) => /^REPORT_ANSWER/u.test(request.kind) && materialOf(request).contractId.startsWith("answer-update"));
    for (const name of ["wanted", "notebook", "pages", "earlier_answer"]) expect(asked.map((request) => fieldOf(request, name))).toEqual([undefined, undefined]);
    const [version, ...others] = await versionOf(parentId, dig.debate.runId);
    expect([version!.outcome, others]).toEqual(["READY", []]);
    const content = await openedVersion(parentId, version!);
    expect([Object.keys(content).sort(), content.position_ref]).toEqual([["dig_result", "moved", "position_ref", "segments", "trigger", "v"], `b1@${dig.debate.runId.toLowerCase()}`]);
    // Its dig none of whose paths has an answer writes its update too, told by its first path, as before there were end games.
    const none = await cardDigOf(parentId, "v2-dig-again-judgement-none", noAnswerSoFar());
    expect(await keysOf(none.debate.runId)).toEqual(UPDATE_KEYS);
    const [told] = await versionOf(parentId, none.debate.runId);
    expect([told!.outcome, (await openedVersion(parentId, told!)).position_ref]).toEqual(["READY", `b1@${none.debate.runId.toLowerCase()}`]);
    expect(await partsOf(parentId)).toEqual([]);
    expect(await servedAnswer(parentId)).not.toHaveProperty("end_game");
  }, 2_400_000);

  /**
   * The end game, stage 2, Task 20: the run knows whose answer it argues for. The role and the wish reach the paths' web step, whose page
   * readers follow them (Task 27); since Task 21 they choose the words of the arguing AIs too (tests/integration/answer-legs-run.test.ts).
   * A marked dig's other steps, its planner with them, ask what a dig asks today.
   */
  const MARKED = Object.freeze({ dig_run: true, dig_end_game: { version: null, ref: null }, dig_on_page: false });
  const TODAYS_MODE = ["alreadyInvestigated", "cap", "origin", "paths", "purposeLines", "result", "reuse"];
  const WANTED = "A plan for the quay with each step in order.";

  it("a first debate argues for its own answer, a marked dig for its debate's, and a judgement debate for none; each path's writer is handed every path", async () => {
    // The debate's stored ask says it is no dig, as submit writes it.
    const first = await parentOf("v2-role-first", { web: "PLUS", askContract: { decision_scope: "personal" } });
    const parentId = first.debate.runId;
    expect(seen.modes.get(parentId)).toMatchObject({ role: "FIRST", wanted: WANTED, result: true });
    const titles = (await new PostgresStartPathsStore(database.pool).readStartPaths(parentId))!.paths.map(({ pathId, title, question }) => ({ pathId, title, question }));
    expect(titles).toHaveLength(3);
    expect(seen.others.get(parentId)).toEqual([titles, titles, titles]);

    const dig = await cardDigOf(parentId, "v2-role-dig", answerAs("The quay plan, again"), { web: "PLUS", purposeLines: runs.RESULT_LINES, askContract: MARKED });
    expect(seen.modes.get(dig.debate.runId)).toMatchObject({ role: "DIG", wanted: WANTED, result: false });
    expect(seen.looks.get(dig.debate.runId)).toBeUndefined();
    // The same dig without the mark is as it was, and both ask the same instructions, but for what argues the paths and the marked one's page readers.
    const plain = await cardDigOf(parentId, "v2-role-plain-dig", answerAs("The quay plan, once more"), { web: "PLUS", purposeLines: runs.RESULT_LINES, askContract: { dig_run: true } });
    expect(Object.keys(seen.modes.get(plain.debate.runId)!).sort()).toEqual(TODAYS_MODE);
    const arguing = (of: typeof dig) => [...new Set(of.gates.requests.filter((request) => /^(?:JUDGE|WEB_|PATH_OUTCOME)/u.test(request.kind) && request.answer === "OK")
      .map((request) => materialOf(request).contractId))].sort();
    const marked: Readonly<Record<string, string>> = { "web.read-all.v3": "web.read-all.result.v2", "web.read-top.v2": "web.read-top.result.v2" };
    expect(arguing(plain)).toEqual(expect.arrayContaining(["web.plan-dig.v4", ...Object.keys(marked)]));
    for (const run of [first, dig]) {
      const readers = run.gates.requests.filter((request) => /^WEB_READ_(?:ALL|TOP)$/u.test(request.kind));
      expect(new Set(readers.map((request) => materialOf(request).contractId))).toEqual(new Set(Object.values(marked)));
      for (const reader of readers) expect(fieldOf(reader, "wanted")).toBe(WANTED);
    }
    const argues = (id: string) => /^judge\.(?:path-root|support|attack|reply)\./u.test(id);
    expect(arguing(dig).filter((id) => !argues(id))).toEqual(arguing(plain).filter((id) => !argues(id)).map((id) => marked[id] ?? id).sort());
    expect(arguing(dig).filter(argues)).not.toEqual([]);
    expect(arguing(dig).filter((id) => argues(id) && !/^judge\.(?:path-root\.result|(?:support|attack)\.answer)\./u.test(id))).toEqual([]);
    expect(arguing(plain).filter((id) => argues(id) && /\.(?:result|answer)\./u.test(id))).toEqual([]);

    const judgement = await runOnFive("v2-role-judgement", { plan: "plus", count: 3, set: (runId) => storedPathsOf(runId, 3), web: "PLUS",
      purposeLines: { place: "Harbour Town" }, askContract: { decision_scope: "personal" } });
    const mode = seen.modes.get(judgement.debate.runId)!;
    expect(arguing(judgement).filter((id) => id.startsWith("web.read"))).toEqual(Object.keys(marked));
    expect([Object.keys(mode).sort(), mode.result]).toEqual([TODAYS_MODE, false]);
  }, 2_400_000);

  it("a dig whose public page joins a moment after it started waits for it in place: it works for what the page was asked for, at its first try", async () => {
    const page = (await results().readEndGame((await withPages()).debate.runId, "first"))!;
    const book = (await results().readNotebook((await withPages()).debate.runId, "first"))!;
    const joins = async (runId: string): Promise<void> => {
      const until = Date.now() + 90_000;
      while (seen.looks.get(runId) === undefined) {
        if (Date.now() > until) throw new Error("test: the dig never looked for its page");
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const material = PublicMaterialSchema.parse({ v: 1, publication_ref: randomUUID(), as_of: "2026-12-24T00:00:00.000Z", question: "How should the quay be run?", language: "en",
        answer: null, main_answer: null, paths: [], digs: [], earlier_report: null, end_game_base: { end_game: page, notebook: book } });
      // As the API seals it for the dig, in a session of its own.
      const sealed = (await withRunContentLease(database.pool, [runId], () => encryptAttestedContentForRun(database.pool, runId, PUBLIC_MATERIAL_CARRIER, runId, material)))!;
      await seeded([[`INSERT INTO identity.public_material (material_id,run_id,owner_ref,publication_ref,kind,content_ciphertext,content_attestation)
        VALUES ($1,$1,$2,$3,'DIG',$4::jsonb,$5)`, [runId, own().ownerRef, material.publication_ref, JSON.stringify(sealed.envelope), sealed.attestation]]]);
    };
    // Sent with lines of its own, which the site's page never does: nobody checked that sentence for the page.
    const OWN = "A sentence only the visitor sent.";
    const dig = await runOnFive("v2-role-public-dig", { plan: "plus", count: 2, set: digSet, web: "PLUS", onPublicPage: true, askContract: { ...MARKED, dig_on_page: true }, meanwhile: joins,
      purposeLines: { answers: [{ question: "What should the debate give you?", answer: "A plan I can follow", result: true, brief: OWN }] } });
    const digId = dig.debate.runId;
    const looks = seen.looks.get(digId)!;
    expect(looks[0]).toBe("NOT_JOINED_YET");
    expect(looks.at(-1)).toEqual({ wish: page.asked_for });
    expect(seen.modes.get(digId)).toMatchObject({ role: "DIG", wanted: page.asked_for, result: false });
    expect(page.asked_for).not.toBe(OWN);
    expect(JSON.stringify(dig.gates.requests)).not.toContain(OWN);
    // Its page readers are told the page's wish (Task 27).
    const readers = dig.gates.requests.filter((request) => /^WEB_READ_(?:ALL|TOP)$/u.test(request.kind));
    expect(readers.length).toBeGreaterThan(0);
    for (const reader of readers) expect(fieldOf(reader, "wanted")).toBe(page.asked_for);
    // Task 22: and its judges, every one of them, read the page's wish.
    for (const kind of ["REVIEW", "PANEL"]) expect([...new Set(dig.gates.requests.filter((request) => request.kind === kind).map((request) => fieldOf(request, "wanted")))], kind).toEqual([page.asked_for]);
    // One work item, settled at its first try: the wait used up no retry.
    expect(await q(database.pool, "SELECT state, terminal_reason FROM core.work_item WHERE run_id=$1", digId)).toEqual([{ state: "DONE", terminal_reason: null }]);
    expect(await q(database.pool, "SELECT 1 FROM core.work_item_retry WHERE run_id=$1", digId)).toEqual([]);
  }, 2_400_000);

  /**
   * The debate is public under `page`, and the page shows these visitors' digs: their path's text and their answer, with the answer's structure
   * and notes kept beside it, as the page's sweep writes them. What a visitor wrote is on the owner's own page only while the public page shows it.
   */
  const shownOn = async (parentId: string, page: string, digs: readonly string[]): Promise<void> => {
    const sealed = JSON.stringify({ v: 1, keyId: `publication-snapshot:${page}:v1`, nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" });
    await seeded([["INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,$3::jsonb,now())", [page, parentId, sealed]],
      [`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
        VALUES ($1,$2,$3,'PUBLISHED',$4,2,'PUBLIC_INDEXED_V1',now(),ledger.allocate_sequence())`, [randomUUID(), parentId, page, randomUUID()]],
      ...digs.flatMap((dig, at) => (["PATH", "MAIN_ANSWER"] as const).flatMap((kind, half) => {
        const updateId = randomUUID();
        return [...(kind === "MAIN_ANSWER" ? [["INSERT INTO identity.public_debate_result (publication_ref,piece,content_ciphertext) VALUES ($1,$2,$3::jsonb)", [page, updateId, sealed]] as const] : []),
        ["INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)",
          [page, at * 2 + half + 1, updateId, kind, kind === "PATH" ? "b1" : null, dig, sealed]],
        ["INSERT INTO identity.public_update_ref (update_id,public_ref) VALUES ($1,$2)", [updateId, randomUUID()]]] as const;
      }))]);
  };

  /** The owner digs a card after a visitor's versions, one allowed and on the page, one refused, one taken off. On stored rows: the versions are written as their digs write them. */
  const digsAfterVisitors = async (parentId: string, label: string) => {
    const [first, book] = [(await results().readEndGame(parentId, "first"))!, (await results().readNotebook(parentId, "first"))!];
    const example = book.entries.find((entry) => entry.kind === "EXAMPLE");
    expect(example, "the debate's pages gave an example").toBeDefined();
    const settledOn = (pathId: string, text: string): NotebookEntry => ({ ref: `N${String(book.entries.length + 40)}`, kind: "SETTLED", status: "SETTLED", path_id: pathId,
      path: "A path", text, attack: null, page: null, reason: null, node_ids: [] });
    const endGameWith = (title: string, line: string): EndGame => EndGameSchema.parse({ ...first, title, asked_for: first.asked_for, open: [], set_aside: [],
      parts: [{ heading: null, lines: [{ text: line, state: "SETTLED", other: null, why: null, unargued_amount: false }] }] });
    const [owners, allowed, refused, closed] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const [page, closedPage] = [randomUUID(), randomUUID()];
    const contribution = (digRunId: string, publicationRef: string, outcome: string) => [`INSERT INTO identity.public_contribution
      (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,check_ref,checked_at) VALUES ($1,$2,$3,$4,$4,'b1',$5,$6,clock_timestamp())`,
    [digRunId, own().ownerRef, publicationRef, parentId, outcome, randomUUID()]] as const;
    await seeded([contribution(allowed, page, "ALLOWED"), contribution(refused, page, "REFUSED"), contribution(closed, closedPage, "ALLOWED")]);
    await shownOn(parentId, page, [allowed]);
    const MINE = "Only the owner's own dig found this.";
    const THEIRS = "The visitor settled the first path.";
    const mine = endGameWith("The owner's", "Malt: 77 g");
    await store(parentId, owners, mine, { ...book, entries: [...book.entries, settledOn("b2", MINE)], rests_on: [] }, "b2");
    const visitors = endGameWith("The visitor's", "Quay: 40 metres");
    const bookSaying = (text: string): Notebook => ({ v: 1, entries: [settledOn("b1", text)], rests_on: [], written: null });
    await store(parentId, refused, endGameWith("The refused one's", "Barley: 1 g"), bookSaying("A refused dig said this."), "b1", A_VISITOR);
    await store(parentId, closed, endGameWith("The closed one's", "Rye: 2 g"), bookSaying("A dig taken off the page said this."), "b1", A_VISITOR);
    await store(parentId, allowed, visitors, bookSaying(THEIRS), "b1", A_VISITOR);
    await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,1,'REMOVE_DIG','DIG',$2,$3,$4,$5)`, [closedPage, closed, randomUUID(), randomUUID(), createHash("sha256").update("made up").digest("hex")]]]);

    const dig = await cardDigOf(parentId, label, answerAs("After the visitor", ["Malt: 77 g"]));
    const [version] = await versionOf(parentId, dig.debate.runId);
    expect(version!.outcome).toBe("READY");
    const [again, bookAgain] = [(await results().readEndGame(parentId, version!.update_id))!, (await results().readNotebook(parentId, version!.update_id))!];
    const texts = bookAgain.entries.map((entry) => entry.text);
    expect(texts).toContain(MINE);
    for (const never of ["A refused dig said this.", "A dig taken off the page said this."]) expect(texts).not.toContain(never);
    const [write] = wroteOn(dig);
    expect(fieldOf(write!, "pages")).toContain("in step 7 the crew marks 16 metres of the quay");
    expect(again.parts[0]!.lines.find((line) => line.text === "Malt: 77 g")).toMatchObject({ unargued_amount: false });      // argued in the owner's version alone
    expect(again.asked_for).toBe(first.asked_for);
    const firstPathSays = (of: Notebook): string[] => of.entries.filter((entry) => entry.path_id === "b1" && entry.kind === "SETTLED").map((entry) => entry.text);
    return { texts, firstPath: firstPathSays(bookAgain), firstPathBefore: firstPathSays(book), earlier: fieldOf(write!, "earlier_answer"), mine: endGameText(mine), visitors: endGameText(visitors), THEIRS,
      sent: JSON.stringify(dig.gates.requests.map((request) => request.body)) };
  };

  it("the owner digs again after a visitor: the notebook holds the owner's own entries alone, never the visitor's, a refused one's or a closed one's", async () => {
    const parentId = (await withPages()).debate.runId;
    // The owner's first private dig, from before the visitors': from its start on their own page takes nothing more of the public one.
    await cardDigOf(parentId, "v2-dig-again-before-visitor", noAnswerSoFar());
    const read = await digsAfterVisitors(parentId, "v2-dig-again-after-visitor");
    expect(read.earlier).toBe(read.mine);
    expect(read.texts).not.toContain(read.THEIRS);
    expect(read.firstPath).toEqual(read.firstPathBefore);
    for (const one of [read.THEIRS, "The visitor's"]) expect(read.sent, one).not.toContain(one);
  }, 2_400_000);

  it("without a private dig of the owner's the notebook holds the allowed visitor's entries, never a refused one's or a closed one's", async () => {
    const parentId = (await parentOf("v2-dig-again-no-private-parent", { web: "PLUS", pageText: longPage })).debate.runId;
    const read = await digsAfterVisitors(parentId, "v2-dig-again-no-private");
    expect(read.earlier).toBe(read.visitors);              // what the page shows
    expect(read.texts).toContain(read.THEIRS);
    expect(read.firstPath).toEqual([read.THEIRS]);
  }, 2_400_000);

  /** A visitor's dig as the page's own tables hold it, `outcome` what its check said; `removed`: staff took it off the page; `shown`: the page let its texts through. */
  const visitorsDig = async (parentId: string, digRunId: string, outcome = "ALLOWED", removed = false, shown = outcome === "ALLOWED"): Promise<void> => {
    const page = randomUUID();
    await seeded([[`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,check_ref,checked_at)
      VALUES ($1,$2,$3,$4,$4,'b1',$5,$6,clock_timestamp())`, [digRunId, randomUUID(), page, parentId, outcome, randomUUID()]],
    ...(removed ? [[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,1,'REMOVE_DIG','DIG',$2,$3,$4,$5)`, [page, digRunId, randomUUID(), randomUUID(), createHash("sha256").update("made up").digest("hex")]] as const] : [])]);
    if (shown) await shownOn(parentId, page, [digRunId]);
  };
  const THEIR_LINE = "Quay: 40 metres, said a visitor";
  const THEIRS = publicEndGame({ title: "The visitor's plan", parts: [{ heading: null,
    lines: [{ text: THEIR_LINE, state: "SETTLED", other: null, why: null, unargued_amount: false }] }] });
  const THEIR_BOOK: Notebook = NotebookSchema.parse({ v: 1, entries: [{ ref: "N1", kind: "SETTLED", status: "SETTLED", path_id: "b1", path: "A path", text: THEIR_LINE,
    attack: null, page: null, reason: null, node_ids: [] }], rests_on: [], written: null });

  // Stage 1's repairs, Task 2: an end game that only visitors gave the debate is not its owner's.
  it.each([["still on the page", "KEPT", "answer-update.later.v1"], ["taken off the page by staff", "REMOVED", "answer-update.v1"], ["refused by the page's own check", "REFUSED", "answer-update.v1"]] as const)(
    "a debate whose own answer came out ordinary and which a visitor's dig gave an end game (%s): the owner's next dig still writes a new answer", async (step, became, contract) => {
      const label = `v2-dig-again-visitors-only-${became.toLowerCase()}`;
      const parentId = (await runOnFive(`${label}-parent`, { plan: "plus", count: 3, set: (runId) => storedPathsOf(runId, 3) })).debate.runId;
      const visitors = randomUUID();
      await visitorsDig(parentId, visitors, "ALLOWED", became === "REMOVED", became !== "REFUSED");
      await store(parentId, visitors, THEIRS, THEIR_BOOK, "b1", A_VISITOR);
      const logged: string[] = [];
      const dig = await cardDigOf(parentId, label, () => null, { treeLog: (event, detail) => { logged.push(JSON.stringify({ event, ...detail })); } });
      expect(logged.filter((line) => line.includes("END_GAME_NOTEBOOK_UNREAD"))).toEqual([]);
      expect((await versionOf(parentId, dig.debate.runId)).map((row) => [row.outcome, row.failure_code])).toEqual([["READY", null]]);
      expect(contractsOf(dig).slice(-2)).toEqual([contract, "answer-update-check.v1"]);
      // Paid once, by its own dig: one writing and one check.
      expect(await keysOf(dig.debate.runId)).toEqual(UPDATE_KEYS);
      // What the page shows is the answer before it; what staff took off, or the page refused, is in nothing the dig reads.
      expect(dig.gates.requests.some((request) => JSON.stringify(request.body).includes(THEIR_LINE)), step).toBe(became === "KEPT");
      const [version] = await versionOf(parentId, dig.debate.runId);
      const served = await servedAnswer(parentId);
      expect(served).not.toHaveProperty("end_game");
      expect(served.main_answer?.current?.segments.map((segment) => segment.text)).toEqual((await openedVersion(parentId, version!)).segments);
    }, 2_400_000);

  it("Review Focus 2: the owner's own notebook lost still raises END_GAME_NOTEBOOK_UNREAD, also with a visitor's version beside it, and so does an erased debate", async () => {
    const parentId = (await parentOf("v2-dig-again-lost-parent")).debate.runId;
    // A dig without an answer writes no version, and makes the debate one its owner digs in.
    await cardDigOf(parentId, "v2-dig-again-lost", noAnswerSoFar());
    expect(await partsOf(parentId)).toEqual(["endgame:first", "notebook:first"]);
    const basis = async () => (await postgresInvestigationCloseSources(database.pool).investigationInputOf(parentId, null))!.endGame;
    const gone = (part: string) => seeded([[`DELETE FROM core.path_result_part WHERE run_id=$1 AND part=$2`, [parentId, part]]]);
    await gone("notebook:first");
    await expect(basis()).rejects.toMatchObject({ code: "END_GAME_NOTEBOOK_UNREAD" });
    const [allowed, refused] = [randomUUID(), randomUUID()];
    await visitorsDig(parentId, allowed);
    await visitorsDig(parentId, refused, "REFUSED");
    for (const run of [allowed, refused]) await store(parentId, run, THEIRS, THEIR_BOOK, "b1", A_VISITOR);
    await expect(basis()).rejects.toMatchObject({ code: "END_GAME_NOTEBOOK_UNREAD" });
    // Only once the debate holds none of its owner's is it a debate without one, whatever the visitors' checks said.
    await gone("endgame:first");
    expect(await basis()).toBeNull();
    // A list that says nothing, as an erased debate's does, is never taken for that.
    vi.spyOn(PostgresPathResultsRepository.prototype, "readEndGameVersions").mockResolvedValue(new Set());
    await expect(basis()).rejects.toMatchObject({ code: "END_GAME_NOTEBOOK_UNREAD" });
    vi.restoreAllMocks();
    // A version of the owner's own whose notebook is lost, beside the visitors'.
    const owners = randomUUID();
    await store(parentId, owners, THEIRS, THEIR_BOOK, "b2");
    await gone(`notebook:${(await versionsOf(parentId)).at(-1)!.update_id}`);
    await expect(basis()).rejects.toMatchObject({ code: "END_GAME_NOTEBOOK_UNREAD" });
  }, 2_400_000);
});
