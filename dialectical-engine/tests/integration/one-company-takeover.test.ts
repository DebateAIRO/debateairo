// AN AI OF ANOTHER COMPANY THAT CAN BE REACHED AGAIN TAKES OVER THE CHECKS OF A ONE-COMPANY DEBATE. Whole path debates on real PostgreSQL with
// the REAL runner, what notices a returned company (returning-companies.ts) and the book that asks its AIs (other-company-checkers.ts) wired
// as one runner has them, scripted vendors, and every call and every probe counted by the two REAL gate programs (offline):
//  1. back midway: the checks still to come are its, what the company's own AI already checked stays as it was, the company goes on writing;
//  2. it goes away again: its place is the company's own, and it is not asked again before the next pickup;
//  3. a company that never comes back, or several behind one gate, in one debate or three: no gate is brought near its halt;
//  4. a restart, a pause and Continue during a takeover: nothing is checked or bought twice;
//  5. a debate of several companies never looks.
// Integration suites are skipped by the CI gate: run this file by hand, alone. Every question and figure is made up.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CostEnvelopeGuard, MonthWallReachedError, PostgresModelSpendStore } from "@debateai/budget";
import { trustOfPoint, type PurposeLines } from "@debateai/contract";
import { PostgresDigModelRepository, PostgresDigModelRunnerRepository, PostgresPathResultsRepository, ProviderProbeRepository, createPool, migrate, type Pool } from "@debateai/db";
import { firstCheckerKeyOfBackup } from "@debateai/kernel";
import type { ProviderCostEnvelopeSeam } from "@debateai/providers";
import { ServeRepository } from "@debateai/serve";
import { continuePausedRun } from "../../apps/api/src/month-pause.js";
import { readCompaniesShown, readOtherCompanyChecked } from "../../apps/api/src/one-company-tree.js";
import { MonthPause, monthPaused } from "../../apps/runner/src/month-pause.js";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import { ownCompanyChecksOf, realGates, takeoverOver, type RealGate } from "../support/other-company-gates.js";
import { admittedPathsRun, composedPathsRunner, runPathsDebate, type PathsDebateOptions } from "../support/paths-run-harness.js";
import {
  DEEPSEEK, GLM, HAIKU, MIMO, PANEL_REFS, QWEN, TARGETS, previewDebateHarness, type AdmittedRun, type PreviewRunnerMoney
} from "../support/preview-debate-harness.js";
import type { GateOverride, GateRequest } from "../support/preview-gate-stubs.js";
import { reviewArtifact, withRequestDerivedBearings } from "../support/reviewBearings.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { lapse, lostAfterSomeCalls } from "../support/stopped-debate-harness.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const MINUTE = 60_000;
let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
let logins: RlsLogins | undefined;
let personal: Pool;
let gates: ReturnType<typeof realGates>;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
const world = { harness, pool: () => database.pool, personal: () => personal };
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  logins = await provisionRlsLogins(database);
  const token = await seedLiveSession(database.pool, owner.userId);
  personal = asRequestOf(createPool(logins.url("DATABASE_URL"), { crossAccount: createPool(logins.url("DATABASE_URL")) }), token);
}, 600_000);
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  gates = realGates();
});
afterEach(async () => {
  vi.restoreAllMocks();
  gates.close();
  await Promise.all(stubClosers.splice(0).map((close) => close()));
});
afterAll(async () => {
  await personal?.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

const DS = "preview:deepseek-v4-1-flash-1017";
const DS_OLDER = "preview:deepseek-v4-1-flash";
const DS_OLDER_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash";
const HAIKU_REF = "preview:claude-haiku-5-5";
const OTHERS: readonly string[] = [HAIKU, MIMO, QWEN, GLM];
const TWO = Object.freeze({ panelRefs: [DS, DS_OLDER], oneCompany: true as const, resilience: true,
  enabledModels: Object.freeze({ deepinfra: [GLM, DEEPSEEK, DS_OLDER_MODEL, MIMO, QWEN], anthropic: [HAIKU] }) });
const CHECKS: readonly string[] = ["REVIEW", "PATH_OUTCOME_CHECKER", "REPORT_ANSWER_CHECK", "STORY_PATHS_CHECK"];
const NOT_REACHED: GateOverride = Object.freeze({ gateRefuses: "PROVIDER_NOT_REACHED" });
const otherOf = (writer: string): string => writer === DS ? DS_OLDER : DS;

/** One runner's time and what its debates meet: which companies are away now, and what happens at a call of the debate. */
class Now {
  static days = 0;
  /** Each begins a day after the one before: the site's record of the AIs is append-only, and no case finds another's news fresh. */
  ahead = (Now.days += 1) * 24 * 60 * MINUTE;
  readonly from = this.ahead;
  away = new Set<string>(OTHERS);
  readonly clock = (): number => Date.now() + this.ahead;
  readonly later = (minutes: number): void => { this.ahead += minutes * MINUTE; };
}
/** A runner of its own, with what the site knows of the AIs in the database: a second one is the runner after a restart. */
const runner = (now: Now, lineUp: readonly string[] = [DEEPSEEK, HAIKU], readGate?: typeof gates.readGate, oneMoreTry?: () => Promise<void>) => takeoverOver({ gates, targets: TARGETS, lineUp,
  ...(readGate === undefined ? {} : { readGate }), ...(oneMoreTry === undefined ? {} : { oneMoreTry }), probes: new ProviderProbeRepository(database.pool), away: (model) => now.away.has(model), clock: now.clock });
/** Every call of a debate counted by its real gate as well; an AI whose company is away is not reached, every reviewer agrees. */
const counted = (now: Now, each: (request: GateRequest) => GateOverride | null | undefined = () => null): NonNullable<PathsDebateOptions["before"]> => (request, chat) => {
  const answer = each(request) ?? (OTHERS.includes(request.model) && now.away.has(request.model) ? NOT_REACHED : null);
  const unreached = answer !== null && "gateRefuses" in answer && answer.gateRefuses === "PROVIDER_NOT_REACHED";
  if (request.kind !== "PROBE" && (answer === null || unreached)) {
    void gates.call(request.provider as RealGate, request.model === DS_OLDER_MODEL ? DEEPSEEK : request.model, !unreached);
  }
  return answer ?? (request.kind === "REVIEW" ? { content: withRequestDerivedBearings(reviewArtifact("agree", ["It was read once more."]), chat) } : null);
};
const optionsOf = (label: string, one: ReturnType<typeof runner>, extra: Partial<PathsDebateOptions>): PathsDebateOptions => ({ label: `takeover-${label}`,
  owner: owner!, question: `preview-one-company-takeover-${label}`, ...TWO, otherCheckers: one.otherCheckers, returningCompanies: one.returningCompanies, ...extra });

/** One call at a time, and time for each check of a point, so that a look, which runs beside the debate, is over within a few of them. */
const SLOWLY = Object.freeze({ callConcurrency: null, delayMs: (request: GateRequest) => request.kind === "REVIEW" ? 300 : 20 });

const rows = async <T>(sql: string, runId: string): Promise<T[]> => (await database.pool.query(sql, [runId])).rows as T[];
type Point = Readonly<{ id: string; writer: string; checker: string | null; reviews: number }>;
const pointsOf = (runId: string) => rows<Point>(`SELECT node.node_id::text AS id, writer.provider_ref AS writer, checker.provider_ref AS checker,
      (SELECT count(*)::int FROM ledger.node_review AS every_review WHERE every_review.node_id = node.node_id) AS reviews
    FROM core.node AS node JOIN ledger.raw_artifact AS writer ON writer.raw_artifact_id = node.provenance_ref
    LEFT JOIN ledger.node_review AS review ON review.node_id = node.node_id
    LEFT JOIN ledger.raw_artifact AS checker ON checker.raw_artifact_id = review.review_raw_artifact_ref
   WHERE node.run_id=$1 AND node.generation_status <> 'stale' ORDER BY node.node_id`, runId);
type Call = Readonly<{ key: string; actor: string; ok: boolean; charged: number }>;
const callsOf = (runId: string) => rows<Call>(`SELECT entry.call_site_key AS key, entry.actor_ref AS actor, entry.outcome = 'OK' AS ok,
      (SELECT count(*)::int FROM ledger.model_spend AS spend WHERE spend.run_id = entry.run_id AND spend.attempt_id = entry.attempt_id) AS charged
    FROM ledger.ledger_entry AS entry WHERE entry.run_id=$1 AND entry.action_kind='MODEL_CALL' ORDER BY entry.sequence`, runId);
const isCheckKey = (key: string): boolean => /^(JUDGE:review|PATH_OUTCOME:CHECKER|POST_COMPOSE_R9:EVALUATOR|STORY:CHECKER):/u.test(key);
/** Who answered the check of each path's answer, of the main answer and of the story, in that order. */
const answersCheckedBy = (calls: readonly Call[]): string[] => {
  const by = new Map(calls.filter((call) => call.ok && isCheckKey(call.key) && !call.key.startsWith("JUDGE:review:"))
    .map((call) => [firstCheckerKeyOfBackup(call.key) ?? call.key, call.actor] as const));
  return [...by.keys()].sort().map((key) => by.get(key)!);
};
/** The answer as a person's page reads it: each point's word or mark, and the answer's own state. */
async function pageOf(runId: string) {
  const [served] = await rows<{ id: string }>("SELECT answer_id::text AS id FROM serve.answer WHERE run_id=$1", runId);
  const answer = (await new ServeRepository(database.pool).readAnswerProjection(served!.id, { ownerRef: owner!.ownerRef, legacyAskerId: null }))!;
  return { state: answer.verdict_state, records: answer.condition_mark_records.filter((record) => /MONO_MAKER_RUN/u.test(record.reason)).map((record) => record.mark).sort(),
    marks: answer.condition_marks.filter((mark) => mark === "SINGLE-LINEAGE" || mark === "CRITIQUE-UNAVAILABLE").sort(), words: new Map(answer.nodes.map((node) => {
    const placed = trustOfPoint(node, { free: false, fell: false, oneCompany: true });
    return [node.node_id.toLowerCase(), placed.mark ?? placed.trust ?? "UNCHECKED"] as const;
  })) };
}
/** What the debate's pages are told of who checked it, read as its owner reads it: the recorded checks decide, and the answer's own marks agree. */
async function expectTold(runId: string): Promise<void> {
  const [calls, page] = [await callsOf(runId), await pageOf(runId)];
  const byOther = calls.filter((call) => call.ok && isCheckKey(call.key) && call.actor === HAIKU_REF).map((call) => call.key);
  const answer = byOther.some((key) => key.startsWith("POST_COMPOSE_R9:EVALUATOR:"));
  expect(await readCompaniesShown(personal, runId)).toEqual({ one_company: true,
    ...(byOther.length === 0 ? {} : { other_company_checked: answer ? "ANSWER" : "SOME" }) });
  // "No AI from another company checked the answer" is kept only while that is so.
  const noOther = answer ? [] : ["CRITIQUE-UNAVAILABLE", "SINGLE-LINEAGE"];
  expect([page.records, page.marks]).toEqual([noOther, noOther]);
}
/** Every point checked once, each by the right AI of the two, with the word or the mark of who really checked it; the company alone wrote. */
async function expectEachCheckedOnce(runId: string): Promise<Readonly<{ points: readonly Point[]; calls: readonly Call[]; byOther: number }>> {
  const [points, calls, page] = [await pointsOf(runId), await callsOf(runId), await pageOf(runId)];
  expect(points.length).toBeGreaterThan(10);
  expect(points.map((point) => point.reviews)).toEqual(points.map(() => 1));
  for (const point of points) {
    expect([DS, DS_OLDER]).toContain(point.writer);
    if (point.checker !== HAIKU_REF) expect(point.checker, point.id).toBe(otherOf(point.writer));
    expect(page.words.get(point.id), String(point.checker)).toBe(point.checker === HAIKU_REF ? "SURE_FOR_CASE" : "SAME_COMPANY_AGREED");
  }
  expect(page.state).not.toBe("SUPPORTED");
  expect(calls.filter((call) => call.actor === HAIKU_REF && !isCheckKey(call.key))).toEqual([]);
  // One answered call for each check, whoever answered it: nothing is checked or bought twice.
  const answered = calls.filter((call) => call.ok).map((call) => call.key);
  expect(new Set(answered).size).toBe(answered.length);
  await expectTold(runId);
  return { points, calls, byOther: points.filter((point) => point.checker === HAIKU_REF).length };
}

/** One token, one micro: 100 tokens in and 50 out for every answered request. `wall`: the month's wall refuses the next call of the body. */
const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
function hostedMoney(wall: () => boolean = () => false): PreviewRunnerMoney {
  const guard = new CostEnvelopeGuard({ store: new PostgresModelSpendStore(database.pool),
    policy: { perRunCeilingMicros: 50_000_000, dailyCeilingMicros: Number.MAX_SAFE_INTEGER }, inFlight: createRunInFlight() });
  const pause = new MonthPause({ store: new PostgresDigModelRunnerRepository(database.pool) });
  const storySeam: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, recordCall: () => undefined, assertUsageReported: () => undefined };
  return {
    buildCostEnvelopeSeam: () => (runId, phase, sharedWall) => {
      const seam = guard.providerSeam({ runId, price: PRICE, requireReportedUsage: true, phase, sharedWall });
      return monthPaused({ ...seam, assertCallAllowed: (projection: Parameters<typeof seam.assertCallAllowed>[0]) => {
        if (phase === "BODY" && wall()) throw new MonthWallReachedError(new Date(Date.now() + 3_600_000));
        return seam.assertCallAllowed(projection);
      } }, { runId, phase, sharedWall, pause });
    },
    buildStoryCostEnvelopeSeam: () => () => storySeam,
    buildDigStepsCostEnvelopeSeam: () => () => storySeam,
    providerPrices: new Map(TARGETS.map((target) => [target.providerRef, PRICE]))
  };
}
const spendOf = async (runId: string) => (await rows<{ calls: number; micros: string }>(
  "SELECT count(*)::int AS calls, coalesce(sum(charge_micros),0)::text AS micros FROM ledger.model_spend WHERE run_id=$1", runId))[0]!;
/** The next copy takes the debate to its end. */
async function finished(debate: AdmittedRun, options: PathsDebateOptions): Promise<void> {
  const { gates: stubs, composed } = await composedPathsRunner(harness, debate, options);
  expect((await harness.completedRun(composed, debate, stubs)).kind).toBe("COMPLETED");
}

describe("a company that can be reached again while the debate runs", () => {
  it("takes the points and answers still to come; what was checked before stays as it was; its probes are no call and no charge of the debate", async () => {
    const now = new Now();
    const one = runner(now);
    let reviews = 0;
    const run = await runPathsDebate(harness, database.pool, optionsOf("midway", one, { money: hostedMoney(), ...SLOWLY, before: counted(now, (request) => {
      // After the third check by the company's own, Anthropic is back and the next look is due.
      if (request.kind === "REVIEW" && request.model !== HAIKU && (reviews += 1) === 3) { now.away.delete(HAIKU); now.later(6); }
      return null;
    }) }));
    const { points, calls, byOther } = await expectEachCheckedOnce(run.debate.runId);
    expect(byOther).toBeGreaterThan(0);
    expect(points.length - byOther).toBeGreaterThanOrEqual(3);
    expect(answersCheckedBy(calls)).toEqual([HAIKU_REF, HAIKU_REF, HAIKU_REF, HAIKU_REF, HAIKU_REF]);
    // The debate is over: nobody is named for it any more.
    expect(one.returningCompanies.reachableIn(run.debate.runId, () => Number.NEGATIVE_INFINITY)).toEqual([]);
    // One look at the pickup, one when it was due.
    expect(one.probed).toEqual([HAIKU, HAIKU]);
    expect(calls.some((call) => /probe/iu.test(call.key))).toBe(false);
    const charged = calls.filter((call) => call.charged > 0);
    expect(charged.every((call) => call.ok && call.charged === 1)).toBe(true);
    expect(await spendOf(run.debate.runId)).toEqual({ calls: charged.length, micros: String(charged.length * 150) });
    expect(await gates.figures("anthropic")).toEqual({ state: "active", reason: null, count: 0 });
  }, 900_000);

  it("answers, but no reply of its can be used: each point goes to the company's own AI, passed to the other one at most once more, and none is lost", async () => {
    const now = new Now();
    now.away.delete(HAIKU);
    const one = runner(now);
    const { debate } = await runPathsDebate(harness, database.pool, optionsOf("unusable", one, { ...SLOWLY,
      before: counted(now, (request) => request.model === HAIKU && request.kind === "REVIEW" ? { content: "I cannot say." } : null) }));
    const points = await pointsOf(debate.runId);
    expect(points.length).toBeGreaterThan(10);
    expect(points.map((point) => [point.reviews, point.checker])).toEqual(points.map((point) => [1, otherOf(point.writer)]));
    const asked = (await callsOf(debate.runId)).filter((call) => call.actor === HAIKU_REF && call.key.startsWith("JUDGE:review:"));
    expect(asked.length).toBeGreaterThan(0);
    for (const point of points) expect(asked.filter((call) => call.key.includes(point.id)).length, point.id).toBeLessThanOrEqual(2);
    await expectTold(debate.runId);
  }, 240_000);

  it("goes away again: its last check goes to the company's own AI, nobody asks it again however long the debate runs, and nothing is lost", async () => {
    for (const [name, failure, unreached] of [["not-reached", NOT_REACHED, 1], ["a-server-error", { vendorStatus: 500 }, 0]] as const) {
      const now = new Now();
      now.away.delete(HAIKU);
      const one = runner(now);
      const before = gates.unreached("anthropic");
      let checked = 0;
      let asked = 0;
      const run = await runPathsDebate(harness, database.pool, optionsOf(`again-${name}`, one, { ...SLOWLY, before: counted(now, (request) => {
        if (checked >= 4) now.later(6);
        if (request.model !== HAIKU || request.kind === "PROBE") return null;
        asked += 1;
        return (checked += 1) > 4 ? failure : null;
      }) }));
      const { calls, byOther } = await expectEachCheckedOnce(run.debate.runId);
      expect([byOther, asked, one.probed], name).toEqual([4, 5, [HAIKU]]);
      expect(answersCheckedBy(calls), name).toEqual([DS_OLDER, DS_OLDER, DS_OLDER, DS_OLDER, DS_OLDER]);
      expect(gates.unreached("anthropic") - before, name).toBe(unreached);
    }
  }, 1_800_000);
});

const ASKED_FOR: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake",
  result: true, brief: "A full panettone recipe with amounts, steps and times." }] }) as PurposeLines;

