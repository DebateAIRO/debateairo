// A debate claimed again AFTER its first copy saved nodes (docs/reviews/2026-10-14-reclaim-strength-lineage/REPORT.md):
// a runner crash, restart, time limit or lost claim lets the work item's claim lapse, and the next copy that claims it
// must RESUME the debate (owner ruling 2026-10-14, the true resume; design docs/superpowers/specs/
// 2026-10-14-reclaim-resume-design.md): every call the first copy got answered is replayed from the record, never
// asked or paid again, the first copy's nodes are set aside (stale), and the debate is argued to the same answer as a
// copy that was never interrupted. Before this fix the second copy re-authored every site at full price and failed at
// propagation with STRENGTH_LINEAGE_UNRESOLVED.
//
// Each case admits ONE run into a seed copy of the migrated template (the reviewer turn is hashed off the run id, so the
// reference and the re-claimed copy must share it), argues it straight through in one copy (the reference), and in
// another loses the first copy partway (the keep-alive's time limit: `task.signal` aborted, the same abandon as a lost
// claim), lapses the claim and lets a second copy finish it. CI runs this file on every change
// (tests/ci-integration-auth.txt); it needs nothing outside the repository.
import { createRunnerAskedStop } from "../../apps/runner/src/asked-stop.js";
import { createModelCallCounter, createRunnerRetirementSignal, createTaskExecutionCounter } from "../../apps/runner/src/runner-retirement.js";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { CostEnvelopeGuard, PostgresModelSpendStore } from "@debateai/budget";
import { PostgresPathResultsRepository, createPool, migrate, type PathResultsStore, type Pool } from "@debateai/db";
import type { CallConcurrencyPolicy } from "@debateai/register";
import { TypedDomainError } from "@debateai/kernel";
import type { ProviderCallRequest, ProviderCostEnvelopeSeam } from "@debateai/providers";
import { advanceTree } from "../../apps/runner/src/path-climb.js";
import { pathOutcomeSubjectOf } from "../../apps/runner/src/path-outcomes.js";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import { readReplayBook } from "../../apps/runner/src/run-replay.js";
import { digRunHarness } from "../support/dig-run-harness.js";
import {
  OWNER_CALL_CONCURRENCY,
  PANEL_REFS,
  QWEN,
  RUN_RESILIENCE,
  TARGETS,
  olderReleaseWording,
  previewDebateHarness,
  type AdmittedRun,
  type PreviewRunnerMoney
} from "../support/preview-debate-harness.js";
import type { GateOverride, GateRequest } from "../support/preview-gate-stubs.js";
import { scriptedAnswers } from "../support/scripted-answers.js";
import { scriptedShapeAnswers, shapeForTest } from "../support/debate-shape-harness.js";
import { copyDatabase, dropDatabase } from "../support/saved-debate.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { admittedPathsRun, composedPathsRunner, materialOf, type PathsDebateOptions } from "../support/paths-run-harness.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { MapChoiceRepository, mapPromptContractHash } from "@debateai/map";
import type { DebateShapeCeilingInput } from "@debateai/register";
import type { DebateShapeSettings } from "@debateai/contract";

let database: TestDatabase;
let admin: Pool;
const stubClosers: (() => Promise<void>)[] = [];
const MIGRATED_COPY = "reclaim_resume_migrated";
const databaseUrl = (name: string): string => database.connectionString.replace(/\/[^/?]+(?=\?|$)/u, `/${name}`);
const SHAPE_SETTINGS = { debateShape: { mapContractHash: mapPromptContractHash() } } as const;
const STANDARD: DebateShapeSettings = { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" };

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  admin = createPool(databaseUrl("postgres"), { max: 1 });
  await copyDatabase(admin, "debateai_s00", MIGRATED_COPY);
}, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); });
afterAll(async () => { await admin?.end(); await database?.stop(); });

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu;
const VOLATILE_KEYS = new Set([
  "created_at_seq", "at_seq", "sealed_at_seq", "relevant_as_of", "content_hash", "replay_handle", "input_hash", "recorded_at"
]);
type LiveDebate = Readonly<Record<string, unknown>>;

/**
 * What a run's LIVE debate holds (tests/support/saved-debate.ts's `savedDebate`, without what was set aside): its nodes
 * that are not stale, their edges, judgements and reviews, the answer, its fact bundle and composed text, and the map's
 * positions — every random id named by its place (`node#k` in save order). A stale node is named as the live node
 * saved from the same author reply, so a recorded call site naming it reads as the live node's.
 */
const rowsOf = async (pool: Pool, sql: string, values: readonly unknown[]): Promise<Record<string, unknown>[]> =>
  (await pool.query<{ row: Record<string, unknown> }>(sql, [...values])).rows.map((entry) => entry.row);
