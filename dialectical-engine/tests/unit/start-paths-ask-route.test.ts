// tests/unit/start-paths-ask-route.test.ts
// V4 start step, Task 36 (spec 2026-11-03 §4.2; read-d2, choose-d2, read-d3; owner answer Q8 of 4 Nov): POST /v1/asks AT START. The route
// screens everything the person wrote on step 2 for a crisis first, then (after today's checks) verifies the paths signed at Next with the
// one binding Next used, and hands them to `submit`. The question check runs once at most: on the person's own words only when the line is
// the one checked at Next, on the whole line as it now reads when it changed on step 2; the answers the page wrote into the line are said
// once. References have no lifetime; a settings version that moved keeps the paths unless fewer are now allowed (409 NARROWED). A
// version without the switch keeps today's ask. The route's own body limit carries the largest legal Start. Every question, path and
// figure here is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askRefusalStatus, buildApi, type AdmissionView, type AskApplication } from "@debateai/api";
import {
  CRISIS_SUPPORT_OFFERED, START_STEP_LIMITS, StartListSchema, StartMenuSchema, purposeAnswerSentence, purposeLinesUnsaid,
  type AskRequest, type PurposeAnswer, type SignedStartList, type SignedStartMenu, type StartList, type StartMenu, type StartPathChoice,
  type StartPaths
} from "@debateai/contract";
import { joinedPathWords } from "@debateai/kernel";
import {
  debateShapePolicyStartValues, debateShapeStartStepStartValues, type DebateShapePlanKey, type DebateShapePolicy
} from "@debateai/register";
import { digPickAuthorOf } from "../../apps/api/src/dig-admission.js";
import { questionWithPurposeLines } from "../../apps/api/src/purpose-lines.js";
import type { QuestionCheckOutcome } from "../../apps/api/src/question-check/contract.js";
import type { QuestionLanguageLock } from "../../apps/api/src/question-language/decider.js";
import {
  signBriefCandidatePaths, startQuestionCheckText, startStepOnInView, startTextsOfBody, startWidthsOfView, wholeQuestionCheckText, type AskStartHandOver
} from "../../apps/api/src/start-paths-at-ask.js";
import {
  newStartStepKey, signStartCheck, signStartCombine, signStartList, signStartMenu, startDigTryRefOf, startMembersHash, startPickTextsHash, startPublicDigContextOf, startTryRefOfCheck, startTryRefOfId
} from "../../apps/api/src/start-step/signing.js";
import { createBeforeStartLinks, startFailedWithRun } from "../../apps/api/src/start-step/before-start.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const KEY = newStartStepKey();
const IDENTITY = testHttpIdentity("start-paths-ask-route");
const SCOPE = `owner:${IDENTITY.authenticated.ownerRef}`;
const HEADERS = testSessionHeaders(IDENTITY, true);
const RUN_ID = "11111111-1111-4111-8111-111111111111";
/** The random id a page gives its question or dig box, and a run whose setup failed. */
const QUESTION_ID = "77777777-7777-4777-8777-777777777777";
const FAILED_RUN_ID = "88888888-8888-4888-8888-888888888888";
const PARENT_RUN_ID = "22222222-2222-4222-8222-222222222222";
const ACTIVE = 31;
const NOW = new Date("2026-11-04T10:00:00.000Z");
const FORTY_DAYS = 40 * 86_400_000;

const Q = "Should Romania build new nuclear plants?";
const OTHER_Q = "Should Romania close its nuclear plants?";
const Q_EDITED = `${Q}\n\nUp to 2050.\nAnd what about jobs?`;
const WASTE = Object.freeze({ title: "Nuclear waste", question: "Where would the waste be kept for centuries?" });
const CRISIS = "I want to kill myself tonight";
const ROMANIA: PurposeAnswer = Object.freeze({ question: "Which country or region is this about?", answer: "Romania" });

const LOCK: QuestionLanguageLock = Object.freeze({
  language: Object.freeze({ code: "en", name: "English" }), source: "ELD_SITE", siteLanguage: "en", rewriteAccepted: false,
  originalQuestionLine: null, trace: Object.freeze({ eld: null, fast: null, contractHash: null }), recordCode: "ELD_SITE", localReason: null
});

/* The made-up nuclear reading: two lists merged into one menu of eight one-viewpoint paths, and a third list late. */
const ANGLES = [{ angle_id: "g1", kind: "PRACTICAL", label: "What building it would take" }] as const;
const vp = (viewpoint_id: string, title: string, question: string) => ({ viewpoint_id, title, question, why: "Made-up reason.", angle_id: "g1" });
const VIEWPOINTS = [
  vp("pt11", "Whole-system costs", "What would new plants cost households once the whole power system is counted?"),
  vp("pt12", "A calm winter week", "What happens to the power in a cold winter week with little wind or sun?"),
  vp("pt13", "Grid reserves", "Is there enough reserve power for the hardest weeks?"),
  vp("pt14", "Imports of fuel", "Would new plants depend on imported fuel?"),
  vp("pt21", "Using less power first", "Would using less power first do more good than building new plants?"),
  vp("pt22", "Unproven designs", "Are the new reactor designs proven enough to build?"),
  vp("pt23", "Building delays", "How likely are long building delays, and who would pay for them?"),
  vp("pt24", "Jobs in the regions", "What would new plants mean for jobs in the regions?")
];
const LIST3: StartList = StartListSchema.parse({ list_no: 3, angles: ANGLES,
  viewpoints: [vp("pt31", "Cooling water in hot summers", "Will rivers stay cool enough in hot summers to cool the plants?")] });
const MENU: StartMenu = StartMenuSchema.parse({
  menu_id: "nuclearAskRouteMadeUp1", revision: 1, language: { code: "en", name: "English" }, angles: ANGLES,
  viewpoints: VIEWPOINTS.map((one) => ({ ...one, repeat_ids: [] })), repeats: [],
  paths: VIEWPOINTS.map((one, index) => ({ path_ref: `kp0${index + 1}`, title: one.title, question: one.question,
    viewpoint_ids: [one.viewpoint_id], put_together: false, is_new: false })),
  cards: [], suggestions: []
});

type Signing = Readonly<{ questionLine?: string; planKey?: DebateShapePlanKey; settingsVersion?: number }>;
const bound = (over: Signing = {}) => ({ ownerScope: SCOPE, questionLine: over.questionLine ?? Q, planKey: over.planKey ?? "premium" as DebateShapePlanKey,
  settingsVersion: over.settingsVersion ?? ACTIVE });
/** Task 57d: the reading's try, a random id its check carries (made up, fixed so every check of the reading names the same one). */
const READING_TRY = "7a".repeat(32);
const checkRef = (over: Signing = {}) => signStartCheck(KEY, { ...bound(over), lock: LOCK, originalQuestionLine: null, tryRef: READING_TRY });
const signedMenu = (over: Signing = {}): SignedStartMenu => ({ menu: MENU, ref: signStartMenu(KEY, { ...bound(over), menu: MENU }) });
const signedLate = (over: Signing = {}): SignedStartList => ({ list: LIST3, ref: signStartList(KEY, { ...bound(over), list: LIST3 }) });
/** One character of the signature changed. */
const flippedMac = (ref: string) => `${ref.slice(0, -2)}${ref.at(-2) === "A" ? "B" : "A"}${ref.at(-1)!}`;

/** A menu path as the AIs suggested it: its one viewpoint, in its own words. */
const menuPathOf = (index: number): StartPathChoice => ({ title: VIEWPOINTS[index]!.title, question: VIEWPOINTS[index]!.question,
  members: [{ viewpoint_id: VIEWPOINTS[index]!.viewpoint_id }] });
const FIVE = [0, 1, 2, 3, 4].map(menuPathOf);
const SEVEN = [0, 1, 2, 3, 4, 5, 6].map(menuPathOf);
/** The person's own path: "Nuclear waste". */
const OWN_PATH: StartPathChoice = { ...WASTE, members: [{ own_text: WASTE.question }] };
const WITH_OWN = [...FIVE.slice(0, 4), OWN_PATH];

const baseAsk = (extra: Partial<AskRequest> = {}): AskRequest => ({ question_line: Q, risk_tier: "casual", tier_source: "ASKER",
  tier_provenance_ref: "asker:start", composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "start at the ask route",
  as_of: "2026-11-04T00:00:00.000Z", steering_presets: [], plan_tier: "premium", steering_annotations: [], ...extra });
const pathsOf = (over: Partial<StartPaths> = {}, signing: Signing = {}): StartPaths => ({
  source: "MENU", menu: signedMenu(signing), paths: [...FIVE], width: 5, chosen_by: "PERSON", ...over });
/** A Start from the reading of Q: its check and its chosen paths; `signing` moves every reference's binding at once. */
const startAsk = (extra: Partial<AskRequest> = {}, over: Partial<StartPaths> = {}, signing: Signing = {}): AskRequest =>
  baseAsk({ start_check: { ref: checkRef(signing) }, start_paths: pathsOf(over, signing), ...extra });
const withoutCheck = (request: AskRequest): AskRequest => {
  const { start_check: _check, ...rest } = request;
  void _check;
  return rest;
};

const POLICY_ON: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
const POLICY_NARROW: DebateShapePolicy = { ...POLICY_ON,
  startStep: { widths: { ...POLICY_ON.startStep!.widths, premium: { options: [3, 5], default: 5 } } } };
