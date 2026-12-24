// tests/unit/ask-just-answer-clarify.test.ts
// Intent first (plan 2026-12-21, Task 10): "Just answer it". Step 1 sends a signed-in person's new question with no purpose lines and
// nothing of the start step; POST /v1/asks then asks the clarifying call itself, once (version 5, its charge reservation, the person's
// limits and the cache, as the page's own call), and the answers it assumed, the outcome question's with `result` and its brief among
// them, and its harm mark become the ask's purpose lines: stored, checked with the question and handed to `submit`. A call that fails,
// times out or answers nothing leaves the ask exactly as it is today; an ask that carries purpose lines, a dig, an ask with the start
// step's check, or a person whose pool is empty makes no call. Data is made up.
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import type { AskClarifyChargeEntry, LanguageCheckSpendEntry } from "@debateai/budget";
import { buildApi, type AdmissionView, type AskApplication } from "@debateai/api";
import type { AskRequest, PurposeAnswer, PurposeLines } from "@debateai/contract";
import {
  ASK_CLARIFY_PROMPT_CONTRACT, ASK_CLARIFY_V3_PROMPT_CONTRACT, ASK_CLARIFY_V4_CONTRACT_ID, ASK_CLARIFY_V4_PROMPT_CONTRACT, ASK_CLARIFY_V5_CONTRACT_ID
} from "@debateai/judgement";
import { debateShapePolicyStartValues, debateShapeStartStepStartValues, withEndGamePolicy, type DebateShapePolicy } from "@debateai/register";
import { readPromptFrame, type PromptContract, type PromptPacket } from "@debateai/providers";
import { ASK_CLARIFY_START_WAIT_MS, askClarifyTransportFor, clarifyForAsk, createAskClarify, type AskClarifyPort } from "../../apps/api/src/ask-clarify.js";
import type { QuestionLanguageLock } from "../../apps/api/src/question-language/decider.js";
import { newStartStepKey, signStartCheck } from "../../apps/api/src/start-step/signing.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const IDENTITY = testHttpIdentity("ask-just-answer-clarify");
const OWNER = IDENTITY.authenticated.ownerRef;
const HEADERS = testSessionHeaders(IDENTITY, true);
const RUN_ID = "11111111-1111-4111-8111-111111111111";
const PARENT_RUN_ID = "22222222-2222-4222-8222-222222222222";
const Q = "How do I bake a panettone at home?";
const KEY = newStartStepKey();

const WHERE = { text: "Which oven do you have?", answers: ["A home oven", "A steam oven"] };
const PURPOSE = { text: "What do you want the answer for?", answers: ["To bake it this weekend", "To learn the method"] };
const OUTCOME = { text: "What should the answer give you?", answers: ["A complete recipe", "A judgement of which method is best"],
  sentences: ["What I want to get is: a complete recipe.", "What I want to get is: a judgement of which method is best."],
  briefs: ["The recipe lists every ingredient with its weight and every step with its time.", null] };
/** What the AI writes under version 5, every question with its phrases and the answer it assumed. */
const AI_REPLY = {
  questions: [{ ...WHERE, phrases: ["a home oven", "a steam oven"], assumed: 1 }],
  purpose: { ...PURPOSE, phrases: ["to bake it this weekend", "to learn the method"], assumed: 1 },
  outcome: { ...OUTCOME, phrases: ["and you want a complete recipe", "and you want a judgement of the methods"], assumed: 1 },
  restatement: "You want to bake a panettone in {1} {purpose}, {outcome}."
};
const RECIPE: PurposeAnswer = { question: OUTCOME.text, answer: "A complete recipe", assumed: true, result: true,
  brief: "The recipe lists every ingredient with its weight and every step with its time." };
const HOME_OVEN: PurposeAnswer = { question: WHERE.text, answer: "A home oven", assumed: true };
const THIS_WEEKEND: PurposeAnswer = { question: PURPOSE.text, answer: "To bake it this weekend", assumed: true };
const ASSUMED: PurposeLines = { answers: [RECIPE, HOME_OVEN, THIS_WEEKEND] };

const baseAsk = (extra: Partial<AskRequest> = {}): AskRequest => ({ question_line: Q, risk_tier: "casual", tier_source: "ASKER",
  tier_provenance_ref: "asker:just-answer", composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "just answer it",
  as_of: "2026-12-21T00:00:00.000Z", steering_presets: [], plan_tier: "free", steering_annotations: [], ...extra });

