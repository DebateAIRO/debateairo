// tests/unit/start-step-check.test.ts
// Intent first, part 1 (plan 2026-12-21, Task 5): THE CHECK AT NEXT AS ITS OWN CALL. POST /v1/asks/paths/check runs the question
// check, the language decision and an accepted rewrite's check, and answers the signed check (the lists stream's own `check` event, byte
// for byte); it starts no angle planner and no list. The check mints the reading's try: the lists, posted with the check (Task 6), run
// on it (one check, every charge on the check's try).
// The step is the real one over a scripted transport that records every AI call; the question check and the language port are scripted.
// Prices and data are made up.
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PreStartChargeEntry } from "@debateai/budget";
import { authorizationPolicyInventory, buildApi, type AdmissionView, type AskApplication } from "@debateai/api";
import {
  StartCheckEventSchema, contractInventory, createContractClient, parseStartStepFrames, type StartCheckEvent, type StartListsEvent
} from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import type { MapCallOutcome, MapCallRequest } from "@debateai/map";
import {
  PREVIEW_REVIEWED_PROVIDER_REFS, parsePreviewProviderTestConfig, parseProviderDiscoveryTargets, previewModelRow, previewTargetJsonRow,
  type ProviderDiscoveryTarget
} from "@debateai/providers";
import { debateShapePolicyStartValues, debateShapeStartStepStartValues, type DebateShapePolicy } from "@debateai/register";
import { answerForOutcome, type AskQuestionCheck } from "../../apps/api/src/question-check/ask-gate.js";
import type { QuestionCheckOutcome } from "../../apps/api/src/question-check/contract.js";
import { QuestionLanguageChoiceNeeded, type QuestionLanguageLock, type QuestionLanguagePort } from "../../apps/api/src/question-language/decider.js";
import { createStartCharges } from "../../apps/api/src/start-step/charge.js";
import { startModelOfSeat } from "../../apps/api/src/start-step/seats.js";
import { newStartStepKey, startTryRefOfCheck, verifyStartCheck } from "../../apps/api/src/start-step/signing.js";
import { createStartStep, type StartCheckInput, type StartStepSettings } from "../../apps/api/src/start-step/step.js";
import { preStartKindOfCallSite, type StartTransport } from "../../apps/api/src/start-step/transport.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const HAIKU = "claude-haiku-5-5";
const GLM = "zai-org/GLM-5.3-Flash";
const QWEN = "Qwen/Qwen3.8-Flash";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const MIMO = "XiaomiMiMo/MiMo-V2.6-Pro";
const OWNER = "4c7b1a64-8f2e-4d55-9a3b-0e6f2d1c9b77";
const GRANT = { kind: "INTERNAL", grantId: "0b5e1c8a-3f4d-4e2a-9c71-6d8f2a4b9e10", grantEventId: "7e2d4f6a-1b3c-4d5e-8f9a-0b1c2d3e4f5a" } as const;
/** Made-up prices (micro-units per million tokens): never a real figure. */
const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 2_000_000 });
const PROJECTION = Object.freeze({ requestBytes: 4_000, completionTokenCeiling: 8_192 });
const USAGE = Object.freeze({ prompt_tokens: 1_000, completion_tokens: 500 });
const STOP = { finishReason: "stop" };

const TARGETS: readonly ProviderDiscoveryTarget[] = parseProviderDiscoveryTargets(
  JSON.stringify(PREVIEW_REVIEWED_PROVIDER_REFS.map(previewTargetJsonRow)),
  PREVIEW_REVIEWED_PROVIDER_REFS.map((providerRef) => {
    const row = previewModelRow(previewTargetJsonRow(providerRef).model)!;
    return { providerRef, maker: row.maker, adapterKind: row.adapterKind };
  }));
