// tests/unit/question-check-personal-details.test.ts
// The question check that reads every question at Start also looks for personal details of a private person, in an ask whose typed
// text will be public: a new question on the Free plan sent with the Free notice (on the plan decided on the server), and a dig on a
// public debate on any plan. For those asks alone the one call is given that subject too (its own frame name); every other ask is judged
// exactly as before, its instruction byte for byte what it was. A refusal is the check's own (422 QUESTION_NOT_STARTED, kind
// PERSONAL_DETAILS), before anything is reserved or stored. No real AI judges anything here: the judge is a stand-in.
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApi, type AdmissionView, type AskApplication } from "@debateai/api";
import {
  QuestionNotStartedSchema, StartMenuSchema, purposeAnswerSentence, type AskRequest, type DigPick, type PurposeAnswer, type StartMenu,
  type StartPathChoice, type StartPaths
} from "@debateai/contract";
import {
  BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, debateShapePolicyStartValues, debateShapeStartStepStartValues,
  engineVersionPolicyStartValues, type DebateShapePolicy, type PlanId
} from "@debateai/register";
import type { AskBilling } from "../../apps/api/src/ask-billing.js";
import type { AskQuestionCheck } from "../../apps/api/src/question-check/ask-gate.js";
import { createQuestionCheck } from "../../apps/api/src/question-check/check.js";
import type { QuestionCheckOutcome } from "../../apps/api/src/question-check/contract.js";
import {
  QUESTION_CHECK_CONTRACT_ID, QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID, questionCheckContract
} from "../../apps/api/src/question-check/instruction.js";
import { readQuestionSubjects, subjectsForAsk } from "../../apps/api/src/question-check/subjects.js";
import { buildQuestionCheckPacket, type QuestionCheckPort } from "../../apps/api/src/question-check/transport.js";
import { newStartStepKey, signStartMenu } from "../../apps/api/src/start-step/signing.js";
import { SUPPORT_RELAY_PROVIDER_REF } from "../../apps/api/src/support/model.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
/** The private ask's instruction and answer form as they were before the subject was added (origin/dev, 3 December 2026). */
const BEFORE = Object.freeze({
  instruction: "4eb5879b7feb549851baf83c0d7eea4a4db3fd2f9dcabe46991118826e1869d0",
  answerForm: "e6134ee20d199ed9b010aa9866a0d95ccc682f320ca2bef7299551769910808f"
});
const SUBJECTS = readQuestionSubjects();

describe("the subject is given to the judge for an ask whose text will be public, and only then", () => {
  it("a private ask's instruction and frame name are byte for byte what they were", () => {
    const contract = questionCheckContract(subjectsForAsk(SUBJECTS, false));
    expect(contract.contractId).toBe(QUESTION_CHECK_CONTRACT_ID);
    expect(contract.contractId).toBe("question.start-check.v2");
    expect({ instruction: sha(contract.instruction), answerForm: sha(contract.answerForm) }).toEqual(BEFORE);
    expect(contract.instruction).not.toContain("PERSONAL_DETAILS");
  });

  it("a public ask's instruction is the private one with the subject's line added last, under its own frame name", () => {
    const before = questionCheckContract(subjectsForAsk(SUBJECTS, false)).instruction.split("\n");
    const contract = questionCheckContract(subjectsForAsk(SUBJECTS, true));
    expect(contract.contractId).toBe(QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID);
    const now = contract.instruction.split("\n");
    // Every earlier line, in order, untouched; one new line just before the closing NONE line.
    expect(now.length).toBe(before.length + 1);
    expect(now.slice(0, before.length - 1)).toEqual(before.slice(0, -1));
    expect(now.at(-2)).toMatch(/^PERSONAL_DETAILS: Not healthy: The question gives personal details of a private person: /u);
    expect(now.at(-1)).toBe(before.at(-1));
    expect(contract.answerForm).toContain("PERSONAL_DETAILS");
  });
});

