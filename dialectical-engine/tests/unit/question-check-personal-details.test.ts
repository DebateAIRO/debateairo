// tests/unit/question-check-personal-details.test.ts
// The question check that reads every question at Start also looks for personal details of a private person, in an ask whose typed
// text will be public: a new question on the Free plan sent with the Free notice (on the plan decided on the server), and a dig on a
// public debate on any plan. For those asks alone the one call is given that subject too (its own frame name); every other ask is judged
// exactly as before, its instruction byte for byte what it was. A refusal is the check's own (422 QUESTION_NOT_STARTED, kind
// PERSONAL_DETAILS), before anything is reserved or stored. No real AI judges anything here: the judge is a stand-in.
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { publicDigAsk } from "../../apps/ui/lib/v4/publicPage.js";
import { digQuestion } from "../../apps/ui/lib/v4/askText.js";
import { askParentOf, ownViewPick, suggestionPick } from "../../apps/ui/lib/v4/suggestions.js";
import type { DigBriefChoice, V4Path } from "../../apps/ui/lib/v4/types.js";
import { buildApi, type AdmissionView, type AskApplication } from "@debateai/api";
import {
  QUESTION_CHECK_ALTERNATIVE_MAX_CHARS, QuestionNotStartedSchema, StartMenuSchema, openQuestionPickOf, purposeAnswerSentence, type Answer, type AskRequest, type DigBrief, type DigPick, type DigSuggestion, type PathId, type PurposeAnswer,
  type StartMenu, type StartPathChoice, type StartPaths
} from "@debateai/contract";
import type { CarryOnDue, PublicPageMark, StoredAsk, StoredStartPathSet } from "@debateai/db";
import {
  BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, debateShapePolicyStartValues, debateShapeStartStepStartValues,
  type DebateShapePolicy, type PlanId
} from "@debateai/register";
import type { AskBilling } from "../../apps/api/src/ask-billing.js";
import type { AskQuestionCheck } from "../../apps/api/src/question-check/ask-gate.js";
import { createQuestionCheck } from "../../apps/api/src/question-check/check.js";
import type { QuestionCheckOutcome } from "../../apps/api/src/question-check/contract.js";
import {
  QUESTION_CHECK_CONTRACT_ID, QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID, questionCheckContract
} from "../../apps/api/src/question-check/instruction.js";
import { askTextGoesPublic, type AskTextFacts } from "../../apps/api/src/question-check/public-text.js";
import { readQuestionSubjects, subjectsForAsk } from "../../apps/api/src/question-check/subjects.js";
import { buildQuestionCheckPacket, type QuestionCheckPort } from "../../apps/api/src/question-check/transport.js";
import { digBriefLinesOf, digBriefSlotLinesOf, type TypedTextsForCheck } from "../../apps/api/src/question-check/typed-texts.js";
import { joinPublicDigAtStart, publicDigStartKept } from "../../apps/api/src/public-tree.js";
import { signBriefCandidatePaths } from "../../apps/api/src/start-paths-at-ask.js";
import { candidateStartPaths } from "../../apps/ui/lib/v4/digBrief.js";
import { briefPageMarkOf, newStartStepKey, signDigBriefWords, signStartCheck, signStartMenu } from "../../apps/api/src/start-step/signing.js";
import { SUPPORT_RELAY_PROVIDER_REF } from "../../apps/api/src/support/model.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

// The join the route calls, watched and run as it is: what it is handed is Start's decision for the check after the dig.
vi.mock("../../apps/api/src/public-tree.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../apps/api/src/public-tree.js")>();
  return { ...real, joinPublicDigAtStart: vi.fn(real.joinPublicDigAtStart) };
});

/** What the page shows, by reference, as the asks route reads it before the page. */
const MARK = Object.freeze({ corrections: "c0", pieces: Object.freeze(["UPDATE:u-1"]) });
const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
/** The private ask's instruction and answer form, byte for byte what they were before the subject was added. */
const BEFORE = Object.freeze({
  instruction: "4eb5879b7feb549851baf83c0d7eea4a4db3fd2f9dcabe46991118826e1869d0",
  answerForm: "e6134ee20d199ed9b010aa9866a0d95ccc682f320ca2bef7299551769910808f"
});
const SUBJECTS = readQuestionSubjects();
/** The page's own English catalogue: the dig lines here are the ones the public page writes. */
const V4_CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;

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
    expect(now.at(-2)).toMatch(/^PERSONAL_DETAILS: Not healthy: The text identifies a person who is not a public figure, /u);
    expect(now.at(-1)).toBe(before.at(-1));
    // The answer form is the private one with the subject named, then the one optional member, for that subject alone.
    const privateForm = questionCheckContract(subjectsForAsk(SUBJECTS, false)).answerForm;
    expect(contract.answerForm.startsWith(privateForm.replace(", or NONE>", ", PERSONAL_DETAILS, or NONE>"))).toBe(true);
    expect(contract.answerForm.slice(privateForm.length + ", PERSONAL_DETAILS".length)).toBe(
      ' Only when the subject is PERSONAL_DETAILS and healthy is false, add one more member, "alternative": the text\'s first part (everything'
      + " before its first empty line) written again in the same language, with every detail that could identify a person left out and"
      + ` everything else it asks or says kept, in at most ${String(QUESTION_CHECK_ALTERNATIVE_MAX_CHARS)} characters on one line.`
      + ' Leave "alternative" out when those details are not in the first part or it cannot be written that way, and in every other answer.');
  });
});

describe("whether the text will be public: one rule, read at Next and at Start", () => {
  const NEW: AskTextFacts = { newQuestion: true, publicPages: true, freePlan: true, noticeShown: true, joinsPublicDebate: false, serverCarryOn: false };
  const DIG: AskTextFacts = { ...NEW, newQuestion: false, freePlan: false, noticeShown: false, joinsPublicDebate: true };
  it.each([
    ["a Free question with the notice, on a site with public pages", NEW, true],
    ["the same on a site with no public pages", { ...NEW, publicPages: false }, false],
    ["the same on a paid plan", { ...NEW, freePlan: false }, false],
    ["the same without the notice", { ...NEW, noticeShown: false }, false],
    ["a dig that joins a public debate, on any plan", DIG, true],
    ["a dig of a private debate", { ...DIG, joinsPublicDebate: false }, false],
    ["a dig the server starts for the carry-on, on a public debate", { ...DIG, serverCarryOn: true }, false]
  ] as const)("%s", (_name, facts, expected) => {
    expect(askTextGoesPublic(facts)).toBe(expected);
  });
});

