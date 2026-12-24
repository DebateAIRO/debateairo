// tests/integration/answer-legs-run.test.ts: the end game, stage 2, Task 21, end to end. The arguing AIs of a debate that asks for a
// thing are told which answer they test: on the answer itself, under a point against it, and under a point that defends it, with the
// path's opening beside the last two. The REAL runner composed as main.ts composes it on the preview, scripted gates, a migrated embedded
// PostgreSQL, one encrypted owner (tests/support/paths-run-harness.ts). CI's integration job runs this file on every change
// (tests/ci-integration-auth.txt). Every name, question and page is made up.
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { DebateShapeSettings, PurposeLines } from "@debateai/contract";
import { migrate } from "@debateai/db";
import { TEAM_ALARM_KIND, TypedDomainError } from "@debateai/kernel";
import { readPromptFrame, type ProviderCallRequest } from "@debateai/providers";
import { ROLE_ROTATION_RULE, canonicalPromptFingerprint, type RotatedRoles } from "@debateai/scorecard";
import { ONE_AI_SKIPPED_OWN_ERROR } from "../../apps/runner/src/own-error-skip.js";
import { DEEPSEEK, HAIKU, MIMO, QWEN, previewDebateHarness, rotationPick, type AdmittedRun } from "../support/preview-debate-harness.js";
import { admittedPathsRun, composedPathsRunner, type PathsDebateOptions } from "../support/paths-run-harness.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/** The run ids are fixed: the engine seats its AIs by them, so the same debate is argued by the same AIs on every run. */
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  const { randomUUIDWithFixedRunId } = await import("../support/fixed-run-id.js");
  return { ...actual, default: actual, randomUUID: randomUUIDWithFixedRunId(actual.randomUUID) };
});

/** The plan the runner argued, and the legs it added under the points that needed more, as it built them; and the leg a test breaks. */
const built = vi.hoisted(() => ({ plan: null as import("../../apps/runner/src/shape-plan.js").ShapePlan | null,
  more: [] as readonly import("../../apps/runner/src/shape-plan.js").ShapeLeg[], parentAsked: null as number | null, breakUnder: null as number | null }));
vi.mock("../../apps/runner/src/shape-plan.js", async (original) => {
  const real = await original<typeof import("../../apps/runner/src/shape-plan.js")>();
  return { ...real, buildShapePlan: (input: Parameters<typeof real.buildShapePlan>[0]) => (built.plan = real.buildShapePlan(input)),
    buildScrutinyLegs: (input: Parameters<typeof real.buildScrutinyLegs>[0]) => (built.more = real.buildScrutinyLegs(input)),
    speaksAgainstAnswer: (...input: Parameters<typeof real.speaksAgainstAnswer>) => { built.parentAsked = input[2]; return real.speaksAgainstAnswer(...input); } };
});
vi.mock("../../apps/runner/src/result-debate.js", async (original) => {
  const real = await original<typeof import("../../apps/runner/src/result-debate.js")>();
  // The runner reads the parent's side and then this, in one step: the leg under `breakUnder` gets a word no instruction exists for.
  return { ...real, answerLegOf: (input: Parameters<typeof real.answerLegOf>[0]) =>
    built.breakUnder !== null && built.parentAsked === built.breakUnder ? "SIDEWAYS" : real.answerLegOf(input) };
});

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
}, 600_000);
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(stubClosers.splice(0).map((close) => close()));
});
afterAll(async () => {
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
  await database?.stop();
});

/** The sites of a run's legs whose call was answered, once for each answer kept. */
const answered = async (runId: string): Promise<string[]> => (await harness.modelCalls(runId)).filter((call) => argues(call.call_site_key) && call.outcome === "OK")
  .map((call) => call.call_site_key);

const ROLES: RotatedRoles = Object.freeze({
  rule: ROLE_ROTATION_RULE,
  answerWriter: rotationPick("preview:qwen-3-8-flash"), answerChecker: rotationPick("preview:deepseek-v4-1-flash-1017"),
  storyteller: rotationPick("preview:claude-haiku-5-5"), storyChecker: rotationPick("preview:deepseek-v4-1-flash-1017"),
  opener: rotationPick("preview:deepseek-v4-1-flash-1017"), eligibleModelIds: Object.freeze([DEEPSEEK, MIMO, QWEN, HAIKU])
});
/** Every round argued, and two more on the points that need them. */
const THOROUGH: DebateShapeSettings = Object.freeze({ depthMode: "fixed", scrutiny: "deep", answerLength: "standard" });
const RESULT_LINES: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake",
  result: true, brief: "A full panettone recipe with amounts, steps and times." }] }) as PurposeLines;
