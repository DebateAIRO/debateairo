// EACH POINT OF A ONE-COMPANY DEBATE IS CHECKED ONCE. A path debate whose receipt says one company runs the review step for every point,
// its reviewer the first of an ordered list that can answer: who already answered this review, AIs of other companies the runner names,
// the company's other models, the writer's own model. On real PostgreSQL (0275's rule in force), with the REAL runner composed as main.ts
// composes it on the preview, scripted gates, one encrypted owner and, where money is read, a hosted runner's guard:
//  1. one model and two: every point one review, by the right AI, charged once; the words and the grey mark at the run's own reads;
//  2. an AI that cannot answer is followed by the next on the list; with nobody left the point is unchecked and the debate still finishes;
//  3. a copy lost in the middle of the reviews, resumed by itself or by Continue, and a pause at the month wall there: no point reviewed
//     twice, nothing bought twice, and who already answered comes first even when the list has a new head;
//  4. a one-company dig of a debate of several companies, and a further dig of that dig: their own receipts decide;
//  5. another company's AI at the head of the list: its review is taken, the point reads the normal words, and it checks the answers too.
// Integration suites are skipped by the CI gate: run this file by hand, alone. Every question and figure is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CostEnvelopeGuard, MonthWallReachedError, PostgresModelSpendStore } from "@debateai/budget";
import { publicTrustCounts, trustOfPoint } from "@debateai/contract";
import {
  PostgresDigModelRepository, PostgresDigModelRunnerRepository, PostgresDigPicksRepository, PostgresInvestigationRepository,
  PostgresPathResultsRepository, PostgresStartPathsStore, createPool, migrate, type Pool, type StoredStartPathSet
} from "@debateai/db";
import { TypedDomainError, firstCheckerKeyOfBackup } from "@debateai/kernel";
import type { ProviderCostEnvelopeSeam } from "@debateai/providers";
import { ServeRepository } from "@debateai/serve";
import { continuePausedRun } from "../../apps/api/src/month-pause.js";
import { MonthPause, monthPaused } from "../../apps/runner/src/month-pause.js";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import { trustWordsOf } from "../../apps/runner/src/trust-words.js";
import { gateStateFor, otherCompanyCheckersOf, ownCompanyChecksOf } from "../support/other-company-gates.js";
import { admittedPathsRun, composedPathsRunner, runPathsDebate, type PathsDebateOptions } from "../support/paths-run-harness.js";
import {
  DEEPSEEK, FIVE_MAKER_REFS, GLM, HAIKU, MIMO, PANEL_REFS, QWEN, TARGETS, previewDebateHarness, type AdmittedRun, type PreviewRunnerMoney
} from "../support/preview-debate-harness.js";
import { readFramedMaterial, wirePacket } from "../support/framed-packet.js";
import { laterStepContent } from "../support/gate-later-steps.js";
import { stubChatBody, stubReplyLanguage, type GateOverride, type GateRequest } from "../support/preview-gate-stubs.js";
import { reviewArtifact, withRequestDerivedBearings } from "../support/reviewBearings.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { GONE, dispatchedUntilEnded, lapse, lostAfterSomeCalls, markOf, pressedContinue, savedWork } from "../support/stopped-debate-harness.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
let logins: RlsLogins | undefined;
/** The API's login inside the person's own request, as main.ts's Continue store reads. */
let personal: Pool;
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
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); });
afterAll(async () => {
  await personal?.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

/** DeepSeek's two models: one company, two models; and an AI of another company. */
const DS = "preview:deepseek-v4-1-flash-1017";
const DS_OLDER = "preview:deepseek-v4-1-flash";
const DS_OLDER_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash";
const MIMO_REF = "preview:mimo-v2-6-pro";
const MIMO_AI = Object.freeze({ providerRef: MIMO_REF, maker: "Xiaomi", model: MIMO });
const HAIKU_AI = Object.freeze({ providerRef: "preview:claude-haiku-5-5", maker: "Anthropic", model: HAIKU });
const WITH_OLDER_DEEPSEEK = Object.freeze({ deepinfra: [GLM, DEEPSEEK, DS_OLDER_MODEL, MIMO, QWEN], anthropic: [HAIKU] });
const TWO = Object.freeze({ panelRefs: [DS, DS_OLDER], enabledModels: WITH_OLDER_DEEPSEEK });
const ONE = Object.freeze({ panelRefs: [DS] });

const rows = async (sql: string, id: string) => (await database.pool.query(sql, [id])).rows;
const options = (label: string, extra: Partial<PathsDebateOptions> = {}): PathsDebateOptions =>
  ({ label: `reviews-${label}`, owner: owner!, question: `preview-one-company-reviews-${label}`, oneCompany: true, ...extra });

/** One token, one micro: every answered request reports 100 tokens in and 50 out, so one charged call costs 150. */
const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
const ONE_CALL = 150;
/** A hosted runner's money, as main.ts composes it; `wall` true: the month's wall refuses the next walled call, as the shared wall does. */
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

/** Every AI call of a run the ledger holds, with whether it was charged. */
const callsOf = async (runId: string) => (await database.pool.query<{ site: string; key: string; actor: string; ok: boolean; sequence: string; charged: number }>(
  `SELECT entry.call_site_key || '|' || entry.actor_ref AS site, entry.call_site_key AS key, entry.actor_ref AS actor, entry.outcome = 'OK' AS ok, entry.sequence::text AS sequence,
          (SELECT count(*)::int FROM ledger.model_spend AS spend WHERE spend.run_id = entry.run_id AND spend.attempt_id = entry.attempt_id) AS charged
     FROM ledger.ledger_entry AS entry WHERE entry.run_id=$1 AND entry.action_kind='MODEL_CALL' ORDER BY entry.sequence`, [runId])).rows;
const reviewCalls = (calls: Awaited<ReturnType<typeof callsOf>>) => calls.filter((call) => call.key.startsWith("JUDGE:review:"));
const personPays = async (runId: string): Promise<number> => Number((await rows(
  `SELECT coalesce(sum(spend.charge_micros),0)::text AS n FROM ledger.model_spend AS spend WHERE spend.run_id=$1
      AND NOT EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS waived WHERE waived.attempt_id = spend.attempt_id)`, runId))[0]!.n);

type Checked = Readonly<{ node_id: string; writer: string; checker: string | null; outcome: string | null; reviews: number }>;
/** Each point in force: who wrote it, how many reviews it has, whose and what it said. */
const pointsOf = async (runId: string): Promise<readonly Checked[]> => (await rows(
  `SELECT node.node_id::text AS node_id, writer.provider_ref AS writer, checker.provider_ref AS checker, review.outcome,
          (SELECT count(*)::int FROM ledger.node_review AS every_review WHERE every_review.node_id = node.node_id) AS reviews
     FROM core.node AS node
     JOIN ledger.raw_artifact AS writer ON writer.raw_artifact_id = node.provenance_ref
     LEFT JOIN ledger.node_review AS review ON review.node_id = node.node_id
     LEFT JOIN ledger.raw_artifact AS checker ON checker.raw_artifact_id = review.review_raw_artifact_ref
    WHERE node.run_id=$1 AND node.generation_status <> 'stale' ORDER BY node.node_id`, runId)) as Checked[];
/** What the served answer and the report read of each point: its word, or the grey mark. */
async function wordsOf(runId: string) {
  const [served] = await rows("SELECT answer_id::text AS id FROM serve.answer WHERE run_id=$1", runId);
  const answer = (await new ServeRepository(database.pool).readAnswerProjection(String(served!.id), { ownerRef: owner!.ownerRef, legacyAskerId: null }))!;
  const page = new Map(answer.nodes.map((node) => {
    const placed = trustOfPoint(node, { free: false, fell: false, oneCompany: true });
    return [node.node_id.toLowerCase(), placed.mark ?? placed.trust ?? "UNCHECKED"] as const;
  }));
  const read = await trustWordsOf(database.pool, runId, false, [...page.keys()]);
  const report = new Map([...page.keys()].map((id) => [id, read.sameCompanyAgreed.has(id) ? "SAME_COMPANY_AGREED" : read.words.get(id) ?? "UNCHECKED"] as const));
  const counts = publicTrustCounts({ answer: { ...answer, tree_included: true }, one_company: true } as unknown as Parameters<typeof publicTrustCounts>[0]);
  return { answer, page, report, counts };
}

/** Each path's answer so far as stored: its fate and its word, in path order. */
const pathWordsOf = async (runId: string) => [...(await new PostgresPathResultsRepository(database.pool).readPathOutcomes(runId))]
  .sort(([left], [right]) => String(left).localeCompare(String(right))).map(([, outcome]) => ({ fate: outcome.text?.fate ?? null, trust: outcome.trust }));
/** The points marked as found, with the word each was stored with. */
const foundOf = async (runId: string) => (await rows(
  "SELECT node_id::text AS node_id, trust FROM core.path_point_mark WHERE run_id=$1 AND mark='FOUND' ORDER BY node_id", runId)) as { node_id: string; trust: string }[];

const reviewSaying = (outcome: "agree" | "dispute" | "cannot-assess", chat: string): GateOverride =>
  ({ content: withRequestDerivedBearings(reviewArtifact(outcome, ["It was read once more."]), chat) });
/** Every reviewer agrees. */
const agreeing = (request: GateRequest, chat: string): GateOverride | null => request.kind === "REVIEW" ? reviewSaying("agree", chat) : null;
/** The first of the company's other models, else the writer itself: who checks a point of `writer` when nothing fails. */
const otherOf = (writer: string): string => writer === DS ? DS_OLDER : DS;

/** Every point reviewed once, by `checkerOf` its writer. */
function expectEachReviewedOnce(points: readonly Checked[], checkerOf: (writer: string) => string): void {
  expect(points.length).toBeGreaterThan(3);
  expect(points.map((point) => [point.node_id, point.reviews, point.checker]))
    .toEqual(points.map((point) => [point.node_id, 1, checkerOf(point.writer)]));
}
/** No other step that only another company's AI could do was asked for. */
const expectOnlyReviews = (kinds: readonly string[]) => {
  for (const kind of ["PANEL", "INVESTIGATE", "VERDICT_JUDGE", "WEB_READ_TOP"]) expect(kinds.includes(kind), kind).toBe(false);
};
/** No answered call bought twice, none charged twice, and the person pays each charged call once. */
async function expectBoughtOnce(runId: string): Promise<void> {
  const answered = (await callsOf(runId)).filter((call) => call.ok);
  expect(new Set(answered.map((call) => call.site)).size).toBe(answered.length);
  const charged = answered.filter((call) => call.charged > 0);
  expect(charged.length).toBeGreaterThan(0);
  expect(charged.every((call) => call.charged === 1)).toBe(true);
  expect(reviewCalls(answered).every((call) => call.charged === 1)).toBe(true);
  expect(await personPays(runId)).toBe(charged.length * ONE_CALL);
}

describe("every point of a one-company debate is checked once", () => {
  it("one model: by the writer's own model, charged once each; a point it agreed with carries the grey mark, never a word", async () => {
    const run = await runPathsDebate(harness, database.pool, options("one", { ...ONE, money: hostedMoney(), before: agreeing }));
    const points = await pointsOf(run.debate.runId);
    expectEachReviewedOnce(points, () => DS);
    expectOnlyReviews(run.gates.requests.map((request) => request.kind));
    expect(run.gates.requests.filter((request) => request.kind === "REVIEW")).toHaveLength(points.length);
    // The reviewer is never told who wrote the point.
    for (const request of run.gates.requests.filter((entry) => entry.kind === "REVIEW")) {
      const { model: _asked, ...said } = JSON.parse(stubChatBody(request.provider, request.body)) as Record<string, unknown>;
      expect(JSON.stringify(said)).toContain("edge_bearings");
      expect(JSON.stringify(said)).not.toMatch(/deepseek/iu);
    }
    await expectBoughtOnce(run.debate.runId);
    const { answer, page, report, counts } = await wordsOf(run.debate.runId);
    expect(page.size).toBe(points.length);
    expect(new Set(page.values())).toEqual(new Set(["SAME_COMPANY_AGREED"]));
    expect(report).toEqual(page);
    expect(counts).toEqual({ sure: 0, sure_for_case: 0, still_argued: 0, didnt_hold: 0, unchecked: 0, same_company_agreed: points.length });
    expect(answer.verdict_state).not.toBe("SUPPORTED");
    // Stored too: no such point is marked found with a word, and every path stands with its word withheld.
    expect(await foundOf(run.debate.runId)).toEqual([]);
    const paths = await pathWordsOf(run.debate.runId);
    expect(paths.length).toBeGreaterThan(1);
    expect(paths).toEqual(paths.map(() => ({ fate: "HELD_UP", trust: null })));
  }, 900_000);

  it("two models: by the other model; a dispute and a check that could not tell read \"Still argued\", the rest the grey mark", async () => {
    let asked = 0;
    const run = await runPathsDebate(harness, database.pool, options("two", { ...TWO, before: (request, chat) => {
      if (request.kind !== "REVIEW") return null;
      asked += 1;
      return reviewSaying(asked === 2 ? "dispute" : asked === 3 ? "cannot-assess" : "agree", chat);
    } }));
    const points = await pointsOf(run.debate.runId);
    expectEachReviewedOnce(points, otherOf);
    expect(new Set(points.map((point) => point.writer))).toEqual(new Set([DS, DS_OLDER]));
    expect(points.filter((point) => point.outcome === "dispute")).toHaveLength(1);
    expect(points.filter((point) => point.outcome === "cannot-assess")).toHaveLength(1);
    const { page, report } = await wordsOf(run.debate.runId);
    expect(report).toEqual(page);
    for (const point of points) {
      expect(page.get(point.node_id), String(point.outcome)).toBe(point.outcome === "agree" ? "SAME_COMPANY_AGREED" : "STILL_ARGUED");
    }
  }, 900_000);

  for (const [name, checked, label] of [["whose points were agreed with", true, "CONTESTED"], ["whose points nobody could check", false, "UNSUPPORTED"]] as const) {
    it(`one path fell beside paths ${name}: the answer's label is ${label}`, async () => {
      let fallen: string | null = null;
      const run = await runPathsDebate(harness, database.pool, options(`fell-${checked ? "agreed" : "unchecked"}`, { ...ONE, before: (request, chat) => {
        if (request.kind === "REVIEW") return checked ? reviewSaying("agree", chat) : { content: "not a review" };
        if (request.kind !== "PATH_OUTCOME_WRITER") return null;
        fallen ??= chat;
        return chat !== fallen ? null
          : { content: JSON.stringify({ ...JSON.parse(laterStepContent("PATH_OUTCOME_WRITER", chat, stubReplyLanguage(chat))) as object, fate: "FELL" }) };
      } }));
      const paths = await pathWordsOf(run.debate.runId);
      expect(paths.filter((path) => path.fate === "FELL")).toEqual([{ fate: "FELL", trust: "DIDNT_HOLD" }]);
      const standing = paths.filter((path) => path.fate !== "FELL");
      expect(standing.length).toBeGreaterThan(0);
      expect(standing).toEqual(standing.map(() => ({ fate: "HELD_UP", trust: null })));
      // Checked points: a standing path's word is only withheld, so the answer stands with it. None checked: the fallen path's word decides.
      expect((await wordsOf(run.debate.runId)).answer.verdict_state).toBe(label);
    }, 900_000);
  }
});

describe("an AI that cannot check is followed by the next on the list", () => {
  for (const [name, failure, extra] of [
    ["its replies are refused", { content: "not a review" }, {}],
    ["its vendor fails", { vendorStatus: 500 }, {}],
    ["it is busy and sits out", { unbilled: true }, { resilience: true }]
  ] as const) {
    it(`${name}: the writer's own model checks`, async () => {
      const run = await runPathsDebate(harness, database.pool, options(`next-${name.replaceAll(/[^a-z]+/gu, "-")}`, { ...TWO, ...extra,
        before: (request) => request.kind === "REVIEW" && request.model === DS_OLDER_MODEL ? failure as GateOverride : null }));
      const points = await pointsOf(run.debate.runId);
      // Nobody but the older model fails: what it cannot check, and what it wrote, the newer one checks.
      expectEachReviewedOnce(points, () => DS);
      expect(points.some((point) => point.writer === DS)).toBe(true);
      expect(reviewCalls(await callsOf(run.debate.runId)).some((call) => call.actor === DS_OLDER && !call.ok)).toBe(true);
    }, 900_000);
  }

  for (const [name, failure, callConcurrency] of [
    ["every reply is refused", { content: "not a review" }, undefined],
    ["every vendor call fails", { vendorStatus: 500 }, undefined],
    ["every reply is refused, one call at a time", { content: "not a review" }, null]
  ] as const) {
    it(`nobody left on the list (${name}): every point unchecked, and the debate still finishes`, async () => {
      const run = await runPathsDebate(harness, database.pool, options(`none-${name.replaceAll(/[^a-z]+/gu, "-")}`, { ...TWO,
        ...(callConcurrency === null ? { callConcurrency } : {}), before: (request) => request.kind === "REVIEW" ? failure as GateOverride : null }));
      expect(run.result.kind).toBe("COMPLETED");
      const points = await pointsOf(run.debate.runId);
      expect(points.length).toBeGreaterThan(3);
      expect(points.map((point) => point.reviews)).toEqual(points.map(() => 0));
      // Both were asked for each point, the writer's own model after the other.
      const asked = new Map<string, Set<string>>();
      for (const call of reviewCalls(await callsOf(run.debate.runId))) asked.set(call.key, (asked.get(call.key) ?? new Set()).add(call.actor));
      expect(asked.size).toBe(points.length);
      for (const actors of asked.values()) expect(actors).toEqual(new Set([DS, DS_OLDER]));
      // Every point is still served, with no word and no mark.
      const { page, report } = await wordsOf(run.debate.runId);
      expect([...page.keys()].sort()).toEqual(points.map((point) => point.node_id).sort());
      expect(new Set(page.values())).toEqual(new Set(["UNCHECKED"]));
      expect(report).toEqual(page);
    }, 900_000);
  }

  for (const callConcurrency of [undefined, null] as const) {
    it(`an error of ours in every review${callConcurrency === null ? ", one call at a time" : ""}: every point unchecked, and the debate still finishes`, async () => {
      const run = await runPathsDebate(harness, database.pool, options(`own-error-${callConcurrency === null ? "serial" : "together"}`, { ...TWO,
        ...(callConcurrency === null ? { callConcurrency } : {}), reword: (request) => {
          if (request.callSiteKey.startsWith("JUDGE:review:")) throw new TypedDomainError("FRAMED_MATERIAL_INVALID", "made up: a check of ours refused the call");
          return request;
        } }));
      expect(run.result.kind).toBe("COMPLETED");
      const points = await pointsOf(run.debate.runId);
      expect(points.map((point) => point.reviews)).toEqual(points.map(() => 0));
      expect(run.gates.requests.filter((request) => request.kind === "REVIEW")).toEqual([]);
    }, 900_000);
  }
});

/** What the reviews of a lost copy were: the answered ones, by site. */
const answeredReviews = async (runId: string) => new Map(reviewCalls(await callsOf(runId)).filter((call) => call.ok).map((call) => [call.key, call.actor]));
const personOf = (debate: AdmittedRun) => ({ ownerRef: owner!.ownerRef, runId: debate.runId });
/** The next copy takes the debate to its end. */
async function finished(debate: AdmittedRun, opts: PathsDebateOptions) {
  const { gates, composed } = await composedPathsRunner(harness, debate, opts);
  expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
  return gates;
}

describe("a debate taken up again in the middle of its reviews", () => {
  it("a lost copy resumed: no point reviewed twice, nothing bought twice; who already answered comes first though the list has a new head", async () => {
    const opts = options("resumed", { ...TWO, money: hostedMoney() });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts, { kind: "REVIEW", nth: 4 });
    const before = await answeredReviews(debate.runId);
    expect(before.size).toBeGreaterThan(0);
    // An AI of another company can be asked by now: it heads the list of every check not answered yet.
    await finished(debate, { ...opts, otherCheckers: () => [MIMO_AI] });
    const after = await answeredReviews(debate.runId);
    for (const [site, actor] of before) expect(after.get(site), site).toBe(actor);
    const points = await pointsOf(debate.runId);
    expect(points.map((point) => point.reviews)).toEqual(points.map(() => 1));
    const byFirstCopy = points.filter((point) => point.checker !== MIMO_REF);
    expect(byFirstCopy.length).toBe(before.size);
    expect(byFirstCopy.map((point) => point.checker)).toEqual(byFirstCopy.map((point) => otherOf(point.writer)));
    expect(points.length).toBeGreaterThan(byFirstCopy.length);
    await expectBoughtOnce(debate.runId);
  }, 900_000);

  for (const [name, failure, everyone] of [
    ["one AI's vendor failing", { vendorStatus: 500 }, false],
    ["one AI's replies refused", { content: "not a review" }, false],
    ["every AI's vendor failing", { vendorStatus: 500 }, true]
  ] as const) {
    it(`a lost copy resumed, ${name} there: the list goes on where it was, and the debate finishes`, async () => {
      const label = `lost-${name.replaceAll(/[^a-z]+/gu, "-")}`;
      const opts = options(label, { ...TWO, before: (request) => request.kind === "REVIEW" && (everyone || request.model === DS_OLDER_MODEL)
        ? failure as GateOverride : null });
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      // Lost at the first call after the points' own: every review was tried.
      await lostAfterSomeCalls(world, debate, opts, "PATH_OUTCOME_WRITER");
      const tried = reviewCalls(await callsOf(debate.runId));
      expect(tried.some((call) => call.actor === DS_OLDER && !call.ok)).toBe(true);
      await finished(debate, opts);
      const points = await pointsOf(debate.runId);
      expect(points.length).toBeGreaterThan(3);
      expect(points.map((point) => [point.reviews, point.checker])).toEqual(points.map(() => everyone ? [0, null] : [1, DS]));
      const answered = reviewCalls(await callsOf(debate.runId)).filter((call) => call.ok);
      expect(new Set(answered.map((call) => call.site)).size).toBe(answered.length);
    }, 900_000);
  }

  it("copies lost again and again, every AI's tries at every point spent: nobody is asked again though they answer now, and the debate finishes", async () => {
    const failing = options("spent", { ...TWO, before: (request) => request.kind === "REVIEW" ? { vendorStatus: 500 } : null });
    const { debate } = await admittedPathsRun(harness, database.pool, failing);
    // Each copy spends one try and its one later retry of each AI at each point; the second passes the three tries a step has.
    await lostAfterSomeCalls(world, debate, failing, "PATH_OUTCOME_WRITER");
    await lostAfterSomeCalls(world, debate, failing, "PATH_OUTCOME_WRITER");
    // How often each AI was asked at each point. A copy is lost while another path's last points may still be at their checks, so not
    // every point need have spent every try; the ones that have are those this case is about.
    const triesOf = async () => {
      const tries = new Map<string, number>();
      for (const call of reviewCalls(await callsOf(debate.runId))) tries.set(call.site, (tries.get(call.site) ?? 0) + 1);
      return tries;
    };
    const before = await triesOf();
    const spentKeys = [...new Set([...before.keys()].map((site) => site.split("|")[0]!))]
      .filter((key) => [DS, DS_OLDER].every((actor) => (before.get(`${key}|${actor}`) ?? 0) >= 3));
    // How many is the pace of the run they were lost in; one is enough for what follows to say something.
    expect(spentKeys.length).toBeGreaterThan(0);
    await finished(debate, options("spent", TWO));
    const after = await triesOf();
    for (const key of spentKeys) for (const actor of [DS, DS_OLDER]) expect(after.get(`${key}|${actor}`), key).toBe(before.get(`${key}|${actor}`));
    // Those points stay unchecked; every other one was checked at most once.
    const points = await pointsOf(debate.runId);
    expect(points.filter((point) => point.reviews === 0).length).toBeGreaterThanOrEqual(spentKeys.length);
    expect(points.every((point) => point.reviews <= 1)).toBe(true);
    const { page } = await wordsOf(debate.runId);
    for (const point of points) expect(page.get(point.node_id) === "UNCHECKED", point.node_id).toBe(point.reviews === 0);
  }, 900_000);

  it("one AI's tries at a point spent over two lost copies, the other's answer there on record: that answer is used, though nobody answers now", async () => {
    // As on the live site, where each AI's tries at a step are counted apart.
    const nobody = options("spent-one", { ...TWO, resilience: true, before: (request) => request.kind === "REVIEW" ? { vendorStatus: 500 } : null });
    const { debate } = await admittedPathsRun(harness, database.pool, nobody);
    await lostAfterSomeCalls(world, debate, nobody, "PATH_OUTCOME_WRITER");
    await lostAfterSomeCalls(world, debate, options("spent-one", { ...TWO, resilience: true,
      before: (request) => request.kind === "REVIEW" && request.model === DS_OLDER_MODEL ? { vendorStatus: 500 } : null }), "PATH_OUTCOME_WRITER");
    const calls = reviewCalls(await callsOf(debate.runId));
    const answered = await answeredReviews(debate.runId);
    expect(new Set(answered.values())).toEqual(new Set([DS]));
    // Points where the first AI asked spent every try before the other answered.
    expect([...answered.keys()].filter((key) => calls.filter((call) => call.key === key && call.actor === DS_OLDER).length >= 3).length).toBeGreaterThan(0);
    await finished(debate, nobody);
    expect(await answeredReviews(debate.runId)).toEqual(answered);
    expect((await pointsOf(debate.runId)).filter((point) => point.checker === DS)).toHaveLength(answered.size);
  }, 900_000);

  it("a debate that failed there, and Continue: the same", async () => {
    const opts = options("continued", { ...TWO, money: hostedMoney() });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts, { kind: "REVIEW", nth: 5 });
    const before = await answeredReviews(debate.runId);
    expect(before.size).toBeGreaterThan(0);
    const saved = await savedWork(world, debate.runId);
    const ended = await dispatchedUntilEnded(world, debate, { ...opts, probeScripts: { [DEEPSEEK]: GONE, [DS_OLDER_MODEL]: GONE } });
    expect(ended).toMatchObject({ asked: 0, mark: "CONTINUABLE", served: [] });
    expect(await savedWork(world, debate.runId)).toEqual(saved);
    expect(await pressedContinue(world, personOf(debate))).toEqual({ kind: "CONTINUING" });
    await finished(debate, opts);
    const after = await answeredReviews(debate.runId);
    for (const [site, actor] of before) expect(after.get(site), site).toBe(actor);
    expectEachReviewedOnce(await pointsOf(debate.runId), otherOf);
    await expectBoughtOnce(debate.runId);
    expect(await markOf(world, personOf(debate))).toBeNull();
  }, 900_000);

  it("a pause met while checks wait for their turn, the company's own or another company's, and Continue at once: none of them leaves the copy that ended", async () => {
    // Each check reads its gate's state before it leaves: from the wall on, those answers come only a while after the debate met it. They
    // come before the copy is waited for: a paused copy may end only once the calls it sent have ended.
    for (const name of ["own", "other"] as const) {
      let wall = false;
      let reviews = 0;
      let waiting = 0;
      let answerGates = (): void => undefined;
      let held: Promise<void> | null = null;
      const readGate = async (gate: string) => {
        await new Promise((resolve) => { setTimeout(resolve, 200); });
        if (held !== null) { waiting += 1; await held; }
        return gateStateFor(gate);
      };
      const metTheWall = (): boolean => {
        if (!wall) return false;
        wall = false;
        held = new Promise((resolve) => { answerGates = resolve; });
        return true;
      };
      const opts = options(`turns-${name}`, { ...TWO, ...(name === "own" ? { ownChecks: ownCompanyChecksOf(readGate) }
        : { otherCheckers: otherCompanyCheckersOf(() => [{ ...MIMO_AI, seenAt: Date.now() }], readGate) }), money: hostedMoney(metTheWall), before: (request) => {
        if (request.kind === "REVIEW" && (reviews += 1) === 3) wall = true;
        return null;
      } });
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      const { composed } = await composedPathsRunner(harness, debate, opts);
      const paused = composed.runner.executeWorkItem(debate.workItemId);
      paused.catch(() => undefined);
      await expect.poll(() => waiting, { timeout: 300_000, interval: 100 }).toBeGreaterThan(0);
      // A check that was already being sent when the debate paused still reaches the gate.
      await new Promise((resolve) => { setTimeout(resolve, 2_000); });
      // One that waits out the second after the call before it reads its gate only then.
      for (let tenth = 0; waiting === 0 && tenth < 40; tenth += 1) await new Promise((resolve) => { setTimeout(resolve, 100); });
      const left = reviews;
      answerGates();
      expect(await paused, name).toMatchObject({ kind: "MONTH_PAUSED" });
      expect(await continuePausedRun({ ...personOf(debate), now: new Date(Date.now() + 7_200_000) }, new PostgresDigModelRepository(personal),
        { monthHasRoom: async () => true }), name).toEqual({ kind: "CONTINUING" });
      await new Promise((resolve) => { setTimeout(resolve, 4_000); });
      expect(reviews, name).toBe(left);
    }
  }, 900_000);

  it("the month wall there: the debate pauses, no review is asked past it, and Continue in the new month finishes the rest", async () => {
    let wall = false;
    let reviews = 0;
    const opts = options("wall", { ...TWO, money: hostedMoney(() => wall), before: (request) => {
      if (request.kind === "REVIEW" && (reviews += 1) === 3) wall = true;
      return null;
    } });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    const first = await composedPathsRunner(harness, debate, opts);
    const stopped = await first.composed.runner.executeWorkItem(debate.workItemId).then((result) => result, (error: unknown) => error);
    expect(stopped).toMatchObject({ kind: "MONTH_PAUSED" });
    const store = new PostgresDigModelRunnerRepository(database.pool);
    expect((await store.readPause(debate.runId))?.state).toBe("PAUSED");
    expect(await rows("SELECT terminal FROM serve.answer WHERE run_id=$1", debate.runId)).toEqual([]);
    const before = await answeredReviews(debate.runId);
    expect(before.size).toBeGreaterThan(0);
    wall = false;
    expect(await continuePausedRun({ ...personOf(debate), now: new Date(Date.now() + 7_200_000) }, new PostgresDigModelRepository(personal),
      { monthHasRoom: async () => true })).toEqual({ kind: "CONTINUING" });
    await lapse(world, debate.workItemId);
    await finished(debate, opts);
    const after = await answeredReviews(debate.runId);
    for (const [site, actor] of before) expect(after.get(site), site).toBe(actor);
    expectEachReviewedOnce(await pointsOf(debate.runId), otherOf);
    await expectBoughtOnce(debate.runId);
  }, 900_000);
});

