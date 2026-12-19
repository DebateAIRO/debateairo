import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Pool, PoolClient, QueryResult } from "pg";
import { AskAlreadyWaitingRefusal, AskRefusal, PostgresAskApplication, ReleaseNotServedError, type RunCreationSettings } from "@debateai/api";
import { WorkItemRepository } from "@debateai/battery";
import { AskAcceptedSchema, PLAN_TIER_ROSTERS, type AskRequest, type RunQuotaExpected, type Session } from "@debateai/contract";
import { RunRepository } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { LivenessRepository } from "@debateai/liveness";
import { debateShapePolicyStartValues } from "@debateai/register";
import { ServeRepository } from "@debateai/serve";
import {
  AskAlreadyWaitingError,
  type AskRoomPort,
  type RoomDecision,
  type RoomPreview
} from "../../apps/api/src/ask-room.js";
import { TEST_RELEASE_KEY } from "../support/releaseKey.js";
import { NEW_GRADING_RUN_SETTINGS } from "../support/newGradingSettings.js";

/**
 * Budget spec §2.7 (B6b): with a room, `submit` takes the owner's lease FIRST
 * (paid-plans §2.4.2), asks the room inside it, then runs today's checks, then
 * creates the run and its hold then its first job (START) or its place in line
 * (WAIT) inside the room's locked decision, on the decision's own transaction.
 * The CI gate's half; the database half is tests/integration/b6b-ask-waiting-line.test.ts.
 */
const RUN_ID = "11111111-1111-4111-8111-111111111111";
const WORK_ITEM_ID = "22222222-2222-4222-8222-222222222222";
const OWNER_REF = "44444444-4444-4444-8444-444444444444";
const NOW = new Date("2026-09-30T18:00:20.000Z");
const MIDNIGHT = new Date("2026-10-01T00:00:00.000Z");
const TX = Object.freeze({ marker: "the decision's own transaction" }) as unknown as PoolClient;
const START: RoomDecision = Object.freeze({ kind: "START", worst: "FITS", worstScope: null });
const WAIT: RoomDecision = Object.freeze({ kind: "WAIT", waitsUntil: MIDNIGHT, worstScope: "SITE_DAY" });
const PREVIEW: RoomPreview = Object.freeze({
  admission: START, estimateMicros: 1_234, now: NOW, personUses: [],
  waitReason: Object.freeze({ waitsFor: "SITE" as const, personRecheckAt: null })
});

function stubPool(): Pool {
  const query = vi.fn(async () => ({ rows: [{ locked: true, unlocked: true }], rowCount: 1 } as unknown as QueryResult));
  const client = Object.assign(new EventEmitter(), { query, release: vi.fn() }) as unknown as PoolClient;
  return { connect: vi.fn(async () => client), query } as unknown as Pool;
}

/** The server principal's admission pool: its session lock is the owner's lease (`withOwnerAskAdmissionLease`). */
function leasePool(order: string[]): Pool {
  const query = vi.fn(async (text: string) => {
    if (text.includes("pg_advisory_lock(")) order.push("lease");
    if (text.includes("pg_advisory_unlock(")) order.push("release");
    return { rows: [{ locked: true, unlocked: true }], rowCount: 1 } as unknown as QueryResult;
  });
  const client = Object.assign(new EventEmitter(), { query, release: vi.fn() }) as unknown as PoolClient;
  return { connect: vi.fn(async () => client), query } as unknown as Pool;
}

const ask = {
  question_line: "Should cities make public transport free at the point of use?",
  as_of: "2026-09-30T00:00:00.000Z",
  risk_tier: "casual",
  tier_source: "ASKER",
  tier_provenance_ref: "test:b6b",
  composition_budget_tier: "low",
  depth_params: { depth: 1 },
  decision_scope: "b6b unit test",
  steering_presets: [],
  steering_annotations: [],
  plan_tier: "free"
} as unknown as AskRequest;

const session: Session = {
  session_id: "33333333-3333-4333-8333-333333333333",
  asker_id: `owner:${OWNER_REF}`,
  caller_scope: "ASKER",
  ownership_provenance: "server_session",
  provisional_identity_model: false
};

type Step = "startRun" | "recordMemoryQuestion" | "enqueue" | "openStart" | "enterWait" | "dispatch";

