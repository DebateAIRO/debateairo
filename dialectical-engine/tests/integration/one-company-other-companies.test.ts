// WHAT ONE-COMPANY DEBATES DO TO THE OTHER COMPANIES' GATES, AND WHO CHECKS WHEN CHECKERS FAIL. Whole path debates on real PostgreSQL with
// the REAL runner, call policy, lane and sit-out book, scripted vendors, and every call counted by the two REAL gate programs (offline):
//  1. another company's AI whose vendor cannot be reached: at most one undelivered call per gate, whatever the debate asks of it, none at a
//     gate that already counts one, one between debates that run together; every point and answer is still checked by the debate's company;
//  2. an answer whose checker fails is checked by the next on the list, to the writer's own model: the person gets every answer;
//  3. a real stop of the person's limit or of the site's money stops the debate also when it is met at another company's AI, and an error
//     of ours is not carried on to the next AI.
// Integration suites are skipped by the CI gate: run this file by hand, alone. Every question and figure is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@debateai/db";
import { TypedDomainError, firstCheckerKeyOfBackup } from "@debateai/kernel";
import type { ProviderCallRequest, ProviderCallResult, ProviderCostEnvelopeSeam } from "@debateai/providers";
import { runPathsDebate, type PathsDebateOptions } from "../support/paths-run-harness.js";
import { gateStateFor, otherCompanyCheckersOf, ownCompanyChecksOf, realGates, type NamedForTest, type RealGate } from "../support/other-company-gates.js";
import {
  DEEPSEEK, GLM, HAIKU, MIMO, QWEN, TARGETS, previewDebateHarness, type PreviewRunnerMoney
} from "../support/preview-debate-harness.js";
import type { GateOverride, GateRequest } from "../support/preview-gate-stubs.js";
import { reviewArtifact, withRequestDerivedBearings } from "../support/reviewBearings.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
let gates: ReturnType<typeof realGates> | undefined;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
}, 600_000);
afterEach(async () => {
  gates?.close();
  gates = undefined;
  await Promise.all(stubClosers.splice(0).map((close) => close()));
});
afterAll(async () => {
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

const DS = "preview:deepseek-v4-1-flash-1017";
const DS_OLDER = "preview:deepseek-v4-1-flash";
const DS_OLDER_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash";
const MIMO_AI = Object.freeze({ providerRef: "preview:mimo-v2-6-pro", maker: "Xiaomi", model: MIMO });
const HAIKU_AI = Object.freeze({ providerRef: "preview:claude-haiku-5-5", maker: "Anthropic", model: HAIKU });
const QWEN_AI = Object.freeze({ providerRef: "preview:qwen-3-8-flash", maker: "Alibaba", model: QWEN });
const ENABLED = Object.freeze({ deepinfra: [GLM, DEEPSEEK, DS_OLDER_MODEL, MIMO, QWEN], anthropic: [HAIKU] });
const TWO = Object.freeze({ panelRefs: [DS, DS_OLDER], enabledModels: ENABLED, oneCompany: true as const, resilience: true });
const ANSWER_CHECKS: readonly string[] = ["PATH_OUTCOME_CHECKER", "REPORT_ANSWER_CHECK", "STORY_PATHS_CHECK"];
const isCheck = (request: GateRequest) => request.kind === "REVIEW" || ANSWER_CHECKS.includes(request.kind);
const isOther = (request: GateRequest) => request.model === HAIKU || request.model === MIMO || request.model === QWEN;
const NOT_REACHED: GateOverride = Object.freeze({ gateRefuses: "PROVIDER_NOT_REACHED" });

type Before = NonNullable<PathsDebateOptions["before"]>;
const agreeing: Before = (request, chat) => request.kind === "REVIEW"
  ? { content: withRequestDerivedBearings(reviewArtifact("agree", ["It was read once more."]), chat) } : null;
/** Each call of the debate also counted by its real gate, delivered unless `fail` says that its company could not be reached. */
const counted = (fail: (request: GateRequest) => GateOverride | null): Before => (request, chat) => {
  const answer = fail(request);
  const unreached = answer !== null && "gateRefuses" in answer && answer.gateRefuses === "PROVIDER_NOT_REACHED";
  // The real gate's own settings name one DeepSeek model: both stand on its count, which is per gate.
  if (request.kind !== "PROBE" && (answer === null || unreached)) {
    void gates!.call(request.provider as RealGate, request.model === DS_OLDER_MODEL ? DEEPSEEK : request.model, !unreached);
  }
  return answer ?? agreeing(request, chat);
};
const debateOf = (label: string, extra: Partial<PathsDebateOptions>) => runPathsDebate(harness, database.pool,
  { label: `others-${label}`, owner: owner!, question: `preview-one-company-others-${label}`, ...extra });

type Run = Awaited<ReturnType<typeof runPathsDebate>>;
const rows = async (sql: string, runId: string) => (await database.pool.query(sql, [runId])).rows;
/** Who reviewed the points (each once), who checked each answer, whether every answer was written, and the story's row. */
async function checkedBy(run: Run) {
  const runId = run.debate.runId;
  const points = await rows(`SELECT writer.provider_ref AS writer, checker.provider_ref AS checker FROM core.node AS node
      JOIN ledger.raw_artifact AS writer ON writer.raw_artifact_id = node.provenance_ref
      LEFT JOIN ledger.node_review AS review ON review.node_id = node.node_id
      LEFT JOIN ledger.raw_artifact AS checker ON checker.raw_artifact_id = review.review_raw_artifact_ref
     WHERE node.run_id=$1 AND node.generation_status <> 'stale'`, runId) as { writer: string; checker: string | null }[];
  const checks = run.calls.filter((call) => /^(PATH_OUTCOME:CHECKER|POST_COMPOSE_R9:EVALUATOR|STORY:CHECKER):/u.test(call.call_site_key) && call.outcome === "OK");
  const answers = new Map(checks.map((call) => [firstCheckerKeyOfBackup(call.call_site_key) ?? call.call_site_key, call.actor_ref] as const));
  return {
    points, answers: [...answers.keys()].sort().map((key) => answers.get(key)!),
    paths: (await rows("SELECT state FROM core.path_outcome WHERE run_id=$1 ORDER BY path_id", runId)).map((row) => row.state as string),
    served: (await rows("SELECT terminal FROM serve.answer WHERE run_id=$1", runId)).map((row) => row.terminal as string),
    story: await rows("SELECT outcome, checker_lineage->>'provider_ref' AS checker FROM serve.answer_story WHERE run_id=$1", runId)
  };
}
const otherOf = (writer: string): string => writer === DS ? DS_OLDER : DS;
/** The whole debate checked by the company alone, its answers by `checker`, and everything served. */
async function expectCompanyCheckedAll(run: Run, checker: string, name = ""): Promise<void> {
  const by = await checkedBy(run);
  expect(by.points.length, name).toBeGreaterThan(10);
  expect(by.points.map((point) => point.checker), name).toEqual(by.points.map((point) => otherOf(point.writer)));
  expect(by.answers, name).toEqual([checker, checker, checker, checker, checker]);
  expect(by.paths, name).toEqual(["READY", "READY", "READY"]);
  expect(by.served, name).toEqual(["SERVED"]);
  expect(by.story, name).toEqual([{ outcome: "READY", checker }]);
}
/** Every point and answer checked by one of the company's models and everything served: which one also hangs on when a gate's count was read. */
async function expectEverythingChecked(run: Run, name = ""): Promise<void> {
  const by = await checkedBy(run);
  expect(by.points.length, name).toBeGreaterThan(10);
  expect([...by.points.map((point) => point.checker), ...by.answers].filter((ref) => ref !== DS && ref !== DS_OLDER), name).toEqual([]);
  expect([by.answers.length, by.paths, by.served, by.story.map((row) => row.outcome)], name).toEqual([5, ["READY", "READY", "READY"], ["SERVED"], ["READY"]]);
}
const shared = (named: () => readonly NamedForTest[]) => otherCompanyCheckersOf(named, gates!.readGate);

describe("other companies whose vendor cannot be reached", () => {
  it("one or two of them, at the points or only at the answers: one undelivered call per gate, and the company checks everything", async () => {
    for (const [name, heads, failsAt, undelivered] of [
      ["one", [HAIKU_AI], isCheck, { anthropic: 1, deepinfra: 0 }],
      ["one-at-the-answers", [HAIKU_AI], (request: GateRequest) => ANSWER_CHECKS.includes(request.kind), { anthropic: 1, deepinfra: 0 }],
      // MiMo stands behind the gate that also carries DeepSeek, the company that writes.
      ["two", [HAIKU_AI, MIMO_AI], isCheck, { anthropic: 1, deepinfra: 1 }],
      ["three-two-behind-one-gate", [HAIKU_AI, MIMO_AI, QWEN_AI], isCheck, { anthropic: 1, deepinfra: 1 }]
    ] as const) {
      gates = realGates();
      const run = await debateOf(`unreached-${name}`, { ...TWO, otherCheckers: shared(() => heads),
        before: counted((request) => isOther(request) && failsAt(request) ? NOT_REACHED : null) });
      expect({ anthropic: gates.unreached("anthropic"), deepinfra: gates.unreached("deepinfra") }, name).toEqual(undelivered);
      expect(await gates.figures("anthropic"), name).toEqual({ state: "active", reason: null, count: 1 });
      expect(await gates.figures("deepinfra"), name).toEqual({ state: "active", reason: null, count: 0 });
      if (name === "one") await expectCompanyCheckedAll(run, DS_OLDER, name);
      else if (name !== "one-at-the-answers") await expectEverythingChecked(run, name);
      else expect((await checkedBy(run)).answers).toEqual([DS_OLDER, DS_OLDER, DS_OLDER, DS_OLDER, DS_OLDER]);
      gates.close();
    }
  }, 1_800_000);

  it("a gate that already counts 3 or 4 undelivered calls: none is added, and nothing is asked of it", async () => {
    for (const before of [3, 4]) {
      gates = realGates();
      await gates.alreadyAt("anthropic", HAIKU, before);
      const run = await debateOf(`already-${String(before)}`, { ...TWO, otherCheckers: shared(() => [HAIKU_AI]),
        before: counted((request) => isOther(request) ? NOT_REACHED : null) });
      expect(gates.sent.anthropic).toEqual([]);
      expect(await gates.figures("anthropic")).toEqual({ state: "active", reason: null, count: before });
      await expectCompanyCheckedAll(run, DS_OLDER, String(before));
      gates.close();
    }
  }, 1_800_000);

  it("three debates at once, one runner's book between them: one undelivered call between them", async () => {
    gates = realGates();
    const otherCheckers = shared(() => [HAIKU_AI, MIMO_AI]);
    const before = counted((request) => isOther(request) && isCheck(request) ? NOT_REACHED : null);
    const runs = await Promise.all(["a", "b", "c"].map((label) => debateOf(`together-${label}`, { ...TWO, otherCheckers, before })));
    expect([gates.unreached("anthropic"), gates.unreached("deepinfra")]).toEqual([1, 1]);
    for (const run of runs) await expectEverythingChecked(run);
  }, 1_800_000);

  it("one that goes away after its seventh check, and is named again after a good look: asked until then, and again from then on", async () => {
    gates = realGates();
    let checks = 0;
    let seenAt = 1;
    let away = false;
    const run = await debateOf("comes-back", { ...TWO, callConcurrency: null, otherCheckers: otherCompanyCheckersOf(() => [{ ...HAIKU_AI, seenAt }], gates!.readNow),
      before: counted((request) => {
        if (away && request.kind === "PATH_OUTCOME_WRITER") {
          // A look of ours went through its gate and was answered.
          away = false;
          void gates!.call("anthropic", HAIKU, true);
          seenAt = Date.now() + 1;
        }
        if (!isOther(request)) return null;
        checks += 1;
        if (checks === 8) away = true;
        return away ? NOT_REACHED : null;
      }) });
    expect(gates.unreached("anthropic")).toBe(1);
    const by = await checkedBy(run);
    expect(by.points.filter((point) => point.checker === HAIKU_AI.providerRef)).toHaveLength(7);
    expect(by.points.filter((point) => point.checker !== HAIKU_AI.providerRef).map((point) => point.checker))
      .toEqual(by.points.filter((point) => point.checker !== HAIKU_AI.providerRef).map((point) => otherOf(point.writer)));
    // The main answer's and the story's checks start after the look.
    expect(by.answers.slice(3)).toEqual([HAIKU_AI.providerRef, HAIKU_AI.providerRef]);
    expect(await gates.figures("anthropic")).toMatchObject({ state: "active", count: 0 });
  }, 900_000);

  it("a third company behind two that failed at the points is asked for the answers", async () => {
    const run = await debateOf("third", { ...TWO, otherCheckers: () => [HAIKU_AI, MIMO_AI, QWEN_AI],
      before: (request, chat) => isCheck(request) && (request.model === HAIKU || request.model === MIMO) ? { vendorStatus: 500 } : agreeing(request, chat) });
    const by = await checkedBy(run);
    expect(new Set(by.points.map((point) => point.checker))).toEqual(new Set([QWEN_AI.providerRef]));
    expect(new Set(by.answers)).toEqual(new Set([QWEN_AI.providerRef]));
  }, 900_000);
});

describe("the company's own gate, which carries the debate", () => {
  const checks = (run: Run, model: string) => run.gates.requests.filter((request) => request.model === model && isCheck(request)).length;
  const own = () => ({ ...TWO, ownChecks: ownCompanyChecksOf(gates!.readNow) });
  /**
   * The same, the checks of the answers held back until the third path's answer is being written: every point is checked by then. The paths
   * run side by side, so without this a point of a slower path may still wait for its check when a faster path's answer loses its own, and
   * its writer's model checks it, as it checks everything after a loss. `asked`: told of every call.
   */
  const ownPointsFirst = () => {
    let open = (): void => undefined;
    let writing = 0;
    const pointsChecked = new Promise<void>((resolve) => { open = resolve; });
    const checksOf = ownCompanyChecksOf(gates!.readNow);
    const ownChecks: typeof checksOf = { ...checksOf, ofDebate: (...of) => {
      const debate = checksOf.ofDebate(...of);
      return { ...debate, inTurn: (ref, provider) => {
        const inTurn = debate.inTurn(ref, provider);
        return { call: async (request) => {
          if (/^(?:PATH_OUTCOME:CHECKER|POST_COMPOSE_R9:EVALUATOR|STORY:CHECKER):/u.test(request.callSiteKey)) await pointsChecked;
          return inTurn.call(request);
        } };
      } };
    } };
    return { ownChecks, asked: (request: GateRequest) => { if (request.kind === "PATH_OUTCOME_WRITER" && (writing += 1) === 3) open(); } };
  };

  it("its other model cannot be reached at the checks, only at the answers, or only at the story: one undelivered call, a second at most where it answers others in between, no hold, and the writer's model checks the rest", async () => {
    for (const [name, failsAt, answers, atMost] of [["checks", isCheck, [DS, DS, DS, DS, DS], 2],
      ["answers", (request: GateRequest) => ANSWER_CHECKS.includes(request.kind), [DS, DS, DS, DS, DS], 1],
      ["story", (request: GateRequest) => request.kind === "STORY_PATHS_CHECK", [DS, DS_OLDER, DS_OLDER, DS_OLDER, DS_OLDER], 1]] as const) {
      gates = realGates();
      let most = 0;
      const { ownChecks, asked } = ownPointsFirst();
      const run = await debateOf(`own-gate-${name}`, { ...TWO, ownChecks, before: counted((request) => {
        asked(request);
        void gates!.figures("deepinfra").then(({ count }) => { most = Math.max(most, count); });
        return request.model === DS_OLDER_MODEL && failsAt(request) ? NOT_REACHED : null;
      }) });
      expect(gates.unreached("deepinfra"), name).toBeGreaterThan(0);
      expect(gates.unreached("deepinfra"), name).toBeLessThanOrEqual(atMost);
      expect(most, name).toBeLessThanOrEqual(1);
      expect(run.holdRecords.filter((record) => record.state === "COOLDOWN_HOLD"), name).toEqual([]);
      expect(await gates.figures("deepinfra"), name).toMatchObject({ state: "active", reason: null, count: 0 });
      const by = await checkedBy(run);
      expect(by.points.length, name).toBeGreaterThan(10);
      expect([...by.answers].sort(), name).toEqual([...answers].sort());
      expect([by.paths, by.served, by.story], name).toEqual([["READY", "READY", "READY"], ["SERVED"], [{ outcome: "READY", checker: DS }]]);
      expect(by.points.map((point) => point.checker), name).toEqual(by.points.map((point) => (name === "checks" ? DS : otherOf(point.writer))));
      gates.close();
    }
  }, 1_800_000);

  it("one lost check of its other model, which then answers a call of another debate: that model goes on checking, and is asked for each check once", async () => {
    gates = realGates();
    let lost = 0;
    let answered = false;
    // Each look at this clock is a second and a tenth later: the gate's answer is never too old.
    let clock = 1_000_000;
    const { ofDebate, undelivered } = ownCompanyChecksOf(gates.readNow, undefined, () => (clock += 1_100));
    const asked: string[] = [];
    const run = await debateOf("own-gate-one-lost", { ...TWO, ownChecks: { undelivered, ofDebate: (checkOf) => {
      const debate = ofDebate(checkOf);
      return { ...debate, inTurn: (ref, provider) => {
        const guarded = debate.inTurn(ref, provider);
        return { call: (request) => { if (checkOf(request) !== null) asked.push(`${ref} ${request.callSiteKey}`); return guarded.call(request); } };
      } };
    } }, before: counted((request) => {
      if (request.model === DS_OLDER_MODEL && request.kind === "REVIEW" && (lost += 1) === 1) return NOT_REACHED;
      // Beside it, the same runner's next debate has a call answered by that model: the only news of it, for this debate's writing is over.
      if (lost > 0 && !answered && request.kind === "REVIEW") {
        answered = true;
        void ofDebate(() => null).guarded(DS_OLDER, { call: async () => ({ content: "{}" }) as never }).call({ callSiteKey: "JUDGE" } as never);
      }
      return null;
    }) });
    expect(gates.unreached("deepinfra")).toBe(1);
    const by = await checkedBy(run);
    expect(by.points.filter((point) => point.checker === DS_OLDER).length).toBeGreaterThan(0);
    expect(by.points.every((point) => point.checker !== null)).toBe(true);
    expect([by.answers, by.paths, by.served]).toEqual([[DS_OLDER, DS_OLDER, DS_OLDER, DS_OLDER, DS_OLDER], ["READY", "READY", "READY"], ["SERVED"]]);
    // A check that was not delivered is not tried again with the same AI: the next on the list has it.
    expect(asked.length).toBeGreaterThan(by.points.length);
    expect(new Set(asked).size).toBe(asked.length);
  }, 900_000);

  it("another company's AI behind that gate and the company's other model, both out of reach: everything is checked, and the gate never counts three", async () => {
    gates = realGates();
    let most = 0;
    const fails = (request: GateRequest) => isCheck(request) && (request.model === MIMO || request.model === DS_OLDER_MODEL);
    const { ownChecks } = own();
    const told: string[] = [];
    const run = await debateOf("own-gate-two", { ...TWO, ownChecks: { ...ownChecks, undelivered: (ref) => { told.push(ref); ownChecks.undelivered(ref); } }, otherCheckers: shared(() => [MIMO_AI]), before: counted((request) => {
      void gates!.figures("deepinfra").then(({ count }) => { most = Math.max(most, count); });
      return fails(request) ? NOT_REACHED : null;
    }) });
    expect(checks(run, MIMO)).toBe(1);
    // The company's own checks hear of it at once: the gate's state answer may still be a second old.
    expect(told).toEqual([MIMO_AI.providerRef]);
    expect(checks(run, DS_OLDER_MODEL)).toBeLessThanOrEqual(2);
    expect(most).toBeLessThanOrEqual(2);
    expect(await gates.figures("deepinfra")).toMatchObject({ state: "active", count: 0 });
    await expectEverythingChecked(run);
  }, 900_000);

  it("three debates at once, one runner's book between them: at most two undelivered calls each, and the gate stays open", async () => {
    gates = realGates();
    const ownChecks = ownCompanyChecksOf(gates.readNow);
    const before = counted((request) => request.model === DS_OLDER_MODEL && isCheck(request) ? NOT_REACHED : null);
    const runs = await Promise.all(["a", "b", "c"].map((label) => debateOf(`own-gate-together-${label}`, { ...TWO, ownChecks, before })));
    expect(gates.unreached("deepinfra")).toBeLessThanOrEqual(6);
    for (const run of runs) {
      expect(checks(run, DS_OLDER_MODEL)).toBeLessThanOrEqual(2);
      await expectEverythingChecked(run);
    }
    // One debate may read the gate's count just before another's call is counted, so the gate can count two of these for a moment.
    expect(await gates.figures("deepinfra")).toMatchObject({ state: "active", count: 0 });
  }, 1_800_000);

  it("the gate counts a call all along, and one model misses its checks while it goes on answering another debate: its points are checked by the other all the same", async () => {
    gates = realGates();
    // A point of that model is passed over by both, by the other for the gate's count, and then offered to them once more.
    const ownChecks = ownCompanyChecksOf(async (gate) => gateStateFor(gate, { unsent: 1 }));
    const elsewhere = ownChecks.ofDebate(() => null).guarded(DS_OLDER, { call: async () => ({ content: "{}" }) as unknown as ProviderCallResult });
    const answering = setInterval(() => { void elsewhere.call({ callSiteKey: "write" } as unknown as ProviderCallRequest); }, 2);
    try {
      const run = await debateOf("own-gate-writes-only", { ...TWO, ownChecks,
        before: counted((request) => request.model === DS_OLDER_MODEL && isCheck(request) ? NOT_REACHED : null) });
      await expectEverythingChecked(run);
      expect((await checkedBy(run)).points.map((point) => point.checker)).not.toContain(DS_OLDER);
    } finally {
      clearInterval(answering);
    }
  }, 900_000);

  it("a gate that counts an undelivered call of somebody else's all along: no model checks another's words, each point and answer is checked by its writer's model", async () => {
    gates = realGates();
    const run = await debateOf("own-gate-counted", { ...TWO, ownChecks: ownCompanyChecksOf(gates.readNow), before: (request, chat) => {
      const answer = counted(() => null)(request, chat);
      if (request.kind !== "PROBE") void gates!.alreadyAt("deepinfra", QWEN, 1);
      return answer;
    } });
    const by = await checkedBy(run);
    expect(checks(run, DS_OLDER_MODEL)).toBe(by.points.filter((point) => point.writer === DS_OLDER).length);
    expect(by.points.length).toBeGreaterThan(10);
    // Each point by its writer's own model.
    expect(by.points.map((point) => point.checker)).toEqual(by.points.map((point) => point.writer));
    expect([by.answers, by.served]).toEqual([[DS, DS, DS, DS, DS], ["SERVED"]]);
  }, 900_000);

  it("its other model can be reached: it is asked first, for every point and answer", async () => {
    gates = realGates();
    const run = await debateOf("own-gate-reached", { ...own(), before: counted(() => null) });
    await expectCompanyCheckedAll(run, DS_OLDER);
    expect(gates.unreached("deepinfra")).toBe(0);
  }, 900_000);

  it("nobody of the company can be reached any more, from the first check on: the checks add three undelivered calls at most, one model two", async () => {
    for (const [name, panelRefs, most] of [["one-model", [DS], 2], ["two-models", [DS, DS_OLDER], 3]] as const) {
      gates = realGates();
      let gone = false;
      const run = await debateOf(`own-gate-gone-${name}`, { ...own(), panelRefs, before: counted((request) => {
        gone ||= request.kind === "REVIEW";
        // The debate's other calls go the way of every debate and are not counted here.
        return gone && request.kind !== "PROBE" ? NOT_REACHED : null;
      }) });
      const undelivered = run.gates.requests.filter(isCheck).length;
      expect(undelivered, name).toBeGreaterThan(0);
      expect(undelivered, name).toBeLessThanOrEqual(most);
      const by = await checkedBy(run);
      expect(by.points.every((point) => point.checker === null), name).toBe(true);
      gates.close();
    }
  }, 1_800_000);

  it("one undelivered call at the writer's own check of an answer is resent: the answer is checked and served", async () => {
    let missed = 0;
    const run = await debateOf("own-gate-blip", { ...TWO, panelRefs: [DS], before: (request, chat) =>
      ANSWER_CHECKS.includes(request.kind) && (missed += 1) === 1 ? NOT_REACHED : agreeing(request, chat) });
    const by = await checkedBy(run);
    expect([by.answers, by.paths, by.served, by.story]).toEqual([[DS, DS, DS, DS, DS], ["READY", "READY", "READY"], ["SERVED"], [{ outcome: "READY", checker: DS }]]);
  }, 900_000);
});

describe("an answer whose checkers fail", () => {
  const failingAnswers = (models: readonly string[], failure: GateOverride): Before => (request, chat) =>
    ANSWER_CHECKS.includes(request.kind) && models.includes(request.model) ? failure : agreeing(request, chat);

  it("the company's own first checker (a server error, an unusable reply, not reached): the writer's model checks, and all is served", async () => {
    for (const [name, failure] of [["error", { vendorStatus: 500 }], ["unusable", { content: "not a check" }], ["unreached", NOT_REACHED]] as const) {
      await expectCompanyCheckedAll(await debateOf(`own-${name}`, { ...TWO, before: failingAnswers([DS_OLDER_MODEL], failure) }), DS, name);
    }
  }, 1_800_000);

  it("one path's only: that one is checked by the writer's model, the others as planned", async () => {
    let failing: unknown = null;
    const run = await debateOf("own-one-path", { ...TWO, before: (request, chat) => {
      if (request.kind !== "PATH_OUTCOME_CHECKER" || request.model !== DS_OLDER_MODEL) return agreeing(request, chat);
      failing ??= chat;
      return failing === chat ? { vendorStatus: 500 } : null;
    } });
    const by = await checkedBy(run);
    expect([...by.answers].sort()).toEqual([DS_OLDER, DS_OLDER, DS_OLDER, DS_OLDER, DS].sort());
    expect([by.paths, by.served, by.story]).toEqual([["READY", "READY", "READY"], ["SERVED"], [{ outcome: "READY", checker: DS_OLDER }]]);
  }, 900_000);

  it("two other companies' and the company's own first: both others are asked, then the writer's model checks everything", async () => {
    const run = await debateOf("everybody-but-the-writer", { ...TWO, otherCheckers: () => [HAIKU_AI, MIMO_AI],
      before: failingAnswers([HAIKU, MIMO, DS_OLDER_MODEL], { content: "not a check" }) });
    const by = await checkedBy(run);
    expect(by.answers).toEqual([DS, DS, DS, DS, DS]);
    expect([by.paths, by.served, by.story]).toEqual([["READY", "READY", "READY"], ["SERVED"], [{ outcome: "READY", checker: DS }]]);
    for (const kind of ANSWER_CHECKS) {
      expect(new Set(run.gates.requests.filter((request) => request.kind === kind).map((request) => request.model)), kind)
        .toEqual(new Set([HAIKU, MIMO, DS_OLDER_MODEL, DEEPSEEK]));
    }
  }, 900_000);
});

describe("money, limits and errors of ours", () => {
  /** The 6th call or later of the debate's body by an AI `whom` names is refused with `error`; its answers and story have money. */
  const stopAt = (error: () => Error, whom: (ref: string) => boolean, from = 6): PreviewRunnerMoney => {
    let calls = 0;
    const open: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, recordCall: () => undefined, assertUsageReported: () => undefined };
    return { buildCostEnvelopeSeam: (ref) => (_run, phase) => ({ ...open, assertCallAllowed: () => {
      if (phase !== "BODY") return;
      calls += 1;
      if (calls >= from && whom(ref)) throw error();
    } }), buildStoryCostEnvelopeSeam: () => () => open, buildDigStepsCostEnvelopeSeam: () => () => open,
    providerPrices: new Map(TARGETS.map((target) => [target.providerRef, { inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 }])) };
  };
  const HEAD = HAIKU_AI.providerRef;
  const stopped = (label: string, code: string, whom: (ref: string) => boolean, extra: Partial<PathsDebateOptions> = {}) =>
    debateOf(`stop-${label}`, { ...TWO, otherCheckers: () => [HAIKU_AI], money: stopAt(() => new TypedDomainError(code, "made up"), whom), before: agreeing, ...extra });

  it("the person's own limit met at the other company's AI stops the arguing; so does a real stop of the debate or of the site's day", async () => {
    const whole = (await checkedBy(await debateOf("stop-none", { ...TWO, otherCheckers: () => [HAIKU_AI], before: agreeing }))).points.length;
    for (const [label, code, whom] of [["person-at-the-head", "PERSON_ALLOWANCE_REACHED", (ref: string) => ref === HEAD], ["person", "PERSON_ALLOWANCE_REACHED", () => true],
      ["debate", "RUN_COST_ENVELOPE_MONEY_REACHED", () => true], ["day", "DAILY_COST_ENVELOPE_REACHED", () => true]] as const) {
      // At the other company's AI its very first check meets the limit: a later one leaves a second after it, when these AIs have written everything.
      const from = label === "person-at-the-head" ? 1 : 6;
      expect((await checkedBy(await stopped(label, code, whom, { money: stopAt(() => new TypedDomainError(code, "made up"), whom, from) }))).points.length, label).toBeLessThan(whole);
    }
    // Its own gate or price without money is no stop of the debate.
    for (const code of ["RUN_COST_ENVELOPE_MONEY_REACHED", "DAILY_COST_ENVELOPE_REACHED"]) {
      expect((await checkedBy(await stopped(`head-${code.slice(0, 3)}`, code, (ref) => ref === HEAD))).points.length, code).toBe(whole);
    }
  }, 1_800_000);

  it("the company's own money stop, met by a check, stops the debate: it is not read as that checker's failure", async () => {
    // One call at a time: from the first check on, the older model has no money, and its next call is a check.
    let checking = false;
    const run = await stopped("own-check", "RUN_COST_ENVELOPE_MONEY_REACHED", (ref) => ref === DS_OLDER && checking, { otherCheckers: () => [],
      callConcurrency: null, before: (request, chat) => { checking ||= request.kind === "REVIEW"; return agreeing(request, chat); } });
    const by = await checkedBy(run);
    expect(checking).toBe(true);
    expect(by.points.some((point) => point.checker === null)).toBe(true);
    expect(by.points.every((point) => point.checker === null || point.checker === otherOf(point.writer))).toBe(true);
  }, 900_000);

  it("the same at a path's answer: the answer is not handed on to the writer's own model", async () => {
    let answering = false;
    const run = await stopped("own-answer-check", "RUN_COST_ENVELOPE_MONEY_REACHED", (ref) => ref === DS_OLDER && answering, { otherCheckers: () => [],
      before: (request, chat) => { answering ||= request.kind === "PATH_OUTCOME_WRITER"; return agreeing(request, chat); } });
    expect(answering).toBe(true);
    const by = await checkedBy(run);
    // Another path's last points may still be under way when the first answer is written.
    expect(by.points.every((point) => point.checker === null || point.checker === otherOf(point.writer))).toBe(true);
    expect(run.gates.requests.filter((request) => request.kind === "PATH_OUTCOME_CHECKER")).toEqual([]);
    expect(by.paths).toEqual(["FAILED", "FAILED", "FAILED"]);
  }, 900_000);

  it("an error of ours at a check leaves that point unchecked: the next AI is not asked, and the debate goes on", async () => {
    let met = 0;
    const run = await stopped("ours", "unused", () => false, { callConcurrency: null,
      money: stopAt(() => new TypedDomainError("MADE_UP_DEFECT", "ours"), (ref) => ref === HEAD && (met += 1) === 1) });
    const by = await checkedBy(run);
    expect(by.points.filter((point) => point.checker === null)).toHaveLength(1);
    expect(by.points.filter((point) => point.checker !== null).every((point) => point.checker === HEAD)).toBe(true);
    expect(by.served).toEqual(["SERVED"]);
  }, 900_000);
});

describe("the ordered list and the company's other AIs", () => {
  it("one of the company's own that is busy sits out: it is left off the list, not refused again at every point", async () => {
    const run = await debateOf("own-busy", { ...TWO, callConcurrency: null, before: (request, chat) =>
      request.kind === "REVIEW" && request.model === DS_OLDER_MODEL ? { unbilled: true } : agreeing(request, chat) });
    const by = await checkedBy(run);
    expect(by.points.length).toBeGreaterThan(3);
    expect(by.points.every((point) => point.checker === DS)).toBe(true);
    // At most the checks of the three paths that had already chosen it.
    expect(run.holdRecords.filter((record) => record.state === "REVIEW_HALTED").length).toBeLessThanOrEqual(3);
  }, 900_000);

  it("another company's AI whose gate has no place free is asked once per check, and is asked again for the next", async () => {
    const run = await debateOf("places-taken", { ...TWO, otherCheckers: () => [HAIKU_AI], before: (request, chat) =>
      isOther(request) && isCheck(request) ? { gateRefuses: "CONCURRENCY_LIMIT_REACHED" } : agreeing(request, chat) });
    const by = await checkedBy(run);
    expect(run.gates.requests.filter((request) => request.model === HAIKU && request.kind === "REVIEW")).toHaveLength(by.points.length);
    expect(by.points.map((point) => point.checker)).toEqual(by.points.map((point) => otherOf(point.writer)));
  }, 900_000);

  it("a debate of several companies that holds two models of one: no point is checked by its writer's company, not even when the other company's check fails", async () => {
    const several = { panelRefs: [DS, DS_OLDER, HAIKU_AI.providerRef], makers: 2, enabledModels: ENABLED, resilience: true };
    const by = await checkedBy(await debateOf("several", { ...several, before: agreeing }));
    expect(by.points.length).toBeGreaterThan(3);
    for (const point of by.points) expect(point.checker === HAIKU_AI.providerRef, point.writer).toBe(point.writer !== HAIKU_AI.providerRef);
    const failing = await checkedBy(await debateOf("several-fails", { ...several, before: (request, chat) =>
      request.kind === "REVIEW" && request.model === HAIKU ? { content: "not a review" } : agreeing(request, chat) }));
    expect(failing.points).toHaveLength(by.points.length);
    for (const point of failing.points) expect(point.checker === null, point.writer).toBe(point.writer !== HAIKU_AI.providerRef);
    expect(failing.served).toEqual(["SERVED"]);
  }, 900_000);

  it("a debate of several companies keeps every send it has today: a review its one reviewer never got is sent four times", async () => {
    const run = await debateOf("several-unreached", { panelRefs: [DS, DS_OLDER, HAIKU_AI.providerRef], makers: 2, enabledModels: ENABLED, resilience: true,
      before: (request, chat) => request.kind === "REVIEW" && request.model === HAIKU ? NOT_REACHED : agreeing(request, chat) });
    const waiting = (await checkedBy(run)).points.filter((point) => point.writer !== HAIKU_AI.providerRef);
    expect(waiting.length).toBeGreaterThan(1);
    expect(run.gates.requests.filter((request) => request.kind === "REVIEW" && request.model === HAIKU)).toHaveLength(4 * waiting.length);
  }, 900_000);
});