const FIRST_ASK = Object.freeze({ decision_scope: "personal" });
const PLAIN_DIG = Object.freeze({ dig_run: true });
const MARKED_DIG = Object.freeze({ dig_run: true, dig_end_game: { version: null, ref: null }, dig_on_page: false });

/** One call that argues, as it was sent: its place in the plan, its instruction, its boxes, and its words without the call's own random marks. */
type Leg = Readonly<{ site: string; position: number; contractId: string; fields: Readonly<Record<string, string>>; sent: string }>;
/** Paths 1 and 2's openings by their sites; every other leg's site ends in its own place in the plan. */
const OPENINGS: ReadonlyMap<string, number> = new Map([["JUDGE", 0], ["JUDGE:root:secondary", 1]]);
const argues = (site: string): boolean => OPENINGS.has(site) || /^JUDGE:(?:defender|critic):/u.test(site);
const legOf = (request: ProviderCallRequest): Leg => {
  const frame = readPromptFrame(request.packet);
  return { site: request.callSiteKey, position: OPENINGS.get(request.callSiteKey) ?? Number(/:p(\d+)$/u.exec(request.callSiteKey)![1]), contractId: frame.contractId,
    fields: Object.fromEntries(frame.fields.map((field) => [field.name, field.content])), sent: canonicalPromptFingerprint(request.packet.messages) };
};
/** Every leg that argues, by its place in the plan; a leg asked more than once is asked in the same words. */
const legsAsked = (requests: readonly ProviderCallRequest[]): ReadonlyMap<number, Leg> => {
  const legs = new Map<number, Leg>();
  for (const leg of requests.filter((request) => argues(request.callSiteKey)).map(legOf)) {
    expect(legs.get(leg.position)?.sent ?? leg.sent, `${leg.site} is asked in one way`).toBe(leg.sent);
    legs.set(leg.position, leg);
  }
  return new Map([...legs].sort(([left], [right]) => left - right));
};
const fieldsOf = (leg: Leg): readonly string[] => Object.keys(leg.fields);
const box = (leg: Leg): string => leg.fields.position_under_debate!;
/** A leg's instruction without the parts that do not change what it argues: a point of its own to make, the claim's kind, its length. */
const contractKind = (leg: Leg): string => leg.contractId.replace(/(?:\.consideration)?(?:\.(?:unknown|resolved))(?:\.length)?\.v\d+$/u, "");

const optionsOf = (label: string, runNo: number, over: Partial<PathsDebateOptions> = {}): PathsDebateOptions => ({ label, owner: owner!, paths: 2, depth: 3,
  settings: THOROUGH, pin: ROLES, question: `preview-busy-model-answer-legs-${String(runNo)}`, runId: `21b00000-0000-4000-8000-00000000000${String(runNo)}`,
  askContract: FIRST_ASK, ...over });
const WANTS_A_THING = Object.freeze({ purposeLines: RESULT_LINES, endGameAttackers: 2 });

/** One copy of the runner on an admitted debate, with every call it sends (a call it reads back from an earlier copy's record too). */
async function copyOf(debate: AdmittedRun, options: PathsDebateOptions) {
  const sent: ProviderCallRequest[] = [];
  const { gates, composed } = await composedPathsRunner(harness, debate, { ...options,
    reword: (request) => { const passed = options.reword?.(request) ?? request; sent.push(passed); return passed; } });
  return { gates, composed, sent };
}
async function debated(options: PathsDebateOptions) {
  const { debate } = await admittedPathsRun(harness, database.pool, options);
  const copy = await copyOf(debate, options);
  const result = await harness.completedRun(copy.composed, debate, copy.gates);
  return { debate, result, legs: legsAsked(copy.sent), plan: built.plan!, more: built.more };
}
type Debated = Awaited<ReturnType<typeof debated>>;

/** What stands on each kind of leg: a point against the answer is answered, a point for it is tested through. */
const UNDER: Readonly<Record<string, string>> = Object.freeze({ "judge.attack.answer": "judge.reply.answer", "judge.attack.through.answer": "judge.reply.answer",
  "judge.support.answer": "judge.attack.through.answer", "judge.reply.answer": "judge.attack.through.answer" });
const AGAINST_THE_ANSWER = ["judge.attack.answer", "judge.reply.answer", "judge.attack.through.answer", "judge.reply.answer", "judge.attack.through.answer"];
const FOR_THE_ANSWER = ["judge.support.answer", "judge.attack.through.answer", "judge.reply.answer", "judge.attack.through.answer", "judge.reply.answer"];