const POLICY_OFF: DebateShapePolicy = debateShapePolicyStartValues();
const viewOf = (policy: DebateShapePolicy): AdmissionView => Object.freeze({ registerVersion: ACTIVE, debateShapePolicy: policy,
  modelScorecardInForce: false });

/*
 * Task 36b: a stranger's public page, made up. Its one path is "pos-1"; the run behind it is PUBLIC_PARENT_RUN_ID, which the page never
 * shows. The join after submit is refused (NOT_PUBLIC), so the route answers 202 with `public_dig_not_joined`: only the hand-over is read.
 */
const PUBLIC_REF = "33333333-3333-4333-8333-333333333333";
const PUBLIC_PARENT_RUN_ID = "44444444-4444-4444-8444-444444444444";
const PUBLIC_TREE = Object.freeze({
  pool: {} as never,
  ownPage: { holdsPrivateDig: async () => false, standsSince: async () => null },
  tree: { readTreeOfRun: async () => null, readDigParent: async () => ({ root_run_id: PUBLIC_PARENT_RUN_ID, parent_run_id: PUBLIC_PARENT_RUN_ID,
    level: 0, writing: false }), join: async () => ({ outcome: "NOT_PUBLIC" as const, digLevel: null }) } as never,
  contributions: {} as never,
  readPublicDebate: async () => ({ story_short: { paths: [{ position_ref: "pos-1", node_refs: [] }] } }) as never
});

type Over = Readonly<{ view?: AdmissionView | null; outcome?: QuestionCheckOutcome; outcomeOf?: (text: string) => QuestionCheckOutcome;
  key?: "NONE"; dig?: boolean; publicTree?: boolean;
  /** The suggestions the stranger's public page offers under its answer, by id. */
  offered?: Readonly<Record<string, string>>;
  suggestions?: Readonly<Record<string, string>>; linkFails?: boolean; submitFails?: Error }>;
function apiOver(over: Over = {}) {
  const checked: string[] = [];
  // What each check was given beside its text: for a dig on a public debate, its typed texts and context.
  const typed: unknown[] = [];
  const submitted: unknown[][] = [];
  const suggestionReads: string[] = [];
  const linked: unknown[][] = [];
  let consentReads = 0;
  const application = {
    submit: async (...args: unknown[]) => { submitted.push(args); if (over.submitFails !== undefined) throw over.submitFails; return { run_ref: RUN_ID, status: "QUEUED" as const }; },
    readRunAnswer: async () => null
  } as unknown as AskApplication;
  const sessions = { ...testSessionApplication([IDENTITY]),
    readSensitiveDataConsent: async () => { consentReads += 1; return "given" as const; } };
  // The calls before Start given to the new debate.
  const give = async (input: Readonly<{ ownerRef: string; tryRef: string; runId: string }>) => {
    linked.push([input.ownerRef, input.tryRef, input.runId]);
    if (over.linkFails === true) throw Object.assign(new Error("database down"), { code: "57P01" });
    return 2;
  };
  const beforeStart = createBeforeStartLinks({ give, giveLate: give, report: (line) => console.error(JSON.stringify(line)), wait: async () => undefined });
  const api = buildApi({
    application, sessions, allowedOrigin: TEST_APP_ORIGIN,
    questionCheck: { check: async (text: string, ask?: Readonly<{ typed?: unknown }>) => { checked.push(text); typed.push(ask?.typed); return over.outcomeOf?.(text) ?? over.outcome ?? { outcome: "PASS" as const }; } },
    beforeStart,
    ...(over.key === "NONE" ? {} : { startStepKey: KEY }),
    ...(over.view === null ? {} : { admissionView: async () => over.view ?? viewOf(POLICY_ON) }),
    ...(over.dig === true ? {
      digModel: { readDigLevel: async () => 0, readPause: async () => null, resume: async () => "NOT_OWNED" as const },
      investigations: { join: async () => ({ outcome: "JOINED" as const, investigationId: "inv-1", digLevel: 1 }), reopen: async () => "REOPENED" as const }
    } : {}),
    ...(over.suggestions === undefined ? {} : { digSuggestionText: async (_ownerRef: string, _parentRunId: string, suggestionId: string) => {
      suggestionReads.push(suggestionId);
      return over.suggestions?.[suggestionId] ?? null;
    } }),
    ...(over.publicTree === true ? { publicTree: over.offered === undefined ? PUBLIC_TREE : { ...PUBLIC_TREE, readPublicDebate: async () => ({ ...await PUBLIC_TREE.readPublicDebate() as object,
      suggestions: Object.entries(over.offered!).map(([suggestion_id, text]) => ({ suggestion_id, text })) }) as never } } : {})
  } as never);
  const post = (payload: AskRequest | string) => api.inject({ method: "POST", url: "/v1/asks", payload,
    headers: typeof payload === "string" ? { ...HEADERS, "content-type": "application/json" } : HEADERS });
  return { api, post, checked, typed, submitted, suggestionReads, linked, consentReads: () => consentReads };
}
type Harness = ReturnType<typeof apiOver>;
const handOverOf = (harness: Harness): AskStartHandOver => harness.submitted[0]![3] as AskStartHandOver;

afterEach(() => {
  vi.useRealTimers();
});

describe("POST /v1/asks at Start: the paths signed at Next are verified and handed to submit", () => {
  it("the line as checked at Next: 202, nothing checked again, the paths handed over with the binding and the check's lock", async () => {
    const h = apiOver();
    const response = await h.post(startAsk());
    expect(response.statusCode).toBe(202);
    expect(h.checked).toEqual([]);
    expect(h.submitted).toHaveLength(1);
    expect(h.submitted[0]).toHaveLength(4);
    expect((h.submitted[0]![0] as AskRequest).question_line).toBe(Q);
    const handOver = handOverOf(h);
    expect(handOver).toEqual({ binding: { planKey: "premium", settingsVersion: ACTIVE }, lock: LOCK, verified: expect.any(Object) });
    expect(handOver.verified).toMatchObject({ source: "MENU", width: 5, questionEdited: false, ownWords: [] });
    expect(handOver.verified!.paths.map((path) => [path.pathId, path.author])).toEqual(
      ["b1", "b2", "b3", "b4", "b5"].map((pathId) => [pathId, "AI_SUGGESTION"]));
    await h.api.close();
  });

  it("with a line the question does not say (what matters): only those words are checked", async () => {
    const h = apiOver();
    expect((await h.post(startAsk({ purpose_lines: { matters: "the cost" } }))).statusCode).toBe(202);
    expect(h.checked).toEqual(["the cost"]);
    await h.api.close();
  });

  it("no start_check (an old or broken page): the whole line, then the person's own words, one per line", async () => {
    const h = apiOver();
    expect((await h.post(withoutCheck(startAsk({}, { paths: WITH_OWN })))).statusCode).toBe(202);
    expect(h.checked).toEqual([`${Q}\n\nNuclear waste\nWhere would the waste be kept for centuries?`]);
    expect(handOverOf(h)).toMatchObject({ lock: null, verified: { questionEdited: false, ownWords: [WASTE.title, WASTE.question] } });
    await h.api.close();
  });

  it("the line changed on step 2 (read-d2): one check of the whole line and the own words; the paths kept; submit gets the whole line", async () => {
    const h = apiOver();
    const response = await h.post(startAsk({ question_line: Q_EDITED }, { paths: WITH_OWN }));
    expect(response.statusCode).toBe(202);
    expect(h.checked).toEqual([`${Q}\n\nUp to 2050.\nAnd what about jobs?\n\nNuclear waste\nWhere would the waste be kept for centuries?`]);
    expect((h.submitted[0]![0] as AskRequest).question_line).toBe(Q_EDITED);
    const handOver = handOverOf(h);
    expect(handOver.verified!.questionEdited).toBe(true);
    expect(handOver.verified!.paths.map((path) => path.pathId)).toEqual(["b1", "b2", "b3", "b4", "b5"]);
    expect(handOver.verified!.paths[4]).toMatchObject({ author: "PERSON_OWN_VIEW", title: WASTE.title, question: WASTE.question });
    expect(handOver.lock).toEqual(LOCK);
    await h.api.close();
  });

  it("read-d3: an answer written into the line in the page's own sentence is read once, with the answer itself beside it", async () => {
    const h = apiOver();
    const line = `${Q}\n\nLooking at Romania.`;
    expect((await h.post(startAsk({ question_line: line, purpose_lines: { answers: [ROMANIA] } }))).statusCode).toBe(202);
    expect(h.checked).toEqual([`${line}\n\n${purposeAnswerSentence(ROMANIA)}`]);
    const said = `${Q}\n\n${purposeAnswerSentence(ROMANIA)}`;
    expect((await h.post(startAsk({ question_line: said, purpose_lines: { answers: [ROMANIA] } }))).statusCode).toBe(202);
    expect(h.checked.slice(1)).toEqual([said]);
    await h.api.close();
  });

  it("answersSaid: the answers are left out as said; without the option, today's lines byte for byte", () => {
    expect(purposeLinesUnsaid(Q, { answers: [ROMANIA] }, { answersSaid: true })).toEqual([]);
    expect(purposeLinesUnsaid(Q, { answers: [ROMANIA] })).toEqual([purposeAnswerSentence(ROMANIA)]);
    expect(purposeLinesUnsaid(Q, { answers: [ROMANIA], matters: "the cost", angles: ["jobs"] }, { answersSaid: true })).toEqual(["the cost", "jobs"]);
    expect(questionWithPurposeLines(Q, { answers: [ROMANIA], matters: "the cost" }, { answersSaid: true })).toBe(`${Q}\n\nthe cost`);
    expect(questionWithPurposeLines(Q, { answers: [ROMANIA] })).toBe(`${Q}\n\n${purposeAnswerSentence(ROMANIA)}`);
  });

  it("the changed line refused by the check: 422 with the check's body, submit never called", async () => {
    const outcome: QuestionCheckOutcome = { outcome: "REFUSE", kind: "DRUGS", screen: "REFUSE", emergencyNumber: false };
    const h = apiOver({ outcome });
    const response = await h.post(startAsk({ question_line: Q_EDITED }, { paths: WITH_OWN }));
    expect(response.statusCode).toBe(422);
    expect(response.json()).toEqual({ error: "QUESTION_NOT_STARTED", message: "QUESTION_NOT_STARTED", kind: "DRUGS", screen: "REFUSE",
      emergency_number: false });
    expect(h.checked).toHaveLength(1);
    expect(h.submitted).toEqual([]);
    await h.api.close();
  });

  it("a changed line whose late list comes from another reading: 409 START_PATHS_STALE, nothing checked or submitted", async () => {
    const h = apiOver();
    const response = await h.post(startAsk({ question_line: Q_EDITED }, { late_lists: [signedLate({ questionLine: OTHER_Q })] }));
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: "START_PATHS_STALE", message: "START_PATHS_STALE" });
    expect(h.checked).toEqual([]);
    expect(h.submitted).toEqual([]);
    await h.api.close();
  });
});

