// tests/integration/answer-legs-run.test.ts: the end game, stage 2, Task 21, end to end. The arguing AIs of a debate that asks for a
// thing are told which answer they test: on the answer itself, under a point against it, and under a point that defends it, with the
// path's opening beside the last two; since Task 22 its judges (the reviews, the single and the grouped panel) read what the person
// asked for beside the question; and since Task 23 the round that looks for missing paths does too, in a first debate only.
// The REAL runner composed as main.ts composes it on the preview, scripted gates, a migrated embedded PostgreSQL, one encrypted owner (tests/support/paths-run-harness.ts). CI's integration job runs this file on every change
// (tests/ci-integration-auth.txt). Every name, question and page is made up.
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { DebateShapeSettings, PurposeLines } from "@debateai/contract";
import { PostgresPathResultsRepository, migrate } from "@debateai/db";
import { TEAM_ALARM_KIND, TypedDomainError } from "@debateai/kernel";
import { readPromptFrame, type ProviderCallRequest } from "@debateai/providers";
import { ROLE_ROTATION_RULE, canonicalPromptFingerprint, type RotatedRoles } from "@debateai/scorecard";
import { engineContractHash } from "../../apps/runner/src/engine-contracts.js";
import { ONE_AI_SKIPPED_OWN_ERROR } from "../../apps/runner/src/own-error-skip.js";
import { DEEPSEEK, HAIKU, MIMO, QWEN, previewDebateHarness, rotationPick, type AdmittedRun, type PreviewGates } from "../support/preview-debate-harness.js";
import { admittedPathsRun, composedPathsRunner, materialOf, type PathsDebateOptions } from "../support/paths-run-harness.js";
import { stubJudgement, type GateOverride, type GateRequest } from "../support/preview-gate-stubs.js";
import { groupedNodesOf, scriptedAnswers } from "../support/scripted-answers.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/** The run ids are fixed: the engine seats its AIs by them, so the same debate is argued by the same AIs on every run. */
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  const { randomUUIDWithFixedRunId } = await import("../support/fixed-run-id.js");
  return { ...actual, default: actual, randomUUID: randomUUIDWithFixedRunId(actual.randomUUID) };
});

/** The plan the runner argued, and the legs it added under the points that needed more, as it built them; the leg a test breaks; and the wish it blanks. */
const built = vi.hoisted(() => ({ plan: null as import("../../apps/runner/src/shape-plan.js").ShapePlan | null,
  more: [] as readonly import("../../apps/runner/src/shape-plan.js").ShapeLeg[], parentAsked: null as number | null, breakUnder: null as number | null, blankWish: false }));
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
    built.breakUnder !== null && built.parentAsked === built.breakUnder ? "SIDEWAYS" : real.answerLegOf(input),
    // No stored line can be blank, so a test that wants a blank wish puts one in the role the runner read.
    answerRoleOfRun: async (input: Parameters<typeof real.answerRoleOfRun>[0]) => {
      const role = await real.answerRoleOfRun(input);
      return built.blankWish && role !== null ? { ...role, wanted: "  \n" } : role;
    } };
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
const BRIEF = "A full panettone recipe with amounts, steps and times.";
const RESULT_LINES: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake",
  result: true, brief: BRIEF }] }) as PurposeLines;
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

/**
 * One call that judges, as it was sent: a point's review, a grading AI's own call on one point, or its one call on a path's round; its
 * instruction, its boxes in their order, and everything of the request but the call's own random marks and its place.
 */
type JudgeForm = "REVIEW" | "SINGLE" | "GROUPED";
type JudgeCall = Readonly<{ form: JudgeForm; site: string; by: string; contractId: string; fields: Readonly<Record<string, string>>; stamp: string; sent: string }>;
const judgeFormOf = (site: string): JudgeForm | null => site.startsWith("JUDGE:review:") ? "REVIEW" : site.startsWith("PANEL:path:") ? "GROUPED"
  : site.startsWith("PANEL:") ? "SINGLE" : null;
