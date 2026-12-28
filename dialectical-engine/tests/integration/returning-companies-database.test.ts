// Noticing that a company missing at a one-company debate's Start can be reached again (apps/runner/src/returning-companies.ts), on
// real PostgreSQL under the runner's own login, composed as main.ts composes it on the preview, over scripted gates, and called the
// way the runner calls it: once at the pickup, then each time a check is about to start. It pins:
//  1. what a probe leaves behind: rows of the site's own record (`core.provider_probe`), and not one row in any other table, so
//     nothing on the person's quota, in the debate's calls or in its totals; its text is the one-word probe's, nothing of the debate;
//  2. only the AIs of the plan's line-up are asked; another debate's look, or a restart, reads that record and asks nobody;
//  3. a debate of several companies never looks;
//  4. a runner that just started asks nobody; a gate near its halt, a halted one and a silent one are asked no probe, over their own sockets, and nothing is recorded;
//  5. a probe that hangs ends by its own limit, recorded as not reachable, and the answer meanwhile, at once, is "nobody back".
// Integration suites are skipped by the CI gate: run this file by hand, alone. Every question is made up.
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ProviderProbeRepository, migrate, type Pool } from "@debateai/db";
import { PREVIEW_GLM_DEADLINE_MS, observeProviderTarget, parsePreviewGateState, previewProbeControls } from "@debateai/providers";
import { ServeRepository } from "@debateai/serve";
import { previewCallSubjects } from "../../apps/runner/src/call-lane-gateway.js";
import { createCallScheduler } from "../../apps/runner/src/call-scheduler.js";
import {
  PROBES_FROM_UPTIME_MS, composeReturningCompanies, createReturningCompanies, type ReturningCompanies, type ReturningCompanyWatch
} from "../../apps/runner/src/returning-companies.js";
import { createRunnerAskedStop, type RunnerAskedStop } from "../../apps/runner/src/asked-stop.js";
import { createModelCallCounter, createRunnerRetirementSignal, createTaskExecutionCounter } from "../../apps/runner/src/runner-retirement.js";
import {
  DEEPSEEK, GLM, HAIKU, MIMO, OWNER_CALL_CONCURRENCY, PACK, PREVIEW, QWEN, TARGETS, previewDebateHarness, type PreviewGates
} from "../support/preview-debate-harness.js";
import { startPreviewGateStubs, stubGateState } from "../support/preview-gate-stubs.js";
import { admittedPathsRun } from "../support/paths-run-harness.js";
import { runnerTestPool } from "../support/rls-logins.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const MINUTE = 60_000;
const DS = "preview:deepseek-v4-1-flash-1017";
const MIMO_REF = "preview:mimo-v2-6-pro";
const HAIKU_REF = "preview:claude-haiku-5-5";

let database: TestDatabase;
let runnerPool: Pool;
let owner: StoryEncryptedOwner | undefined;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  runnerPool = await runnerTestPool(database, "runtime") ?? database.pool;
}, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); });
afterAll(async () => {
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
  await database?.stop();
});

/** The time the looks go by: set by each case, always later than the case before, so no case finds another's record fresh. */
let clock = Date.now() - 24 * 60 * MINUTE;
const laterBy = (minutes: number): void => { clock += minutes * MINUTE; };

/** The noticing as main.ts composes it, on the runner's login; `lineUp` is what the run's settings version seats on its plan side. */
function noticing(gates: PreviewGates, lineUp: readonly string[] = PREVIEW.premium_model_ids, uptimeMs = PROBES_FROM_UPTIME_MS,
  stop?: Readonly<{ fetch: typeof fetch; look: RunnerAskedStop["look"] }>) {
  const modelCalls = createModelCallCounter();
  const scheduler = createCallScheduler({ policy: OWNER_CALL_CONCURRENCY });
  return { modelCalls, scheduler, companies: composeReturningCompanies({ pool: runnerPool, targets: TARGETS,
    // The gates of this test, whose `/state` a probe reads first.
    previewGate: { ...PREVIEW, budget_socket: gates.sockets.deepinfra!, anthropic_budget_socket: gates.sockets.anthropic! },
    seatedModelsOf: (_runId, free) => free ? PREVIEW.free_model_ids : lineUp, scheduler, fetch: gates.guardedFetch, modelCalls, now: () => clock, uptimeMs: () => uptimeMs, ...stop }) };
}