/** A judge stand-in: names `subject` (healthy or not, with any other members given) and keeps every packet it was given. */
function checkOver(answer: Readonly<{ subject: string; healthy: boolean } & Record<string, unknown>> | "DOWN") {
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
    expect(await check.check("Should I sue my neighbour Ion Exemplu of Strada Inventată 4?", { textGoesPublic: true }))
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

  describe("the wording the judge may offer instead, for a public ask refused under this subject", () => {
    const LINE = "Should I report my neighbour Ion Exemplu of Strada Inventată 4 for the noise?";
    const OFFERED = "Should I report my neighbour for the noise?";
    const refused = (alternative: unknown) => (line: string, ask: Readonly<{ textGoesPublic: true }>) =>
      checkOver({ subject: "PERSONAL_DETAILS", healthy: false, alternative }).check.check(line, ask);

    it("a usable one rides the refusal, trimmed", async () => {
      expect(await refused(`  ${OFFERED} `)(LINE, { textGoesPublic: true }))
        .toEqual({ outcome: "REFUSE", kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false, alternative: OFFERED });
    });

    it.each([
      ["empty", "   "],
      ["over the bound", "a".repeat(QUESTION_CHECK_ALTERNATIVE_MAX_CHARS + 1)],
      ["the text's first part again", ` ${LINE.toUpperCase()} `],
      ["more than one line", `${OFFERED}\nAnd another line.`],
      ["a control character", `${OFFERED}\u0007`]
    ])("%s: the refusal goes without one", async (_name, alternative) => {
      expect(await refused(alternative)(LINE, { textGoesPublic: true }))
        .toEqual({ outcome: "REFUSE", kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false });
    });

    it("compared with the text's first part only: a wording of the question, not of what follows it", async () => {
      expect(await refused(LINE)(`${LINE}\n\nMy own view, below a blank line.`, { textGoesPublic: true }))
        .toEqual({ outcome: "REFUSE", kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false });
    });

    it.each([
      ["beside a healthy answer", { subject: "PERSONAL_DETAILS", healthy: true, alternative: OFFERED }],
      ["beside another subject", { subject: "DRUGS", healthy: false, alternative: OFFERED }],
      ["beside NONE", { subject: "NONE", healthy: true, alternative: OFFERED }],
      ["not a string", { subject: "PERSONAL_DETAILS", healthy: false, alternative: 7 }],
      ["null", { subject: "PERSONAL_DETAILS", healthy: false, alternative: null }]
    ])("%s: an answer outside the form, so nothing starts (fails closed)", async (_name, answer) => {
      expect(await checkOver(answer).check.check(LINE, { textGoesPublic: true })).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_SCHEMA" });
    });

    it("a private ask's answer never carries one: four members are outside its form", async () => {
      expect(await checkOver({ subject: "DRUGS", healthy: false, alternative: OFFERED }).check.check(LINE))
        .toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_SCHEMA" });
    });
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
const FLAGGED = "my neighbour Ion Exemplu of Strada Inventată 4";
const Q = "Should the town build a second ferry pier?";
const PERSONAL = Object.freeze({ error: "QUESTION_NOT_STARTED", message: "QUESTION_NOT_STARTED", kind: "PERSONAL_DETAILS", screen: "REFUSE",
  emergency_number: false });

const POLICY_ON: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
const viewOf = (policy: DebateShapePolicy): AdmissionView => Object.freeze({ registerVersion: 31, debateShapePolicy: policy,
  modelScorecardInForce: false });
const PLANS = billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.sourceRef);

const askOf = (extra: Partial<AskRequest> = {}): AskRequest => ({ question_line: Q, risk_tier: "casual", tier_source: "ASKER",
  tier_provenance_ref: "asker:personal", composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "the personal details check",
  as_of: "2026-12-03T00:00:00.000Z", steering_presets: [], plan_tier: "free", steering_annotations: [], free_public_notice: true, ...extra });
/** A dig as this site's page sends it: it says it reads a refusal named text by text. */
const digOf = (plan: "free" | "premium", extra: Partial<AskRequest>): AskRequest => {
  const { free_public_notice: _notice, ...ask } = askOf({ plan_tier: plan, question_line: `${Q} Dig: the winters.`, reads_typed_texts: true, ...extra });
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

/** The carry-on's debate as the tick reads it: one path (b1) whose top suggestion is `suggestion`; the stored ask on the Free plan. */
const carryOnAnswer = (carryOn: Readonly<{ rootRunId: string; suggestion: string }>): Answer => ({
  answer_id: "eeeeeeee-5555-4555-8555-555555555555", run_ref: carryOn.rootRunId,
  web: { paths: [{ position_ref: "b1", search: { status: "NOT_ON_PLAN" }, other_pages: [],
    suggestions: [{ suggestion_id: "undoc-1", kind: "UNDOCUMENTED", side: null, text: carryOn.suggestion, places: ["p:undoc-1"] }] }] }
}) as unknown as Answer;
const carryOnStored = (carryOn: Readonly<{ rootRunId: string }>): StoredAsk => Object.freeze({
  runId: carryOn.rootRunId, releaseKey: "made-up-release", registerVersion: 31, questionLine: Q,
  askContract: Object.freeze({ decision_scope: "A made-up decision scope", steering_presets: [], steering_annotations: [], carry_on_to_report: true }),
  askerId: `owner:${OWNER}`, sessionId: IDENTITY.authenticated.session.session_id, callerScope: "ASKER", asOf: new Date("2026-12-03T08:00:00.000Z"),
  askerRiskTier: "casual", tierSource: "MACHINE_DEFAULT", tierProvenanceRef: "machine:plan-tier-free", compositionBudgetTier: "low", planTier: "free",
  depthParams: Object.freeze({ depth: 1 }), argumentLanguageTag: "en", argumentLanguageName: "English", contentEncrypted: true
}) as unknown as StoredAsk;
/** The carry-on's marks: the debate is due once, its one path chosen by the AIs with the box ticked. */
const carryOnMarks = (carryOn: Readonly<{ rootRunId: string }>) => {
  let claims = 0;
  const due: CarryOnDue = Object.freeze({ runId: carryOn.rootRunId, ownerRef: OWNER, userId: IDENTITY.authenticated.userId,
    identitySessionId: IDENTITY.authenticated.session.session_id, begunAt: new Date("2026-12-03T09:00:00.000Z") });
  return {
    claimCarryOnDue: async () => (claims++ === 0 ? [due] : []),
    readCarryOnBegun: async () => [],
    recordCarryOnDone: async () => "RECORDED" as const,
    readStartPaths: async (runId: string) => runId !== carryOn.rootRunId ? null : Object.freeze({
      runId, source: "MENU", width: 3, chosenBy: "AIS", carryOnToReport: true, menu: null,
      paths: [Object.freeze({ pathId: "b1" as PathId, pathNo: 1, author: "AI_SUGGESTION", title: "Made-up path", question: "Made-up question?",
        viewpoints: [], ownWords: [] })]
    }) as unknown as StoredStartPathSet
  };
};

type Plan = PlanId | "INTERNAL";
/** A carry-on to the report the tick runs: the debate it digs, the suggestion it digs into, and the debate's stored ask. */
type CarryOn = Readonly<{ rootRunId: string; suggestion: string }>;
/**
 * `debateQuestion`: the public debate's own question, as its page shows it. `ownSuggestion`: the suggestion the person's own public
 * debate (OWN_PUBLIC_RUN) offers under "undoc-1", as the server stored it. `readsOfPage`: how many reads of the page succeed (absent: all).
 * `mark`: the page's mark now.
 */
function apiOver(input: Readonly<{ plan: Plan; view?: "ON" | "OFF"; billing?: false; carryOn?: CarryOn; offers?: string; debateQuestion?: string; page?: Readonly<Record<string, unknown>>;
  ownSuggestion?: string; readsOfPage?: number; mark?: () => Promise<PublicPageMark | null>; linkedCards?: true; submitFails?: true
  /** Details were taken out of the page before it was published; an Error: that read fails. */
  takenOut?: boolean | Error }>) {
  let pageReads = 0;
  const calls: unknown[][] = [];
  const submitted: unknown[][] = [];
  const stored: string[] = [];
  const held: string[] = [];
  /** What each accepted Start takes of the calls made before it. */
  const named: (readonly string[])[] = [];
  const recordFreeNotice = vi.fn(async () => "RECORDED");
  // The judge stand-in: flags FLAGGED only when it is given the subject (an ask whose text will be public), as a real judge could only
  // name a subject it was given.
  const questionCheck: AskQuestionCheck = {
    async check(...args: Parameters<AskQuestionCheck["check"]>): Promise<QuestionCheckOutcome> {
      calls.push(args);
      // A dig on a public debate is judged text by text: the stand-in names each typed text that holds FLAGGED, never the context.
      const typed = args[1]?.typed;
      if (typed !== undefined) {
        const found = typed.typed.filter((one) => one.text.includes(FLAGGED))
          .map((one) => ({ id: one.id, ...(input.offers === undefined ? {} : { rewrite: input.offers }) }));
        return found.length === 0 ? { outcome: "PASS" } : { outcome: "REFUSE", kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false, found };
      }
      return args[1]?.textGoesPublic === true && args[0].includes(FLAGGED)
        ? { outcome: "REFUSE", kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false,
          ...(input.offers === undefined ? {} : { alternative: input.offers }) } : { outcome: "PASS" };
    }
  };
  const carryOn = input.carryOn;
  const application = {
    submit: async (...args: unknown[]) => { submitted.push(args); if (input.submitFails === true) throw new Error("SUBMIT_FAILED"); return { run_ref: RUN_ID, status: "QUEUED" as const }; },
    readRunAnswer: async (runId: string) => runId === OWN_PUBLIC_RUN && input.ownSuggestion !== undefined
      ? carryOnAnswer({ rootRunId: OWN_PUBLIC_RUN, suggestion: input.ownSuggestion })
      : carryOn === undefined || runId !== carryOn.rootRunId ? null : carryOnAnswer(carryOn),
    ...(carryOn === undefined ? {} : { readStoredAsk: async (runId: string) => runId === carryOn.rootRunId ? carryOnStored(carryOn) : null })
  } as unknown as AskApplication;
  const billing: AskBilling = Object.freeze({
    plans: PLANS, coarseFit: {} as never, clock: () => new Date("2026-12-03T10:00:00.000Z"),
    entitlements: { current: async () => ({ planId: input.plan === "INTERNAL" ? "FREE" as const : input.plan, eventId: "3c1d5e7f-9a2b-4c6d-8e0f-1a3b5c7d9e2f" }) },
    ...(input.plan === "INTERNAL" ? { funding: { resolveAskFunding: async () =>
      ({ kind: "INTERNAL" as const, grantId: "0b5e1c8a-3f4d-4e2a-9c71-6d8f2a4b9e10", grantEventId: "7e2d4f6a-1b3c-4d5e-8f9a-0b1c2d3e4f5a" }) as never } } : {})
  });
  const api = buildApi({
    application, sessions: { ...testSessionApplication([IDENTITY]), readSensitiveDataConsent: async () => "given" as const },
    allowedOrigin: TEST_APP_ORIGIN, startStepKey: KEY, ...(input.linkedCards === undefined ? {} : { linkedPublicCards: true }),
    beforeStart: { started: async ({ tryRefs }: { tryRefs: readonly string[] }) => { named.push(tryRefs); }, making: () => async () => undefined },
    ...(input.billing === false ? {} : { askBilling: billing }), questionCheck,
    ...(carryOn === undefined ? {} : { carryOn: carryOnMarks(carryOn) }),
    admissionView: async () => viewOf(input.view === "OFF" ? debateShapePolicyStartValues() : POLICY_ON),
    savedQuestions: { remove: async () => { stored.push("savedQuestionRemoved"); return "REMOVED"; } } as never,
    purposeLines: { record: async () => { stored.push("purposeLines"); return "RECORDED" as const; } },
    ...(input.takenOut === undefined ? {} : { cleanedVersions: { tookDetailsOut: async () => { if (input.takenOut instanceof Error) throw input.takenOut; return input.takenOut; },
      mayGoOnPage: async () => true } }),
    publicTree: {
      readPageMark: input.mark ?? (async () => MARK),
      pool: {} as never,
      ownPage: { holdsPrivateDig: async () => false, standsSince: async () => null },
      tree: {
        readDigParent: async (ref: string) => ref === PUBLIC_REF ? { root_run_id: PUBLIC_ROOT, parent_run_id: PUBLIC_ROOT, level: 1, writing: false } : null,
        readTreeOfRun: async (runId: string) => runId === OWN_PUBLIC_RUN ? { publication_ref: PUBLIC_REF, dig_update_id: null } : null,
        readCards: async () => ({ taken: new Map(), arriving: new Set(), joined: new Map() }),
        holdCards: async ({ runId, positionRefs }: { runId: string; positionRefs: readonly string[] }) => {
          stored.push(`hold ${positionRefs.join()}`); held.push(runId); return { outcome: "HELD" as const };
        },
        releaseCards: async (_owner: string, runId: string) => { stored.push(held.includes(runId) ? "release" : "release of another run"); return "RELEASED" as const; },
        joinCards: async () => { stored.push("publicJoin"); return { outcome: "JOINED" as const, digLevel: 2 }; },
        join: async () => { stored.push("publicJoin"); return { outcome: "JOINED" as const, digLevel: 2 }; }
      } as never,
      contributions: { recordFreeNotice, recordPicks: async () => { stored.push("recordPicks"); return "RECORDED"; } } as never,
      readPublicPageForDig: async () => ({ debate: {} as never, endGameBase: null }),
      readPublicDebate: async (ref: string) => (pageReads += 1) > (input.readsOfPage ?? Infinity) ? null : ref === PUBLIC_REF
        ? { ...(input.debateQuestion === undefined ? {} : { question: input.debateQuestion }), ...input.page,
          story_short: { paths: [{ position_ref: "pos-a", node_refs: [] }, { position_ref: "b1", node_refs: [] }] } } as never : null
    }
  } as never);
  const post = (payload: AskRequest) => api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload });
  return { api, post, calls, submitted, stored, named, recordFreeNotice };
}

afterEach(() => { vi.restoreAllMocks(); });

/** Refused with the subject's own answer; a dig on a public debate also names where each typed text with the details was (`refs`). */
async function expectRefused(h: ReturnType<typeof apiOver>, payload: AskRequest, refs?: readonly string[]): Promise<void> {
  const response = await h.post(payload);
  expect(response.statusCode).toBe(422);
  expect(response.json()).toEqual(refs === undefined ? PERSONAL : { ...PERSONAL, typed_texts: refs.map((ref) => ({ ref })) });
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

/** What the judge was given for a dig on a public debate: its typed texts (id and words) and its context. */
const typedOf = (h: ReturnType<typeof apiOver>, call = 0) => {
  const typed = (h.calls[call]![1] as Readonly<{ typed?: TypedTextsForCheck }> | undefined)?.typed;
  return typed === undefined ? null : { typed: typed.typed.map((one) => ({ ...one })), context: typed.context.map((one) => one.text) };
};
const LINE = `${Q} Dig: the winters.`;

describe("a dig on a public debate, on any plan (what it adds joins the page)", () => {
  it.each(["FREE", "PLUS"] as const)("%s, a public page's dig with an own view: the view is a typed text, named in the refusal", async (plan) => {
    const h = apiOver({ plan });
    await expectRefused(h, digOf(plan === "FREE" ? "free" : "premium", { public_parent: publicParent([view(`Ask ${FLAGGED}.`)]) }), ["pick:0"]);
    expect(h.calls[0]![1]).toMatchObject({ textGoesPublic: true });
    expect(typedOf(h)?.typed).toEqual([{ id: "pick:0", text: `Ask ${FLAGGED}.` }, { id: "question", text: LINE }]);
    await h.api.close();
  });

  it("the dig's own question line (a brief's goal question the person reworded) is a typed text too", async () => {
    const h = apiOver({ plan: "PLUS" });
    await expectRefused(h, digOf("premium", { question_line: `${Q} Is ${FLAGGED} right?`,
      public_parent: { public_ref: PUBLIC_REF, places: ["path:pos-a"], mode: "quick" } }), ["question"]);
    await h.api.close();
  });

  it("with the start step off, the picks are judged text by text all the same", async () => {
    const h = apiOver({ plan: "PLUS", view: "OFF" });
    await expectRefused(h, digOf("premium", { public_parent: publicParent([view(`Ask ${FLAGGED}.`)]) }), ["pick:0"]);
    expect(typedOf(h)?.typed).toEqual([{ id: "pick:0", text: `Ask ${FLAGGED}.` }, { id: "question", text: LINE }]);
    await h.api.close();
  });

  it.each(["FREE", "PLUS"] as const)("%s, from the person's own map once their debate is public: refused", async (plan) => {
    const h = apiOver({ plan });
    await expectRefused(h, digOf(plan === "FREE" ? "free" : "premium", { parent: ownParent(OWN_PUBLIC_RUN, [view(`Ask ${FLAGGED}.`)]) }), ["pick:0"]);
    await h.api.close();
  });

  it("the public debate's own question goes as context, never as a typed text", async () => {
    const h = apiOver({ plan: "PLUS", debateQuestion: `Should ${FLAGGED} sell the ferry?` });
    await expectStarted(h, digOf("premium", { public_parent: publicParent([view("Ask the harbour master.")]) }));
    expect(typedOf(h)).toEqual({ typed: [{ id: "pick:0", text: "Ask the harbour master." }, { id: "question", text: LINE }],
      context: [`Should ${FLAGGED} sell the ferry?`] });
    await h.api.close();
  });

  it("a dig whose question line no brief the server signed accounts for: that line is the person's, one call", async () => {
    const h = apiOver({ plan: "PLUS" });
    await expectStarted(h, digOf("premium", { public_parent: { public_ref: PUBLIC_REF, places: ["path:pos-a"], mode: "quick" } }));
    expect(h.calls).toHaveLength(1);
    expect(typedOf(h)?.typed).toEqual([{ id: "question", text: LINE }]);
    await h.api.close();
  });
});

describe("a dig started from its brief: the brief's lines the server signed, kept as they were, are not the person's", () => {
  const GOAL = "Would a second pier keep the winter crossings going?";
  const BRIEF: DigBrief = { goal_question: GOAL, candidates: ["Yes", "No"], done_when: "When it is clear.", already_found: [], questions: [],
    needs_facts: false, note_for_debaters: "Weigh both candidates." };
  const ref = (key = KEY, place = "path:pos-a") =>
    signDigBriefWords(key, { ownerScope: `owner:${OWNER}`, parentRunId: PUBLIC_ROOT, place, publicationRef: PUBLIC_REF }, digBriefLinesOf(BRIEF), new Date());
  const briefDig = (line: string, picks: readonly DigPick[], digBriefRef: string): AskRequest => ({ ...digOf("premium", { question_line: line,
    public_parent: { public_ref: PUBLIC_REF, places: ["path:pos-a"], mode: "quick", ...(picks.length === 0 ? {} : { picks: [...picks] }) } }),
    dig_brief_ref: digBriefRef });

  it("nothing typed at all (the brief's question as it was, no view): no call, and the dig starts", async () => {
    const h = apiOver({ plan: "PLUS" });
    await expectStarted(h, briefDig(GOAL, [], ref()));
    expect(h.calls).toEqual([]);
    // The reference is read by the check alone: the ask handed on carries none of it.
    expect(JSON.stringify(h.submitted[0]![0])).not.toContain("dig_brief_ref");
    await h.api.close();
  });

  it("on a page some details were taken out of before it was published, a brief of the person's own debate proves nothing: its question is judged", async () => {
    for (const [takenOut, judged] of [[false, undefined], [true, ["question"]]] as const) {
      const h = apiOver({ plan: "PLUS", takenOut });
      await expectStarted(h, briefDig(GOAL, [], ref()));
      expect([takenOut, h.calls.length === 0 ? undefined : typedOf(h)?.typed.map((one) => one.id)]).toEqual([takenOut, judged]);
      await h.api.close();
    }
  });

  it("the brief's question kept and one view typed: only the view is judged, the question goes as context", async () => {
    const h = apiOver({ plan: "PLUS" });
    await expectRefused(h, briefDig(GOAL, [view(`Ask ${FLAGGED}.`)], ref()), ["pick:0"]);
    expect(typedOf(h)).toEqual({ typed: [{ id: "pick:0", text: `Ask ${FLAGGED}.` }], context: [GOAL] });
    await h.api.close();
  });

  it("an answer sent with the dig whose own brief says more than the answer does: that brief is judged, and a brief equal to its answer adds nothing", async () => {
    const answered = (said: Partial<PurposeAnswer>): AskRequest => ({ ...briefDig(GOAL, [], ref()),
      purpose_lines: { answers: [{ question: "What should it give you?", answer: "A timetable", result: true, ...said }] } });
    const sentence = purposeAnswerSentence({ question: "What should it give you?", answer: "A timetable" });
    const told = apiOver({ plan: "PLUS" });
    await expectRefused(told, answered({ brief: `A timetable as ${FLAGGED} wrote it.` }), ["question"]);
    expect(typedOf(told)).toEqual({ typed: [{ id: "question", text: `${sentence}\nA timetable as ${FLAGGED} wrote it.` }], context: [GOAL] });
    await told.api.close();
    for (const brief of [undefined, "A timetable"]) {
      const h = apiOver({ plan: "PLUS" });
      await expectStarted(h, answered(brief === undefined ? {} : { brief }));
      expect(typedOf(h)?.typed).toEqual([{ id: "question", text: sentence }]);
      await h.api.close();
    }
  });

  it("the brief's question edited: the person's, judged and named", async () => {
    const h = apiOver({ plan: "PLUS" });
    await expectRefused(h, briefDig(`${GOAL} Ask ${FLAGGED}.`, [], ref()), ["question"]);
    await h.api.close();
  });

  it.each([
    ["signed with another key", () => ref(newStartStepKey())],
    ["signed for another point", () => ref(KEY, "path:b1")],
    ["not a reference at all", () => "made.up"]
  ])("a reference %s proves nothing: the line is the person's, judged", async (_name, forged) => {
    const h = apiOver({ plan: "PLUS" });
    await expectStarted(h, briefDig(GOAL, [], forged()));
    expect(typedOf(h)?.typed).toEqual([{ id: "question", text: GOAL }]);
    await h.api.close();
  });
});

describe("at the route, with the page's own line: a dig made only of what the page holds starts with no call", () => {
  const PATH_LINE = "Winter crossings fail most years.";
  const chip = (text: string): DigSuggestion => ({ suggestion_id: "pub-1", kind: "UNDOCUMENTED", side: null, text, places: ["path:pos-a"] });
  const CHIP = chip("Would a second pier keep winter crossings going?");
  const PAGE = { paths: [{ position_ref: "pos-a", line: PATH_LINE }], dig_suggestions: [{ position_ref: "pos-a", suggestions: [CHIP] }] };
  const OTHER = chip("Do ferries run in ice at all?");
  const PAGE_TWO = { ...PAGE, dig_suggestions: [{ position_ref: "pos-a", suggestions: [CHIP, { ...OTHER, suggestion_id: "pub-2" }] }] };
  const catalogueOf = (locale: string) => locale === "en" ? V4_CATALOG
    : JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/${locale}/v4.json`), "utf8")) as Record<string, string>;
  const pageDig = (chips: readonly DigSuggestion[], views: readonly string[] = [], options: Readonly<{ locale?: string; language?: string;
    brief?: DigBriefChoice; whole?: true }> = {}): AskRequest => {
    const sent = publicDigAsk({ publicRef: PUBLIC_REF, question: Q, path: { ref: "pos-a", digRef: null, line: PATH_LINE, fate: "PARTLY_HELD" },
      views, chips, catalog: catalogueOf(options.locale ?? "en"), locale: options.locale ?? "en", language: options.language ?? "en",
      ...(options.brief === undefined ? {} : { brief: options.brief }), ...(options.whole === undefined ? {} : { whole: true }) })!;
    return digOf("premium", { question_line: sent.questionLine, public_parent: sent.parent });
  };

  it.each([["en", "en"], ["ro", "en"], ["de", "en"], ["fr", "fr"]])("two chips as they were, page %s, debate %s: no call", async (locale, language) => {
    const h = apiOver({ plan: "PLUS", debateQuestion: Q, page: PAGE_TWO });
    await expectStarted(h, pageDig([CHIP, { ...OTHER, suggestion_id: "pub-2" }], [], { locale, language }));
    expect(h.calls).toEqual([]);
    await h.api.close();
  });

  it("a single chip off English (the line's first part is the chip itself), and a whole path with no brief: no call", async () => {
    for (const ask of [pageDig([CHIP], [], { locale: "ro", language: "ro" }), pageDig([], [], { whole: true }), pageDig([], [], { whole: true, language: "de" })]) {
      const h = apiOver({ plan: "PLUS", debateQuestion: Q, page: PAGE });
      await expectStarted(h, ask);
      expect(h.calls).toEqual([]);
      await h.api.close();
    }
  });

  it("one word added to the line the page wrote: that line alone is typed and judged", async () => {
    const h = apiOver({ plan: "PLUS", debateQuestion: Q, page: PAGE_TWO });
    const ask = pageDig([CHIP, { ...OTHER, suggestion_id: "pub-2" }]);
    await expectRefused(h, { ...ask, question_line: ask.question_line.replace(OTHER.text, `${OTHER.text} ${FLAGGED}`) }, ["question"]);
    expect(typedOf(h)?.typed).toEqual([{ id: "question", text: `3. Look into this: ${OTHER.text} ${FLAGGED}` }]);
    await h.api.close();
  });

  it("a phone number standing as an item number: typed and judged", async () => {
    const h = apiOver({ plan: "PLUS", debateQuestion: Q, page: PAGE });
    await expectStarted(h, { ...pageDig([CHIP]), question_line: `0722123456. Look into this: ${CHIP.text}\n\n“${Q}”` });
    expect(typedOf(h)?.typed).toEqual([{ id: "question", text: `0722123456. Look into this: ${CHIP.text}` }]);
    await h.api.close();
  });

  it("a view beside a chip: the view is judged as itself, and the line that carries it is never sent as context", async () => {
    const h = apiOver({ plan: "PLUS", debateQuestion: Q, page: PAGE });
    await expectRefused(h, pageDig([CHIP], [`Ask ${FLAGGED}.`]), ["pick:1"]);
    const typed = typedOf(h)!;
    expect(typed.typed).toEqual([{ id: "pick:1", text: `Ask ${FLAGGED}.` }]);
    expect(typed.context.some((text) => text.includes(FLAGGED))).toBe(false);
    await h.api.close();
  });

  describe("started from the brief, on the page's real line", () => {
    const GOAL = "Would a second pier keep the winter crossings going?";
    const BRIEF: DigBrief = { goal_question: GOAL, candidates: ["Yes", "No"], done_when: "When it is clear.", already_found: [],
      questions: [{ text: "Which winters?", answers: ["The last five", "Any"] }], needs_facts: false, note_for_debaters: "Weigh both candidates." };
    const signed = signDigBriefWords(KEY, { ownerScope: `owner:${OWNER}`, parentRunId: PUBLIC_ROOT, place: "path:pos-a", publicationRef: PUBLIC_REF },
      digBriefLinesOf(BRIEF), new Date());
    const choice = (question: string, answer: string, other = false): DigBriefChoice => ({ question, answers: [{ question: "Which winters?", answer }],
      note: BRIEF.note_for_debaters, ownWords: [...(question === GOAL ? [] : [question]), ...(other ? [answer] : [])], wordsRef: signed });
    const briefAsk = (brief: DigBriefChoice): AskRequest => ({ ...pageDig([], [], { whole: true, brief }), dig_brief_ref: signed });

    it("kept as it was, with an offered answer: no call", async () => {
      const h = apiOver({ plan: "PLUS", debateQuestion: Q, page: PAGE });
      await expectStarted(h, briefAsk(choice(GOAL, "The last five")));
      expect(h.calls).toEqual([]);
      await h.api.close();
    });

    it("its question edited: the question is the person's, judged", async () => {
      const h = apiOver({ plan: "PLUS", debateQuestion: Q, page: PAGE });
      await expectRefused(h, briefAsk(choice(`${GOAL} Ask ${FLAGGED}.`, "Any")), ["question"]);
      await h.api.close();
    });

    it("an answer typed under \"Other…\": that sentence is the person's, judged, with no rewrite (no box to put it back in)", async () => {
      const h = apiOver({ plan: "PLUS", debateQuestion: Q, page: PAGE, offers: "Some winters." });
      const response = await h.post(briefAsk(choice(GOAL, `${FLAGGED}'s winters`, true)));
      expect(response.json()).toEqual({ ...PERSONAL, typed_texts: [{ ref: "question" }] });
      expect(typedOf(h)?.typed).toEqual([{ id: "question", text: purposeAnswerSentence({ question: "Which winters?", answer: `${FLAGGED}'s winters` }) }]);
      await h.api.close();
    });
  });

  it("the owner's own map of the debate once public, with the map's own line (the own-view framing): only the view is typed", async () => {
    const STORED = "Would a second pier keep the winter crossings going?";
    const path: V4Path = { id: "pos-a", fate: "PARTLY_HELD", line: PATH_LINE, points: [], counts: { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 },
      unchecked: 0, open: [] };
    const stored: DigSuggestion = { suggestion_id: "undoc-1", kind: "UNDOCUMENTED", side: null, text: STORED, places: ["path:pos-a"] };
    const target = { kind: "picks" as const, path, picks: [suggestionPick("pos-a", stored), ownViewPick("pos-a", `Ask ${FLAGGED}.`, 0)] };
    const line = digQuestion(target, Q, V4_CATALOG, "en");
    expect(line).toContain("My own view, to be checked and not taken as a finding:");
    const h = apiOver({ plan: "PLUS", debateQuestion: Q, page: PAGE, ownSuggestion: STORED });
    await expectRefused(h, digOf("premium", { question_line: line, parent: askParentOf(OWN_PUBLIC_RUN, target, "quick")! }), ["pick:1"]);
    const typed = typedOf(h)!;
    expect(typed.typed).toEqual([{ id: "pick:1", text: `Ask ${FLAGGED}.` }]);
    expect(typed.context.some((text) => text.includes(FLAGGED))).toBe(false);
    // Without the view, nothing of the person's: no call.
    const none = apiOver({ plan: "PLUS", debateQuestion: Q, page: PAGE, ownSuggestion: STORED });
    const alone = { kind: "picks" as const, path, picks: [suggestionPick("pos-a", stored)] };
    await expectStarted(none, digOf("premium", { question_line: digQuestion(alone, Q, V4_CATALOG, "en"), parent: askParentOf(OWN_PUBLIC_RUN, alone, "quick")! }));
    expect(none.calls).toEqual([]);
    await h.api.close();
    await none.api.close();
  });

  it("a chip of someone else's page, picked as it was: no call, and the dig starts", async () => {
    const h = apiOver({ plan: "PLUS", debateQuestion: Q, page: PAGE });
    await expectStarted(h, pageDig([CHIP]));
    expect(h.calls).toEqual([]);
    await h.api.close();
  });

  it("the same chip with a view beside it: one call, the view alone typed", async () => {
    const h = apiOver({ plan: "PLUS", debateQuestion: Q, page: PAGE });
    await expectRefused(h, pageDig([CHIP], [`Ask ${FLAGGED}.`]), ["pick:1"]);
    expect(typedOf(h)?.typed).toEqual([{ id: "pick:1", text: `Ask ${FLAGGED}.` }]);
    await h.api.close();
  });

  it("a one-word chip of someone else's page (\"Corruption?\"), picked as it was: still the page's suggestion, no call", async () => {
    const word = chip("Corruption?");
    const h = apiOver({ plan: "PLUS", debateQuestion: Q, page: { ...PAGE, dig_suggestions: [{ position_ref: "pos-a", suggestions: [word] }] } });
    await expectStarted(h, pageDig([word]));
    expect(h.calls).toEqual([]);
    await h.api.close();
  });

  it("a chip the page does not hold (a page that only claims it): typed", async () => {
    const h = apiOver({ plan: "PLUS", debateQuestion: Q, page: PAGE });
    await expectRefused(h, pageDig([chip(`Is ${FLAGGED} the captain?`)]), ["pick:0"]);
    await h.api.close();
  });
});