/**
 * Stage 1's engine seal. A grouped call carries the engine seal of its day, which moves with every instruction sealed, whatever the judges are sent. So the
 * stored values below hold this one in its place; that each call carries today's is asked of `stamp` itself (STAMPS).
 */
const STAGE_ONE_SEAL = "64c08702651a7267c9d69405b2b5c23629ac21ca1a91023d01259cfde88b553e";
const judgesAsked = (requests: readonly ProviderCallRequest[]): readonly JudgeCall[] => requests.flatMap((request) => {
  const form = judgeFormOf(request.callSiteKey);
  if (form === null) return [];
  const frame = readPromptFrame(request.packet);
  return [{ form, site: request.callSiteKey, by: request.providerRef, contractId: frame.contractId, fields: Object.fromEntries(frame.fields.map((field) => [field.name, field.content])),
    stamp: request.contractHash, sent: JSON.stringify([form, canonicalPromptFingerprint(request.packet.messages),
      request.contractHash === engineContractHash() ? STAGE_ONE_SEAL : request.contractHash, request.modelRole, request.bound, request.guidedWords]) }];
});
/** One call of the round that looks for missing paths, as it was sent: everything of the request but the call's own random marks. */
type GapCall = Readonly<{ site: string; contractId: string; fields: Readonly<Record<string, string>>; sent: string }>;
const gapCallsOf = (requests: readonly ProviderCallRequest[]): readonly GapCall[] => requests.filter((request) => request.callSiteKey.startsWith("MAP:gap-paths:"))
  .map((request) => {
    const frame = readPromptFrame(request.packet);
    return { site: request.callSiteKey, contractId: frame.contractId, fields: Object.fromEntries(frame.fields.map((field) => [field.name, field.content])),
      sent: JSON.stringify([request.callSiteKey, request.providerRef, canonicalPromptFingerprint(request.packet.messages), request.contractHash, request.modelRole, request.bound, request.guidedWords]) };
  });
/** A paid first debate's two gap calls: told what the person asked for, right after the question. */
function expectTheGapRoundTold(calls: readonly GapCall[], question: string) {
  expect(calls.map((call) => [call.site, call.contractId])).toEqual([["MAP:gap-paths:1", "map.gap-paths.end-game.v1"], ["MAP:gap-paths:2", "map.gap-paths.end-game.v1"]]);
  for (const call of calls) {
    expect(Object.keys(call.fields).slice(0, 2), call.site).toEqual(["question_line", "wanted"]);
    expect(call.fields.question_line, call.site).toContain(question);
    expect(call.fields.wanted, call.site).toBe(BRIEF);
  }
}
/** Each form's instruction that names the answer, and the stamp each form's calls have always carried. */
const TOLD: Readonly<Record<JudgeForm, string>> = Object.freeze({ REVIEW: "judge.review.answer", SINGLE: "judge.panel.answer", GROUPED: "judge.panel.path.answer" });
const STAMPS: Readonly<Record<JudgeForm, string>> = Object.freeze({ REVIEW: "contract:judge:busy-model", SINGLE: "contract:judge:busy-model", GROUPED: engineContractHash() });

