// tests/integration/pause-then-continue-once.test.ts
// A debate paused at the month wall and continued at once buys no AI call twice. The REAL runner composed as main.ts composes it, stand-in
// AIs that take a while to answer (so calls are on their way when the pause comes), a migrated embedded PostgreSQL, the real spend guard and
// the real Continue. Each case is held against the same debate never paused: the same calls answered, each once, each charged once, the same
// points, the same answers of its paths. Who grades and reviews a point is drawn from the debate's own id, and the stand-ins' marks from the
// ids in what they read, so those (and a path's trust word, which follows the reviews) differ between any two debates and are not compared.
// Integration suites are skipped by the CI gate: run this file by hand, alone. Everything is made up.
import { AsyncLocalStorage } from "node:async_hooks";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { WorkItemRepository } from "@debateai/battery";
import { CostEnvelopeGuard, MonthWallReachedError, PostgresModelSpendStore } from "@debateai/budget";
import {
  PostgresDigModelRepository, PostgresDigModelRunnerRepository, PostgresDigPicksRepository, PostgresInvestigationRepository, PostgresPathResultsRepository, migrate
} from "@debateai/db";
import type { ProviderCostEnvelopeSeam } from "@debateai/providers";
import { postgresPathProgressReadPorts } from "@debateai/serve";
import { continuePausedRun, continuedRunWake } from "../../apps/api/src/month-pause.js";
import { MonthPause, monthPaused } from "../../apps/runner/src/month-pause.js";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import { admittedPathsRun, composedPathsRunner, runPathsDebate, type PathsDebateOptions } from "../support/paths-run-harness.js";
import {
  DEEPSEEK, FIVE_MAKER_REFS, GLM, HAIKU, MIMO, QWEN, TARGETS, previewDebateHarness, type AdmittedRun, type PreviewGates, type PreviewRunnerMoney
} from "../support/preview-debate-harness.js";
import type { GateRequest } from "../support/preview-gate-stubs.js";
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
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); });
afterAll(async () => {
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
  await database?.stop();
});

const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** A hosted runner's money: the real guard and the real month pause; `wall` says at which walled call the month is used up. */
function hostedMoney(wall: () => boolean): PreviewRunnerMoney {
  const guard = new CostEnvelopeGuard({ store: new PostgresModelSpendStore(database.pool),
    policy: { perRunCeilingMicros: 50_000_000, dailyCeilingMicros: Number.MAX_SAFE_INTEGER }, inFlight: createRunInFlight() });
  const pause = new MonthPause({ store: new PostgresDigModelRunnerRepository(database.pool) });
  const free: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, recordCall: () => undefined, assertUsageReported: () => undefined };
  return {
    buildCostEnvelopeSeam: () => (runId, phase, sharedWall) => {
      const seam = guard.providerSeam({ runId, price: PRICE, requireReportedUsage: true, phase, sharedWall });
      return monthPaused({ ...seam, assertCallAllowed: (projection: Parameters<typeof seam.assertCallAllowed>[0]) => {
        if (phase === "BODY" && sharedWall !== "EXEMPT" && wall()) throw new MonthWallReachedError(new Date(Date.now() + 3_600_000));
        return seam.assertCallAllowed(projection);
      } }, { runId, phase, sharedWall: sharedWall ?? "APPLY", pause });
    },
    buildStoryCostEnvelopeSeam: () => () => free,
    buildDigStepsCostEnvelopeSeam: () => () => free,
    providerPrices: new Map(TARGETS.map((target) => [target.providerRef, PRICE]))
  };
}

/** Used up at the `at`-th walled call, once. */
const wallAt = (at: number) => {
  let asked = 0;
  return () => { asked += 1; return asked === at; };
};

/** Each answer takes 0.15 to 1.65 s, so calls overlap; the same spread for every debate. */
const spread = () => { let n = 0; return (request: GateRequest) => request.kind === "PROBE" ? 0 : 150 + ((n += 1) * 7919) % 1500; };

const DS = "preview:deepseek-v4-1-flash-1017";
const DS_OLDER = "preview:deepseek-v4-1-flash";
const ONE_COMPANY = Object.freeze({ oneCompany: true as const, panelRefs: [DS, DS_OLDER],
  enabledModels: { deepinfra: [GLM, DEEPSEEK, "deepseek-ai/DeepSeek-V4.1-Flash", MIMO, QWEN], anthropic: [HAIKU] } });