function arrange(input: {
  readonly decision?: RoomDecision;
  readonly failAt?: Step;
  readonly precheck?: () => Promise<void>;
  readonly withoutRoom?: Partial<RunCreationSettings>;
  readonly extra?: Partial<RunCreationSettings>;
  /** Side-by-side C4: what the dispatcher throws after its step (the routed dispatcher's RELEASE_NOT_SERVED refusal). */
  readonly dispatchError?: Error;
  /** 0243: the decision measured an expected figure, and the room answers this as stored (null: none stored or shown). */
  readonly stored?: RunQuotaExpected | null;
} = {}) {
  const order: string[] = [];
  const recorded: unknown[] = [];
  const failure = new Error(`test: ${input.failAt ?? "nothing"} failed`);
  const step = (name: Step): void => {
    order.push(name);
    if (input.failAt === name) throw failure;
  };
  vi.spyOn(LivenessRepository.prototype, "recordQuery").mockResolvedValue(1);
  vi.spyOn(RunRepository.prototype, "startRun").mockImplementation(async () => {
    step("startRun");
    return RUN_ID;
  });
  vi.spyOn(ServeRepository.prototype, "recordMemoryQuestion").mockImplementation(async () => { step("recordMemoryQuestion"); });
  // The first job goes on the decision's own transaction, never on a connection of its own.
  const enqueueOn = vi.spyOn(WorkItemRepository.prototype, "enqueueOn").mockImplementation(async (client) => {
    if (client !== TX) throw new Error("test: the first job must be queued on the decision's transaction");
    step("enqueue");
    return WORK_ITEM_ID;
  });
  const enqueueApart = vi.spyOn(WorkItemRepository.prototype, "enqueue").mockImplementation(async () => {
    throw new Error("test: the room path may not queue a job on a transaction of its own");
  });
  vi.spyOn(WorkItemRepository.prototype, "recordSetupFailure").mockImplementation(async (record) => {
    order.push("recordSetupFailure");
    recorded.push(record);
    return "closed-setup-job";
  });
  const holds: unknown[] = [];
  const room: AskRoomPort = {
    precheck: async () => {
      order.push("precheck");
      await input.precheck?.();
      return PREVIEW;
    },
    decide: async (_question, apply) => {
      order.push("decide");
      return apply({ admission: input.decision ?? START, estimateMicros: 1_234, now: NOW, tx: TX,
        ...(input.stored === undefined ? {} : { expected: Object.freeze({ figure: Object.freeze({ typicalMicros: 1_100, lowMicros: 880,
          highMicros: 1_375, basis: "MEASURED" as const, measuredRuns: 6 }), share: null }) }) });
    },
    ...(input.stored === undefined ? {} : {
      recordExpected: async (tx: PoolClient) => {
        if (tx !== TX) throw new Error("test: the expected figure must be stored on the decision's transaction");
        order.push("recordExpected");
        return input.stored ?? null;
      }
    }),
    enterWait: async (tx) => {
      if (tx !== TX) throw new Error("test: the wait row must be written on the decision's transaction");
      step("enterWait");
    },
    openStart: async (tx, hold) => {
      if (tx !== TX) throw new Error("test: the hold must be written on the decision's transaction");
      holds.push(hold);
      step("openStart");
    },
    expectedStart: async () => null
  };
  const settings: RunCreationSettings = {
    strangerSampleRate: 0,
    registerVersion: 1,
    releaseKey: TEST_RELEASE_KEY,
    batteryVersion: "b6b-unit",
    settlementWatchHandle: "b6b-unit",
    resolveDiscoveredPanel: async () => {
      order.push("panel");
      return PLAN_TIER_ROSTERS.free.map((modelId, index) => Object.freeze({
        provider_ref: `provider:free:${index + 1}`, maker: `maker:free:${index + 1}`, model_id: modelId,
        probe_evidence_ref: `probe:free:${index + 1}`, probed_at: "2026-09-30T00:00:00.000Z"
      }));
    },
    resolveEnvelopeBasis: async () => Object.freeze({}),
    ...NEW_GRADING_RUN_SETTINGS,
    resolveRisk: (askerRiskTier, tierSource, tierProvenanceRef) => ({
      effectiveRiskTier: askerRiskTier, tierSource: tierSource as never, tierProvenanceRef
    }),
    ...(input.withoutRoom === undefined ? { room } : input.withoutRoom),
    ...input.extra
  };
  const logged = vi.spyOn(console, "info").mockImplementation(() => undefined);
  const application = new PostgresAskApplication(
    stubPool(),
    { dispatch: vi.fn(async () => {
      step("dispatch");
      if (input.dispatchError !== undefined) throw input.dispatchError;
    }) },
    settings,
    { read: async () => [] },
    stubPool(),
    { server: leasePool(order), legacy: stubPool() }
  );
  const submit = (request: AskRequest = ask) => application.submit(request, session, {
    kind: "server", userId: "b6b-user", ownerRef: OWNER_REF
  });
  return { submit, application, order, recorded, failure, holds, logged, enqueueOn, enqueueApart };
}