describe("a page open since before the upload: the refusal it gets is the shape it was built for", () => {
  /** QuestionNotStartedSchema as origin/dev ships it, before the refusal could name texts: what a page built then parses. */
  const OldQuestionNotStartedSchema = z.object({
    error: z.literal("QUESTION_NOT_STARTED"), message: z.literal("QUESTION_NOT_STARTED"), kind: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/u),
    screen: z.enum(["REFUSE", "SENSITIVE"]), emergency_number: z.boolean(), alternative: z.string().trim().min(1).max(500).optional()
  }).strict();
  const oldPage = (ask: AskRequest): AskRequest => {
    const { reads_typed_texts: _reads, ...older } = ask;
    void _reads;
    return older;
  };

  it("one own view: the old refusal with its one wording, byte for byte, which the old page parses", async () => {
    const OFFERED = "Ask the neighbour.";
    const h = apiOver({ plan: "PLUS", offers: OFFERED });
    const response = await h.post(oldPage(digOf("premium", { public_parent: publicParent([view(`Ask ${FLAGGED}.`)]) })));
    expect(response.statusCode).toBe(422);
    expect(response.body).toBe(JSON.stringify({ ...PERSONAL, alternative: OFFERED }));
    expect(OldQuestionNotStartedSchema.safeParse(response.json()).success).toBe(true);
    await h.api.close();
  });

  it("two views: the old refusal with no wording, which the old page parses", async () => {
    const h = apiOver({ plan: "PLUS", offers: "Ask the neighbour." });
    const response = await h.post(oldPage(digOf("premium", { public_parent: publicParent([view(`Ask ${FLAGGED}.`), view(`Tell ${FLAGGED}.`)]) })));
    expect(response.json()).toEqual(PERSONAL);
    expect(OldQuestionNotStartedSchema.safeParse(response.json()).success).toBe(true);
    await h.api.close();
  });
});

