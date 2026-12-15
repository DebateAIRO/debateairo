/**
 * The typical shares of a room read (apps/api/src/ask-room.ts `#typicalShares`): beside today's shares and under their
 * conditions, what similar finished runs usually take and rarely go past, in tenths of a percent of the person's month and,
 * on a plan with a day, of today. They decide nothing, and every existing member keeps its value. Every figure is made up.
 */
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { buildApi, type AdmissionView, type AskApplication } from "@debateai/api";
import { AskRoomResponseSchema, TypicalShareSchema, ReadyMinutesSchema, StartStepRoomSchema } from "@debateai/contract";
import type { PersonWindow, RunSettingsClass, TypicalCostEstimator, TypicalRunClass } from "@debateai/budget";
import type { InternalGrant } from "@debateai/kernel";
import { debateShapePolicyStartValues, debateShapeStartStepStartValues, engineVersionPolicyStartValues, type DebateShapePolicy } from "@debateai/register";
import {
  AskRoom, sharePermille, typicalShareBody, type AskRoomAnswer, type AskRoomOptions, type AskRoomReader, type RoomQuestion
} from "../../apps/api/src/ask-room.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const NOW = new Date("2026-11-30T12:00:00.000Z");
const OWNER = "7e1f6c1a-3b9d-4d5e-8f00-000000000116";
const DIG_PARENT = "3c0a3c1e-5c0e-4c4e-8a38-000000000116";
/** A made-up day of 1 000 000 and month of 10 000 000 micro-units, the month keeping 1 000 000 of reserve inside it. */
const PAID_DAY: PersonWindow = Object.freeze({ scope: "PERSON_DAY", limitMicros: 1_000_000, periodStart: new Date("2026-11-30T00:00:00.000Z"),
  resetsAt: new Date("2026-12-01T00:00:00.000Z"), finishBasisPoints: 10_000, closeBasisPoints: 9_500, borrows: true });
const PAID_MONTH: PersonWindow = Object.freeze({ scope: "PERSON_MONTH", limitMicros: 10_000_000, periodStart: new Date("2026-11-01T00:00:00.000Z"),
  resetsAt: new Date("2026-12-01T00:00:00.000Z"), finishBasisPoints: 10_000, closeBasisPoints: 9_500, keepsReserveMicros: 1_000_000 });
const FREE_MONTH: PersonWindow = Object.freeze({ ...PAID_MONTH, keepsReserveMicros: 0 });
const V3_DAY: PersonWindow = Object.freeze({ scope: "PERSON_DAY", limitMicros: 1_000_000, periodStart: PAID_DAY.periodStart,
  resetsAt: PAID_DAY.resetsAt, finishBasisPoints: 10_000, closeBasisPoints: 9_500 });

const SHAPE = Object.freeze({ plan: "plus" as const, depthMode: "adaptive" as const, scrutiny: "standard" as const, answerLength: "standard" as const });
const PLUS_CLASS: RunSettingsClass = Object.freeze({ planTier: "premium", compositionBudgetTier: "low", makerCount: 4, depth: 1,
  shape: Object.freeze({ ...SHAPE, paths: 5 }) });
const FREE_CLASS: RunSettingsClass = Object.freeze({ planTier: "free", compositionBudgetTier: "low", makerCount: 2, depth: 1,
  shape: Object.freeze({ ...SHAPE, plan: "free" as const, paths: 3 }) });
const ACCESS = Object.freeze({ ownerRef: OWNER, legacyAskerId: null });
const PLUS_QUESTION: RoomQuestion = Object.freeze({ access: ACCESS, settingsClass: PLUS_CLASS, start: Object.freeze({ maxPaths: 7, web: "QUICK" as const }) });
const FREE_QUESTION: RoomQuestion = Object.freeze({ access: ACCESS, settingsClass: FREE_CLASS, start: Object.freeze({ maxPaths: 3, web: null }) });
const { shape: _noShape, ...PLUS_DIG_CLASS } = PLUS_CLASS;
const PLUS_DIG: RoomQuestion = Object.freeze({ access: ACCESS, settingsClass: Object.freeze({ ...PLUS_DIG_CLASS, shape: Object.freeze({ ...SHAPE }) }),
  dig: Object.freeze({ parentRunId: DIG_PARENT, mode: "quick" as const, picks: 2, paths: Object.freeze({ maxPaths: 3, web: "QUICK" as const }) }) });