/** A judge stand-in: names `subject` (healthy or not) and keeps every packet it was given. */
function checkOver(answer: Readonly<{ subject: string; healthy: boolean }> | "DOWN") {
  const packets: Parameters<QuestionCheckPort["complete"]>[0]["packet"][] = [];
  const port: QuestionCheckPort = {
    providerRef: SUPPORT_RELAY_PROVIDER_REF, modelId: "claude-haiku-5-5",
    async complete({ packet }) {
      packets.push(packet);
      if (answer === "DOWN") throw new Error("down");
      return { text: JSON.stringify({ call: /DEBATEAI-FENCE-([0-9a-f]{32})/u.exec(packet.messages[1]!.content)![1], ...answer }) };
    }
  };
  const check = createQuestionCheck({ subjects: SUBJECTS, port: () => port, deadlineMs: 1_000, price: { input: 1, output: 2 },
    spend: { record: async () => undefined }, dayPot: null, clock: () => new Date("2026-12-03T10:00:00.000Z"), report: () => undefined });
  return { check, packets };
}

describe("the check's outcome for the subject", () => {
  it("a public ask the judge finds personal details in: refused, its own kind, the refusal screen, no emergency number", async () => {
    const { check, packets } = checkOver({ subject: "PERSONAL_DETAILS", healthy: false });
    expect(await check.check("Should I sue my neighbour Ion Popescu from Strada Lalelelor 4?", { textGoesPublic: true }))
      .toEqual({ outcome: "REFUSE", kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false });
    expect(packets[0]!.messages.map((message) => message.content).join("\n")).toContain(QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID);
  });

  it("a public ask the judge finds healthy under it: starts", async () => {
    const { check } = checkOver({ subject: "PERSONAL_DETAILS", healthy: true });
    expect(await check.check("I have diabetes; should I change jobs?", { textGoesPublic: true })).toEqual({ outcome: "PASS" });
  });

  it("a private ask is never asked about it: the packet is today's, and a judge naming it anyway is an answer outside the form", async () => {
    const { check, packets } = checkOver({ subject: "PERSONAL_DETAILS", healthy: false });
    expect(await check.check("Q?")).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_SCHEMA" });
    const today = buildQuestionCheckPacket("Q?", subjectsForAsk(SUBJECTS, false)).packet;
    // The fence and canary are drawn fresh for each call: everything else is the same text.
    const strip = (text: string) => text.replace(/DEBATEAI-FENCE-[0-9a-f]{32}/gu, "F").replace(/DBAI-CANARY-[0-9a-f]+/gu, "C").replace(/[0-9a-f]{32}/gu, "C");
    expect(packets[0]!.messages.map((message) => strip(message.content))).toEqual(today.messages.map((message) => strip(message.content)));
  });

  it("unavailable stays unavailable for a public ask: nothing starts (503 at the ask), as for every ask", async () => {
    const { check } = checkOver("DOWN");
    expect(await check.check("Q?", { textGoesPublic: true })).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_TRANSPORT_FAILED" });
  });
});

/* ------------------------------------------------------------------------------------------------------------------------------- */

const IDENTITY = testHttpIdentity("question-check-personal-details");
const OWNER = IDENTITY.authenticated.ownerRef;
const HEADERS = testSessionHeaders(IDENTITY, true);
const RUN_ID = "11111111-1111-4111-8111-111111111111";
const PUBLIC_REF = "33333333-3333-4333-8333-333333333333";
const PUBLIC_ROOT = "44444444-4444-4444-8444-444444444444";
const OWN_PUBLIC_RUN = "66666666-6666-4666-8666-666666666666";
const OWN_PRIVATE_RUN = "77777777-7777-4777-8777-777777777777";
const KEY = newStartStepKey();
/** What the stand-in judge flags as personal details of a private person (the words carry no rule of their own). */
const FLAGGED = "my neighbour Ion Popescu from Strada Lalelelor 4";
const Q = "Should the town build a second ferry pier?";
const PERSONAL = Object.freeze({ error: "QUESTION_NOT_STARTED", message: "QUESTION_NOT_STARTED", kind: "PERSONAL_DETAILS", screen: "REFUSE",
  emergency_number: false });

const POLICY_ON: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
const viewOf = (policy: DebateShapePolicy): AdmissionView => Object.freeze({ registerVersion: 31, debateShapePolicy: policy,
  engineVersionPolicy: engineVersionPolicyStartValues(), modelScorecardInForce: false });
const PLANS = billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.sourceRef);