/** A dig's one pick, its one path. */
function digSet(runId: string, question: string): StoredStartPathSet {
  return Object.freeze({ runId, source: "DIG_PICKS", width: 1, chosenBy: "PERSON", carryOnToReport: false, menu: null, paths: Object.freeze([
    Object.freeze({ pathId: "b1", pathNo: 1, author: "AI_SUGGESTION", title: "T1", question,
      viewpoints: Object.freeze([Object.freeze({ viewpointId: null, pickNo: 1, title: null, question, own: false })]), ownWords: Object.freeze([]) })
  ]) });
}
/** A one-company dig under `place` of a debate or of an earlier dig, run to its end. */
async function oneCompanyDig(label: string, parentRunId: string, place: string, digLevel: number) {
  const opts = options(label, { ...TWO, paths: 1, source: "DIG_PICKS", sealSet: false, before: agreeing });
  const { debate } = await admittedPathsRun(harness, database.pool, opts);
  const text = "Do winter crossings fall by half?";
  expect(await new PostgresStartPathsStore(database.pool).recordStartPaths(digSet(debate.runId, text))).toBe("RECORDED");
  expect(await new PostgresInvestigationRepository(database.pool).join({ ownerRef: owner!.ownerRef, parentRunId, childRunId: debate.runId,
    places: [`path:${place}`], mode: "quick" })).toMatchObject({ outcome: "JOINED", digLevel });
  expect(await new PostgresDigPicksRepository(database.pool).record({ ownerRef: owner!.ownerRef, runId: debate.runId, parentRunId, positionRef: place,
    picks: [{ kind: "NEEDS_MORE_WEB", suggestionId: "sg-1", place: `path:${place}`, author: "AI_SUGGESTION", text }] })).toBe("RECORDED");
  await finished(debate, opts);
  return debate.runId;
}