type Shape = Readonly<{ extra?: Partial<PathsDebateOptions>; admitted?: (debate: AdmittedRun) => Promise<void> }>;

const optionsOf = (label: string, shape: Shape, more: Partial<PathsDebateOptions>): PathsDebateOptions =>
  ({ label, owner: owner!, question: "preview-pause-then-continue", delayMs: spread(), ...shape.extra, ...more });

/** What a debate bought and what it holds: calls by what was asked of whom (ids and counters read as one), and its words. */
async function kept(debate: AdmittedRun, gates: PreviewGates) {
  const { pool } = database;
  const calls = (await pool.query<{ key: string; actor: string; charged: number }>(
    `SELECT entry.call_site_key AS key, entry.actor_ref AS actor,
            (SELECT count(*)::int FROM ledger.model_spend AS spend WHERE spend.run_id = entry.run_id AND spend.attempt_id = entry.attempt_id
               AND spend.charge_micros > 0
               AND NOT EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS waiver WHERE waiver.attempt_id = entry.attempt_id)) AS charged
       FROM ledger.ledger_entry AS entry WHERE entry.run_id = $1 AND entry.action_kind = 'MODEL_CALL' AND entry.outcome = 'OK'`, [debate.runId])).rows;
  const sites = new Map<string, number>();
  for (const call of calls) sites.set(`${call.key} ${call.actor}`, (sites.get(`${call.key} ${call.actor}`) ?? 0) + 1);
  const nodes = (await pool.query<{ id: string }>("SELECT node_id::text AS id FROM core.node WHERE run_id = $1 AND generation_status <> 'stale'", [debate.runId])).rows;
  const claims = await postgresPathProgressReadPorts(pool).nodeClaimsOf(debate.runId, nodes.map((node) => node.id));
  const outcomes = await new PostgresPathResultsRepository(pool).readPathOutcomes(debate.runId);
  // Reviews of the points the debate kept. A point the next copy set aside may already hold a review the first copy saved before the stop;
  // such a review is nobody's cost and no part of the answer, so it is left out, as the set-aside points are above.
  const reviewsOfKeptPoints = (await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM ledger.node_review AS review
      WHERE review.run_id = $1
        AND EXISTS (SELECT 1 FROM core.node AS node WHERE node.run_id = review.run_id AND node.node_id = review.node_id AND node.generation_status <> 'stale')`,
    [debate.runId])).rows[0]!.n;
  const count = async (table: string) => (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE run_id = $1`, [debate.runId])).rows[0]!.n;
  return {
    answered: gates.requests.filter((request) => request.kind !== "PROBE" && request.answer === "OK").length,
    boughtTwice: [...sites].filter(([, times]) => times > 1).map(([site]) => site),
    charged: calls.reduce((sum, call) => sum + call.charged, 0),
    asked: calls.map((call) => call.key.startsWith("PANEL:") || call.key.startsWith("JUDGE:review:")
      ? call.key.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gu, "*").replace(/:preview:.*$/u, "")
      : `${call.key.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gu, "*")} ${call.actor}`).sort(),
    content: { points: nodes.length, claims: [...claims.values()].sort(), reviews: reviewsOfKeptPoints, stories: await count("serve.answer_story"),
      paths: [...outcomes].map(([pathId, outcome]) => ({ pathId, state: outcome.state, text: outcome.text, changed: outcome.what_changed })) }
  };
}
type Kept = Awaited<ReturnType<typeof kept>>;

/** The same debate, never paused. */
async function unbroken(label: string, shape: Shape = {}): Promise<Kept> {
  const options = optionsOf(label, shape, { money: hostedMoney(() => false) });
  const { debate } = await admittedPathsRun(harness, database.pool, options);
  await shape.admitted?.(debate);
  const { composed, gates } = await composedPathsRunner(harness, debate, options);
  expect(await composed.runner.executeWorkItem(debate.workItemId)).toMatchObject({ kind: "COMPLETED" });
  return kept(debate, gates);
}

function expectSameAs(whole: Kept, continued: Kept, label: string): void {
  expect(continued.boughtTwice, label).toEqual([]);
  expect(continued.content, label).toEqual(whole.content);
  expect(continued.asked, label).toEqual(whole.asked);
  expect({ answered: continued.answered, charged: continued.charged }, label).toEqual({ answered: whole.answered, charged: whole.charged });
}