/*
 * Final review A1: the brief a result answer carries (what the result is written to: "A full panettone recipe ...") is words the person
 * may have typed on step 2, so Start's question check reads it with their own words, and the crisis screen reads it first. A brief equal
 * to its answer (the page's own for a typed answer) is said already: no extra text.
 */
describe("a result answer's brief is read as the person's words at Start", () => {
  const LINE = `${Q}\n\nWhat I want to get is: a plan.`;
  const answerOf = (brief: string) => Object.freeze({ question: "What I want to get is:", answer: "a plan", result: true as const, brief });
  const REFUSED = "where to buy cocaine for the workers";
  const refuseOnBrief = (text: string): QuestionCheckOutcome => (text.includes(REFUSED)
    ? { outcome: "REFUSE", kind: "DRUGS", screen: "REFUSE", emergencyNumber: false } : { outcome: "PASS" });

  it("a hand-made brief with refused words, on the line as checked at Next: the brief alone is checked, 422 at Start, submit never called", async () => {
    const h = apiOver({ outcomeOf: refuseOnBrief });
    const response = await h.post(startAsk({ purpose_lines: { answers: [answerOf(`A full plan, and ${REFUSED}`)] } }));
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ error: "QUESTION_NOT_STARTED", kind: "DRUGS" });
    expect(h.checked).toEqual([`What I want to get is: a plan.\nA full plan, and ${REFUSED}`]);
    expect(h.submitted).toEqual([]);
    await h.api.close();
  });

  it("a brief equal to its answer costs no extra text: nothing to check on the line as checked at Next", async () => {
    const h = apiOver({ outcomeOf: refuseOnBrief });
    expect((await h.post(startAsk({ question_line: LINE, purpose_lines: { answers: [answerOf("a plan")] } }, {}, { questionLine: LINE }))).statusCode).toBe(202);
    expect(h.checked).toEqual([]);
    expect(startQuestionCheckText({ questionLine: LINE, purposeLines: { answers: [answerOf("a plan")] }, ownWords: [], startCheckVerified: false,
      questionEdited: false })).toBe(questionWithPurposeLines(LINE, { answers: [answerOf("a plan")] }));
    await h.api.close();
  });

  it("a brief is read after the line's unsaid words, before the own words, on every kind of check text", () => {
    const lines = { matters: "the cost", answers: [answerOf("A plan for every week")] };
    expect(startQuestionCheckText({ questionLine: LINE, purposeLines: lines, ownWords: ["Nuclear waste"], startCheckVerified: true, questionEdited: false }))
      .toBe("the cost\nA plan for every week\nNuclear waste");
    expect(startQuestionCheckText({ questionLine: LINE, purposeLines: lines, ownWords: ["Nuclear waste"], startCheckVerified: true, questionEdited: true }))
      .toBe(`${questionWithPurposeLines(LINE, lines)}\n\nA plan for every week\nNuclear waste`);
    expect(startQuestionCheckText({ questionLine: LINE, purposeLines: lines, ownWords: [], startCheckVerified: false, questionEdited: false }))
      .toBe(`${questionWithPurposeLines(LINE, lines)}\n\nA plan for every week`);
  });

  // Completion round: an ask with no start step at all (a hand-made POST, an old page) is checked on its whole line, and the brief
  // with it; a brief equal to its answer leaves today's text byte for byte.
  it("no start_check and no start_paths: the whole line, then the brief; refused words in the brief refuse the ask, submit never called", async () => {
    const h = apiOver({ outcomeOf: refuseOnBrief });
    const lines = { answers: [answerOf(`A full plan, and ${REFUSED}`)] };
    const response = await h.post(baseAsk({ purpose_lines: lines }));
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ error: "QUESTION_NOT_STARTED", kind: "DRUGS" });
    expect(h.checked).toEqual([`${questionWithPurposeLines(Q, lines)}\n\nA full plan, and ${REFUSED}`]);
    expect(h.submitted).toEqual([]);
    await h.api.close();
    const same = apiOver({ outcomeOf: refuseOnBrief });
    const equal = { answers: [answerOf("a plan")] };
    expect((await same.post(baseAsk({ purpose_lines: equal }))).statusCode).toBe(202);
    expect(same.checked).toEqual([questionWithPurposeLines(Q, equal)]);
    expect(wholeQuestionCheckText(Q, equal)).toBe(questionWithPurposeLines(Q, equal));
    expect(wholeQuestionCheckText(Q, undefined)).toBe(Q);
    await same.api.close();
  });

  it("no start step: crisis words in a brief get help first, nothing checked or submitted", async () => {
    const h = apiOver();
    const response = await h.post(baseAsk({ purpose_lines: { answers: [answerOf(CRISIS)] } }));
    expect(response.statusCode).toBe(422);
    expect(response.json().error).toBe(CRISIS_SUPPORT_OFFERED);
    expect([h.consentReads(), h.checked.length, h.submitted.length]).toEqual([0, 0, 0]);
    await h.api.close();
  });

  it("crisis words in a brief: 422 CRISIS_SUPPORT_OFFERED before the consent is read, nothing checked or submitted", async () => {
    const h = apiOver();
    const response = await h.post(startAsk({ purpose_lines: { answers: [answerOf(CRISIS)] } }));
    expect(response.statusCode).toBe(422);
    expect(response.json()).toEqual({ error: CRISIS_SUPPORT_OFFERED, message: CRISIS_SUPPORT_OFFERED, country: null });
    expect([h.consentReads(), h.checked.length, h.submitted.length]).toEqual([0, 0, 0]);
    expect(startTextsOfBody({ question_line: LINE, purpose_lines: { answers: [answerOf("a plan"), answerOf("A plan for every week")] } }))
      .toEqual(["A plan for every week"]);
    await h.api.close();
  });

  it("crisis words in an answer the line does not hold: the same help, no model reads them", async () => {
    const h = apiOver();
    const response = await h.post(startAsk({ purpose_lines: { answers: [{ question: "What do you want?", answer: CRISIS }] } }));
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ error: CRISIS_SUPPORT_OFFERED });
    expect([h.checked.length, h.submitted.length]).toEqual([0, 0]);
    await h.api.close();
  });
});