describe("a returned company that fails its check of the thing a person asked for", () => {
  it("the company's own other model checks it, and the writer's own when that one fails too: it is never left unchecked while one of them can", async () => {
    for (const [name, failure, alsoTheOther] of [["not-reached", NOT_REACHED, false], ["unusable", { content: "I cannot say." }, false],
      ["both", { content: "I cannot say." }, true]] as const) {
      const now = new Now();
      now.away.delete(HAIKU);
      const one = runner(now);
      let writer: string | null = null;
      const run = await runPathsDebate(harness, database.pool, optionsOf(`asked-for-${name}`, one, { ...SLOWLY, endGameAttackers: 1, purposeLines: ASKED_FOR,
        before: counted(now, (request) => {
          if (request.kind === "END_GAME_WRITE") writer ??= request.model;
          return request.kind === "END_GAME_CHECK" && (request.model === HAIKU || (alsoTheOther && request.model !== writer)) ? failure : null;
        }) }));
      const calls = await callsOf(run.debate.runId);
      const wrote = calls.find((call) => call.key === "COMPOSER:SYNTHESIZER:INITIAL:1")!.actor;
      const checks = calls.filter((call) => call.key.startsWith("POST_COMPOSE_R9:EVALUATOR:"));
      expect(checks[0]!.actor, name).toBe(HAIKU_REF);
      expect(new Set(checks.filter((call) => call.ok).map((call) => call.actor)), name).toEqual(new Set([alsoTheOther ? wrote : otherOf(wrote)]));
      expect((await new PostgresPathResultsRepository(database.pool).readEndGame(run.debate.runId, "first"))!.unchecked, name).toBeUndefined();
      expect((await pageOf(run.debate.runId)).state, name).not.toBe("SUPPORTED");
      expect(gates.unreached("anthropic"), name).toBeLessThan(3);
    }
  }, 1_800_000);
});