/** The debate paused at its `at`-th walled call and continued `afterMs` after the pause was recorded, by the person's own Continue. */
async function pausedThenContinued(label: string, shape: Shape, at: number, afterMs: number, more: Partial<PathsDebateOptions> = {}) {
  const options = optionsOf(label, shape, { money: hostedMoney(wallAt(at)), ...more });
  const { debate } = await admittedPathsRun(harness, database.pool, options);
  await shape.admitted?.(debate);
  const { composed, gates } = await composedPathsRunner(harness, debate, options);
  const work = new WorkItemRepository(database.pool);
  const copies = [composed.runner.executeWorkItem(debate.workItemId)];
  const store = new PostgresDigModelRunnerRepository(database.pool);
  for (const until = Date.now() + 120_000; (await store.readPause(debate.runId))?.state !== "PAUSED";) {
    if (Date.now() > until) throw new Error(`test: ${label} never paused`);
    await sleep(5);
  }
  const pausedAt = performance.now();
  await sleep(afterMs);
  const continuedAt = performance.now();
  const onTheirWay = gates.arrivals.filter((arrival) => arrival.kind !== "PROBE" && arrival.answeredAt === null).length;
  const wake = continuedRunWake({ claimableWorkItemOf: (runId) => work.claimableWorkItemOfRun(runId),
    dispatch: async ({ workItemId }) => { copies.push(composed.runner.executeWorkItem(workItemId)); } });
  expect(await continuePausedRun({ ownerRef: owner!.ownerRef, runId: debate.runId, now: new Date() }, new PostgresDigModelRepository(database.pool),
    { monthHasRoom: async () => true }, wake), label).toEqual({ kind: "CONTINUING" });
  const woken = copies.length - 1;
  const ends = await Promise.all(copies);
  return { debate, gates, woken, onTheirWay, pausedAt, continuedAt, ends: ends.map((end) => end.kind), kept: await kept(debate, gates) };
}

it("a debate of several companies, paused early, midway and late, Continue at once and a second later: every call is bought once", async () => {
  const whole = await unbroken("pause-several-whole");
  let onTheirWay = 0;
  for (const at of [7, 31, 55]) {
    for (const afterMs of [0, 1_000]) {
      const run = await pausedThenContinued(`pause-several-${String(at)}-${String(afterMs)}`, {}, at, afterMs);
      onTheirWay += run.onTheirWay;
      expect(run.ends, String(at)).toContain("COMPLETED");
      expectSameAs(whole, run.kept, `at ${String(at)}, after ${String(afterMs)} ms`);
    }
  }
  // Without calls on their way at Continue, this case would prove nothing.
  expect(onTheirWay).toBeGreaterThan(0);
}, 900_000);

it("a debate on the AIs of one company: the same", async () => {
  const shape = { extra: ONE_COMPANY };
  const whole = await unbroken("pause-one-whole", shape);
  for (const at of [7, 15]) {
    const run = await pausedThenContinued(`pause-one-${String(at)}`, shape, at, 0);
    expect(run.ends).toContain("COMPLETED");
    expectSameAs(whole, run.kept, `one company, at ${String(at)}`);
  }
}, 900_000);

it("a debate that looks things up on the web, paused while its pages are read: the same", async () => {
  const shape: Shape = { extra: { web: { webPlan: "PLUS", planSearch: true } } };
  const whole = await unbroken("pause-web-whole", shape);
  for (const at of [6, 9]) {
    const run = await pausedThenContinued(`pause-web-${String(at)}`, shape, at, 0);
    expect(run.ends).toContain("COMPLETED");
    expectSameAs(whole, run.kept, `web, at ${String(at)}`);
  }
}, 900_000);

it("two readers of the same pages, one refused at the wall while the other still answers: that answer is kept", async () => {
  // The call being made, as its admission sees it: the month is used up exactly at the second reader's.
  const site = new AsyncLocalStorage<string>();
  let refused = 0;
  const run = await pausedThenContinued("pause-readers", { extra: { paths: 1, web: { webPlan: "PLUS", planSearch: true } } }, 0, 0, {
    money: hostedMoney(() => refused === 0 && site.getStore() === "WEB:read-top:0:3" && (refused += 1) === 1),
    reword: (request) => { site.enterWith(request.callSiteKey); return request; },
    delayMs: (request) => request.kind === "PROBE" ? 0 : request.kind === "WEB_READ_TOP" ? 6_000 : 200
  });
  expect(refused).toBe(1);
  expect(run.ends).toContain("COMPLETED");
  const readers = run.gates.arrivals.filter((arrival) => arrival.kind === "WEB_READ_TOP");
  // The first reader was on its way when the pause came, and the refused one had not left.
  const before = readers.filter((arrival) => arrival.at < run.pausedAt + 1_000);
  expect(before.map((arrival) => arrival.model)).toEqual([DEEPSEEK]);
  expect(before[0]!.answeredAt!).toBeGreaterThan(run.pausedAt + 1_000);
  expect(readers.filter((arrival) => arrival.model === DEEPSEEK)).toHaveLength(1);
  expect(run.kept.boughtTwice).toEqual([]);
}, 900_000);