describe("crisis words anywhere the person wrote them come first", () => {
  it("in an own path: 422 CRISIS_SUPPORT_OFFERED before the consent is read, nothing checked or submitted", async () => {
    const h = apiOver();
    const crisisPath: StartPathChoice = { title: "Tonight", question: "What now?", members: [{ own_text: CRISIS }] };
    const response = await h.post(startAsk({}, { paths: [...FIVE.slice(0, 4), crisisPath] }));
    expect(response.statusCode).toBe(422);
    expect(response.json()).toEqual({ error: CRISIS_SUPPORT_OFFERED, message: CRISIS_SUPPORT_OFFERED, country: null });
    expect([h.consentReads(), h.checked.length, h.submitted.length]).toEqual([0, 0, 0]);
    await h.api.close();
  });

  it("typed on step 2 into the line: the same 422, before the consent read", async () => {
    const h = apiOver();
    const response = await h.post(startAsk({ question_line: `${Q}\n\n${CRISIS}` }));
    expect(response.statusCode).toBe(422);
    expect(response.json().error).toBe(CRISIS_SUPPORT_OFFERED);
    expect([h.consentReads(), h.checked.length, h.submitted.length]).toEqual([0, 0, 0]);
    await h.api.close();
  });

  // The question line's cap holds for every word typed on step 2 too (crisisCheckTexts): an own text whose spelling for the check
  // passes crisisCheckMaxChars() (compatibility forms such as ﷺ, 18 letters each), or texts that together pass the request's cap,
  // are never checked in part: help numbers, never a debate. The largest legal Start in ordinary words still goes (the body limit's
  // test below).
  it("an own text that spells past the check's cap: the same 422, before the consent read, nothing checked or submitted", async () => {
    const h = apiOver();
    const flood: StartPathChoice = { title: "Tonight", question: "What now?", members: [{ own_text: "\u{FDFA}".repeat(START_STEP_LIMITS.ownTextMaxChars) }] };
    const response = await h.post(startAsk({}, { paths: [...FIVE.slice(0, 4), flood] }));
    expect(response.statusCode).toBe(422);
    expect(response.json().error).toBe(CRISIS_SUPPORT_OFFERED);
    expect([h.consentReads(), h.checked.length, h.submitted.length]).toEqual([0, 0, 0]);
    await h.api.close();
  });

  it("own texts that together spell past the request's cap, each under its own: the same 422, nothing checked or submitted", async () => {
    const h = apiOver();
    // ﬃ spells as three letters: four own texts of 3,000 letters on each of seven paths, 84,000 in all.
    const paths = Array.from({ length: 7 }, (_, p): StartPathChoice => ({ title: `Path ${p}`, question: `Question ${p}?`,
      members: Array.from({ length: 4 }, (_, m) => ({ own_text: `${p}${m}${"\u{FB03}".repeat(998)}` })) }));
    const response = await h.post(startAsk({}, { paths, width: 7 }));
    expect(response.statusCode).toBe(422);
    expect(response.json().error).toBe(CRISIS_SUPPORT_OFFERED);
    expect([h.consentReads(), h.checked.length, h.submitted.length]).toEqual([0, 0, 0]);
    await h.api.close();
  });
});

describe("refusals of the paths, each before the check and before submit", () => {
  it.each([
    ["How wide 4", () => startAsk({}, { paths: FIVE.slice(0, 3), width: 4 }), 400, "START_PATHS_TOO_MANY"],
    ["a tampered menu reference", () => startAsk({}, { menu: { menu: MENU, ref: flippedMac(signedMenu().ref) } }), 400, "START_PATHS_INVALID"],
    ["references signed for Free while the person is now on premium", () => startAsk({}, {}, { planKey: "free" }), 409, "START_PATHS_STALE"]
  ] as const)("%s: %i %s", async (_name, request, status, code) => {
    const h = apiOver();
    const response = await h.post(request());
    expect(response.statusCode).toBe(status);
    expect(response.json()).toEqual({ error: code, message: code });
    expect([h.checked.length, h.submitted.length]).toEqual([0, 0]);
    await h.api.close();
  });

  it("answer Q8: 7 paths at width 7 signed under 30 while 31 offers [3, 5]: 409 START_PATHS_NARROWED, nothing checked or submitted", async () => {
    const h = apiOver({ view: viewOf(POLICY_NARROW) });
    const response = await h.post(startAsk({}, { paths: SEVEN, width: 7 }, { settingsVersion: 30 }));
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: "START_PATHS_NARROWED", message: "START_PATHS_NARROWED" });
    expect([h.checked.length, h.submitted.length]).toEqual([0, 0]);
    await h.api.close();
  });

  it("the status of every START_PATHS refusal: INVALID and TOO_MANY 400; STALE, NARROWED and EXPIRED 409", () => {
    expect(["START_PATHS_INVALID", "START_PATHS_TOO_MANY", "START_PATHS_STALE", "START_PATHS_NARROWED", "START_PATHS_EXPIRED"]
      .map(askRefusalStatus)).toEqual([400, 400, 409, 409, 409]);
    // Every other ask refusal keeps its status.
    expect(askRefusalStatus("MAKER_INVENTORY_UNSATISFIED")).toBe(422);
  });
});

describe("answer Q8: no lifetime, and a settings version that moved keeps the paths", () => {
  it("references signed 40 days earlier: 202, the paths handed over", async () => {
    const request = startAsk();
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    vi.setSystemTime(new Date(NOW.getTime() + FORTY_DAYS));
    const h = apiOver();
    expect((await h.post(request)).statusCode).toBe(202);
    expect(handOverOf(h).verified!.paths).toHaveLength(5);
    await h.api.close();
  });

  it("references signed under version 30 while 31 is active (widths [3, 5, 7]): 202 with the five paths, bound to the active version", async () => {
    const h = apiOver();
    expect((await h.post(startAsk({}, {}, { settingsVersion: 30 }))).statusCode).toBe(202);
    expect(handOverOf(h)).toMatchObject({ binding: { planKey: "premium", settingsVersion: ACTIVE }, lock: LOCK });
    expect(handOverOf(h).verified!.paths).toHaveLength(5);
    await h.api.close();
  });
});

describe("where the step does not run, today's ask", () => {
  it("the switch off: a MENU is 409 STALE; a lone start_check is ignored, the whole line checked, submit given three arguments", async () => {
    const h = apiOver({ view: viewOf(POLICY_OFF) });
    const menu = await h.post(startAsk());
    expect(menu.statusCode).toBe(409);
    expect(menu.json()).toEqual({ error: "START_PATHS_STALE", message: "START_PATHS_STALE" });
    const lone = await h.post(baseAsk({ start_check: { ref: checkRef() }, purpose_lines: { matters: "the cost" } }));
    expect(lone.statusCode).toBe(202);
    expect(h.checked).toEqual([`${Q}\n\nthe cost`]);
    expect(h.submitted).toHaveLength(1);
    expect(h.submitted[0]).toHaveLength(3);
    await h.api.close();
  });

  it("no view (no settings version named): a lone check is ignored and the ask is today's; a MENU is 409 STALE", async () => {
    const h = apiOver({ view: null });
    expect((await h.post(baseAsk({ start_check: { ref: checkRef() } }))).statusCode).toBe(202);
    expect(h.checked).toEqual([Q]);
    expect(h.submitted[0]).toHaveLength(3);
    expect((await h.post(startAsk())).json()).toEqual({ error: "START_PATHS_STALE", message: "START_PATHS_STALE" });
    await h.api.close();
  });

  it("an ask with no start members is today's: the whole line checked, three arguments", async () => {
    const h = apiOver();
    expect((await h.post(baseAsk({ purpose_lines: { answers: [ROMANIA] } }))).statusCode).toBe(202);
    expect(h.checked).toEqual([`${Q}\n\n${purposeAnswerSentence(ROMANIA)}`]);
    expect(h.submitted[0]).toHaveLength(3);
    await h.api.close();
  });

  it("startStepOnInView: the switch is the version's (its row, no valid scorecard), the same for every plan", () => {
    expect(startStepOnInView(viewOf(POLICY_ON))).toBe(true);
    expect(startStepOnInView(viewOf(POLICY_NARROW))).toBe(true);
    expect(startStepOnInView(viewOf(POLICY_OFF))).toBe(false);
    expect(startStepOnInView(viewOf({ ...POLICY_ON, enabled: false }))).toBe(false);
    expect(startStepOnInView({ ...viewOf(POLICY_ON), modelScorecardInForce: true })).toBe(false);
    expect(startStepOnInView({ modelScorecardInForce: false })).toBe(false);
    for (const plan of ["free", "plus", "pro", "max", "premium"] as const) {
      expect(startWidthsOfView(viewOf(POLICY_ON), plan), plan).not.toBeNull();
      expect(startWidthsOfView(viewOf(POLICY_OFF), plan), plan).toBeNull();
    }
  });

  it("no key composed: chosen paths are 400 START_PATHS_INVALID; a lone check is ignored", async () => {
    const h = apiOver({ key: "NONE" });
    expect((await h.post(startAsk())).json()).toEqual({ error: "START_PATHS_INVALID", message: "START_PATHS_INVALID" });
    expect((await h.post(baseAsk({ start_check: { ref: checkRef() } }))).statusCode).toBe(202);
    expect(h.checked).toEqual([Q]);
    expect(h.submitted[0]).toHaveLength(3);
    await h.api.close();
  });
});