describe("a one-company dig", () => {
  it("of a debate of several companies, and a further dig of that dig: each point of theirs checked once by the company; the debate's own untouched", async () => {
    const parent = await runPathsDebate(harness, database.pool, { label: "reviews-dig-parent", owner: owner!, question: "preview-reviews-dig-parent", panelRefs: FIVE_MAKER_REFS });
    const parentId = parent.debate.runId;
    const parentPoints = await pointsOf(parentId);
    // The debate of several companies: no point of it is checked by its writer.
    expect(parentPoints.every((point) => point.reviews === 1 && point.checker !== point.writer)).toBe(true);
    const digId = await oneCompanyDig("dig", parentId, "b2", 1);
    const further = await oneCompanyDig("dig-further", digId, "b1", 2);
    for (const runId of [digId, further]) {
      expect((await rows("SELECT envelope_basis->'one_company' AS one FROM core.run WHERE run_id=$1", runId))[0]!.one).toBe(true);
      const points = await pointsOf(runId);
      expect(points.length).toBeGreaterThan(0);
      expect(points.map((point) => [point.reviews, point.checker])).toEqual(points.map((point) => [1, otherOf(point.writer)]));
      expect(new Set((await wordsOf(runId)).page.values())).toEqual(new Set(["SAME_COMPANY_AGREED"]));
    }
    expect(await pointsOf(parentId)).toEqual(parentPoints);
  }, 1_800_000);
});