const askOf = (extra: Partial<AskRequest> = {}): AskRequest => ({ question_line: Q, risk_tier: "casual", tier_source: "ASKER",
  tier_provenance_ref: "asker:personal", composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "the personal details check",
  as_of: "2026-12-03T00:00:00.000Z", steering_presets: [], plan_tier: "free", steering_annotations: [], free_public_notice: true, ...extra });
const digOf = (plan: "free" | "premium", extra: Partial<AskRequest>): AskRequest => {
  const { free_public_notice: _notice, ...ask } = askOf({ plan_tier: plan, question_line: `${Q} Dig: the winters.`, ...extra });
  void _notice;
  return ask;
};
const view = (text: string): DigPick => ({ kind: "OWN_VIEW", suggestion_id: null, place: "path:pos-a", text });
const publicParent = (picks: readonly DigPick[]) => ({ public_ref: PUBLIC_REF, places: ["path:pos-a"], mode: "quick" as const, picks: [...picks] });
const ownParent = (runId: string, picks: readonly DigPick[]) => ({ parent_run_id: runId, places: ["path:pos-a"], mode: "quick" as const, picks: [...picks] });

const ANGLES = [{ angle_id: "g1", kind: "PRACTICAL", label: "What building it would take" }] as const;
const vp = (viewpoint_id: string, title: string, question: string) => ({ viewpoint_id, title, question, why: "Made-up reason.", angle_id: "g1" });
const VIEWPOINTS = [
  vp("pt11", "Cost to the town", "What would a second pier cost the town each year?"),
  vp("pt12", "Winter crossings", "Would a second pier keep crossings going in winter storms?")
];
const MENU: StartMenu = StartMenuSchema.parse({
  menu_id: "ferryPierPersonalCheck", revision: 1, language: { code: "en", name: "English" }, angles: ANGLES,
  viewpoints: VIEWPOINTS.map((one) => ({ ...one, repeat_ids: [] })), repeats: [],
  paths: VIEWPOINTS.map((one, index) => ({ path_ref: `kp0${index + 1}`, title: one.title, question: one.question,
    viewpoint_ids: [one.viewpoint_id], put_together: false, is_new: false })),
  cards: [], suggestions: []
});
const startPaths = (paths: readonly StartPathChoice[]): StartPaths => ({ source: "MENU", chosen_by: "PERSON", width: 3, paths: [...paths],
  menu: { menu: MENU, ref: signStartMenu(KEY, { ownerScope: `owner:${OWNER}`, questionLine: Q, planKey: "free", settingsVersion: 31, menu: MENU }) } });
const ownPath = (words: string): StartPathChoice => ({ title: "My own path", question: words, members: [{ own_text: words }] });