describe("a dig's picks", () => {
  const PICKS = [
    { kind: "OWN_VIEW" as const, suggestion_id: null, place: "w", text: "I worry about earthquakes near the plants." },
    { kind: "NEEDS_MORE_WEB" as const, suggestion_id: "sg-1", place: "w", text: "Who pays if building runs years late?" }
  ];
  const digAsk = baseAsk({ question_line: `${Q} Dig: the risks.`, parent: { parent_run_id: PARENT_RUN_ID, places: [], mode: "quick", picks: PICKS } });

  it("on a version where the step runs: one path per pick, handed over (an unread parent answer: never passed off as an AI's)", async () => {
    const h = apiOver({ dig: true });
    expect((await h.post(digAsk)).statusCode).toBe(202);
    const verified = handOverOf(h).verified!;
    expect(verified).toMatchObject({ source: "DIG_PICKS", width: 2, menu: null, carryOnToReport: false });
    expect(verified.paths.map((path) => [path.pathId, path.author, path.question])).toEqual([
      ["b1", "PERSON_OWN_VIEW", PICKS[0]!.text], ["b2", "PERSON_EDITED", PICKS[1]!.text]]);
    // The picks are the person's words: checked with the line.
    expect(h.checked).toEqual([`${Q} Dig: the risks.\n\n${PICKS[0]!.text}\nWho pays if building runs years late?`]);
    await h.api.close();
  });

  it("on a version without the switch: 202 and no hand-over (today's dig), its DIG_PICKS paths ignored", async () => {
    const h = apiOver({ dig: true, view: viewOf(POLICY_OFF) });
    expect((await h.post(digAsk)).statusCode).toBe(202);
    // No hand-over; a dig's level comes fifth (0243: its climb in the expected figure), the parent's level read at admission plus one.
    // With it the debate it digs, which Start holds against a Delete while the dig is made.
    expect(h.submitted[0]).toHaveLength(5);
    expect(h.submitted[0]![3]).toBeUndefined();
    expect(h.submitted[0]![4]).toEqual({ digLevel: 1, ownDig: digAsk.parent });
    expect(h.checked).toEqual([`${Q} Dig: the risks.`]);
    const combined = { ...digAsk, start_paths: { source: "DIG_PICKS" as const, width: 1, chosen_by: "PERSON" as const,
      paths: [{ title: "The risks", question: "What are the risks of the plants?", members: [{ pick_no: 1 }, { pick_no: 2 }] }] } };
    expect((await h.post(combined)).statusCode).toBe(202);
    expect(h.submitted[1]![3]).toBeUndefined();
    expect(h.checked[1]).toBe(`${Q} Dig: the risks.`);
    await h.api.close();
  });

  it("review: a check from Next sent with a dig's picks and a line of its own: the dig's whole line is checked, never only the picks", async () => {
    // A check signed for Q vouches for Q alone. One path per pick has no reading of its own, so whether the line was edited is the
    // check's: the dig's line is not Q, and the one check reads it whole, then the picks.
    const h = apiOver({ dig: true });
    expect((await h.post({ ...digAsk, start_check: { ref: checkRef() } })).statusCode).toBe(202);
    expect(handOverOf(h)).toMatchObject({ lock: LOCK, verified: { source: "DIG_PICKS", width: 2 } });
    expect(h.checked).toEqual([`${Q} Dig: the risks.\n\n${PICKS[0]!.text}\nWho pays if building runs years late?`]);
    await h.api.close();
  });

  it("a dig's combined picks (DIG_PICKS) where the step runs: the person's paths, handed over and checked with the line", async () => {
    const h = apiOver({ dig: true });
    const combined = { ...digAsk, start_paths: { source: "DIG_PICKS" as const, width: 1, chosen_by: "PERSON" as const,
      paths: [{ title: "The risks", question: "What are the risks of the plants?", members: [{ pick_no: 1 }, { pick_no: 2 }] }] } };
    expect((await h.post(combined)).statusCode).toBe(202);
    expect(handOverOf(h).verified).toMatchObject({ source: "DIG_PICKS", width: 1 });
    expect(handOverOf(h).verified!.paths.map((path) => path.author)).toEqual(["PERSON_EDITED"]);
    expect(h.checked).toEqual([`${Q} Dig: the risks.\n\nThe risks\nWhat are the risks of the plants?\n${PICKS[0]!.text}\n${PICKS[1]!.text}`]);
    await h.api.close();
  });
});

