/**
 * The room on the expected figure (apps/api/src/ask-room.ts, apps/api/src/expected-room.ts): where a settings version's expected
 * estimator answers for a question, the room measures it with the figure's HIGH member (CLOSE, "should fit / may pause", the shares
 * of today and the hold), shows its typical, low and high members as the typical shares, and hands the locked decision the same
 * figure, so the ask holds and stores what the read showed. Every figure is made up.
 */
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import {
  RecentChargesExpectedEstimator, RecentRunsCostEstimator, type CallCharge, type ExpectedFigure, type PersonWindow, type ProviderTargetPrice, type RunSettingsClass,
  type WebRolePrices
} from "@debateai/budget";
import { debateShapePolicyStartValues, engineVersionPolicyStartValues, webSitesOf, withEndGamePolicy } from "@debateai/register";
import {
  AskRoom, expectedQuestionOf, expectedShareOf, ownPathsOf, storedExpectedShareOf, type AskRoomOptions, type AskRoomSpend, type ExpectedQuestion,
  type ExpectedRoomEstimator, type RoomDecisionContext, type RoomQuestion
} from "../../apps/api/src/ask-room.js";
import type { WaitingRun } from "@debateai/db";
import { RunQuotaExpectedSchema } from "@debateai/contract";
import { expectedChoicesOfAsk } from "../../apps/api/src/index.js";
import { expectedPlanOf, expectedRoomEstimatorOf, expectedWebSitesOf } from "../../apps/api/src/expected-room.js";

const NOW = new Date("2026-12-09T12:00:00.000Z");
const OWNER = "7e1f6c1a-3b9d-4d5e-8f00-000000000243";
const DIG_PARENT = "3c0a3c1e-5c0e-4c4e-8a38-000000000243";
/** A made-up day of 1 000 000 and month of 10 000 000 micro-units, the month keeping 1 000 000 of reserve inside it. */
const PAID_DAY: PersonWindow = Object.freeze({ scope: "PERSON_DAY", limitMicros: 1_000_000, periodStart: new Date("2026-12-09T00:00:00.000Z"),
  resetsAt: new Date("2026-12-10T00:00:00.000Z"), finishBasisPoints: 10_000, closeBasisPoints: 9_500, borrows: true });
const PAID_MONTH: PersonWindow = Object.freeze({ scope: "PERSON_MONTH", limitMicros: 10_000_000, periodStart: new Date("2026-12-01T00:00:00.000Z"),
  resetsAt: new Date("2027-01-01T00:00:00.000Z"), finishBasisPoints: 10_000, closeBasisPoints: 9_500, keepsReserveMicros: 1_000_000 });

const SHAPE = Object.freeze({ plan: "plus" as const, depthMode: "adaptive" as const, scrutiny: "standard" as const, answerLength: "standard" as const });
const PLUS_CLASS: RunSettingsClass = Object.freeze({ planTier: "premium", compositionBudgetTier: "low", makerCount: 4, depth: 1,
  shape: Object.freeze({ ...SHAPE, paths: 3 }) });
const ACCESS = Object.freeze({ ownerRef: OWNER, legacyAskerId: null });
const READ: RoomQuestion = Object.freeze({ access: ACCESS, settingsClass: PLUS_CLASS, start: Object.freeze({ maxPaths: 5, web: "QUICK" as const }) });
const { shape: _noShape, ...PLUS_DIG_CLASS } = PLUS_CLASS;
const DIG_READ: RoomQuestion = Object.freeze({ access: ACCESS, settingsClass: Object.freeze({ ...PLUS_DIG_CLASS, shape: Object.freeze({ ...SHAPE }) }),
  dig: Object.freeze({ parentRunId: DIG_PARENT, mode: "quick" as const, picks: 2, paths: Object.freeze({ maxPaths: 3, web: "QUICK" as const }) }) });

type StoredExpected = Parameters<NonNullable<AskRoomSpend["recordExpectedFigure"]>>[1];

/** Made-up expected figure: 22 000 typical, 11 000 low, 44 000 high per path, FIRST below 4 paths; MEASURED from 4. */
function figureFor(question: ExpectedQuestion): ExpectedFigure {
  const paths = question.paths;
  return Object.freeze({ typicalMicros: paths * 22_000, lowMicros: paths * 11_000, highMicros: paths * 44_000,
    basis: paths >= 4 ? "MEASURED" as const : "FIRST" as const, measuredRuns: paths >= 4 ? 6 : 0 });
}

function expectedEstimator(asked: ExpectedQuestion[] = []): ExpectedRoomEstimator {
  return { expected: async (question) => { asked.push(question); return figureFor(question); } };
}

function lockPool(): Pool {
  const client = { query: vi.fn(async () => ({ rows: [], rowCount: 0 })), release: vi.fn() };
  return { connect: vi.fn(async () => client) } as unknown as Pool;
}

