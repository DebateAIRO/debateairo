// tests/integration/v2-paths-dig-run.test.ts (V4 start step, Task 55; spec 2026-11-03 §4.4 "Digs work the same way"). A dig of a
// path debate, end to end: the REAL runner composed as main.ts composes it on the preview (the path rewrite switched on), scripted
// gates, a migrated embedded PostgreSQL, one encrypted owner (tests/support/paths-run-harness.ts). The parent is a path debate on
// three paths; the dig joins its investigation under the parent's path b2 with three picks combined into two paths ([1, 2] and
// [3]). Each of the dig's paths is argued as its own branch with its own web search, in dig mode, its planner handed the
// investigation's digest (Task 55d: read inside the dig's own lease, each other debate under a lease of its own); no gap round; no story: the parent's
// path b2 is rewritten in its place, with the dig's own
// paths named b1 and b2, and the parent's path read from its own root in force: every point under it, without the root itself,
// whichever points its story names, and also when the parent has no story. A Free dig makes no web call and no gap call.
// Integration suites are skipped by the CI gate: run this file by hand, alone. Every name, question and page is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AskRequestSchema, DebateResultSchema, StoryBodySchema, debateResultText, type PurposeLines, type StartPaths } from "@debateai/contract";
import {
  MAIN_ANSWER_UPDATE_CARRIER, PATH_REWRITE_CARRIER, PostgresDigModelRunnerRepository, PostgresTreeUpdateRunnerRepository, PostgresDigPicksRepository, PostgresDigPicksRunnerRepository, PostgresInvestigationRepository,
  PostgresPathResultsRepository, PostgresStartPathsStore, decryptContentForRun, migrate, withRunContentLease, type CryptoEnvelope, type Pool,
  type StoredPathViewpoint, type StoredStartPathSet
} from "@debateai/db";
import { mapPromptContractHash } from "@debateai/map";
import { ServeRepository } from "@debateai/serve";
import { engineSettingsOf, engineVersionPolicyStartValues, lengthGuidancePolicyStartValues, resolveLengthGuidance } from "@debateai/register";
import type { PerplexitySearchRequest } from "@debateai/providers";
import { engineContractHash } from "../../apps/runner/src/engine-contracts.js";
import { pointsOf, postgresPathRewriteSources } from "../../apps/runner/src/path-rewrite-sources.js";
import { postgresInvestigationCloseSources } from "../../apps/runner/src/investigation-close-sources.js";
import { postgresWebStepRunReaders } from "../../apps/runner/src/web-step.js";
import { postgresPurposeLines } from "../../apps/api/src/purpose-lines.js";
import { signBriefCandidatePaths, storedSetOf, verifyStartPathsAtAsk } from "../../apps/api/src/start-paths-at-ask.js";
import { newStartStepKey } from "../../apps/api/src/start-step/signing.js";
import { scriptedShapeAnswers } from "../support/debate-shape-harness.js";
import { laterStepContent } from "../support/gate-later-steps.js";
import { FIVE_MAKER_REFS, OWNER_CALL_CONCURRENCY, previewDebateHarness } from "../support/preview-debate-harness.js";
import {
  PATHS_SETTINGS, materialOf, pathsShapeOf, pathsWebSettings, plannedSearchFor, readEveryPage, storedPathsOf
} from "../support/paths-run-harness.js";
import type { GateOverride, GateRecord, GateRequest } from "../support/preview-gate-stubs.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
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
/** A brief's three candidates for the parent's card, made up: one path each. */
const CANDIDATES = Object.freeze(["Queues peak only on winter mornings", "Queues come from the night ferries running empty", "Queues follow the tourist season"]);
/** The dig's three picks, made up: the first two combined into its path b1, the third its path b2. */
const PICKS = Object.freeze(["Do winter crossings fall by half?", "Do the night ferries run empty?", "Would a second pier cut the queues?"]);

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

/** A dig's set as Start seals it for picks [[1, 2], [3]]: b1 the first two combined, b2 the third. */
function digSet(runId: string): StoredStartPathSet {
  const pick = (pickNo: number): StoredPathViewpoint => Object.freeze({ viewpointId: null, pickNo, title: null, question: PICKS[pickNo - 1]!, own: false });
  return Object.freeze({ runId, source: "DIG_PICKS", width: 2, chosenBy: "PERSON", carryOnToReport: false, menu: null, paths: Object.freeze([
    Object.freeze({ pathId: "b1", pathNo: 1, author: "AI_COMBINED", title: "T1", question: "Q1?", viewpoints: Object.freeze([pick(1), pick(2)]),
      ownWords: Object.freeze([]) }),
    Object.freeze({ pathId: "b2", pathNo: 2, author: "AI_SUGGESTION", title: "T2", question: PICKS[2]!, viewpoints: Object.freeze([pick(3)]),
      ownWords: Object.freeze([]) })
  ]) });
}