type Asked = Array<Readonly<{ runClass: TypicalRunClass; paths: number }>>;
/** Made-up typical estimator: 25 000 typical and 40 000 high per path. */
function typicalEstimator(asked: Asked, fail = false): TypicalCostEstimator {
  return {
    typicalCostMicros: async (runClass, paths) => {
      asked.push({ runClass, paths });
      if (fail) throw new TypeError("TYPICAL_ESTIMATE_SAMPLE_UNREPRESENTABLE");
      return { typicalMicros: paths * 25_000, highMicros: paths * 40_000, basis: "RUNS" };
    }
  };
}

/** The room of tests/unit/start-step-room.test.ts: 10 000 per path of arguing, 5 000 per path of web. */
function roomWith(input: Readonly<{ windows: readonly PersonWindow[]; typical?: AskRoomOptions["typicalEstimatorFor"]; grant?: boolean }>): AskRoom {
  return new AskRoom({
    lockPool: { connect: vi.fn() } as unknown as Pool,
    spend: {
      readDaySpentMicros: async () => 0, readSiteCountedHoldsMicros: async () => 0, readOwnerSpentMicros: async () => 0,
      readOwnerCountedHoldsMicros: async () => 0, openHold: async () => undefined
    },
    line: {
      siteLineBlocking: async () => false, wakeCandidates: async () => [], waitingForOwner: async () => [],
      waitingForLegacyAsker: async () => [], readWaiting: async () => null, isWaiting: async () => false,
      enterWait: async () => undefined, recordReason: async () => undefined, markStarted: async () => undefined
    },
    estimator: {
      estimateMicros: async (settings) => (settings.shape?.paths ?? 5) * 10_000,
      pathsWebPartMicros: (web) => web.paths * 5_000,
      digWebPartMicros: (web) => web.digPicks * 5_000,
      digUpdatesPartMicros: () => 2_000
    },
    ...(input.typical === undefined ? {} : { typicalEstimatorFor: input.typical }),
    personAllowance: { read: async () => input.windows },
    entitlements: null,
    ...(input.grant === true ? { funding: {
      resolveAskFunding: async () => { throw new Error("not asked"); },
      readGrant: async () => ({ expiresAt: new Date("2026-12-20T00:00:00.000Z") }) as unknown as InternalGrant,
      assertProviderFundingAdmission: async () => undefined,
      readRunFundingState: async () => { throw new Error("not asked"); },
      readSubscriptionWindows: async () => []
    } } : {}),
    dailyCeilingMicros: 1_000_000_000,
    closeBasisPoints: 9_500,
    waitingLinePerPerson: 1,
    clock: () => NOW
  });
}

const NEW_MEMBERS = ["startTypicalShare", "digTypicalShare", "startTypicalShareByPaths", "digTypicalShareByPaths"] as const;
function withoutNew(answer: AskRoomAnswer): Record<string, unknown> {
  return Object.fromEntries(Object.entries(answer).filter(([key]) => !(NEW_MEMBERS as readonly string[]).includes(key)));
}
/** 25 000 and 40 000 per path of a 10 000 000 month and a 1 000 000 day, in tenths of a percent, half up. */
const paid = (paths: number) => ({ monthPermille: Math.floor((paths * 25 * 2 + 10) / 20), monthHighPermille: paths * 4,
  dayPermille: paths * 25, dayHighPermille: paths * 40 });
const free = (paths: number) => ({ monthPermille: Math.floor((paths * 25 * 2 + 10) / 20), monthHighPermille: paths * 4 });

describe("sharePermille: a share in tenths of a percent", () => {
  it("is 0 for nothing, else half up, at least 1 and at most 1000", () => {
    expect([0, 1, 499, 500, 1_500, 25_000, 999_999, 1_000_000, 5_000_000].map((micros) => sharePermille(micros, 1_000_000)))
      .toEqual([0, 1, 1, 1, 2, 25, 1000, 1000, 1000]);
    expect(sharePermille(12_500, 10_000_000)).toBe(1);
    expect(sharePermille(125_000, 10_000_000)).toBe(13);
  });

  it("refuses what is not a whole number of micro-units, a negative figure and a limit of 0", () => {
    for (const [micros, limit] of [[-1, 10], [1.5, 10], [1, 0], [1, -1], [1, 2.5]] as const) {
      expect(() => sharePermille(micros, limit)).toThrowError(RangeError);
    }
  });
});