const LIVE_NODE_IDS = `SELECT node_id FROM core.node WHERE run_id=$1 AND generation_status <> 'stale'`;

/**
 * The run's random ids by their place: a live node as `node#k` (save order), a live edge as `edge#k`, and a stale node
 * as the live node saved from the same author reply, so a recorded call site naming it reads as the live node's.
 */
async function idNames(pool: Pool, runId: string) {
  const nodes = await rowsOf(pool, `SELECT to_jsonb(node) AS row FROM core.node AS node
    WHERE run_id=$1 AND generation_status <> 'stale' ORDER BY created_at_seq`, [runId]);
  const edges = await rowsOf(pool, `SELECT to_jsonb(edge) AS row FROM core.edge AS edge
    WHERE run_id=$1 AND source_node_id IN (${LIVE_NODE_IDS}) ORDER BY created_at_seq`, [runId]);
  const names = new Map<string, string>();
  nodes.forEach((node, index) => names.set(String(node.node_id), `node#${String(index)}`));
  edges.forEach((edge, index) => names.set(String(edge.edge_id), `edge#${String(index)}`));
  const stale = await pool.query<{ node_id: string; provenance_ref: string }>(
    `SELECT node_id::text, provenance_ref::text FROM core.node WHERE run_id=$1 AND generation_status = 'stale'`, [runId]);
  for (const node of stale.rows) {
    const same = nodes.find((entry) => String(entry.provenance_ref) === node.provenance_ref);
    names.set(node.node_id, same === undefined ? "stale-node" : names.get(String(same.node_id))!);
  }
  const nameIds = (text: string): string => text.replace(UUID, (id) => names.get(id.toLowerCase()) ?? "<id>");
  return { nodes, edges, names, nameIds };
}

async function liveDebate(pool: Pool, runId: string, answerId: string): Promise<LiveDebate> {
  const rows = (sql: string, values: readonly unknown[]) => rowsOf(pool, sql, values);
  const live = LIVE_NODE_IDS;
  const { nodes, edges, names, nameIds } = await idNames(pool, runId);
  const artifacts = await pool.query<{ raw_artifact_ref: string; call_site_key: string; actor_ref: string }>(
    `SELECT raw_artifact_ref::text, call_site_key, actor_ref FROM ledger.ledger_entry
      WHERE run_id=$1 AND raw_artifact_ref IS NOT NULL AND call_site_key IS NOT NULL ORDER BY sequence`, [runId]);
  for (const artifact of artifacts.rows) {
    names.set(artifact.raw_artifact_ref, `answer(${nameIds(artifact.call_site_key)} @ ${artifact.actor_ref})`);
  }
  const named = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, field: unknown) =>
    VOLATILE_KEYS.has(key) ? undefined : typeof field === "string" ? nameIds(field) : field));
  return Object.freeze({
    nodes: named(nodes),
    edges: named(edges),
    reduced: named(await rows(`SELECT to_jsonb(reduced) AS row FROM ledger.reduced_judgement AS reduced
      WHERE run_id=$1 AND node_id IN (${live}) ORDER BY at_seq`, [runId])),
    reviews: named(await rows(`SELECT to_jsonb(review) AS row FROM ledger.node_review AS review
      WHERE run_id=$1 AND node_id IN (${live}) ORDER BY at_seq`, [runId])),
    answer: named(await rows(`SELECT to_jsonb(answer) AS row FROM serve.answer AS answer WHERE answer_id=$1 ORDER BY answer_version`, [answerId])),
    factBundle: named(await rows(`SELECT to_jsonb(bundle) AS row FROM serve.fact_bundle AS bundle WHERE run_id=$1 ORDER BY version`, [runId])),
    composed: named(await rows(`SELECT to_jsonb(composed) AS row FROM serve.composed_text AS composed
      JOIN serve.fact_bundle AS bundle ON bundle.fact_bundle_id = composed.fact_bundle_id WHERE bundle.run_id=$1 ORDER BY composed.attempt`, [runId])),
    mapPositions: named(await rows(`SELECT to_jsonb(position) AS row FROM core.map_position AS position WHERE run_id=$1 ORDER BY root_index`, [runId]))
  });
}

type Answers = (request: GateRequest, chat: string) => GateOverride | null;
/** When the first copy is lost: handed each /complete request (and how many of its kind came before), true to lose it. */
type LoseAt = (request: GateRequest, seenOfKind: number) => boolean;

interface Variant {
  readonly label: string;
  readonly depth: number;
  readonly callConcurrency?: CallConcurrencyPolicy;
  readonly shape?: Readonly<{ shape: DebateShapeCeilingInput; settings: DebateShapeSettings }>;
  readonly answers: (question: string) => Answers;
  readonly loseAt: LoseAt;
  /** The first copy's process is asked to end (asked-stop.ts) at `loseAt`, instead of losing its claim there. */
  readonly stopAsked?: boolean;
  /** Run resilience (the preview's sit-out book) on both copies. */
  readonly resilience?: boolean;
  /** Asked first for every request the SECOND copy sends (the world changed while the run was lost); null: scripted. */
  readonly secondCopy?: (request: GateRequest) => GateOverride | null;
}