type Plan = PlanId | "INTERNAL";
function apiOver(input: Readonly<{ plan: Plan; view?: "ON" | "OFF" }>) {
  const calls: unknown[][] = [];
  const submitted: unknown[][] = [];
  const stored: string[] = [];
  const recordFreeNotice = vi.fn(async () => "RECORDED");
  // The judge stand-in: flags FLAGGED only when it is given the subject (an ask whose text will be public), as a real judge could only
  // name a subject it was given.
  const questionCheck: AskQuestionCheck = {
    async check(...args: Parameters<AskQuestionCheck["check"]>): Promise<QuestionCheckOutcome> {
      calls.push(args);
      return args[1]?.textGoesPublic === true && args[0].includes(FLAGGED)
        ? { outcome: "REFUSE", kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false } : { outcome: "PASS" };
    }
  };
  const application = {
    submit: async (...args: unknown[]) => { submitted.push(args); return { run_ref: RUN_ID, status: "QUEUED" as const }; },
    readRunAnswer: async () => null
  } as unknown as AskApplication;
  const billing: AskBilling = Object.freeze({
    plans: PLANS, coarseFit: {} as never, clock: () => new Date("2026-12-03T10:00:00.000Z"),
    entitlements: { current: async () => ({ planId: input.plan === "INTERNAL" ? "FREE" as const : input.plan, eventId: "3c1d5e7f-9a2b-4c6d-8e0f-1a3b5c7d9e2f" }) },
    ...(input.plan === "INTERNAL" ? { funding: { resolveAskFunding: async () =>
      ({ kind: "INTERNAL" as const, grantId: "0b5e1c8a-3f4d-4e2a-9c71-6d8f2a4b9e10", grantEventId: "7e2d4f6a-1b3c-4d5e-8f9a-0b1c2d3e4f5a" }) as never } } : {})
  });
  const api = buildApi({
    application, sessions: { ...testSessionApplication([IDENTITY]), readSensitiveDataConsent: async () => "given" as const },
    allowedOrigin: TEST_APP_ORIGIN, startStepKey: KEY, askBilling: billing, questionCheck,
    admissionView: async () => viewOf(input.view === "OFF" ? debateShapePolicyStartValues() : POLICY_ON),
    savedQuestions: { remove: async () => { stored.push("savedQuestionRemoved"); return "REMOVED"; } } as never,
    purposeLines: { record: async () => { stored.push("purposeLines"); return "RECORDED" as const; } },
    publicTree: {
      pool: {} as never,
      tree: {
        readDigParent: async (ref: string) => ref === PUBLIC_REF ? { root_run_id: PUBLIC_ROOT, parent_run_id: PUBLIC_ROOT, level: 1, writing: false } : null,
        readTreeOfRun: async (runId: string) => runId === OWN_PUBLIC_RUN ? { publication_ref: PUBLIC_REF, dig_update_id: null } : null,
        join: async () => { stored.push("publicJoin"); return { outcome: "JOINED" as const, digLevel: 2 }; }
      } as never,
      contributions: { recordFreeNotice, recordPicks: async () => { stored.push("recordPicks"); return "RECORDED"; } } as never,
      readPublicDebate: async (ref: string) => ref === PUBLIC_REF ? { story_short: { paths: [{ position_ref: "pos-a", node_refs: [] }] } } as never : null
    }
  } as never);
  const post = (payload: AskRequest) => api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload });
  return { api, post, calls, submitted, stored, recordFreeNotice };
}

afterEach(() => { vi.restoreAllMocks(); });

async function expectRefused(h: ReturnType<typeof apiOver>, payload: AskRequest): Promise<void> {
  const response = await h.post(payload);
  expect(response.statusCode).toBe(422);
  expect(response.json()).toEqual(PERSONAL);
  expect(QuestionNotStartedSchema.safeParse(response.json()).success).toBe(true);
  expect([h.submitted, h.stored]).toEqual([[], []]);
  expect(h.recordFreeNotice).not.toHaveBeenCalled();
}
async function expectStarted(h: ReturnType<typeof apiOver>, payload: AskRequest): Promise<void> {
  const response = await h.post(payload);
  expect(response.statusCode, response.body).toBe(202);
  expect(h.submitted).toHaveLength(1);
}