describe("the room read's typical shares", () => {
  it("a paid new question: its own figure and one per path count, of the month's whole limit and of today", async () => {
    const asked: Asked = [];
    const answer = await roomWith({ windows: [PAID_DAY, PAID_MONTH], typical: async () => typicalEstimator(asked) }).readRoom(PLUS_QUESTION);
    // The question's own 5 paths: 125 000 of a 10 000 000 month is 12.5 tenths, half up 13 (of the month less its reserve it would be 14).
    expect(answer.startTypicalShare).toEqual(paid(5));
    expect(answer.startTypicalShare).toEqual({ monthPermille: 13, monthHighPermille: 20, dayPermille: 125, dayHighPermille: 200 });
    expect(answer.startTypicalShareByPaths).toEqual([1, 2, 3, 4, 5, 6, 7].map(paid));
    expect("digTypicalShare" in answer).toBe(false);
    const runClass = { planTier: "premium", depth: 1, web: true, origin: "START" };
    expect(asked).toEqual([5, 1, 2, 3, 4, 5, 6, 7].map((paths) => ({ runClass, paths })));
    expect(Object.isFrozen(answer.startTypicalShareByPaths)).toBe(true);
  });

  it("every existing member keeps its value", async () => {
    for (const [question, windows] of [[PLUS_QUESTION, [PAID_DAY, PAID_MONTH]], [FREE_QUESTION, [FREE_MONTH]], [PLUS_DIG, [PAID_DAY, PAID_MONTH]]] as const) {
      const before = await roomWith({ windows }).readRoom(question);
      const after = await roomWith({ windows, typical: async () => typicalEstimator([]) }).readRoom(question);
      expect(NEW_MEMBERS.some((key) => key in after)).toBe(true);
      expect(withoutNew(after)).toEqual(before);
    }
    const plus = await roomWith({ windows: [PAID_DAY, PAID_MONTH], typical: async () => typicalEstimator([]) }).readRoom(PLUS_QUESTION);
    // Arguing 50 000 of a 1 000 000 day, in steps of 5; each path count's arguing and web part, whole percents.
    expect(plus).toMatchObject({ room: "FITS", startSharePercent: 5, reserve: "KEPT", startShareByPaths: [2, 3, 5, 6, 8, 9, 11] });
  });

  it("Free: of its month alone, and its class searches nothing", async () => {
    const asked: Asked = [];
    const answer = await roomWith({ windows: [FREE_MONTH], typical: async () => typicalEstimator(asked) }).readRoom(FREE_QUESTION);
    expect(answer.startTypicalShare).toEqual(free(3));
    expect(answer.startTypicalShareByPaths).toEqual([1, 2, 3].map(free));
    expect(asked[0]!.runClass).toEqual({ planTier: "free", depth: 1, web: false, origin: "START" });
  });

  it("a path debate's dig: its picks' figure and one per path count, a dig's class with the dig's web depth", async () => {
    const asked: Asked = [];
    const answer = await roomWith({ windows: [PAID_DAY, PAID_MONTH], typical: async () => typicalEstimator(asked) }).readRoom(PLUS_DIG);
    expect(answer.digTypicalShare).toEqual(paid(2));
    expect(answer.digTypicalShareByPaths).toEqual([1, 2, 3].map(paid));
    expect("startTypicalShare" in answer).toBe(false);
    expect(asked.map((entry) => entry.paths)).toEqual([2, 1, 2, 3]);
    expect(asked[0]!.runClass).toEqual({ planTier: "premium", depth: 1, web: true, origin: "DIG" });
    // A dig whose paths would not search, and a dig with no paths (a paid plan's searches; Free's never), with no picks: one path.
    const quiet: Asked = [];
    await roomWith({ windows: [PAID_DAY, PAID_MONTH], typical: async () => typicalEstimator(quiet) })
      .readRoom({ ...PLUS_DIG, dig: { ...PLUS_DIG.dig!, paths: { maxPaths: 3, web: null } } });
    expect(quiet[0]!.runClass.web).toBe(false);
    const r22: Asked = [];
    const plain = await roomWith({ windows: [PAID_DAY, PAID_MONTH], typical: async () => typicalEstimator(r22) })
      .readRoom({ ...PLUS_DIG, dig: { parentRunId: DIG_PARENT, mode: "quick", picks: null } });
    expect(r22).toEqual([{ runClass: { planTier: "premium", depth: 1, web: true, origin: "DIG" }, paths: 1 }]);
    expect("digTypicalShareByPaths" in plain).toBe(false);
  });

  it("a version's estimator is asked by the question's version; the site's without one", async () => {
    const versions: Array<number | undefined> = [];
    const typical: AskRoomOptions["typicalEstimatorFor"] = async (version) => { versions.push(version); return typicalEstimator([]); };
    await roomWith({ windows: [PAID_DAY, PAID_MONTH], typical }).readRoom({ ...PLUS_QUESTION, registerVersion: 41 });
    await roomWith({ windows: [PAID_DAY, PAID_MONTH], typical }).readRoom(PLUS_QUESTION);
    expect(versions).toEqual([41, undefined]);
  });

  it("nothing new, and today's members as they were, when the estimator cannot be had or cannot answer", async () => {
    const before = await roomWith({ windows: [PAID_DAY, PAID_MONTH] }).readRoom(PLUS_QUESTION);
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (const typical of [
        async () => null,
        async () => { throw new Error("VERSION_UNSUPPORTED"); },
        async () => typicalEstimator([], true)
      ] satisfies Array<NonNullable<AskRoomOptions["typicalEstimatorFor"]>>) {
        expect(await roomWith({ windows: [PAID_DAY, PAID_MONTH], typical }).readRoom(PLUS_QUESTION)).toEqual(before);
      }
      expect(said).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(said.mock.calls[0]![0]))).toEqual({ kind: "DEBATEAI_TYPICAL_SHARE", code: "TYPICAL_SHARE_UNAVAILABLE",
        cause: "TYPICAL_ESTIMATE_SAMPLE_UNREPRESENTABLE" });
    } finally {
      said.mockRestore();
    }
  });

  it("nothing on an internal grant, without a money-rule window, or without a month", async () => {
    const typical = async () => typicalEstimator([]);
    const grant = await roomWith({ windows: [PAID_DAY, PAID_MONTH], typical, grant: true }).readRoom(PLUS_QUESTION);
    for (const answer of [
      grant,
      await roomWith({ windows: [V3_DAY], typical }).readRoom(PLUS_QUESTION),
      await roomWith({ windows: [], typical }).readRoom(PLUS_QUESTION),
      await roomWith({ windows: [PAID_DAY], typical }).readRoom(PLUS_QUESTION)
    ]) expect(NEW_MEMBERS.filter((key) => key in answer)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// GET /v1/asks/room: the members on the wire
// ---------------------------------------------------------------------------------------------------------------------

const POLICY_ON: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };

function fixtureApplication(): AskApplication {
  return {
    withContentLease: async (_runId, use) => use(),
    submit: async () => ({ run_ref: "11111111-1111-4111-8111-111111111111", status: "QUEUED" as const }),
    readAnswer: async () => null, readRunAnswer: async () => null, readRun: async () => null,
    readAnswerIndex: async (_session, limit, offset) => ({ items: [], open_runs: [], limit, offset, total: 0 }),
    readInspection: async () => null, readLedgerDigest: async () => null, readNode: async () => null,
    recordInvestigation: async () => null, unlinkMemoryLink: async () => null,
    readDeployment: async () => ({ register: { register_version: 1, rows: [] }, scorecards: [], model_ledger: [],
      fleet: { state: "UNAVAILABLE", reason: "NO_TYPED_FLEET_SOURCE" } }),
    events: async function* () {}
  };
}

async function readBody(url: string, answer: (question: RoomQuestion) => AskRoomAnswer): Promise<Record<string, unknown>> {
  const identity = testHttpIdentity("typical-share-room");
  const askRoom: AskRoomReader = { readRoom: async (question) => answer(question) };
  const view: AdmissionView = Object.freeze({ registerVersion: 38, debateShapePolicy: POLICY_ON, engineVersionPolicy: engineVersionPolicyStartValues(),
    modelScorecardInForce: false });
  const api = buildApi({
    application: fixtureApplication(), sessions: testSessionApplication([identity]), allowedOrigin: TEST_APP_ORIGIN, askRoom,
    admissionView: async () => view
  });
  try {
    const response = await api.inject({ method: "GET", url, headers: testSessionHeaders(identity) });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body) as Record<string, unknown>;
    expect(AskRoomResponseSchema.safeParse(body).success).toBe(true);
    return body;
  } finally {
    await api.close();
  }
}

const FITS = Object.freeze({ room: "FITS" as const, scope: null, resetsAt: null, waitingRunRef: null, planId: null });
const ROOM_URL = "/v1/asks/room?plan_tier=premium&composition_budget_tier=low&depth=1";

describe("GET /v1/asks/room carries the typical shares", () => {
  it("a new question's own, and one per path count inside its start step, in the contract's words", async () => {
    const body = await readBody(ROOM_URL, (question) => Object.freeze({ ...FITS, startSharePercent: 10,
      startShareByPaths: Array.from({ length: question.start!.maxPaths }, () => 4),
      startTypicalShare: paid(5), startTypicalShareByPaths: Array.from({ length: question.start!.maxPaths }, (_, index) => paid(index + 1)) }));
    expect(body.start_typical_share).toEqual({ month_permille: 13, month_high_permille: 20, day_permille: 125, day_high_permille: 200 });
    expect((body.start_step as Record<string, unknown>).typical_share_by_paths).toEqual([1, 2, 3, 4, 5, 6, 7].map((paths) => typicalShareBody(paid(paths))));
    expect(body.start_share_percent).toBe(10);
  });

  it("a dig's own, and one per path count beside its share per path count; Free's names no day", async () => {
    const body = await readBody(`${ROOM_URL}&dig_parent=${DIG_PARENT}&dig_mode=quick&dig_picks=2`, () => Object.freeze({ ...FITS,
      digSharePercent: 10, digShareByPaths: [5, 10, 15], digTypicalShare: free(2), digTypicalShareByPaths: [1, 2, 3].map(free) }));
    expect(body.dig_typical_share).toEqual({ month_permille: 5, month_high_permille: 8 });
    expect(body.dig_typical_share_by_paths).toEqual([1, 2, 3].map((paths) => typicalShareBody(free(paths))));
    expect(body).not.toHaveProperty("start_typical_share");
  });

  it("none when the room gives none: today's body", async () => {
    const body = await readBody(ROOM_URL, () => Object.freeze({ ...FITS, startSharePercent: 10 }));
    for (const key of ["start_typical_share", "dig_typical_share", "dig_typical_share_by_paths"]) expect(body).not.toHaveProperty(key);
    expect(body.start_step).not.toHaveProperty("typical_share_by_paths");
  });

  it("the contract keeps a typical share whole: a high below its typical one, a day without its high, a dig's beside a question's", () => {
    expect(TypicalShareSchema.safeParse({ month_permille: 5, month_high_permille: 4 }).success).toBe(false);
    expect(TypicalShareSchema.safeParse({ month_permille: 5, month_high_permille: 6, day_permille: 9 }).success).toBe(false);
    expect(TypicalShareSchema.safeParse({ month_permille: 5, month_high_permille: 6, day_permille: 9, day_high_permille: 8 }).success).toBe(false);
    expect(TypicalShareSchema.safeParse({ month_permille: 1001, month_high_permille: 1001 }).success).toBe(false);
    const fits = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: null };
    const share = { month_permille: 5, month_high_permille: 6 };
    expect(AskRoomResponseSchema.safeParse({ ...fits, start_typical_share: share, dig_typical_share: share }).success).toBe(false);
    expect(AskRoomResponseSchema.safeParse({ ...fits, start_typical_share: share, dig_share_percent: 10 }).success).toBe(false);
    expect(AskRoomResponseSchema.safeParse({ ...fits, dig_typical_share: share, start_share_percent: 10 }).success).toBe(false);
    expect(AskRoomResponseSchema.safeParse({ ...fits, dig_typical_share: share, dig_share_percent: 10 }).success).toBe(true);
  });
});