/** Every call that judges in a run that works for an answer: told what the person asked for, right after the question as they asked it. */
function expectTheJudgesTold(judges: readonly JudgeCall[], question: string, forms: readonly JudgeForm[]) {
  expect([...new Set(judges.map((call) => call.form))].sort()).toEqual([...forms].sort());
  for (const call of judges) {
    const sourced = call.form === "GROUPED" ? call.fields.nodes!.includes("cited_extract") : call.fields.cited_extract !== undefined;
    expect(call.contractId, call.site).toBe(`${TOLD[call.form]}${sourced ? ".sources" : ""}.v1`);
    expect(Object.keys(call.fields).slice(0, 2), call.site).toEqual(["question_line", "wanted"]);
    expect([call.fields.question_line, call.fields.wanted], call.site).toEqual([question, BRIEF]);
    expect(call.stamp, call.site).toBe(STAMPS[call.form]);
  }
}
/** A grouped panel's reply that leaves out the last point it was shown: that point is then graded by today's single call. */
const dropLast = (request: GateRequest, chat: string): GateOverride | null => {
  const nodes = request.kind === "PANEL" ? groupedNodesOf(chat) : null;
  if (nodes === null || nodes.length < 2) return null;
  const assessment = { steelman: { summary: "Fair to it.", fidelity: 0.6 }, critic: { summary: "One counter.", counterargumentStrength: 0.4, basis: "PLAUSIBLE_COUNTER" },
    evidence: { quality: 0.5, relevance: 0.5 }, context: { fit: 0.5, ambiguityFlags: [] }, fallacy: { severity: 0.2, fatalFlags: [] } };
  return { content: JSON.stringify({ assessments: nodes.slice(0, -1).map((node) => ({ node: node.id, ...assessment })) }) };
};
/** Every point says it was looked up, in the first quote its AI was shown. */
const looksUp = (request: GateRequest): GateOverride | null => {
  if (request.kind !== "JUDGE") return null;
  const packs = JSON.parse(materialOf(request).fields.find((field) => field.name === "sources")?.content ?? "[]") as { extracts?: { id: string }[] }[];
  const id = packs.flatMap((pack) => pack.extracts ?? [])[0]?.id;
  if (id === undefined) return null;
  const said = createHash("sha256").update(JSON.stringify(materialOf(request).fields.filter((field) => field.name !== "question_line"))).digest("hex").slice(0, 12);
  return { content: JSON.stringify({ ...(JSON.parse(stubJudgement(`The proving time matters, reading ${said}.`)) as object), way_of_knowing: "LOOKED_UP", locator: id }) };
};
/**
 * The graders are split on the two openings, and the reviewers dispute them; on every other point all of them agree. So the two rounds argued
 * after the plan go under the openings whatever words the judges are asked in (the scripted grades are otherwise read off those words).
 */
const openingsContested = (question: string) => (request: GateRequest, chat: string): GateOverride | null => {
  if (request.kind !== "JUDGE" && request.kind !== "PANEL" && request.kind !== "REVIEW") return null;
  const scripted = scriptedAnswers(question)(request, chat);
  if (scripted === null || !("content" in scripted)) throw new Error("test: the script answers every call that argues or judges");
  const reply = JSON.parse(scripted.content) as { statement: string; steelman: { fidelity: number }; critic: { counterargumentStrength: number } };
  const frame = materialOf(request);
  const opening = request.kind === "JUDGE" ? frame.contractId.startsWith("judge.path-root.")
    : frame.fields.find((field) => field.name === "statement")!.content.startsWith("Opening: ");
  if (request.kind === "REVIEW") return { content: JSON.stringify({ ...reply, outcome: opening ? "dispute" : "agree" }) };
  const high = !opening || /haiku|mimo/iu.test(request.model);
  return { content: JSON.stringify({ ...reply, ...(request.kind === "JUDGE" && opening ? { statement: `Opening: ${reply.statement}` } : {}),
    steelman: { ...reply.steelman, fidelity: high ? 0.9 : 0.1 }, critic: { ...reply.critic, counterargumentStrength: high ? 0.1 : 0.9 } }) };
};
/** Grouped grading, each round's last point graded alone: the three forms of judge in one debate. */
const GROUPED = Object.freeze({ panelScoring: "PER_PATH", before: dropLast, depth: 2 } as const);

const optionsOf = (label: string, runNo: number, over: Partial<PathsDebateOptions> = {}): PathsDebateOptions => ({ label, owner: owner!, paths: 2, depth: 3,
  settings: THOROUGH, pin: ROLES, question: `preview-busy-model-answer-legs-${String(runNo)}`, runId: `21b00000-0000-4000-8000-${String(runNo).padStart(12, "0")}`,
  askContract: FIRST_ASK, ...over });