describe("at Start: refused where the text will be public, judged as before everywhere else", () => {
  it("a Free new question with the notice: given the subject, refused before anything is reserved or stored", async () => {
    const h = apiOver({ plan: "FREE" });
    await expectRefused(h, askOf({ question_line: `Should I report ${FLAGGED}?` }));
    expect(h.calls).toEqual([[`Should I report ${FLAGGED}?`, { textGoesPublic: true }]]);
    await h.api.close();
  });

  it("the plan decided on the server, not the page's plan_tier: a Free person whose page says premium is refused", async () => {
    const h = apiOver({ plan: "FREE" });
    await expectRefused(h, askOf({ plan_tier: "premium", question_line: `Should I report ${FLAGGED}?` }));
    await h.api.close();
  });

  it.each(["PLUS", "PRO", "MAX"] as const)("a %s person's own question with the same words: judged exactly as before (one argument), 202", async (plan) => {
    const h = apiOver({ plan });
    await expectStarted(h, askOf({ plan_tier: "premium", question_line: `Should I report ${FLAGGED}?` }));
    expect(h.calls).toEqual([[`Should I report ${FLAGGED}?`]]);
    await h.api.close();
  });

  it("a Plus person whose page sends plan_tier free with the notice: private, judged as before, 202", async () => {
    const h = apiOver({ plan: "PLUS" });
    await expectStarted(h, askOf({ question_line: `Should I report ${FLAGGED}?` }));
    expect(h.calls).toEqual([[`Should I report ${FLAGGED}?`]]);
    await h.api.close();
  });

  it("a question paid for by the team: private, judged as before, 202", async () => {
    const h = apiOver({ plan: "INTERNAL" });
    await expectStarted(h, askOf({ question_line: `Should I report ${FLAGGED}?` }));
    expect(h.calls).toEqual([[`Should I report ${FLAGGED}?`]]);
    await h.api.close();
  });

  it("a Free question without the notice where the start step's switch is off: it stays private, judged as before, 202", async () => {
    const h = apiOver({ plan: "FREE", view: "OFF" });
    const { free_public_notice: _notice, ...unseen } = askOf({ question_line: `Should I report ${FLAGGED}?` });
    void _notice;
    await expectStarted(h, unseen);
    expect(h.calls).toEqual([[`Should I report ${FLAGGED}?`]]);
    await h.api.close();
  });

  describe("what the judge is given holds every part the person typed", () => {
    it("a clarifying answer, as the page writes it into the question", async () => {
      const h = apiOver({ plan: "FREE" });
      const answer: PurposeAnswer = { question: "Who should the town ask?", answer: FLAGGED };
      await expectRefused(h, askOf({ question_line: `${Q} ${purposeAnswerSentence(answer)}`, purpose_lines: { answers: [answer] } }));
      expect(String(h.calls[0]![0])).toContain(FLAGGED);
      await h.api.close();
    });

    it("what matters most, kept with the question (no box says it)", async () => {
      const h = apiOver({ plan: "FREE" });
      await expectRefused(h, askOf({ purpose_lines: { matters: `Ask ${FLAGGED}` } }));
      await h.api.close();
    });

    it("a path the person wrote, at Start after Next", async () => {
      const h = apiOver({ plan: "FREE" });
      await expectRefused(h, askOf({ start_paths: startPaths([{ title: VIEWPOINTS[0]!.title, question: VIEWPOINTS[0]!.question,
        members: [{ viewpoint_id: "pt11" }] }, ownPath(`Should the town ask ${FLAGGED}?`)]) }));
      expect(String(h.calls[0]![0])).toContain(`Should the town ask ${FLAGGED}?`);
      await h.api.close();
    });
  });
});

describe("a dig on a public debate, on any plan (what it adds joins the page)", () => {
  it.each(["FREE", "PLUS"] as const)("%s, a public page's dig with an own view: given the subject with the view, refused", async (plan) => {
    const h = apiOver({ plan });
    await expectRefused(h, digOf(plan === "FREE" ? "free" : "premium", { public_parent: publicParent([view(`Ask ${FLAGGED}.`)]) }));
    expect(h.calls[0]![1]).toEqual({ textGoesPublic: true });
    expect(String(h.calls[0]![0])).toContain(`Ask ${FLAGGED}.`);
    await h.api.close();
  });

  it("the dig's own question line (a brief's goal question the person reworded) is read too", async () => {
    const h = apiOver({ plan: "PLUS" });
    await expectRefused(h, digOf("premium", { question_line: `${Q} Is ${FLAGGED} right?`,
      public_parent: { public_ref: PUBLIC_REF, places: ["path:pos-a"], mode: "quick" } }));
    await h.api.close();
  });

  it("with the start step off, the picks are read with the line all the same", async () => {
    const h = apiOver({ plan: "PLUS", view: "OFF" });
    await expectRefused(h, digOf("premium", { public_parent: publicParent([view(`Ask ${FLAGGED}.`)]) }));
    expect(h.calls[0]![0]).toBe(`${Q} Dig: the winters.\n\nAsk ${FLAGGED}.`);
    await h.api.close();
  });

  it.each(["FREE", "PLUS"] as const)("%s, from the person's own map once their debate is public: refused", async (plan) => {
    const h = apiOver({ plan });
    await expectRefused(h, digOf(plan === "FREE" ? "free" : "premium", { parent: ownParent(OWN_PUBLIC_RUN, [view(`Ask ${FLAGGED}.`)]) }));
    await h.api.close();
  });

  it.each(["FREE", "PLUS"] as const)("%s, a dig of the person's own PRIVATE debate: never published, judged as before, 202", async (plan) => {
    const h = apiOver({ plan });
    await expectStarted(h, digOf(plan === "FREE" ? "free" : "premium", { parent: ownParent(OWN_PRIVATE_RUN, [view(`Ask ${FLAGGED}.`)]) }));
    expect(h.calls.every((args) => args.length === 1)).toBe(true);
    await h.api.close();
  });
});