/** Every leg of a run that works for an answer: all of them sent, each in the words that are true of the text beside it. */
function expectTheAnswerTested({ legs, plan, more }: Pick<Debated, "legs" | "plan" | "more">) {
  const legAt = (position: number) => legs.get(position)!;
  // Nothing was skipped: a leg marked twice, or sent without its length, is refused before it is sent and would be missing here.
  expect([...legs.keys()]).toEqual([...Array.from({ length: plan.rootCount }, (_, at) => at), ...plan.legs.map((leg) => leg.childIndex), ...more.map((leg) => leg.childIndex)]
    .sort((left, right) => left - right));
  expect([0, 1].map((root) => contractKind(legAt(root)))).toEqual(["judge.path-root.result", "judge.path-root.result"]);
  const points = plan.legs.filter((leg) => leg.kind === "POINT");
  expect(points).toHaveLength(8);
  for (const point of points) {
    expect(plan.legs.filter((leg) => leg.chain === point.childIndex).map((leg) => contractKind(legAt(leg.childIndex))), `the chain of ${String(point.childIndex)}`)
      .toEqual((point.polarity === "attack" ? AGAINST_THE_ANSWER : FOR_THE_ANSWER).slice(0, plan.legs.filter((leg) => leg.chain === point.childIndex).length));
  }
  // Each path's opening as it was first given: what its first point was shown.
  const openings = [0, 1].map((root) => box(legAt(points.find((point) => point.rootIndex === root)!.childIndex)));
  expect(new Set(openings).size).toBe(2);
  for (const planned of [...plan.legs, ...more]) {
    const leg = legAt(planned.childIndex);
    const onTheOpening = planned.parentIndex < plan.rootCount;
    expect(contractKind(leg), leg.site).toBe(onTheOpening ? `judge.${planned.polarity}.answer` : UNDER[contractKind(legAt(planned.parentIndex))]);
    expect(leg.contractId, leg.site).toMatch(/\.length\.v1$/u);
    expect(leg.contractId, leg.site).not.toContain(".result");
    expect(fieldsOf(leg), leg.site).toEqual(expect.arrayContaining(["position_under_debate", "length"]));
    if (onTheOpening) {
      expect(box(leg), leg.site).toBe(openings[planned.rootIndex]);
      expect(fieldsOf(leg), leg.site).not.toContain("path_answer");
    } else {
      expect(leg.fields.path_answer, leg.site).toBe(openings[planned.rootIndex]);
      expect(box(leg), leg.site).not.toBe(openings[planned.rootIndex]);
    }
  }
}