const WANTS_A_THING = Object.freeze({ purposeLines: RESULT_LINES, endGameAttackers: 2 });

/** One copy of the runner on an admitted debate, with every call it sends (a call it reads back from an earlier copy's record is none). */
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
  return { debate, result, legs: legsAsked(copy.sent), judges: judgesAsked(copy.sent), gaps: gapCallsOf(copy.sent), plan: built.plan!, more: built.more };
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
    // One review of every point, and its grades, one call each.
    expectTheJudgesTold(run.judges, run.debate.question, ["REVIEW", "SINGLE"]);
    expect(new Set(run.judges.filter((call) => call.form === "REVIEW").map((call) => call.site)).size).toBe(run.legs.size);
    expectTheGapRoundTold(run.gaps, run.debate.question);
  }, 900_000);

  it("a dig in such a debate asks the same; a deeper round that stands on the opening itself tests the answer as a point does", async () => {
    const asked = optionsOf("answer-legs-dig", 5, { source: "DIG_PICKS", askContract: MARKED_DIG, purposeLines: RESULT_LINES });
    const run = await debated({ ...asked, before: openingsContested(asked.question!) });
    expectTheAnswerTested(run);
    expectTheJudgesTold(run.judges, run.debate.question, ["REVIEW", "SINGLE"]);
    const onTheOpening = run.more.filter((leg) => leg.parentIndex < run.plan.rootCount);
    expect(onTheOpening.map((leg) => leg.kind)).toEqual(["REPLY", "REPLY"]);
    expect(onTheOpening.map((leg) => contractKind(run.legs.get(leg.childIndex)!))).toEqual(["judge.attack.answer", "judge.attack.answer"]);
  }, 900_000);

  it.each([["a first debate that asks for a thing", 8, { ...WANTS_A_THING, ...GROUPED }],
    ["a dig in such a debate", 9, { source: "DIG_PICKS", askContract: MARKED_DIG, purposeLines: RESULT_LINES, ...GROUPED }],
    ["one that read the web, each point with the quote it names", 10, { ...WANTS_A_THING, ...GROUPED, web: { webPlan: "PLUS", planSearch: true },
      before: (request: GateRequest, chat: string) => dropLast(request, chat) ?? looksUp(request) }]] as const)(
    "grouped grading, %s: the grouped call and the single calls it falls back to say the same as the reviews", async (_name, runNo, over) => {
      const run = await debated(optionsOf(`answer-judges-${String(runNo)}`, runNo, over));
      expectTheJudgesTold(run.judges, run.debate.question, ["GROUPED", "REVIEW", "SINGLE"]);
      const sourced = new Set(run.judges.filter((call) => call.contractId.includes(".sources.")).map((call) => call.form));
      expect([...sourced].sort()).toEqual(runNo === 10 ? ["GROUPED", "REVIEW", "SINGLE"] : []);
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
  /** Their judges, as they were sent before Task 22: how many of each instruction, and all their bytes; `Grouped`: graded a path's round at a time. */
  const JUDGES_TODAY: Readonly<Record<string, unknown>> = Object.freeze({
    judgementRun: { kinds: { "judge.panel.length.v1": 198, "judge.review.length.v1": 66 },
      bytes: "ea4dc86c3265e2691ca0f81adc51aa1c2406ffdfd3cccebed88e31ab62f18eb8" },
    switchOffRun: { kinds: { "judge.panel.length.v1": 198, "judge.review.length.v1": 66 },
      bytes: "ea395798bee28b1228ab5b88dc5fcafecaf511e54fe8059e56b36e6db1032539" },
    digOfAJudgementDebate: { kinds: { "judge.panel.length.v1": 198, "judge.review.length.v1": 66 },
      bytes: "9991aee6b06657ebb6b521c936bb8e4831eba7ee35b9e1efe32711f498583ad5" },
    judgementRunGrouped: { kinds: { "judge.panel.length.v1": 112, "judge.panel.path.length.v1": 14, "judge.review.length.v1": 50 },
      bytes: "7da51a152b2079f4673332cc8ba48d53372640d602f7c33b86ada33c180618bd" },
    switchOffRunGrouped: { kinds: { "judge.panel.length.v1": 112, "judge.panel.path.length.v1": 14, "judge.review.length.v1": 50 },
      bytes: "cb3886cd88c6fa16c7779f3e954747039e443e13f8d807a7978d5acb1cc5947d" },
    digOfAJudgementDebateGrouped: { kinds: { "judge.panel.length.v1": 112, "judge.panel.path.length.v1": 14, "judge.review.length.v1": 50 },
      bytes: "f78ba24d9a7cc3647dea9b1a8e5b1a764fdb5562c2e0402a2ad1ee1a99762b8c" }
  });
  const judgedAs = (judges: readonly JudgeCall[]) => {
    const kinds: Record<string, number> = {};
    for (const call of judges) kinds[call.contractId] = (kinds[call.contractId] ?? 0) + 1;
    // A review's place is its point's random id, so the calls are put in the order of their own words.
    return { kinds: Object.fromEntries(Object.entries(kinds).sort(([left], [right]) => left < right ? -1 : 1)),
      bytes: createHash("sha256").update(JSON.stringify(judges.map((call) => call.sent).sort())).digest("hex") };
  };
  it.each([["judgementRun", 1, {}], ["switchOffRun", 2, { purposeLines: RESULT_LINES }],
    ["digOfAJudgementDebate", 3, { source: "DIG_PICKS", askContract: PLAIN_DIG }]] as const)("%s sends every leg to the byte as before", async (name, runNo, over) => {
    const { legs, judges } = await debated(optionsOf(`answer-legs-${name.toLowerCase()}`, runNo, over));
    const kinds: Record<string, number> = {};
    for (const leg of legs.values()) kinds[contractKind(leg)] = (kinds[contractKind(leg)] ?? 0) + 1;
    expect({ kinds, bytes: createHash("sha256").update(JSON.stringify([...legs.values()].map((leg) => [leg.site, leg.sent]))).digest("hex") }).toEqual(TODAY[name]);
    expect(judgedAs(judges)).toEqual(JUDGES_TODAY[name]);
  }, 900_000);
  it.each([["judgementRunGrouped", 11, {}], ["switchOffRunGrouped", 12, { purposeLines: RESULT_LINES }],
    ["digOfAJudgementDebateGrouped", 13, { source: "DIG_PICKS", askContract: PLAIN_DIG }]] as const)("%s sends every judge to the byte as before", async (name, runNo, over) => {
    const { judges } = await debated(optionsOf(`answer-judges-${name.toLowerCase()}`, runNo, { ...over, ...GROUPED }));
    for (const call of judges) expect(call.stamp, call.site).toBe(STAMPS[call.form]);
    expect(judgedAs(judges)).toEqual(JUDGES_TODAY[name]);
  }, 900_000);

  /**
   * The gap rounds of every other debate, as they were sent before Task 23. "Dig into this" without a pick builds one path of its own and has
   * gap rounds on a paid plan; one in a debate that asks for a thing works for the answer, and its gap round still says nothing of it: it has no
   * box `wanted`, and in these debates the wish stands in no other box either. (In a "Just answer it" debate a dig's question line can say it:
   * there the wish is one of the lines the question does not already say.)
   */
  const DIG_INTO_THIS = Object.freeze({ source: "RUN_BUILT", paths: 1 } as const);
  it.each([["judgementRun", 16, {},
      "3c66b97e94ddd8af4b57e97268a37cd949b9eeee8efa357a3e53673fc95a9a09"],
    ["switchOffRun", 17, { purposeLines: RESULT_LINES },
      "37eef66dd5c44d1aaac6dcaecb126d61004d088ea9c816063662a7dc6225e3b2"],
    ["blankWishRun", 18, { ...WANTS_A_THING, blankWish: true },
      "cc74827821e547f3189feccd41a8c02918352f0a36125d43051923ca7a88576f"],
    ["paidDigIntoThis", 19, { ...DIG_INTO_THIS, askContract: MARKED_DIG, purposeLines: RESULT_LINES },
      "98c4c8518fb6827416247ac7c925f517e643875c79c12fc1a0fbfa6653e4e9dd"],
    ["paidDigIntoAJudgementDebate", 20, { ...DIG_INTO_THIS, askContract: PLAIN_DIG },
      "7d519444f360235225114b69e465772e5fedbf6a1171a9f86f354c499c673766"],
    ["paidDigWithTheSwitchOff", 21, { ...DIG_INTO_THIS, askContract: PLAIN_DIG, purposeLines: RESULT_LINES },
      "09c4c8c9e34a6ce9c3b8033eded42004f8f54ae516eddf7358152ca5681955fc"],
    ["paidDigWithABlankWish", 22, { ...DIG_INTO_THIS, askContract: MARKED_DIG, purposeLines: RESULT_LINES, blankWish: true },
      "4d9449a67ac70bbf839786579eb625899b92b861f1c1becbf17fcbc8bc6cc17c"]] as const)(
    "%s sends both its gap rounds to the byte as before: no box for what the person asked for, and those words in no other", async (name, runNo, over, before) => {
      const { blankWish, ...options } = { blankWish: false, ...over };
      built.blankWish = blankWish;
      const { gaps, legs } = await debated(optionsOf(`answer-gaps-${name.toLowerCase()}`, runNo, { depth: 1, ...options })).finally(() => { built.blankWish = false; });
      expect(gaps.map((call) => [call.site, call.contractId])).toEqual([["MAP:gap-paths:1", "map.gap-paths.v1"], ["MAP:gap-paths:2", "map.gap-paths.v1"]]);
      for (const call of gaps) {
        expect(Object.keys(call.fields), call.site).not.toContain("wanted");
        expect(Object.values(call.fields).join("\n"), call.site).not.toContain(BRIEF);
      }
      // The run had a role all the same: its openings say so.
      expect(contractKind(legs.get(0)!)).toBe(blankWish || name === "paidDigIntoThis" ? "judge.path-root.result" : "judge.path-root");
      expect(createHash("sha256").update(JSON.stringify(gaps.map((call) => call.sent))).digest("hex")).toBe(before);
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

  /** Once the calls a lost copy had already sent have landed, as a crashed copy writes nothing more. */
  const settled = async (gates: PreviewGates, runId: string): Promise<void> => {
    let seen = -1;
    for (const until = Date.now() + 30_000; ;) {
      const now = (await harness.modelCalls(runId)).length;
      if (now === seen && gates.arrivals.every((arrival) => arrival.answeredAt !== null)) return;
      if (Date.now() > until) throw new Error("test: the lost copy's calls did not settle within 30 s");
      seen = now;
      await new Promise((resolve) => { setTimeout(resolve, 500); });
    }
  };
  it.each([["one call for each point", 14, {}, ["REVIEW", "SINGLE"]], ["a path's round at a time", 15, { panelScoring: "PER_PATH", before: dropLast }, ["GROUPED", "REVIEW", "SINGLE"]]] as const)(
    "a copy lost in its third round, graded %s: the next copy finds every answered judge again and buys none twice; both copies say the same wish", async (_name, runNo, over, forms) => {
      const options = optionsOf(`answer-judges-lost-${String(runNo)}`, runNo, { ...WANTS_A_THING, ...over });
      const { debate } = await admittedPathsRun(harness, database.pool, options);
      const lost = await copyOf(debate, { ...options, reword: (request) => {
        if (/^JUDGE:(?:defender|critic):root\d+:r3:/u.test(request.callSiteKey)) throw new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
        return request;
      } });
      expect(await lost.composed.runner.executeWorkItem(debate.workItemId).then((result): unknown => result, (error: unknown) => error)).toMatchObject({ code: "RUNNER_CLAIM_LOST" });
      await settled(lost.gates, debate.runId);
      const judged = async () => (await harness.modelCalls(debate.runId)).filter((call) => judgeFormOf(call.call_site_key) !== null && call.outcome === "OK")
        .map((call) => `${call.call_site_key} ${call.actor_ref}`);
      const bought = await judged();
      expect([...new Set(bought.map((call) => judgeFormOf(call)))].sort()).toEqual([...forms].sort());

      await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`, [debate.workItemId]);
      const next = await copyOf(debate, options);
      await harness.completedRun(next.composed, debate, next.gates);
      const again = judgesAsked(next.sent);
      expect(again.length).toBeGreaterThan(0);
      expect(again.map((call) => `${call.site} ${call.by}`).filter((call) => bought.includes(call))).toEqual([]);
      const all = await judged();
      expect(new Set(all).size).toBe(all.length);
      // One review of each point, whichever copy asked it.
      const reviews = (await harness.modelCalls(debate.runId)).filter((call) => call.outcome === "OK" && judgeFormOf(call.call_site_key) === "REVIEW").map((call) => call.call_site_key);
      expect(new Set(reviews).size).toBe(reviews.length);
      expect(reviews).toHaveLength(built.plan!.rootCount + built.plan!.legs.length + built.more.length);
      expectTheJudgesTold([...judgesAsked(lost.sent), ...again], debate.question, forms);
    }, 900_000);

  it.each([["between its two gap rounds", 23, "MAP:gap-paths:2", ["MAP:gap-paths:2"]], ["right after its gap round was kept", 24, "JUDGE", []]] as const)(
    "a copy lost %s: the next copy says the same wish, buys no gap call twice and keeps the same points", async (_name, runNo, lostAt, askedAgain) => {
      const options = optionsOf(`answer-gaps-lost-${String(runNo)}`, runNo, { ...WANTS_A_THING, depth: 1 });
      const { debate } = await admittedPathsRun(harness, database.pool, options);
      // A copy that dies writes nothing more: the first one, dead before its second round was asked, keeps no gap round either.
      const died = new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer: another copy holds the work item");
      const dying = new PostgresPathResultsRepository(database.pool);
      if (askedAgain.length > 0) dying.recordPathGapRound = async () => { throw died; };
      const lost = await copyOf(debate, { ...options, pathResults: dying, reword: (request) => {
        if (request.callSiteKey === lostAt) throw died;
        return request;
      } });
      expect(await lost.composed.runner.executeWorkItem(debate.workItemId).then((result): unknown => result, (error: unknown) => error)).toMatchObject({ code: "RUNNER_CLAIM_LOST" });
      await settled(lost.gates, debate.runId);
      const results = new PostgresPathResultsRepository(database.pool);
      const kept = await results.readPathGapRound(debate.runId);
      expect(kept === null).toBe(askedAgain.length > 0);

      await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`, [debate.workItemId]);
      const next = await copyOf(debate, options);
      await harness.completedRun(next.composed, debate, next.gates);
      const again = gapCallsOf(next.sent);
      expect(again.map((call) => call.site)).toEqual(askedAgain);
      expectTheGapRoundTold([...gapCallsOf(lost.sent), ...again], debate.question);
      expect((await harness.modelCalls(debate.runId)).filter((call) => call.call_site_key.startsWith("MAP:") && call.outcome === "OK").map((call) => call.call_site_key))
        .toEqual(["MAP:gap-paths:1", "MAP:gap-paths:2"]);
      const stored = (await results.readPathGapRound(debate.runId))!;
      if (kept !== null) expect(stored).toEqual(kept);
      expect([stored.roundCount, stored.round.points.length, new Set(stored.round.points.map((point) => point.text)).size]).toEqual([2, 2, 2]);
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