/** Today's room figure, 100 000 a path, and its shares' parts: 5 000 of web per path, 2 000 of updates after a dig. */
function roomWith(input: Readonly<{ windows: readonly PersonWindow[]; spentMicros?: number; expected?: AskRoomOptions["expectedEstimatorFor"];
  openHold?: (held: number) => void; grant?: boolean; stored?: StoredExpected[]; storedHigh?: number | null; waiting?: boolean }>): AskRoom {
  return new AskRoom({
    lockPool: lockPool(),
    spend: {
      readDaySpentMicros: async () => 0, readSiteCountedHoldsMicros: async () => 0, readOwnerSpentMicros: async () => input.spentMicros ?? 0,
      readOwnerCountedHoldsMicros: async () => 0, openHold: async (_client, hold) => input.openHold?.(hold.heldMicros),
      ...(input.stored === undefined ? {} : { recordExpectedFigure: async (_client, stored) => { input.stored!.push(stored); } }),
      ...(input.storedHigh === undefined ? {} : { readExpectedHighMicros: async () => input.storedHigh! })
    },
    line: {
      siteLineBlocking: async () => false, wakeCandidates: async () => [], waitingForOwner: async () => [],
      waitingForLegacyAsker: async () => [], readWaiting: async () => null, isWaiting: async () => input.waiting === true,
      enterWait: async () => undefined, recordReason: async () => undefined, markStarted: async () => undefined
    },
    estimator: {
      estimateMicros: async (settings) => (settings.shape?.paths ?? 1) * 100_000,
      pathsWebPartMicros: (web) => web.paths * 5_000,
      digWebPartMicros: (web) => web.digPicks * 5_000,
      digUpdatesPartMicros: () => 2_000
    },
    ...(input.expected === undefined ? {} : { expectedEstimatorFor: input.expected }),
    personAllowance: { read: async () => input.windows },
    entitlements: null,
    ...(input.grant === true ? { funding: {
      resolveAskFunding: async () => { throw new Error("not asked"); },
      readGrant: async () => ({ expiresAt: new Date("2026-12-20T00:00:00.000Z") }) as never,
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

describe("the room read on the expected figure", () => {
  it("the typical shares are the figure's, with its low member and its basis; the per-width shares its high member", async () => {
    const asked: ExpectedQuestion[] = [];
    const answer = await roomWith({ windows: [PAID_DAY, PAID_MONTH], expected: async () => expectedEstimator(asked) }).readRoom(READ);
    // 3 paths: 66 000 typical, 33 000 low and 132 000 high of a 10 000 000 month and a 1 000 000 day, in tenths of a percent.
    expect(answer.startTypicalShare).toEqual({ monthPermille: 7, monthHighPermille: 13, monthLowPermille: 3, dayPermille: 66,
      dayHighPermille: 132, dayLowPermille: 33, basis: "FIRST" });
    expect(answer.startTypicalShareByPaths?.map((share) => share.basis)).toEqual(["FIRST", "FIRST", "FIRST", "MEASURED", "MEASURED"]);
    // Each width's high member as a whole share of today: 44 000 a path of 1 000 000.
    expect(answer.startShareByPaths).toEqual([4, 9, 13, 18, 22]);
    // The question's own share of today, in steps of 5: its high member, 132 000, with nothing added on top.
    expect(answer.startSharePercent).toBe(15);
    expect(asked[0]).toEqual({ settingsClass: PLUS_CLASS, paths: 3, web: "QUICK", origin: "START", pathsSource: "MENU", digLevel: 1 });
  });

  it("'should fit / may pause' and CLOSE read the high member, not today's figure", async () => {
    // The month's limit less its reserve is 9 000 000, its close edge 95 hundredths of it (8 550 000): both reads are CLOSE.
    // 8 880 000 used: 132 000 more (the high member) and 300 000 more (today's figure) both pass 9 000 000.
    const full = { windows: [PAID_MONTH], spentMicros: 8_880_000 } as const;
    expect(await roomWith(full).readRoom(READ)).toMatchObject({ room: "CLOSE", scope: "PERSON_MONTH", monthFit: "MAY_PAUSE" });
    expect(await roomWith({ ...full, expected: async () => expectedEstimator() }).readRoom(READ)).toMatchObject({ room: "CLOSE", monthFit: "MAY_PAUSE" });
    // 8 800 000 used: the high member fits (8 932 000), where today's figure would not (9 100 000).
    const close = { windows: [PAID_MONTH], spentMicros: 8_800_000 } as const;
    expect(await roomWith(close).readRoom(READ)).toMatchObject({ room: "CLOSE", monthFit: "MAY_PAUSE" });
    expect(await roomWith({ ...close, expected: async () => expectedEstimator() }).readRoom(READ)).toMatchObject({ room: "CLOSE", monthFit: "FITS" });
  });

  it("a dig: its picks' width, a dig's origin and the dig's web depth; nothing added on top of its high member", async () => {
    const asked: ExpectedQuestion[] = [];
    const answer = await roomWith({ windows: [PAID_DAY, PAID_MONTH], expected: async () => expectedEstimator(asked) }).readRoom(DIG_READ);
    expect(asked[0]).toMatchObject({ paths: 2, web: "QUICK", origin: "DIG", pathsSource: "DIG_PICKS" });
    expect(answer.digTypicalShare?.monthPermille).toBe(4);
    expect(answer.digShareByPaths).toEqual([4, 9, 13]);
    // 88 000 of 1 000 000 in steps of 5.
    expect(answer.digSharePercent).toBe(10);
  });

  it("today's members exactly where the estimator answers nothing, cannot be had, or fails", async () => {
    const before = await roomWith({ windows: [PAID_DAY, PAID_MONTH] }).readRoom(READ);
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (const expected of [
        async () => null,
        async () => ({ expected: async () => null }),
        async () => ({ expected: async () => { throw new TypeError("EXPECTED_ESTIMATE_SAMPLE_UNREPRESENTABLE"); } })
      ] satisfies Array<NonNullable<AskRoomOptions["expectedEstimatorFor"]>>) {
        expect(await roomWith({ windows: [PAID_DAY, PAID_MONTH], expected }).readRoom(READ)).toEqual(before);
      }
      expect(said).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(said.mock.calls[0]![0]))).toEqual({ kind: "DEBATEAI_EXPECTED_FIGURE", code: "EXPECTED_FIGURE_UNAVAILABLE",
        cause: "EXPECTED_ESTIMATE_SAMPLE_UNREPRESENTABLE" });
    } finally {
      said.mockRestore();
    }
  });

  it("a team-funded person is shown no share", async () => {
    const answer = await roomWith({ windows: [PAID_DAY, PAID_MONTH], expected: async () => expectedEstimator(), grant: true }).readRoom(READ);
    for (const key of ["startTypicalShare", "startTypicalShareByPaths", "startSharePercent", "startShareByPaths", "monthFit"]) {
      expect(answer).not.toHaveProperty(key);
    }
  });
});

describe("the room read on how long a debate usually takes (finding 22, design C)", () => {
  /** Made-up minutes: 2 to 4 a path from 2 paths; one path not measured yet. */
  const timed = (asked: ExpectedQuestion[] = []): ExpectedRoomEstimator => ({
    ...expectedEstimator(),
    ready: async (question) => {
      asked.push(question);
      return question.paths < 2 ? null : { lowMinutes: question.paths * 2, highMinutes: question.paths * 4, measuredRuns: 5 };
    }
  });

  it("one entry per width up to the widest, each asked as the expected figure asks it; a width not measured is null", async () => {
    const asked: ExpectedQuestion[] = [];
    const answer = await roomWith({ windows: [PAID_DAY, PAID_MONTH], expected: async () => timed(asked) }).readRoom(READ);
    expect(answer.startReadyByPaths).toEqual([null, ...[2, 3, 4, 5].map((paths) => ({ lowMinutes: paths * 2, highMinutes: paths * 4, measuredRuns: 5 }))]);
    expect(Object.isFrozen(answer.startReadyByPaths)).toBe(true);
    expect(asked.map((question) => question.paths)).toEqual([1, 2, 3, 4, 5]);
    expect(asked[2]).toEqual({ settingsClass: PLUS_CLASS, paths: 3, web: "QUICK", origin: "START", pathsSource: "MENU", digLevel: 1 });
  });

  it("time is not money: a team-funded person is told it too", async () => {
    const answer = await roomWith({ windows: [PAID_DAY, PAID_MONTH], expected: async () => timed(), grant: true }).readRoom(READ);
    expect(answer.startReadyByPaths?.[2]).toEqual({ lowMinutes: 6, highMinutes: 12, measuredRuns: 5 });
    expect(answer).not.toHaveProperty("startTypicalShare");
  });

  it("nothing when no width is measured, the version cannot say it, a read fails, or the read is a dig's", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (const expected of [
        async () => ({ ...expectedEstimator(), ready: async () => null }),
        async () => expectedEstimator(),
        async () => null,
        async () => ({ ...expectedEstimator(), ready: async () => { throw new TypeError("EXPECTED_ESTIMATE_SAMPLE_UNREPRESENTABLE"); } })
      ] satisfies Array<NonNullable<AskRoomOptions["expectedEstimatorFor"]>>) {
        expect(await roomWith({ windows: [PAID_DAY, PAID_MONTH], expected }).readRoom(READ)).not.toHaveProperty("startReadyByPaths");
      }
      expect(said).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(said.mock.calls[0]![0]))).toEqual({ kind: "DEBATEAI_READY_MINUTES", code: "READY_MINUTES_UNAVAILABLE",
        cause: "EXPECTED_ESTIMATE_SAMPLE_UNREPRESENTABLE" });
      expect(await roomWith({ windows: [PAID_DAY, PAID_MONTH], expected: async () => timed() }).readRoom(DIG_READ)).not.toHaveProperty("startReadyByPaths");
    } finally {
      said.mockRestore();
    }
  });

  it("the room builds the minutes from the estimator it is given, the kind the expected figure measures", async () => {
    const kinds: unknown[] = [];
    const estimator = expectedRoomEstimatorOf({
      estimator: { expectedCost: async () => ({ typicalMicros: 1, lowMicros: 1, highMicros: 1, basis: "FIRST", measuredRuns: 0 }) },
      ready: { readyMinutes: async (kind) => { kinds.push(kind); return { lowMinutes: 3, highMinutes: 5, measuredRuns: 7 }; } },
      shapePolicy: debateShapePolicyStartValues(), enginePolicy: engineVersionPolicyStartValues(), previewConfig: undefined
    });
    const question = expectedQuestionOf(READ, 3)!;
    expect(await estimator.ready!(question)).toEqual({ lowMinutes: 3, highMinutes: 5, measuredRuns: 7 });
    expect(kinds).toEqual([{ planTier: "premium", panel: "plus", depth: 1, depthMode: "adaptive", scrutiny: "standard", answerLength: "standard",
      web: true, origin: "START", paths: 3 }]);
    expect(expectedRoomEstimatorOf({ estimator: { expectedCost: async () => { throw new Error("not asked"); } },
      shapePolicy: debateShapePolicyStartValues(), enginePolicy: engineVersionPolicyStartValues(), previewConfig: undefined })).not.toHaveProperty("ready");
  });
});