interface Outcome {
  readonly saved: LiveDebate;
  /** The run's nodes set aside (stale) at the end. */
  readonly staleNodes: number;
  /**
   * Debate shape: each argued answer's root as the map's reader serves it (the root in force), named, with whether that
   * node is stale; empty on a run without a map.
   */
  readonly mapRoots: readonly Readonly<{ answerId: string; root: string; stale: boolean }>[];
  /** Every call site answered OK (node ids named), in ledger order, with the copy that asked it (1 or 2; the reference is copy 1). */
  readonly okCalls: readonly Readonly<{ key: string; copy: 1 | 2 }>[];
  /** The first copy's saved node count when it was lost (the reference: 0). */
  readonly nodesWhenLost: number;
  /** Calls the first copy had sent and not yet seen answered when it was lost (their results may be lost with it). */
  readonly inFlightWhenLost: number;
  /** The second copy's answered review calls whose site names a node set aside (the earliest copy's id for that node). */
  readonly reviewsAtEarlierSites: number;
}

/** Runs one debate to its answer in a copy of the seed; `lose` loses its first copy partway and lets a second finish. */
async function argueInCopy(seedName: string, copy: string, seed: AdmittedRun, variant: Variant, lose: boolean): Promise<Outcome> {
  await copyDatabase(admin, seedName, copy);
  const pool = createPool(databaseUrl(copy));
  try {
    const harness = previewDebateHarness({ pool: () => pool, stubClosers });
    const scripted = variant.answers(seed.question);
    const abort = new AbortController();
    const retirement = createRunnerRetirementSignal();
    const stopCalls = createModelCallCounter();
    const stopExecutions = createTaskExecutionCounter();
    let processEnded: () => void = () => undefined;
    const ended = new Promise<void>((resolve) => { processEnded = resolve; });
    const stopLines: Readonly<Record<string, string | number>>[] = [];
    const askedStop = createRunnerAskedStop({ signal: retirement, calls: stopCalls, executions: stopExecutions,
      log: (line) => { stopLines.push(line); }, end: () => { processEnded(); } });
    const seen = new Map<string, number>();
    let inFlightWhenLost = 0;
    let gatesRef: Awaited<ReturnType<typeof harness.startGates>> | null = null;
    const gates = await harness.startGates({}, undefined, (request, chat) => {
      if (lose && abort.signal.aborted && request.kind !== "PROBE") {
        const changed = variant.secondCopy?.(request) ?? null;
        if (changed !== null) return changed;
      }
      if (lose && !abort.signal.aborted && request.kind !== "PROBE") {
        const count = seen.get(request.kind) ?? 0;
        seen.set(request.kind, count + 1);
        if (variant.loseAt(request, count)) {
          // This call is answered (the vendor already has it); the keep-alive refuses the copy's NEXT call.
          inFlightWhenLost = (gatesRef?.arrivals ?? []).filter((arrival) => arrival.kind !== "PROBE" && arrival.answeredAt === null).length;
          abort.abort();
          if (variant.stopAsked === true) askedStop.ask();
        }
      }
      return scripted(request, chat);
    });
    gatesRef = gates;
    const runnerOptions = {
      ...(variant.resilience === true ? { resilience: RUN_RESILIENCE } : {}),
      ...(variant.callConcurrency === undefined ? {} : { callConcurrency: variant.callConcurrency }),
      ...(variant.shape === undefined ? {} : SHAPE_SETTINGS)
    };
    let nodesWhenLost = 0;
    let lostAtSequence = 0;
    if (lose) {
      if (variant.stopAsked === true) {
        // A pool of its own, as the process that ends has.
        const firstPool = createPool(`${databaseUrl(copy)}?application_name=asked_to_stop`);
        firstPool.on("error", () => undefined);
        firstPool.on("connect", (client) => { client.on("error", () => undefined); });
        const first = await previewDebateHarness({ pool: () => firstPool, stubClosers }).previewRunner(gates, "resend", { ...runnerOptions, retirement, askedStop: { stop: askedStop, calls: stopCalls } });
        const leave = stopExecutions.enter();
        const task = first.runner.executeWorkItem(seed.workItemId, { executionLimitMs: 3_600_000 }).then(() => "FINISHED", (error: unknown) =>
          (error as { code?: string }).code ?? "UNKNOWN").finally(leave);
        await ended;
        // The process may end: every request a gate got was answered, and the last line says none was cut.
        expect(gates.arrivals.every((arrival) => arrival.answeredAt !== null)).toBe(true);
        if (variant.callConcurrency !== undefined) expect(stopLines[0]!.calls).toBeGreaterThan(1);
        expect(stopLines.at(-1)).toMatchObject({ event: "RUNNER_STOP_CALLS_RECORDED", calls: 0 });
        // The task either left by itself, its item still claimed, or waits before a send it will never make.
        expect(await Promise.race([task, Promise.resolve("WAITING")])).toMatch(/^(RUNNER_RETIRING|WAITING)$/u);
        expect((await pool.query<{ state: string }>("SELECT state FROM core.work_item WHERE work_item_id=$1", [seed.workItemId])).rows).toEqual([{ state: "CLAIMED" }]);
        // The process is gone, and with it every connection it had.
        await pool.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'asked_to_stop'");
      } else {
        const first = await harness.previewRunner(gates, "resend", runnerOptions);
        await expect(first.runner.executeWorkItem(seed.workItemId, { executionLimitMs: 3_600_000, signal: abort.signal }))
          .rejects.toMatchObject({ code: "RUNNER_TIME_LIMIT_REACHED" });
      }
      // Calls running together: the lost copy's calls already sent still land, and their chains save what they were
      // answered, after the copy itself has given up. Wait until they have (every request answered, the node count
      // still for a second), as a crashed copy writes nothing more; a copy still writing is the fence's case.
      const nodeCount = async () => (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM core.node WHERE run_id=$1`, [seed.runId])).rows[0]!.n;
      const settleBy = Date.now() + 30_000;
      for (let last = -1, stillSince = Date.now(); ;) {
        const now = await nodeCount();
        if (now !== last) { last = now; stillSince = Date.now(); }
        if (gates.arrivals.every((arrival) => arrival.answeredAt !== null) && Date.now() - stillSince >= 1_000) break;
        if (Date.now() > settleBy) throw new Error("test: the lost copy's calls did not settle within 30 s");
        await new Promise((resolve) => { setTimeout(resolve, 100); });
      }
      nodesWhenLost = await nodeCount();
      lostAtSequence = Number((await pool.query<{ s: string }>(
        `SELECT coalesce(max(sequence), 0)::text AS s FROM ledger.ledger_entry WHERE run_id=$1`, [seed.runId])).rows[0]!.s);
      // The claim lapses (a crashed copy renews it no more); the next dispatch claims the work item again.
      await pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`, [seed.workItemId]);
    }
    const result = await harness.completedRun(await harness.previewRunner(gates, "resend", runnerOptions), seed, gates);
    const calls = await pool.query<{ key: string; sequence: string }>(
      `SELECT call_site_key AS key, sequence::text FROM ledger.ledger_entry
        WHERE run_id=$1 AND action_kind='MODEL_CALL' AND outcome='OK' ORDER BY sequence`, [seed.runId]);
    const { nameIds } = await idNames(pool, seed.runId);
    const staleNodeIds = new Set((await pool.query<{ node_id: string }>(
      `SELECT node_id::text FROM core.node WHERE run_id=$1 AND generation_status='stale'`, [seed.runId])).rows.map((row) => row.node_id));
    const reviewsAtEarlierSites = calls.rows.filter((row) => lose && Number(row.sequence) > lostAtSequence
      && [...row.key.matchAll(UUID)].some(([id]) => row.key.startsWith("JUDGE:review:") && staleNodeIds.has(id.toLowerCase()))).length;
    const choice = await new MapChoiceRepository(pool).readMapChoiceForRun(seed.runId);
    const staleIds = new Set((await pool.query<{ node_id: string }>(
      `SELECT node_id::text FROM core.node WHERE run_id=$1 AND generation_status='stale'`, [seed.runId])).rows.map((row) => row.node_id));
    const mapRoots = (choice?.answers ?? []).flatMap((answer) => answer.rootNodeId === null ? []
      : [{ answerId: answer.answerId, root: nameIds(answer.rootNodeId), stale: staleIds.has(answer.rootNodeId) }]);
    return {
      mapRoots,
      saved: await liveDebate(pool, seed.runId, result.answerId),
      staleNodes: (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM core.node WHERE run_id=$1 AND generation_status='stale'`,
        [seed.runId])).rows[0]!.n,
      okCalls: calls.rows.map((row) => ({ key: nameIds(row.key), copy: lose && Number(row.sequence) > lostAtSequence ? 2 : 1 })),
      nodesWhenLost,
      inFlightWhenLost,
      reviewsAtEarlierSites
    };
  } finally {
    await pool.end();
    await dropDatabase(admin, copy);
  }
}

/** The reference and the re-claimed run of one admitted debate. */
async function referenceAndResumed(variant: Variant): Promise<{ reference: Outcome; resumed: Outcome }> {
  const seedName = `reclaim_${variant.label}_seed`;
  await copyDatabase(admin, MIGRATED_COPY, seedName);
  const seedPool = createPool(databaseUrl(seedName));
  let seed: AdmittedRun;
  try {
    seed = await previewDebateHarness({ pool: () => seedPool, stubClosers }).admittedRun(variant.label, {
      panelRefs: PANEL_REFS, depth: variant.depth,
      ...(variant.shape === undefined ? {} : { shape: variant.shape.shape, settings: variant.shape.settings })
    });
  } finally {
    await seedPool.end();
  }
  try {
    const reference = await argueInCopy(seedName, `reclaim_${variant.label}_reference`, seed, variant, false);
    const resumed = await argueInCopy(seedName, `reclaim_${variant.label}_resumed`, seed, variant, true);
    return { reference, resumed };
  } finally {
    await dropDatabase(admin, seedName);
  }
}

/**
 * The resume law: the re-claimed run's live debate is exactly the uninterrupted run's (the same nodes in the same plan
 * order, edges, judgements, reviews, answer, fact bundle and map positions), every node the first copy saved is set
 * aside, and a call the first copy got answered is asked again only when its result was lost with that copy (it was
 * still in flight).
 */
function expectResumed(reference: Outcome, resumed: Outcome, serial: boolean): void {
  expect(resumed.nodesWhenLost).toBeGreaterThan(0);
  expect(reference.staleNodes).toBe(0);
  expect(resumed.staleNodes).toBe(resumed.nodesWhenLost);
  expect(resumed.saved).toEqual(reference.saved);
  const firstCopy = new Set(resumed.okCalls.filter((call) => call.copy === 1).map((call) => call.key));
  const askedAgain = resumed.okCalls.filter((call) => call.copy === 2 && firstCopy.has(call.key)).map((call) => call.key);
  expect(askedAgain.length).toBeLessThanOrEqual(resumed.inFlightWhenLost);
  // One call at a time: the call in flight when the copy was lost was answered and recorded too, so nothing at all.
  if (serial) expect(askedAgain).toEqual([]);
  // Nothing the reference never asked, and every site the reference answered was answered once across both copies,
  // apart from the in-flight ones.
  expect(new Set(resumed.okCalls.map((call) => call.key))).toEqual(new Set(reference.okCalls.map((call) => call.key)));
  expect(resumed.okCalls.length - askedAgain.length).toBe(reference.okCalls.length);
}

it("one call at a time: a run lost at its first review (every opening position saved) resumes and argues to the same answer", async () => {
  const { reference, resumed } = await referenceAndResumed({
    label: "serial_first_review", depth: 1, answers: (question) => scriptedAnswers(question),
    loseAt: (request, seen) => request.kind === "REVIEW" && seen === 0
  });
  expectResumed(reference, resumed, true);
}, 900_000);

it("one call at a time: a run lost mid-arguing (replies saved, some reviewed) resumes and argues to the same answer", async () => {
  const { reference, resumed } = await referenceAndResumed({
    label: "serial_mid_arguing", depth: 2, answers: (question) => scriptedAnswers(question),
    loseAt: (request, seen) => request.kind === "REVIEW" && seen === 6
  });
  expectResumed(reference, resumed, true);
  // Nodes the first copy saved but never got reviewed are reviewed by this copy at the first copy's own site.
  expect(resumed.reviewsAtEarlierSites).toBeGreaterThan(0);
  expect(reference.reviewsAtEarlierSites).toBe(0);
}, 900_000);

it("calls together: a run lost mid-arguing resumes and argues to the same answer", async () => {
  const { reference, resumed } = await referenceAndResumed({
    label: "together_mid_arguing", depth: 2, callConcurrency: OWNER_CALL_CONCURRENCY,
    answers: (question) => scriptedAnswers(question),
    loseAt: (request, seen) => request.kind === "REVIEW" && seen === 6
  });
  expectResumed(reference, resumed, false);
}, 900_000);

it("one call at a time: a run whose runner was asked to stop is finished by the next copy, and no answered call is bought twice", async () => {
  const { reference, resumed } = await referenceAndResumed({
    label: "asked_stop_serial", depth: 2, stopAsked: true, answers: (question) => scriptedAnswers(question),
    loseAt: (request, seen) => request.kind === "REVIEW" && seen === 6
  });
  expectResumed(reference, resumed, true);
}, 900_000);

it("calls together: a run whose runner was asked to stop keeps every answer that was on its way, and no call is bought twice", async () => {
  const { reference, resumed } = await referenceAndResumed({
    label: "asked_stop_together", depth: 2, stopAsked: true, callConcurrency: OWNER_CALL_CONCURRENCY,
    answers: (question) => scriptedAnswers(question),
    loseAt: (request, seen) => request.kind === "REVIEW" && seen === 6
  });
  // Stricter than a lost copy: the calls in flight at the stop were waited for and recorded, so none is asked again.
  expectResumed(reference, resumed, true);
}, 900_000);

it("a shaped run lost after its positions were saved resumes on its stored map and argues to the same answer", async () => {
  const shape = shapeForTest({ plan: "pro", makers: PANEL_REFS.length, settings: STANDARD });
  const { reference, resumed } = await referenceAndResumed({
    label: "shaped", depth: 1, shape: { shape, settings: STANDARD },
    answers: (question) => scriptedShapeAnswers(question),
    loseAt: (request, seen) => request.kind === "REVIEW" && seen === 2
  });
  expectResumed(reference, resumed, true);
  // The map's reader (the debate page, the publication copy) serves each argued answer's LIVE root, the reference's.
  expect(reference.mapRoots.length).toBeGreaterThan(1);
  expect(resumed.mapRoots.filter((entry) => entry.stale)).toEqual([]);
  expect(resumed.mapRoots).toEqual(reference.mapRoots);
}, 900_000);

it("a member busy on the second copy changes the rest of the debate: what was recorded is still never bought again, and the answer stands on one live tree", async () => {
  const { reference, resumed } = await referenceAndResumed({
    label: "busy_on_second_copy", depth: 1, resilience: true, answers: (question) => scriptedAnswers(question),
    loseAt: (request, seen) => request.kind === "REVIEW" && seen === 0,
    secondCopy: (request) => request.model === QWEN ? { unbilled: true } : null
  });
  expect(resumed.nodesWhenLost).toBeGreaterThan(0);
  // Every node the first copy saved is set aside; the answer stands on this copy's nodes alone (none of them stale).
  expect(resumed.staleNodes).toBe(resumed.nodesWhenLost);
  expect((resumed.saved.nodes as readonly Readonly<Record<string, unknown>>[]).every((node) => node.generation_status !== "stale")).toBe(true);
  // The opening positions the first copy got answered were replayed, never asked again.
  const opening = /^JUDGE(?::root:(?:secondary|[0-9]+))?(?::seat:[A-Za-z]+)?$/u;
  const openedBefore = resumed.okCalls.filter((call) => call.copy === 1 && opening.test(call.key)).map((call) => call.key);
  expect(openedBefore.length).toBeGreaterThan(0);
  expect(resumed.okCalls.filter((call) => call.copy === 2 && openedBefore.includes(call.key))).toEqual([]);
  // The busy member changed the debate: it is not the uninterrupted one.
  expect(resumed.saved).not.toEqual(reference.saved);
}, 900_000);

// A dig's version of the whole answer (the end game, stage 1, Task 11) is written once the dig's own run is settled, so a copy that dies there
// is resumed by the tree's sweep and not by a new claim. Each copy below is a runner composed anew over the same record; a dead one can make no
// further call, whatever it asks.
/* ----- what is asked anew is charged once (repairs of stage 1, Task 15) */

const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
/** Every call charged through the run's guard, as a hosted runner's. */
const chargedMoney = (pool: Pool): PreviewRunnerMoney => {
  const guard = new CostEnvelopeGuard({ store: new PostgresModelSpendStore(pool), policy: { perRunCeilingMicros: 1_000_000_000,
    dailyCeilingMicros: Number.MAX_SAFE_INTEGER, serveReserveBasisPoints: 8_000, serveOverrunBasisPoints: 0 }, inFlight: createRunInFlight() });
  const admitAll: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, recordCall: () => undefined, assertUsageReported: () => undefined };
  return { buildCostEnvelopeSeam: () => (runId, phase, sharedWall) => guard.providerSeam({ runId, price: PRICE, requireReportedUsage: true, phase, sharedWall }),
    buildStoryCostEnvelopeSeam: () => () => admitAll, providerPrices: new Map(TARGETS.map((target) => [target.providerRef, PRICE])) };
};
/** The run's charged tries, in order, each with who pays it now. */
const chargesOf = async (pool: Pool, runId: string) => (await pool.query<{ key: string; payer: "person" | "site" }>(
  `SELECT entry.call_site_key AS key, CASE WHEN EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS waiver WHERE waiver.attempt_id = spend.attempt_id)
          THEN 'site' ELSE 'person' END AS payer
     FROM ledger.model_spend AS spend JOIN ledger.ledger_entry AS entry ON entry.run_id = spend.run_id AND entry.attempt_id = spend.attempt_id
    WHERE spend.run_id=$1 AND spend.charge_micros > 0 AND entry.action_kind='MODEL_CALL' ORDER BY entry.sequence`, [runId])).rows;

it("one point's saved reply cannot be read when the debate goes on: the point is argued anew, and the person pays for one point, one check and its grades once", async () => {
  const pool = database.pool;
  const harness = previewDebateHarness({ pool: () => pool, stubClosers });
  const debate = await harness.admittedRun("one point argued anew", { panelRefs: PANEL_REFS, depth: 1 });
  const scripted = scriptedAnswers(debate.question);
  let goesOn = false;
  const gates = await harness.startGates({}, undefined, (request, chat) => {
    const answer = scripted(request, chat);
    // Argued anew, the point says something else.
    return !goesOn || request.kind !== "JUDGE" || answer === null || !("content" in answer) || typeof answer.content !== "string" ? answer
      : { content: JSON.stringify({ ...JSON.parse(answer.content) as object, statement: "The point, argued anew.", restatement_text: "It is argued anew." }) };
  });
  const money = chargedMoney(pool);
  const lost = await harness.previewRunner(gates, "resend", { money, reword: (request) => {
    if (request.callSiteKey.startsWith("COMPOSER:")) throw new TypedDomainError("RUNNER_CLAIM_LOST", "test: this copy is gone");
    return request;
  } });
  await expect(lost.runner.executeWorkItem(debate.workItemId)).rejects.toMatchObject({ code: "RUNNER_CLAIM_LOST" });
  const arguedOnce = await chargesOf(pool, debate.runId);
  expect(arguedOnce.every((charge) => charge.payer === "person")).toBe(true);
  // One reply to a root's point: its saved text is gone.
  const point = (await pool.query<{ key: string; node: string; artifact: string }>(
    `SELECT entry.call_site_key AS key, node.node_id::text AS node, entry.raw_artifact_ref::text AS artifact FROM core.node AS node
       JOIN ledger.ledger_entry AS entry ON entry.run_id = node.run_id AND entry.raw_artifact_ref::text = node.provenance_ref::text
      WHERE node.run_id=$1 AND entry.call_site_key ~ '^JUDGE:(critic|defender):' ORDER BY entry.sequence DESC LIMIT 1`, [debate.runId])).rows[0]!;
  await pool.query(`BEGIN; SET LOCAL session_replication_role = replica;
    UPDATE ledger.raw_artifact SET raw_text = 'gone' WHERE raw_artifact_id = '${point.artifact}'; COMMIT`);

  goesOn = true;
  await pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`, [debate.workItemId]);
  await harness.completedRun(await harness.previewRunner(gates, "resend", { money }), debate, gates);

  const place = point.key.replace(/:seat:(?:main|runnerUp)$/u, "");
  const charges = await chargesOf(pool, debate.runId);
  const oldChecks = arguedOnce.map((charge) => charge.key).filter((key) => key === point.key || key === `JUDGE:review:${point.node}` || key.startsWith(`PANEL:${place}:`));
  expect(oldChecks.length).toBeGreaterThan(2);
  expect(charges.filter((charge) => charge.payer === "site").map((charge) => charge.key).sort()).toEqual([...oldChecks].sort());
  // What the person pays for the arguing is what a debate that never stopped costs: as many calls, and each point checked once.
  const arguing = (all: typeof charges) => all.filter((charge) => charge.payer === "person" && /^(?:JUDGE|PANEL)/u.test(charge.key)).map((charge) => charge.key);
  expect(arguing(charges)).toHaveLength(arguing(arguedOnce).length);
  const reviews = arguing(charges).filter((key) => key.startsWith("JUDGE:review:"));
  expect(new Set(reviews).size).toBe(reviews.length);
  expect(reviews).not.toContain(`JUDGE:review:${point.node}`);
}, 1_200_000);