describe("another company's AI at the head of the list", () => {
  it("reviews every point, reads as a normal check, and checks the answers", async () => {
    const run = await runPathsDebate(harness, database.pool, options("other-company", { ...TWO, otherCheckers: () => [MIMO_AI], money: hostedMoney(),
      before: agreeing }));
    const points = await pointsOf(run.debate.runId);
    expectEachReviewedOnce(points, () => MIMO_REF);
    expect(points.every((point) => point.writer !== MIMO_REF)).toBe(true);
    await expectBoughtOnce(run.debate.runId);
    const { page, report } = await wordsOf(run.debate.runId);
    expect(report).toEqual(page);
    expect(new Set(page.values())).toEqual(new Set(["SURE_FOR_CASE"]));
    const checkers = (await callsOf(run.debate.runId)).filter((call) => call.ok && /^(PATH_OUTCOME:CHECKER|POST_COMPOSE_R9):/u.test(call.key));
    expect(checkers.length).toBeGreaterThan(3);
    expect(new Set(checkers.map((call) => call.actor))).toEqual(new Set([MIMO_REF]));
  }, 900_000);

  it("named only once the answers start: the points are the company's, the answers' checks the other company's", async () => {
    let answers = false;
    const run = await runPathsDebate(harness, database.pool, options("other-late", { ...TWO, otherCheckers: () => answers ? [MIMO_AI] : [],
      before: (request: GateRequest) => { if (request.kind === "PATH_OUTCOME_WRITER") answers = true; return null; } }));
    const ok = (await callsOf(run.debate.runId)).filter((call) => call.ok);
    expect(reviewCalls(ok).some((call) => call.actor !== MIMO_REF)).toBe(true);
    // The main answer's step starts after the paths' answers: its checker is picked then.
    expect(new Set(ok.filter((call) => call.key.startsWith("POST_COMPOSE_R9:")).map((call) => call.actor))).toEqual(new Set([MIMO_REF]));
  }, 900_000);

  it("named while checks wait for their place: those are offered to it, not sent to the company's own; one gone again at that moment leaves no point unchecked", async () => {
    for (const [name, isNamed] of [["stays", () => true], ["comes-and-goes", (read: number) => read % 2 === 1]] as const) {
      let sent = 0;
      let read = 0;
      const run = await runPathsDebate(harness, database.pool, options(`other-queued-${name}`, { ...TWO, callConcurrency: null, money: hostedMoney(),
        // One call at a time: when the third check leaves, the others of the debate wait for their place, each with an AI of the company.
        otherCheckers: () => sent >= 3 && isNamed(read += 1) ? [MIMO_AI] : [],
        before: (request, chat) => { if (request.kind === "REVIEW") sent += 1; return agreeing(request, chat); } }));
      const points = await pointsOf(run.debate.runId);
      expect(points.map((point) => point.reviews), name).toEqual(points.map(() => 1));
      const own = points.filter((point) => point.checker !== MIMO_REF);
      expect(own.map((point) => point.checker), name).toEqual(own.map((point) => otherOf(point.writer)));
      if (name === "stays") expect(own).toHaveLength(3);
      // Each check was sent to one AI, once.
      const calls = reviewCalls(await callsOf(run.debate.runId));
      expect(new Set(calls.map((call) => call.key)).size, name).toBe(calls.length);
      expect(calls, name).toHaveLength(points.length);
      await expectBoughtOnce(run.debate.runId);
    }
  }, 1_800_000);

  it("that cannot answer: the company's other model checks, as without it", async () => {
    const run = await runPathsDebate(harness, database.pool, options("other-fails", { ...TWO, otherCheckers: () => [MIMO_AI],
      before: (request) => request.kind === "REVIEW" && request.model === MIMO ? { vendorStatus: 500 } : null }));
    expectEachReviewedOnce(await pointsOf(run.debate.runId), otherOf);
  }, 900_000);

  it("that cannot use its answer on one point, then does not answer: the company's own AI checks that point and every point from then on, and each mark follows who really checked", async () => {
    // The points it was asked to review, one after another; asked to repair its reply, it is still on the same one.
    let asked = 0;
    const reviewedBy = (failing: (at: number) => GateOverride | null) => (request: GateRequest, chat: string): GateOverride | null => {
      if (request.kind !== "REVIEW") return null;
      if (request.model !== MIMO) return reviewSaying("agree", chat);
      if (!readFramedMaterial(wirePacket(chat)).fields.some((field) => field.name === "machine_rejection_code")) asked += 1;
      return failing(asked - 1) ?? reviewSaying("agree", chat);
    };
    const one = { ...TWO, otherCheckers: () => [MIMO_AI], callConcurrency: null };
    await runPathsDebate(harness, database.pool, options("other-counts", { ...one, before: reviewedBy(() => null) }));
    const all = asked;
    asked = 0;
    expect(all).toBeGreaterThan(4);
    // A reply nobody can use says nothing of the next point; a server error passes the AI over until it is seen answering again.
    const fails = Math.floor(all / 2);
    const failures = new Map<number, GateOverride>([[1, { content: "not a review" }], [fails, { vendorStatus: 500 }]]);
    const run = await runPathsDebate(harness, database.pool, options("other-fails-some", { ...one, before: reviewedBy((at) => failures.get(at) ?? null) }));
    expect(asked).toBe(fails + 1);
    const points = await pointsOf(run.debate.runId);
    expect(points.map((point) => point.reviews)).toEqual(points.map(() => 1));
    const own = points.filter((point) => point.checker !== MIMO_REF);
    expect(points).toHaveLength(all);
    expect(own).toHaveLength(all - fails + 1);
    expect(own.map((point) => point.checker)).toEqual(own.map((point) => otherOf(point.writer)));
    const { page, report } = await wordsOf(run.debate.runId);
    expect(report).toEqual(page);
    for (const point of points) expect(page.get(point.node_id)).toBe(point.checker === MIMO_REF ? "SURE_FOR_CASE" : "SAME_COMPANY_AGREED");
  }, 900_000);

  /** Who answered each check of an answer of the debate and of its story, by the check's own site (a backup's under the same one). */
  const answerChecksOf = async (runId: string) => {
    const checks = (await callsOf(runId)).filter((call) => /^(PATH_OUTCOME:CHECKER|POST_COMPOSE_R9:EVALUATOR|STORY:CHECKER):/u.test(call.key));
    const siteOf = (key: string): string => firstCheckerKeyOfBackup(key) ?? key;
    return new Map([...new Set(checks.map((call) => siteOf(call.key)))].sort()
      .map((site) => [site, checks.filter((call) => call.ok && siteOf(call.key) === site).map((call) => call.actor)] as const));
  };
  const ANSWER_CHECKS = ["PATH_OUTCOME_CHECKER", "REPORT_ANSWER_CHECK", "STORY_PATHS_CHECK"];

  it("that cannot check one path's answer: the company's own checker does, and the other answers stay the other company's", async () => {
    let failing: string | null = null;
    const run = await runPathsDebate(harness, database.pool, options("other-one-answer", { ...TWO, otherCheckers: () => [MIMO_AI], before: (request, chat) => {
      if (request.kind !== "PATH_OUTCOME_CHECKER" || request.model !== MIMO) return agreeing(request, chat);
      const path = readFramedMaterial(wirePacket(chat)).fields.find((field) => field.name === "path")!.content;
      failing ??= path;
      return path === failing ? { content: "not a check" } : null;
    } }));
    const checks = [...(await answerChecksOf(run.debate.runId)).values()];
    expect(checks).toHaveLength(5);
    expect(checks.filter((by) => by.join() === MIMO_REF)).toHaveLength(4);
    expect(checks.filter((by) => by.join() === DS_OLDER)).toHaveLength(1);
  }, 900_000);

  it("that can check no answer (unreachable, a server error, no money, an unusable reply, two of them): the company's own checker checks each path's answer, the main answer and the story", async () => {
    for (const [name, panel, heads, failure, own] of [
      ["unreachable", TWO, [MIMO_AI], { gateRefuses: "PROVIDER_NOT_REACHED" }, DS_OLDER],
      ["a server error", TWO, [MIMO_AI], { vendorStatus: 500 }, DS_OLDER],
      ["no money at its gate", TWO, [MIMO_AI], { gateRefuses: "PREVIEW_TEST_AUTHORITY_STOPPED" }, DS_OLDER],
      ["one model, which wrote the answer", ONE, [MIMO_AI], { content: "not a check" }, DS],
      ["two other companies", TWO, [HAIKU_AI, MIMO_AI], { vendorStatus: 500 }, DS_OLDER]
    ] as const) {
      const run = await runPathsDebate(harness, database.pool, options(`other-answers-${name.replaceAll(/[^a-z]+/gu, "-")}`, { ...panel, otherCheckers: () => heads,
        before: (request, chat) => ANSWER_CHECKS.includes(request.kind) && (request.model === MIMO || request.model === HAIKU) ? failure : agreeing(request, chat) }));
      const checks = await answerChecksOf(run.debate.runId);
      if (name === "unreachable") {
        // MiMo stands behind the company's own gate: while that gate counts its call, the writer's own model checks in place of the other one.
        for (const [key, by] of checks) expect([[DS], [DS_OLDER]], key).toContainEqual(by);
        expect((await pathWordsOf(run.debate.runId)).map((path) => path.fate), name).toEqual(["HELD_UP", "HELD_UP", "HELD_UP"]);
        continue;
      }
      expect([...checks.keys()].map((key) => key.split(":")[0]), name).toEqual(["PATH_OUTCOME", "PATH_OUTCOME", "PATH_OUTCOME", "POST_COMPOSE_R9", "STORY"]);
      expect([...checks.values()], name).toEqual([...checks.keys()].map(() => [own]));
      expect((await pathWordsOf(run.debate.runId)).map((path) => path.fate), name).toEqual(["HELD_UP", "HELD_UP", "HELD_UP"]);
      // The story's row names who really checked it.
      expect(await rows("SELECT outcome, checker_lineage->>'provider_ref' AS checker FROM serve.answer_story WHERE run_id=$1", run.debate.runId), name)
        .toEqual([{ outcome: "READY", checker: own }]);
    }
  }, 1_800_000);

  it("that is busy: it sits out after its first call, the company checks every point, and the debate goes on arguing", async () => {
    const run = await runPathsDebate(harness, database.pool, options("other-busy", { ...TWO, otherCheckers: () => [MIMO_AI], resilience: true, callConcurrency: null,
      before: (request) => request.kind === "REVIEW" && request.model === MIMO ? { unbilled: true } : null }));
    expect(run.result.kind).toBe("COMPLETED");
    expectEachReviewedOnce(await pointsOf(run.debate.runId), otherOf);
    expect(new Set(reviewCalls(await callsOf(run.debate.runId)).filter((call) => call.actor === MIMO_REF).map((call) => call.key)).size).toBe(1);
    // Not one of those who argue: its absence never reads as too few left to argue.
    expect((await pathWordsOf(run.debate.runId)).every((path) => path.fate === "HELD_UP")).toBe(true);
  }, 900_000);

  it("named for a debate of several companies: never read", async () => {
    let read = 0;
    const run = await runPathsDebate(harness, database.pool, { label: "reviews-several", owner: owner!, question: "preview-reviews-several", panelRefs: PANEL_REFS,
      otherCheckers: () => { read += 1; return [MIMO_AI]; } });
    expect(run.result.kind).toBe("COMPLETED");
    expect(read).toBe(0);
  }, 900_000);
});