describe("the read and the ask agree", () => {
  it("an ask with the same choices asks the same question, and the decision holds and hands over the figure the read showed", async () => {
    const view = {};
    const choices = expectedChoicesOfAsk(view, { depth_params: { depth: 1 } }, "plus", { shape: { paths: 3, pathsSource: "MENU" } }, false);
    // This site has no search gate here, so neither the ask nor the read reads the web.
    expect(choices).toEqual({ origin: "START", web: null, pathsSource: "MENU", digLevel: 1 });
    const read: RoomQuestion = { ...READ, start: { maxPaths: 5, web: null } };
    const ask: RoomQuestion = { access: ACCESS, settingsClass: PLUS_CLASS, expected: choices };
    expect(expectedQuestionOf(ask, ownPathsOf(ask)!)).toEqual(expectedQuestionOf(read, ownPathsOf(read)!));
    const held: number[] = [];
    const room = roomWith({ windows: [PAID_DAY, PAID_MONTH], expected: async () => expectedEstimator(), openHold: (micros) => held.push(micros) });
    const shown = (await room.readRoom(read)).startTypicalShare;
    const context = await room.decide(ask, async (decided: RoomDecisionContext) => {
      await room.openStart(decided.tx, { runId: "11111111-1111-4111-8111-111111111243", access: ACCESS, heldMicros: decided.estimateMicros, now: decided.now });
      return decided;
    });
    expect(context.expected?.figure).toEqual(figureFor(expectedQuestionOf(ask, 3)!));
    expect(context.expected?.share).toEqual(shown);
    expect(context.estimateMicros).toBe(132_000);
    expect(held).toEqual([132_000]);
  });

  it("a dig's ask and a dig's read agree too", () => {
    const view = {};
    const choices = expectedChoicesOfAsk(view, { depth_params: { depth: 1 }, parent: { parent_run_id: DIG_PARENT, mode: "quick", places: [] } } as never,
      "plus", { shape: { paths: 2, pathsSource: "DIG_PICKS" } }, true, 3);
    const ask: RoomQuestion = { access: ACCESS, settingsClass: { ...PLUS_CLASS, shape: { ...SHAPE, paths: 2 } }, expected: choices };
    const read: RoomQuestion = { ...DIG_READ, dig: { ...DIG_READ.dig!, level: 3, paths: { maxPaths: 3, web: null } } };
    expect(expectedQuestionOf(ask, ownPathsOf(ask)!)).toEqual(expectedQuestionOf(read, ownPathsOf(read)!));
    expect(expectedQuestionOf(read, 2)).toMatchObject({ pathsSource: "DIG_PICKS", digLevel: 3, origin: "DIG" });
  });

  it("a dig with no pick: the read plans it as the ask runs it, one path of its own list, and both ask the same figure", async () => {
    const view = {};
    // The ask: no pick, so the run builds its own list of one path (debate-shape-ask.ts askStartShapeOf, DIG_RUN_BUILT).
    const choices = expectedChoicesOfAsk(view, { depth_params: { depth: 1 }, parent: { parent_run_id: DIG_PARENT, mode: "quick", places: [] } } as never,
      "plus", { shape: { paths: 1, pathsSource: "RUN_BUILT" } }, true, 2);
    const ask: RoomQuestion = { access: ACCESS, settingsClass: { ...PLUS_CLASS, shape: { ...SHAPE, paths: 1 } }, expected: choices };
    const read: RoomQuestion = { ...DIG_READ, dig: { ...DIG_READ.dig!, picks: null, level: 2, paths: { maxPaths: 3, web: null } } };
    const asked = expectedQuestionOf(ask, ownPathsOf(ask)!);
    expect(asked).toEqual(expectedQuestionOf(read, ownPathsOf(read)!));
    expect(asked).toMatchObject({ paths: 1, pathsSource: "RUN_BUILT", origin: "DIG", digLevel: 2 });
    // FIRST: one plan for both, with its own list's writers, merge and choose and the climb; MEASURED: one kind for both, a dig's.
    const policy = debateShapePolicyStartValues();
    const panel = ["claude-haiku-5-5", "deepseek-ai/DeepSeek-V4.1-Flash-1017"];
    const planOf = (question: RoomQuestion) => expectedPlanOf({ question: expectedQuestionOf(question, ownPathsOf(question)!)!, shapePolicy: policy,
      enginePolicy: engineVersionPolicyStartValues(), panelModels: panel });
    expect(planOf(ask)).toEqual(planOf(read));
    expect(planOf(ask)?.some((call) => call.kind === "MAP:merge")).toBe(true);
    expect(planOf(ask)?.find((call) => call.kind === "PATH_CLIMB:WRITER")?.calls).toBe(1);
    const kinds: unknown[] = [];
    const estimator = expectedRoomEstimatorOf({ estimator: { expectedCost: async ({ kind }) => { kinds.push(kind); return figureFor({ ...asked!, paths: 1 }); } },
      shapePolicy: policy, enginePolicy: engineVersionPolicyStartValues(), previewConfig: undefined });
    await estimator.expected(expectedQuestionOf(ask, 1)!);
    await estimator.expected(expectedQuestionOf(read, 1)!);
    expect(kinds[0]).toEqual(kinds[1]);
    expect(kinds[0]).toMatchObject({ origin: "DIG", paths: 1, depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" });
  });

  it("a waiting run's expected start is measured with its stored high member, as its start will hold it", async () => {
    const run = Object.freeze({ runId: "11111111-1111-4111-8111-111111111246", waitingSince: NOW, releaseKey: "legacy", ownerRef: OWNER,
      legacyAskerId: null, planTier: "premium", compositionBudgetTier: "low", depth: 1, makerCount: 4, waitsFor: "SITE", personRecheckAt: null,
      reasonAt: NOW }) as WaitingRun;
    const readHigh: string[] = [];
    let estimated = 0;
    const room = new AskRoom({
      lockPool: lockPool(),
      spend: {
        readDaySpentMicros: async () => 0, readSiteCountedHoldsMicros: async () => 0, readOwnerSpentMicros: async () => 8_900_000,
        readOwnerCountedHoldsMicros: async () => 0, openHold: async () => undefined,
        readExpectedHighMicros: async (_client, runId) => { readHigh.push(runId); return 50_000; }
      },
      line: {
        siteLineBlocking: async () => false, wakeCandidates: async () => [], waitingForOwner: async () => [],
        waitingForLegacyAsker: async () => [], readWaiting: async () => run, isWaiting: async () => true,
        enterWait: async () => undefined, recordReason: async () => undefined, markStarted: async () => undefined
      },
      // The stored figure is the one measured: today's estimator is not asked.
      estimator: { estimateMicros: async () => { estimated += 1; return 200_000; } },
      personAllowance: { read: async () => [PAID_MONTH] },
      entitlements: null,
      dailyCeilingMicros: 1_000_000_000, closeBasisPoints: 9_500, waitingLinePerPerson: 1, clock: () => NOW
    });
    expect(await room.expectedStart(run.runId)).not.toBeNull();
    expect(readHigh).toEqual([run.runId]);
    expect(estimated).toBe(0);
  });

  it("what is stored is what the decision returned: the figure and the shares as shown, answered back as stored; nothing without a store", async () => {
    const stored: StoredExpected[] = [];
    const room = roomWith({ windows: [PAID_DAY, PAID_MONTH], expected: async () => expectedEstimator(), stored });
    const runId = "11111111-1111-4111-8111-111111111244";
    let answered: unknown;
    const context = await room.decide(READ, async (decided: RoomDecisionContext) => {
      answered = await room.recordExpected(decided.tx, runId, decided.expected!);
      return decided;
    });
    expect(stored).toEqual([{ runId, figure: context.expected!.figure, share: storedExpectedShareOf(context.expected!.share!) }]);
    expect(stored[0]!.share).toEqual({ monthPermille: 7, monthLowPermille: 3, monthHighPermille: 13, day: { permille: 66, lowPermille: 33, highPermille: 132 } });
    // The ask answers the stored figure as the person reads it back: the basis and the month's shares, never an amount.
    expect(answered).toEqual({ basis: context.expected!.figure.basis, month_permille: 7, month_low_permille: 3, month_high_permille: 13 });
    expect(RunQuotaExpectedSchema.parse(answered)).toEqual(answered);
    // A team-funded person is shown none: stored with no shares, and none answered.
    const funded = await room.decide(READ, async (decided: RoomDecisionContext) =>
      room.recordExpected(decided.tx, runId, { figure: decided.expected!.figure, share: null }));
    expect(funded).toBeNull();
    // Without a store (a spend that cannot write it), nothing happens and nothing is answered.
    const bare = roomWith({ windows: [PAID_DAY, PAID_MONTH], expected: async () => expectedEstimator() });
    expect(await bare.decide(READ, async (decided) => bare.recordExpected(decided.tx, runId, decided.expected!))).toBeNull();
  });

  it("a waiting run starts holding its stored high member; one asked before the step holds today's figure", async () => {
    const run: WaitingRun = Object.freeze({ runId: "11111111-1111-4111-8111-111111111245", waitingSince: NOW, releaseKey: "legacy", ownerRef: OWNER,
      legacyAskerId: null, planTier: "premium", compositionBudgetTier: "low", depth: 1, makerCount: 4, waitsFor: "SITE", personRecheckAt: null,
      reasonAt: NOW }) as WaitingRun;
    for (const [storedHigh, held] of [[77_000, 77_000], [null, 100_000]] as const) {
      const holds: number[] = [];
      const room = roomWith({ windows: [PAID_DAY, PAID_MONTH], storedHigh, waiting: true, openHold: (micros) => holds.push(micros) });
      const started = await room.startWaiting(run, async () => "queued");
      expect(started).toMatchObject({ kind: "STARTED", runId: run.runId });
      expect(holds).toEqual([held]);
    }
  });

  it("the share stored is the share shown: of the whole month and day, as the read shows it", () => {
    const figure = figureFor(expectedQuestionOf(READ, 3)!);
    expect(expectedShareOf(figure, { monthMicros: 10_000_000, dayMicros: null })).toEqual({ monthPermille: 7, monthHighPermille: 13,
      monthLowPermille: 3, basis: "FIRST" });
  });
});

describe("a version's plan for the room", () => {
  const policy = debateShapePolicyStartValues();

  it("a path debate on a panel of two makers or more is planned; one maker or no shape row is not", () => {
    const question = expectedQuestionOf(READ, 3)!;
    const panel = ["claude-haiku-5-5", "deepseek-ai/DeepSeek-V4.1-Flash-1017"];
    const plan = expectedPlanOf({ question: { ...question, web: null }, shapePolicy: policy, enginePolicy: engineVersionPolicyStartValues(), panelModels: panel });
    expect(plan?.find((call) => call.kind === "JUDGE:root")).toEqual({ kind: "JUDGE:root", calls: 3, models: panel });
    expect(plan?.some((call) => call.kind.startsWith("WEB"))).toBe(false);
    const withWeb = expectedPlanOf({ question, shapePolicy: policy, enginePolicy: engineVersionPolicyStartValues(), panelModels: panel });
    expect(withWeb?.some((call) => call.kind === "WEB_SEARCH")).toBe(true);
    expect(expectedPlanOf({ question, shapePolicy: null, enginePolicy: engineVersionPolicyStartValues(), panelModels: panel })).toBeNull();
    expect(expectedPlanOf({ question, shapePolicy: policy, enginePolicy: engineVersionPolicyStartValues(), panelModels: ["claude-haiku-5-5"] })).toBeNull();
  });

  // The engine row's comparing judges and look-ups, planned as admission mints them on the receipt: the judges are the row's count
  // capped by the panel's makers (engineSettingsOf), the look-ups the row's cap on Free and max(cap, paths) on a paid plan
  // (pathRunInvestigations; investigationSitesOf on the receipt), none with a cap of 0.
  const ENGINE = engineVersionPolicyStartValues();
  const callsOf = (plan: ReturnType<typeof expectedPlanOf>, kind: string) => plan?.find((call) => call.kind === kind)?.calls ?? 0;
  const questionAt = (plan: "free" | "plus", paths: number) => {
    const question = expectedQuestionOf(READ, 3)!;
    return { ...question, paths, web: null,
      settingsClass: { ...question.settingsClass, shape: { ...question.settingsClass.shape, plan, paths } } };
  };
  /** Distinct made-up models: one not on the reviewed rows counts as its own maker. */
  const makers = (count: number) => Array.from({ length: count }, (_, index) => `made-up-model-${String(index + 1)}`);

  it("plans the row's comparing judges, never more than the panel's makers", () => {
    expect(ENGINE.judges.count).toBe(3);
    for (const [count, judges] of [[2, 2], [3, 3], [4, 3]] as const) {
      const plan = expectedPlanOf({ question: questionAt("plus", 3), shapePolicy: policy, enginePolicy: ENGINE, panelModels: makers(count) });
      expect(plan?.find((call) => call.kind === "VERDICT:judge"), String(count)).toEqual({ kind: "VERDICT:judge", calls: judges,
        models: makers(count) });
    }
  });

  it("plans the row's look-ups: its cap on Free, at least one a path on a paid plan, none with a cap of 0", () => {
    expect(ENGINE.investigate.maxPerDebate).toBe(2);
    const plan = (question: ReturnType<typeof questionAt>, engine = ENGINE) =>
      expectedPlanOf({ question, shapePolicy: policy, enginePolicy: engine, panelModels: makers(3) });
    // Free keeps the row's cap, whatever its paths.
    expect(callsOf(plan(questionAt("free", 3)), "VERDICT:investigate")).toBe(2);
    expect(callsOf(plan(questionAt("free", 1)), "VERDICT:investigate")).toBe(2);
    // A paid plan: max(cap, paths).
    expect(callsOf(plan(questionAt("plus", 3)), "VERDICT:investigate")).toBe(3);
    expect(callsOf(plan(questionAt("plus", 5)), "VERDICT:investigate")).toBe(5);
    expect(callsOf(plan(questionAt("plus", 1)), "VERDICT:investigate")).toBe(2);
    // A row with no look-ups plans none on either plan.
    const noLookUps = { ...ENGINE, investigate: { maxPerDebate: 0 } };
    expect(plan(questionAt("plus", 5), noLookUps)?.some((call) => call.kind === "VERDICT:investigate")).toBe(false);
    expect(plan(questionAt("free", 3), noLookUps)?.some((call) => call.kind === "VERDICT:investigate")).toBe(false);
  });
});

/**
 * The end game, stage 1 (Task 6): the figure before Start of a question that asks for a thing counts the answer calls its end game adds:
 * on Free one possible repair, in the high figure only; on a paid plan the attackers, one repair and one check of it.
 */
describe("a question that asks for a thing plans its end game", () => {
  const policy = withEndGamePolicy(debateShapePolicyStartValues());
  const HAIKU = "claude-haiku-5-5";
  const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
  const FOUR = [HAIKU, DEEPSEEK, "zai-org/GLM-5.3-Flash", "XiaomiMiMo/MiMo-V2.6-Pro"];
  const planOf = (asked: Readonly<{ plan: "free" | "plus" | "pro"; wantsThing?: boolean; panel?: readonly string[]; policy?: typeof policy }>) => {
    const read: RoomQuestion = { ...READ, settingsClass: { ...PLUS_CLASS, shape: { ...SHAPE, plan: asked.plan, paths: 3 } },
      start: { maxPaths: 5, web: null, ...(asked.wantsThing === true ? { result: true as const } : {}) } };
    return expectedPlanOf({ question: expectedQuestionOf(read, 3)!, shapePolicy: asked.policy ?? policy, enginePolicy: engineVersionPolicyStartValues(),
      panelModels: asked.panel ?? FOUR });
  };
  const ANSWER = ["COMPOSER:SYNTHESIZER", "POST_COMPOSE_R9:EVALUATOR", "ENDGAME:ATTACK"];
  const calls = (asked: Parameters<typeof planOf>[0]) => ({ answer: planOf(asked)!.filter((call) => ANSWER.includes(call.kind))
    .filter((call) => call.possible !== true).reduce((sum, call) => sum + call.calls, 0) });
  const attack = (asked: Parameters<typeof planOf>[0]) => planOf(asked)!.find((call) => call.kind === "ENDGAME:ATTACK");

  it("Plus adds 4 answer calls, Pro 5, Free none but its possible repair", () => {
    expect(calls({ plan: "plus", wantsThing: true }).answer - calls({ plan: "plus" }).answer).toBe(4);
    expect(calls({ plan: "pro", wantsThing: true }).answer - calls({ plan: "pro" }).answer).toBe(5);
    expect(calls({ plan: "free", wantsThing: true }).answer).toBe(calls({ plan: "free" }).answer);
    const free = planOf({ plan: "free", wantsThing: true })!;
    expect(free.filter((call) => call.possible !== true)).toEqual(planOf({ plan: "free" }));
    expect(free.filter((call) => call.possible === true).map((call) => [call.kind, call.calls])).toEqual([["COMPOSER:SYNTHESIZER", 1], ["PATH_OUTCOME:WRITER", 3]]);
    // A path's text that code may send back once: on a paid plan the one call that is only possible.
    for (const plan of ["plus", "pro"] as const) {
      expect(planOf({ plan, wantsThing: true })!.filter((call) => call.possible === true).map((call) => [call.kind, call.calls])).toEqual([["PATH_OUTCOME:WRITER", 3]]);
    }
  });

  it("the attackers are priced on the panel's AIs of companies other than the writer's, never more than those companies", () => {
    expect(attack({ plan: "pro", wantsThing: true })).toMatchObject({ calls: 3, models: FOUR.slice(1) });
    expect(attack({ plan: "pro", wantsThing: true, panel: FOUR.slice(0, 2) })).toMatchObject({ calls: 1, models: [DEEPSEEK] });
    // A panel without the writer's fixed seat: which AI writes is not known, so each may attack.
    expect(attack({ plan: "plus", wantsThing: true, panel: FOUR.slice(1) })).toMatchObject({ calls: 2, models: FOUR.slice(1) });
  });

  it("a version that writes no end game plans nothing more for a thing", () => {
    const before = debateShapePolicyStartValues();
    expect(planOf({ plan: "pro", wantsThing: true, policy: before })).toEqual(planOf({ plan: "pro", policy: before }));
  });

  it("one company: the figure exists, the attackers priced on that company's models, each model once", () => {
    const TWO = [DEEPSEEK, "deepseek-ai/DeepSeek-V4.1-Flash"];
    expect(attack({ plan: "pro", wantsThing: true, panel: TWO })).toMatchObject({ calls: 2, models: TWO });
    expect(attack({ plan: "plus", wantsThing: true, panel: [HAIKU] })).toMatchObject({ calls: 1, models: [HAIKU] });
    expect(calls({ plan: "plus", wantsThing: true, panel: [HAIKU] }).answer).toBe(2 + 1 + 2);
    // Its arguing and its answer are planned too, with no grader: no company grades its own AI's work.
    const plan = planOf({ plan: "plus", wantsThing: true, panel: [HAIKU] })!;
    expect(plan.find((call) => call.kind === "JUDGE:root")).toMatchObject({ calls: 3, models: [HAIKU] });
    expect(plan.some((call) => call.kind === "PANEL")).toBe(false);
    expect(planOf({ plan: "free", wantsThing: true, panel: [HAIKU] })).not.toBeNull();
    // A question that asks for a judgement keeps today's figures, and so does a version that writes no end game.
    expect(planOf({ plan: "plus", panel: [HAIKU] })).toBeNull();
    expect(planOf({ plan: "plus", wantsThing: true, panel: [HAIKU], policy: debateShapePolicyStartValues() })).toBeNull();
  });
});

/**
 * The end game, stage 2, Task 35a: a thorough first debate that writes an answer holds half of its extra rounds, so their calls leave the figure,
 * by the same facts as the run's mark (start-paths-at-ask.ts `heldRoundsAskContractMember`).
 */
describe("the end game, stage 2, Task 35a: the plan before Start leaves the held rounds out where the run will be marked", () => {
  const writes = withEndGamePolicy(debateShapePolicyStartValues());
  const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
  const FOUR = ["claude-haiku-5-5", DEEPSEEK, "zai-org/GLM-5.3-Flash", "XiaomiMiMo/MiMo-V2.6-Pro"];
  type Asked = Readonly<{ thing?: true; quick?: true; free?: true; dig?: true; panel?: readonly string[]; policy?: typeof writes }>;
  const countsOf = (asked: Asked) => {
    const settingsClass: RunSettingsClass = asked.free === true ? { ...PLUS_CLASS, planTier: "free", shape: { ...SHAPE, plan: "free", paths: 3 } }
      : asked.quick === true ? PLUS_CLASS : { ...PLUS_CLASS, depth: 2, shape: { ...SHAPE, scrutiny: "deep", paths: 3 } };
    const read: RoomQuestion = asked.dig === true
      ? { access: ACCESS, settingsClass, dig: { parentRunId: DIG_PARENT, mode: "thorough", picks: 3, rootResult: true, paths: { maxPaths: 3, web: null } } }
      : { access: ACCESS, settingsClass, start: { maxPaths: 5, web: null, ...(asked.thing === true ? { result: true as const } : {}) } };
    const plan = expectedPlanOf({ question: expectedQuestionOf(read, 3)!, shapePolicy: asked.policy ?? writes, enginePolicy: engineVersionPolicyStartValues(), panelModels: asked.panel ?? FOUR })!;
    return ["JUDGE:points", "PANEL", "JUDGE:review", "LEFTOVER:ATTACK", "LEFTOVER:REPLY"].map((kind) => plan.filter((call) => call.kind === kind).reduce((sum, call) => sum + call.calls, 0));
  };

  it("a thorough debate that asks for a thing: 12 points, their scores and their reviews fewer, 6 leftovers in two calls each", () => {
    const [points, scores, reviews] = countsOf({});
    expect(countsOf({ thing: true })).toEqual([points! - 12, scores! - 36, reviews! - 12, 6, 6]);
  });

  it("a judgement, a dig, the owner's switch off, a quick look and Free: every call as before", () => {
    const whole = countsOf({});
    expect(whole.slice(3)).toEqual([0, 0]);
    expect(countsOf({ thing: true, policy: { ...writes, endGame: false } })).toEqual(whole);
    expect(countsOf({ dig: true }).slice(3)).toEqual([0, 0]);
    expect(countsOf({ thing: true, quick: true })).toEqual(countsOf({ quick: true }));
    expect(countsOf({ thing: true, free: true })).toEqual(countsOf({ free: true }));
  });

  it("one model alone is priced for every round, as it argues them; two models of one company for the rounds they keep", () => {
    const one = countsOf({ thing: true, panel: [DEEPSEEK] });
    const two = countsOf({ thing: true, panel: [DEEPSEEK, "deepseek-ai/DeepSeek-V4.1-Flash"] });
    expect(one.slice(3)).toEqual([0, 0]);
    expect(countsOf({ thing: true, panel: [DEEPSEEK, DEEPSEEK] })).toEqual(one);
    expect(two).toEqual([one[0]! - 12, 0, one[2]! - 12, 6, 6]);
  });
});

describe("the end game, stage 1, Task 11: a dig of a debate that has an end game plans the whole answer written again", () => {
  const policy = withEndGamePolicy(debateShapePolicyStartValues());
  const panel = ["claude-haiku-5-5", "deepseek-ai/DeepSeek-V4.1-Flash-1017"];
  const planOf = (question: RoomQuestion, shapePolicy = policy) => expectedPlanOf({ question: expectedQuestionOf(question, ownPathsOf(question)!)!, shapePolicy,
    enginePolicy: engineVersionPolicyStartValues(), panelModels: panel });
  const rebuilds = (question: RoomQuestion) => planOf(question)?.filter((call) => call.endGame === true) ?? [];
  const REPAIR = [{ kind: "ANSWER_UPDATE:ANSWER", calls: 1, models: [], endGame: true }, { kind: "ANSWER_UPDATE:ANSWER_CHECK", calls: 1, models: [], endGame: true }];
  /** Stage 2: the dug path's text may be sent back once. */
  const SEND_BACK = { kind: "PATH_REWRITE:WRITER", calls: 1, models: [], endGame: true, possible: true };
  const digAsk = (rootResult?: true): RoomQuestion => ({ access: ACCESS, settingsClass: { ...PLUS_CLASS, shape: { ...SHAPE, paths: 2 } },
    expected: expectedChoicesOfAsk({}, { depth_params: { depth: 1 }, parent: { parent_run_id: DIG_PARENT, mode: "quick", places: [] } } as never,
      "plus", { shape: { paths: 2, pathsSource: "DIG_PICKS" } }, true, 2, rootResult) });
  const digRead = (rootResult?: true): RoomQuestion => ({ ...DIG_READ, dig: { ...DIG_READ.dig!, level: 2, paths: { maxPaths: 3, web: null },
    ...(rootResult === undefined ? {} : { rootResult }) } });

  it("the ask and the read of such a dig plan one repair of it, one check of the repair and one possible send-back, and agree", () => {
    expect(rebuilds(digAsk(true))).toEqual([...REPAIR, SEND_BACK]);
    expect(rebuilds(digRead(true))).toEqual([...REPAIR, SEND_BACK]);
    expect(planOf(digAsk(true))).toEqual(planOf(digRead(true)));
    expect(expectedQuestionOf(digAsk(true), 2)).toMatchObject({ origin: "DIG", rootResult: true });
  });

  it("a dig of a debate without an end game plans exactly what it plans today, and its question carries no mark", () => {
    const today = planOf(digAsk());
    expect(rebuilds(digAsk())).toEqual([]);
    expect(JSON.stringify(planOf(digRead()))).toBe(JSON.stringify(today));
    // On a version that writes no end game the dig works for none, so its path is never sent back; the answer it updates is still written whole.
    expect(planOf(digAsk(true), debateShapePolicyStartValues())).toEqual(planOf(digAsk(true))!.filter((call) => call.possible !== true));
    // The plan of a dig with the mark is today's plus those three calls, nothing else.
    expect(planOf(digAsk(true))!.filter((call) => call.endGame !== true)).toEqual(today);
    expect(expectedQuestionOf(digAsk(), 2)).not.toHaveProperty("rootResult");
    expect(expectedChoicesOfAsk({}, { depth_params: { depth: 1 }, parent: { parent_run_id: DIG_PARENT, mode: "quick", places: [] } } as never,
      "plus", { shape: { paths: 2, pathsSource: "DIG_PICKS" } }, true, 2)).not.toHaveProperty("rootResult");
  });

  it("a first question never sets it, whatever it is handed", () => {
    const choices = expectedChoicesOfAsk({}, { depth_params: { depth: 1 } }, "plus", { shape: { paths: 3, pathsSource: "MENU" } }, false, undefined, true);
    expect(choices).not.toHaveProperty("rootResult");
    const start: RoomQuestion = { access: ACCESS, settingsClass: PLUS_CLASS, expected: { ...choices, rootResult: true } };
    expect(expectedQuestionOf(start, 3)).not.toHaveProperty("rootResult");
    expect(planOf(start)?.some((call) => call.kind.startsWith("ANSWER_UPDATE:"))).toBe(false);
  });
});

/**
 * The end game, stage 2, Task 28b: the expected figure counts the web part of the debate that will run, so it asks the two facts the run's mark
 * asks (an end game, a web part). The planned calls do not move: a pack is read inside calls that are planned already, and each call is
 * priced by what finished debates were charged for one like it.
 */
describe("the end game, stage 2, Task 28b: the expected figure's web part reads a path's own examples where the run will", () => {
  const writes = withEndGamePolicy(debateShapePolicyStartValues());
  const off = { ...writes, endGame: false } as typeof writes;
  const none = debateShapePolicyStartValues();
  const start = (web: "QUICK" | "THOROUGH" | null, thing: boolean) => expectedQuestionOf({ ...READ, start: { maxPaths: 5, web, ...(thing ? { result: true as const } : {}) } }, 3)!;
  const dig = (rootResult: boolean) => expectedQuestionOf({ ...DIG_READ, dig: { ...DIG_READ.dig!, ...(rootResult ? { rootResult: true as const } : {}) } }, 2)!;
  const PATHS_3 = { kind: "PATHS", depth: "QUICK", paths: 3, origin: "START" } as const;
  const DIG_2 = { kind: "PATHS", depth: "QUICK", paths: 2, origin: "DIG" } as const;

  it("a debate that asks for a thing, and a dig of one that has an answer, on a version that writes end games", () => {
    expect(expectedWebSitesOf(start("QUICK", true), writes)).toEqual(webSitesOf({ ...PATHS_3, ownExamples: true }));
    expect(expectedWebSitesOf(dig(true), writes)).toEqual(webSitesOf({ ...DIG_2, ownExamples: true }));
  });

  it("a judgement, a dig of one, the owner's switch off and an older version: today's web part; no web, none", () => {
    expect(expectedWebSitesOf(start("QUICK", false), writes)).toEqual(webSitesOf(PATHS_3));
    expect(expectedWebSitesOf(dig(false), writes)).toEqual(webSitesOf(DIG_2));
    for (const policy of [off, none, null]) {
      expect(expectedWebSitesOf(start("QUICK", true), policy)).toEqual(webSitesOf(PATHS_3));
      expect(expectedWebSitesOf(dig(true), policy)).toEqual(webSitesOf(DIG_2));
    }
    expect(expectedWebSitesOf(start(null, true), writes)).toBeNull();
  });

  it("the web's planned calls are the same with and without it", () => {
    const plan = (question: ExpectedQuestion) => expectedPlanOf({ question, shapePolicy: writes, enginePolicy: engineVersionPolicyStartValues(),
      panelModels: ["claude-haiku-5-5", "deepseek-ai/DeepSeek-V4.1-Flash-1017"] })!.filter((call) => call.kind.startsWith("WEB"));
    expect(plan(start("QUICK", true)).length).toBeGreaterThan(0);
    expect(plan(start("QUICK", true))).toEqual(plan(start("QUICK", false)));
  });
});

/**
 * Task 28b, fix round 1: on the live road, where the expected figure answers, the reading of a path's own examples is in the share before Start
 * and in the hold, as long as the figure is a FIRST one. The version's own estimators over made-up charges and prices.
 */
describe("the end game, stage 2, Task 28b: the share and the hold count a path's own examples while the figure is a FIRST one", () => {
  const writes = withEndGamePolicy(debateShapePolicyStartValues());
  const price = (input: number, output: number): ProviderTargetPrice => Object.freeze({ inputMicrosPerMillionTokens: input, outputMicrosPerMillionTokens: output });
  const roles: WebRolePrices = Object.freeze({ readerOne: price(100_000, 500_000), pick: price(100_000, 500_000), topReaders: price(200_000, 600_000),
    planner: price(200_000, 600_000), pack: price(200_000, 600_000) });
  const money = new RecentRunsCostEstimator({ source: { readRecentRunUsage: async () => [] }, prices: new Map([["provider:made-up", price(100_000, 400_000)]]),
    maximumMicros: 100_000_000, webPrices: roles, clock: () => NOW });
  const charges: readonly CallCharge[] = [["COMPOSER:SYNTHESIZER", 20_000, 3], ["POST_COMPOSE_R9:EVALUATOR", 6_000, 3], ["JUDGE:points", 500, 90]]
    .flatMap(([kind, chargeMicros, calls]) => Array.from({ length: calls as number }, () => ({ kind: kind as string, model: "ai", chargeMicros: chargeMicros as number })));
  /** `runs`: how many finished debates of the kind, of every width. `counted`: whether the version is given its web prices. */
  const version = (runs: number, counted: boolean) => expectedRoomEstimatorOf({ shapePolicy: writes, enginePolicy: engineVersionPolicyStartValues(), previewConfig: undefined,
    ...(counted ? { webPart: money } : {}),
    estimator: new RecentChargesExpectedEstimator({ maximumMicros: 50_000_000, calls: { readCallCharges: async () => charges },
      samples: { readExpectedRunSamples: async () => new Map(Array.from({ length: 8 }, (_unused, at) => [at + 1, Array.from({ length: runs }, () => 400_000)])) } }) });
  /** The share of today at the question's own width, and what Start holds. */
  const seen = async (question: RoomQuestion, counted: boolean, runs = 0) => {
    const held: number[] = [];
    const room = roomWith({ windows: [{ ...PAID_DAY, limitMicros: 5_000_000 }], expected: async () => version(runs, counted), openHold: (micros) => held.push(micros) });
    const read = await room.readRoom(question);
    await room.decide(question, async (decided: RoomDecisionContext) => {
      await room.openStart(decided.tx, { runId: "11111111-1111-4111-8111-111111111243", access: ACCESS, heldMicros: decided.estimateMicros, now: decided.now });
    });
    return { shares: read.startShareByPaths ?? read.digShareByPaths, held: held[0]! };
  };
  const start = (web: "QUICK" | "THOROUGH" | null, thing: boolean, settingsClass = PLUS_CLASS): RoomQuestion =>
    ({ access: ACCESS, settingsClass, start: { maxPaths: 5, web, ...(thing ? { result: true as const } : {}) } });
  const dig = (marked: boolean, web: "QUICK" | null = "QUICK", settingsClass: RunSettingsClass = DIG_READ.settingsClass): RoomQuestion =>
    ({ ...DIG_READ, settingsClass, dig: { ...DIG_READ.dig!, ...(marked ? { rootResult: true as const } : {}), paths: { maxPaths: 3, web } } });
  const FREE_CLASS: RunSettingsClass = { ...PLUS_CLASS, planTier: "free", shape: { ...SHAPE, plan: "free", paths: 3 } };
  /** Thorough as the ask sends it: argued to depth 2, with deep scrutiny. */
  const THOROUGH_CLASS: RunSettingsClass = { ...PLUS_CLASS, depth: 2, shape: { ...SHAPE, paths: 3, scrutiny: "deep" } };

  it("a paid debate that asks for a thing and a dig marked for its answer: both rise by exactly what that reading is priced at", async () => {
    // The calls each argues with: 5 a path on a Quick look; 9 a path and 24 of scrutiny on a Thorough one.
    for (const [name, question, calls] of [["a Quick look", start("QUICK", true), 15], ["a Thorough one", start("THOROUGH", true, THOROUGH_CLASS), 51],
      ["a dig", dig(true), 10]] as const) {
      const added = calls * 1_387;
      const [before, after] = [await seen(question, false), await seen(question, true)];
      expect(after.held, name).toBe(before.held + added);
      expect(after.shares!.at(-1), name).toBeGreaterThan(before.shares!.at(-1)!);
      // Four finished debates of the kind are still a FIRST figure; five are MEASURED, and nothing is added.
      expect((await seen(question, true, 4)).held, name).toBe(after.held);
      expect(await seen(question, true, 5), name).toEqual(await seen(question, false, 5));
    }
  });

  it("a judgement, a dig of one, a debate without the web, Free, and a marked dig on a plan that lapsed to Free: not one unit", async () => {
    for (const [name, question] of [["a judgement", start("QUICK", false)], ["a dig of one", dig(false)], ["no web", start(null, true)],
      ["Free", start(null, true, FREE_CLASS)], ["a lapsed dig", dig(true, null, { ...FREE_CLASS, shape: { ...SHAPE, plan: "free" } })]] as const) {
      expect(await seen(question, true), name).toEqual(await seen(question, false));
    }
  });

  it("the web part cannot be priced: today's figure", async () => {
    const unpriced = new RecentRunsCostEstimator({ source: { readRecentRunUsage: async () => [] }, prices: new Map(), maximumMicros: 100_000_000, clock: () => NOW });
    const question = expectedQuestionOf(start("QUICK", true), 3)!;
    const seenAsks: unknown[] = [];
    for (const webPart of [unpriced, null]) {
      await expectedRoomEstimatorOf({ shapePolicy: writes, enginePolicy: engineVersionPolicyStartValues(), previewConfig: undefined, webPart,
        estimator: { expectedCost: async (ask) => { seenAsks.push(ask); return figureFor(question); } } }).expected(question);
    }
    for (const ask of seenAsks) expect(ask).not.toHaveProperty("ownExamplesMicros");
  });
});