it("three copies over two uploads: of one call bought three times, the first two are the site's", async () => {
  // A pool of its own: a pool takes one content cipher.
  const pool = createPool(database.connectionString);
  const owner = await provisionStoryEncryptedOwner(pool);
  try {
    const harness = previewDebateHarness({ pool: () => pool, stubClosers });
    const options: PathsDebateOptions = { label: "three copies", owner, paths: 1, money: chargedMoney(pool) };
    const { debate } = await admittedPathsRun(harness, pool, options);
    const [WRITER, CHECKER] = ["PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:CHECKER:1:1"];
    const pathCharges = async () => (await chargesOf(pool, debate.runId)).filter((charge) => charge.key.startsWith("PATH_OUTCOME:")).map((charge) => `${charge.key} ${charge.payer}`);
    /** Each copy is lost as it stores the path's answer. */
    const losing = new (class extends PostgresPathResultsRepository {
      override async recordPathOutcome(): ReturnType<PathResultsStore["recordPathOutcome"]> {
        throw new TypedDomainError("RUNNER_CLAIM_LOST", "test: this copy is gone");
      }
    })(pool);
    const lapse = () => pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`, [debate.workItemId]);
    const older = [olderReleaseWording, (request: ProviderCallRequest) => olderReleaseWording(olderReleaseWording(request))];
    const releases = ["the release before last", "the release before"].map((seal, at) => (request: ProviderCallRequest): ProviderCallRequest =>
      ({ ...older[at]!(request), contractHash: seal }));
    for (const reword of releases) {
      const copy = await composedPathsRunner(harness, debate, { ...options, pathResults: losing, reword });
      await expect(copy.composed.runner.executeWorkItem(debate.workItemId)).rejects.toMatchObject({ code: "RUNNER_CLAIM_LOST" });
      await lapse();
    }
    const twice = [`${WRITER} site`, `${CHECKER} site`, `${WRITER} person`, `${CHECKER} person`];
    expect(await pathCharges()).toEqual(twice);
    // What the first copy paid was given back: only the second's two are open for the third.
    expect((await readReplayBook(pool, debate.runId, pathOutcomeSubjectOf("b1"))).redoCredits).toBe(2);
    const last = await composedPathsRunner(harness, debate, options);
    await harness.completedRun(last.composed, debate, last.gates);
    expect(await pathCharges()).toEqual([`${WRITER} site`, `${CHECKER} site`, ...twice]);
  } finally {
    await releaseStoryEncryptedOwner(owner);
    await pool.end();
  }
}, 1_800_000);

it("a dig's version of the answer: a copy dies after its writing, the next after its repair, a third stores it: every answered call is read back, none is bought twice", async () => {
  const owner = await provisionStoryEncryptedOwner(database.pool);
  try {
    const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
    const { answerAs, cardDigOf, parentOf, servedAnswer, updateCalls, versionOf } = digRunHarness({ harness, pool: () => database.pool, owner: () => owner });
    const parentId = (await parentOf("reclaim-dig-parent")).debate.runId;
    const [WRITE, CHECK, REPAIR, CHECK_AGAIN] = ["ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_CHECK:1", "ANSWER_UPDATE:ANSWER:2", "ANSWER_UPDATE:ANSWER_CHECK:2"] as const;
    /** The copy that dies before it can ask `key`. */
    const diesBefore = (key: string) => (request: ProviderCallRequest): ProviderCallRequest => {
      if (request.callSiteKey.startsWith(key)) throw new TypedDomainError("RUNNER_CLAIM_LOST", "test: this copy is gone");
      return request;
    };
    /** The first check finds one thing, the reading of the repaired answer nothing. */
    const answers = (request: GateRequest): GateOverride | null => {
      if (request.kind === "END_GAME_CHECK") {
        const read = materialOf(request).fields.find((field) => field.name === "candidate_answer")!.content;
        return { content: JSON.stringify({ gaps: read.includes("The plan, repaired") ? []
          : [{ gap: "The order of the steps is missing.", entry: null, line: "L1", change: "Say which step comes first." }] }) };
      }
      return answerAs(request.kind === "END_GAME_REPAIR" ? "The plan, repaired" : "The plan")(request);
    };
    const dig = await cardDigOf(parentId, "reclaim-dig", answers, { reword: diesBefore(CHECK) });
    const digId = dig.debate.runId;
    const answered = async () => (await updateCalls(digId)).map((call) => `${call.call_site_key} ${call.outcome}`);
    expect([await answered(), await versionOf(parentId, digId)]).toEqual([[`${WRITE} OK`], []]);
    expect((await servedAnswer(parentId)).end_game?.title).toBe("The quay plan");

    const nextCopy = async (reword?: (request: ProviderCallRequest) => ProviderCallRequest) => {
      const gates = await harness.startGates({}, { unbilled: [] }, answers);
      const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY, pathRewrite: true, ...(reword === undefined ? {} : { reword }) });
      const ended = await advanceTree(composed.treeSweep!.tree, digId);
      return [ended, gates.requests.map((request) => request.kind)];
    };
    expect(await nextCopy(diesBefore(CHECK_AGAIN))).toEqual(["LEFT", ["END_GAME_CHECK", "END_GAME_REPAIR"]]);
    expect([await answered(), await versionOf(parentId, digId)]).toEqual([[WRITE, CHECK, REPAIR].map((key) => `${key} OK`), []]);
    expect(await nextCopy()).toEqual(["ANSWER_UPDATED", ["END_GAME_CHECK"]]);
    const calls = [WRITE, CHECK, REPAIR, CHECK_AGAIN].map((key) => `${key} OK`);
    const [version, ...others] = await versionOf(parentId, digId);
    expect([await answered(), version!.outcome, others]).toEqual([calls, "READY", []]);
    const stored = await new PostgresPathResultsRepository(database.pool).readEndGame(parentId, version!.update_id);
    expect(stored?.title).toBe("The plan, repaired");
    expect((await servedAnswer(parentId)).end_game).toEqual(stored);
    // One more copy finds the version: no call, no second row.
    expect(await nextCopy()).toEqual(["ANSWER_UPDATED", []]);
    expect([await answered(), (await versionOf(parentId, digId)).length]).toEqual([calls, 1]);
  } finally {
    await releaseStoryEncryptedOwner(owner);
  }
}, 2_400_000);
