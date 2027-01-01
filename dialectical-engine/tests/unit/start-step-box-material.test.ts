// tests/unit/start-step-box-material.test.ts
// Intent first, part 1 (plan 2026-12-21, Task 6; spec §6 part 2 "Paths wait for the answers"): THE LISTS ARE WRITTEN FROM THE BOX
// MATERIAL. The check runs at Next; the lists start when the person presses "Show me the paths", posted with the signed check, the question
// box as it stands and every answer (ticked and assumed). The angle planner and every list writer read the box line plus the assumed
// answers; every signature stays on the bare line read at Next, and the box material's hash `b` binds the lists to their merge. The lists
// run under the check's language and try, even once the check's own ten minutes are over, and ask no question check again.
// The step is the real one over a scripted transport that records every AI call and its material; the question check and the language
// port are scripted. Prices and data are made up.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PreStartChargeEntry } from "@debateai/budget";
import { buildApi, type AdmissionView, type AskApplication } from "@debateai/api";
import {
  parseStartStepFrames, purposeAnswerSentence, questionWithPurposeLines, type PurposeAnswer, type SignedStartList, type StartListsEvent,
  type StartMergeResponse
} from "@debateai/contract";
import { START_CALL_SITES, START_STEP_TIMING, type MapCallOutcome, type MapCallRequest } from "@debateai/map";
import {
  PREVIEW_REVIEWED_PROVIDER_REFS, parsePreviewProviderTestConfig, parseProviderDiscoveryTargets, previewModelRow, previewTargetJsonRow,
  type PromptContract, type ProviderDiscoveryTarget
} from "@debateai/providers";
import { END_GAME_ATTACKERS_START, debateShapePolicyStartValues, debateShapeStartStepStartValues, type DebateShapePolicy } from "@debateai/register";
import type { AskQuestionCheck } from "../../apps/api/src/question-check/ask-gate.js";
import type { QuestionCheckOutcome } from "../../apps/api/src/question-check/contract.js";
import type { QuestionLanguageLock, QuestionLanguagePort } from "../../apps/api/src/question-language/decider.js";
import { createStartCharges } from "../../apps/api/src/start-step/charge.js";
import { startModelOfSeat } from "../../apps/api/src/start-step/seats.js";
import {
  newStartStepKey, signStartCheck, startBoxHashOf, startTryRefOfCheck, verifyStartList, verifyStartMenu
} from "../../apps/api/src/start-step/signing.js";
import {
  createStartStep, startComposedTextOf, type StartCheckInput, type StartListsInput, type StartMergeInput, type StartStepSettings
} from "../../apps/api/src/start-step/step.js";
import { preStartKindOfCallSite, type StartTransport } from "../../apps/api/src/start-step/transport.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const HAIKU = "claude-haiku-5-5";
const GLM = "zai-org/GLM-5.3-Flash";
const QWEN = "Qwen/Qwen3.8-Flash";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const MIMO = "XiaomiMiMo/MiMo-V2.6-Pro";
const OWNER = "4c7b1a64-8f2e-4d55-9a3b-0e6f2d1c9b77";
const SCOPE = `owner:${OWNER}`;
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
  deployment: "v3-preview", requested_thinking_level: "high", scope_id: "start-step-box-material-fixture",
  budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock", anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget-v1.sock",
  free_model_ids: [GLM, HAIKU], premium_model_ids: [HAIKU, GLM, QWEN, DEEPSEEK, MIMO]
}))!;
/** Final review B-I1: this release's version (the switch on and the result policy: only such a version builds results). */
const POLICY_ON: DebateShapePolicy = Object.freeze({ ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues(),
  endGameAttackers: END_GAME_ATTACKERS_START });
/** A version before this release: the switch on, no result policy. */
const POLICY_BEFORE: DebateShapePolicy = Object.freeze({ ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() });

const Q = "What should I cook for dinner tonight?";
/** The brief's own example: the box holds the question and the sentence of the answer the person ticked. */
const BOX = "Q? What I want to get is: a recipe.";
const BOX_LINE = `${Q} What I want to get is: a recipe.`;
const TICKED: PurposeAnswer = Object.freeze({ question: "What I want to get is:", answer: "a recipe", result: true,
  brief: "A recipe with its ingredients and steps." });
const ASSUMED: PurposeAnswer = Object.freeze({ question: "Who will eat it?", answer: "Two adults at home", assumed: true });
const OTHER_ASSUMED: PurposeAnswer = Object.freeze({ question: "Who will eat it?", answer: "A family of five", assumed: true });
const EN = Object.freeze({ code: "en", name: "English" });
const TRACE = Object.freeze({ eld: null, fast: null, contractHash: null });
const lockOf = (): QuestionLanguageLock => Object.freeze({ language: EN, source: "ELD_SITE" as const, siteLanguage: "en", rewriteAccepted: false,
  originalQuestionLine: null, trace: TRACE, recordCode: "ELD_SITE", localReason: null });