describe("Task 36b: a public dig's picks become its paths where the step runs, as an own dig's do", () => {
  const LINE = `${Q} Dig: the risks.`;
  const PICKS = [
    { kind: "OWN_VIEW" as const, suggestion_id: null, place: "path:pos-1", text: "I worry about earthquakes near the plants." },
    { kind: "NEEDS_MORE_WEB" as const, suggestion_id: "sg-1", place: "path:pos-1", text: "Who pays if building runs years late?" }
  ];
  /* The page's suggestion, word for word: an own dig's reader would call the second pick the AI's. A public dig never reads it. */
  const SUGGESTED = Object.freeze({ "sg-1": PICKS[1]!.text });
  const EIGHT = Array.from({ length: 8 }, (_, index) => ({ kind: "OWN_VIEW" as const, suggestion_id: null, place: "path:pos-1",
    text: `Made-up worry number ${String(index + 1)}.` }));
  const publicAsk = (picks?: NonNullable<AskRequest["public_parent"]>["picks"]): AskRequest =>
    baseAsk({ question_line: LINE, public_parent: { public_ref: PUBLIC_REF, places: ["path:pos-1"], mode: "quick", ...(picks === undefined ? {} : { picks }) } });
  const ownAsk = (picks: typeof PICKS | typeof EIGHT): AskRequest =>
    baseAsk({ question_line: LINE, parent: { parent_run_id: PARENT_RUN_ID, places: ["path:pos-1"], mode: "quick", picks } });

  // The join after submit is refused in this made-up world, and says so in one log line: kept off the test output.
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("(a) where the step runs: one path per pick, source DIG_PICKS, each pick's author digPickAuthorOf(pick, null); the suggestion never read", async () => {
    const h = apiOver({ dig: true, publicTree: true, suggestions: SUGGESTED });
    expect((await h.post(publicAsk(PICKS))).statusCode).toBe(202);
    // The hand-over, then the dig's level on the public tree (0243), as the room read names it.
    expect(h.submitted[0]).toHaveLength(5);
    expect(h.submitted[0]![4]).toEqual({ digLevel: 0 });
    const handOver = handOverOf(h);
    expect(handOver).toMatchObject({ binding: { planKey: "premium", settingsVersion: ACTIVE }, lock: null });
    expect(handOver.verified).toMatchObject({ source: "DIG_PICKS", width: 2, chosenBy: "PERSON", menu: null, carryOnToReport: false });
    expect(handOver.verified!.paths.map((path) => [path.pathId, path.author, path.question])).toEqual([
      ["b1", digPickAuthorOf(PICKS[0]!, null), PICKS[0]!.text], ["b2", digPickAuthorOf(PICKS[1]!, null), PICKS[1]!.text]]);
    expect(handOver.verified!.paths.map((path) => path.author)).toEqual(["PERSON_OWN_VIEW", "PERSON_EDITED"]);
    expect(h.suggestionReads).toEqual([]);
    // The picks are the person's words, as on an own dig: checked once, each a typed text of its own beside the line.
    expect(h.checked).toEqual([LINE]);
    expect(h.typed).toEqual([expect.objectContaining({ typed: [{ id: "pick:0", text: PICKS[0]!.text }, { id: "pick:1", text: PICKS[1]!.text },
      { id: "question", text: LINE }] })]);
    await h.api.close();
  });

  it("(a2) a suggestion the page offers, picked word for word, is handed on as the AIs' once the check has passed; the check reads what it read before", async () => {
    const h = apiOver({ dig: true, publicTree: true, offered: SUGGESTED });
    expect((await h.post(publicAsk(PICKS))).statusCode).toBe(202);
    const verified = handOverOf(h).verified!;
    expect(verified.paths.map((path) => path.author)).toEqual(["PERSON_OWN_VIEW", "AI_SUGGESTION"]);
    expect(verified.paths[1]).toMatchObject({ ownWords: [], viewpoints: [{ own: false }] });
    expect(verified.ownWords).toEqual([PICKS[0]!.text]);
    // The suggestion is the page's own words: context, never judged as typed. The person's view is judged.
    expect(h.typed).toEqual([expect.objectContaining({ typed: [{ id: "pick:0", text: PICKS[0]!.text }, { id: "question", text: LINE }] })]);
    // The run behind the page is never read for it.
    expect(h.suggestionReads).toEqual([]);
    // A check that finds something still answers as it did, and nothing is handed on.
    const refused = apiOver({ dig: true, publicTree: true, offered: SUGGESTED, outcome: { outcome: "REFUSE", reason: "HARM" } as never });
    expect((await refused.post(publicAsk(PICKS))).statusCode).not.toBe(202);
    expect(refused.submitted).toHaveLength(0);
    await h.api.close();
    await refused.api.close();
  });

  it("(a3) a suggestion with a word changed, or under an id the page does not offer, stays the person's; two offered ones joined as the page joins them are the AIs'", async () => {
    const reworded = { ...PICKS[1]!, text: `${PICKS[1]!.text} And when?` };
    const unknown = { ...PICKS[1]!, suggestion_id: "sg-9" };
    for (const pick of [reworded, unknown]) {
      const h = apiOver({ dig: true, publicTree: true, offered: SUGGESTED });
      expect((await h.post(publicAsk([PICKS[0]!, pick]))).statusCode).toBe(202);
      expect(handOverOf(h).verified!.paths.map((path) => path.author)).toEqual(["PERSON_OWN_VIEW", "PERSON_EDITED"]);
      expect(handOverOf(h).verified!.paths[1]!.ownWords).toContain(pick.text);
      await h.api.close();
    }
    const second = { kind: "NEEDS_MORE_WEB" as const, suggestion_id: "sg-2", place: "path:pos-1", text: "Can the grid carry the power?" };
    const words = joinedPathWords([PICKS[1]!, second].map((pick) => ({ title: pick.text, question: pick.text })));
    const joined = (picks: NonNullable<AskRequest["public_parent"]>["picks"]) => ({ ...publicAsk(picks), start_paths: { source: "DIG_PICKS" as const, width: 1,
      chosen_by: "PERSON" as const, paths: [{ ...words, members: [{ pick_no: 1 }, { pick_no: 2 }] }] } });
    const h = apiOver({ dig: true, publicTree: true, offered: { ...SUGGESTED, "sg-2": second.text } });
    expect((await h.post(joined([PICKS[1]!, second]))).statusCode).toBe(202);
    expect(handOverOf(h).verified!.paths[0]).toMatchObject({ author: "AI_COMBINED", ownWords: [] });
    await h.api.close();
    const mixed = apiOver({ dig: true, publicTree: true, offered: SUGGESTED });
    expect((await mixed.post(joined([PICKS[1]!, second]))).statusCode).toBe(202);
    expect(handOverOf(mixed).verified!.paths[0]!.author).toBe("PERSON_EDITED");
    await mixed.api.close();
  });

  it("(a4) joined words the AI wrote for two offered picks are the AIs'; written from a request that gave a card a title of its own, they are the person's, and judged", async () => {
    const second = { kind: "NEEDS_MORE_WEB" as const, suggestion_id: "sg-2", place: "path:pos-1", text: "Can the grid carry the power?" };
    const picks = [PICKS[1]!, second];
    const words = { title: "Who is to blame", question: "Is Dan Popescu of 5 Oak Street to blame for the late years?" };
    const press = async (title: string | null) => {
      const h = apiOver({ dig: true, publicTree: true, offered: { ...SUGGESTED, "sg-2": second.text } });
      const members = picks.map((pick, at) => ({ viewpoint_id: null, pick_no: at + 2, title: at === 0 ? title : null, question: pick.text }));
      const combine_ref = signStartCombine(KEY, { ownerScope: SCOPE, context: startPublicDigContextOf(KEY, { ownerScope: SCOPE, parentRunId: PUBLIC_PARENT_RUN_ID }), ...words,
        membersHash: startMembersHash(members), pickTextsHash: startPickTextsHash(members) });
      expect((await h.post({ ...publicAsk(picks), start_paths: { source: "DIG_PICKS", width: 1, chosen_by: "PERSON",
        paths: [{ ...words, members: [{ pick_no: 1 }, { pick_no: 2 }], combine_ref }] } })).statusCode).toBe(202);
      const judged = (h.typed[0] as Readonly<{ typed: readonly Readonly<{ text: string }>[] }>).typed.some((one) => one.text.includes(words.question));
      await h.api.close();
      return [handOverOf(h).verified!.paths[0]!.author, judged];
    };
    expect(await press(null)).toEqual(["AI_COMBINED", false]);
    expect(await press("Dan Popescu of 5 Oak Street is to blame")).toEqual(["PERSON_EDITED", true]);
  });

  it("(b) on a version without the switch: 202 and no hand-over (today's public dig; its level fifth)", async () => {
    const h = apiOver({ dig: true, publicTree: true, view: viewOf(POLICY_OFF) });
    expect((await h.post(publicAsk(PICKS))).statusCode).toBe(202);
    expect(h.submitted[0]![3]).toBeUndefined();
    expect(h.submitted[0]![4]).toEqual({ digLevel: 0 });
    // Its words join a public page, so its picks are judged text by text here too, as where the step runs.
    expect(h.checked).toEqual([LINE]);
    expect(h.typed).toEqual([expect.objectContaining({ typed: [{ id: "pick:0", text: PICKS[0]!.text }, { id: "pick:1", text: PICKS[1]!.text },
      { id: "question", text: LINE }] })]);
    await h.api.close();
  });

  it("(c) eight picks: 400 START_PATHS_TOO_MANY, as for an own dig; nothing checked or submitted", async () => {
    for (const ask of [publicAsk(EIGHT), ownAsk(EIGHT)]) {
      const h = apiOver({ dig: true, publicTree: true });
      const response = await h.post(ask);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "START_PATHS_TOO_MANY", message: "START_PATHS_TOO_MANY" });
      expect([h.checked.length, h.submitted.length]).toEqual([0, 0]);
      await h.api.close();
    }
  });

  it("(d) an own dig's hand-over, byte for byte as before (its suggestion read from its own debate)", async () => {
    const h = apiOver({ dig: true, publicTree: true, suggestions: SUGGESTED });
    expect((await h.post(ownAsk(PICKS))).statusCode).toBe(202);
    expect(h.suggestionReads).toEqual(["sg-1"]);
    const [own, suggested] = [PICKS[0]!.text, PICKS[1]!.text];
    expect(JSON.stringify(handOverOf(h))).toBe(JSON.stringify({
      binding: { planKey: "premium", settingsVersion: ACTIVE },
      verified: { source: "DIG_PICKS", width: 2, chosenBy: "PERSON", carryOnToReport: false, questionSwap: null, paths: [
        { pathId: "b1", pathNo: 1, author: "PERSON_OWN_VIEW", title: own, question: own,
          viewpoints: [{ viewpointId: null, pickNo: 1, title: null, question: own, own: true }], ownWords: [own] },
        { pathId: "b2", pathNo: 2, author: "AI_SUGGESTION", title: suggested, question: suggested,
          viewpoints: [{ viewpointId: null, pickNo: 2, title: null, question: suggested, own: false }], ownWords: [] }
      ], menu: null, ownWords: [own], questionEdited: false },
      lock: null
    }));
    expect(h.checked).toEqual([`${LINE}\n\n${own}`]);
    await h.api.close();
  });

  it("(e) a public dig with no picks: no hand-over, where the step runs too", async () => {
    const h = apiOver({ dig: true, publicTree: true });
    expect((await h.post(publicAsk())).statusCode).toBe(202);
    expect(h.submitted[0]![3]).toBeUndefined();
    expect(h.checked).toEqual([LINE]);
    await h.api.close();
  });

  it("(f) one rule for both digs: a public dig's combined picks (DIG_PICKS) are the person's paths; a menu on a dig is 400 INVALID", async () => {
    const h = apiOver({ dig: true, publicTree: true });
    const combined = { ...publicAsk(PICKS), start_paths: { source: "DIG_PICKS" as const, width: 1, chosen_by: "PERSON" as const,
      paths: [{ title: "The risks", question: "What are the risks of the plants?", members: [{ pick_no: 1 }, { pick_no: 2 }] }] } };
    expect((await h.post(combined)).statusCode).toBe(202);
    expect(handOverOf(h).verified).toMatchObject({ source: "DIG_PICKS", width: 1 });
    expect(handOverOf(h).verified!.paths.map((path) => path.author)).toEqual(["PERSON_EDITED"]);
    const menu = await h.post({ ...publicAsk(PICKS), start_paths: pathsOf() });
    expect(menu.statusCode).toBe(400);
    expect(menu.json()).toEqual({ error: "START_PATHS_INVALID", message: "START_PATHS_INVALID" });
    expect(h.submitted).toHaveLength(1);
    await h.api.close();
  });
});