/** One pickup of the run as the runner makes it: its stored receipt and its frozen panel, read back from the database. */
async function pickUp(companies: ReturningCompanies, runId: string): Promise<ReturningCompanyWatch> {
  const run = (await runnerPool.query<{ envelope_basis: unknown; discovered_panel: readonly { maker: string }[] }>(
    "SELECT envelope_basis, discovered_panel FROM core.run WHERE run_id=$1", [runId])).rows[0]!;
  return companies.pickup({ runId, envelopeBasis: run.envelope_basis, panel: run.discovered_panel });
}
const admitted = async (label: string, oneCompany: boolean) => (await admittedPathsRun(harness, database.pool, { label, owner: owner!,
  question: `preview-returning-company-${label}`, ...(oneCompany ? { oneCompany: true as const, panelRefs: [DS] } : { panelRefs: [DS, MIMO_REF] }) })).debate;

/** Waits (at most 20 s) until `read` holds; the looks run beside the test as they run beside a debate. */
async function until(what: string, read: () => boolean | Promise<boolean>): Promise<void> {
  const limit = performance.now() + 20_000;
  while (!await read()) {
    if (performance.now() > limit) throw new Error(`not seen in 20 s: ${what}`);
    await sleep(20);
  }
}
const probeRows = async (): Promise<number> => Number((await database.pool.query("SELECT count(*)::int AS n FROM core.provider_probe")).rows[0].n);
/** How many rows every table of the product holds. */
async function everyTable(): Promise<Record<string, number>> {
  const tables = (await database.pool.query<{ name: string }>(`SELECT pg_catalog.format('%I.%I', n.nspname, c.relname) AS name
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind='r' AND n.nspname NOT LIKE 'pg\\_%' AND n.nspname<>'information_schema' ORDER BY 1`)).rows;
  const counted: Record<string, number> = {};
  for (const { name } of tables) counted[name] = Number((await database.pool.query(`SELECT count(*)::int AS n FROM ${name}`)).rows[0].n);
  return counted;
}
const refs = (watch: ReturningCompanyWatch): string[] => watch.reachableNow().map((ai) => ai.providerRef);
const probed = (gates: PreviewGates): string[] => gates.requests.map((request) => `${request.kind} ${request.model}`).sort();