/**
 * One path debate on the five companies (GLM by its writer ref beside the four, so the rewrite's Haiku and GLM are the run's own),
 * its set sealed as Start seals it; a dig first joins its parent's investigation under `dig.positionRef` and keeps its picks, as the
 * asks route does at start. The runner is composed with the path rewrite switched on; the web step on `web`'s plan, every search's
 * mode kept.
 */
async function runOnFive(label: string, options: Readonly<{ plan: "plus" | "free"; count: number; set: (runId: string) => StoredStartPathSet;
  dig?: Readonly<{ parentRunId: string; positionRef: string }>;
  /** A dig of a card under the main question ("w"), joined as the asks route joins one: no picks, no path under it. */
  card?: Readonly<{ parentRunId: string; place: string }>;
  web?: "PLUS" | "FREE"; before?: (request: GateRequest, chat: string) => GateOverride | null;
  /** The run's question line as asked (absent: the harness's own). */
  question?: string;
  /** Intent first, part 3a, Task 8: the run's step-2 lines, recorded as submit records them (absent: none). */
  purposeLines?: PurposeLines;
  /** Final review B-I1: the result's testers on the receipt, as a version that builds results mints them (absent: no result members). */
  endGameAttackers?: number }>) {
  const source = options.dig === undefined && options.card === undefined ? "MENU" : "DIG_PICKS";
  const plain = pathsShapeOf(options.plan, options.count, source, FIVE_MAKER_REFS.length);
  const shape = options.endGameAttackers === undefined ? plain : Object.freeze({ ...plain, endGameAttackers: options.endGameAttackers });
  const length = resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan: options.plan, answerLength: PATHS_SETTINGS.answerLength });
  const engine = engineSettingsOf(engineVersionPolicyStartValues(), { makers: FIVE_MAKER_REFS.length, mapOpening: false });
  const debate = await harness.admittedRun(label, { panelRefs: FIVE_MAKER_REFS, depth: 1, shapeV2: shape, settings: PATHS_SETTINGS, length, engine,
    owner: own(), ...(options.question === undefined ? {} : { question: options.question }) });
  expect(await new PostgresStartPathsStore(database.pool).recordStartPaths(options.set(debate.runId))).toBe("RECORDED");
  if (options.purposeLines !== undefined) {
    expect(await postgresPurposeLines(database.pool).record(own().ownerRef, debate.runId, options.purposeLines)).toBe("RECORDED");
  }
  if (options.dig !== undefined) {
    const place = `path:${options.dig.positionRef}`;
    expect(await new PostgresInvestigationRepository(database.pool).join({ ownerRef: own().ownerRef, parentRunId: options.dig.parentRunId,
      childRunId: debate.runId, places: [place], mode: "quick" })).toMatchObject({ outcome: "JOINED", digLevel: 1 });
    expect(await new PostgresDigPicksRepository(database.pool).record({ ownerRef: own().ownerRef, runId: debate.runId,
      parentRunId: options.dig.parentRunId, positionRef: options.dig.positionRef,
      picks: PICKS.map((text, at) => ({ kind: "NEEDS_MORE_WEB" as const, suggestionId: `sg-${String(at + 1)}`, place, author: "AI_SUGGESTION" as const, text }))
    })).toBe("RECORDED");
  }
  if (options.card !== undefined) {
    expect(await new PostgresInvestigationRepository(database.pool).join({ ownerRef: own().ownerRef, parentRunId: options.card.parentRunId,
      childRunId: debate.runId, places: [options.card.place], mode: "quick" })).toMatchObject({ outcome: "JOINED", digLevel: 1 });
    expect(await new PostgresDigPicksRepository(database.pool).record({ ownerRef: own().ownerRef, runId: debate.runId,
      parentRunId: options.card.parentRunId, positionRef: null, picks: [] })).toBe("RECORDED");
  }
  const scripted = scriptedShapeAnswers(debate.question);
  const planSearch = options.web === "PLUS";
  const web = options.web === undefined ? null : pathsWebSettings(options.web);
  const searchModes: string[] = [];
  const port = web?.settings.search ?? null;
  const webSearch = web === null ? undefined : Object.freeze({ ...web.settings, search: port === null ? null : Object.freeze({
    search: (request: PerplexitySearchRequest, signal?: AbortSignal) => { searchModes.push(request.mode); return port.search(request, signal); } }) });
  // GLM answers (a debate script names no unbilled model), so the rewrite and the final steps sit in Haiku and GLM.
  const gates = await harness.startGates({}, { unbilled: [] }, (request, chat) => options.before?.(request, chat)
    ?? (planSearch ? plannedSearchFor(request, chat) ?? readEveryPage(request, chat) : null) ?? scripted(request, chat));
  const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY,
    debateShape: { mapContractHash: mapPromptContractHash() }, engine: { engineContractHash: engineContractHash() },
    ...(webSearch === undefined ? {} : { webSearch }), pathRewrite: true });
  const result = await harness.completedRun(composed, debate, gates);
  return { debate, gates, result, calls: await harness.modelCalls(debate.runId), queries: web?.queries ?? [], searchModes };
}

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
 * Intent first, part 3a, Task 8 (decisions 9 and 12): a dig of a debate that has a result builds that result again. The parent asks for a
 * usable thing (its answer marked `result`, a brief), so its serve step builds and stores its first result; a card dig of it then adds a
 * path to the question, and the main-answer update written for that dig makes one call at ANSWER_UPDATE:RESULT:1 on the dig's run (the
 * result's build contract, over the update's own material with `wanted` and `settled`, no `pages`), is asked told of the new result and
 * checked by the check that may name it, and its version stores the rebuilt result, its pages as decision 12 merges them.
 */