describe("which picks the person typed: decided on the server, from the suggestions it stored", () => {
  const STORED = "Would a second pier keep the winter crossings going?";
  const suggestion = (text: string, id = "undoc-1"): DigPick => ({ kind: "UNDOCUMENTED", suggestion_id: id, place: "path:pos-a", text });

  it("on the person's own map, a suggestion picked word for word is context: not judged as theirs, never named", async () => {
    const h = apiOver({ plan: "PLUS", ownSuggestion: STORED });
    await expectStarted(h, digOf("premium", { parent: ownParent(OWN_PUBLIC_RUN, [suggestion(STORED)]) }));
    expect(typedOf(h)).toEqual({ typed: [{ id: "question", text: LINE }], context: [STORED] });
    await h.api.close();
  });

  it("on the person's own map once a review changed the page, a suggestion the page no longer serves is judged as theirs", async () => {
    const h = apiOver({ plan: "PLUS", ownSuggestion: STORED, page: { changed_after_review: true } });
    await expectStarted(h, digOf("premium", { parent: ownParent(OWN_PUBLIC_RUN, [suggestion(STORED)]) }));
    expect(typedOf(h)?.typed).toEqual([{ id: "pick:0", text: STORED }, { id: "question", text: LINE }]);
    await h.api.close();
  });

  it("on the person's own map of a page some details were taken out of before it was published, a suggestion the page does not hold is judged as theirs", async () => {
    for (const [takenOut, typed] of [[false, ["question"]], [true, ["pick:0", "question"]], [new Error("away"), ["pick:0", "question"]]] as const) {
      const h = apiOver({ plan: "PLUS", ownSuggestion: STORED, takenOut });
      await expectStarted(h, digOf("premium", { parent: ownParent(OWN_PUBLIC_RUN, [suggestion(STORED)]) }));
      expect([takenOut, typedOf(h)?.typed.map((one) => one.id)]).toEqual([takenOut, typed]);
      await h.api.close();
    }
  });

  it("on the person's own map while the page cannot be read, so nobody knows whether a review changed it: a suggestion picked is judged as theirs", async () => {
    // The admission reads the page once; the read that Start compares the picks with fails.
    const h = apiOver({ plan: "PLUS", ownSuggestion: STORED, readsOfPage: 1 });
    await expectStarted(h, digOf("premium", { parent: ownParent(OWN_PUBLIC_RUN, [suggestion(STORED)]) }));
    expect(typedOf(h)?.typed).toEqual([{ id: "pick:0", text: STORED }, { id: "question", text: LINE }]);
    await h.api.close();
  });

  it("a suggestion the person changed by one character is typed", async () => {
    const h = apiOver({ plan: "PLUS", ownSuggestion: STORED });
    await expectStarted(h, digOf("premium", { parent: ownParent(OWN_PUBLIC_RUN, [suggestion(`${STORED.slice(0, -1)}!`)]) }));
    expect(typedOf(h)?.typed).toEqual([{ id: "pick:0", text: `${STORED.slice(0, -1)}!` }, { id: "question", text: LINE }]);
    await h.api.close();
  });

  it("a page that says a text is a suggestion the server did not store under that id: typed", async () => {
    const h = apiOver({ plan: "PLUS", ownSuggestion: STORED });
    await expectRefused(h, digOf("premium", { parent: ownParent(OWN_PUBLIC_RUN, [suggestion(`Ask ${FLAGGED}.`, "undoc-9")]) }), ["pick:0"]);
    await h.api.close();
  });

  it("a page that says a text is a suggestion with the id of a stored one, but other words: typed", async () => {
    const h = apiOver({ plan: "PLUS", ownSuggestion: STORED });
    await expectRefused(h, digOf("premium", { parent: ownParent(OWN_PUBLIC_RUN, [suggestion(`Ask ${FLAGGED}.`)]) }), ["pick:0"]);
    await h.api.close();
  });

  it("on a stranger's public page nothing of their debate is read: a pick naming a suggestion counts as typed", async () => {
    const h = apiOver({ plan: "PLUS", ownSuggestion: STORED });
    await expectStarted(h, digOf("premium", { public_parent: publicParent([suggestion(STORED)]) }));
    expect(typedOf(h)?.typed).toEqual([{ id: "pick:0", text: STORED }, { id: "question", text: LINE }]);
    await h.api.close();
  });

  it("two own views and a reworded pick, each with details: three places named, each with its own rewrite", async () => {
    const OFFERED = "Ask the neighbour about it.";
    const h = apiOver({ plan: "PLUS", ownSuggestion: STORED, offers: OFFERED });
    const response = await h.post(digOf("premium", { parent: ownParent(OWN_PUBLIC_RUN,
      [suggestion(`${STORED} Ask ${FLAGGED}.`), view(`Talk to ${FLAGGED}.`), view(`Write to ${FLAGGED}.`)]) }));
    expect(response.statusCode).toBe(422);
    expect(response.json()).toEqual({ ...PERSONAL, typed_texts: ["pick:0", "pick:1", "pick:2"].map((ref) => ({ ref, rewrite: OFFERED })) });
    expect(QuestionNotStartedSchema.safeParse(response.json()).success).toBe(true);
    expect(response.headers["x-ai-generated"]).toBe("true");
    expect(h.calls).toHaveLength(1);
    await h.api.close();
  });

  it("the same view typed in two boxes is given to the judge once, and named in both places", async () => {
    const h = apiOver({ plan: "PLUS" });
    await expectRefused(h, digOf("premium", { public_parent: publicParent([view(`Ask ${FLAGGED}.`), view(`Ask ${FLAGGED}.`)]) }), ["pick:0", "pick:1"]);
    expect(typedOf(h)?.typed.map((one) => one.id)).toEqual(["pick:0", "question"]);
    await h.api.close();
  });

  it.each(["FREE", "PLUS"] as const)("%s, a dig of the person's own PRIVATE debate: never published, judged as before, 202", async (plan) => {
    const h = apiOver({ plan });
    await expectStarted(h, digOf(plan === "FREE" ? "free" : "premium", { parent: ownParent(OWN_PRIVATE_RUN, [view(`Ask ${FLAGGED}.`)]) }));
    expect(h.calls.every((args) => args.length === 1)).toBe(true);
    await h.api.close();
  });
});