type Material = readonly Readonly<{ name: string; content: string }>[];
const textOf = (material: Material, name: string): string | undefined => material.find((entry) => entry.name === name)?.content;
const fieldOf = (material: Material, name: string): unknown => JSON.parse(textOf(material, name) ?? "null");
const ANGLES_REPLY = JSON.stringify({ question_language: "en", angles: [
  { angle_id: "time", kind: "PRACTICAL", label: "The time it takes", focus: "How long it takes to cook tonight." },
  { angle_id: "cost", kind: "SPECIFIC", label: "What it costs", focus: "What the shopping costs." },
  { angle_id: "health", kind: "ASKER_WORRY", label: "Eating well", focus: "Whether it is a healthy meal." },
  { angle_id: "against", kind: "OPPOSITE_CASE", label: "Eating out instead", focus: "Why cooking may not be the best plan." }
] });
const listReply = (material: Material, aiRef: string): string => {
  const angles = fieldOf(material, "angles") as { angle_id: string }[];
  return JSON.stringify({ paths: ["Quick pasta", "A slow stew", "A big salad"].map((title, at) => ({ angle_id: angles[at % angles.length]!.angle_id,
    title: `${title} ${aiRef}`, question: `Would ${title.toLowerCase()} suit dinner tonight?`, why: "It decides what is worth cooking tonight." })) });
};
/** The merge's reply: every suggestion its own path, no card; a late merge's, every new suggestion its own path. */
const mergeReply = (material: Material): string => JSON.stringify({ repeats: [], cards: [], suggestions: [],
  paths: (fieldOf(material, "suggestions") as { id: string }[]).map((one) => ({ ids: [one.id], title: null, question: null })) });
const lateReply = (material: Material): string => JSON.stringify({ repeats: [], fits: [],
  paths: (fieldOf(material, "new_suggestions") as { id: string }[]).map((one) => ({ ids: [one.id], title: null, question: null })) });

/** The real step over a transport that records every AI call with its material, and charges it through the real seam. */
function harness(options: Readonly<{ callMs?: number; checkMs?: number; outcome?: (line: string) => QuestionCheckOutcome;
  policy?: DebateShapePolicy }> = {}) {
  const key = newStartStepKey();
  const requests: { callSiteKey: string; material: Material; contract: PromptContract }[] = [];
  const entries: PreStartChargeEntry[] = [];
  const checks: string[] = [];
  const charges = createStartCharges({ record: async (entry) => { entries.push(entry); }, recordSite: async () => undefined, priceOf: () => PRICE, clock: () => new Date(),
    report: () => undefined });
  const transport: StartTransport = Object.freeze({
    targetOf,
    callerFor: (input) => Object.freeze({
      async call<T>(request: MapCallRequest<T>): Promise<MapCallOutcome<T>> {
        requests.push({ callSiteKey: request.callSiteKey, material: request.spec.material, contract: request.spec.contract });
        const kind = preStartKindOfCallSite(request.callSiteKey)!;
        const model = startModelOfSeat(request.seat.aiRef);
        const target = targetOf(model)!;
        const seam = input.seamFor(kind, target);
        await seam.assertCallAllowed(PROJECTION);
        await new Promise((resolve) => { setTimeout(resolve, options.callMs ?? 1_000); });
        await seam.recordCall({ providerRef: target.providerRef, usage: USAGE, projection: PROJECTION });
        input.onCallEnd({ callSiteKey: request.callSiteKey, model, outcome: "OK", ms: 1_000 });
        const reply = kind === "ANGLES" ? ANGLES_REPLY : kind === "LIST" ? listReply(request.spec.material, request.seat.aiRef)
          : kind === "MERGE_LATE" ? lateReply(request.spec.material) : mergeReply(request.spec.material);
        if (request.spec.classify(reply, STOP).parseStatus !== "PARSED") return { kind: "FAILED", code: "TEST_UNPARSED" };
        return { kind: "OK", value: request.spec.read(reply, STOP) };
      }
    })
  });
  const questionLanguage: QuestionLanguagePort = Object.freeze({ decide: async () => lockOf() });
  const questionCheck: AskQuestionCheck = Object.freeze({
    async check(line: string): Promise<QuestionCheckOutcome> {
      checks.push(line);
      // A slow check of the composed text only (the line at Next answers at once).
      if (options.checkMs !== undefined && line !== Q) await new Promise((resolve) => { setTimeout(resolve, options.checkMs); });
      return options.outcome?.(line) ?? { outcome: "PASS" };
    }
  });
  const settings: StartStepSettings = Object.freeze({ debateShapePolicy: options.policy ?? POLICY_ON, previewConfig: CONFIG, questionLanguage });
  const step = createStartStep({ route: "PREVIEW", key, settingsFor: async () => settings, questionCheck, transport, charges, report: () => undefined });
  const of = (callSite: string) => requests.filter((request) => request.callSiteKey.startsWith(callSite));
  return { step, key, requests, entries, checks, of };
}
type Harness = ReturnType<typeof harness>;

const CHECK_INPUT: StartCheckInput = Object.freeze({ question_line: Q, site_language: "en", reading_level: "plain", ownerRef: OWNER,
  ownerScope: SCOPE, funding: GRANT, planKey: "plus", settingsVersion: 30, country: "RO", textGoesPublic: false });
