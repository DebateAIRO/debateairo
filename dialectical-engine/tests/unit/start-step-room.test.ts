/**
 * V4 start step, Task 38 (spec 2026-11-03 §2.6 "the live share of your allowance, never a price"): the room read gives,
 * for a new question whose start step runs, the share of today a debate of 1, 2, … paths would take (whole percents, so
 * a change of one path shows), and the route says whether the lists run before Start and How wide's widths. A dig, an
 * internal grant, a read with no money-rule window and a version without the switch keep today's answer. Every figure
 * here is made up.
 */
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { buildApi, type AdmissionView, type AskApplication } from "@debateai/api";
import { AskRoomResponseSchema, type AskRequest } from "@debateai/contract";
import {
  RecentChargesExpectedEstimator, RecentRunsCostEstimator, estimateWebPartMicros, type CallCharge, type CostEstimator, type ExpectedFigure, type PersonWindow,
  type ProviderTargetPrice, type RunSettingsClass, type WebRolePrices
} from "@debateai/budget";
import type { InternalGrant } from "@debateai/kernel";
import { PREVIEW_V2_FINAL_SEATS, parsePreviewProviderTestConfig, previewModelRow, type PreviewProviderTestConfig } from "@debateai/providers";
import {
  BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, debateShapePolicyStartValues, debateShapeStartStepStartValues, engineVersionPolicyStartValues, webSitesOf,
  withEndGamePolicy, type DebateShapePolicy
} from "@debateai/register";
import {
  AskRoom, runSettingsClassOfAsk, sharePermille, wholeSharePercent, type AskRoomAnswer, type AskRoomReader, type ExpectedRoomEstimator, type RoomDecisionContext,
  type RoomQuestion
} from "../../apps/api/src/ask-room.js";
import { expectedRoomEstimatorOf } from "../../apps/api/src/expected-room.js";
import { expectedChoicesOfAsk } from "../../apps/api/src/index.js";
import { calibratedEstimatePricer } from "../../apps/api/src/preview-budget-estimate.js";
import { startOfAsk, type AskStartHandOver } from "../../apps/api/src/start-paths-at-ask.js";
import type { StartStepPort } from "../../apps/api/src/start-step/step.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const NOW = new Date("2026-11-04T12:00:00.000Z");
const OWNER = "7e1f6c1a-3b9d-4d5e-8f00-000000000038";
/** A made-up day of 1 000 000 micro-units: 10 000 is 1%. */
const DAY_LIMIT = 1_000_000;
const PAID_DAY: PersonWindow = Object.freeze({ scope: "PERSON_DAY", limitMicros: DAY_LIMIT, periodStart: new Date("2026-11-04T00:00:00.000Z"),
  resetsAt: new Date("2026-11-05T00:00:00.000Z"), finishBasisPoints: 10_000, closeBasisPoints: 9_500, borrows: true });
/** Free's only window, its month, with its reserve on top of its credit (none kept inside). */
const FREE_MONTH: PersonWindow = Object.freeze({ scope: "PERSON_MONTH", limitMicros: DAY_LIMIT, periodStart: new Date("2026-11-01T00:00:00.000Z"),
  resetsAt: new Date("2026-12-01T00:00:00.000Z"), finishBasisPoints: 10_000, closeBasisPoints: 9_500, keepsReserveMicros: 0 });
/** A window before the money rule (no borrow, no reserve): no share is shown on it. */
const V3_DAY: PersonWindow = Object.freeze({ scope: "PERSON_DAY", limitMicros: DAY_LIMIT, periodStart: PAID_DAY.periodStart,
  resetsAt: PAID_DAY.resetsAt, finishBasisPoints: 10_000, closeBasisPoints: 9_500 });

const SHAPE = Object.freeze({ plan: "plus" as const, depthMode: "adaptive" as const, scrutiny: "standard" as const, answerLength: "standard" as const });
const PLUS_CLASS: RunSettingsClass = Object.freeze({ planTier: "premium", compositionBudgetTier: "low", makerCount: 4, depth: 1,
  shape: Object.freeze({ ...SHAPE, paths: 5 }) });
const FREE_CLASS: RunSettingsClass = Object.freeze({ planTier: "free", compositionBudgetTier: "low", makerCount: 2, depth: 1,
  shape: Object.freeze({ ...SHAPE, plan: "free" as const, paths: 3 }) });
const ACCESS = Object.freeze({ ownerRef: OWNER, legacyAskerId: null });