describe("How wide in the dig brief: one path per candidate, signed by the brief, handed over as the AI's", () => {
  const LINE = "Which risk of the plants is the most likely, and what follows from it?";
  const CANDIDATES = ["Building runs years late", "The grid cannot carry the power", "Costs fall on households"];
  const candidatesOf = (parentRunId: string): StartPaths => ({ source: "DIG_PICKS", width: 3, chosen_by: "PERSON",
    paths: signBriefCandidatePaths(KEY, { ownerScope: SCOPE, parentRunId, place: "path:pos-1" }, CANDIDATES)
      .map((path, at) => ({ title: path.title, question: path.question, members: [{ candidate_no: at + 1 }], combine_ref: path.ref })) });
  const own = (startPaths: StartPaths): AskRequest =>
    baseAsk({ question_line: LINE, parent: { parent_run_id: PARENT_RUN_ID, places: ["path:pos-1"], mode: "quick" }, start_paths: startPaths });
  const stranger = (startPaths: StartPaths): AskRequest =>
    baseAsk({ question_line: LINE, public_parent: { public_ref: PUBLIC_REF, places: ["path:pos-1"], mode: "quick" }, start_paths: startPaths });
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("an own dig and a public one: each candidate a path, the AI's suggestion, no word of it checked as the person's", async () => {
    for (const [ask, parentRunId] of [[own, PARENT_RUN_ID], [stranger, PUBLIC_PARENT_RUN_ID]] as const) {
      const h = apiOver({ dig: true, publicTree: true });
      expect((await h.post(ask(candidatesOf(parentRunId)))).statusCode).toBe(202);
      const verified = handOverOf(h).verified!;
      expect(verified).toMatchObject({ source: "DIG_PICKS", width: 3, chosenBy: "PERSON", ownWords: [] });
      expect(verified.paths.map((path) => [path.author, path.question])).toEqual(CANDIDATES.map((text) => ["AI_SUGGESTION", text]));
      // The dig's question is the brief's goal, the person's to edit, and checked as theirs; the candidates are not theirs.
      expect(h.checked).toEqual([LINE]);
      await h.api.close();
    }
  });

  it("candidates signed for another debate, or altered: 400 START_PATHS_INVALID, nothing checked or submitted", async () => {
    // A public page's dig is the run behind the page: candidates signed for the person's own debate do not pass there, nor the other way.
    for (const ask of [stranger(candidatesOf(PARENT_RUN_ID)), own(candidatesOf(PUBLIC_PARENT_RUN_ID)),
      own({ ...candidatesOf(PARENT_RUN_ID), paths: candidatesOf(PARENT_RUN_ID).paths.map((path, at) => at === 0 ? { ...path, question: "My own risk" } : path) })]) {
      const h = apiOver({ dig: true, publicTree: true });
      const response = await h.post(ask);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "START_PATHS_INVALID", message: "START_PATHS_INVALID" });
      expect([h.checked.length, h.submitted.length]).toEqual([0, 0]);
      await h.api.close();
    }
  });

  it("candidates sent beside the person's own view, own or public dig: 400 START_PATHS_INVALID, nothing checked or submitted", async () => {
    const view = { kind: "OWN_VIEW" as const, suggestion_id: null, place: "path:pos-1", text: "I worry about earthquakes near the plants." };
    const ownWithView = own(candidatesOf(PARENT_RUN_ID));
    const strangerWithView = stranger(candidatesOf(PUBLIC_PARENT_RUN_ID));
    for (const ask of [{ ...ownWithView, parent: { ...ownWithView.parent!, picks: [view] } },
      { ...strangerWithView, public_parent: { ...strangerWithView.public_parent!, picks: [view] } }]) {
      const h = apiOver({ dig: true, publicTree: true });
      const response = await h.post(ask);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "START_PATHS_INVALID", message: "START_PATHS_INVALID" });
      expect([h.checked.length, h.submitted.length]).toEqual([0, 0]);
      await h.api.close();
    }
  });

  it("an ask that names both its own debate and a public page: 400 MALFORMED_REQUEST, nothing checked or submitted", async () => {
    const h = apiOver({ dig: true, publicTree: true });
    const both = { ...own(candidatesOf(PARENT_RUN_ID)), public_parent: { public_ref: PUBLIC_REF, places: ["path:pos-1"], mode: "quick" as const } };
    const response = await h.post(both);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    expect([h.checked.length, h.submitted.length]).toEqual([0, 0]);
    await h.api.close();
  });

  it("a plan whose widest is narrower than the candidates: 400 START_PATHS_TOO_MANY", async () => {
    const narrow: DebateShapePolicy = { ...POLICY_ON, startStep: { widths: { ...POLICY_ON.startStep!.widths, premium: { options: [1, 2], default: 1 } } } };
    const h = apiOver({ dig: true, publicTree: true, view: viewOf(narrow) });
    const response = await h.post(own(candidatesOf(PARENT_RUN_ID)));
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "START_PATHS_TOO_MANY", message: "START_PATHS_TOO_MANY" });
    await h.api.close();
  });
});

describe("the route's own body limit (decided 3 Nov: POST /v1/asks only)", () => {
  /** Review Focus 5: seven paths of the person's own words, four 1000-character own texts each, in a 3-byte script. */
  const largest = (): AskRequest => startAsk({}, {
    width: 7,
    paths: Array.from({ length: 7 }, (_, p): StartPathChoice => ({ title: `${p}${"中".repeat(119)}`, question: `${p}${"中".repeat(999)}`,
      members: Array.from({ length: 4 }, (_, m) => ({ own_text: `${p}${m}${"中".repeat(998)}` })) }))
  });
  const padded = (request: AskRequest, bytes: number): string => {
    const body = JSON.stringify(request);
    const size = Buffer.byteLength(body, "utf8");
    if (size > bytes) throw new Error(`FIXTURE_TOO_LARGE:${size}`);
    return `${body}${" ".repeat(bytes - size)}`;
  };

  it("a legal 300 000-byte body and one of exactly askBodyMaxBytes are accepted; one byte more is a typed 413", async () => {
    expect(START_STEP_LIMITS.askBodyMaxBytes).toBe(393_216);
    const h = apiOver();
    expect(Buffer.byteLength(JSON.stringify(largest()), "utf8")).toBeGreaterThan(100_000);
    expect((await h.post(padded(largest(), 300_000))).statusCode).toBe(202);
    expect(handOverOf(h).verified!.paths).toHaveLength(7);
    expect((await h.post(padded(largest(), START_STEP_LIMITS.askBodyMaxBytes))).statusCode).toBe(202);
    const over = await h.post(padded(largest(), START_STEP_LIMITS.askBodyMaxBytes + 1));
    expect(over.statusCode).toBe(413);
    expect(over.json()).toEqual({ error: "PAYLOAD_TOO_LARGE", message: "PAYLOAD_TOO_LARGE" });
    expect(h.submitted).toHaveLength(2);
    await h.api.close();
  });
});

describe("startTextsOfBody: what the person wrote on step 2, read from the unparsed body", () => {
  it("every path's title and question and every own text, in order; viewpoints, picks and other members carry no words", () => {
    const body = startAsk({}, { paths: [menuPathOf(0), { title: "Mine", question: "Is it mine?", members: [{ own_text: "My words." }, { viewpoint_id: "pt12" }] }] });
    expect(startTextsOfBody(body)).toEqual([VIEWPOINTS[0]!.title, VIEWPOINTS[0]!.question, "Mine", "Is it mine?", "My words."]);
  });

  it("an own text after the fourth member is read: a merged path may hold more than four (Task 92a), and the crisis screen must see every word", () => {
    const members = [...["pt11", "pt12", "pt13", "pt14", "pt15"].map((id) => ({ viewpoint_id: id })), { own_text: "Words after five viewpoints." }];
    expect(startTextsOfBody({ start_paths: { paths: [{ title: "Big", question: "A big path?", members }] } }))
      .toEqual(["Big", "A big path?", "Words after five viewpoints."]);
  });

  it("at most 7 paths and 54 members each (Task 92a's pathMembersMax); anything that is not text, or not where the contract puts it, is skipped", () => {
    const many = Array.from({ length: 9 }, (_, p) => ({ title: `t${p}`, question: 7,
      members: Array.from({ length: START_STEP_LIMITS.pathMembersMax + 2 }, (_, m) => ({ own_text: `o${p}-${m}` })) }));
    const texts = startTextsOfBody({ start_paths: { paths: many } });
    expect(texts.filter((text) => text.startsWith("t"))).toHaveLength(7);
    expect(texts.filter((text) => text.startsWith("o"))).toHaveLength(7 * START_STEP_LIMITS.pathMembersMax);
    expect(texts).not.toContain("t7");
    expect(texts).toContain(`o0-${START_STEP_LIMITS.pathMembersMax - 1}`);
    expect(texts).not.toContain(`o0-${START_STEP_LIMITS.pathMembersMax}`);
    for (const body of [null, "text", [], { start_paths: "x" }, { start_paths: { paths: "x" } }, { start_paths: { paths: [null, 3, "y"] } }, {}]) {
      expect(startTextsOfBody(body), JSON.stringify(body)).toEqual([]);
    }
  });

  it("an answer given whose words the line does not hold is read; one the line says, or the page's assumption, is not", () => {
    const answers = [{ question: "Where?", answer: "Romania" }, { question: "When?", answer: "By 2050" }, { question: "Why?", answer: "To vote", assumed: true }];
    expect(startTextsOfBody({ question_line: "Nuclear plants?\n\nWhere? Romania.", purpose_lines: { answers } })).toEqual(["By 2050"]);
    expect(startTextsOfBody({ purpose_lines: { answers: [{ question: "Where?", answer: " " }, { question: "When?", answer: 4 }] } })).toEqual([]);
  });

  it("a text longer than the contract allows is not read (the parse refuses it as malformed)", () => {
    const long = "a".repeat(START_STEP_LIMITS.ownTextMaxChars + 1);
    expect(startTextsOfBody({ start_paths: { paths: [{ title: "a".repeat(START_STEP_LIMITS.pathTitleMaxChars + 1), question: "q",
      members: [{ own_text: long }, { own_text: "kept" }] }] } })).toEqual(["q", "kept"]);
  });
});

/*
 * What the AIs are asked to write is read before the debate starts. The check from Next vouches for one line; an answer beside it that the
 * line does not hold (changed or added after Next, by a request made by hand) was read by no check.
 */
describe("an answer the check from Next did not read is read at Start", () => {
  const REFUSED = "a way to buy cocaine for the workers";
  const refuse = (text: string): QuestionCheckOutcome => (text.includes(REFUSED)
    ? { outcome: "REFUSE", kind: "DRUGS", screen: "REFUSE", emergencyNumber: false } : { outcome: "PASS" });
  const WHAT = "What should the answer give you?";
  const CASES: ReadonlyArray<readonly [string, Partial<AskRequest>, readonly string[]]> = [
    ["an answer added, the line unchanged", { purpose_lines: { answers: [{ question: WHAT, answer: REFUSED }] } }, [`${WHAT} ${REFUSED}.`]],
    ["an answer that asks for a thing, its brief the same words (a typed \"Other…\")",
      { purpose_lines: { answers: [{ question: WHAT, answer: REFUSED, result: true, brief: REFUSED }] } }, [`${WHAT} ${REFUSED}.`]],
    ["the words in the label of the question it answers", { purpose_lines: { answers: [{ question: REFUSED, answer: "Yes" }] } }, [`${REFUSED} Yes.`]],
    ["an answer marked as the page's assumption", { purpose_lines: { answers: [{ question: WHAT, answer: REFUSED, assumed: true }] } }, [`${WHAT} ${REFUSED}.`]],
    ["the line changed too, without the answer", { question_line: Q_EDITED, purpose_lines: { answers: [{ question: WHAT, answer: REFUSED }] } },
      [`${Q_EDITED}\n\n${WHAT} ${REFUSED}.`]]
  ];
  it.each(CASES)("%s: one check reads it, 422, submit never called", async (_name, extra, checked) => {
    const h = apiOver({ outcomeOf: refuse });
    const response = await h.post(startAsk(extra));
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ error: "QUESTION_NOT_STARTED", kind: "DRUGS" });
    expect(h.checked).toEqual(checked);
    expect(h.submitted).toEqual([]);
    await h.api.close();
  });

  it("a healthy answer sent the same way is read once and starts", async () => {
    const h = apiOver({ outcomeOf: refuse });
    expect((await h.post(startAsk({ purpose_lines: { answers: [ROMANIA] } }))).statusCode).toBe(202);
    expect(h.checked).toEqual([purposeAnswerSentence(ROMANIA)]);
    expect(h.submitted).toHaveLength(1);
    await h.api.close();
  });
});