describe("every round tests the answer itself (the end game, stage 2)", () => {
  it("a first debate that asks for a thing: each leg in the words of what it stands on, the path's opening beside every later round, `result` on the openings alone", async () => {
    const run = await debated(optionsOf("answer-legs-first", 4, WANTS_A_THING));
    expect(run.more.length).toBeGreaterThan(0);
    expectTheAnswerTested(run);
  }, 900_000);

  it("a dig in such a debate asks the same; a deeper round that stands on the opening itself tests the answer as a point does", async () => {
    const run = await debated(optionsOf("answer-legs-dig", 5, { source: "DIG_PICKS", askContract: MARKED_DIG, purposeLines: RESULT_LINES }));
    expectTheAnswerTested(run);
    const onTheOpening = run.more.filter((leg) => leg.parentIndex < run.plan.rootCount);
    expect(onTheOpening.map((leg) => leg.kind)).toEqual(["REPLY"]);
    expect(contractKind(run.legs.get(onTheOpening[0]!.childIndex)!)).toBe("judge.attack.answer");
  }, 900_000);

  /** The legs of the three debates that keep their words, as they were sent before this change: how many of each kind, and all their bytes. */
  const TODAY: Readonly<Record<string, unknown>> = Object.freeze({
    judgementRun: { kinds: { "judge.attack": 60, "judge.path-root": 2, "judge.support": 4 },
      bytes: "170ce6c16457b5e2231f909fadcfb17b0d136cdb686d883d9806bec0e8bcfb2c" },
    switchOffRun: { kinds: { "judge.attack": 60, "judge.path-root": 2, "judge.support": 4 },
      bytes: "487396c264458b84b9b894933ac304129a6586ca25fae62f67c064e93abaadae" },
    digOfAJudgementDebate: { kinds: { "judge.attack": 60, "judge.path-root": 2, "judge.support": 4 },
      bytes: "12d83c7bb4af66d721128c7c93099ef1b491fee172503a08f24b11eaa7ebac4e" }
  });
  it.each([["judgementRun", 1, {}], ["switchOffRun", 2, { purposeLines: RESULT_LINES }],
    ["digOfAJudgementDebate", 3, { source: "DIG_PICKS", askContract: PLAIN_DIG }]] as const)("%s sends every leg to the byte as before", async (name, runNo, over) => {
    const { legs } = await debated(optionsOf(`answer-legs-${name.toLowerCase()}`, runNo, over));
    const kinds: Record<string, number> = {};
    for (const leg of legs.values()) kinds[contractKind(leg)] = (kinds[contractKind(leg)] ?? 0) + 1;
    expect({ kinds, bytes: createHash("sha256").update(JSON.stringify([...legs.values()].map((leg) => [leg.site, leg.sent]))).digest("hex") }).toEqual(TODAY[name]);
  }, 900_000);

  it("a copy lost in its third round: the next copy puts every recorded leg in the same words, the path's opening included, and so buys none of them again", async () => {
    const options = optionsOf("answer-legs-lost", 6, WANTS_A_THING);
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const lost = await copyOf(debate, { ...options, reword: (request) => {
      if (/^JUDGE:(?:defender|critic):root\d+:r3:/u.test(request.callSiteKey)) throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
      return request;
    } });
    expect(await lost.composed.runner.executeWorkItem(debate.workItemId).then((result): unknown => result, (error: unknown) => error)).toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    const first = legsAsked(lost.sent);
    const withTheOpening = [...first.values()].filter((leg) => leg.fields.path_answer !== undefined);
    expect(new Set(withTheOpening.map(contractKind))).toEqual(new Set(["judge.reply.answer", "judge.attack.through.answer"]));
    const bought = new Set(await answered(debate.runId));
    expect(withTheOpening.filter((leg) => bought.has(leg.site)).length).toBeGreaterThan(0);

    await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`, [debate.workItemId]);
    const next = await copyOf(debate, options);
    await harness.completedRun(next.composed, debate, next.gates);
    const second = legsAsked(next.sent);
    // A recorded answer is read back only for a call in the same words (the instructions' fingerprint is the same in both copies): a leg
    // whose opening this copy had put together otherwise would be sent, and bought, again.
    for (const [position, leg] of first) expect(second.get(position)?.sent, leg.site).toBe(bought.has(leg.site) ? undefined : leg.sent);
    expect([...second.values()].filter((leg) => leg.fields.path_answer !== undefined).length).toBeGreaterThan(0);
    // The later rounds the next copy asks hold the openings the first copy's points were shown.
    expectTheAnswerTested({ legs: new Map([...first, ...second].sort(([left], [right]) => left - right)), plan: built.plan!, more: built.more });
    // One answer kept for each leg, whichever copy asked it.
    const sites = await answered(debate.runId);
    expect(new Set(sites).size).toBe(sites.length);
    expect(sites).toHaveLength(built.plan!.rootCount + built.plan!.legs.length + built.more.length);
  }, 900_000);

  it("a leg marked with a word no instruction exists for: that AI's turn is skipped before any call is paid, the team is told, and the debate goes on to its answer", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    built.breakUnder = 2;
    const run = await debated(optionsOf("answer-legs-broken", 7, { ...WANTS_A_THING, depth: 2, settings: { ...THOROUGH, scrutiny: "standard" } }))
      .finally(() => { built.breakUnder = null; });
    expect(run.result.kind).toBe("COMPLETED");
    // The reply under the first point against the answer is not asked, nor the defence that would have stood on it; every other leg is.
    const reply = run.plan.legs.find((leg) => leg.parentIndex === 2)!;
    const defence = run.plan.legs.find((leg) => leg.parentIndex === reply.childIndex)!;
    expect([reply.kind, defence.kind]).toEqual(["REPLY", "DEFENCE"]);
    expect(run.plan.legs.map((leg) => leg.childIndex).filter((position) => !run.legs.has(position))).toEqual([reply.childIndex, defence.childIndex]);
    const calls = (await harness.modelCalls(run.debate.runId)).map((call) => call.call_site_key);
    for (const leg of [reply, defence]) expect(calls).not.toContain(leg.callSiteKey);
    const alarms = warn.mock.calls.flatMap(([line]) => {
      try {
        const parsed = JSON.parse(String(line)) as Record<string, unknown>;
        return parsed.kind === TEAM_ALARM_KIND && parsed.alarm === ONE_AI_SKIPPED_OWN_ERROR ? [parsed] : [];
      } catch {
        return [];
      }
    });
    expect(alarms).toEqual([expect.objectContaining({ code: "JUDGE_RESULT_LEG_UNLENGTHED", callSiteKey: reply.callSiteKey })]);
  }, 900_000);
});