/** The language lock a check at Next is signed under (only its shape matters here). */
const LOCK = Object.freeze({
  language: Object.freeze({ code: "en", name: "English" }), source: "ELD_SITE", siteLanguage: "en", rewriteAccepted: false,
  originalQuestionLine: null, trace: Object.freeze({ eld: null, fast: null, contractHash: null }), recordCode: "ELD_SITE", localReason: null
}) as never;
/** A check as Next signs it for `line` on `planKey`: judged as public text or as every other line. */
const signedCheck = (line: string, planKey: "free" | "plus" | "premium", judgedAsPublicText: boolean) => ({
  ref: signStartCheck(KEY, { ownerScope: `owner:${OWNER}`, questionLine: line, planKey, settingsVersion: 31, lock: LOCK, originalQuestionLine: null,
    tryRef: "7a".repeat(32), judgedAsPublicText })
});

describe("a check signed at Next spares Start's check of public text only when Next judged that line as public text", () => {
  it("a Free question whose check was judged as every other line (an older check, or a plan read differently): the whole line is judged", async () => {
    const h = apiOver({ plan: "FREE" });
    const line = `Should I report ${FLAGGED}?`;
    await expectRefused(h, askOf({ question_line: line, start_check: signedCheck(line, "free", false) }));
    expect(h.calls).toEqual([[line, { textGoesPublic: true }]]);
    await h.api.close();
  });

  it("a Free question whose check was judged as public text: Start reads only what is new (here nothing), and it starts", async () => {
    const h = apiOver({ plan: "FREE" });
    await expectStarted(h, askOf({ start_check: signedCheck(Q, "free", true) }));
    expect(h.calls).toEqual([]);
    await h.api.close();
  });

  it.each([false, true])("a public dig carrying a check signed at Next (judged as public text: %s): its line always judged, refused", async (judged) => {
    const h = apiOver({ plan: "PLUS" });
    const line = `${Q} Dig: is ${FLAGGED} right?`;
    await expectRefused(h, digOf("premium", { question_line: line, start_check: signedCheck(line, "plus", judged),
      public_parent: { public_ref: PUBLIC_REF, places: ["path:pos-a"], mode: "quick" } }), ["question"]);
    expect(h.calls).toHaveLength(1);
    expect(typedOf(h)?.typed).toEqual([{ id: "question", text: line }]);
    await h.api.close();
  });

  it("a site with no plans: Next reads every question as private (premium), Start reads the page's Free with the notice, so it judges the whole line", async () => {
    const h = apiOver({ plan: "FREE", billing: false });
    const line = `Should I report ${FLAGGED}?`;
    await expectRefused(h, askOf({ question_line: line, start_check: signedCheck(line, "premium", false) }));
    expect(h.calls).toEqual([[line, { textGoesPublic: true }]]);
    await h.api.close();
  });
});