describe("a company that misses one call, with the one more try as main.ts gives it", () => {
  it("back within the minute: it checks that very point and all that follow; the next miss of the debate waits no more", async () => {
    for (const again of [false, true]) {
      const now = new Now();
      now.away.delete(HAIKU);
      let waits = 0;
      const one = runner(now, undefined, undefined, async () => { waits += 1; });
      const before = gates.unreached("anthropic");
      let asked = 0;
      const run = await runPathsDebate(harness, database.pool, optionsOf(`once-more-${again ? "twice" : "back"}`, one, { ...SLOWLY, before: counted(now, (request) => {
        if (request.model !== HAIKU || request.kind === "PROBE") return null;
        asked += 1;
        return asked === 3 || again && asked === 6 ? NOT_REACHED : null;
      }) }));
      const { points, calls, byOther } = await expectEachCheckedOnce(run.debate.runId);
      expect([waits, one.probed], String(again)).toEqual([1, [HAIKU]]);
      // Answers 1, 2 (missed, then given), 3 and 4, then the second miss.
      if (again) expect([asked, byOther]).toEqual([6, 4]);
      else expect([byOther, answersCheckedBy(calls)]).toEqual([points.length, [HAIKU_REF, HAIKU_REF, HAIKU_REF, HAIKU_REF, HAIKU_REF]]);
      expect(gates.unreached("anthropic") - before, String(again)).toBe(again ? 2 : 1);
    }
  }, 1_800_000);

  it("still away after it: the company checks that point and the rest, and its gate counts two", async () => {
    const now = new Now();
    now.away.delete(HAIKU);
    let waits = 0;
    const one = runner(now, undefined, undefined, async () => { waits += 1; });
    let asked = 0;
    const run = await runPathsDebate(harness, database.pool, optionsOf("once-more-away", one, { ...SLOWLY, before: counted(now, (request) => {
      if (request.model !== HAIKU || request.kind === "PROBE") return null;
      return (asked += 1) > 4 ? NOT_REACHED : null;
    }) }));
    const { byOther } = await expectEachCheckedOnce(run.debate.runId);
    expect([waits, asked, byOther]).toEqual([1, 6, 4]);
    expect(await gates.figures("anthropic")).toEqual({ state: "active", reason: null, count: 2 });
  }, 900_000);
});