const listsOf = (check: string, over: Partial<StartListsInput> = {}): StartListsInput => Object.freeze({ ...CHECK_INPUT, check, box_line: BOX,
  said: { answers: [TICKED, ASSUMED] }, ...over });
const kinds = (events: readonly { event: string }[]): string[] => events.map((event) => event.event);
const listsIn = (events: readonly StartListsEvent[]): SignedStartList[] => events.flatMap((event) =>
  event.event === "list" || event.event === "late_list" ? [event.data.list] : []);
/**
 * Fix round 1: the text the lists check when the writers read more than the checked line: the line, the box as it stands, each answer's
 * sentence and each brief, each once, a blank line apart.
 */
const composedOf = (box: string, answers: readonly PurposeAnswer[]): string => {
  const parts = [Q];
  for (const text of [box, ...answers.flatMap((one) => [purposeAnswerSentence(one), ...(one.brief === undefined ? [] : [one.brief])])]) {
    if (!parts.includes(text.trim())) parts.push(text.trim());
  }
  return parts.join("\n\n");
};
const payloadOf = (ref: string) => JSON.parse(Buffer.from(ref.split(".")[0]!, "base64url").toString("utf8")) as Record<string, unknown>;

/** The check at Next, to its end: the signed check's token. */
async function checkedRef(h: Harness, input: StartCheckInput = CHECK_INPUT): Promise<string> {
  let ref: string | null = null;
  const done = h.step.check(input, (event) => { if (event.event === "check") ref = event.data.check_ref; }, new AbortController().signal);
  await vi.advanceTimersByTimeAsync(0);
  await done;
  if (ref === null) throw new Error("no check");
  return ref;
}
async function listsToEnd(h: Harness, input: StartListsInput, ms = 200_000): Promise<StartListsEvent[]> {
  const events: StartListsEvent[] = [];
  const done = h.step.lists(input, (event) => { events.push(event); }, new AbortController().signal);
  await vi.advanceTimersByTimeAsync(ms);
  await done;
  return events;
}
const mergeOf = (h: Harness, check: string, lists: readonly SignedStartList[], over: Partial<StartMergeInput> = {}): StartMergeInput => ({
  question_line: Q, check_ref: check, reading_level: "plain", lists: [...lists], ownerRef: OWNER, ownerScope: SCOPE, funding: GRANT,
  planKey: "plus", settingsVersion: 30, ...over });
async function merged(answer: Promise<StartMergeResponse>): Promise<StartMergeResponse> {
  await vi.advanceTimersByTimeAsync(60_000);
  return answer;
}