describe("a dig of a result debate builds the result again (intent first, part 3a, Task 8)", () => {
  const RESULT_LINES: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A plan I can follow",
    result: true, brief: "A plan for the quay with each step in order." }] }) as PurposeLines;

  it("the card dig's update: one ANSWER_UPDATE:RESULT:1 call on the dig's run, the update told of the new result, the version storing it", async () => {
    const parent = await runOnFive("v2-dig-result-parent", { plan: "plus", count: 3, set: (runId) => storedPathsOf(runId, 3), purposeLines: RESULT_LINES, endGameAttackers: 0 });
    const parentId = parent.debate.runId;
    const first = await new PostgresPathResultsRepository(database.pool).readPathResult(parentId);
    expect(first).not.toBeNull();
    const key = newStartStepKey();
    const ownerScope = `owner:${own().ownerRef}`;
    const goal = "Which kind of winter queue is the most likely, and what follows from it?";
    const signed = signBriefCandidatePaths(key, { ownerScope, parentRunId: parentId, place: "w" }, CANDIDATES);
    const startPaths: StartPaths = { source: "DIG_PICKS", width: 3, chosen_by: "PERSON",
      paths: signed.map((path, at) => ({ title: path.title, question: path.question, members: [{ candidate_no: at + 1 }], combine_ref: path.ref })) };
    const ask = AskRequestSchema.parse({ question_line: goal, risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker:brief",
      composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "brief", as_of: "2026-12-03T00:00:00.000Z", steering_presets: [],
      plan_tier: "premium", steering_annotations: [], parent: { parent_run_id: parentId, places: ["w"], mode: "quick" }, start_paths: startPaths });
    const verified = verifyStartPathsAtAsk({ key, ownerScope, ask, planKey: "plus", settingsVersion: 1, widths: { options: [3, 5, 7], default: 5 },
      dig: { parentRunId: parentId, picks: [], pickAuthors: [], place: "w" }, now: new Date() });
    const dig = await runOnFive("v2-dig-result-card", { plan: "plus", count: 3, set: (runId) => storedSetOf(runId, verified),
      card: { parentRunId: parentId, place: "w" }, question: goal });
    const digId = dig.debate.runId;
    // One rebuild, on the dig's run, at its own key; the dig itself is no result debate (no RESULT: call of its own).
    const calls = await q(database.pool, `SELECT call_site_key, outcome FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL'
      AND (call_site_key LIKE 'ANSWER_UPDATE:RESULT%' OR call_site_key LIKE 'RESULT:%') ORDER BY sequence`, digId);
    expect(calls).toEqual([{ call_site_key: "ANSWER_UPDATE:RESULT:1", outcome: "OK" }]);
    const rebuilds = dig.gates.requests.filter((request) => request.kind === "RESULT_BUILD");
    expect(rebuilds).toHaveLength(1);
    const material = materialOf(rebuilds[0]!);
    expect(material.contractId).toBe("result.build.v1");
    expect(material.fields.map((field) => field.name)).toContain("wanted");
    expect(material.fields.map((field) => field.name)).toContain("settled");
    expect(material.fields.map((field) => field.name)).not.toContain("pages");
    expect(material.fields.find((field) => field.name === "wanted")?.content).toBe("A plan for the quay with each step in order.");
    // The update is asked told of the result and checked by the check that may name it; the result's text is in their field.
    const update = dig.gates.requests.filter((request) => ["REPORT_ANSWER", "REPORT_ANSWER_CHECK"].includes(request.kind)
      && materialOf(request).contractId.startsWith("answer-update"));
    expect(update.map((request) => materialOf(request).contractId)).toEqual([expect.stringMatching(/^answer-update\.(?:follow-ups\.)?(?:later\.)?(?:follow-ups\.)?result\.v1$/u),
      "answer-update-check.result.v1"]);
    // The version for the path the dig added stores the rebuilt result; the parent built on no page, and the rebuild names none: own knowledge.
    const versions = ((await new PostgresTreeUpdateRunnerRepository(database.pool).readMainAnswers(parentId)) ?? [])
      .filter((row) => row.trigger_kind === "PATH_ADDED" && row.trigger_run_id.toLowerCase() === digId.toLowerCase());
    expect(versions.map((row) => row.outcome)).toEqual(["READY"]);
    const content = await withRunContentLease(database.pool, [parentId], () => decryptContentForRun<unknown>(database.pool, parentId,
      MAIN_ANSWER_UPDATE_CARRIER, versions[0]!.update_id, versions[0]!.content as CryptoEnvelope, null)) as { result?: unknown };
    const stored = DebateResultSchema.parse(content.result);
    expect([stored.builds_on, stored.harm, stored.testing_changed]).toEqual([null, false, null]);
    expect(materialOf(update[0]!).fields.find((field) => field.name === "result")?.content).toBe(debateResultText(stored));
    // The first result's row is as it was: insert-once, never changed by a dig.
    expect(await new PostgresPathResultsRepository(database.pool).readPathResult(parentId)).toEqual(first);
  }, 1_800_000);

  /**
   * A card dig of `parentId` under the main question, its rebuild answering one plan line of its own (`line`); `reply`, when given, is the
   * rebuild's whole reply instead.
   */
  async function cardDigOf(parentId: string, label: string, line: string, reply?: string) {
    const key = newStartStepKey();
    const ownerScope = `owner:${own().ownerRef}`;
    const goal = "Which kind of winter queue is the most likely, and what follows from it?";
    const signed = signBriefCandidatePaths(key, { ownerScope, parentRunId: parentId, place: "w" }, CANDIDATES);
    const startPaths: StartPaths = { source: "DIG_PICKS", width: 3, chosen_by: "PERSON",
      paths: signed.map((path, at) => ({ title: path.title, question: path.question, members: [{ candidate_no: at + 1 }], combine_ref: path.ref })) };
    const ask = AskRequestSchema.parse({ question_line: goal, risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker:brief",
      composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "brief", as_of: "2026-12-03T00:00:00.000Z", steering_presets: [],
      plan_tier: "premium", steering_annotations: [], parent: { parent_run_id: parentId, places: ["w"], mode: "quick" }, start_paths: startPaths });
    const verified = verifyStartPathsAtAsk({ key, ownerScope, ask, planKey: "plus", settingsVersion: 1, widths: { options: [3, 5, 7], default: 5 },
      dig: { parentRunId: parentId, picks: [], pickAuthors: [], place: "w" }, now: new Date() });
    return runOnFive(label, { plan: "plus", count: 3, set: (runId) => storedSetOf(runId, verified), card: { parentRunId: parentId, place: "w" },
      question: goal, before: (request) => request.kind === "RESULT_BUILD"
        ? { content: reply ?? JSON.stringify({ parts: [{ heading: null, lines: [line] }], not_argued: [], still_argued: [], rests_on: [] }) } : null });
  }

  // Task 8 review, fix 6: the root's newest result is the newest finished version that carries one, not the first result's row.
  it("after two digs the root's result read is the second dig's version's, over the first row and the first dig's version", async () => {
    const parent = await runOnFive("v2-dig-result-twice-parent", { plan: "plus", count: 3, set: (runId) => storedPathsOf(runId, 3), purposeLines: RESULT_LINES, endGameAttackers: 0 });
    const parentId = parent.debate.runId;
    const first = (await new PostgresPathResultsRepository(database.pool).readPathResult(parentId))!;
    expect(first).not.toBeNull();
    const one = await cardDigOf(parentId, "v2-dig-result-twice-one", "First lay out the quay, then the queue lanes.");
    const two = await cardDigOf(parentId, "v2-dig-result-twice-two", "Mark the queue lanes first, then widen the quay.");
    const versions = ((await new PostgresTreeUpdateRunnerRepository(database.pool).readMainAnswers(parentId)) ?? [])
      .filter((row) => row.trigger_kind === "PATH_ADDED");
    expect(versions.map((row) => [row.trigger_run_id.toLowerCase(), row.outcome])).toEqual([[one.debate.runId.toLowerCase(), "READY"],
      [two.debate.runId.toLowerCase(), "READY"]]);
    const read = await postgresInvestigationCloseSources(database.pool).investigationInputOf(parentId, null);
    expect(read?.result?.parts).toEqual([{ heading: null, lines: ["Mark the queue lanes first, then widen the quay."] }]);
    expect(read?.resultBasis?.brief).toBe("A plan for the quay with each step in order.");
    // The row is still the first result, and the first dig's version still holds its own.
    expect(await new PostgresPathResultsRepository(database.pool).readPathResult(parentId)).toEqual(first);
    const opened = await withRunContentLease(database.pool, [parentId], () => decryptContentForRun<unknown>(database.pool, parentId,
      MAIN_ANSWER_UPDATE_CARRIER, versions[0]!.update_id, versions[0]!.content as CryptoEnvelope, null)) as { result?: unknown };
    expect(DebateResultSchema.parse(opened.result).parts).toEqual([{ heading: null, lines: ["First lay out the quay, then the queue lanes."] }]);
  }, 2_400_000);

  // Integration of parts 3a and 3b: the runner stores a rebuilt result in the dig's main-answer version (`MainAnswerContent.result`); the
  // served answer picks the newest finished version carrying one (packages/serve `mainAnswerResultOf`), else the first row. Neither branch
  // could test the two together: the owner's SERVED answer, after a dig whose rebuild failed and then after one whose rebuild held.
  it("the served answer: the first result after a dig whose rebuild failed, the rebuilt one after a dig whose rebuild held", async () => {
    const parent = await runOnFive("v2-dig-result-served-parent", { plan: "plus", count: 3, set: (runId) => storedPathsOf(runId, 3), purposeLines: RESULT_LINES, endGameAttackers: 0 });
    const parentId = parent.debate.runId;
    const first = (await new PostgresPathResultsRepository(database.pool).readPathResult(parentId))!;
    expect(first).not.toBeNull();
    const servedResult = async () => {
      const answerId = (await q(database.pool, `SELECT answer_id FROM serve.answer WHERE run_id=$1 ORDER BY answer_version DESC LIMIT 1`, parentId))[0]!.answer_id as string;
      return (await new ServeRepository(database.pool).readAnswerProjection(answerId, { ownerRef: own().ownerRef, legacyAskerId: null }))?.result;
    };
    expect(await servedResult()).toEqual(first);
    const openedOf = async (digRunId: string) => {
      const versions = ((await new PostgresTreeUpdateRunnerRepository(database.pool).readMainAnswers(parentId)) ?? [])
        .filter((row) => row.trigger_kind === "PATH_ADDED" && row.trigger_run_id.toLowerCase() === digRunId.toLowerCase());
      expect(versions.map((row) => row.outcome)).toEqual(["READY"]);
      return await withRunContentLease(database.pool, [parentId], () => decryptContentForRun<unknown>(database.pool, parentId,
        MAIN_ANSWER_UPDATE_CARRIER, versions[0]!.update_id, versions[0]!.content as CryptoEnvelope, null)) as { result?: unknown };
    };
    // A rebuild whose reply is no result: the dig's version is written and finished, but keeps none, so the first result stays served.
    const failed = await cardDigOf(parentId, "v2-dig-result-served-failed", "", "This is not a result.");
    expect(failed.gates.requests.filter((request) => request.kind === "RESULT_BUILD").length).toBeGreaterThan(0);
    expect(await openedOf(failed.debate.runId)).not.toHaveProperty("result");
    expect(await servedResult()).toEqual(first);
    // A rebuild that holds: its version stores the rebuilt result, and the served answer carries exactly that one.
    const held = await cardDigOf(parentId, "v2-dig-result-served-held", "Widen the quay before the summer timetable.");
    const stored = DebateResultSchema.parse((await openedOf(held.debate.runId)).result);
    expect(stored.parts).toEqual([{ heading: null, lines: ["Widen the quay before the summer timetable."] }]);
    const served = await servedResult();
    expect(served).toEqual(stored);
    expect(served).not.toEqual(first);
  }, 2_400_000);
});