type Asked = { estimates: Array<number | null>; web: unknown[] };
/** Made-up estimator: 10 000 per path of arguing (50 000 for a class with no paths), 5 000 per path of web. */
function roomWith(input: Readonly<{ windows: readonly PersonWindow[]; asked?: Asked; grant?: boolean; noPathsWeb?: boolean;
  expected?: ExpectedRoomEstimator; held?: number[]; estimator?: CostEstimator }>): AskRoom {
  const asked = input.asked ?? { estimates: [], web: [] };
  return new AskRoom({
    lockPool: { connect: vi.fn(async () => ({ query: vi.fn(async () => ({ rows: [], rowCount: 0 })), release: vi.fn() })) } as unknown as Pool,
    spend: {
      readDaySpentMicros: async () => 0, readSiteCountedHoldsMicros: async () => 0, readOwnerSpentMicros: async () => 0,
      readOwnerCountedHoldsMicros: async () => 0, openHold: async (_client, hold) => { input.held?.push(hold.heldMicros); }
    },
    line: {
      siteLineBlocking: async () => false, wakeCandidates: async () => [], waitingForOwner: async () => [],
      waitingForLegacyAsker: async () => [], readWaiting: async () => null, isWaiting: async () => false,
      enterWait: async () => undefined, recordReason: async () => undefined, markStarted: async () => undefined
    },
    estimator: input.estimator ?? {
      estimateMicros: async (settings) => {
        const paths = settings.shape?.paths ?? null;
        asked.estimates.push(paths);
        return paths === null ? 50_000 : paths * 10_000;
      },
      ...(input.noPathsWeb === true ? {} : { pathsWebPartMicros: (web: Readonly<{ depth: "QUICK" | "THOROUGH"; paths: number }>) => {
        asked.web.push(web);
        return web.paths * 5_000;
      } })
    },
    ...(input.expected === undefined ? {} : { expectedEstimatorFor: async () => input.expected! }),
    personAllowance: { read: async () => input.windows },
    entitlements: null,
    ...(input.grant === true ? { funding: {
      resolveAskFunding: async () => { throw new Error("not asked"); },
      readGrant: async () => ({ expiresAt: new Date("2026-11-20T00:00:00.000Z") }) as unknown as InternalGrant,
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

const PLUS_QUESTION: RoomQuestion = Object.freeze({ access: ACCESS, settingsClass: PLUS_CLASS, start: Object.freeze({ maxPaths: 7, web: "QUICK" as const }) });
const FREE_QUESTION: RoomQuestion = Object.freeze({ access: ACCESS, settingsClass: FREE_CLASS, start: Object.freeze({ maxPaths: 3, web: null }) });

describe("wholeSharePercent: a whole percent of today, so one more path always shows", () => {
  it("is 0 for nothing, else half up, at least 1 and at most 100", () => {
    expect([0, 1, 14_999, 15_000, 2_000_000].map((estimate) => wholeSharePercent(estimate, DAY_LIMIT))).toEqual([0, 1, 1, 2, 100]);
  });

  it("refuses an estimate or a limit that is not a whole number of micro-units, a negative estimate and a limit of 0", () => {
    for (const [estimate, limit] of [[-1, DAY_LIMIT], [1.5, DAY_LIMIT], [Number.NaN, DAY_LIMIT], [1, 0], [1, -5], [1, 2.5]] as const) {
      expect(() => wholeSharePercent(estimate, limit), `${String(estimate)} of ${String(limit)}`).toThrowError(RangeError);
    }
  });
});

describe("the room read's share for each number of paths", () => {
  it("a paid new question that searches: each path count's arguing plus its web part, as a whole share of today", async () => {
    const asked: Asked = { estimates: [], web: [] };
    const answer = await roomWith({ windows: [PAID_DAY], asked }).readRoom(PLUS_QUESTION);
    // 10 000 + 5 000 per path of a 1 000 000 day: 1.5% a path, half up.
    expect(answer.startShareByPaths).toEqual([2, 3, 5, 6, 8, 9, 11]);
    expect(asked.web).toEqual([1, 2, 3, 4, 5, 6, 7].map((paths) => ({ depth: "QUICK", paths })));
    // The room itself is measured for the question's own class (5 paths); then one estimate per path count.
    expect(asked.estimates).toEqual([5, 1, 2, 3, 4, 5, 6, 7]);
    // Today's share in steps of 5 is still there, for the question's own class.
    expect(answer).toMatchObject({ room: "FITS", startSharePercent: 5, reserve: "KEPT" });
    expect(Object.isFrozen(answer.startShareByPaths)).toBe(true);
  });

  it("Free (no web search): arguing alone, of its month", async () => {
    const asked: Asked = { estimates: [], web: [] };
    const answer = await roomWith({ windows: [FREE_MONTH], asked }).readRoom(FREE_QUESTION);
    expect(answer.startShareByPaths).toEqual([1, 2, 3]);
    expect(asked.web).toEqual([]);
    expect(asked.estimates).toEqual([3, 1, 2, 3]);
  });

  it("a THOROUGH start asks the web part at THOROUGH; an estimator with no web part counts arguing alone", async () => {
    const asked: Asked = { estimates: [], web: [] };
    await roomWith({ windows: [PAID_DAY], asked }).readRoom({ ...PLUS_QUESTION, start: { maxPaths: 3, web: "THOROUGH" } });
    expect(asked.web).toEqual([1, 2, 3].map((paths) => ({ depth: "THOROUGH", paths })));
    const plain = await roomWith({ windows: [PAID_DAY], noPathsWeb: true }).readRoom(PLUS_QUESTION);
    expect(plain.startShareByPaths).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  // The end game, stage 2, Task 28b: before Start the room already knows that the person asks for a thing (`start.result`) and that the web is
  // searched, so each width's web part counts the reading of a path's own examples too.
  it("a start that asks for a thing and searches: each width's web part is asked with its own examples; Free, which never searches, asks none", async () => {
    const asked: Asked = { estimates: [], web: [] };
    await roomWith({ windows: [PAID_DAY], asked }).readRoom({ ...PLUS_QUESTION, start: { maxPaths: 3, web: "THOROUGH", result: true } });
    const { depth, shape } = PLUS_QUESTION.settingsClass;
    expect(asked.web).toEqual([1, 2, 3].map((paths) => ({ depth: "THOROUGH", paths, ownExamples: { depth, shape } })));
    const free: Asked = { estimates: [], web: [] };
    const answer = await roomWith({ windows: [FREE_MONTH], asked: free }).readRoom({ ...FREE_QUESTION, start: { maxPaths: 3, web: null, result: true } });
    expect(answer.startShareByPaths).toEqual([1, 2, 3]);
    expect(free.web).toEqual([]);
  });

  it("with the site's own estimator, where no expected figure answers, that share is higher than today's on a paid plan; a judgement's and Free's are today's", async () => {
    const price = (input: number, output: number): ProviderTargetPrice => Object.freeze({ inputMicrosPerMillionTokens: input, outputMicrosPerMillionTokens: output });
    const roles: WebRolePrices = Object.freeze({ readerOne: price(100_000, 500_000), pick: price(100_000, 500_000), topReaders: price(200_000, 600_000),
      planner: price(200_000, 600_000), pack: price(200_000, 600_000) });
    // Small enough that a Quick look's reading (15 calls at 3 paths) is a whole point and does not go away in the rounding.
    const limit = 2_400_000;
    const estimator = new RecentRunsCostEstimator({ source: { readRecentRunUsage: async () => [] }, prices: new Map([["provider:made-up", price(100_000, 400_000)]]),
      maximumMicros: 100_000_000, start: { minSamples: 5, startMicrosByDepth: new Map([[1, 30_000]]) }, webPrices: roles, clock: () => NOW });
    const shares = async (question: RoomQuestion, start: RoomQuestion["start"], window: PersonWindow) =>
      (await roomWith({ windows: [{ ...window, limitMicros: limit }], estimator }).readRoom({ ...question, start: start! })).startShareByPaths!;
    for (const web of ["QUICK", "THOROUGH"] as const) {
      const today = [3, 5].map((paths) => wholeSharePercent(paths * 10_000
        + estimateWebPartMicros(webSitesOf({ kind: "PATHS", depth: web, paths, origin: "START" }), roles).totalMicros, limit));
      const judgement = await shares(PLUS_QUESTION, { maxPaths: 5, web }, PAID_DAY);
      expect([judgement[2], judgement[4]], web).toEqual(today);
      const thing = await shares(PLUS_QUESTION, { maxPaths: 5, web, result: true }, PAID_DAY);
      expect(thing[2], web).toBeGreaterThan(today[0]!);
      expect(thing[4], web).toBeGreaterThan(today[1]!);
    }
    const free = await shares(FREE_QUESTION, { maxPaths: 3, web: null }, FREE_MONTH);
    expect(free).toEqual([1, 1, 1]);
    expect(await shares(FREE_QUESTION, { maxPaths: 3, web: null, result: true }, FREE_MONTH)).toEqual(free);
  });

  it("none without a start: today's answer, and no extra estimate", async () => {
    const asked: Asked = { estimates: [], web: [] };
    const { start: _start, ...question } = PLUS_QUESTION;
    const answer = await roomWith({ windows: [PAID_DAY], asked }).readRoom(question);
    expect("startShareByPaths" in answer).toBe(false);
    expect(answer).toEqual({ room: "FITS", scope: null, resetsAt: null, waitingRunRef: null, planId: null, startSharePercent: 5, reserve: "KEPT" });
    expect(asked).toEqual({ estimates: [5], web: [] });
  });

  it("none on a dig, even beside a start: the dig's own share instead", async () => {
    const answer = await roomWith({ windows: [PAID_DAY] }).readRoom({ ...PLUS_QUESTION, dig: { parentRunId: OWNER, mode: "quick", picks: 1 } });
    expect("startShareByPaths" in answer).toBe(false);
    expect(answer.digSharePercent).toBe(5);
  });

  it("none on an internal grant: no money-rule member at all", async () => {
    const answer = await roomWith({ windows: [PAID_DAY], grant: true }).readRoom(PLUS_QUESTION);
    expect("startShareByPaths" in answer).toBe(false);
    expect("startSharePercent" in answer).toBe(false);
    expect(answer.funding).toEqual({ kind: "INTERNAL", expiresAt: new Date("2026-11-20T00:00:00.000Z") });
  });

  it("none without a money-rule window (a window before the rule, or none: billing off), and none on a class with no shape", async () => {
    for (const windows of [[V3_DAY], []] as const) {
      expect("startShareByPaths" in await roomWith({ windows }).readRoom(PLUS_QUESTION), String(windows.length)).toBe(false);
    }
    const { shape: _shape, ...unshaped } = PLUS_CLASS;
    expect("startShareByPaths" in await roomWith({ windows: [PAID_DAY] }).readRoom({ ...PLUS_QUESTION, settingsClass: unshaped })).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// GET /v1/asks/room
// ---------------------------------------------------------------------------------------------------------------------

const POLICY = debateShapePolicyStartValues();
const POLICY_ON: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
const SHAPE_WORDS = { short: POLICY.answerLength.short.words, standard: POLICY.answerLength.standard.words, detailed: POLICY.answerLength.detailed.words };
const PREVIEW_SEARCH = parsePreviewProviderTestConfig(JSON.stringify({
  deployment: "v3-preview", free_model_ids: ["zai-org/GLM-5.3-Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017"],
  premium_model_ids: ["zai-org/GLM-5.3-Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017"],
  requested_thinking_level: "high", budget_socket: "/run/debateai-v3-preview/provider-budget.sock",
  perplexity_budget_socket: "/run/debateai-v3-preview/perplexity-budget.sock", scope_id: "start-step-room"
}))! as PreviewProviderTestConfig;
const FITS = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: null } as const;
const DIG_PARENT = "3c0a3c1e-5c0e-4c4e-8a38-000000000038";
const premiumUrl = (depth = 1) => `/v1/asks/room?plan_tier=premium&composition_budget_tier=low&depth=${String(depth)}`;
const FREE_URL = "/v1/asks/room?plan_tier=free&composition_budget_tier=low&depth=1";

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

type RouteRead = Readonly<{ status: number; body: string; questions: RoomQuestion[] }>;
/** Task 30 made ApiOptions.startStep the step's port; the room reads only its route, so its calls are never reached here. */
const unreached = async (): Promise<never> => { throw new Error("not reached: the room reads the route only"); };
const stepOn = (route: "PREVIEW" | "NONE"): StartStepPort => Object.freeze({ route, check: unreached, lists: unreached, merge: unreached, combine: unreached,
  fit: unreached, resume: unreached, asks: unreached, copyMade: () => undefined });
async function readRoute(input: Readonly<{
  url: string; route?: "PREVIEW" | "NONE"; signedIn?: boolean; reader?: boolean;
  view?: Readonly<{ debateShapePolicy?: DebateShapePolicy; modelScorecardInForce?: boolean; previewProviderTestConfig?: PreviewProviderTestConfig }>;
  answer?: (question: RoomQuestion) => AskRoomAnswer | Promise<AskRoomAnswer>;
}>): Promise<RouteRead> {
  const identity = testHttpIdentity("start-step-room");
  const questions: RoomQuestion[] = [];
  const askRoom: AskRoomReader = {
    readRoom: async (question) => {
      questions.push(question);
      return input.answer?.(question) ?? Object.freeze({ room: "FITS" as const, scope: null, resetsAt: null, waitingRunRef: null, planId: null,
        ...(question.start === undefined ? {} : { startShareByPaths: Object.freeze(Array.from({ length: question.start.maxPaths }, (_, index) => (index + 1) * 2)) }) });
    }
  };
  const view: AdmissionView = Object.freeze({ registerVersion: 38, debateShapePolicy: POLICY_ON, modelScorecardInForce: false, ...input.view });
  const api = buildApi({
    application: fixtureApplication(), sessions: testSessionApplication([identity]), allowedOrigin: TEST_APP_ORIGIN,
    ...(input.reader === false ? {} : { askRoom }),
    admissionView: async () => view,
    ...(input.route === undefined ? {} : { startStep: stepOn(input.route) })
  });
  try {
    const response = await api.inject({ method: "GET", url: input.url, ...(input.signedIn === false ? {} : { headers: testSessionHeaders(identity) }) });
    return { status: response.statusCode, body: response.body, questions };
  } finally {
    await api.close();
  }
}

describe("GET /v1/asks/room says the start step", () => {
  it("premium: the lists, How wide's widths and one share per path count up to the widest; the room estimates the default width", async () => {
    const read = await readRoute({ url: premiumUrl(), route: "PREVIEW" });
    expect(read.status).toBe(200);
    expect(read.body).toBe(JSON.stringify({ ...FITS, shape_settings: true, answer_words: SHAPE_WORDS, settings_version: 38,
      start_step: { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [2, 4, 6, 8, 10, 12, 14] } }));
    expect(AskRoomResponseSchema.safeParse(JSON.parse(read.body)).success).toBe(true);
    expect(read.questions).toHaveLength(1);
    // No search gate on this version: the share counts no web part.
    expect(read.questions[0]!.start).toEqual({ maxPaths: 7, web: null });
    expect(read.questions[0]!.settingsClass.shape).toEqual({ plan: "premium", depthMode: "adaptive", scrutiny: "standard", answerLength: "standard", paths: 5 });
  });

  it("free: one width, three paths, three shares", async () => {
    const read = await readRoute({ url: FREE_URL, route: "PREVIEW" });
    expect(JSON.parse(read.body).start_step).toEqual({ lists: "ON", widths: { options: [3], default: 3 }, share_by_paths: [2, 4, 6] });
    expect(read.questions[0]!.start).toEqual({ maxPaths: 3, web: null });
    expect(read.questions[0]!.settingsClass.shape?.paths).toBe(3);
  });

  it("the web part follows the ask's own rule: a search gate on a paid plan, QUICK below depth 2, THOROUGH from it; never on Free", async () => {
    const view = { previewProviderTestConfig: PREVIEW_SEARCH };
    expect((await readRoute({ url: premiumUrl(1), view })).questions[0]!.start).toEqual({ maxPaths: 7, web: "QUICK" });
    expect((await readRoute({ url: premiumUrl(2), view })).questions[0]!.start).toEqual({ maxPaths: 7, web: "THOROUGH" });
    expect((await readRoute({ url: FREE_URL, view })).questions[0]!.start).toEqual({ maxPaths: 3, web: null });
  });

  it("lists OFF on the NONE route and with no start step composed", async () => {
    for (const route of ["NONE", undefined] as const) {
      const read = await readRoute({ url: premiumUrl(), ...(route === undefined ? {} : { route }) });
      expect(JSON.parse(read.body).start_step, String(route)).toEqual({ lists: "OFF", widths: { options: [3, 5, 7], default: 5 },
        share_by_paths: [2, 4, 6, 8, 10, 12, 14] });
    }
  });

  it("no share_by_paths when the room gives none (an internal grant, billing off); the widths still come", async () => {
    const read = await readRoute({ url: premiumUrl(), answer: () => ({ room: "FITS", scope: null, resetsAt: null, waitingRunRef: null, planId: null }) });
    expect(JSON.parse(read.body).start_step).toEqual({ lists: "OFF", widths: { options: [3, 5, 7], default: 5 } });
    const noReader = await readRoute({ url: premiumUrl(), reader: false });
    expect(JSON.parse(noReader.body).start_step).toEqual({ lists: "OFF", widths: { options: [3, 5, 7], default: 5 } });
  });

  // The end game, stage 1 (Task 6): the page says the person asked for a thing, and the room plans the question Start would send.
  it("wants_thing=1: the question asks for a thing, only on a version that writes end games", async () => {
    const view = { debateShapePolicy: withEndGamePolicy(POLICY_ON) };
    expect((await readRoute({ url: `${premiumUrl()}&wants_thing=1`, view })).questions[0]!.start).toEqual({ maxPaths: 7, web: null, result: true });
    expect((await readRoute({ url: `${FREE_URL}&wants_thing=1`, view })).questions[0]!.start).toEqual({ maxPaths: 3, web: null, result: true });
    expect((await readRoute({ url: premiumUrl(), view })).questions[0]!.start).toEqual({ maxPaths: 7, web: null });
    expect((await readRoute({ url: `${premiumUrl()}&wants_thing=1` })).questions[0]!.start).toEqual({ maxPaths: 7, web: null });
    for (const refused of ["wants_thing=0", "wants_thing=true", `wants_thing=1&dig_parent=${DIG_PARENT}`]) {
      expect((await readRoute({ url: `${premiumUrl()}&${refused}`, view })).status, refused).toBe(400);
    }
  });

  // The whole way: what the page says of the person's lines (wants_thing) to the share it shows, and the ask sent with those lines to
  // the quota held at Start, on one room and one estimator over made-up charges.
  for (const [plan, url, paths, window] of [["premium", premiumUrl(), 5, PAID_DAY], ["free", FREE_URL, 3, FREE_MONTH]] as const) {
    it(`${plan}: the figure read with wants_thing=1 is the one held when the ask's lines ask for a thing`, async () => {
      const policy = withEndGamePolicy(POLICY_ON);
      const charges: CallCharge[] = [["COMPOSER:SYNTHESIZER", 20_000, 3], ["POST_COMPOSE_R9:EVALUATOR", 6_000, 3], ["JUDGE:points", 500, 90]]
        .flatMap(([kind, chargeMicros, calls]) => Array.from({ length: calls as number }, () => ({ kind: kind as string, model: "ai", chargeMicros: chargeMicros as number })));
      const version = expectedRoomEstimatorOf({ shapePolicy: policy, enginePolicy: engineVersionPolicyStartValues(), previewConfig: undefined,
        estimator: new RecentChargesExpectedEstimator({ samples: { readExpectedRunSamples: async () => new Map() },
          calls: { readCallCharges: async () => charges }, maximumMicros: 50_000_000 }) });
      let answered: Array<Readonly<{ paths: number; figure: ExpectedFigure | null }>> = [];
      const held: number[] = [];
      const room = roomWith({ windows: [window], held, expected: { expected: async (question) => {
        const figure = await version.expected(question);
        answered.push({ paths: question.paths, figure });
        return figure;
      } } });
      /** The read's share of the shown width, and the figure behind it. */
      const readFor = async (wantsThing: boolean) => {
        answered = [];
        const read = await readRoute({ url: `${url}${wantsThing ? "&wants_thing=1" : ""}`, view: { debateShapePolicy: policy },
          answer: (question) => room.readRoom(question) });
        const step = (JSON.parse(read.body) as { start_step: { share_by_paths: number[]; widths: { default: number } } }).start_step;
        expect(step.widths.default).toBe(paths);
        return { percent: step.share_by_paths[paths - 1]!, figure: answered.find((one) => one.paths === paths)!.figure!,
          settingsClass: read.questions[0]!.settingsClass };
      };
      /** What Start holds for an ask with these lines, by the ask's own steps. */
      const holdFor = async (wantsThing: boolean): Promise<number> => {
        const ask: AskRequest = { question_line: "Should the town build a second bridge?", risk_tier: "casual", tier_source: "ASKER",
          tier_provenance_ref: "asker:room", composition_budget_tier: "low", decision_scope: "room", as_of: "2026-11-04T00:00:00.000Z",
          depth_params: { depth: 1, depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" }, steering_presets: [],
          plan_tier: plan, steering_annotations: [], purpose_lines: { answers: [{ question: "What should the answer give you?", answer: "A plan",
            ...(wantsThing ? { result: true as const, brief: "Every step, in order." } : {}) }] } };
        const verified = { source: "MENU", paths: Array.from({ length: paths }, (_, index) => ({ pathId: `b${index + 1}` })), carryOnToReport: false };
        const start = startOfAsk({ widths: { options: plan === "free" ? [3] : [3, 5, 7], default: paths }, plan, registerVersion: 38, ask, policy,
          handOver: { binding: { planKey: plan, settingsVersion: 38 }, verified, lock: null } as unknown as AskStartHandOver })!;
        const question: RoomQuestion = { access: ACCESS, registerVersion: 38, settingsClass: runSettingsClassOfAsk(ask, undefined, plan, start.shape.paths),
          expected: expectedChoicesOfAsk({}, ask, plan, start, false) };
        await room.decide(question, async (decided: RoomDecisionContext) => {
          await room.openStart(decided.tx, { runId: "11111111-1111-4111-8111-111111111138", access: ACCESS, heldMicros: decided.estimateMicros, now: decided.now });
        });
        return held.pop()!;
      };
      const [thing, plain] = [await readFor(true), await readFor(false)];
      const [heldForThing, heldForPlain] = [await holdFor(true), await holdFor(false)];
      expect(heldForThing).toBe(thing.figure.highMicros);
      expect(thing.percent).toBe(wholeSharePercent(heldForThing, DAY_LIMIT));
      expect(heldForPlain).toBe(plain.figure.highMicros);
      expect(heldForThing).toBeGreaterThan(heldForPlain);
      expect(thing.percent).toBeGreaterThan(plain.percent);
    });
  }

  it("none on a dig's read: no start in the question, no start_step in the body", async () => {
    const read = await readRoute({ url: `${premiumUrl()}&dig_parent=${DIG_PARENT}&dig_mode=quick&dig_picks=2`, route: "PREVIEW",
      answer: () => ({ room: "FITS", scope: null, resetsAt: null, waitingRunRef: null, planId: null, digSharePercent: 10 }) });
    expect(read.status).toBe(200);
    expect(read.questions[0]!.start).toBeUndefined();
    expect(read.questions[0]!.settingsClass.shape?.paths).toBeUndefined();
    expect(JSON.parse(read.body)).not.toHaveProperty("start_step");
    expect(JSON.parse(read.body).dig_share_percent).toBe(10);
  });

  it("today's body, byte for byte, without the switch or with a VALID scorecard; a signed-out read never reaches the room", async () => {
    const today = JSON.stringify({ ...FITS, shape_settings: true, answer_words: SHAPE_WORDS, settings_version: 38 });
    for (const change of [{ view: { debateShapePolicy: POLICY } }, { view: { modelScorecardInForce: true } }] as const) {
      const view = JSON.stringify(change);
      const read = await readRoute({ url: premiumUrl(), route: "PREVIEW", ...change });
      expect(read.body, view).toBe(today);
      expect(read.questions[0]!.start, view).toBeUndefined();
      expect(read.questions[0]!.settingsClass.shape?.paths, view).toBeUndefined();
    }
    const signedOut = await readRoute({ url: premiumUrl(), route: "PREVIEW", signedIn: false });
    expect(signedOut.status).toBe(401);
    expect(signedOut.body).not.toContain("start_step");
    expect(signedOut.questions).toEqual([]);
  });
});

// The end game, stage 2: the money held at Start follows the figure's high member, so it holds the send-backs code may ask for: one more
// writer call a path on a first debate, one on a dig, and nothing else (the tries on the receipt do not move: start-step-admission).
// `stageOne` is what the same ask held before stage 2, as that code gave it. Every call at its AI's list price for the estimate's first
// size of a call (4,000 tokens in, 1,200 out), no web reading; the limits are the register's development plans'.
describe("what Start holds for an end game: stage 1's amount and the possible send-backs, nothing else", () => {
  const PANEL = ["zai-org/GLM-5.3-Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017", "XiaomiMiMo/MiMo-V2.6-Pro", "claude-haiku-5-5"];
  const callMicros = (model: string): number => Math.ceil(Number(calibratedEstimatePricer([])(previewModelRow(model)!, "DEBATE")) / 1_000);
  const SEND_BACK = callMicros(PREVIEW_V2_FINAL_SEATS.writer);
  const charged = (kinds: readonly string[], models: readonly string[]): CallCharge[] => kinds.flatMap((kind) => models.flatMap((model) =>
    Array.from({ length: 3 }, () => ({ kind, model, chargeMicros: callMicros(model) }))));
  const CHARGES: readonly CallCharge[] = [
    ...charged(["JUDGE:root", "JUDGE:points", "PANEL", "JUDGE:review", "MAP:gap-paths", "VERDICT:judge", "VERDICT:investigate", "ENDGAME:ATTACK"], PANEL),
    ...charged(["PATH_OUTCOME:WRITER", "COMPOSER:SYNTHESIZER", "STORY:STORYTELLER", "STORY:CHARTS", "PATH_REWRITE:WRITER", "PATH_REWRITE:SUGGEST",
      "ANSWER_UPDATE:ANSWER"], [PREVIEW_V2_FINAL_SEATS.writer]),
    ...charged(["PATH_OUTCOME:CHECKER", "POST_COMPOSE_R9:EVALUATOR", "STORY:CHECKER", "PATH_REWRITE:CHECKER", "ANSWER_UPDATE:ANSWER_CHECK"],
      [PREVIEW_V2_FINAL_SEATS.checker])
  ];
  const planRow = (id: "FREE" | "PLUS") => BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value.plans.find((plan) => plan.plan_id === id)!;
  const MONTH = { free: planRow("FREE").monthly_credit_micros, plus: planRow("PLUS").monthly_credit_micros };
  const DAY = MONTH.plus * planRow("PLUS").day_bp! / 10_000;
  const windowsOf = (plan: "free" | "plus"): readonly PersonWindow[] => plan === "free" ? [{ ...FREE_MONTH, limitMicros: MONTH.free }]
    : [{ ...PAID_DAY, limitMicros: DAY }, { ...FREE_MONTH, limitMicros: MONTH.plus }];
  const policy = withEndGamePolicy(POLICY_ON);

  type Asked = Readonly<{ plan: "free" | "plus"; depth: number; paths: number; dig?: true; scrutiny?: "deep" | "exhaustive"; judged?: true; finished?: readonly number[];
    resultsOff?: true; dear?: number }>;
  /** The amount Start holds for the ask, and the high share the room read shows before it, in tenths of a percent of the day (Free: the month). */
  async function startOf(asked: Asked): Promise<Readonly<{ held: number; shown: number }>> {
    const held: number[] = [];
    const version = expectedRoomEstimatorOf({ shapePolicy: asked.resultsOff === true ? POLICY_ON : policy, enginePolicy: engineVersionPolicyStartValues(),
      previewConfig: { free_model_ids: PANEL, premium_model_ids: PANEL } as unknown as PreviewProviderTestConfig,
      estimator: new RecentChargesExpectedEstimator({ samples: { readExpectedRunSamples: async () => new Map(asked.finished === undefined ? [] : [[asked.paths, asked.finished]]) },
        // `dear`: one call in three costs so many times the middle one.
        calls: { readCallCharges: async () => CHARGES.map((call, at) => asked.dear !== undefined && at % 3 === 2 ? { ...call, chargeMicros: Math.round(call.chargeMicros * asked.dear) } : call) },
        maximumMicros: 50_000_000 }) });
    const room = roomWith({ windows: windowsOf(asked.plan), held, expected: version });
    const settingsClass: RunSettingsClass = { planTier: asked.plan === "free" ? "free" : "premium", compositionBudgetTier: "low", makerCount: PANEL.length,
      depth: asked.depth, shape: { ...SHAPE, plan: asked.plan, paths: asked.paths, ...(asked.scrutiny === undefined ? {} : { scrutiny: asked.scrutiny }) } };
    const parent = { parent_run_id: DIG_PARENT, mode: "quick", places: [] };
    const ask: RoomQuestion = { access: ACCESS, settingsClass, expected: asked.dig === true
      ? expectedChoicesOfAsk({}, { depth_params: { depth: asked.depth }, parent } as never, asked.plan, { shape: { paths: asked.paths, pathsSource: "DIG_PICKS" } }, true, 1, true)
      : expectedChoicesOfAsk({}, { depth_params: { depth: asked.depth } }, asked.plan, { shape: { paths: asked.paths, pathsSource: "MENU", ...(asked.judged === true ? {} : { result: true }) } }, false) };
    await room.decide(ask, async (decided: RoomDecisionContext) => {
      await room.openStart(decided.tx, { runId: "11111111-1111-4111-8111-111111111139", access: ACCESS, heldMicros: decided.estimateMicros, now: decided.now });
    });
    const read = await room.readRoom({ access: ACCESS, settingsClass, ...(asked.dig === true
      ? { dig: { parentRunId: DIG_PARENT, mode: "quick" as const, picks: asked.paths, level: 1, paths: { maxPaths: asked.paths, web: null }, rootResult: true as const } }
      : { start: { maxPaths: asked.paths, web: null, ...(asked.judged === true ? {} : { result: true as const }) } }) });
    const share = (read.startTypicalShare ?? read.digTypicalShare)!;
    return { held: held[0]!, shown: share.dayHighPermille ?? share.monthHighPermille };
  }

  it.each([
    ["Free, 3 paths", { plan: "free", depth: 1, paths: 3 }, 177_243, 3, [537, 546]],
    ["paid, depth 1, 3 paths", { plan: "plus", depth: 1, paths: 3 }, 274_318, 3, [378, 382]],
    ["paid, depth 1, 5 paths", { plan: "plus", depth: 1, paths: 5 }, 433_964, 5, [598, 605]],
    ["paid, depth 1, 7 paths", { plan: "plus", depth: 1, paths: 7 }, 593_609, 7, [818, 827]],
    ["paid, depth 2, 3 paths", { plan: "plus", depth: 2, paths: 3 }, 449_386, 3, [619, 623]],
    ["paid, depth 2, 5 paths", { plan: "plus", depth: 2, paths: 5 }, 725_744, 5, [1_000, 1_000]],
    ["paid, depth 2, 7 paths", { plan: "plus", depth: 2, paths: 7 }, 1_002_101, 7, [1_000, 1_000]],
    ["a Free dig of 2 paths", { plan: "free", depth: 1, paths: 2, dig: true }, 124_799, 1, [378, 381]],
    ["a paid dig of 2 paths", { plan: "plus", depth: 1, paths: 2, dig: true }, 185_679, 1, [256, 257]]
  ] as const)("%s", async (_name, asked, stageOne, sendBacks, [before, after]) => {
    const { held, shown } = await startOf(asked);
    expect(held).toBe(stageOne + sendBacks * SEND_BACK);
    expect([sharePermille(stageOne, asked.plan === "free" ? MONTH.free : DAY), shown]).toEqual([before, after]);
  });

  // Stage 2, Task 35a: a thorough debate holds half of its extra rounds. `before`: what the same ask held at 41e3d8d810, the release before it.
  // Every exchange held was a reply and a defence, each scored three times and reviewed once; a leftover in its place is two calls and no more.
  it.each([
    ["deep, 3 paths", { plan: "plus", depth: 2, paths: 3, scrutiny: "deep" }, 802_522, 662_468],
    ["deep, 5 paths", { plan: "plus", depth: 2, paths: 5, scrutiny: "deep" }, 1_080_880, 940_825],
    ["deep, 7 paths", { plan: "plus", depth: 2, paths: 7, scrutiny: "deep" }, 1_359_237, 1_219_183],
    ["exhaustive, 3 paths", { plan: "plus", depth: 2, paths: 3, scrutiny: "exhaustive" }, 1_765_396, 1_065_124]
  ] as const)("a thorough debate, %s: less is held than before its rounds were held back, never more", async (_name, asked, before, now) => {
    const { held, shown } = await startOf(asked);
    expect(held).toBe(now);
    expect(held).toBeLessThan(before);
    expect(shown).toBeLessThanOrEqual(sharePermille(before, DAY));
  });

  // Fix round 2: once five debates of the kind have finished, the hold is measured from them, and the kind does not say which held a round.
  const FIVE = [300_000, 320_000, 350_000, 380_000, 400_000];
  const same = (cost: number) => Array.from({ length: 5 }, () => cost);

  // `first` and `measured`: what the same ask held at 41e3d8d810, the commit before the rounds were held.
  it.each([
    ["deep", 3, 1.5, 788_981, 437_500], ["deep", 3, 2, 876_646, 437_500], ["deep", 5, 2, 1_183_710, 437_500], ["exhaustive", 3, 2, 1_946_506, 437_500]
  ] as const)("results off, a thorough debate, %s, %i paths, a dear call %d times the middle one: held as before", async (scrutiny, paths, dear, first, measured) => {
    const asked = { plan: "plus", depth: 2, paths, scrutiny, dear, judged: true, resultsOff: true } as const;
    expect([(await startOf(asked)).held, (await startOf({ ...asked, finished: FIVE })).held]).toEqual([first, measured]);
  });

  it.each([["deep", 3, 1.5], ["deep", 3, 2], ["deep", 5, 2], ["exhaustive", 3, 2]] as const)(
    "results on, a thorough debate that writes no answer, %s, %i paths, a dear call %d times the middle one", async (scrutiny, paths, dear) => {
      const asked = { plan: "plus", depth: 2, paths, scrutiny, dear, judged: true } as const;
      // With every call of a kind at one price, a first figure's hold is 1.8 times what its plan costs.
      const plan = Math.ceil((await startOf({ plan: "plus", depth: 2, paths, scrutiny, judged: true })).held / 1.8);
      // Finished debates that argued every round and cost their plan: held as with results off, no more.
      expect(await startOf({ ...asked, finished: same(plan) })).toEqual(await startOf({ ...asked, resultsOff: true, finished: same(plan) }));
      expect((await startOf({ ...asked, finished: same(plan) })).held).toBe(Math.round(plan * 1.25));
      // Finished debates a tenth cheaper, as where some held a round: the hold goes up by that tenth and no more.
      const cheaper = Math.round(plan * 0.9);
      const lifted = (await startOf({ ...asked, finished: same(cheaper) })).held - (await startOf({ ...asked, resultsOff: true, finished: same(cheaper) })).held;
      expect(lifted).toBeGreaterThanOrEqual(plan - cheaper - 2);
      expect(lifted).toBeLessThanOrEqual(plan - cheaper);
    });
});