describe("GET /v1/asks/room carries how long a debate usually takes (finding 22, design C)", () => {
  it("one entry per path count inside the start step, in whole minutes; a width not measured is null", async () => {
    const body = await readBody(ROOM_URL, (question) => Object.freeze({ ...FITS,
      startReadyByPaths: Array.from({ length: question.start!.maxPaths }, (_, index) => index === 0 ? null
        : { lowMinutes: index + 1, highMinutes: 2 * (index + 1), measuredRuns: 5 }) }));
    expect((body.start_step as Record<string, unknown>).ready_minutes_by_paths)
      .toEqual([null, ...[2, 3, 4, 5, 6, 7].map((paths) => ({ low: paths, high: 2 * paths }))]);
  });

  it("none when the room gives none", async () => {
    const body = await readBody(ROOM_URL, () => Object.freeze({ ...FITS }));
    expect(body.start_step).not.toHaveProperty("ready_minutes_by_paths");
  });

  it("the contract keeps the minutes whole: a high below its low, a minute of 0 or past six hours, one entry too few", () => {
    expect(ReadyMinutesSchema.safeParse({ low: 4, high: 3 }).success).toBe(false);
    expect(ReadyMinutesSchema.safeParse({ low: 0, high: 3 }).success).toBe(false);
    expect(ReadyMinutesSchema.safeParse({ low: 4, high: 361 }).success).toBe(false);
    expect(ReadyMinutesSchema.safeParse({ low: 4, high: 7 }).success).toBe(true);
    const widths = { options: [1, 3], default: 3 };
    expect(StartStepRoomSchema.safeParse({ lists: "ON", widths, ready_minutes_by_paths: [null, { low: 2, high: 4 }] }).success).toBe(false);
    expect(StartStepRoomSchema.safeParse({ lists: "ON", widths, ready_minutes_by_paths: [null, { low: 2, high: 4 }, { low: 3, high: 6 }] }).success).toBe(true);
  });
});