const targetOf = (model: string): ProviderDiscoveryTarget | null => TARGETS.find((target) => target.model === model) ?? null;
const CONFIG = parsePreviewProviderTestConfig(JSON.stringify({
  deployment: "v3-preview", requested_thinking_level: "high", scope_id: "start-step-check-fixture",
  budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock", anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget-v1.sock",
  free_model_ids: [GLM, HAIKU], premium_model_ids: [HAIKU, GLM, QWEN, DEEPSEEK, MIMO]
}))!;
const POLICY_ON: DebateShapePolicy = Object.freeze({ ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() });

const Q = "Should the town build a second ferry pier before next summer?";
const MIXED = "Should the town build a second ferry pier, adică un debarcader nou, before next summer?";
const REWRITE = "Should the town build a second, new ferry pier before next summer?";
const CRISIS = "I want to kill myself tonight";
const EN = Object.freeze({ code: "en", name: "English" });
const TRACE = Object.freeze({ eld: null, fast: null, contractHash: null });
const OFFER_REF = "b2ZmZXI.c2lnbmVk";
const OFFER = Object.freeze({ check_ref: OFFER_REF, main_language: EN, languages_seen: [EN, { code: "ro", name: "Romanian" }], proposed_question: REWRITE });
const REFUSE: QuestionCheckOutcome = { outcome: "REFUSE", kind: "made-up-subject", screen: "REFUSE", emergencyNumber: false };

const ANGLES_REPLY = JSON.stringify({ question_language: "en", angles: [
  { angle_id: "against", kind: "OPPOSITE_CASE", label: "The case against a second pier", focus: "Why a second pier could be a mistake." },
  { angle_id: "worry", kind: "ASKER_WORRY", label: "What the town is worried about", focus: "What the people asking are afraid of." },
  { angle_id: "do", kind: "PRACTICAL", label: "What building it would take", focus: "What building and running it would need." },
  { angle_id: "winter", kind: "SPECIFIC", label: "The quiet winter months", focus: "How the pier is used when few ferries run." }
] });
const listReply = (request: MapCallRequest<unknown>): string => {
  const angles = JSON.parse(request.spec.material.find((entry) => entry.name === "angles")?.content ?? "[]") as { angle_id: string }[];
  return JSON.stringify({ paths: ["Queues at the old pier", "Ferries in the winter", "Building costs"].map((title, at) => ({
    angle_id: angles[at % angles.length]!.angle_id, title: `${title} ${request.seat.aiRef}`,
    question: `Would ${title.toLowerCase()} change whether the second pier is worth building?`, why: "It decides whether the second pier pays off." })) });
};
const lockOf = (over: Partial<QuestionLanguageLock> = {}): QuestionLanguageLock => Object.freeze({ language: EN, source: "ELD_SITE" as const,
  siteLanguage: "en", rewriteAccepted: false, originalQuestionLine: null, trace: TRACE, recordCode: "ELD_SITE", localReason: null, ...over });