describe("the gates, whatever the debates ask of them", () => {
  const LINE_UP = [DEEPSEEK, GLM, MIMO, QWEN, HAIKU];

  it("nobody comes back in three debates over hours of looks: two undelivered calls at most in a row, and the company checks everything", async () => {
    const now = new Now();
    const one = runner(now, LINE_UP, gates.readGate);
    let most = 0;
    const before = counted(now, () => { now.later(3); void gates.figures("deepinfra").then(({ count }) => { most = Math.max(most, count); }); return null; });
    const runs = await Promise.all(["a", "b", "c"].map((label) => runPathsDebate(harness, database.pool, optionsOf(`nobody-${label}`, one, { before, ownChecks: ownCompanyChecksOf(gates.readNow) }))));
    expect(now.ahead - now.from).toBeGreaterThan(120 * MINUTE);
    expect(one.probed.length).toBeGreaterThanOrEqual(2);
    for (const gate of ["anthropic", "deepinfra"] as const) expect((await gates.figures(gate)).state, gate).toBe("active");
    expect((await gates.figures("anthropic")).count).toBeLessThanOrEqual(2);
    expect(most).toBeLessThanOrEqual(2);
    for (const run of runs) {
      const points = await pointsOf(run.debate.runId);
      expect(points.length).toBeGreaterThan(10);
      expect(points.every((point) => point.reviews === 1 && [DS, DS_OLDER].includes(point.checker!))).toBe(true);
      expect((await callsOf(run.debate.runId)).filter((call) => ![DS, DS_OLDER].includes(call.actor))).toEqual([]);
      await expectTold(run.debate.runId);
    }
    // One of them with a dig below it that another company's AI checked: the debate says so, and never that its own answer was.
    // Over a fresh gate: the one before it counts the looks that reached nobody.
    gates.close();
    gates = realGates();
    const dug = new Now();
    dug.away.delete(HAIKU);
    const dig = (await runPathsDebate(harness, database.pool, optionsOf("nobody-dig", runner(dug), { ...SLOWLY, before: counted(dug) }))).debate.runId;
    expect([await readOtherCompanyChecked(personal, runs[0]!.debate.runId, [dig]), await readOtherCompanyChecked(personal, dig)]).toEqual(["SOME", "ANSWER"]);
  }, 1_800_000);

  it("each answers its probe and is gone at its first check, the company's other model too: the gate that carries the debate stays open, three debates at once", async () => {
    // Read as it is now, or up to a second old: that may hide a call lost a moment ago.
    for (const [name, read] of [["now", () => undefined], ["a-second-old", () => gates.readGate]] as const) {
      const now = new Now();
      now.away.clear();
      const one = runner(now, LINE_UP, read());
      const asked: string[] = [];
      let most = 0;
      const ownChecks = ownCompanyChecksOf(read() ?? gates.readFresh, undefined, now.clock);
      const before = counted(now, (request) => {
        void gates.figures("deepinfra").then(({ count }) => { most = Math.max(most, count); });
        if (!CHECKS.includes(request.kind) || request.model === DEEPSEEK) return null;
        asked.push(request.model);
        return NOT_REACHED;
      });
      const runs = await Promise.all(["a", "b", "c"].map((label) => runPathsDebate(harness, database.pool, optionsOf(`gone-${name}-${label}`, one, { before, ownChecks }))));
      expect(asked).toContain(DS_OLDER_MODEL);
      // With the module's own pauses a scripted debate may be over before anybody is named.
      if (name === "now") expect(asked.some((model) => OTHERS.includes(model))).toBe(true);
      expect(most, name).toBeLessThanOrEqual(3);
      for (const gate of ["anthropic", "deepinfra"] as const) expect((await gates.figures(gate)).state, `${name} ${gate}`).toBe("active");
      expect(gates.unreached("anthropic"), name).toBeLessThanOrEqual(1);
      for (const run of runs) {
        const points = await pointsOf(run.debate.runId);
        expect(points.every((point) => point.reviews === 1 && [DS, DS_OLDER].includes(point.checker!)), name).toBe(true);
        expect((await rows<{ terminal: string }>("SELECT terminal FROM serve.answer WHERE run_id=$1", run.debate.runId)).map((row) => row.terminal), name).toEqual(["SERVED"]);
      }
      gates.close();
      gates = realGates();
    }
  }, 1_800_000);

  it("two debates at once: one check lost in one of them; the other asks that company again once a look was answered, the first never does", async () => {
    const now = new Now();
    now.away.delete(HAIKU);
    const one = runner(now);
    const askedAt: { run: string; lookNo: number }[] = [];
    let lost: string | null = null;
    const debateIn = (label: string) => counted(now, (request) => {
      if (request.model !== HAIKU || request.kind === "PROBE") { if (lost !== null) now.later(1); return null; }
      askedAt.push({ run: label, lookNo: one.probed.length });
      if (lost === null && askedAt.length === 4) { lost = label; return NOT_REACHED; }
      return null;
    });
    const labels = ["left", "right"] as const;
    const runs = await Promise.all(labels.map((label) => runPathsDebate(harness, database.pool, optionsOf(`two-${label}`, one, { before: debateIn(label), ...SLOWLY }))));
    expect(gates.unreached("anthropic")).toBe(1);
    const losing = labels.findIndex((label) => label === lost);
    const after = askedAt.slice(4);
    // The debate that lost it asks nobody again; the other does, and only after another look.
    expect(after.filter((call) => call.run === lost)).toEqual([]);
    expect(after.length).toBeGreaterThan(0);
    // One call of it may have been under way beside the lost one; its answer is no news after the loss.
    expect(after.filter((call) => call.lookNo === askedAt[3]!.lookNo).length).toBeLessThanOrEqual(1);
    expect(after.at(-1)!.lookNo).toBeGreaterThan(askedAt[3]!.lookNo);
    for (const run of runs) await expectEachCheckedOnce(run.debate.runId);
    expect(answersCheckedBy(await callsOf(runs[losing]!.debate.runId))).not.toContain(HAIKU_REF);
    expect(answersCheckedBy(await callsOf(runs[1 - losing]!.debate.runId)).slice(3)).toEqual([HAIKU_REF, HAIKU_REF]);
    expect(await gates.figures("anthropic")).toMatchObject({ state: "active", count: 0 });
  }, 1_800_000);
});