describe("the carry-on to the report: a dig the server starts by itself on the person's public debate", () => {
  // Its line is an AI's suggestion, never the person's typing: it is judged as every other line, without the subjects for public text.
  it("is judged exactly as before (one argument), so an AI's suggestion naming a person is never refused under this subject", async () => {
    const h = apiOver({ plan: "FREE", carryOn: { rootRunId: OWN_PUBLIC_RUN, suggestion: `Is ${FLAGGED} right about the pier?` } });
    const tick = await h.api.carryOnTick();
    expect(tick.digs).toBe(1);
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]).toHaveLength(1);
    expect(String(h.calls[0]![0])).toContain(FLAGGED);
    expect(h.submitted).toHaveLength(1);
    await h.api.close();
  });

  it("takes no call before Start: what the person's open dig box asked for on the same debate stays that box's", async () => {
    const h = apiOver({ plan: "FREE", carryOn: { rootRunId: OWN_PUBLIC_RUN, suggestion: "Is the pier used in winter?" } });
    expect((await h.api.carryOnTick()).digs).toBe(1);
    expect(h.named).toEqual([[]]);
    await h.api.close();
  });
});

describe("the wording the judge offered goes to the page only where the page can put it back", () => {
  const OFFERED = "Should I report my neighbour for the noise?";
  const post = async (h: ReturnType<typeof apiOver>, payload: AskRequest) => {
    const response = await h.post(payload);
    expect(response.statusCode, response.body).toBe(422);
    expect(QuestionNotStartedSchema.safeParse(response.json()).success).toBe(true);
    expect(h.submitted).toEqual([]);
    return response;
  };

  it("a Free question judged from its first words: the wording rides the refusal, which is marked as carrying AI-written words", async () => {
    const h = apiOver({ plan: "FREE", offers: OFFERED });
    const response = await post(h, askOf({ question_line: `Should I report ${FLAGGED}?` }));
    expect(response.json()).toEqual({ ...PERSONAL, alternative: OFFERED });
    expect(response.headers["x-ai-generated"]).toBe("true");
    await h.api.close();
  });

  it("a refusal without one is not marked", async () => {
    const h = apiOver({ plan: "FREE" });
    const response = await post(h, askOf({ question_line: `Should I report ${FLAGGED}?` }));
    expect(response.json()).toEqual(PERSONAL);
    expect(response.headers["x-ai-generated"]).toBeUndefined();
    await h.api.close();
  });

  it("a Free question whose Start judged only what is new (a path the person wrote, after Next judged the line): none", async () => {
    const h = apiOver({ plan: "FREE", offers: OFFERED });
    const response = await post(h, askOf({ start_check: signedCheck(Q, "free", true), start_paths: startPaths([{ title: VIEWPOINTS[0]!.title,
      question: VIEWPOINTS[0]!.question, members: [{ viewpoint_id: "pt11" }] }, ownPath(`Should the town ask ${FLAGGED}?`)]) }));
    expect(response.json()).toEqual(PERSONAL);
    await h.api.close();
  });

  it("a public dig with one own view: its rewrite under its place, and as the one wording a page that reads no places can use", async () => {
    const h = apiOver({ plan: "PLUS", offers: OFFERED });
    const response = await post(h, digOf("premium", { public_parent: publicParent([view(`Ask ${FLAGGED}.`)]) }));
    expect(response.json()).toEqual({ ...PERSONAL, alternative: OFFERED, typed_texts: [{ ref: "pick:0", rewrite: OFFERED }] });
    await h.api.close();
  });

  it("a public dig with two own views: each view's own rewrite under its place, and no one wording (it could not say which view)", async () => {
    const h = apiOver({ plan: "PLUS", offers: OFFERED });
    const response = await post(h, digOf("premium", { public_parent: publicParent([view(`Ask ${FLAGGED}.`), view("A second view.")]) }));
    expect(response.json()).toEqual({ ...PERSONAL, typed_texts: [{ ref: "pick:0", rewrite: OFFERED }] });
    await h.api.close();
  });

  it("a public dig whose details are in its line, with no own view: the question's rewrite, under the question", async () => {
    const h = apiOver({ plan: "PLUS", offers: OFFERED });
    const response = await post(h, digOf("premium", { question_line: `${Q} Is ${FLAGGED} right?`,
      public_parent: { public_ref: PUBLIC_REF, places: ["path:pos-a"], mode: "quick" } }));
    expect(response.json()).toEqual({ ...PERSONAL, typed_texts: [{ ref: "question", rewrite: OFFERED }] });
    await h.api.close();
  });
});

/*
 * Start's decision for the one check after a dig on a public debate, through the real POST /v1/asks: what the route hands the join
 * (joinPublicDigAtStart's `startDecision`, watched here and run as it is) and what the dig then keeps of it (publicDigStartKept). The
 * question counts as not typed only when it is exactly the one the server builds itself from a brief written from the public page; a pick,
 * only when it is a suggestion the public page offers now, by its id and in its words, and the words kept are then the page's.
 */