it("a dig: the same", async () => {
  const five: Partial<PathsDebateOptions> = { panelRefs: FIVE_MAKER_REFS, pathRewrite: true };
  const parent = await runPathsDebate(harness, database.pool, optionsOf("pause-dig-parent", { extra: five }, { delayMs: () => 0, money: hostedMoney(() => false) }));
  const digOf = (positionRef: string): Shape => ({ extra: { ...five, source: "DIG_PICKS", paths: 2 }, admitted: async (debate) => {
    const of = { ownerRef: owner!.ownerRef, parentRunId: parent.debate.runId };
    const place = `path:${positionRef}`;
    expect(await new PostgresInvestigationRepository(database.pool).join({ ...of, childRunId: debate.runId, places: [place], mode: "quick" })).toMatchObject({ outcome: "JOINED" });
    expect(await new PostgresDigPicksRepository(database.pool).record({ ...of, runId: debate.runId, positionRef,
      picks: ["Do winter crossings fall by half?", "Would a second pier cut the queues?"].map((text, index) => ({ kind: "NEEDS_MORE_WEB" as const,
        suggestionId: `sg-${String(index + 1)}`, place, author: "AI_SUGGESTION" as const, text })) })).toBe("RECORDED");
  } });
  const whole = await unbroken("pause-dig-whole", digOf("b1"));
  const run = await pausedThenContinued("pause-dig", digOf("b2"), 15, 0);
  expect(run.ends).toContain("COMPLETED");
  expect(run.onTheirWay).toBeGreaterThan(0);
  expectSameAs(whole, run.kept, "dig");
}, 900_000);

it("an answer that lands after Continue is used, and until it lands nobody else takes the debate and nothing more leaves", async () => {
  let slow: GateRequest | null = null;
  const base = spread();
  const run = await pausedThenContinued("pause-late-answer", {}, 31, 1_000, { delayMs: (request) => {
    const delay = base(request);
    if (slow === null && request.kind === "PANEL") { slow = request; return 12_000; }
    return delay;
  } });
  const late = run.gates.arrivals.filter((arrival) => arrival.kind !== "PROBE" && arrival.at < run.pausedAt)
    .reduce((last, arrival) => arrival.answeredAt! > last ? arrival.answeredAt! : last, 0);
  expect(late).toBeGreaterThan(run.continuedAt + 1_000);
  // Continue found the debate still held, so it sent nobody; the copy that waited went on by itself.
  expect(run.woken).toBe(0);
  expect(run.ends).toEqual(["COMPLETED"]);
  expect(run.gates.arrivals.filter((arrival) => arrival.kind !== "PROBE" && arrival.at > run.continuedAt && arrival.at < late)).toEqual([]);
  expect(run.kept.boughtTwice).toEqual([]);
}, 900_000);