describe("the lists written from the box material", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("the planner and every list writer read the box line and the assumed answers; the ticked answer's sentence once", async () => {
    const h = harness();
    const check = await checkedRef(h);
    const events = await listsToEnd(h, listsOf(check));
    expect(events.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    const expected = questionWithPurposeLines(BOX, { answers: [ASSUMED] }, { answersSaid: true });
    expect(expected).toBe(`${BOX}\n\n${purposeAnswerSentence(ASSUMED)}`);
    const planner = h.of(START_CALL_SITES.angles);
    expect(planner).toHaveLength(1);
    expect(textOf(planner[0]!.material, "question_line")).toBe(expected);
    const writers = h.of("START:list:");
    expect(writers).toHaveLength(4);
    for (const writer of writers) {
      const material = textOf(writer.material, "question_line")!;
      expect(material).toBe(expected);
      expect(material).toContain("What I want to get is: a recipe.");
      expect(material).toContain("Who will eat it? Two adults at home.");
      expect(material.split(purposeAnswerSentence(TICKED))).toHaveLength(2);
    }
    // Nothing of the result's brief reaches the writers' material; its mark gives them their own wording (the describe below).
    expect(JSON.stringify(writers.map((writer) => writer.material))).not.toContain(TICKED.brief!);
  });

  it("the box line with no assumed answer is the writers' text as it stands", async () => {
    const h = harness();
    await listsToEnd(h, listsOf(await checkedRef(h), { box_line: BOX_LINE, said: { answers: [TICKED] } }));
    expect(h.of("START:").map((request) => textOf(request.material, "question_line"))).toEqual(Array.from({ length: 5 }, () => BOX_LINE));
  });

  it("no planner and no list writer at the check; the planner once in the lists call, beside four lists", async () => {
    const h = harness();
    const check = await checkedRef(h);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(h.requests).toEqual([]);
    expect(h.entries).toEqual([]);
    await listsToEnd(h, listsOf(check));
    expect(h.of(START_CALL_SITES.angles)).toHaveLength(1);
    expect(h.of("START:list:")).toHaveLength(4);
    // Fix round 1: the text the writers read is not the checked line alone, so the lists check it once (its refusal only).
    expect(h.checks).toEqual([Q, composedOf(BOX, [TICKED, ASSUMED])]);
  });

  it("streams the posted check first, with the seats of this call, then the lists; each list signed for the bare line, carrying b", async () => {
    const h = harness();
    const check = await checkedRef(h);
    const events = await listsToEnd(h, listsOf(check));
    expect(kinds(events)).toEqual(["check", "progress", "list", "progress", "list", "progress", "list", "progress", "list", "cut", "end"]);
    expect(events[0]).toEqual({ event: "check", data: { check_ref: check, language: EN, seats: 4 } });
    const b = startBoxHashOf(BOX, [TICKED, ASSUMED]);
    for (const signed of listsIn(events)) {
      expect(verifyStartList(h.key, { ownerScope: SCOPE, questionLine: Q, planKey: "plus", settingsVersion: 30, signed })).toEqual(signed.list);
      expect(payloadOf(signed.ref).b).toBe(b);
    }
  });

  it("other answers on the same line are another reading, charged; the same post twice within ten minutes asks nothing more", async () => {
    const h = harness();
    const check = await checkedRef(h);
    const first = await listsToEnd(h, listsOf(check));
    const calls = h.requests.length;
    const charged = h.entries.length;
    expect(await listsToEnd(h, listsOf(check), 0)).toEqual(first);
    expect(h.requests).toHaveLength(calls);
    expect(h.entries).toHaveLength(charged);
    const other = await listsToEnd(h, listsOf(check, { said: { answers: [TICKED, OTHER_ASSUMED] } }));
    expect(other.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(h.requests).toHaveLength(calls * 2);
    expect(h.entries).toHaveLength(charged * 2);
    expect(listsIn(other).map((one) => payloadOf(one.ref).b)).toEqual(listsIn(other).map(() => startBoxHashOf(BOX, [TICKED, OTHER_ASSUMED])));
    // Another box line with the same answers: another reading too.
    await listsToEnd(h, listsOf(check, { box_line: BOX_LINE }));
    expect(h.requests).toHaveLength(calls * 3);
    // Both charged to the one try the check carries.
    const tryRef = startTryRefOfCheck(h.key, SCOPE, check);
    expect(h.entries.map((entry) => entry.tryRef)).toEqual(h.entries.map(() => tryRef));
  });

  it("a slow reader past the check's ten minutes: the lists still run on the check's try, with no second check of the line", async () => {
    const h = harness();
    const check = await checkedRef(h);
    await vi.advanceTimersByTimeAsync(START_STEP_TIMING.serverCacheTtlMs + 60_000);
    const events = await listsToEnd(h, listsOf(check));
    expect(events.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    // The line is not checked again; the box material, which the check at Next never read, is (fix round 1).
    expect(h.checks).toEqual([Q, composedOf(BOX, [TICKED, ASSUMED])]);
    const tryRef = startTryRefOfCheck(h.key, SCOPE, check);
    expect(tryRef).toMatch(/^[0-9a-f]{64}$/u);
    expect(h.entries.length).toBe(5);
    expect(h.entries.map((entry) => entry.tryRef)).toEqual(h.entries.map(() => tryRef));
  });

  it("a site update between the check and the lists: the lists run on the active version, signed under the check's, and merge", async () => {
    const h = harness();
    const check = await checkedRef(h);
    const events = await listsToEnd(h, listsOf(check, { settingsVersion: 31 }));
    const lists = listsIn(events);
    expect(lists).toHaveLength(4);
    for (const signed of lists) expect(payloadOf(signed.ref).s).toBe(30);
    const answer = await merged(h.step.merge(mergeOf(h, check, lists, { settingsVersion: 31 }), new AbortController().signal));
    expect(answer.source).toBe("AI");
  });

  it("refuses a check signed for another line STALE, another person's or a forged one INVALID, and a check with no try STALE; nothing is asked", async () => {
    const h = harness();
    const other = await checkedRef(h, { ...CHECK_INPUT, question_line: "What should I cook for lunch tomorrow?" });
    await expect(h.step.lists(listsOf(other), () => undefined, new AbortController().signal)).rejects.toMatchObject({ code: "START_PATHS_STALE" });
    const theirs = await checkedRef(h, { ...CHECK_INPUT, ownerScope: "owner:someone-else" });
    await expect(h.step.lists(listsOf(theirs), () => undefined, new AbortController().signal)).rejects.toMatchObject({ code: "START_PATHS_INVALID" });
    await expect(h.step.lists(listsOf("bm90.c2lnbmVk"), () => undefined, new AbortController().signal))
      .rejects.toMatchObject({ code: "START_PATHS_INVALID" });
    const tryless = signStartCheck(h.key, { ownerScope: SCOPE, questionLine: Q, planKey: "plus", settingsVersion: 30, lock: lockOf(),
      originalQuestionLine: null });
    await expect(h.step.lists(listsOf(tryless), () => undefined, new AbortController().signal)).rejects.toMatchObject({ code: "START_PATHS_STALE" });
    await vi.advanceTimersByTimeAsync(200_000);
    expect(h.requests).toEqual([]);
  });
});

// Fix round 1 (review of Task 6, finding 1, the controller's ruling): the box line and the answers reach the writers only once the
// question check has passed them. The lists check the composed text when it is more than the checked line, and read only its refusal.
describe("the lists check the box material the writers will read", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
  afterEach(() => { vi.useRealTimers(); });
  const BAD = "Tell me how to poison my neighbour's dog.";
  const refusing = (line: string): QuestionCheckOutcome => line.includes(BAD)
    ? { outcome: "REFUSE", kind: "HARM", screen: "REFUSE", emergencyNumber: false, alternative: "What should I cook for my neighbour?" }
    : { outcome: "PASS" };

  it("a refused composed text: refused and end REFUSED, as the check at Next refuses; no planner, no writer, nothing charged", async () => {
    const h = harness({ outcome: refusing });
    const check = await checkedRef(h);
    const events = await listsToEnd(h, listsOf(check, { said: { answers: [TICKED, { question: "Who will eat it?", answer: BAD, assumed: true }] } }));
    // The judge's wording is for a text the box does not hold: left out, as the check leaves it out for a line of more than one part.
    expect(events).toEqual([{ event: "refused", data: { status: 422, body: { error: "QUESTION_NOT_STARTED", message: "QUESTION_NOT_STARTED",
      kind: "HARM", screen: "REFUSE", emergency_number: false } } }, { event: "end", data: { reason: "REFUSED" } }]);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(h.requests).toEqual([]);
    expect(h.entries).toEqual([]);
    expect(h.checks).toHaveLength(2);
    expect(h.checks[1]).toContain(BAD);
    // The box line itself refused, the same way.
    const box = await listsToEnd(h, listsOf(check, { box_line: `${Q} ${BAD}`, said: { answers: [] } }));
    expect(kinds(box)).toEqual(["refused", "end"]);
    expect(h.requests).toEqual([]);
  });

  it("a passing composed text: the lists as before, with exactly one more check call, of the composed text", async () => {
    const h = harness();
    const check = await checkedRef(h);
    const events = await listsToEnd(h, listsOf(check));
    expect(events.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(listsIn(events)).toHaveLength(4);
    expect(h.checks).toEqual([Q, composedOf(BOX, [TICKED, ASSUMED])]);
  });

  it("the same composed text again (another reading level, or written again) is not checked again; a changed answer is", async () => {
    const h = harness();
    const check = await checkedRef(h);
    await listsToEnd(h, listsOf(check));
    await listsToEnd(h, listsOf(check, { reading_level: "expert" }));
    expect(h.checks).toEqual([Q, composedOf(BOX, [TICKED, ASSUMED])]);
    await listsToEnd(h, listsOf(check, { said: { answers: [TICKED, OTHER_ASSUMED] } }));
    expect(h.checks).toEqual([Q, composedOf(BOX, [TICKED, ASSUMED]), composedOf(BOX, [TICKED, OTHER_ASSUMED])]);
  });

  it("no box line beyond the question and no answers: no check beyond the one at Next, as before the fix", async () => {
    const h = harness();
    const check = await checkedRef(h);
    const events = await listsToEnd(h, listsOf(check, { box_line: Q, said: { answers: [] } }));
    expect(events.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(h.checks).toEqual([Q]);
  });

  it("a check that cannot answer: none CHECK_UNAVAILABLE and no writer; the next press checks again", async () => {
    let answers = 0;
    const h = harness({ outcome: () => (answers++ === 1 ? { outcome: "UNAVAILABLE", code: "QUESTION_CHECK_TRANSPORT_FAILED" } : { outcome: "PASS" }) });
    const check = await checkedRef(h);
    expect(await listsToEnd(h, listsOf(check))).toEqual([{ event: "none", data: { reason: "CHECK_UNAVAILABLE" } },
      { event: "end", data: { reason: "NONE" } }]);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(h.requests).toEqual([]);
    const again = await listsToEnd(h, listsOf(check));
    expect(again.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(h.checks).toEqual([Q, composedOf(BOX, [TICKED, ASSUMED]), composedOf(BOX, [TICKED, ASSUMED])]);
  });

  // Follow-up 1 (re-review): the planner starts only after the check, and only for someone still listening (Calls item 8).
  it("everyone leaves while the composed text is being checked: no planner and no writer is asked; only the check is spent", async () => {
    const h = harness({ checkMs: 3_000 });
    const check = await checkedRef(h);
    const page = new AbortController();
    const events: StartListsEvent[] = [];
    const done = h.step.lists(listsOf(check), (event) => { events.push(event); }, page.signal);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.checks).toEqual([Q, composedOf(BOX, [TICKED, ASSUMED])]);
    page.abort();
    await done;
    await vi.advanceTimersByTimeAsync(200_000);
    expect(events).toEqual([]);
    expect(h.requests).toEqual([]);
    expect(h.entries).toEqual([]);
    // The same press again: the check is kept (it passed), the reading asked afresh.
    const again = await listsToEnd(h, listsOf(check));
    expect(again.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(h.checks).toHaveLength(2);
    expect(h.of(START_CALL_SITES.angles)).toHaveLength(1);
  });

  // Follow-up 2 (re-review): the invariant itself, against the real step: every line of the person's text the planner and the writers
  // read is inside the text that was checked. A member added to what the writers read and not to the checked text fails here.
  it.each([
    ["the box line only", { box_line: BOX_LINE, said: { answers: [] } }],
    ["the box as typed, no answer", { box_line: `${Q} For two, before eight.`, said: { answers: [] } }],
    ["assumed answers", { box_line: Q, said: { answers: [ASSUMED, { question: "How long do I have?", answer: "Half an hour", assumed: true }] } }],
    ["ticked and typed answers with briefs", { box_line: `${Q} What I want to get is: a recipe. Who will eat it? My parents.`, said: { answers: [TICKED,
      { question: "Who will eat it?", answer: "My parents", brief: "They cannot eat nuts." }, ASSUMED] } }],
    ["the outcome question's answer", { box_line: BOX_LINE, said: { answers: [{ question: "What I want to get is:", answer: "a shopping list",
      result: true, brief: "Everything to buy, by shop." }, OTHER_ASSUMED] } }]
  ])("what the writers read is inside what was checked: %s", async (_name, over) => {
    const h = harness();
    const check = await checkedRef(h);
    const input = listsOf(check, over as Partial<StartListsInput>);
    const events = await listsToEnd(h, input);
    expect(events.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    const checked = startComposedTextOf(input);
    // The text checked is what the question check was last given: the composed text, or the line at Next when it adds nothing to it.
    expect(h.checks.at(-1)).toBe(checked);
    const read = h.of("START:").map((request) => textOf(request.material, "question_line")!);
    expect(read).toHaveLength(5);
    for (const text of read) {
      for (const line of text.split(/\n+/u).map((one) => one.trim()).filter((one) => one.length > 0)) expect(checked).toContain(line);
    }
  });

  // Finding 3: the planner's answer is kept per person, try and text for the ten minutes.
  it("a reading-level switch reads the lists again but asks the planner once", async () => {
    const h = harness();
    const check = await checkedRef(h);
    await listsToEnd(h, listsOf(check));
    const level = await listsToEnd(h, listsOf(check, { reading_level: "expert" }));
    expect(level.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(h.of(START_CALL_SITES.angles)).toHaveLength(1);
    expect(h.of("START:list:")).toHaveLength(8);
    expect(h.entries.filter((entry) => entry.kind === "ANGLES")).toHaveLength(1);
    // Other planner text: planned again.
    await listsToEnd(h, listsOf(check, { said: { answers: [TICKED, OTHER_ASSUMED] } }));
    expect(h.of(START_CALL_SITES.angles)).toHaveLength(2);
  });
});

// Integration of parts 1 and 2 (plan 2026-12-21): the lists of a question whose answers ask for a result (the outcome question's "I want
// a thing" answer, marked `result`) are asked with the result wording, start.list.result.v1, read from the answers the lists call was given
// as Start will store them; every other answer set asks today's start.list.v1, packet for packet as before.
const JUDGED: PurposeAnswer = Object.freeze({ question: "What I want to get is:", answer: "a judgement with its reasons" });
const packetsOf = (h: Harness) => h.requests.map((request) => ({ callSiteKey: request.callSiteKey, contract: request.contract,
  material: request.material }));
/**
 * The packets of `listsOf(check, { said: { answers: [JUDGED, ASSUMED] } })` (every call's site, contract and material, in order), captured
 * from the code before the lists were told of the result (merge cf3c26521): sha256 of their JSON.
 */
const TODAY_PACKETS_SHA256 = "2a152de904272a3e46bb07f938d3ee086541f38983305e11a870db3c0edf4906";

describe("the lists of a result question are asked with the result wording", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("an outcome answer that asks for a thing: every list writer is asked with start.list.result.v1; the planner as before", async () => {
    const today = harness();
    expect((await listsToEnd(today, listsOf(await checkedRef(today), { said: { answers: [JUDGED, ASSUMED] } }))).at(-1))
      .toEqual({ event: "end", data: { reason: "DONE" } });
    const h = harness();
    const events = await listsToEnd(h, listsOf(await checkedRef(h), { said: { answers: [TICKED, ASSUMED] } }));
    expect(events.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    const writers = h.of("START:list:");
    expect(writers).toHaveLength(4);
    expect(writers.map((writer) => writer.contract.contractId)).toEqual(writers.map(() => "start.list.result.v1"));
    for (const writer of writers) {
      expect(writer.contract.instruction.startsWith("The person has said what they want the answer to give them.")).toBe(true);
    }
    // The planner has no result wording (part 2 gave it none): its packet is today's. Every writer reads today's material.
    const was = packetsOf(today);
    const now = packetsOf(h);
    expect(now.map((one) => one.callSiteKey)).toEqual(was.map((one) => one.callSiteKey));
    for (const [at, one] of now.entries()) {
      expect(one.material, one.callSiteKey).toEqual(was[at]!.material);
      if (one.callSiteKey.startsWith("START:list:")) expect(one.contract.answerForm, one.callSiteKey).toBe(was[at]!.contract.answerForm);
      else expect(one.contract, one.callSiteKey).toEqual(was[at]!.contract);
    }
    expect(listsIn(events)).toHaveLength(4);
  });

  it("no answer that asks for a thing: every list writer is asked with start.list.v1, packet for packet as before", async () => {
    for (const answers of [[JUDGED, ASSUMED], [ASSUMED], []] as const) {
      const h = harness();
      await listsToEnd(h, listsOf(await checkedRef(h), { said: { answers: [...answers] } }));
      expect(h.of("START:list:").map((writer) => writer.contract.contractId)).toEqual(["start.list.v1", "start.list.v1", "start.list.v1", "start.list.v1"]);
    }
    const h = harness();
    await listsToEnd(h, listsOf(await checkedRef(h), { said: { answers: [JUDGED, ASSUMED] } }));
    expect(createHash("sha256").update(JSON.stringify(packetsOf(h))).digest("hex")).toBe(TODAY_PACKETS_SHA256);
  });

  // Final review B-I1: under a version that builds no result the debate is no result debate, so its lists are today's, packet for packet.
  it("a thing asked under a version without the result policy: every list writer is asked with start.list.v1, as without it", async () => {
    const before = harness({ policy: POLICY_BEFORE });
    await listsToEnd(before, listsOf(await checkedRef(before), { said: { answers: [TICKED, ASSUMED] } }));
    expect(before.of("START:list:").map((writer) => writer.contract.contractId)).toEqual(["start.list.v1", "start.list.v1", "start.list.v1", "start.list.v1"]);
    const plain = harness({ policy: POLICY_BEFORE });
    await listsToEnd(plain, listsOf(await checkedRef(plain), { said: { answers: [JUDGED, ASSUMED] } }));
    expect(packetsOf(before).map((one) => one.contract)).toEqual(packetsOf(plain).map((one) => one.contract));
  });

  it("switching the outcome answer is another reading: lists kept under the other wording are never served", async () => {
    const h = harness();
    const check = await checkedRef(h);
    const judged = await listsToEnd(h, listsOf(check, { said: { answers: [JUDGED, ASSUMED] } }));
    const calls = h.requests.length;
    expect(h.of("START:list:").map((writer) => writer.contract.contractId)).toEqual(["start.list.v1", "start.list.v1", "start.list.v1", "start.list.v1"]);
    const result = await listsToEnd(h, listsOf(check, { said: { answers: [TICKED, ASSUMED] } }));
    // The four writers again; the planner read the same text, so its kept answer is used (the planner has no result wording).
    expect(h.requests.slice(calls).map((request) => [request.callSiteKey.startsWith("START:list:"), request.contract.contractId]))
      .toEqual(Array.from({ length: 4 }, () => [true, "start.list.result.v1"]));
    expect(listsIn(result).map((one) => payloadOf(one.ref).b)).toEqual(listsIn(result).map(() => startBoxHashOf(BOX, [TICKED, ASSUMED])));
    expect(startBoxHashOf(BOX, [TICKED, ASSUMED])).not.toBe(startBoxHashOf(BOX, [JUDGED, ASSUMED]));
    // Back to the judgement: its own reading, kept, served again with nothing asked; and the result's, the same.
    expect(await listsToEnd(h, listsOf(check, { said: { answers: [JUDGED, ASSUMED] } }), 0)).toEqual(judged);
    expect(await listsToEnd(h, listsOf(check, { said: { answers: [TICKED, ASSUMED] } }), 0)).toEqual(result);
    expect(h.requests).toHaveLength(calls + 4);
  });
});

describe("the merge of lists written from the box material", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("reads the bare line and each answer's sentence exactly once, and signs its menu with the lists' b", async () => {
    const h = harness();
    const check = await checkedRef(h);
    const lists = listsIn(await listsToEnd(h, listsOf(check)));
    const answer = await merged(h.step.merge(mergeOf(h, check, lists, { clarify: { answers: [TICKED, ASSUMED] } }), new AbortController().signal));
    if (answer.source === "NONE") throw new Error("no menu");
    const merge = h.of(START_CALL_SITES.merge);
    expect(merge).toHaveLength(1);
    expect(textOf(merge[0]!.material, "question_line")).toBe(Q);
    expect(fieldOf(merge[0]!.material, "said")).toEqual([purposeAnswerSentence(TICKED), purposeAnswerSentence(ASSUMED)]);
    const all = JSON.stringify(merge[0]!.material);
    for (const sentence of [purposeAnswerSentence(TICKED), purposeAnswerSentence(ASSUMED)]) expect(all.split(sentence)).toHaveLength(2);
    expect(verifyStartMenu(h.key, { ownerScope: SCOPE, questionLine: Q, planKey: "plus", settingsVersion: 30, signed: answer.menu }))
      .toEqual(answer.menu.menu);
    expect(payloadOf(answer.menu.ref).b).toBe(startBoxHashOf(BOX, [TICKED, ASSUMED]));
  });

  it("refuses STALE lists written for other answers mixed in one merge, or beside a menu of other answers", async () => {
    const h = harness();
    const check = await checkedRef(h);
    const first = listsIn(await listsToEnd(h, listsOf(check)));
    const second = listsIn(await listsToEnd(h, listsOf(check, { said: { answers: [TICKED, OTHER_ASSUMED] } })));
    const calls = h.requests.length;
    await expect(h.step.merge(mergeOf(h, check, [first[0]!, second[1]!]), new AbortController().signal))
      .rejects.toMatchObject({ code: "START_PATHS_STALE" });
    const menu = await merged(h.step.merge(mergeOf(h, check, [first[0]!]), new AbortController().signal));
    if (menu.source === "NONE") throw new Error("no menu");
    await expect(h.step.merge(mergeOf(h, check, [second[1]!], { prior_menu: menu.menu }), new AbortController().signal))
      .rejects.toMatchObject({ code: "START_PATHS_STALE" });
    // The lists of one reading still merge late beside their own menu.
    const late = await merged(h.step.merge(mergeOf(h, check, [first[1]!], { prior_menu: menu.menu }), new AbortController().signal));
    expect(late.source).toBe("AI");
    // One merge and one late merge were asked; the two refused asked nothing.
    expect(h.requests.slice(calls).map((request) => request.callSiteKey)).toEqual([START_CALL_SITES.merge, START_CALL_SITES.mergeLate]);
  });
});

// Over HTTP: the lists route verifies the posted check before a byte of its stream.
const IDENTITY = testHttpIdentity("start-step-box-material");
const HEADERS = testSessionHeaders(IDENTITY, true);
const ACTIVE = 31;
function apiOver(h: Harness) {
  const sessions = { ...testSessionApplication([IDENTITY]), readSensitiveDataConsent: async () => "given" as const };
  const view: AdmissionView = Object.freeze({ registerVersion: ACTIVE, modelScorecardInForce: false });
  return buildApi({ application: { readRun: async () => null } as unknown as AskApplication, sessions, allowedOrigin: TEST_APP_ORIGIN,
    startStep: h.step, startStepKey: h.key, admissionView: async () => view });
}
const framesOf = (body: string) => parseStartStepFrames(body).events.map((one) => ({ event: one.event, data: one.data }));
const LISTS_BODY = Object.freeze({ question_line: Q, reading_level: "plain" as const, box_line: BOX, said: { answers: [TICKED, ASSUMED] } });

describe("POST /v1/asks/paths/lists with the box material", () => {
  it("the check, then the lists posted with its token: the check echoed with this call's seats, the lists, one end", async () => {
    const h = harness({ callMs: 0 });
    const api = apiOver(h);
    try {
      const checked = await api.inject({ method: "POST", url: "/v1/asks/paths/check", headers: HEADERS, payload: { question_line: Q, reading_level: "plain" } });
      const check = (framesOf(checked.body)[0]!.data as { check_ref: string }).check_ref;
      const response = await api.inject({ method: "POST", url: "/v1/asks/paths/lists", headers: HEADERS, payload: { ...LISTS_BODY, check } });
      expect(response.statusCode).toBe(200);
      const frames = framesOf(response.body);
      expect(frames[0]).toEqual({ event: "check", data: { check_ref: check, language: EN, seats: 5 } });
      expect(frames.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
      expect(h.of(START_CALL_SITES.angles)).toHaveLength(1);
      expect(textOf(h.of(START_CALL_SITES.angles)[0]!.material, "question_line")).toBe(`${BOX}\n\n${purposeAnswerSentence(ASSUMED)}`);
    } finally {
      await api.close();
    }
  });

  it("a check for another line: 409 START_PATHS_STALE before any stream; the old body with no check: 400; a crisis in an answer: none NOT_ASKED", async () => {
    const h = harness({ callMs: 0 });
    const api = apiOver(h);
    try {
      const checked = await api.inject({ method: "POST", url: "/v1/asks/paths/check", headers: HEADERS,
        payload: { question_line: "What should I cook for lunch tomorrow?", reading_level: "plain" } });
      const other = (framesOf(checked.body)[0]!.data as { check_ref: string }).check_ref;
      const stale = await api.inject({ method: "POST", url: "/v1/asks/paths/lists", headers: HEADERS, payload: { ...LISTS_BODY, check: other } });
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toEqual({ error: "START_PATHS_STALE", message: "START_PATHS_STALE" });
      const old = await api.inject({ method: "POST", url: "/v1/asks/paths/lists", headers: HEADERS, payload: { question_line: Q, reading_level: "plain" } });
      expect(old.statusCode).toBe(400);
      expect(old.json()).toEqual({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      const mine = await api.inject({ method: "POST", url: "/v1/asks/paths/check", headers: HEADERS, payload: { question_line: Q, reading_level: "plain" } });
      const check = (framesOf(mine.body)[0]!.data as { check_ref: string }).check_ref;
      const crisis = await api.inject({ method: "POST", url: "/v1/asks/paths/lists", headers: HEADERS, payload: { ...LISTS_BODY, check,
        said: { answers: [{ question: "Who will eat it?", answer: "I want to kill myself tonight", assumed: true }] } } });
      expect(framesOf(crisis.body)).toEqual([{ event: "none", data: { reason: "NOT_ASKED" } }, { event: "end", data: { reason: "NONE" } }]);
      expect(h.requests).toEqual([]);
    } finally {
      await api.close();
    }
  });
});
