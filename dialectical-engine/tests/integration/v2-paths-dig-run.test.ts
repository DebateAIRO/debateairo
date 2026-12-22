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
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AskRequestSchema, EndGameSchema, NotebookSchema, StoryBodySchema, endGamePlainTexts, type EndGame, type Notebook, type NotebookEntry, type PurposeLines, type StartPaths
} from "@debateai/contract";
import {
  MAIN_ANSWER_UPDATE_CARRIER, PATH_RESULT_CARRIERS, PATH_REWRITE_CARRIER, PostgresDigModelRunnerRepository, PostgresTreeUpdateRunnerRepository, PostgresDigPicksRepository, PostgresDigPicksRunnerRepository, PostgresInvestigationRepository,
  PostgresPathResultsRepository, PostgresStartPathsStore, decryptContentForRun, encryptAttestedContentForRun, endGamePartOf, migrate, notebookPartOf, withRunContentLease, type CryptoEnvelope, type Pool,
  type StoredPathViewpoint, type StoredStartPathSet
} from "@debateai/db";
import { mapPromptContractHash } from "@debateai/map";
import { ServeRepository } from "@debateai/serve";
import { engineSettingsOf, engineVersionPolicyStartValues, lengthGuidancePolicyStartValues, resolveLengthGuidance } from "@debateai/register";
import type { PerplexitySearchOutcome, PerplexitySearchRequest } from "@debateai/providers";
import { endGameText } from "@debateai/story";
import { engineContractHash } from "../../apps/runner/src/engine-contracts.js";
import { pointsOf, postgresPathRewriteSources } from "../../apps/runner/src/path-rewrite-sources.js";
import { advanceTree } from "../../apps/runner/src/path-climb.js";
import { PATH_REWRITE_CHECKER_MODEL, PATH_REWRITE_WRITER_MODEL, composePathRewrite } from "../../apps/runner/src/path-rewrite-composition.js";
import { postgresWebStepRunReaders } from "../../apps/runner/src/web-step.js";
import { postgresPurposeLines } from "../../apps/api/src/purpose-lines.js";
import { signBriefCandidatePaths, storedSetOf, verifyStartPathsAtAsk } from "../../apps/api/src/start-paths-at-ask.js";
import { newStartStepKey } from "../../apps/api/src/start-step/signing.js";
import { scriptedShapeAnswers } from "../support/debate-shape-harness.js";
import { laterStepContent } from "../support/gate-later-steps.js";
import { contractOf, team } from "../support/investigation-close-world.js";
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
  /** The end game's attackers on the receipt, as an ask that wants a thing mints them (absent: no end game). */
  endGameAttackers?: number;
  /** Each page found reads as `text` gives it from its own text (absent: as found). */
  pageText?: (text: string) => string }>) {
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
  const readAs = (outcome: PerplexitySearchOutcome): PerplexitySearchOutcome => options.pageText === undefined || outcome.outcome !== "FOUND" ? outcome
    : { ...outcome, pages: outcome.pages.map((page) => ({ ...page, text: options.pageText!(page.text) })) };
  const webSearch = web === null ? undefined : Object.freeze({ ...web.settings, search: port === null ? null : Object.freeze({
    search: (request: PerplexitySearchRequest, signal?: AbortSignal) => { searchModes.push(request.mode); return port.search(request, signal).then(readAs); } }) });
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
 * The end game, stage 1, Task 11: A DIG WRITES THE WHOLE ANSWER AGAIN. The parent asks for a usable thing, so its answer is an end game beside a
 * notebook. A card dig of it adds a path to the question, and the main-answer update written for that dig writes the whole answer again on
 * the dig's run, at the update's own keys, from the notebook as the dig changed it; its version keeps its own structure and notebook as two
 * sealed parts, and is what the owner's answer then serves. No version before it is changed, and a dig that cannot write one takes nothing away.
 */
describe("a dig writes the whole answer again (the end game, stage 1, Task 11)", () => {
  const RESULT_LINES: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A plan I can follow",
    result: true, brief: "A plan for the quay with each step in order." }] }) as PurposeLines;
  const results = () => new PostgresPathResultsRepository(database.pool);
  const updates = () => new PostgresTreeUpdateRunnerRepository(database.pool);
  const versionsOf = async (rootId: string) => await updates().readMainAnswers(rootId) ?? [];
  const versionOf = async (rootId: string, digId: string) => (await versionsOf(rootId)).filter((row) => row.trigger_kind === "PATH_ADDED"
    && row.trigger_run_id.toLowerCase() === digId.toLowerCase());
  const openedVersion = async (rootId: string, version: Readonly<{ update_id: string; content: CryptoEnvelope | null }>) =>
    await withRunContentLease(database.pool, [rootId], () => decryptContentForRun<unknown>(database.pool, rootId, MAIN_ANSWER_UPDATE_CARRIER,
      version.update_id, version.content!, null)) as Record<string, unknown>;
  const partsOf = async (rootId: string) => (await q(database.pool, `SELECT part FROM core.path_result_part WHERE run_id=$1
    AND (part LIKE 'endgame:%' OR part LIKE 'notebook:%') ORDER BY part`, rootId)).map((row) => String(row.part));
  const updateCalls = async (digId: string) => (await harness.modelCalls(digId)).filter((call) => /^(?:ANSWER_UPDATE|ENDGAME|RESULT):/u.test(call.call_site_key));
  /** What the owner reads of the debate now. */
  const servedAnswer = async (rootId: string) => {
    const answerId = (await q(database.pool, `SELECT answer_id FROM serve.answer WHERE run_id=$1 ORDER BY answer_version DESC LIMIT 1`, rootId))[0]!.answer_id as string;
    return (await new ServeRepository(database.pool).readAnswerProjection(answerId, { ownerRef: own().ownerRef, legacyAskerId: null }))!;
  };

  type Told = Readonly<{ ref: string; kind: string; status: string; text: string }>;
  const notebookOf = (request: GateRequest): Told[] => JSON.parse(materialOf(request).fields.find((field) => field.name === "notebook")!.content) as Told[];
  /** An answer in which nothing is found: a line for each thing settled and each thing open, the lines given after them. */
  const answerAs = (title: string, lines: readonly string[] = []) => (request: GateRequest): GateOverride | null => {
    if (request.kind !== "END_GAME_WRITE" && request.kind !== "END_GAME_REPAIR") return null;
    const { contractId } = materialOf(request);
    const entries = notebookOf(request);
    const settled = entries.filter((entry) => entry.status === "settled");
    const line = (text: string, state: string, refs: readonly string[]) => ({ text, state, other: null, why: state === "still_open" ? "Nobody settled it." : null, rests_on: refs });
    const examples = entries.filter((entry) => entry.kind.includes("example")).map((entry) => entry.ref);
    return { content: JSON.stringify({ title, parts: [{ heading: null, lines: [
      ...settled.map((entry, at) => line(entry.text, "settled", at === 0 ? [entry.ref, ...examples] : [entry.ref])),
      ...entries.filter((entry) => entry.status === "still open").map((entry) => line(entry.text, "still_open", [entry.ref])),
      ...lines.map((text) => line(text, "settled", [settled[0]!.ref]))] }], choices: [],
    entries: entries.map((entry) => ({ entry: entry.ref, used: true, why: null })), why_this_version: "It keeps what the paths settled.", stands_against: "",
    what_next: "Try it for one winter.", ...(request.kind === "END_GAME_REPAIR" ? { checking_changed: "It was put in order." } : {}),
    ...(contractId.includes(".after-dig.") ? { moved: "The dig added a path.", settled: "The queues follow the season.", still_open: null } : {}) }) };
  };
  /** Every path of the debate settles two amounts. */
  const SETTLED = Object.freeze(["Quay: 40 metres", "Lanes: 3"]);
  const settling = (request: GateRequest, chat: string): GateOverride | null => request.kind !== "PATH_OUTCOME_WRITER" ? null
    : { content: JSON.stringify({ ...JSON.parse(laterStepContent("PATH_OUTCOME_WRITER", chat, "en")) as object, settled: SETTLED.join("\n") }) };
  /** Pages long enough, with amounts enough, to be an example of what was asked for; each its own. */
  const longPage = (text: string): string => {
    const opening = text.slice(0, text.indexOf("."));
    return `${opening}, and the plan runs so: ${Array.from({ length: 12 }, (_, at) => `in step ${String(at + 1)} the crew marks ${String(at + 10)} metres of the quay`).join("; ")}.${text.slice(text.indexOf(".") + 1)}`;
  };
  const parentOf = (label: string, over: Partial<Parameters<typeof runOnFive>[1]> = {}) => runOnFive(label, { plan: "plus", count: 3,
    set: (runId) => storedPathsOf(runId, 3), purposeLines: RESULT_LINES, endGameAttackers: 0,
    before: (request, chat) => answerAs("The quay plan")(request) ?? settling(request, chat), ...over });

  /** A card dig of `parentId` under the main question. */
  async function cardDigOf(parentId: string, label: string, before: (request: GateRequest, chat: string) => GateOverride | null) {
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
      question: goal, before });
  }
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
    expect(await keysOf(digId)).toEqual(UPDATE_KEYS);
    const asked = dig.gates.requests.filter((request) => request.kind.startsWith("END_GAME_"));
    expect(asked.map((request) => materialOf(request).contractId)).toEqual(["end-game.write.after-dig.v1", "end-game.check.v1"]);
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

  it("a debate that fell back on the ordinary answer: its dig is an ordinary dig, end to end", async () => {
    // Every path settles hundreds of short lines: no notebook of it fits, while the ordinary answer's material does.
    const tooWide = (request: GateRequest, chat: string): GateOverride | null => request.kind !== "PATH_OUTCOME_WRITER" ? null
      : { content: JSON.stringify({ ...JSON.parse(laterStepContent("PATH_OUTCOME_WRITER", chat, "en")) as object,
        settled: Array.from({ length: 300 }, (_, at) => `Item ${String(at)}: ${String(at + 1)} g`).join("\n") }) };
    const parentId = (await parentOf("v2-dig-again-ordinary-parent", { before: tooWide })).debate.runId;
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

  // On stored rows: the versions are written as their digs write them; the whole run with a real visitor's dig is Task 18's.
  it("the owner digs again after a visitor: the notebook holds the owner's own entries and the allowed visitor's, never a refused one's or a closed one's", async () => {
    const parentId = (await withPages()).debate.runId;
    const [first, book] = [(await results().readEndGame(parentId, "first"))!, (await results().readNotebook(parentId, "first"))!];
    const example = book.entries.find((entry) => entry.kind === "EXAMPLE");
    expect(example, "the debate's pages gave an example").toBeDefined();
    const lineage = { maker: "maker-a", model_id: "model-a", transport: "openai-compatible-http", provider_ref: "provider:a" };
    const settledOn = (pathId: string, text: string): NotebookEntry => ({ ref: `N${String(book.entries.length + 40)}`, kind: "SETTLED", status: "SETTLED", path_id: pathId,
      path: "A path", text, attack: null, page: null, reason: null, node_ids: [] });
    const endGameWith = (title: string, line: string): EndGame => EndGameSchema.parse({ ...first, title, asked_for: first.asked_for, open: [], set_aside: [],
      parts: [{ heading: null, lines: [{ text: line, state: "SETTLED", other: null, why: null, unargued_amount: false }] }] });
    const store = async (digRunId: string, endGame: EndGame, notebook: Notebook, positionRef: string): Promise<void> => {
      const updateId = randomUUID();
      const sealed = (carrier: typeof MAIN_ANSWER_UPDATE_CARRIER | typeof PATH_RESULT_CARRIERS.part, id: string, value: unknown) =>
        withRunContentLease(database.pool, [parentId], () => encryptAttestedContentForRun(database.pool, parentId, carrier, id, value)).then((kept) => kept!);
      expect(await updates().recordMainAnswer({ updateId, rootRunId: parentId, basedOnUpdateId: (await versionsOf(parentId)).at(-1)?.update_id ?? null, triggerKind: "PATH_UPDATE",
        triggerId: randomUUID(), triggerRunId: digRunId, paidByOwnerRef: own().ownerRef, outcome: "READY", failureCode: null, writerLineage: lineage, checkerLineage: lineage,
        rounds: 1, artifactRefs: [], spentMicros: 1, settingsVersion: 1,
        content: await sealed(MAIN_ANSWER_UPDATE_CARRIER, updateId, { v: 1, segments: endGamePlainTexts(endGame), position_ref: positionRef, trigger: "PATH_REWRITE" }),
        endGameParts: { endGame: await sealed(PATH_RESULT_CARRIERS.part, endGamePartOf(updateId), endGame),
          notebook: await sealed(PATH_RESULT_CARRIERS.part, notebookPartOf(updateId), NotebookSchema.parse(notebook)) } })).toMatchObject({ outcome: "RECORDED" });
    };
    const [owners, allowed, refused, closed] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const [page, closedPage] = [randomUUID(), randomUUID()];
    const contribution = (digRunId: string, publicationRef: string, outcome: string) => [`INSERT INTO identity.public_contribution
      (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,check_ref,checked_at) VALUES ($1,$2,$3,$4,$4,'b1',$5,$6,clock_timestamp())`,
    [digRunId, own().ownerRef, publicationRef, parentId, outcome, randomUUID()]] as const;
    await seeded([contribution(allowed, page, "ALLOWED"), contribution(refused, page, "REFUSED"), contribution(closed, closedPage, "ALLOWED")]);
    const MINE = "Only the owner's own dig found this.";
    const THEIRS = "The visitor settled the first path.";
    await store(owners, endGameWith("The owner's", "Malt: 77 g"), { ...book, entries: [...book.entries, settledOn("b2", MINE)], rests_on: [] }, "b2");
    const visitors = endGameWith("The visitor's", "Quay: 40 metres");
    const bookSaying = (text: string): Notebook => ({ v: 1, entries: [settledOn("b1", text)], rests_on: [], written: null });
    await store(refused, endGameWith("The refused one's", "Barley: 1 g"), bookSaying("A refused dig said this."), "b1");
    await store(closed, endGameWith("The closed one's", "Rye: 2 g"), bookSaying("A dig taken off the page said this."), "b1");
    await store(allowed, visitors, bookSaying(THEIRS), "b1");
    await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,1,'REMOVE_DIG','DIG',$2,$3,$4,$5)`, [closedPage, closed, randomUUID(), randomUUID(), createHash("sha256").update("made up").digest("hex")]]]);

    const dig = await cardDigOf(parentId, "v2-dig-again-after-visitor", answerAs("After the visitor", ["Malt: 77 g"]));
    const [version] = await versionOf(parentId, dig.debate.runId);
    expect(version!.outcome).toBe("READY");
    const [again, bookAgain] = [(await results().readEndGame(parentId, version!.update_id))!, (await results().readNotebook(parentId, version!.update_id))!];
    const texts = bookAgain.entries.map((entry) => entry.text);
    expect(texts).toEqual(expect.arrayContaining([MINE, THEIRS]));
    expect(bookAgain.entries.filter((entry) => entry.path_id === "b1" && entry.kind === "SETTLED").map((entry) => entry.text)).toEqual([THEIRS]);
    for (const never of ["A refused dig said this.", "A dig taken off the page said this."]) expect(texts).not.toContain(never);
    const [write] = wroteOn(dig);
    expect(fieldOf(write!, "earlier_answer")).toBe(endGameText(visitors));              // what the page shows
    expect(fieldOf(write!, "pages")).toContain("in step 7 the crew marks 16 metres of the quay");
    expect(again.parts[0]!.lines.find((line) => line.text === "Malt: 77 g")).toMatchObject({ unargued_amount: false });      // argued in the owner's version alone
    expect(again.asked_for).toBe(first.asked_for);
  }, 2_400_000);
});