describe("noticing a returned company, as the runner composes and calls it", () => {
  it("asks each missing AI one word, leaves rows in the site's own record alone, and nothing on the person's side", async () => {
    laterBy(60);
    const debate = await admitted("notice", true);
    const words: string[] = [];
    // MiMo is still busy; the others answer.
    const gates = await harness.startGates({}, { unbilled: [] }, (request, chat) => {
      words.push(chat);
      return request.model === MIMO ? { unbilled: true } : null;
    });
    const serve = new ServeRepository(database.pool);
    const ownership = { ownerRef: owner!.ownerRef, legacyAskerId: null };
    const before = { tables: await everyTable(), calls: await serve.readRunCallsProjection(debate.runId, ownership) };
    const { companies, modelCalls } = noticing(gates);
    const watch = await pickUp(companies, debate.runId);
    // GLM's one model stands behind two refs: one question, two rows.
    await until("the look's five rows", async () => await probeRows() === before.tables["core.provider_probe"]! + 5);
    await until("the calls counted out", () => modelCalls.count() === 0);
    expect(probed(gates)).toEqual([GLM, MIMO, QWEN, HAIKU].map((model) => `PROBE ${model}`).sort());
    // Each is named once its gate's answer is new enough, which is a moment after its row.
    await until("three back", () => watch.reachableNow().length >= 3);
    // In the line-up's order; the busy one is not named.
    expect(watch.reachableNow().map((ai) => ai.model)).toEqual([GLM, QWEN, HAIKU]);
    expect(await everyTable()).toEqual({ ...before.tables, "core.provider_probe": before.tables["core.provider_probe"]! + 5 });
    expect(before.calls?.totals).toBeDefined();
    expect(await serve.readRunCallsProjection(debate.runId, ownership)).toEqual(before.calls);
    // One word, nothing of the debate.
    expect(words).toHaveLength(4);
    for (const chat of words) {
      expect(chat).toContain("Reply exactly: OK");
      expect(chat).not.toContain(debate.question);
      expect(chat).not.toContain(debate.runId);
    }
  });

  it("a look on its way is counted by a runner that is asked to end, and none is sent after", async () => {
    laterBy(60);
    const [first, second] = [await admitted("asked-stop", true), await admitted("asked-stop-later", true)];
    const gates = await harness.startGates({}, { unbilled: [] });
    const calls = createModelCallCounter();
    const stop = createRunnerAskedStop({ signal: createRunnerRetirementSignal(), calls, executions: createTaskExecutionCounter(), log: () => undefined, end: () => undefined });
    let sent = 0;
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((done) => { answer = done; });
    const asked = { look: stop.look, fetch: stop.heldFetch((async (...request: Parameters<typeof fetch>) => { sent += 1; await answered; return gates.guardedFetch(...request); }) as typeof fetch) };
    await pickUp(noticing(gates, [DEEPSEEK, HAIKU], PROBES_FROM_UPTIME_MS, asked).companies, first.runId);
    await until("the look sent", () => sent === 1);
    expect(calls.count()).toBe(1);
    stop.ask();
    laterBy(60);
    await pickUp(noticing(gates, [DEEPSEEK, HAIKU], PROBES_FROM_UPTIME_MS, asked).companies, second.runId);
    await sleep(1_000);
    expect([sent, calls.count()]).toEqual([1, 1]);
    const before = await probeRows();
    answer();
    await until("the look counted out", () => calls.count() === 0);
    await until("its row", async () => await probeRows() > before);
  });

  it("asks only the plan's line-up; a second debate and a restart read the fresh record and ask nobody", async () => {
    laterBy(60);
    const [first, second] = [await admitted("line-up", true), await admitted("second", true)];
    const gates = await harness.startGates({}, { unbilled: [] });
    const { companies } = noticing(gates, [DEEPSEEK, HAIKU]);
    const watch = await pickUp(companies, first.runId);
    await until("Haiku back", () => refs(watch).length === 1);
    expect([refs(watch), probed(gates)]).toEqual([[HAIKU_REF], [`PROBE ${HAIKU}`]]);
    laterBy(4);
    // Another debate, and the first debate picked up by another process.
    for (const [who, runId] of [[companies, second.runId], [noticing(gates, [DEEPSEEK, HAIKU]).companies, first.runId]] as const) {
      const other = await pickUp(who, runId);
      await until("Haiku back from the record", () => refs(other).length === 1);
      expect(refs(other)).toEqual([HAIKU_REF]);
    }
    expect(probed(gates)).toEqual([`PROBE ${HAIKU}`]);
  });

  it("a runner's first ten minutes: nobody is asked, and what the site already knows is read", async () => {
    laterBy(60);
    const debate = await admitted("just-started", true);
    const gates = await harness.startGates({}, { unbilled: [] });
    const before = await probeRows();
    const young = await pickUp(noticing(gates, [DEEPSEEK, HAIKU], PROBES_FROM_UPTIME_MS - 1).companies, debate.runId);
    await sleep(500);
    expect([probed(gates), await probeRows(), refs(young)]).toEqual([[], before, []]);
    const older = await pickUp(noticing(gates, [DEEPSEEK, HAIKU]).companies, debate.runId);
    await until("Haiku back", () => refs(older).length === 1);
    laterBy(1);
    const next = await pickUp(noticing(gates, [DEEPSEEK, HAIKU], 0).companies, debate.runId);
    await until("Haiku back from the record", () => refs(next).length === 1);
    expect(probed(gates)).toEqual([`PROBE ${HAIKU}`]);
  });

  it("a debate of several companies never looks", async () => {
    laterBy(60);
    const debate = await admitted("several", false);
    const gates = await harness.startGates({}, { unbilled: [] });
    const before = await probeRows();
    const watch = await pickUp(noticing(gates).companies, debate.runId);
    for (let check = 0; check < 5; check += 1) { expect(watch.reachableNow()).toEqual([]); laterBy(20); await sleep(50); }
    expect([gates.requests, await probeRows()]).toEqual([[], before]);
  });

  it("asks no probe through a gate near its halt, a halted one or a silent one, and records nothing", async () => {
    laterBy(60);
    const debate = await admitted("gate-state", true);
    const before = await probeRows();
    const near = stubGateState("anthropic") as { counts: object };
    const cases = [
      { gateStates: { anthropic: { ...near, counts: { ...near.counts, unsent_streak: 2 } } } },
      { gateStates: { anthropic: stubGateState("anthropic", { state: "halted", reason: "provider_unreachable", halted_at: "2026-12-06T08:00:00.000000+00:00", window_open: false }) } },
      { silentGates: ["anthropic" as const] }
    ];
    for (const gateCase of cases) {
      laterBy(60);
      const stubs = await startPreviewGateStubs({ storyDefaultShape: PACK.defaultShape, ...gateCase });
      stubClosers.push(stubs.close);
      const gates = { sockets: stubs.sockets, guardedFetch: (() => { throw new Error("test: no call may be made"); }) as unknown as typeof fetch } as unknown as PreviewGates;
      const watch = await pickUp(noticing(gates, [DEEPSEEK, HAIKU]).companies, debate.runId);
      await until("the gate asked its state", () => stubs.gateRequests.length === 1);
      // A silent gate is given up after the port's own four seconds.
      await sleep(gateCase.silentGates === undefined ? 200 : 4_500);
      expect(stubs.gateRequests).toEqual([{ provider: "anthropic", path: "/state", body: { scope_id: PREVIEW.scope_id } }]);
      expect([stubs.requests, watch.reachableNow()]).toEqual([[], []]);
    }
    expect(await probeRows()).toBe(before);
  });

  it("a probe that hangs ends by its own limit and is recorded as not reachable; meanwhile, at once, nobody is back", async () => {
    laterBy(60);
    const debate = await admitted("hangs", true);
    let sent = 0;
    const hanging = ((_url: unknown, init?: RequestInit) => new Promise((_resolve, reject) => {
      sent += 1;
      init?.signal?.addEventListener("abort", () => { reject(init.signal!.reason as Error); });
    })) as typeof fetch;
    expect(PREVIEW_GLM_DEADLINE_MS).toBeGreaterThan(MINUTE);
    const companies = createReturningCompanies({ targets: TARGETS, seatedModelsOf: () => [DEEPSEEK, HAIKU], probes: new ProviderProbeRepository(runnerPool),
      // The runner's probe with a limit this test can wait for.
      observe: (target) => observeProviderTarget({ target, timeoutMs: 1_000, ...previewProbeControls(target), fetchImplementation: hanging, clock: () => new Date(clock) }),
      scheduler: createCallScheduler({ policy: OWNER_CALL_CONCURRENCY }), subjects: previewCallSubjects(PREVIEW), now: () => clock,
      gateState: async (gate) => parsePreviewGateState(stubGateState(gate))! });
    const before = await probeRows();
    const watch = await pickUp(companies, debate.runId);
    await until("the probe sent", () => sent === 1);
    const asked = performance.now();
    expect(watch.reachableNow()).toEqual([]);
    expect(performance.now() - asked).toBeLessThan(100);
    expect(await probeRows()).toBe(before);
    await until("the probe's record", async () => await probeRows() === before + 1);
    expect((await new ProviderProbeRepository(runnerPool).readLatest([HAIKU_REF]))[0]).toMatchObject({ state: "ABSENT", modelId: null });
    expect(watch.reachableNow()).toEqual([]);
    expect(sent).toBe(1);
  });
});