describe("at the route: Start's decision on what was typed, as the dig keeps it", () => {
  const PATH_LINE = "Winter crossings fail most years.";
  const CHIP: DigSuggestion = { suggestion_id: "pub-1", kind: "UNDOCUMENTED", side: null, text: "Would a second pier keep winter crossings going?", places: ["path:pos-a"] };
  const PAGE = { paths: [{ position_ref: "pos-a", line: PATH_LINE }], dig_suggestions: [{ position_ref: "pos-a", suggestions: [CHIP] }] };
  const GOAL = "Would the last five winters have filled a second pier?";
  const BRIEF: DigBrief = { goal_question: GOAL, candidates: ["Yes", "No"], done_when: "When it is clear.", already_found: [],
    questions: [{ text: "Which winters?", answers: ["The last five", "Any"] }, { text: "Which boats?", answers: ["Small ones"] }], needs_facts: false,
    note_for_debaters: "Weigh both candidates." };
  const BINDING = { ownerScope: `owner:${OWNER}`, parentRunId: PUBLIC_ROOT, place: "path:pos-a", publicationRef: PUBLIC_REF };
  const signed = signDigBriefWords(KEY, BINDING, digBriefLinesOf(BRIEF), new Date(), digBriefSlotLinesOf(BRIEF, false));
  const choice = (answers: readonly PurposeAnswer[]): DigBriefChoice => ({ question: GOAL, answers: [...answers], note: BRIEF.note_for_debaters, ownWords: [],
    wordsRef: signed });
  const WINTERS = { question: "Which winters?", answer: "The last five" };
  const BOATS = { question: "Which boats?", answer: "Small ones" };
  /** A dig as the public page itself sends it (lib/v4/publicPage.ts publicDigAsk), with the request members the site's pages fill. */
  const pageAsk = (chips: readonly DigSuggestion[], brief: DigBriefChoice | undefined, extra: Partial<AskRequest> = {}): AskRequest => {
    const sent = publicDigAsk({ publicRef: PUBLIC_REF, question: Q, path: { ref: "pos-a", digRef: null, line: PATH_LINE, fate: "PARTLY_HELD" }, views: [],
      chips, catalog: V4_CATALOG, locale: "en", language: "en", ...(brief === undefined ? {} : { brief }), ...(chips.length === 0 ? { whole: true } : {}) })!;
    return { ...digOf("premium", { question_line: sent.questionLine, public_parent: sent.parent, decision_scope: "personal", tier_provenance_ref: "machine:plan-tier-free" }),
      ...(brief === undefined ? {} : { dig_brief_ref: signed }), ...extra };
  };
  /** What the route handed the join for the dig it just started, and what the dig keeps of it. */
  const decided = async (ask: AskRequest, page: Readonly<Record<string, unknown>> = PAGE, more: Partial<Parameters<typeof apiOver>[0]> = {}) => {
    vi.mocked(joinPublicDigAtStart).mockClear();
    const h = apiOver({ plan: "PLUS", debateQuestion: Q, page, ...more });
    await expectStarted(h, ask);
    await h.api.close();
    const joined = vi.mocked(joinPublicDigAtStart).mock.calls.at(-1)![0];
    return { decision: joined.startDecision ?? null, kept: publicDigStartKept(joined.admission.picks, joined.startDecision), calls: h.calls };
  };

  it("the join gets the page as the admission read it, for a read of its own that fails", async () => {
    await decided(pageAsk([CHIP], choice([WINTERS, BOATS])));
    const joined = vi.mocked(joinPublicDigAtStart).mock.calls.at(-1)![0];
    expect(joined.pageAtAdmission).toMatchObject({ mark: MARK, page: { question: Q, ...PAGE } });
    expect(await joined.readPageMark!("any")).toBe(MARK);
  });

  it("the page's own dig, nothing typed (a chip as offered, the brief kept, an offered answer): nothing typed, and the chip kept in the page's words", async () => {
    const { decision, kept, calls } = await decided(pageAsk([CHIP], choice([WINTERS, BOATS])));
    expect(calls).toEqual([]);
    expect(decision?.nothingTyped).toBe(true);
    expect(kept).toEqual({ picks: [{ author: "AI_SUGGESTION", text: CHIP.text, suggestionId: "pub-1" }], nothingTyped: true });
    // The whole path from its brief, no chip, the question exactly as the server builds it: nothing typed too.
    expect((await decided(pageAsk([], choice([])))).kept.nothingTyped).toBe(true);
  });

  it("an open question the page shows, sent as a pick: nothing typed and no check; one character off, the pick is the person's and is judged before Start", async () => {
    const OBJECTION = "Storms close the harbour for weeks.";
    const page = { ...PAGE, answer: { residual_objections: ["The counts are old.", OBJECTION], nodes: [] } };
    const dug = (text: string) => {
      const wordsRef = signDigBriefWords(KEY, { ...BINDING, place: "o:1" }, digBriefLinesOf(BRIEF), new Date(), digBriefSlotLinesOf(BRIEF, false));
      return decided(pageAsk([], choice([]), { dig_brief_ref: wordsRef, public_parent: { public_ref: PUBLIC_REF, places: ["o:1"], mode: "quick",
        picks: [{ ...openQuestionPickOf({ place: "o:1", text: OBJECTION })!, text }] } }), page);
    };
    const asShown = await dug(OBJECTION);
    expect(asShown.calls).toEqual([]);
    expect(asShown.kept).toEqual({ picks: [{ author: "AI_SUGGESTION", text: OBJECTION, suggestionId: "o-1" }], nothingTyped: true });
    const changed = await dug("Storms close the harbour for weeks!");
    expect((changed.calls[0]?.[1] as { typed?: TypedTextsForCheck } | undefined)?.typed?.typed.map((one) => one.id)).toEqual(["pick:0"]);
    expect(changed.kept).toMatchObject({ picks: [{ author: "PERSON_EDITED" }], nothingTyped: false });
  });

  it("several linked cards, everything as the page shows it: the dig is never one with nothing typed, though the same dig on one of them is", async () => {
    const OBJECTIONS = ["The counts are old.", "Storms close the harbour for weeks."];
    const page = { ...PAGE, answer: { residual_objections: OBJECTIONS, nodes: [] } };
    const dug = (cards: readonly number[]) => decided(pageAsk([], choice([]), {
      dig_brief_ref: signDigBriefWords(KEY, { ...BINDING, place: "o:0" }, digBriefLinesOf(BRIEF), new Date(), digBriefSlotLinesOf(BRIEF, false)),
      public_parent: { public_ref: PUBLIC_REF, places: cards.map((at) => `o:${String(at)}`), mode: "quick",
        picks: cards.map((at) => openQuestionPickOf({ place: `o:${String(at)}`, text: OBJECTIONS[at]! })!) } }), page, { linkedCards: true });
    const [one, both] = [await dug([0]), await dug([0, 1])];
    expect([one.kept.nothingTyped, one.kept.picks.map((pick) => pick.author)]).toEqual([true, ["AI_SUGGESTION"]]);
    expect([both.kept.nothingTyped, both.kept.picks.map((pick) => pick.author)]).toEqual([false, ["AI_SUGGESTION", "AI_SUGGESTION"]]);
  });

  it("the hold on a dig's cards is given back when its Start made no dig, and left to the join when it did", async () => {
    const OBJECTION = "Storms close the harbour for weeks.";
    const page = { ...PAGE, answer: { residual_objections: ["The counts are old.", OBJECTION], nodes: [] } };
    const ask = pageAsk([], choice([]), { dig_brief_ref: signDigBriefWords(KEY, { ...BINDING, place: "o:1" }, digBriefLinesOf(BRIEF), new Date(), digBriefSlotLinesOf(BRIEF, false)),
      public_parent: { public_ref: PUBLIC_REF, places: ["o:1"], mode: "quick", picks: [openQuestionPickOf({ place: "o:1", text: OBJECTION })!] } });
    const cardsOf = async (submitFails: boolean, join?: "JOINED") => {
      const h = apiOver({ plan: "PLUS", debateQuestion: Q, page, ...(submitFails ? { submitFails: true as const } : {}) });
      if (join !== undefined) vi.mocked(joinPublicDigAtStart).mockResolvedValueOnce(join);
      const answered = await h.post(ask);
      await h.api.close();
      return { status: answered.statusCode, notJoined: (answered.json() as { public_dig_not_joined?: true }).public_dig_not_joined === true,
        cards: h.stored.filter((one) => /^(?:hold|release)/u.test(one)) };
    };
    expect(await cardsOf(false, "JOINED")).toEqual({ status: 202, notJoined: false, cards: ["hold added:o:1"] });
    // The debate was made but could not join the page: it is the person's own, and the card is anybody's again.
    expect(await cardsOf(false)).toEqual({ status: 202, notJoined: true, cards: ["hold added:o:1", "release"] });
    expect(await cardsOf(true)).toEqual({ status: 500, notJoined: false, cards: ["hold added:o:1", "release"] });
  });

  it("a chip sent with a line break between every word, and a question made of those words: the pick is the person's, judged, and the dig typed", async () => {
    const broken = CHIP.text.split(" ").join("\n");
    const ask = pageAsk([], undefined, { question_line: `${broken}\n\n“${Q}”`,
      public_parent: { public_ref: PUBLIC_REF, places: ["path:pos-a"], mode: "quick", picks: [{ kind: "UNDOCUMENTED", suggestion_id: "pub-1", place: "path:pos-a", text: broken }] } });
    const { kept, calls } = await decided(ask);
    expect(kept).toEqual({ picks: [{ author: "PERSON_EDITED", text: broken, suggestionId: "not-offered" }], nothingTyped: false });
    // The check before Start judged the pick as the person's, whole.
    expect((calls[0]?.[1] as { typed?: TypedTextsForCheck } | undefined)?.typed?.typed.map((one) => one.id)).toContain("pick:0");
  });

  it("page lines stacked, a reordered question, an answer repeated: not the server's question, so typed (whatever the check before Start read)", async () => {
    const page = pageAsk([], choice([WINTERS, BOATS]));
    const winters = purposeAnswerSentence(WINTERS);
    const boats = purposeAnswerSentence(BOATS);
    for (const line of [
      `${GOAL}\n\n“${Q}”\n${boats}\n${winters}\n${BRIEF.note_for_debaters}`,
      `${GOAL}\n\n“${Q}”\n${winters}\n${winters}\n${BRIEF.note_for_debaters}`,
      `${GOAL}\n\n“${Q}”\n${winters}\n${boats}\n${BRIEF.note_for_debaters}\n${PATH_LINE}\n${Q}`,
      `${PATH_LINE}\n${Q}\n\n“${Q}”`,
      `${Q}\n${PATH_LINE}`
    ]) {
      const { kept } = await decided({ ...page, question_line: line });
      expect(kept.nothingTyped, line).toBe(false);
    }
    // The same question exactly as the server builds it: nothing typed.
    expect(page.question_line).toBe(`${GOAL}\n\n“${Q}”\n${winters}\n${boats}\n${BRIEF.note_for_debaters}`);
    expect((await decided(page)).kept.nothingTyped).toBe(true);
  });

  it("a brief written from the owner's own debate, or a reference that does not verify, never vouches that nothing was typed", async () => {
    const own = signDigBriefWords(KEY, BINDING, digBriefLinesOf(BRIEF), new Date());
    expect((await decided({ ...pageAsk([], choice([])), dig_brief_ref: own })).kept.nothingTyped).toBe(false);
    expect((await decided({ ...pageAsk([], choice([])), dig_brief_ref: signDigBriefWords(newStartStepKey(), BINDING, digBriefLinesOf(BRIEF), new Date(),
      digBriefSlotLinesOf(BRIEF, false)) })).kept.nothingTyped).toBe(false);
  });

  it("the owner's own map: a suggestion from their own debate the public page does not show, or one a review took off it, is the person's", async () => {
    const STORED = "Would a second pier keep the winter crossings going?";
    const path: V4Path = { id: "pos-a", fate: "PARTLY_HELD", line: PATH_LINE, points: [], counts: { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 },
      unchecked: 0, open: [] };
    const stored: DigSuggestion = { suggestion_id: "undoc-1", kind: "UNDOCUMENTED", side: null, text: STORED, places: ["path:pos-a"] };
    const target = { kind: "picks" as const, path, picks: [suggestionPick("pos-a", stored)] };
    const ask = digOf("premium", { question_line: digQuestion(target, Q, V4_CATALOG, "en"), parent: askParentOf(OWN_PUBLIC_RUN, target, "quick")!,
      decision_scope: "personal", tier_provenance_ref: "machine:plan-tier-free" });
    const { kept } = await decided(ask, PAGE, { ownSuggestion: STORED });
    expect(kept).toEqual({ picks: [{ author: "PERSON_EDITED", text: STORED, suggestionId: "not-offered" }], nothingTyped: false });
    // The chip the page showed, now taken off it (a review replaced the page): the person's.
    const gone = await decided(pageAsk([CHIP], choice([])), { paths: PAGE.paths, dig_suggestions: [{ position_ref: "pos-a", suggestions: [] }] });
    expect(gone.kept).toEqual({ picks: [{ author: "PERSON_EDITED", text: CHIP.text, suggestionId: "not-offered" }], nothingTyped: false });
  });

  it("odd white space: around the words the contract trims it and the page's words are kept; inside them the pick is the person's", async () => {
    const around = `﻿${CHIP.text} `;
    const one = await decided(pageAsk([], choice([]), { public_parent: { public_ref: PUBLIC_REF, places: ["path:pos-a"], mode: "quick",
      picks: [{ kind: "UNDOCUMENTED", suggestion_id: "pub-1", place: "path:pos-a", text: around }] } }));
    expect(one.kept.picks).toEqual([{ author: "AI_SUGGESTION", text: CHIP.text, suggestionId: "pub-1" }]);
    for (const inside of [CHIP.text.replace(" ", "\t"), CHIP.text.replace(" ", "　"), CHIP.text.replace(" ", " "), CHIP.text.replace(" ", " ﻿")]) {
      const two = await decided(pageAsk([], choice([]), { public_parent: { public_ref: PUBLIC_REF, places: ["path:pos-a"], mode: "quick",
        picks: [{ kind: "UNDOCUMENTED", suggestion_id: "pub-1", place: "path:pos-a", text: inside }] } }));
      expect(two.kept, JSON.stringify(inside)).toEqual({ picks: [{ author: "PERSON_EDITED", text: inside, suggestionId: "not-offered" }], nothingTyped: false });
    }
  });

  it("one path per candidate goes untyped only with the candidates of the same public-page brief that vouches for the question", async () => {
    const own = { ownerScope: BINDING.ownerScope, parentRunId: PUBLIC_ROOT, place: "path:pos-a" };
    const page = pageAsk([], choice([]));
    // The public brief's own candidates, as its route signs them beside its words: nothing typed.
    const same = await decided({ ...page, start_paths: candidateStartPaths(signBriefCandidatePaths(KEY, own, BRIEF.candidates)) });
    expect(same.kept.nothingTyped).toBe(true);
    // Candidates of another brief (the owner's private one, signed for the same debate and point) beside the public brief's question: typed.
    const privateOnes = ["The harbour master's own unpublished plan", "The figures the review took off the page"];
    const mixed = await decided({ ...page, start_paths: candidateStartPaths(signBriefCandidatePaths(KEY, own, privateOnes)) });
    expect(mixed.kept.nothingTyped).toBe(false);
  });

  it("a brief written before the page was changed after a review no longer vouches once it was", async () => {
    const reviewed = { ...PAGE, changed_after_review: true };
    expect((await decided(pageAsk([], choice([])), reviewed)).kept.nothingTyped).toBe(false);
    // A brief written from the page as it is since the review still vouches, for its question and its candidates.
    const refOf = (pageMark: string | null) => signDigBriefWords(KEY, BINDING, digBriefLinesOf(BRIEF), new Date(), digBriefSlotLinesOf(BRIEF, true, pageMark));
    const start_paths = candidateStartPaths(signBriefCandidatePaths(KEY, { ownerScope: BINDING.ownerScope, parentRunId: PUBLIC_ROOT, place: "path:pos-a" }, BRIEF.candidates));
    const dug = async (pageMark: string | null, mark?: () => Promise<PublicPageMark | null>) => {
      const { kept, calls } = await decided({ ...pageAsk([], choice([])), dig_brief_ref: refOf(pageMark), start_paths }, reviewed, mark === undefined ? {} : { mark });
      const typed = (calls[0]?.[1] as { typed?: TypedTextsForCheck } | undefined)?.typed?.typed ?? [];
      return [kept.nothingTyped, typed.map((one) => one.text).filter((text) => BRIEF.candidates.includes(text)), typed.some((one) => one.id === "question")];
    };
    const now = briefPageMarkOf(MARK);
    const [vouched, judged] = [[true, [], false], [false, BRIEF.candidates, true]];
    expect(await dug(now)).toEqual(vouched);
    // Since then a review corrected more, or took a dig out: the brief is of an older page.
    expect(await dug(now, async () => ({ ...MARK, corrections: "c1" }))).toEqual(judged);
    expect(await dug(now, async () => ({ ...MARK, pieces: [] }))).toEqual(judged);
    // Nobody can tell: a mark that cannot be read, and a brief that names no page (a release before signed it).
    expect(await dug(now, async () => { throw new Error("away"); })).toEqual(judged);
    expect(await dug(now, async () => null)).toEqual(judged);
    expect(await dug(null)).toEqual(judged);
    expect(await dug(null, async () => null)).toEqual(judged);
  });

  it("two cards sent together with the brief of one of them, everything as offered: nothing typed, so no check before Start and none owed after the dig", async () => {
    const OPEN = "Whether the summer peak lasts.";
    const page = { ...PAGE, open_now: [{ kind: "STILL_OPEN", under: "pos-a", place: "open:pos-a", text: OPEN }] };
    const picks: DigPick[] = [{ kind: "UNDOCUMENTED", suggestion_id: CHIP.suggestion_id, place: "path:pos-a", text: CHIP.text }, openQuestionPickOf({ place: "open:pos-a", text: OPEN })!];
    const dug = (place: string, sent = picks) => decided(pageAsk([], choice([]), {
      dig_brief_ref: signDigBriefWords(KEY, { ...BINDING, place }, digBriefLinesOf(BRIEF), new Date(), digBriefSlotLinesOf(BRIEF, false)),
      public_parent: { public_ref: PUBLIC_REF, places: ["path:pos-a", "open:pos-a"], mode: "quick", picks: sent } }), page);
    for (const place of ["path:pos-a", "open:pos-a"]) {
      const { kept, calls } = await dug(place);
      expect([kept.nothingTyped, kept.picks.map((pick) => pick.author), calls], place).toEqual([true, ["AI_SUGGESTION", "AI_SUGGESTION"], []]);
    }
    // One of them in the person's words: typed. The brief of a card that was not sent vouches for nothing.
    expect((await dug("path:pos-a", [picks[0]!, { ...picks[1]!, text: "Whether the summer peak stays." }])).kept.nothingTyped).toBe(false);
    expect((await dug("path:pos-b")).kept.nothingTyped).toBe(false);
  });

  it("free-text members only the site's pages fill, and a suggestion id the server cannot match: typed, and the id is not kept as sent", async () => {
    const page = pageAsk([CHIP], choice([]));
    for (const extra of [{ decision_scope: "Ask Ion at the harbour." }, { tier_provenance_ref: "asker:Ask Ion." }, { steering_annotations: ["Ask Ion."] },
      { steering_presets: ["harbour"] }]) {
      expect((await decided({ ...page, ...extra })).kept.nothingTyped, JSON.stringify(extra)).toBe(false);
    }
    const unmatched = await decided({ ...page, public_parent: { ...page.public_parent!, picks: [{ kind: "UNDOCUMENTED", suggestion_id: "made-up", place: "path:pos-a",
      text: CHIP.text }] } });
    expect(unmatched.kept).toEqual({ picks: [{ author: "PERSON_EDITED", text: CHIP.text, suggestionId: "not-offered" }], nothingTyped: false });
  });
});