describe("a stop in the middle of a takeover", () => {
  /** The answered checks of the points, by site: who answered. */
  const reviewed = async (runId: string) => new Map((await callsOf(runId)).filter((call) => call.ok && call.key.startsWith("JUDGE:review:")).map((call) => [call.key, call.actor]));

  it("a lost copy, taken up by another runner while the company is there, or gone: nothing checked or bought twice", async () => {
    for (const goneAfter of [false, true]) {
      const now = new Now();
      let reviews = 0;
      const back = counted(now, (request) => {
        if (request.kind === "REVIEW" && request.model !== HAIKU && (reviews += 1) === 3) { now.away.delete(HAIKU); now.later(6); }
        return null;
      });
      const first = optionsOf(`lost-${String(goneAfter)}`, runner(now), { money: hostedMoney(), before: back, ...SLOWLY });
      const { debate } = await admittedPathsRun(harness, database.pool, first);
      await lostAfterSomeCalls(world, debate, first, { kind: "REVIEW", nth: 8 });
      const before = await reviewed(debate.runId);
      expect(new Set(before.values()).has(HAIKU_REF)).toBe(true);
      if (goneAfter) now.away.add(HAIKU);
      now.later(6);
      await finished(debate, { ...first, before: counted(now), ...runner(now) });
      const after = await reviewed(debate.runId);
      for (const [site, actor] of before) expect(after.get(site), site).toBe(actor);
      const { calls, byOther } = await expectEachCheckedOnce(debate.runId);
      const others = [...before.values()].filter((actor) => actor === HAIKU_REF).length;
      if (goneAfter) expect(byOther).toBe(others);
      else expect(byOther).toBeGreaterThan(others);
      expect(answersCheckedBy(calls)).toEqual(Array.from({ length: 5 }, () => goneAfter ? DS_OLDER : HAIKU_REF));
      expect(calls.filter((call) => call.ok && call.charged > 1)).toEqual([]);
    }
  }, 1_800_000);

  it("a pause at the month's end met by its check, and Continue: the pause is no failure of that company, it goes on checking, and nothing is bought twice", async () => {
    const now = new Now();
    now.away.delete(HAIKU);
    let wall = false;
    let checks = 0;
    const one = runner(now);
    const options = optionsOf("paused", one, { ...SLOWLY, money: hostedMoney(() => wall), before: counted(now, (request) => {
      if (request.model === HAIKU && request.kind === "REVIEW" && (checks += 1) === 4) wall = true;
      return null;
    }) });
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const { composed } = await composedPathsRunner(harness, debate, options);
    expect(await composed.runner.executeWorkItem(debate.workItemId).then((result) => result, (error: unknown) => error)).toMatchObject({ kind: "MONTH_PAUSED" });
    await new Promise((resolve) => { setTimeout(resolve, 1_000); });
    const before = await reviewed(debate.runId);
    expect([...before.values()].filter((actor) => actor === HAIKU_REF).length).toBeGreaterThan(0);
    wall = false;
    expect(await continuePausedRun({ ownerRef: owner!.ownerRef, runId: debate.runId, now: new Date(Date.now() + 7_200_000) },
      new PostgresDigModelRepository(personal), { monthHasRoom: async () => true })).toEqual({ kind: "CONTINUING" });
    await lapse(world, debate.workItemId);
    await finished(debate, options);
    const after = await reviewed(debate.runId);
    for (const [site, actor] of before) expect(after.get(site), site).toBe(actor);
    const { calls } = await expectEachCheckedOnce(debate.runId);
    expect(answersCheckedBy(calls)).toEqual(Array.from({ length: 5 }, () => HAIKU_REF));
    expect(calls.filter((call) => call.ok && call.charged > 1)).toEqual([]);
  }, 900_000);
});

it("a debate of several companies never looks, and its missing company is asked nothing", async () => {
  const now = new Now();
  now.away.clear();
  const one = runner(now, [DEEPSEEK, GLM, MIMO, QWEN, HAIKU]);
  const pickedUp: string[] = [];
  const run = await runPathsDebate(harness, database.pool, { label: "takeover-several", owner: owner!, question: "preview-one-company-takeover-several",
    panelRefs: PANEL_REFS.filter((ref) => ref !== HAIKU_REF), otherCheckers: { ...one.otherCheckers, askableNow: () => { throw new Error("test: read"); } },
    returningCompanies: { pickup: (debate) => { pickedUp.push(debate.runId); return one.returningCompanies.pickup(debate); } } });
  expect(run.result.kind).toBe("COMPLETED");
  expect([pickedUp, one.probed]).toEqual([[], []]);
  expect(run.gates.requests.filter((request) => request.model === HAIKU)).toEqual([]);
}, 900_000);