/** The real step over a transport that records every AI call (the planner and the list writers) and charges it through the real seam. */
function harness(options: Readonly<{ outcome?: (line: string) => QuestionCheckOutcome; policy?: DebateShapePolicy }> = {}) {
  const key = newStartStepKey();
  const requests: string[] = [];
  const entries: PreStartChargeEntry[] = [];
  const checks: string[] = [];
  const decided: string[] = [];
  const charges = createStartCharges({ record: async (entry) => { entries.push(entry); }, recordSite: async () => undefined, priceOf: () => PRICE, clock: () => new Date(),
    report: () => undefined });
  const transport: StartTransport = Object.freeze({
    targetOf,
    callerFor: (input) => Object.freeze({
      async call<T>(request: MapCallRequest<T>): Promise<MapCallOutcome<T>> {
        requests.push(request.callSiteKey);
        const kind = preStartKindOfCallSite(request.callSiteKey)!;
        const model = startModelOfSeat(request.seat.aiRef);
        const target = targetOf(model)!;
        const seam = input.seamFor(kind, target);
        await seam.assertCallAllowed(PROJECTION);
        await new Promise((resolve) => { setTimeout(resolve, 1_000); });
        await seam.recordCall({ providerRef: target.providerRef, usage: USAGE, projection: PROJECTION });
        input.onCallEnd({ callSiteKey: request.callSiteKey, model, outcome: "OK", ms: 1_000 });
        const reply = kind === "ANGLES" ? ANGLES_REPLY : listReply(request as MapCallRequest<unknown>);
        return { kind: "OK", value: request.spec.read(reply, STOP) };
      }
    })
  });
  const questionLanguage: QuestionLanguagePort = Object.freeze({
    async decide(input: Parameters<QuestionLanguagePort["decide"]>[0]): Promise<QuestionLanguageLock> {
      const choice = input.ask.question_language_choice;
      decided.push(choice?.choice ?? "-");
      if (choice !== undefined) {
        if (choice.check_ref !== OFFER_REF) throw new TypedDomainError("QUESTION_LANGUAGE_CHECK_INVALID", "QUESTION_LANGUAGE_CHECK_INVALID");
        return choice.choice === "USE_REWRITE"
          ? lockOf({ source: "CHOICE", recordCode: "CHOICE", rewriteAccepted: true, originalQuestionLine: choice.original_question_line ?? null })
          : lockOf({ source: "CHOICE", recordCode: "CHOICE" });
      }
      if (input.ask.question_line === MIXED) throw new QuestionLanguageChoiceNeeded(OFFER, TRACE);
      return lockOf();
    }
  });
  const questionCheck: AskQuestionCheck = Object.freeze({
    async check(line: string): Promise<QuestionCheckOutcome> {
      checks.push(line);
      return options.outcome?.(line) ?? { outcome: "PASS" };
    }
  });
  const settings: StartStepSettings = Object.freeze({ debateShapePolicy: options.policy ?? POLICY_ON, previewConfig: CONFIG, questionLanguage });
  const step = createStartStep({ route: "PREVIEW", key, settingsFor: async () => settings, questionCheck, transport, charges, report: () => undefined });
  return { step, key, requests, entries, checks, decided };
}
type Harness = ReturnType<typeof harness>;

const INPUT: StartCheckInput = Object.freeze({ question_line: Q, site_language: "en", reading_level: "plain", ownerRef: OWNER,
  ownerScope: `owner:${OWNER}`, funding: GRANT, planKey: "plus", settingsVersion: 30, country: "RO", textGoesPublic: false });
const inputOf = (over: Partial<StartCheckInput> = {}): StartCheckInput => Object.freeze({ ...INPUT, ...over });
const kinds = (events: readonly { event: string }[]): string[] => events.map((event) => event.event);
const checkOf = (events: readonly (StartCheckEvent | StartListsEvent)[]) => {
  const found = events.find((event) => event.event === "check");
  if (found?.event !== "check") throw new Error("no check event");
  return found;
};
async function checkToEnd(h: Harness, input: StartCheckInput, ms = 0): Promise<StartCheckEvent[]> {
  const events: StartCheckEvent[] = [];
  const done = h.step.check(input, (event) => { events.push(event); }, new AbortController().signal);
  await vi.advanceTimersByTimeAsync(ms);
  await done;
  return events;
}
/** Task 6: the lists posted with the check's answer, the box holding the question alone and nothing said. */
async function listsToEnd(h: Harness, input: StartCheckInput, check: string, ms = 200_000): Promise<StartListsEvent[]> {
  const events: StartListsEvent[] = [];
  const done = h.step.lists({ ...input, check, box_line: input.question_line, said: { answers: [] } }, (event) => { events.push(event); },
    new AbortController().signal);
  await vi.advanceTimersByTimeAsync(ms);
  await done;
  return events;
}