it("a debate that another runner takes up after Continue: it finds every answer on record, and buys none again", async () => {
  // Answers of unlike lengths, so that some calls are still unanswered when the pause comes.
  const lengths = spread();
  const slow = (request: GateRequest) => lengths(request) * 4;
  const options = optionsOf("pause-elsewhere", { extra: ONE_COMPANY }, { money: hostedMoney(wallAt(7)), delayMs: slow });
  const { debate } = await admittedPathsRun(harness, database.pool, options);
  const first = await composedPathsRunner(harness, debate, options);
  const second = await composedPathsRunner(harness, debate, { ...options, money: hostedMoney(() => false), delayMs: spread() });
  const work = new WorkItemRepository(database.pool);
  const store = new PostgresDigModelRunnerRepository(database.pool);
  // The first runner's task ends with its paused copy, as a runner that is being replaced: the work item is then anybody's.
  const task = new AbortController();
  const paused = first.composed.runner.executeWorkItem(debate.workItemId, { executionLimitMs: 3_600_000, signal: task.signal });
  for (const until = Date.now() + 120_000; (await store.readPause(debate.runId))?.state !== "PAUSED";) {
    if (Date.now() > until) throw new Error("test: never paused");
    await sleep(5);
  }
  task.abort();
  expect(first.gates.arrivals.filter((arrival) => arrival.kind !== "PROBE" && arrival.answeredAt === null).length).toBeGreaterThan(0);
  expect(await continuePausedRun({ ownerRef: owner!.ownerRef, runId: debate.runId, now: new Date() }, new PostgresDigModelRepository(database.pool),
    { monthHasRoom: async () => true })).toEqual({ kind: "CONTINUING" });
  for (const until = Date.now() + 60_000; (await work.claimableWorkItemOfRun(debate.runId)) === null;) {
    if (Date.now() > until) throw new Error("test: never claimable");
    await sleep(20);
  }
  expect(await second.composed.runner.executeWorkItem(debate.workItemId)).toMatchObject({ kind: "COMPLETED" });
  expect(await paused).toEqual({ kind: "MONTH_PAUSED" });
  expect((await kept(debate, second.gates)).boughtTwice).toEqual([]);
}, 900_000);

it("a call that reaches its admission only once the debate was continued leaves once, and its answer is used", async () => {
  // One call already in its place in the line is held before its admission until after Continue, as a check that reads its gate first.
  const site = new AsyncLocalStorage<string>();
  const sends: string[] = [];
  let held: string | null = null;
  let admitted = 0;
  const base = hostedMoney(wallAt(16));
  const store = new PostgresDigModelRunnerRepository(database.pool);
  const money: PreviewRunnerMoney = { ...base, buildCostEnvelopeSeam: (providerRef: string) => (runId, phase, sharedWall) => {
    const seam = base.buildCostEnvelopeSeam(providerRef)(runId, phase, sharedWall);
    return { ...seam, assertCallAllowed: async (projection: Parameters<typeof seam.assertCallAllowed>[0]) => {
      if (phase === "BODY" && sharedWall !== "EXEMPT" && (admitted += 1) === 14) {
        held = site.getStore() ?? null;
        for (let seen = false, until = Date.now() + 60_000; Date.now() < until; await sleep(20)) {
          const now = (await store.readPause(runId))?.state;
          if (now === "PAUSED") seen = true; else if (seen) break;
        }
      }
      return seam.assertCallAllowed(projection);
    } };
  } };
  const run = await pausedThenContinued("pause-late-admission", {}, 0, 3_000, { money,
    reword: (request) => { site.enterWith(request.callSiteKey); sends.push(request.callSiteKey); return request; } });
  expect(held).not.toBeNull();
  // The paused copy still held the debate at Continue, for this call; it left once, and the copy that went on did not send it again.
  expect(run.woken).toBe(0);
  expect(run.ends).toEqual(["COMPLETED"]);
  expect(sends.filter((key) => key === held)).toHaveLength(1);
  expect(run.kept.boughtTwice).toEqual([]);
}, 900_000);

it("a debate that met its time limit with calls on their way, taken up at once by the same runner: every call is bought once", async () => {
  const whole = await unbroken("limit-whole");
  const task = new AbortController();
  const inner = spread();
  let asked = 0;
  const options = optionsOf("limit", {}, { money: hostedMoney(() => false), delayMs: (request) => {
    if (request.kind !== "PROBE" && (asked += 1) === 30) task.abort();
    return inner(request);
  } });
  const { debate } = await admittedPathsRun(harness, database.pool, options);
  const { composed, gates } = await composedPathsRunner(harness, debate, options);
  await expect(composed.runner.executeWorkItem(debate.workItemId, { executionLimitMs: 3_600_000, signal: task.signal }))
    .rejects.toMatchObject({ code: "RUNNER_TIME_LIMIT_REACHED" });
  expect(gates.arrivals.filter((arrival) => arrival.kind !== "PROBE" && arrival.answeredAt === null).length).toBeGreaterThan(0);
  await database.pool.query("UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1", [debate.workItemId]);
  expect(await composed.runner.executeWorkItem(debate.workItemId)).toMatchObject({ kind: "COMPLETED" });
  expectSameAs(whole, await kept(debate, gates), "time limit");
}, 900_000);