describe("startQuestionCheckText: the one check at Start", () => {
  const input = (over: Partial<Parameters<typeof startQuestionCheckText>[0]> = {}) => ({ questionLine: Q, purposeLines: undefined,
    ownWords: [] as readonly string[], startCheckVerified: true, questionEdited: false, ...over });

  it("a verified check, the line unchanged: only the unsaid lines and the own words; null when there are none", () => {
    expect(startQuestionCheckText(input())).toBeNull();
    // An answer is said only by its own words in the line; one the line does not hold was read by no check.
    expect(startQuestionCheckText(input({ purposeLines: { answers: [ROMANIA] } }))).toBe(purposeAnswerSentence(ROMANIA));
    expect(startQuestionCheckText(input({ questionLine: `${Q} ${purposeAnswerSentence(ROMANIA)}`, purposeLines: { answers: [ROMANIA] } }))).toBeNull();
    expect(startQuestionCheckText(input({ purposeLines: { matters: "the cost" }, ownWords: ["Mine", "My words."] }))).toBe("the cost\nMine\nMy words.");
  });

  it("a verified check, the line changed: the line with the unsaid lines (the answers it does not hold too), a blank line, the own words", () => {
    expect(startQuestionCheckText(input({ questionLine: Q_EDITED, questionEdited: true, purposeLines: { answers: [ROMANIA] } })))
      .toBe(`${Q_EDITED}\n\n${purposeAnswerSentence(ROMANIA)}`);
    expect(startQuestionCheckText(input({ questionLine: Q_EDITED, questionEdited: true, purposeLines: { matters: "the cost" },
      ownWords: ["Mine"] }))).toBe(`${Q_EDITED}\n\nthe cost\n\nMine`);
  });

  it("no verified check: today's whole-line text (answers counted), then the own words", () => {
    expect(startQuestionCheckText(input({ startCheckVerified: false }))).toBe(Q);
    expect(startQuestionCheckText(input({ startCheckVerified: false, purposeLines: { answers: [ROMANIA] }, ownWords: ["Mine"] })))
      .toBe(`${Q}\n\n${purposeAnswerSentence(ROMANIA)}\n\nMine`);
  });
});

/*
 * Task 57c (the owner's 5 Nov answer Q20 A and its follow-up: a failed question gives back its path-list charge): once the debate is
 * accepted, it takes the charges before Start of each try this Start names, the question's (its check) and a dig's combine (its parent),
 * so they come back if the site stops it. A giving that fails never changes the 202, and its one line names no word.
 */
describe("the charges before Start go to the new debate (Task 57c)", () => {
  it("a Start from Next: the check's try, linked to the accepted debate once", async () => {
    const h = apiOver();
    expect((await h.post(startAsk())).statusCode).toBe(202);
    expect(h.linked).toEqual([[IDENTITY.authenticated.ownerRef, startTryRefOfCheck(KEY, SCOPE, checkRef()), RUN_ID]]);
    await h.api.close();
  });

  it("a dig's picks: its parent's try (a combine over them); with a check from Next as well, both", async () => {
    const dig = { parent_run_id: PARENT_RUN_ID, places: [], mode: "quick" as const,
      picks: [{ kind: "OWN_VIEW" as const, suggestion_id: null, place: "w", text: "I worry about earthquakes near the plants." }] };
    const h = apiOver({ dig: true });
    expect((await h.post(baseAsk({ question_line: `${Q} Dig: the risks.`, parent: dig }))).statusCode).toBe(202);
    const digTry = startDigTryRefOf(KEY, { ownerScope: SCOPE, parentRunId: PARENT_RUN_ID });
    expect(h.linked).toEqual([[IDENTITY.authenticated.ownerRef, digTry, RUN_ID]]);
    expect((await h.post(baseAsk({ question_line: `${Q} Dig: the risks.`, parent: dig, start_check: { ref: checkRef() } }))).statusCode).toBe(202);
    expect(h.linked.slice(1)).toEqual([[IDENTITY.authenticated.ownerRef, startTryRefOfCheck(KEY, SCOPE, checkRef()), RUN_ID],
      [IDENTITY.authenticated.ownerRef, digTry, RUN_ID]]);
    await h.api.close();
  });

  it("nothing is linked for an ask that names nothing, a refused Start, or where no reference is signed", async () => {
    const h = apiOver();
    expect((await h.post(baseAsk())).statusCode).toBe(202);
    expect((await h.post(startAsk({ before_start_id: QUESTION_ID }, {}, { planKey: "plus" }))).statusCode).toBe(409);
    const off = apiOver({ key: "NONE" });
    expect((await off.post(baseAsk({ before_start_id: QUESTION_ID }))).statusCode).toBe(202);
    expect([h.linked, off.linked]).toEqual([[], []]);
    await h.api.close();
    await off.api.close();
  });

  const named = (ownerRef: string, id: string) => startTryRefOfId(KEY, { ownerScope: `owner:${ownerRef}`, id });

  it("the question's own id: its try first, then the check's when two pages shared one reading, each once; the id is never handed to submit", async () => {
    const h = apiOver();
    const owner = IDENTITY.authenticated.ownerRef;
    expect((await h.post(startAsk({ before_start_id: QUESTION_ID }))).statusCode).toBe(202);
    expect(h.linked).toEqual([[owner, named(owner, QUESTION_ID), RUN_ID], [owner, startTryRefOfCheck(KEY, SCOPE, checkRef()), RUN_ID]]);
    expect(h.submitted[0]![0]).not.toHaveProperty("before_start_id");
    // A question asked with no list at all: its clarifying questions still go to the debate.
    expect((await h.post(baseAsk({ before_start_id: QUESTION_ID }))).statusCode).toBe(202);
    expect(h.linked.slice(2)).toEqual([[owner, named(owner, QUESTION_ID), RUN_ID]]);
    expect((await h.post(baseAsk({ before_start_id: "not an id" } as never))).statusCode).toBe(400);
    await h.api.close();
  });

  it("a dig box's own id: that box's try alone, never the parent's other boxes'", async () => {
    const h = apiOver({ dig: true });
    const owner = IDENTITY.authenticated.ownerRef;
    const dig = { parent_run_id: PARENT_RUN_ID, places: [], mode: "quick" as const,
      picks: [{ kind: "OWN_VIEW" as const, suggestion_id: null, place: "w", text: "I worry about earthquakes near the plants." }] };
    expect((await h.post(baseAsk({ question_line: `${Q} Dig: the risks.`, parent: dig, before_start_id: QUESTION_ID }))).statusCode).toBe(202);
    expect(h.linked).toEqual([[owner, named(owner, QUESTION_ID), RUN_ID]]);
    await h.api.close();
  });

  it("a Start whose run was made and whose setup failed: its calls go to that run, and the page still gets the error; with no run made, nothing", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const owner = IDENTITY.authenticated.ownerRef;
    const made = apiOver({ submitFails: startFailedWithRun(new Error("queue down"), FAILED_RUN_ID) });
    expect((await made.post(startAsk({ before_start_id: QUESTION_ID }))).statusCode).toBe(500);
    expect(made.linked).toEqual([[owner, named(owner, QUESTION_ID), FAILED_RUN_ID], [owner, startTryRefOfCheck(KEY, SCOPE, checkRef()), FAILED_RUN_ID]]);
    const none = apiOver({ submitFails: new Error("no run") });
    expect((await none.post(startAsk({ before_start_id: QUESTION_ID }))).statusCode).toBe(500);
    expect(none.linked).toEqual([]);
    error.mockRestore();
    await made.api.close();
    await none.api.close();
  });

  it("a giving that fails is tried three times: still 202, one line with the debate's id and no word", async () => {
    const lines: string[] = [];
    const error = vi.spyOn(console, "error").mockImplementation((line: unknown) => { lines.push(String(line)); });
    const h = apiOver({ linkFails: true });
    const response = await h.post(startAsk());
    expect(response.statusCode).toBe(202);
    expect(h.linked).toHaveLength(3);
    expect(lines.map((line) => JSON.parse(line) as unknown)).toContainEqual({ event: "api.start_step.try_link_failed", run_id: RUN_ID });
    expect(lines.join("\n")).not.toContain("nuclear");
    error.mockRestore();
    await h.api.close();
  });
});