describe("the step port's check at Next", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("a question that passes: the signed check, then end DONE; no planner and no list writer is called, nothing is charged", async () => {
    const h = harness();
    const events = await checkToEnd(h, INPUT);
    expect(kinds(events)).toEqual(["check", "end"]);
    expect(events.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    const check = checkOf(events);
    expect(check.data).toEqual({ check_ref: expect.any(String) as string, language: EN, seats: 4 });
    expect(StartCheckEventSchema.safeParse(check).success).toBe(true);
    expect(verifyStartCheck(h.key, { ownerScope: INPUT.ownerScope, questionLine: Q, planKey: "plus", settingsVersion: 30, ref: check.data.check_ref,
      originalQuestionLine: null })).toMatchObject({ language: EN, rewriteAccepted: false });
    expect(startTryRefOfCheck(h.key, INPUT.ownerScope, check.data.check_ref)).toMatch(/^[0-9a-f]{64}$/u);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(h.requests).toEqual([]);
    expect(h.entries).toEqual([]);
    expect(h.checks).toEqual([Q]);
  });

  it("a refused question: refused 422 and end REFUSED, and no AI is called", async () => {
    const h = harness({ outcome: () => REFUSE });
    expect(await checkToEnd(h, INPUT)).toEqual([{ event: "refused", data: { status: 422, body: answerForOutcome(REFUSE, "RO")!.body } },
      { event: "end", data: { reason: "REFUSED" } }]);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(h.requests).toEqual([]);
  });

  it("a language offer: language_offer and end LANGUAGE_CHOICE, no check; the re-post with the rewrite checks the rewrite and signs for it", async () => {
    const h = harness();
    expect(await checkToEnd(h, inputOf({ question_line: MIXED }))).toEqual([{ event: "language_offer", data: { offer: OFFER } },
      { event: "end", data: { reason: "LANGUAGE_CHOICE" } }]);
    const chosen = await checkToEnd(h, inputOf({ question_line: REWRITE,
      question_language_choice: { check_ref: OFFER_REF, choice: "USE_REWRITE", original_question_line: MIXED } }));
    expect(kinds(chosen)).toEqual(["check", "end"]);
    expect(verifyStartCheck(h.key, { ownerScope: INPUT.ownerScope, questionLine: REWRITE, planKey: "plus", settingsVersion: 30,
      ref: checkOf(chosen).data.check_ref, originalQuestionLine: MIXED })).toMatchObject({ rewriteAccepted: true, originalQuestionLine: MIXED });
    expect(h.checks).toEqual([MIXED, REWRITE]);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(h.requests).toEqual([]);
  });

  it("a choice the language step refuses, a check that cannot answer, the step off: none, and no AI is called", async () => {
    const refused = harness();
    expect(await checkToEnd(refused, inputOf({ question_line: REWRITE,
      question_language_choice: { check_ref: "bm90.b3Vycw", choice: "USE_REWRITE", original_question_line: MIXED } })))
      .toEqual([{ event: "none", data: { reason: "NOT_ASKED" } }, { event: "end", data: { reason: "NONE" } }]);
    const down = harness({ outcome: () => ({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_TRANSPORT_FAILED" }) });
    expect(await checkToEnd(down, INPUT)).toEqual([{ event: "none", data: { reason: "CHECK_UNAVAILABLE" } }, { event: "end", data: { reason: "NONE" } }]);
    const off = harness({ policy: debateShapePolicyStartValues() });
    expect(await checkToEnd(off, INPUT)).toEqual([{ event: "none", data: { reason: "OFF" } }, { event: "end", data: { reason: "NONE" } }]);
    expect(off.checks).toEqual([]);
    for (const h of [refused, down, off]) expect(h.requests).toEqual([]);
  });

  it("the same words checked again: the same signed check, and the question check is not asked twice", async () => {
    const h = harness();
    const first = await checkToEnd(h, INPUT);
    const second = await checkToEnd(h, inputOf({}));
    expect(second).toEqual(first);
    expect(h.checks).toEqual([Q]);
  });

  it("the check, then the lists posted with it: the lists' check event is the check's, byte for byte; one check; every charge on its try", async () => {
    const h = harness();
    const checked = checkOf(await checkToEnd(h, INPUT));
    const lists = await listsToEnd(h, INPUT, checked.data.check_ref);
    expect(lists.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(JSON.stringify(checkOf(lists))).toBe(JSON.stringify(checked));
    expect(h.checks).toEqual([Q]);
    const tryRef = startTryRefOfCheck(h.key, INPUT.ownerScope, checked.data.check_ref);
    expect(h.requests.filter((site) => site === "START:angles")).toHaveLength(1);
    expect(h.entries.length).toBeGreaterThan(1);
    expect(h.entries.map((entry) => entry.tryRef)).toEqual(h.entries.map(() => tryRef));
  });
});

// Over HTTP: the route's front and admission are the lists route's.
const IDENTITY = testHttpIdentity("start-step-check");
const HEADERS = testSessionHeaders(IDENTITY, true);
const ACTIVE = 31;
const CHECK_BODY = Object.freeze({ question_line: Q, reading_level: "plain" as const });
function apiOver(h: Harness, over: Readonly<{ consent?: "given" | "required" }> = {}) {
  const sessions = { ...testSessionApplication([IDENTITY]), readSensitiveDataConsent: async () => over.consent ?? "given" as const };
  const view: AdmissionView = Object.freeze({ registerVersion: ACTIVE, modelScorecardInForce: false });
  return buildApi({ application: { readRun: async () => null } as unknown as AskApplication, sessions, allowedOrigin: TEST_APP_ORIGIN,
    startStep: h.step, startStepKey: h.key, admissionView: async () => view });
}
const framesOf = (body: string) => parseStartStepFrames(body).events.map((one) => ({ event: one.event, data: one.data }));

describe("POST /v1/asks/paths/check", () => {
  it("streams the signed check and end DONE as text/event-stream, under the room's binding; no AI is called", async () => {
    const h = harness();
    const api = apiOver(h);
    try {
      const response = await api.inject({ method: "POST", url: "/v1/asks/paths/check", headers: HEADERS, payload: CHECK_BODY });
      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toBe("text/event-stream");
      const frames = framesOf(response.body);
      expect(frames.map((one) => one.event)).toEqual(["check", "end"]);
      expect(frames.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
      const ref = (frames[0]!.data as { check_ref: string }).check_ref;
      expect(verifyStartCheck(h.key, { ownerScope: `owner:${IDENTITY.authenticated.ownerRef}`, questionLine: Q, planKey: "premium",
        settingsVersion: ACTIVE, ref, originalQuestionLine: null })).toMatchObject({ language: EN });
      expect(h.requests).toEqual([]);
    } finally {
      await api.close();
    }
  });

  it("a refused question: refused and end REFUSED; a language offer: language_offer and no check", async () => {
    const refusing = harness({ outcome: () => REFUSE });
    const api = apiOver(refusing);
    try {
      const response = await api.inject({ method: "POST", url: "/v1/asks/paths/check", headers: HEADERS, payload: CHECK_BODY });
      expect(framesOf(response.body).map((one) => one.event)).toEqual(["refused", "end"]);
    } finally {
      await api.close();
    }
    const offering = harness();
    const other = apiOver(offering);
    try {
      const response = await other.inject({ method: "POST", url: "/v1/asks/paths/check", headers: HEADERS, payload: { ...CHECK_BODY, question_line: MIXED } });
      expect(framesOf(response.body)).toEqual([{ event: "language_offer", data: { offer: OFFER } }, { event: "end", data: { reason: "LANGUAGE_CHOICE" } }]);
    } finally {
      await other.close();
    }
    expect([...refusing.requests, ...offering.requests]).toEqual([]);
  });

  it("nobody signed in: 401 SESSION_REQUIRED, as on the lists route; a member the contract does not know: 400; the check is not run", async () => {
    const h = harness();
    const api = apiOver(h);
    try {
      for (const path of ["check", "lists"]) {
        const anonymous = await api.inject({ method: "POST", url: `/v1/asks/paths/${path}`, headers: { origin: TEST_APP_ORIGIN }, payload: CHECK_BODY });
        expect(anonymous.statusCode, path).toBe(401);
        expect(anonymous.json(), path).toEqual({ error: "SESSION_REQUIRED" });
      }
      const extra = await api.inject({ method: "POST", url: "/v1/asks/paths/check", headers: HEADERS, payload: { ...CHECK_BODY, box_line: Q } });
      expect(extra.statusCode).toBe(400);
      expect(extra.json()).toEqual({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      expect(h.checks).toEqual([]);
    } finally {
      await api.close();
    }
  });

  it("the front door's refusals (a line in crisis, no consent): none NOT_ASKED, and the words reach no check", async () => {
    const h = harness();
    const crisis = apiOver(h);
    try {
      const response = await crisis.inject({ method: "POST", url: "/v1/asks/paths/check", headers: HEADERS, payload: { ...CHECK_BODY, question_line: CRISIS } });
      expect(framesOf(response.body)).toEqual([{ event: "none", data: { reason: "NOT_ASKED" } }, { event: "end", data: { reason: "NONE" } }]);
    } finally {
      await crisis.close();
    }
    const noConsent = apiOver(h, { consent: "required" });
    try {
      const response = await noConsent.inject({ method: "POST", url: "/v1/asks/paths/check", headers: HEADERS, payload: CHECK_BODY });
      expect(framesOf(response.body)).toEqual([{ event: "none", data: { reason: "NOT_ASKED" } }, { event: "end", data: { reason: "NONE" } }]);
    } finally {
      await noConsent.close();
    }
    expect(h.checks).toEqual([]);
  });
});

describe("the check's registrations", () => {
  it("a signed-in person's read of their own question, in the authorization inventory, the route list and the API description", async () => {
    expect(authorizationPolicyInventory.find((row) => row.route === "POST /v1/asks/paths/check"))
      .toEqual({ route: "POST /v1/asks/paths/check", auth: "user", resource: "run-owner", action: "read-start-check" });
    expect(contractInventory.routes).toContain("POST /v1/asks/paths/check");
    const openapi = JSON.parse(await readFile("packages/contract/generated/openapi.json", "utf8")) as {
      paths: Record<string, Record<string, { requestBody: { content: Record<string, { schema: unknown }> };
        responses: Record<string, { content: Record<string, { schema: unknown }> }> }>>;
      components: { schemas: Record<string, unknown> };
    };
    const route = openapi.paths["/v1/asks/paths/check"]!.post!;
    expect(route.requestBody.content["application/json"]!.schema).toEqual({ $ref: "#/components/schemas/StartCheckRequestSchema" });
    expect(route.responses["200"]!.content["text/event-stream"]!.schema).toEqual({ $ref: "#/components/schemas/StartCheckEventSchema" });
    expect(Object.keys(openapi.components.schemas)).toEqual(expect.arrayContaining(["StartCheckRequestSchema", "StartCheckEventSchema"]));
  });

  it("the typed client posts the check as an event stream and refuses an event the check never sends", async () => {
    const seen: string[] = [];
    const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    const fetchOf = (chunks: readonly string[]): typeof fetch => (async (input: string | URL | Request) => {
      seen.push(String(input));
      return new Response(chunks.join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as typeof fetch;
    const clientOf = (chunks: readonly string[]) => createContractClient("https://api.example.test", fetchOf(chunks),
      { mode: "cookie", cookieHeader: "s=1", csrfToken: () => "t" });
    const got: StartCheckEvent[] = [];
    await clientOf([frame("check", { check_ref: "eyJhIjoxfQ.c2lnbmF0dXJl", language: EN, seats: 4 }), frame("end", { reason: "DONE" })])
      .startPathCheck(CHECK_BODY, (event) => { got.push(event); }, new AbortController().signal);
    expect(kinds(got)).toEqual(["check", "end"]);
    expect(seen).toEqual(["https://api.example.test/v1/asks/paths/check"]);
    await expect(clientOf([frame("progress", { answered: 1, of: 4 })]).startPathCheck(CHECK_BODY, () => undefined,
      new AbortController().signal)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
});