/** A reply, a failure, a wait the deadline cuts, or a reply the test lets out when it chooses. */
type Scripted = string | Error | "HANG" | (() => Promise<string>);
/** The clarifying port over a scripted vendor: each call answers the next reply, throws, or waits until the deadline cuts it. */
function clarifyOver(replies: readonly Scripted[], options: Readonly<{ deadlineMs?: number; perHour?: number; sealed?: readonly PromptContract[] }> = {}) {
  const packets: PromptPacket[] = [];
  const reserved: string[] = [];
  const charged: AskClarifyChargeEntry[] = [];
  const sitePaid: LanguageCheckSpendEntry[] = [];
  const left = [...replies];
  const port = createAskClarify({ recordSite: async (entry) => { sitePaid.push(entry); }, limits: { perHour: options.perHour ?? 11, perDay: 22 },
    transportFor: (onUsage) => async ({ packet, signal }) => {
      packets.push(packet);
      const next = left.shift();
      if (next === undefined) throw new Error("no scripted reply");
      if (next === "HANG") return await new Promise<string>((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
      if (next instanceof Error) throw next;
      const text = typeof next === "function" ? await next() : next;
      await onUsage({ inputTokens: 1_200, outputTokens: 400, projected: false });
      return text;
    },
    reserve: async (entry) => { reserved.push(entry.ownerRef); },
    record: async (entry) => { charged.push(entry); },
    clock: () => new Date("2026-12-21T10:00:00.000Z"),
    report: () => undefined,
    ...(options.deadlineMs === undefined ? {} : { deadlineMs: options.deadlineMs }),
    ...(options.sealed === undefined ? {} : { sealed: options.sealed })
  });
  return { port, packets, reserved, charged, sitePaid };
}

const POLICY_ON: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
/** With the end game: only under it is the outcome question asked. */
const POLICY_END_GAME: DebateShapePolicy = withEndGamePolicy(debateShapePolicyStartValues());
const LOCK: QuestionLanguageLock = Object.freeze({
  language: Object.freeze({ code: "en", name: "English" }), source: "ELD_SITE", siteLanguage: "en", rewriteAccepted: false,
  originalQuestionLine: null, trace: Object.freeze({ eld: null, fast: null, contractHash: null }), recordCode: "ELD_SITE", localReason: null
});

function apiOver(input: Readonly<{ askClarify?: AskClarifyPort; poolEmpty?: boolean; startStep?: boolean; keyOnly?: boolean; checkRefuses?: boolean; endGameOff?: boolean }> = {}) {
  const checked: string[] = [];
  const stored: unknown[] = [];
  const submitted: unknown[][] = [];
  const pools: string[] = [];
  const application = {
    submit: async (...args: unknown[]) => { submitted.push(args); return { run_ref: RUN_ID, status: "QUEUED" as const }; }
  } as unknown as AskApplication;
  const api = buildApi({
    application, sessions: testSessionApplication([IDENTITY]), allowedOrigin: TEST_APP_ORIGIN,
    questionCheck: { check: async (text: string) => {
      checked.push(text);
      return input.checkRefuses === true ? { outcome: "REFUSE" as const, kind: "made-up-subject", screen: "REFUSE" as const, emergencyNumber: false }
        : { outcome: "PASS" as const };
    } },
    purposeLines: { record: async (ownerRef: string, runId: string, lines: PurposeLines) => { stored.push([ownerRef, runId, lines]); return "RECORDED"; } },
    ...(input.askClarify === undefined ? {} : { askClarify: input.askClarify }),
    ...(input.poolEmpty === undefined ? {} : { askRoom: { readPersonPool: async (ownerRef: string) => {
      pools.push(ownerRef);
      return { empty: input.poolEmpty === true, funding: null };
    } } }),
    ...(input.keyOnly === true ? { startStepKey: KEY } : {}),
    ...(input.startStep === true ? { startStepKey: KEY, admissionView: async (): Promise<AdmissionView> => Object.freeze({ registerVersion: 31,
      debateShapePolicy: POLICY_ON, modelScorecardInForce: false }) }
      : { debateShapePolicy: input.endGameOff === true ? POLICY_ON : POLICY_END_GAME })
  } as never);
  const post = (payload: AskRequest, headers: Readonly<Record<string, string>> = HEADERS) =>
    api.inject({ method: "POST", url: "/v1/asks", headers, payload });
  return { api, post, checked, stored, submitted, pools };
}

describe("POST /v1/asks: \"Just answer it\" gets the assumed answers", () => {
  it("a new question with no lines: one version 5 call, reserved and charged to the person; its assumed answers become the lines", async () => {
    const clarify = clarifyOver([JSON.stringify(AI_REPLY)]);
    const h = apiOver({ askClarify: clarify.port, poolEmpty: false });
    const response = await h.post(baseAsk());
    expect(response.statusCode).toBe(202);
    expect(clarify.packets).toHaveLength(1);
    expect(readPromptFrame(clarify.packets[0]!).contractId).toBe(ASK_CLARIFY_V5_CONTRACT_ID);
    expect(h.pools).toEqual([OWNER]);
    expect(clarify.reserved).toEqual([OWNER]);
    expect(clarify.charged.map((entry) => [entry.ownerRef, entry.inputTokens, entry.outputTokens])).toEqual([[OWNER, 1_200, 400]]);
    // The lines go to `submit`, are stored with the run and are read by the question check with the question.
    const sent = h.submitted[0]![0] as AskRequest;
    expect(sent.question_line).toBe(Q);
    expect(sent.purpose_lines).toEqual(ASSUMED);
    expect(sent.purpose_lines!.answers![0]).toEqual(expect.objectContaining({ assumed: true, result: true }));
    expect(h.stored).toEqual([[OWNER, RUN_ID, ASSUMED]]);
    // Final review A1 (completion round): the assumed answer's brief says more than its answer, so it is checked after the whole line.
    expect(h.checked).toEqual([`${Q}\n\n${OUTCOME.text} A complete recipe.\n${WHERE.text} A home oven.\n${PURPOSE.text} To bake it this weekend.\n\n${OUTCOME.briefs[0]}`]);
    await h.api.close();
  });

  it("the harm mark rides the lines; with the harm rule the assumed answer is the judgement, with no result", async () => {
    const clarify = clarifyOver([JSON.stringify({ ...AI_REPLY, harm: true })]);
    const h = apiOver({ askClarify: clarify.port });
    expect((await h.post(baseAsk())).statusCode).toBe(202);
    const judged: PurposeAnswer = { question: OUTCOME.text, answer: "A judgement of which method is best", assumed: true };
    expect((h.submitted[0]![0] as AskRequest).purpose_lines).toEqual({ answers: [judged, HOME_OVEN, THIS_WEEKEND], harm: true });
    expect(h.stored).toEqual([[OWNER, RUN_ID, { answers: [judged, HOME_OVEN, THIS_WEEKEND], harm: true }]]);
    await h.api.close();
  });

  it("the call times out (its own deadline): the ask is accepted exactly as today, with no lines", async () => {
    const today = apiOver();
    expect((await today.post(baseAsk())).statusCode).toBe(202);
    const clarify = clarifyOver(["HANG"], { deadlineMs: 30 });
    const h = apiOver({ askClarify: clarify.port });
    const response = await h.post(baseAsk());
    expect(response.statusCode).toBe(202);
    expect(clarify.packets).toHaveLength(1);
    expect(response.body).toBe((await today.post(baseAsk())).body);
    expect(h.submitted[0]![0]).toEqual(today.submitted[0]![0]);
    expect((h.submitted[0]![0] as AskRequest).purpose_lines).toBeUndefined();
    expect(h.checked).toEqual([Q]);
    expect(h.stored).toEqual([]);
    await today.api.close();
    await h.api.close();
  });

  it("a call that fails, an unreadable reply, or a reply with nothing assumed: no lines, the ask stands", async () => {
    const noAssumption = { questions: [WHERE], purpose: PURPOSE };
    for (const replies of [[new Error("vendor down")], ["not json", "still not json"], [JSON.stringify(noAssumption)]] as Scripted[][]) {
      const clarify = clarifyOver(replies);
      const h = apiOver({ askClarify: clarify.port });
      expect((await h.post(baseAsk())).statusCode).toBe(202);
      expect(clarify.packets.length).toBeGreaterThan(0);
      expect((h.submitted[0]![0] as AskRequest).purpose_lines).toBeUndefined();
      expect(h.checked).toEqual([Q]);
      expect(h.stored).toEqual([]);
      await h.api.close();
    }
  });

  it("the person's limit is spent: no call, and the ask stands", async () => {
    const clarify = clarifyOver([JSON.stringify(AI_REPLY), JSON.stringify(AI_REPLY)], { perHour: 1 });
    // The page's own call took the hour's one call, for another wording.
    expect((await clarify.port.read(OWNER, "Another question about panettone?", null, { tryRef: null }, null, true)).source).toBe("AI");
    const h = apiOver({ askClarify: clarify.port });
    expect((await h.post(baseAsk())).statusCode).toBe(202);
    expect(clarify.packets).toHaveLength(1);
    expect((h.submitted[0]![0] as AskRequest).purpose_lines).toBeUndefined();
    await h.api.close();
  });

  it("a repeat within the cache's time is answered from memory: one call for the page's reading and the Start", async () => {
    const clarify = clarifyOver([JSON.stringify(AI_REPLY)]);
    expect((await clarify.port.read(OWNER, Q, null, { tryRef: null }, null, true)).source).toBe("AI");
    const h = apiOver({ askClarify: clarify.port });
    expect((await h.post(baseAsk())).statusCode).toBe(202);
    expect(clarify.packets).toHaveLength(1);
    expect((h.submitted[0]![0] as AskRequest).purpose_lines).toEqual(ASSUMED);
    await h.api.close();
  });

  it("under settings that write no end game: one version 4 call, and its assumptions with no outcome answer, no wish for a thing and no harm mark", async () => {
    const clarify = clarifyOver([JSON.stringify({ ...AI_REPLY, harm: true, restatement: "You want to bake a panettone in {1} {purpose}." })]);
    const h = apiOver({ askClarify: clarify.port, poolEmpty: false, endGameOff: true });
    const response = await h.post(baseAsk());
    expect(response.statusCode).toBe(202);
    expect(clarify.packets).toHaveLength(1);
    expect(readPromptFrame(clarify.packets[0]!).contractId).toBe(ASK_CLARIFY_V4_CONTRACT_ID);
    const lines = (h.submitted[0]![0] as AskRequest).purpose_lines;
    expect(lines).toEqual({ answers: [HOME_OVEN, THIS_WEEKEND] });
    expect(h.stored).toEqual([[OWNER, RUN_ID, lines]]);
    await h.api.close();
  });

  it("version 5 not sealed: the version 4 reply's sentence assumptions only, no outcome answer", async () => {
    const clarify = clarifyOver([JSON.stringify({ ...AI_REPLY, restatement: "You want to bake a panettone in {1} {purpose}." })],
      { sealed: [ASK_CLARIFY_PROMPT_CONTRACT, ASK_CLARIFY_V3_PROMPT_CONTRACT, ASK_CLARIFY_V4_PROMPT_CONTRACT] });
    const h = apiOver({ askClarify: clarify.port });
    expect((await h.post(baseAsk())).statusCode).toBe(202);
    expect((h.submitted[0]![0] as AskRequest).purpose_lines).toEqual({ answers: [HOME_OVEN, THIS_WEEKEND] });
    await h.api.close();
  });
});

/** Waits until `ready()` holds, at most `ms`. */
async function until(ready: () => boolean, ms = 3_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ready() && Date.now() < end) await new Promise((done) => setTimeout(done, 10));
}

describe("POST /v1/asks: \"Just answer it\" whatever becomes of the page", () => {
  it("the page's connection closes while the call runs: the Start still waits, keeps the assumed answers, one charge", async () => {
    let release!: () => void;
    const released = new Promise<void>((done) => { release = done; });
    let reached!: () => void;
    const sent = new Promise<void>((done) => { reached = done; });
    const clarify = clarifyOver([async () => {
      reached();
      await released;
      return JSON.stringify(AI_REPLY);
    }]);
    const h = apiOver({ askClarify: clarify.port });
    await h.api.listen({ port: 0, host: "127.0.0.1" });
    try {
      const { port } = h.api.server.address() as AddressInfo;
      const body = JSON.stringify(baseAsk());
      const request = httpRequest({ host: "127.0.0.1", port, method: "POST", path: "/v1/asks",
        headers: { ...HEADERS, "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) } });
      request.on("error", () => undefined);
      request.end(body);
      await sent;
      // The page goes away mid-wait; the vendor answers a moment later.
      request.destroy();
      await new Promise((done) => setTimeout(done, 50));
      release();
      await until(() => h.submitted.length > 0 && h.stored.length > 0);
      expect((h.submitted[0]![0] as AskRequest).purpose_lines).toEqual(ASSUMED);
      expect(h.stored).toEqual([[OWNER, RUN_ID, ASSUMED]]);
      expect(clarify.packets).toHaveLength(1);
      expect(clarify.charged).toHaveLength(1);
    } finally {
      await h.api.close();
    }
  });

  it("the call succeeds and is charged, then the question check refuses the whole line: refused as today, one charge, nothing stored", async () => {
    const today = apiOver({ checkRefuses: true });
    const before = await today.post(baseAsk());
    const clarify = clarifyOver([JSON.stringify(AI_REPLY)]);
    const h = apiOver({ askClarify: clarify.port, checkRefuses: true });
    const response = await h.post(baseAsk());
    expect(response.statusCode).toBe(before.statusCode);
    expect(response.statusCode).not.toBe(202);
    expect(response.body).toBe(before.body);
    // The check read the line with the assumed answers; nothing was submitted or stored for a run.
    // Final review A1 (completion round): the assumed answer's brief says more than its answer, so it is checked after the whole line.
    expect(h.checked).toEqual([`${Q}\n\n${OUTCOME.text} A complete recipe.\n${WHERE.text} A home oven.\n${PURPOSE.text} To bake it this weekend.\n\n${OUTCOME.briefs[0]}`]);
    expect(clarify.charged.map((entry) => entry.ownerRef)).toEqual([OWNER]);
    expect(h.submitted).toEqual([]);
    expect(h.stored).toEqual([]);
    await today.api.close();
    await h.api.close();
  });
});

describe("how long a Start waits for the clarifying call (stage 1 repairs, Task 4a)", () => {
  /** An answer the AI needs `ms` for; a call that is cut costs its largest size, as the paid transport tells it. */
  const slow = (ms: number) => {
    const persons: AskClarifyChargeEntry[] = [];
    const sites: LanguageCheckSpendEntry[] = [];
    let sends = 0;
    const port = createAskClarify({ limits: { perHour: 11, perDay: 22 }, reserve: async () => undefined, clock: () => new Date(), report: () => undefined,
      record: async (entry) => { persons.push(entry); }, recordSite: async (entry) => { sites.push(entry); },
      transportFor: (onUsage) => async ({ signal }) => {
        sends += 1;
        const cut = await new Promise<boolean>((done) => {
          const wait = setTimeout(() => done(false), ms);
          signal.addEventListener("abort", () => { clearTimeout(wait); done(true); }, { once: true });
        });
        await onUsage({ inputTokens: 1_200, outputTokens: 400, projected: cut });
        if (cut) throw new Error("aborted");
        return JSON.stringify(AI_REPLY);
      } });
    return { port, persons, sites, sends: (): number => sends };
  };
  const startOver = (port: AskClarifyPort) => clarifyForAsk({ owner: { ownerRef: OWNER, funding: null }, questionLine: Q, madeFor: { tryRef: null }, signal: new AbortController().signal, port, withOutcome: true });

  it("a Start stops waiting after 15 seconds, and the call it began is the site's", async () => {
    expect(ASK_CLARIFY_START_WAIT_MS).toBe(15_000);
    vi.useFakeTimers();
    try {
      const late = slow(40_000);
      let given: unknown = "WAITING";
      void startOver(late.port).then((answer) => { given = answer; });
      await vi.advanceTimersByTimeAsync(14_999);
      expect(given).toBe("WAITING");
      await vi.advanceTimersByTimeAsync(1);
      expect(given).toBeNull();
      await vi.advanceTimersByTimeAsync(60_000);
      expect([late.sends(), late.persons.length, late.sites.length]).toEqual([1, 0, 1]);
      // One that answers in time is the person's.
      const inTime = slow(14_000);
      const answer = startOver(inTime.port);
      await vi.advanceTimersByTimeAsync(14_000);
      expect(await answer).toMatchObject({ source: "AI" });
      expect([inTime.persons.length, inTime.sites.length]).toEqual([1, 0]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a page's call was running already: the Start goes on without it, and the call goes on for the page", async () => {
    vi.useFakeTimers();
    try {
      const { port, persons, sites, sends } = slow(40_000);
      const page = port.read(OWNER, Q, null, { tryRef: null }, null, true, { listening: () => true });
      await vi.advanceTimersByTimeAsync(5_000);
      const start = startOver(port);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await start).toBeNull();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await page).toMatchObject({ source: "AI" });
      expect([sends(), persons.length, sites.length]).toEqual([1, 1, 0]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("POST /v1/asks: the asks that never make the call", () => {
  it("an ask that carries purpose lines: no call, its lines as sent", async () => {
    const clarify = clarifyOver([JSON.stringify(AI_REPLY)]);
    const h = apiOver({ askClarify: clarify.port, poolEmpty: false });
    const own: PurposeLines = { answers: [{ question: OUTCOME.text, answer: "A complete recipe", result: true, brief: "Every step with its time." }] };
    expect((await h.post(baseAsk({ purpose_lines: own }))).statusCode).toBe(202);
    expect(clarify.packets).toEqual([]);
    expect(clarify.reserved).toEqual([]);
    expect(h.pools).toEqual([]);
    expect((h.submitted[0]![0] as AskRequest).purpose_lines).toEqual(own);
    expect(h.stored).toEqual([[OWNER, RUN_ID, own]]);
    await h.api.close();
  });

  it("a dig of the person's own debate: no call", async () => {
    const clarify = clarifyOver([JSON.stringify(AI_REPLY)]);
    const h = apiOver({ askClarify: clarify.port });
    expect((await h.post(baseAsk({ parent: { parent_run_id: PARENT_RUN_ID, places: [], mode: "quick" } }))).statusCode).toBe(202);
    expect(clarify.packets).toEqual([]);
    expect((h.submitted[0]![0] as AskRequest).purpose_lines).toBeUndefined();
    await h.api.close();
  });

  it("an ask with the start step's check from Next (Start on step 2), even one Start does not take as verified: no call", async () => {
    const clarify = clarifyOver([JSON.stringify(AI_REPLY)]);
    const h = apiOver({ askClarify: clarify.port, startStep: true });
    const checkRef = signStartCheck(KEY, { ownerScope: `owner:${OWNER}`, questionLine: Q, planKey: "free", settingsVersion: 31, lock: LOCK,
      originalQuestionLine: null });
    const response = await h.post(baseAsk({ start_check: { ref: checkRef }, free_public_notice: true }));
    expect(response.statusCode).toBe(202);
    expect(clarify.packets).toEqual([]);
    expect((h.submitted[0]![0] as AskRequest).purpose_lines).toBeUndefined();
    await h.api.close();
  });

  it("a signed-out ask: no call", async () => {
    const clarify = clarifyOver([JSON.stringify(AI_REPLY)]);
    const h = apiOver({ askClarify: clarify.port });
    const response = await h.post(baseAsk(), { origin: TEST_APP_ORIGIN });
    expect(response.statusCode).toBe(401);
    expect(clarify.packets).toEqual([]);
    expect(clarify.reserved).toEqual([]);
    expect(h.submitted).toEqual([]);
    await h.api.close();
  });

  it("an ask carrying chosen paths alone (no check), which Start takes as today's ask where the step is off: no call", async () => {
    const clarify = clarifyOver([JSON.stringify(AI_REPLY)]);
    const h = apiOver({ askClarify: clarify.port, keyOnly: true });
    const paths = { source: "DIG_PICKS" as const, width: 1, chosen_by: "PERSON" as const,
      paths: [{ title: "Home oven", question: "How is it baked in a home oven?", members: [{ own_text: "In my home oven" }] }] };
    const response = await h.post(baseAsk({ start_paths: paths }));
    expect(response.statusCode).toBe(202);
    expect(clarify.packets).toEqual([]);
    expect((h.submitted[0]![0] as AskRequest).purpose_lines).toBeUndefined();
    await h.api.close();
  });

  it("a person whose pool is empty: no call, and nothing reserved", async () => {
    const clarify = clarifyOver([JSON.stringify(AI_REPLY)]);
    const h = apiOver({ askClarify: clarify.port, poolEmpty: true });
    expect((await h.post(baseAsk())).statusCode).toBe(202);
    expect(h.pools).toEqual([OWNER]);
    expect(clarify.packets).toEqual([]);
    expect(clarify.reserved).toEqual([]);
    expect((h.submitted[0]![0] as AskRequest).purpose_lines).toBeUndefined();
    await h.api.close();
  });
});

describe("clarifyForAsk: the in-process entry", () => {
  it("waits as long as the setting says a person may be held up, not a second more; without one, 15 seconds", async () => {
    vi.useFakeTimers();
    try {
      for (const [goOnMs, waits] of [[8_000, 8_000], [undefined, 15_000]] as const) {
        const port = createAskClarify({ limits: { perHour: 11, perDay: 22 }, clock: () => new Date(), report: () => undefined, ...(goOnMs === undefined ? {} : { goOnMs }),
          reserve: async () => undefined, record: async () => undefined, recordSite: async () => undefined, transportFor: () => () => new Promise<string>(() => undefined) });
        let ended = false;
        const reply = clarifyForAsk({ owner: { ownerRef: OWNER, funding: null }, questionLine: Q, madeFor: { tryRef: null }, signal: new AbortController().signal, port, withOutcome: true })
          .then((answer) => { ended = true; return answer; });
        await vi.advanceTimersByTimeAsync(waits - 1);
        expect(ended).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(await reply).toBeNull();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  const signal = () => new AbortController().signal;

  it("told not to ask the outcome question, it asks under the packet without it and answers none", async () => {
    const clarify = clarifyOver([JSON.stringify(AI_REPLY)]);
    const reply = await clarifyForAsk({ owner: { ownerRef: OWNER, funding: null }, questionLine: Q, madeFor: { tryRef: null }, signal: signal(), port: clarify.port, withOutcome: false });
    expect(clarify.packets).toHaveLength(1);
    expect(readPromptFrame(clarify.packets[0]!).contractId).not.toBe(ASK_CLARIFY_V5_CONTRACT_ID);
    expect(reply?.source === "AI" ? reply.outcome ?? null : null).toBeNull();
  });

  it("asks with the outcome question (version 5, its own reply limit) and answers the reply", async () => {
    const clarify = clarifyOver([JSON.stringify(AI_REPLY)]);
    const reply = await clarifyForAsk({ owner: { ownerRef: OWNER, funding: null }, questionLine: Q, madeFor: { tryRef: null }, signal: signal(), port: clarify.port, withOutcome: true });
    expect(reply?.source).toBe("AI");
    expect(reply?.source === "AI" ? reply.outcome?.assumed : null).toBe(1);
    expect(readPromptFrame(clarify.packets[0]!).contractId).toBe(ASK_CLARIFY_V5_CONTRACT_ID);
    const sent: unknown[] = [];
    const transportFor = askClarifyTransportFor({ kind: "PREVIEW",
      fetch: (async (_url: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); throw new Error("refused"); }) as typeof fetch })!;
    const port = createAskClarify({ recordSite: async () => undefined, limits: { perHour: 11, perDay: 22 }, transportFor, reserve: async () => undefined, record: async () => undefined,
      clock: () => new Date("2026-12-21T10:00:00.000Z"), report: () => undefined });
    expect(await clarifyForAsk({ owner: { ownerRef: OWNER, funding: null }, questionLine: Q, madeFor: { tryRef: null }, signal: signal(), port, withOutcome: true })).toBeNull();
    expect(sent).toEqual([expect.objectContaining({ max_tokens: 2_800 })]);
  });

  it("null for NONE (a refusal, a timeout, a failure) and for a port that throws", async () => {
    const timedOut = clarifyOver(["HANG"], { deadlineMs: 20 });
    expect(await clarifyForAsk({ owner: { ownerRef: OWNER, funding: null }, questionLine: Q, madeFor: { tryRef: null }, signal: signal(), port: timedOut.port, withOutcome: true })).toBeNull();
    const throwing: AskClarifyPort = { read: async () => { throw new Error("port down"); } };
    expect(await clarifyForAsk({ owner: { ownerRef: OWNER, funding: null }, questionLine: Q, madeFor: { tryRef: null }, signal: signal(), port: throwing, withOutcome: true })).toBeNull();
  });

  it("the signal ends the wait: null at once, and no call when it has ended already", async () => {
    const waiting = clarifyOver(["HANG"], { deadlineMs: 500 });
    const gone = new AbortController();
    const answer = clarifyForAsk({ owner: { ownerRef: OWNER, funding: null }, questionLine: Q, madeFor: { tryRef: null }, signal: gone.signal, port: waiting.port, withOutcome: true });
    gone.abort();
    expect(await answer).toBeNull();
    const never = clarifyOver([JSON.stringify(AI_REPLY)]);
    expect(await clarifyForAsk({ owner: { ownerRef: OWNER, funding: null }, questionLine: Q, madeFor: { tryRef: null }, signal: gone.signal, port: never.port, withOutcome: true })).toBeNull();
    expect(never.packets).toEqual([]);
  });
});