const recordFor = (reason: string) => ({ runId: RUN_ID, batteryRowId: "Q1", commandKey: `S00:${RUN_ID}:Q1`, reason });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("B6b an ask with a room", () => {
  it("START: takes the owner's lease FIRST, asks the room, runs today's checks, then creates, holds, queues on the decision, releases and dispatches", async () => {
    const { submit, order, recorded, holds, enqueueOn, enqueueApart } = arrange();
    await expect(submit()).resolves.toEqual({ run_ref: RUN_ID, status: "QUEUED" });
    expect(order).toEqual([
      "lease", "precheck", "panel", "decide", "startRun", "recordMemoryQuestion", "openStart", "enqueue", "release", "dispatch"
    ]);
    expect(holds).toEqual([{
      runId: RUN_ID, access: { ownerRef: OWNER_REF, legacyAskerId: null }, heldMicros: 1_234, now: NOW
    }]);
    expect(enqueueOn).toHaveBeenCalledWith(TX, { runId: RUN_ID, batteryRowId: "Q1", commandKey: `S00:${RUN_ID}:Q1`, nodeSet: [] });
    expect(enqueueApart).not.toHaveBeenCalled();
    expect(recorded).toEqual([]);
  });

  // Budget spec §2.7: "run creation happens as today". #submitWithRoom holds a
  // hand copy of today's startRun input and memory question; this pins the two
  // copies to each other, so a field changed or dropped in one alone breaks it.
  it("creates the run and its memory question from exactly what today's path uses (budget spec §2.7)", async () => {
    const hosted = arrange();
    await expect(hosted.submit()).resolves.toEqual({ run_ref: RUN_ID, status: "QUEUED" });
    const hostedRuns = vi.mocked(RunRepository.prototype.startRun).mock.calls.map(([input]) => input);
    const hostedQuestions = vi.mocked(ServeRepository.prototype.recordMemoryQuestion).mock.calls.map((call) => [...call]);
    vi.restoreAllMocks();

    // Today's path reaches `enqueue`, which this harness refuses, only after both inputs are taken.
    const today = arrange({ withoutRoom: {} });
    await today.submit().catch(() => undefined);
    const todayRuns = vi.mocked(RunRepository.prototype.startRun).mock.calls.map(([input]) => input);
    const todayQuestions = vi.mocked(ServeRepository.prototype.recordMemoryQuestion).mock.calls.map((call) => [...call]);

    expect(hostedRuns).toHaveLength(1);
    expect(hostedRuns).toEqual(todayRuns);
    expect(hostedQuestions).toEqual(todayQuestions);
  });

  // Security review F2 (0171): a dig is marked a dig by the statement that creates its run, so the ask hands RunRepository the mark itself, on the
  // room's START and WAIT and on the path with no room alike: an ask with a parent (a private dig) or a public parent (a dig on a public debate).
  // A debate dug from nothing carries no mark at all, so its run's document is the one it always was.
  it("a dig's run is created marked a dig, START, WAIT and with no room alike; a debate dug from nothing carries no mark", async () => {
    const parent = { parent_run_id: "55555555-5555-4555-8555-555555555555", places: ["path:pos-a"], mode: "quick" };
    const publicParent = { public_ref: "66666666-6666-4666-8666-666666666666", places: ["path:pos-a"], mode: "quick" };
    const asks = [
      ["parent", { ...ask, parent } as unknown as AskRequest, true],
      ["public parent", { ...ask, public_parent: publicParent } as unknown as AskRequest, true],
      ["nothing", ask, false]
    ] as const;
    for (const [label, request, dig] of asks) {
      for (const [path, given] of [["START", { decision: START }], ["WAIT", { decision: WAIT }], ["no room", { withoutRoom: {} }]] as const) {
        const { submit } = arrange(given);
        await submit(request).catch(() => undefined);
        const runs = vi.mocked(RunRepository.prototype.startRun).mock.calls.map(([input]) => input);
        expect(runs, `${label}, ${path}`).toHaveLength(1);
        if (dig) expect(runs[0]!.digRun, `${label}, ${path}`).toBe(true);
        else expect(Object.keys(runs[0]!), `${label}, ${path}`).not.toContain("digRun");
        vi.restoreAllMocks();
      }
    }
    // A legacy asker's ask names no owner, so a parent it sends marks nothing (its run is written in the clear, by no statement that could).
    const { application } = arrange({ decision: START });
    await application.submit({ ...ask, parent } as unknown as AskRequest, { ...session, asker_id: "legacy-b6b-dig", ownership_provenance: "legacy" as never },
      { kind: "legacy", legacyAskerId: "legacy-b6b-dig" }).catch(() => undefined);
    const legacyRuns = vi.mocked(RunRepository.prototype.startRun).mock.calls.map(([input]) => input);
    expect(legacyRuns).toHaveLength(1);
    expect(Object.keys(legacyRuns[0]!)).not.toContain("digRun");
  });

  it("WAIT: inside the lease, creates the run and its place in line, queues nothing, dispatches nothing, and says when", async () => {
    const { submit, order, logged, enqueueOn } = arrange({ decision: WAIT });
    await expect(submit()).resolves.toEqual({
      run_ref: RUN_ID, status: "WAITING", waits_until: "2026-10-01T00:00:00.000Z", waiting_scope: "SITE_DAY"
    });
    expect(order).toEqual(["lease", "precheck", "panel", "decide", "startRun", "recordMemoryQuestion", "enterWait", "release"]);
    expect(enqueueOn).not.toHaveBeenCalled();
    const lines = logged.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
    expect(lines).toEqual([{ event: "api.ask.waiting", runId: RUN_ID, scope: "SITE_DAY" }]);
  });

  it("0243: the ask answers the expected figure as stored with the hold or the place in line, the one the page shows from then on", async () => {
    const shown: RunQuotaExpected = { basis: "MEASURED", month_permille: 7, month_low_permille: 6, month_high_permille: 9 };
    const started = arrange({ stored: shown });
    const queued = await started.submit();
    expect(queued).toEqual({ run_ref: RUN_ID, status: "QUEUED", quota_expected: shown });
    expect(AskAcceptedSchema.parse(queued)).toEqual(queued);
    expect(started.order.slice(started.order.indexOf("openStart"), started.order.indexOf("openStart") + 3)).toEqual(["openStart", "recordExpected", "enqueue"]);
    vi.restoreAllMocks();
    const waiting = arrange({ decision: WAIT, stored: shown });
    expect(await waiting.submit()).toMatchObject({ status: "WAITING", quota_expected: shown });
    expect(waiting.order.slice(-3)).toEqual(["enterWait", "recordExpected", "release"]);
    vi.restoreAllMocks();
    // None shown (a team-funded person) or none stored: nothing answered.
    await expect(arrange({ stored: null }).submit()).resolves.toEqual({ run_ref: RUN_ID, status: "QUEUED" });
  });

  it("WAIT for the person's own debates (Important 1): the 202 says so, with the next tick as its start", async () => {
    const nextTick = new Date("2026-09-30T18:01:00.000Z");
    const { submit } = arrange({
      decision: Object.freeze({ kind: "WAIT", waitsUntil: nextTick, worstScope: "PERSON_DAY", waitsFor: "OWN_DEBATES" })
    });
    await expect(submit()).resolves.toEqual({
      run_ref: RUN_ID, status: "WAITING", waits_until: nextTick.toISOString(), waiting_scope: "PERSON_DAY",
      waits_for: "OWN_DEBATES"
    });
  });

  it("carries OWN_DEBATES from the room's refusal onto the asker's ASK_ALREADY_WAITING", async () => {
    const nextTick = new Date("2026-09-30T18:01:00.000Z");
    const { submit } = arrange({
      precheck: async () => { throw new AskAlreadyWaitingError("run:waiting", nextTick, "OWN_DEBATES"); }
    });
    await expect(submit()).rejects.toMatchObject({ runRef: "run:waiting", waitsUntil: nextTick, waitsFor: "OWN_DEBATES" });
  });

  it("refuses a question that may not even wait before any vendor is probed, and creates nothing", async () => {
    const { submit, order } = arrange({
      precheck: async () => { throw new AskAlreadyWaitingError("run:waiting", MIDNIGHT); }
    });
    const refusal = await submit().then(() => null, (error: unknown) => error);
    expect(refusal).toBeInstanceOf(AskAlreadyWaitingRefusal);
    expect(refusal).toMatchObject({ code: "ASK_ALREADY_WAITING", runRef: "run:waiting", waitsUntil: MIDNIGHT, waitsFor: null });
    expect(order).toEqual(["lease", "precheck", "release"]);
  });

  it.each([
    ["recordMemoryQuestion", START, "RUN_SETUP_FAILED:MEMORY_QUESTION"],
    ["openStart", START, "RUN_SETUP_FAILED:ROOM_HOLD"],
    ["enqueue", START, "RUN_SETUP_FAILED:WORK_QUEUE"],
    ["enterWait", WAIT, "RUN_SETUP_FAILED:WAITING_LINE"],
    ["dispatch", START, "RUN_SETUP_FAILED:DISPATCH"]
  ] as const)("records the run FAILED naming %s, and rethrows the asker's error", async (failAt, decision, reason) => {
    const { submit, failure, recorded } = arrange({ failAt, decision });
    await expect(submit()).rejects.toBe(failure);
    expect(recorded).toEqual([recordFor(reason)]);
  });

  // Side-by-side C4: the routed dispatcher already closed the first job FAILED (RUN_SETUP_FAILED:RELEASE_NOT_SERVED) and
  // wrote the waiver; the asker reads QUEUED (the debate page then says it did not start) and no DISPATCH failure is
  // recorded over it.
  it("answers QUEUED and records no DISPATCH failure when the run's release no longer serves it", async () => {
    const { submit, recorded } = arrange({ dispatchError: new ReleaseNotServedError(RUN_ID, ["r16", "0123456789ab"].join("-"), true) });
    await expect(submit()).resolves.toEqual({ run_ref: RUN_ID, status: "QUEUED" });
    expect(recorded).toEqual([]);
  });

  it("without a room, too: QUEUED, and no DISPATCH failure over the closed job", async () => {
    const { submit, recorded, enqueueApart } = arrange({
      withoutRoom: {}, dispatchError: new ReleaseNotServedError(RUN_ID, ["r16", "0123456789ab"].join("-"), false)
    });
    enqueueApart.mockImplementation(async () => WORK_ITEM_ID);
    await expect(submit()).resolves.toEqual({ run_ref: RUN_ID, status: "QUEUED" });
    expect(recorded).toEqual([]);
  });

  it("queues no job when the hold fails: the first job is the decision's last write", async () => {
    const { submit, failure, enqueueOn } = arrange({ failAt: "openStart" });
    await expect(submit()).rejects.toBe(failure);
    expect(enqueueOn).not.toHaveBeenCalled();
  });

  it("refuses an unknown plan tier before the room is asked", async () => {
    const { submit, order } = arrange();
    const refusal = await submit({ ...ask, plan_tier: "gold" } as unknown as AskRequest).then(() => null, (error: unknown) => error);
    expect(refusal).toBeInstanceOf(AskRefusal);
    expect(refusal).toMatchObject({ code: "ASK_PLAN_TIER_INVALID" });
    expect(order).toEqual([]);
  });

  // Debate shape (P2a): the plan key is derived from the tier inside submit; an unknown tier must still meet today's
  // typed refusal first — with the shape row absent and present, with and without a room — never a raw TypeError.
  it.each([
    ["a room, the row present", { extra: { debateShapePolicy: debateShapePolicyStartValues() } }],
    ["no room, the row absent", { withoutRoom: {} }],
    ["no room, the row present", { withoutRoom: {}, extra: { debateShapePolicy: debateShapePolicyStartValues() } }]
  ] as const)("refuses an unknown plan tier with today's typed refusal (%s)", async (_label, options) => {
    const { submit, order } = arrange(options);
    const refusal = await submit({ ...ask, plan_tier: "gold" } as unknown as AskRequest).then(() => null, (error: unknown) => error);
    expect(refusal).toBeInstanceOf(AskRefusal);
    expect(refusal).toMatchObject({ code: "ASK_PLAN_TIER_INVALID" });
    expect(order).toEqual([]);
  });

  it("without a room keeps today's path: the daily guard first, and its refusal", async () => {
    const { submit, order } = arrange({
      withoutRoom: {
        assertDailyCostEnvelope: async () => {
          order.push("daily");
          throw new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "spent");
        }
      }
    });
    const refusal = await submit().then(() => null, (error: unknown) => error);
    expect(refusal).toBeInstanceOf(AskRefusal);
    expect(refusal).toMatchObject({ code: "DAILY_COST_ENVELOPE_REACHED" });
    expect(order).toEqual(["daily"]);
  });
});
