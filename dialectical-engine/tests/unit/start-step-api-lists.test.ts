// tests/unit/start-step-api-lists.test.ts
// V4 start step, Task 28 (spec 2026-11-03 §4.1; items ask-f7, ask-f9, read-f13; owner answers Q2 and Q8 of 4 Nov): THE STEP PORT AT NEXT.
// Intent first (plan 2026-12-21, Tasks 5 and 6): at Next the check call runs the question check and the language decision; the lists are
// posted with the signed check, start the angle planner, and stream (the check, progress, list, cut, late_list) to one end. The same
// post from the same person, within ten minutes, gets the same reading back with no call and no charge (joined while it still runs), a
// reload included; a reading that answered nothing is not kept. Fake timers, a scripted transport whose replies are TEXT read by each call's own spec, the real per-person charge seam
// over a recording writer, a scripted question check and language port. Prices and data are made up.
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LanguageCheckSpendEntry, PreStartChargeEntry } from "@debateai/budget";
import { startListNosOfMenu, type StartCheckEvent, type StartListsEvent, type StartMenu } from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import { START_CALL_SITES, START_STEP_TIMING, type MapCallOutcome, type MapCallRequest } from "@debateai/map";
import {
  PREVIEW_REVIEWED_PROVIDER_REFS, parsePreviewProviderTestConfig, parseProviderDiscoveryTargets, previewModelRow, previewTargetJsonRow,
  type PreviewProviderTestConfig, type ProviderDiscoveryTarget
} from "@debateai/providers";
import { debateShapePolicyStartValues, debateShapeStartStepStartValues, type DebateShapePolicy } from "@debateai/register";
import { answerForOutcome, withoutAlternative, type AskQuestionCheck } from "../../apps/api/src/question-check/ask-gate.js";
import type { QuestionCheckOutcome } from "../../apps/api/src/question-check/contract.js";
import { QuestionLanguageChoiceNeeded, type QuestionLanguageLock, type QuestionLanguagePort } from "../../apps/api/src/question-language/decider.js";
import { createStartCharges } from "../../apps/api/src/start-step/charge.js";
import { createStartGates } from "../../apps/api/src/start-step/gates.js";
import { startModelOfSeat } from "../../apps/api/src/start-step/seats.js";
import {
  newStartStepKey, newStartTryRef, signStartCheck, startBoxHashOf, startBoxHashOfRef, startCheckJudgedAsPublicText, startTryRefOfCheck, verifyStartCheck, verifyStartList,
  type StartStepKey
} from "../../apps/api/src/start-step/signing.js";
import {
  START_LISTS_REUSE, createStartStep, startStepRouteOf, type StartCheckInput, type StartListsInput, type StartKeeper, type StartListsKept, type StartListsSoFar,
  type StartStepSettings
} from "../../apps/api/src/start-step/step.js";
import { START_STEP_CALL_BOUNDS, preStartKindOfCallSite, type StartTransport } from "../../apps/api/src/start-step/transport.js";

const HAIKU = "claude-haiku-5-5";
const GLM = "zai-org/GLM-5.3-Flash";
const QWEN = "Qwen/Qwen3.8-Flash";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const MIMO = "XiaomiMiMo/MiMo-V2.6-Pro";
const OWNER = "4c7b1a64-8f2e-4d55-9a3b-0e6f2d1c9b77";
const OTHER_OWNER = "9d1e2f3a-4b5c-4d6e-8f70-1a2b3c4d5e6f";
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
const configOf = (free: readonly string[], premium: readonly string[]): PreviewProviderTestConfig => parsePreviewProviderTestConfig(JSON.stringify({
  deployment: "v3-preview", requested_thinking_level: "high", scope_id: "start-step-lists-fixture",
  budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock",
  ...([...free, ...premium].includes(HAIKU) ? { anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget-v1.sock" } : {}),
  free_model_ids: free, premium_model_ids: premium
}))!;
/** The test site's five reviewed models; Free's line-up has Haiku and GLM. */
const CONFIG = configOf([GLM, HAIKU], [HAIKU, GLM, QWEN, DEEPSEEK, MIMO]);
const CONFIG_NO_HAIKU = configOf([GLM, QWEN], [GLM, QWEN, DEEPSEEK, MIMO]);
/** The row in force with the step switched on: Plus has four list writers (mapAIs), Premium five. */
const POLICY_ON: DebateShapePolicy = Object.freeze({ ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() });
const POLICY_OFF: DebateShapePolicy = debateShapePolicyStartValues();

const Q = "Should the town build a second ferry pier before next summer?";
const MIXED = "Should the town build a second ferry pier, adică un debarcader nou, before next summer?";
const REWRITE = "Should the town build a second, new ferry pier before next summer?";
const EN = Object.freeze({ code: "en", name: "English" });
const TRACE = Object.freeze({ eld: null, fast: null, contractHash: null });
const OFFER_REF = "b2ZmZXI.c2lnbmVk";
const OFFER = Object.freeze({ check_ref: OFFER_REF, main_language: EN, languages_seen: [EN, { code: "ro", name: "Romanian" }], proposed_question: REWRITE });

const ANGLES_REPLY = JSON.stringify({ question_language: "en", angles: [
  { angle_id: "against", kind: "OPPOSITE_CASE", label: "The case against a second pier", focus: "Why a second pier could be a mistake." },
  { angle_id: "worry", kind: "ASKER_WORRY", label: "What the town is worried about", focus: "What the people asking are afraid of." },
  { angle_id: "do", kind: "PRACTICAL", label: "What building it would take", focus: "What building and running it would need." },
  { angle_id: "winter", kind: "SPECIFIC", label: "The quiet winter months", focus: "How the pier is used when few ferries run." }
] });
const TITLES = ["Queues at the old pier", "Ferries in the winter", "Building costs"];
const listReply = (request: MapCallRequest<unknown>): string => {
  const angles = JSON.parse(request.spec.material.find((entry) => entry.name === "angles")?.content ?? "[]") as { angle_id: string }[];
  return JSON.stringify({ paths: TITLES.map((title, at) => ({ angle_id: angles[at % angles.length]!.angle_id, title: `${title} ${request.seat.aiRef}`,
    question: `Would ${title.toLowerCase()} change whether the second pier is worth building?`, why: "It decides whether the second pier pays off for the town." })) });
};

const mergeReply = (request: MapCallRequest<unknown>): string => JSON.stringify({ repeats: [], cards: [], suggestions: [],
  paths: (JSON.parse(request.spec.material.find((entry) => entry.name === "suggestions")!.content) as { id: string }[])
    .map(({ id }) => ({ ids: [id], title: null, question: null })) });

const lockOf = (over: Partial<QuestionLanguageLock> = {}): QuestionLanguageLock => Object.freeze({ language: EN, source: "ELD_SITE" as const,
  siteLanguage: "en", rewriteAccepted: false, originalQuestionLine: null, trace: TRACE, recordCode: "ELD_SITE", localReason: null, ...over });

type Harness = ReturnType<typeof harness>;
/** The gates of a pass, open unless `count` says a vendor's calls did not reach it. */
const gatesOf = (count: (provider: string) => number = () => 0) => {
  const port = (provider: string) => ({ state: async () => ({ provider, state: "active", windowOpen: true, counts: { unsent_streak: count(provider) } }) as never });
  return createStartGates({ anthropic: port("anthropic"), deepinfra: port("deepinfra") }, async () => undefined).pass();
};
/**
 * The step over a scripted transport. Each seat's list answers after its time (from when it is asked), the planner after `plannerMs`.
 * A call longer than its kind's bound (START_STEP_CALL_BOUNDS: the lists' is listsHardCapMs) ends at the bound with no reply and no usage,
 * so it is not charged, as a gateway applying those bounds would end it. Every other call is charged through the real seam.
 */
function harness(options: Readonly<{
  times?: Readonly<Record<string, number>>; plannerMs?: number; route?: "PREVIEW" | "NONE"; transport?: boolean; config?: PreviewProviderTestConfig;
  policy?: DebateShapePolicy | null; outcome?: (line: string) => QuestionCheckOutcome; questionCheck?: boolean; language?: boolean; lineUp?: boolean;
  report?: (line: Readonly<Record<string, string | number>>) => void; key?: StartStepKey;
  /** The AI of this call cannot be reached: the call ends at once, unanswered and unpaid. */
  down?: (callSiteKey: string) => boolean;
  /** How long such a call takes to end. */
  downMs?: number;
  /** The AI of this call answers something that cannot be used; it is paid all the same. */
  useless?: (callSiteKey: string) => boolean;
  /** No call ends at its kind's bound (the preview's own rule), and the last step takes this long and can be read. */
  mergeMs?: number;
}> = {}) {
  const key = options.key ?? newStartStepKey();
  const requests: { callSiteKey: string; aiRef: string; once?: boolean }[] = [];
  /** The calls beside each other at one vendor, the most there were. */
  const beside = { now: new Map<string, number>(), most: 0 };
  const entries: PreStartChargeEntry[] = [];
  /** What was written as the site's own cost, naming nobody. */
  const sites: LanguageCheckSpendEntry[] = [];
  const reports: Readonly<Record<string, string | number>>[] = [];
  const checks: string[] = [];
  const decided: string[] = [];
  const versions: number[] = [];
  const times = options.times ?? {};
  const charges = createStartCharges({ record: async (entry) => { entries.push(entry); }, recordSite: async (entry) => { sites.push(entry); }, priceOf: () => PRICE, clock: () => new Date(),
    report: () => undefined });
  const transport: StartTransport = Object.freeze({
    targetOf,
    callerFor: (input) => Object.freeze({
      async call<T>(request: MapCallRequest<T>): Promise<MapCallOutcome<T>> {
        const started = Date.now();
        requests.push({ callSiteKey: request.callSiteKey, aiRef: request.seat.aiRef, ...(input.once === undefined ? {} : { once: input.once }) });
        const vendor = previewModelRow(startModelOfSeat(request.seat.aiRef))!.provider;
        beside.now.set(vendor, (beside.now.get(vendor) ?? 0) + 1);
        beside.most = Math.max(beside.most, beside.now.get(vendor)!);
        const kind = preStartKindOfCallSite(request.callSiteKey)!;
        const model = startModelOfSeat(request.seat.aiRef);
        const target = targetOf(model)!;
        const seam = input.seamFor(kind, target);
        const ended = (outcome: MapCallOutcome<T>): MapCallOutcome<T> => {
          input.onCallEnd({ callSiteKey: request.callSiteKey, model, outcome: outcome.kind, ms: Date.now() - started });
          beside.now.set(vendor, beside.now.get(vendor)! - 1);
          return outcome;
        };
        await seam.assertCallAllowed(PROJECTION);
        input.goes?.left();
        const away = options.down?.(request.callSiteKey) === true;
        if (away && options.downMs !== undefined) await new Promise((resolve) => { setTimeout(resolve, options.downMs); });
        if (away) return ended({ kind: "FAILED", code: "TEST_OUT_OF_REACH" });
        const ms = kind === "ANGLES" ? options.plannerMs ?? 0 : kind === "MERGE" && options.mergeMs !== undefined ? options.mergeMs : times[request.seat.aiRef] ?? 1_000;
        const bound = options.mergeMs === undefined ? START_STEP_CALL_BOUNDS[kind].deadlineMs : Number.POSITIVE_INFINITY;
        await new Promise((resolve) => { setTimeout(resolve, Math.min(ms, bound)); });
        if (ms > bound) return ended({ kind: "FAILED", code: "TEST_CALL_BOUND" });
        await seam.recordCall({ providerRef: target.providerRef, usage: USAGE, projection: PROJECTION });
        if (options.useless?.(request.callSiteKey) === true) return ended({ kind: "FAILED", code: "TEST_UNPARSED" });
        const reply = kind === "ANGLES" ? ANGLES_REPLY : kind === "COMBINE" ? JSON.stringify({ title: "Winter", question: "Would the winters decide it?" })
          : kind === "MERGE" && options.mergeMs !== undefined ? mergeReply(request as MapCallRequest<unknown>) : listReply(request as MapCallRequest<unknown>);
        if (request.spec.classify(reply, STOP).parseStatus !== "PARSED") return ended({ kind: "FAILED", code: "TEST_UNPARSED" });
        return ended({ kind: "OK", value: request.spec.read(reply, STOP) });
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
  // Each call's arguments as given, so an ask judged exactly as before (one argument) is told from one judged as public text.
  const checkArgs: unknown[][] = [];
  const questionCheck: AskQuestionCheck = Object.freeze({
    async check(...args: Parameters<AskQuestionCheck["check"]>): Promise<QuestionCheckOutcome> {
      checkArgs.push(args);
      checks.push(args[0]);
      return options.outcome?.(args[0]) ?? { outcome: "PASS" };
    }
  });
  const settings = (): StartStepSettings => Object.freeze({ debateShapePolicy: options.policy === undefined ? POLICY_ON : options.policy,
    previewConfig: options.lineUp === false ? undefined : options.config ?? CONFIG, questionLanguage: options.language === false ? undefined : questionLanguage });
  const step = createStartStep({ route: options.route ?? "PREVIEW", key,
    settingsFor: async (version) => { versions.push(version); return settings(); },
    questionCheck: options.questionCheck === false ? undefined : questionCheck, transport: options.transport === false ? null : transport, charges,
    report: (line) => { reports.push(line); options.report?.(line); } });
  /** The check at Next alone, to its end (no timer runs in it). */
  const checked = async (input: StartCheckInput): Promise<StartCheckEvent[]> => {
    const events: StartCheckEvent[] = [];
    await step.check(input, (event) => { events.push(event); }, new AbortController().signal);
    return events;
  };
  /**
   * Task 6: the lists as the page asks them, the check at Next first, then the lists posted with its answer (or with the `check` given),
   * the box holding the question alone and nothing said unless given. A question the account keeps a reading of is asked again under
   * that reading's check, as the page posts it.
   */
  const checkOfCopy = async (keeper: StartKeeper | undefined): Promise<string | undefined> =>
    (await keeper?.kept({ tryRef: "", boxHash: "" }).catch(() => null))?.checkRef;
  const read = (input: Ask, signal: AbortSignal = new AbortController().signal, keeper?: StartKeeper) => {
    const events: StartListsEvent[] = [];
    const done = (async () => {
      const check = input.check ?? await checkOfCopy(keeper) ?? refOfCheck(await checked(input));
      await step.lists({ ...input, check, box_line: input.box_line ?? input.question_line, said: input.said ?? { answers: [] } },
        (event) => { events.push(event); }, signal, keeper);
    })();
    return { events, done };
  };
  /** The server going on by itself: with the check, the line and the answers the lists were asked with, which the account's copy holds. */
  const resume = async (input: Ask, keeper: StartKeeper, gates: Parameters<typeof step.resume>[2]) => step.resume({ ...input,
    check: input.check ?? await checkOfCopy(keeper) ?? signedCheck(key, input.question_line), box_line: input.box_line ?? input.question_line,
    said: input.said ?? { answers: [] } }, keeper, gates);
  const count = (callSite: string): number => requests.filter((request) => request.callSiteKey.startsWith(callSite)).length;
  return { step, key, beside, requests, entries, sites, reports, checks, checkArgs, decided, versions, checked, read, resume, count };
}

/** What a test asks: the check's members, and the lists' own where a test gives them. */
type Ask = StartCheckInput & Partial<Pick<StartListsInput, "check" | "box_line" | "said" | "join_only">>;
const INPUT: StartCheckInput = Object.freeze({ question_line: Q, site_language: "en", reading_level: "plain", ownerRef: OWNER,
  ownerScope: `owner:${OWNER}`, funding: GRANT, planKey: "plus", settingsVersion: 30, country: "RO", textGoesPublic: false });
const inputOf = (over: Partial<Ask> = {}): Ask => Object.freeze({ ...INPUT, ...over });
const refOfCheck = (events: readonly StartCheckEvent[]): string => {
  const found = events.find((event) => event.event === "check");
  if (found?.event !== "check") throw new Error(`the check answered ${JSON.stringify(events)}`);
  return found.data.check_ref;
};
/** A check signed as the check call signs one (a new random try), for a lists post whose step asks no check. */
const signedCheck = (key: StartStepKey, line: string = Q): string => signStartCheck(key, { ownerScope: INPUT.ownerScope, questionLine: line,
  planKey: "plus", settingsVersion: 30, lock: lockOf(), originalQuestionLine: null, tryRef: newStartTryRef() });
/** Task 6: the lists' members for a lists post made straight on the port. */
const listsOf = (check: string): StartListsInput => Object.freeze({ ...INPUT, check, box_line: Q, said: { answers: [] } });
/** The order case: Plus's four seats in the speed order answer at 15 s, 20 s, 40 s and 200 s. */
const ORDER_TIMES = Object.freeze({ [HAIKU]: 15_000, [DEEPSEEK]: 20_000, [QWEN]: 40_000, [GLM]: 200_000 });
/** The same, and every one of them in its call's own time. */
const ALL_IN_TIME = Object.freeze({ ...ORDER_TIMES, [GLM]: 50_000 });
const kinds = (events: readonly StartListsEvent[]): string[] => events.map((event) => event.event);
const endOf = (events: readonly StartListsEvent[]) => events.at(-1);
const timingLines = (h: Harness) => h.reports.filter((line) => line.event === "api.start_step.timing");
const listRefs = (events: readonly StartListsEvent[]): string[] => events.flatMap((event) =>
  event.event === "list" || event.event === "late_list" ? [event.data.list.ref] : []);
const checkOf = (events: readonly (StartCheckEvent | StartListsEvent)[]) => {
  const found = events.find((event) => event.event === "check");
  if (found?.event !== "check") throw new Error("no check event");
  return found.data;
};
/** The check at Next to its end. */
async function checkToEnd(h: Harness, input: StartCheckInput): Promise<StartCheckEvent[]> {
  const events = h.checked(input);
  await vi.advanceTimersByTimeAsync(0);
  return events;
}
/** Reads to its end: every scripted call ends within 200 s (the slowest is cut at the lists' bound). */
async function readToEnd(h: Harness, input: Ask, ms = 200_000): Promise<StartListsEvent[]> {
  const reading = h.read(input);
  await vi.advanceTimersByTimeAsync(ms);
  await reading.done;
  return reading.events;
}

describe("the step port: the check at Next, then the lists posted with it", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("streams check, the lists in by the cut, the cut, a late list and one end DONE; every ref verifies", async () => {
    const h = harness({ times: ORDER_TIMES });
    const events = await readToEnd(h, INPUT);
    expect(kinds(events)).toEqual(["check", "progress", "list", "progress", "list", "cut", "progress", "late_list", "end"]);
    expect(endOf(events)).toEqual({ event: "end", data: { reason: "DONE" } });
    const check = checkOf(events);
    expect(check).toEqual({ check_ref: expect.any(String) as string, language: { code: "en", name: "English" }, seats: 4 });
    expect(verifyStartCheck(h.key, { ownerScope: INPUT.ownerScope, questionLine: Q, planKey: "plus", settingsVersion: 30, ref: check.check_ref,
      originalQuestionLine: null })).toMatchObject({ language: EN, rewriteAccepted: false, originalQuestionLine: null });
    expect(events.filter((event) => event.event === "progress").map((event) => event.data)).toEqual([{ answered: 1, of: 4 }, { answered: 2, of: 4 },
      { answered: 3, of: 4 }]);
    expect(events.find((event) => event.event === "cut")).toEqual({ event: "cut", data: { lists_in: 2 } });
    const signed = events.flatMap((event) => event.event === "list" || event.event === "late_list" ? [event.data.list] : []);
    expect(signed.map((one) => one.list.list_no)).toEqual([1, 2, 3]);
    for (const one of signed) {
      expect(verifyStartList(h.key, { ownerScope: INPUT.ownerScope, questionLine: Q, planKey: "plus", settingsVersion: 30, signed: one })).toEqual(one.list);
    }
    // The settings of the version the binding names (read by the check, then by the lists); the lists written by Plus's seats in the
    // speed order.
    expect(h.versions).toEqual([30, 30]);
    expect(h.requests.map((request) => [request.callSiteKey, request.aiRef])).toEqual([["START:angles", HAIKU], ["START:list:1", HAIKU],
      ["START:list:2", DEEPSEEK], ["START:list:3", QWEN], ["START:list:4", GLM]]);
  });

  it("a refused question: exactly refused 422 and end REFUSED, and no list is asked", async () => {
    const outcome: QuestionCheckOutcome = { outcome: "REFUSE", kind: "made-up-subject", screen: "REFUSE", emergencyNumber: false };
    const h = harness({ outcome: () => outcome });
    const events = await checkToEnd(h, INPUT);
    expect(events).toEqual([{ event: "refused", data: { status: 422, body: answerForOutcome(outcome, "RO")!.body } },
      { event: "end", data: { reason: "REFUSED" } }]);
    expect(h.count("START:list:")).toBe(0);
    const crisis = harness({ outcome: () => ({ outcome: "CRISIS" }) });
    expect(await checkToEnd(crisis, INPUT)).toEqual([{ event: "refused", data: { status: 422,
      body: answerForOutcome({ outcome: "CRISIS" }, "RO")!.body } }, { event: "end", data: { reason: "REFUSED" } }]);
    expect(crisis.count("START:list:")).toBe(0);
  });

  // The block before text goes public: a Free person's question goes public when it finishes, so the one check at Next is also given the
  // subjects judged only for public text; every other plan's line is judged exactly as before (one argument).
  it("a Free person's line is judged as public text; a paid person's exactly as before", async () => {
    const paid = harness();
    await readToEnd(paid, INPUT);
    expect(paid.checkArgs).toEqual([[Q]]);
    const personal: QuestionCheckOutcome = { outcome: "REFUSE", kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false };
    const free = harness({ outcome: () => personal });
    const events = await checkToEnd(free, inputOf({ planKey: "free", textGoesPublic: true }));
    expect(free.checkArgs).toEqual([[Q, { textGoesPublic: true }]]);
    expect(events).toEqual([{ event: "refused", data: { status: 422, body: answerForOutcome(personal, "RO")!.body } },
      { event: "end", data: { reason: "REFUSED" } }]);
    expect(free.count("START:list:")).toBe(0);
  });

  it("a wording the check offered rides the refusal when the line is one part (the question box), and only then", async () => {
    const offered: QuestionCheckOutcome = { outcome: "REFUSE", kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false,
      alternative: "A wording without the details?" };
    const one = harness({ outcome: () => offered });
    expect((await checkToEnd(one, inputOf({ planKey: "free", textGoesPublic: true })))[0]).toEqual({ event: "refused",
      data: { status: 422, body: answerForOutcome(offered, "RO")!.body } });
    expect(answerForOutcome(offered, "RO")!.body.alternative).toBe("A wording without the details?");
    const two = harness({ outcome: () => offered });
    const [first] = await checkToEnd(two, inputOf({ planKey: "free", textGoesPublic: true, question_line: `${Q}\n\nA second part.` }));
    expect(first).toEqual({ event: "refused", data: { status: 422, body: answerForOutcome(withoutAlternative(offered), "RO")!.body } });
    expect((first!.data as { body: Record<string, unknown> }).body.alternative).toBeUndefined();
  });

  it("the signed check says how the line was judged: as public text for a question that will be public, else as every other line", async () => {
    const plain = harness();
    expect(startCheckJudgedAsPublicText(plain.key, checkOf(await checkToEnd(plain, INPUT)).check_ref)).toBe(false);
    const free = harness();
    expect(startCheckJudgedAsPublicText(free.key, checkOf(await checkToEnd(free, inputOf({ planKey: "free", textGoesPublic: true }))).check_ref))
      .toBe(true);
  });

  it("the same words judged one way are never reused for the other: each way is asked once, with its own arguments", async () => {
    const h = harness();
    await checkToEnd(h, INPUT);
    await checkToEnd(h, inputOf({ textGoesPublic: true }));
    await checkToEnd(h, inputOf({ textGoesPublic: true }));
    expect(h.checkArgs).toEqual([[Q], [Q, { textGoesPublic: true }]]);
  });


  it("a check that cannot answer is none CHECK_UNAVAILABLE; no question check at all asks nothing", async () => {
    const down = harness({ outcome: () => ({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_TRANSPORT_FAILED" }) });
    expect(await checkToEnd(down, INPUT)).toEqual([{ event: "none", data: { reason: "CHECK_UNAVAILABLE" } }, { event: "end", data: { reason: "NONE" } }]);
    expect(down.count("START:list:")).toBe(0);
    const absent = harness({ questionCheck: false });
    expect(await checkToEnd(absent, INPUT)).toEqual([{ event: "none", data: { reason: "CHECK_UNAVAILABLE" } }, { event: "end", data: { reason: "NONE" } }]);
    expect(absent.requests).toEqual([]);
    // Try again really tries again: the check that could not answer is asked again; the check starts no planner (Task 6).
    let answers = 0;
    const flaky = harness({ outcome: () => (answers++ === 0 ? { outcome: "UNAVAILABLE", code: "QUESTION_CHECK_TRANSPORT_FAILED" } : { outcome: "PASS" }) });
    expect(kinds(await checkToEnd(flaky, INPUT))).toEqual(["none", "end"]);
    expect(endOf(await checkToEnd(flaky, INPUT))).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(flaky.checks).toEqual([Q, Q]);
    expect(flaky.count(START_CALL_SITES.angles)).toBe(0);
  });

  it("an offer, then the re-post with the rewrite: one planner call, one check of each line, and the check ref verifies with the rewritten line", async () => {
    const h = harness();
    const offered = await checkToEnd(h, inputOf({ question_line: MIXED }));
    expect(offered).toEqual([{ event: "language_offer", data: { offer: OFFER } }, { event: "end", data: { reason: "LANGUAGE_CHOICE" } }]);
    expect(h.count("START:list:")).toBe(0);
    const chosen = await readToEnd(h, inputOf({ question_line: REWRITE,
      question_language_choice: { check_ref: OFFER_REF, choice: "USE_REWRITE", original_question_line: MIXED } }));
    expect(endOf(chosen)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(h.count(START_CALL_SITES.angles)).toBe(1);
    // The person's words once (shared by the offer and its re-post), then the rewrite the lists are written on (wave-4 review).
    expect(h.checks).toEqual([MIXED, REWRITE]);
    expect(h.count("START:list:")).toBe(4);
    const ref = checkOf(chosen).check_ref;
    expect(verifyStartCheck(h.key, { ownerScope: INPUT.ownerScope, questionLine: REWRITE, planKey: "plus", settingsVersion: 30, ref,
      originalQuestionLine: MIXED })).toMatchObject({ rewriteAccepted: true, originalQuestionLine: MIXED });
    expect(() => verifyStartCheck(h.key, { ownerScope: INPUT.ownerScope, questionLine: MIXED, planKey: "plus", settingsVersion: 30, ref,
      originalQuestionLine: MIXED })).toThrow("START_PATHS_STALE");
  });

  // Task 57c (owner, 5 Nov: a failed question gives back its path-list charge): every call of a question is charged to its try, which the
  // check carries, so Start can give the try's charges to the debate (0165). Task 57d (owner, 6 Nov: "Random id"): the try is a random id
  // minted once per reading; the offer and its re-post share the planner, so they share the reading and its try.
  it("every charge of a reading names the check's try: the planner and each list, after an offer and its re-post too", async () => {
    const plain = harness({ times: ORDER_TIMES });
    const read = await readToEnd(plain, INPUT);
    const made = startTryRefOfCheck(plain.key, INPUT.ownerScope, checkOf(read).check_ref);
    expect(made).toMatch(/^[0-9a-f]{64}$/u);
    expect(plain.entries.length).toBeGreaterThan(1);
    expect(plain.entries.map((entry) => entry.tryRef)).toEqual(plain.entries.map(() => made));
    const h = harness();
    await checkToEnd(h, inputOf({ question_line: MIXED }));
    const chosen = await readToEnd(h, inputOf({ question_line: REWRITE,
      question_language_choice: { check_ref: OFFER_REF, choice: "USE_REWRITE", original_question_line: MIXED } }));
    const rewritten = startTryRefOfCheck(h.key, INPUT.ownerScope, checkOf(chosen).check_ref);
    expect(rewritten).toMatch(/^[0-9a-f]{64}$/u);
    expect(h.entries.map((entry) => [entry.kind, entry.tryRef])).toEqual(h.entries.map((entry) => [entry.kind, rewritten]));
    expect(h.entries.map((entry) => entry.kind)).toContain("ANGLES");
  });

  // Task 57d (the owner's 6 Nov answer, card "Privacy": "Random id"): nothing made from the question's words is a try. Within the ten
  // minutes the same words share the check, so a reading at another level keeps its try and its planner (Task 6 fix round 1); past them
  // the same words from the same person, under the same key, are a new check with a new random try, and each charge names its own.
  it("two checks of the same words by the same person get two random tries; a reading within the check's ten minutes keeps its try", async () => {
    const h = harness();
    const first = await readToEnd(h, INPUT, 2_000);
    const one = startTryRefOfCheck(h.key, INPUT.ownerScope, checkOf(first).check_ref);
    expect(one).toMatch(/^[0-9a-f]{64}$/u);
    const level = await readToEnd(h, inputOf({ reading_level: "expert" }), 2_000);
    expect(h.count(START_CALL_SITES.angles)).toBe(1);
    expect(startTryRefOfCheck(h.key, INPUT.ownerScope, checkOf(level).check_ref)).toBe(one);
    const charged = h.entries.length;
    expect(h.entries.map((entry) => entry.tryRef)).toEqual(h.entries.map(() => one));
    await vi.advanceTimersByTimeAsync(START_STEP_TIMING.serverCacheTtlMs);
    const second = await readToEnd(h, INPUT, 2_000);
    expect(h.count(START_CALL_SITES.angles)).toBe(2);
    const two = startTryRefOfCheck(h.key, INPUT.ownerScope, checkOf(second).check_ref);
    expect(two).toMatch(/^[0-9a-f]{64}$/u);
    expect(two).not.toBe(one);
    expect(h.entries.length).toBeGreaterThan(charged);
    expect(h.entries.slice(charged).map((entry) => entry.tryRef)).toEqual(h.entries.slice(charged).map(() => two));
  });

  it("a choice the language step refuses is none NOT_ASKED, and no list is asked", async () => {
    const h = harness();
    const events = await checkToEnd(h, inputOf({ question_line: REWRITE,
      question_language_choice: { check_ref: "bm90.b3Vycw", choice: "USE_REWRITE", original_question_line: MIXED } }));
    expect(events).toEqual([{ event: "none", data: { reason: "NOT_ASKED" } }, { event: "end", data: { reason: "NONE" } }]);
    expect(h.count("START:list:")).toBe(0);
    // A rewrite whose choice does not verify is never checked: only the person's own words were.
    expect(h.checks).toEqual([MIXED]);
  });

  it("review: the rewrite the person accepted is checked too, before any list is written on it; one the check refuses ends REFUSED", async () => {
    // R22 checks the re-post's line (the rewrite) at POST /v1/asks; Start no longer checks a line unchanged since Next (Task 36), so the
    // line the lists are written on and the check ref is signed for must have passed the check here.
    const refuse: QuestionCheckOutcome = { outcome: "REFUSE", kind: "made-up-subject", screen: "REFUSE", emergencyNumber: false };
    const h = harness({ outcome: (line) => (line === REWRITE ? refuse : { outcome: "PASS" }) });
    expect(endOf(await checkToEnd(h, inputOf({ question_line: MIXED })))).toEqual({ event: "end", data: { reason: "LANGUAGE_CHOICE" } });
    const chosen = await checkToEnd(h, inputOf({ question_line: REWRITE,
      question_language_choice: { check_ref: OFFER_REF, choice: "USE_REWRITE", original_question_line: MIXED } }));
    expect(chosen).toEqual([{ event: "refused", data: { status: 422, body: answerForOutcome(refuse, "RO")!.body } },
      { event: "end", data: { reason: "REFUSED" } }]);
    expect(h.checks).toEqual([MIXED, REWRITE]);
    expect(h.count("START:list:")).toBe(0);
  });

  it("review: everyone gone before the lists start (Back while the planner reads): no list is asked; the same words later read afresh", async () => {
    // Decision record (3 Nov) and Calls item 8: the calls already started finish and count, and nothing new starts.
    const h = harness({ plannerMs: 5_000 });
    const controller = new AbortController();
    const first = h.read(INPUT, controller.signal);
    await vi.advanceTimersByTimeAsync(2_000);
    controller.abort();
    await first.done;
    await vi.advanceTimersByTimeAsync(200_000);
    expect(h.count("START:list:")).toBe(0);
    expect(h.entries.map((entry) => entry.kind)).toEqual(["ANGLES"]);
    // Not kept as a reading; the check already asked is kept for the same words, and the planner's answer for the same try and text
    // (Task 6 fix round 1): the reading asked afresh writes its lists on it.
    const again = await readToEnd(h, INPUT, 10_000);
    expect(endOf(again)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(h.count(START_CALL_SITES.angles)).toBe(1);
    expect(h.checks).toEqual([Q]);
    expect(h.count("START:list:")).toBe(4);
  });

  it("review: the first page gone but a second press joined before the lists start: the lists start, once, and both get the check", async () => {
    const h = harness({ plannerMs: 5_000 });
    const controller = new AbortController();
    const first = h.read(INPUT, controller.signal);
    await vi.advanceTimersByTimeAsync(1_000);
    controller.abort();
    await first.done;
    await vi.advanceTimersByTimeAsync(1_000);
    const second = h.read(inputOf({}));
    await vi.advanceTimersByTimeAsync(200_000);
    await second.done;
    expect(kinds(first.events)).toEqual(["check"]);
    expect(kinds(second.events)).toEqual(["check", "progress", "list", "progress", "list", "progress", "list", "progress", "list", "cut", "end"]);
    expect(second.events[0]).toEqual(first.events[0]);
    expect(h.count(START_CALL_SITES.angles)).toBe(1);
    expect(h.count("START:list:")).toBe(4);
  });

  it("the planner is the first seat (Haiku where the line-up has it, DeepSeek where not), charged ANGLES on that seat's model", async () => {
    for (const [config, planner] of [[CONFIG, HAIKU], [CONFIG_NO_HAIKU, DEEPSEEK]] as const) {
      const h = harness({ config });
      await readToEnd(h, INPUT);
      expect(h.requests.filter((request) => request.callSiteKey === START_CALL_SITES.angles).map((request) => request.aiRef)).toEqual([planner]);
      expect(h.requests.find((request) => request.callSiteKey === "START:list:1")?.aiRef).toBe(planner);
      const angles = h.entries.filter((entry) => entry.kind === "ANGLES");
      expect(angles).toHaveLength(1);
      expect(angles[0]).toMatchObject({ kind: "ANGLES", ownerRef: OWNER,
        providerRef: `pre-start:angles:${previewModelRow(planner)!.provider}:${planner}` });
    }
  });

  it("every seat slower than the lists' hard cap: none NO_LISTS and end NONE, with no cut before it", async () => {
    const slow = Object.fromEntries([HAIKU, GLM, QWEN, DEEPSEEK].map((model) => [model, 200_000]));
    const h = harness({ times: slow });
    const events = await readToEnd(h, INPUT);
    expect(kinds(events)).toEqual(["check", "none", "end"]);
    expect(events.slice(1)).toEqual([{ event: "none", data: { reason: "NO_LISTS" } }, { event: "end", data: { reason: "NONE" } }]);
  });

  it("the switch off for the plan, route NONE, no transport, no settings line-up or no language port: none OFF and no call", async () => {
    for (const h of [harness({ policy: POLICY_OFF }), harness({ policy: null }), harness({ route: "NONE" }), harness({ transport: false }),
      harness({ lineUp: false }), harness({ language: false })]) {
      expect(await readToEnd(h, inputOf({ check: signedCheck(h.key) }))).toEqual([{ event: "none", data: { reason: "OFF" } }, { event: "end", data: { reason: "NONE" } }]);
      expect(h.requests).toEqual([]);
      expect(h.checks).toEqual([]);
      expect(h.entries).toEqual([]);
    }
  });

  it("the record down: none RECORD_DOWN before any call", async () => {
    const charges = createStartCharges({ record: async () => { throw Object.assign(new Error("denied"), { code: "42501" }); }, recordSite: async () => undefined, priceOf: () => PRICE,
      clock: () => new Date(), report: () => undefined });
    const seam = charges.seamFor({ ownerRef: OWNER, funding: null, kind: "LIST", target: targetOf(GLM)!, tryRef: null });
    await seam.recordCall({ providerRef: targetOf(GLM)!.providerRef, usage: USAGE, projection: PROJECTION });
    expect(charges.recordDown()).toBe(true);
    const calls: string[] = [];
    const key = newStartStepKey();
    const step = createStartStep({ route: "PREVIEW", key, charges, report: () => undefined, questionCheck: undefined,
      settingsFor: async () => ({ debateShapePolicy: POLICY_ON, previewConfig: CONFIG, questionLanguage: { decide: async () => lockOf() } }),
      transport: { targetOf, callerFor: () => ({ call: async (request) => { calls.push(request.callSiteKey); return { kind: "FAILED", code: "X" }; } }) } });
    const events: StartListsEvent[] = [];
    await step.lists(listsOf(signedCheck(key)), (event) => { events.push(event); }, new AbortController().signal);
    expect(events).toEqual([{ event: "none", data: { reason: "RECORD_DOWN" } }, { event: "end", data: { reason: "NONE" } }]);
    expect(calls).toEqual([]);
  });

  it("no seat left (the line-up's models have no target): none NO_LISTS, no call", async () => {
    const key = newStartStepKey();
    const step = createStartStep({ route: "PREVIEW", key, charges: createStartCharges({ record: async () => undefined, recordSite: async () => undefined, priceOf: () => PRICE,
      clock: () => new Date(), report: () => undefined }), report: () => undefined, questionCheck: { check: async () => ({ outcome: "PASS" }) },
    settingsFor: async () => ({ debateShapePolicy: POLICY_ON, previewConfig: CONFIG, questionLanguage: { decide: async () => lockOf() } }),
    transport: { targetOf: () => null, callerFor: () => ({ call: async () => ({ kind: "FAILED", code: "X" }) }) } });
    const events: StartListsEvent[] = [];
    await step.lists(listsOf(signedCheck(key)), (event) => { events.push(event); }, new AbortController().signal);
    expect(events).toEqual([{ event: "none", data: { reason: "NO_LISTS" } }, { event: "end", data: { reason: "NONE" } }]);
  });

  it("an abort at 16 s: nothing more is sent; the calls in flight run on and count, the one past the lists' bound is not charged", async () => {
    const h = harness({ times: ORDER_TIMES });
    const controller = new AbortController();
    setTimeout(() => { controller.abort(); }, 16_000);
    const reading = h.read(INPUT, controller.signal);
    await vi.advanceTimersByTimeAsync(16_000);
    await reading.done;
    expect(kinds(reading.events)).toEqual(["check", "progress", "list"]);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(kinds(reading.events)).toEqual(["check", "progress", "list"]);
    expect(h.entries.map((entry) => entry.kind)).toEqual(["ANGLES", "LIST", "LIST", "LIST"]);
    // The charges name the person and the team grant.
    expect(h.entries.every((entry) => entry.ownerRef === OWNER)).toBe(true);
    expect(h.entries.map((entry) => entry.grant)).toEqual(Array.from({ length: 4 }, () => ({ grantId: GRANT.grantId, grantEventId: GRANT.grantEventId })));
  });

  it("timing lines: STARTED, CHECKED, SEAT_IN with its model, CUT; none carries the question, and a throwing report changes nothing", async () => {
    const h = harness({ times: ORDER_TIMES });
    await readToEnd(h, INPUT);
    const lines = timingLines(h);
    // The check's STARTED and CHECKED, then the lists' own STARTED and the rest.
    expect(lines.map((line) => line.step)).toEqual(["STARTED", "CHECKED", "STARTED", "SEAT_IN", "SEAT_IN", "CUT", "SEAT_IN"]);
    for (const line of lines) {
      expect(Object.keys(line).sort()).toEqual(line.step === "SEAT_IN" ? ["event", "model", "ms", "step"] : ["event", "ms", "step"]);
    }
    expect(lines.filter((line) => line.step === "SEAT_IN").map((line) => [line.model, line.ms])).toEqual([[HAIKU, 15_000], [DEEPSEEK, 20_000],
      [QWEN, 40_000]]);
    expect(lines.find((line) => line.step === "CUT")?.ms).toBe(START_STEP_TIMING.cutAtMs);
    // Each call's end is one code line: its site, model, outcome and time.
    const ends = h.reports.filter((line) => line.event === "api.start_step.call");
    expect(ends.map((line) => Object.keys(line).sort())).toEqual(Array.from({ length: 5 }, () => ["call_site", "event", "model", "ms", "outcome"]));
    expect(ends.map((line) => [line.call_site, line.outcome])).toEqual([["START:angles", "OK"], ["START:list:1", "OK"], ["START:list:2", "OK"],
      ["START:list:3", "OK"], ["START:list:4", "FAILED"]]);
    const text = JSON.stringify(h.reports);
    for (const piece of [Q, "second ferry pier", ...TITLES]) expect(text).not.toContain(piece);
    // A reporter that throws never touches the stream.
    const loud = harness({ times: ORDER_TIMES, report: () => { throw new Error("logger down"); } });
    const events = await readToEnd(loud, INPUT);
    expect(kinds(events)).toEqual(["check", "progress", "list", "progress", "list", "cut", "progress", "late_list", "end"]);
  });

  it("the route: PREVIEW only with a preview gate and the pre-Start writer; a NONE step says so", () => {
    expect(startStepRouteOf({ previewGate: Object.freeze({}), writerPresent: true })).toBe("PREVIEW");
    expect(startStepRouteOf({ previewGate: undefined, writerPresent: true })).toBe("NONE");
    expect(startStepRouteOf({ previewGate: Object.freeze({}), writerPresent: false })).toBe("NONE");
    expect(startStepRouteOf({ previewGate: undefined, writerPresent: false })).toBe("NONE");
    expect(harness({ route: "NONE" }).step.route).toBe("NONE");
    expect(harness().step.route).toBe("PREVIEW");
  });
});

describe("the points of a dig on somebody else's debate put together while people ask for paths", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("the joined path holds its gate once, for its one call; the paths asked for, and written again with another answer, hold none and wait for none", async () => {
    const h = harness({ mergeMs: 1_000, times: { [HAIKU]: 9_000 } });
    const pass = gatesOf();
    const held: string[] = [];
    let open = 0;
    let most = 0;
    const gates: typeof pass = { ...pass, call: async (model, asked) => {
      held.push(model);
      return pass.call(model, { ...asked, send: async (left) => { most = Math.max(most, open += 1); return asked.send(left).finally(() => { open -= 1; }); } });
    } };
    const check = refOfCheck(await h.checked(INPUT));
    const joined = h.step.combine({ context: { kind: "PUBLIC_DIG", public_ref: "1a2b3c4d-5e6f-4a70-8b81-c2d3e4f50617", places: ["path:b2"] }, reading_level: "plain",
      members: ["Would the winters change it?", "Would the crews' hours change it?"].map((question, at) => ({ viewpoint_id: null, pick_no: at + 1, title: null, question })),
      ownerRef: OWNER, ownerScope: `owner:${OWNER}`, funding: GRANT, planKey: "plus", settingsVersion: 30, digParent: { questionLine: "Does the ferry pay?", language: EN },
      publicDig: { parentRunId: "5f0c2a7e-91d4-4b3a-8e6f-2c1d0b9a8f7e", gates } }, new AbortController().signal);
    const shown = h.read(inputOf({ check }));
    const again = h.read(inputOf({ check, box_line: `${Q} Up to 2050.`, said: { answers: [{ question: "Until when?", answer: "Up to 2050" }] } }));
    await vi.advanceTimersByTimeAsync(8_000);
    // The joined path is still being written, and every other AI has given its list to both.
    expect([held.length, open]).toEqual([1, 1]);
    for (const reading of [shown, again]) expect(reading.events.some((event) => event.event === "list")).toBe(true);
    await vi.advanceTimersByTimeAsync(120_000);
    await Promise.all([shown.done, again.done]);
    expect((await joined).source).toBe("AI");
    for (const reading of [shown, again]) expect(reading.events.at(-1)).toMatchObject({ event: "end", data: { reason: "DONE" } });
    expect(h.count(START_CALL_SITES.combine)).toBe(1);
    expect(h.count("START:list:")).toBeGreaterThan(2);
    expect([held, most, open]).toEqual([[HAIKU], 1, 0]);
    // Only the joined path's call is one its gate was asked for, sent once whatever comes back.
    expect(h.requests.filter((request) => request.once === true).map((request) => request.callSiteKey)).toEqual([START_CALL_SITES.combine]);
  });
});

describe("one reading per words and person (ask-f9, owner answer Q2)", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("pins the book's bounds", () => {
    expect(START_LISTS_REUSE).toEqual({ entries: 2_000, bytesMax: 33_554_432 });
    expect(Object.isFrozen(START_LISTS_REUSE)).toBe(true);
  });

  it("the same words again after the first ended, and after a reload: the same stream event for event, no call, no charge, one REUSED line each", async () => {
    const h = harness({ times: ORDER_TIMES });
    const first = await readToEnd(h, INPUT);
    const calls = h.requests.length;
    const charged = h.entries.length;
    expect(h.count(START_CALL_SITES.angles)).toBe(1);
    expect(h.count("START:list:")).toBe(4);
    const second = await readToEnd(h, inputOf({}), 0);
    expect(second).toEqual(first);
    expect(listRefs(second)).toEqual(listRefs(first));
    expect(checkOf(second).check_ref).toBe(checkOf(first).check_ref);
    expect(h.requests).toHaveLength(calls);
    expect(h.entries).toHaveLength(charged);
    expect(timingLines(h).filter((line) => line.step === "REUSED")).toEqual([{ event: "api.start_step.timing", step: "REUSED", ms: 0 }]);
    // A fresh page load posts the same body: nothing tells the server it is a reload, so it is the stored stream again.
    const reloaded = await readToEnd(h, JSON.parse(JSON.stringify(INPUT)) as StartCheckInput, 0);
    expect(reloaded).toEqual(first);
    expect(h.requests).toHaveLength(calls);
    expect(h.checks).toEqual([Q]);
    expect(timingLines(h).filter((line) => line.step === "REUSED")).toHaveLength(2);
  });

  it("the same post 1 s later, while the first still writes: both streams end with the same nine events, one set of calls and charges", async () => {
    const h = harness({ times: ORDER_TIMES });
    const first = h.read(INPUT);
    await vi.advanceTimersByTimeAsync(1_000);
    const second = h.read(inputOf({}));
    await vi.advanceTimersByTimeAsync(200_000);
    await Promise.all([first.done, second.done]);
    expect(kinds(first.events)).toEqual(["check", "progress", "list", "progress", "list", "cut", "progress", "late_list", "end"]);
    expect(second.events).toEqual(first.events);
    expect(h.count(START_CALL_SITES.angles)).toBe(1);
    expect(h.count("START:list:")).toBe(4);
    expect(h.entries.map((entry) => entry.kind)).toEqual(["ANGLES", "LIST", "LIST", "LIST"]);
  });

  it("the first stream aborted at 16 s and the same post at 17 s: no new call; what is in comes at once, the rest as it comes", async () => {
    const h = harness({ times: ORDER_TIMES });
    const controller = new AbortController();
    const first = h.read(INPUT, controller.signal);
    await vi.advanceTimersByTimeAsync(16_000);
    controller.abort();
    await first.done;
    await vi.advanceTimersByTimeAsync(1_000);
    const second = h.read(inputOf({}));
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds(second.events)).toEqual(["check", "progress", "list"]);
    expect(second.events).toEqual(first.events);
    await vi.advanceTimersByTimeAsync(200_000);
    await second.done;
    expect(kinds(second.events)).toEqual(["check", "progress", "list", "progress", "list", "cut", "progress", "late_list", "end"]);
    expect(kinds(first.events)).toEqual(["check", "progress", "list"]);
    expect(h.count(START_CALL_SITES.angles)).toBe(1);
    expect(h.count("START:list:")).toBe(4);
    expect(h.entries.map((entry) => entry.kind)).toEqual(["ANGLES", "LIST", "LIST", "LIST"]);
  });

  it("another owner, other words, another reading level, other answers or another settings version: each its own run, charged", async () => {
    // Each seat answers in a second, so every reading here ends long within the ten minutes.
    const h = harness();
    await readToEnd(h, INPUT, 2_000);
    expect(h.count("START:list:")).toBe(4);
    let lists = 4;
    let charged = h.entries.length;
    for (const [name, other] of [
      ["another owner", inputOf({ ownerRef: OTHER_OWNER, ownerScope: `owner:${OTHER_OWNER}` })],
      ["other words", inputOf({ question_line: "Should the town close the old pier next winter?" })],
      ["another reading level", inputOf({ reading_level: "expert" })],
      // Task 6: the box material is the reading's too.
      ["other answers", inputOf({ box_line: `${Q} Where is the town? On an island.`,
        said: { answers: [{ question: "Where is the town?", answer: "On an island" }] } })],
      ["another settings version (a site update: Next reads with the new one)", inputOf({ settingsVersion: 31 })]
    ] as const) {
      const events = await readToEnd(h, other, 2_000);
      expect(endOf(events), name).toEqual({ event: "end", data: { reason: "DONE" } });
      expect(h.count("START:list:"), name).toBe(lists + 4);
      expect(h.entries.length, name).toBeGreaterThan(charged);
      lists += 4;
      charged = h.entries.length;
    }
    // Each reading plans its angles, but another reading level of the same try and text reuses the planner's answer (Task 6 fix round 1);
    // the same words and owner share one check; the other answers are checked as the writers will read them.
    expect(h.count(START_CALL_SITES.angles)).toBe(5);
    expect(h.checks).toEqual([Q, Q, "Should the town close the old pier next winter?",
      `${Q}\n\n${Q} Where is the town? On an island.\n\nWhere is the town? On an island.`]);
    // Each read twice: by the check, then by the lists.
    expect(h.versions).toEqual([30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 31, 31]);
  });

  it("the same words after the plan changes from Free to Premium: its own run on Premium's seats, charged", async () => {
    const h = harness();
    const free = await readToEnd(h, inputOf({ planKey: "free" }));
    expect(checkOf(free).seats).toBe(3);
    const charged = h.entries.length;
    const premium = await readToEnd(h, inputOf({ planKey: "premium" }));
    expect(checkOf(premium).seats).toBe(5);
    expect(checkOf(premium).check_ref).not.toBe(checkOf(free).check_ref);
    expect(h.count("START:list:")).toBe(3 + 5);
    expect(h.entries.slice(charged).map((entry) => entry.kind)).toEqual(["ANGLES", "LIST", "LIST", "LIST", "LIST", "LIST"]);
  });

  it("a reading that ended none NO_LISTS is not kept: the next post calls again", async () => {
    const slow = Object.fromEntries([HAIKU, GLM, QWEN, DEEPSEEK].map((model) => [model, 200_000]));
    const h = harness({ times: slow });
    expect(kinds(await readToEnd(h, INPUT))).toEqual(["check", "none", "end"]);
    expect(h.count("START:list:")).toBe(4);
    expect(kinds(await readToEnd(h, INPUT))).toEqual(["check", "none", "end"]);
    expect(h.count("START:list:")).toBe(8);
    expect(timingLines(h).filter((line) => line.step === "REUSED")).toEqual([]);
  });

  it("an offer is answered the same again; KEEP_MINE after it reads the lists, with one planner call and no second check", async () => {
    const h = harness();
    const offered = await checkToEnd(h, inputOf({ question_line: MIXED }));
    expect(await checkToEnd(h, inputOf({ question_line: MIXED }))).toEqual(offered);
    const kept = await readToEnd(h, inputOf({ question_line: MIXED, question_language_choice: { check_ref: OFFER_REF, choice: "KEEP_MINE" } }));
    expect(kinds(kept)[0]).toBe("check");
    expect(endOf(kept)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(h.count(START_CALL_SITES.angles)).toBe(1);
    expect(h.checks).toEqual([MIXED]);
    expect(h.decided).toEqual(["-", "KEEP_MINE"]);
    expect(verifyStartCheck(h.key, { ownerScope: INPUT.ownerScope, questionLine: MIXED, planKey: "plus", settingsVersion: 30,
      ref: checkOf(kept).check_ref, originalQuestionLine: null })).toMatchObject({ rewriteAccepted: false, source: "CHOICE" });
  });

  it("kept for serverCacheTtlMs from its first event: just before, the stored stream; one past it, a new run, charged", async () => {
    const h = harness();
    const first = await readToEnd(h, INPUT, 2_000);
    await vi.advanceTimersByTimeAsync(START_STEP_TIMING.serverCacheTtlMs - 2_000 - 1);
    expect(await readToEnd(h, INPUT, 0)).toEqual(first);
    expect(h.count("START:list:")).toBe(4);
    const charged = h.entries.length;
    await vi.advanceTimersByTimeAsync(2);
    const again = await readToEnd(h, INPUT, 2_000);
    expect(endOf(again)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(h.count(START_CALL_SITES.angles)).toBe(2);
    expect(h.count("START:list:")).toBe(8);
    expect(h.entries.length).toBe(charged * 2);
  });

  it("past START_LISTS_REUSE.entries kept readings the oldest is read again; the newest is still the stored stream", { timeout: 120_000 }, async () => {
    const h = harness({ times: Object.fromEntries([HAIKU, GLM, QWEN, DEEPSEEK].map((model) => [model, 0])) });
    const words = (at: number): string => `Should the town build pier number ${String(at)} before next summer?`;
    // Each line's check signed once, as the check call signs one (the lists ask no check; Task 6).
    const checks = Array.from({ length: START_LISTS_REUSE.entries + 1 }, (_unused, at) => signedCheck(h.key, words(at)));
    const ask = (at: number): Ask => inputOf({ question_line: words(at), check: checks[at]! });
    for (let at = 0; at <= START_LISTS_REUSE.entries; at += 1) await readToEnd(h, ask(at), 1);
    const lists = h.count("START:list:");
    expect(lists).toBe(4 * (START_LISTS_REUSE.entries + 1));
    await readToEnd(h, ask(START_LISTS_REUSE.entries), 0);
    expect(h.count("START:list:")).toBe(lists);
    const oldest = await readToEnd(h, ask(0), 1);
    expect(endOf(oldest)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(h.count("START:list:")).toBe(lists + 4);
  });
});

/** The account's copy of a question, as the step uses it: `there` from the start or once the check is told; what it is told goes into it. */
function copyOf(there: StartListsKept | null | "FROM_CHECK" = "FROM_CHECK", allowed = true) {
  const told: StartListsSoFar[] = [];
  const menus: { checkRef: string; menu: unknown }[] = [];
  const state = { copy: there === "FROM_CHECK" ? null : there, gone: there === null };
  const keeper: StartKeeper = {
    kept: async () => state.copy,
    lists: (soFar) => {
      told.push(soFar);
      if (!state.gone) state.copy = { checkRef: soFar.checkRef, menu: false, angles: soFar.angles.length === 0 ? null : soFar.angles, lists: soFar.lists, failed: soFar.failed, ended: soFar.ended,
        boxHash: startBoxHashOf(soFar.askedFor.line, soFar.askedFor.answers), begun: true };
    },
    menu: (checkRef, menu) => {
      menus.push({ checkRef, menu });
      if (state.copy !== null) state.copy = { ...state.copy, menu: true, lists: [] };
    },
    mayAsk: async () => allowed
  };
  return { keeper, told, menus, state, deleted: () => { state.copy = null; state.gone = true; } };
}

describe("what the AIs of a reading give goes into the account's copy as it comes", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("the plan, then each list, each under the reading's check, while the page listens too", async () => {
    const h = harness({ times: ORDER_TIMES });
    const copy = copyOf();
    const { events, done } = h.read(INPUT, undefined, copy.keeper);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(copy.told.at(-1)).toMatchObject({ checkRef: checkOf(events).check_ref, ended: false, noneReason: null });
    expect(copy.told.at(-1)!.angles.length).toBeGreaterThan(0);
    expect(copy.told.at(-1)!.lists.map((one) => one.list.list_no)).toEqual([1]);
    await vi.advanceTimersByTimeAsync(200_000);
    await done;
    expect(copy.told.at(-1)).toMatchObject({ ended: true });
    for (const one of copy.told.at(-1)!.lists) {
      expect(verifyStartList(h.key, { ownerScope: INPUT.ownerScope, questionLine: Q, planKey: "plus", settingsVersion: 30, signed: one })).toEqual(one.list);
    }
  });

  it("nothing is told of a question the check refused or could not check", async () => {
    const refusal: QuestionCheckOutcome = { outcome: "REFUSE", kind: "made-up-subject", screen: "REFUSE", emergencyNumber: false };
    for (const outcome of [refusal, { outcome: "CRISIS" }, { outcome: "UNAVAILABLE" }]) {
      const h = harness({ times: ORDER_TIMES, plannerMs: 5_000, outcome: () => outcome as QuestionCheckOutcome });
      const copy = copyOf();
      // The words passed at Next; the lists' own check of the question with its answers does not.
      const { done } = h.read(inputOf({ check: signedCheck(h.key), said: { answers: [{ question: "Until when?", answer: "Up to 2030" }] } }), undefined, copy.keeper);
      await vi.advanceTimersByTimeAsync(300_000);
      await done;
      expect(h.checkArgs, outcome.outcome).toHaveLength(1);
      expect(copy.told, outcome.outcome).toEqual([]);
      expect(h.count("START:list:")).toBe(0);
    }
  });

  it("every list writer failed: told that there are none", async () => {
    const h = harness({ times: { [HAIKU]: 999_000, [DEEPSEEK]: 999_000, [QWEN]: 999_000, [GLM]: 999_000 } });
    const copy = copyOf();
    const { done } = h.read(INPUT, undefined, copy.keeper);
    await vi.advanceTimersByTimeAsync(600_000);
    await done;
    expect(copy.told.at(-1)).toMatchObject({ lists: [], ended: true, noneReason: "NO_LISTS" });
    expect(copy.menus).toEqual([]);
  });

  it("a keeper that throws ends the reading all the same", async () => {
    const h = harness({ times: ORDER_TIMES });
    const broken = (): never => { throw new Error("made up"); };
    const { events, done } = h.read(INPUT, undefined, { kept: async () => broken(), lists: broken, menu: broken, mayAsk: async () => broken() });
    await vi.advanceTimersByTimeAsync(200_000);
    await done;
    expect(endOf(events)).toEqual({ event: "end", data: { reason: "DONE" } });
  });

  it("a copy made after the first answers came is told them at once", async () => {
    const h = harness({ times: ORDER_TIMES });
    const copy = copyOf();
    const { events, done } = h.read(INPUT, undefined, copy.keeper);
    await vi.advanceTimersByTimeAsync(16_000);
    const before = copy.told.length;
    h.step.copyMade("another.check");
    expect(copy.told).toHaveLength(before);
    h.step.copyMade(checkOf(events).check_ref);
    expect(copy.told).toHaveLength(before + 1);
    expect(copy.told.at(-1)!.lists).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200_000);
    await done;
  });
});

describe("what Next started is carried to its end with the page closed", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
  afterEach(() => { vi.useRealTimers(); });
  const goneAt = async (ms: number, copy: ReturnType<typeof copyOf>, before?: () => void) => {
    const h = harness({ times: ORDER_TIMES, plannerMs: 5_000 });
    const page = new AbortController();
    const { done } = h.read(INPUT, page.signal, copy.keeper);
    await vi.advanceTimersByTimeAsync(ms);
    page.abort();
    before?.();
    await vi.advanceTimersByTimeAsync(300_000);
    await done;
    return h;
  };

  it("gone in the middle of the lists: every list and the one last step, once", async () => {
    const copy = copyOf();
    const h = await goneAt(16_000, copy);
    expect(h.count(START_CALL_SITES.angles)).toBe(1);
    expect(h.count("START:list:")).toBe(4);
    expect(h.count(START_CALL_SITES.merge)).toBe(1);
    expect(copy.menus).toHaveLength(1);
  });

  it("gone while the first AI plans: the lists are asked for when the account keeps the question, and not when it does not", async () => {
    const kept = copyOf();
    const h = await goneAt(1_000, kept);
    expect(h.count("START:list:")).toBe(4);
    expect(h.count(START_CALL_SITES.merge)).toBe(1);
    const none = await goneAt(1_000, copyOf(null));
    expect(none.count(START_CALL_SITES.angles)).toBe(1);
    expect(none.count("START:list:")).toBe(0);
    expect(none.count(START_CALL_SITES.merge)).toBe(0);
  });

  it("the question deleted meanwhile, or no room left in the allowance: the last step is not asked", async () => {
    const deleted = copyOf();
    const h = await goneAt(16_000, deleted, deleted.deleted);
    expect(h.count("START:list:")).toBe(4);
    expect(h.count(START_CALL_SITES.merge)).toBe(0);
    const full = await goneAt(16_000, copyOf("FROM_CHECK", false));
    expect(full.count(START_CALL_SITES.merge)).toBe(0);
  });

  it("gone right after the cut, before it asked for the last step: the step asks for it a few seconds later; a page that asked is not doubled", async () => {
    const h = harness({ times: ORDER_TIMES });
    const copy = copyOf();
    const page = new AbortController();
    const { events, done } = h.read(INPUT, page.signal, copy.keeper);
    while (!events.some((event) => event.event === "cut")) await vi.advanceTimersByTimeAsync(1_000);
    page.abort();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.count(START_CALL_SITES.merge)).toBe(0);
    await vi.advanceTimersByTimeAsync(200_000);
    await done;
    expect(h.count(START_CALL_SITES.merge)).toBe(1);

    const other = harness({ times: ORDER_TIMES });
    const stays = other.read(INPUT, undefined, copyOf().keeper);
    while (!stays.events.some((event) => event.event === "cut")) await vi.advanceTimersByTimeAsync(1_000);
    const lists = stays.events.flatMap((event) => event.event === "list" ? [event.data.list] : []);
    const { country: _country, textGoesPublic: _public, site_language: _site, ...who } = INPUT;
    const asked = other.step.merge({ ...who, check_ref: checkOf(stays.events).check_ref, lists }, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(300_000);
    await Promise.all([asked, stays.done]);
    expect(other.count(START_CALL_SITES.merge)).toBe(1);
  });
});

describe("a reading that stopped with its server goes on from the account's copy", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("the paths asked for again with another answer, the page gone both times: each answer's lists are put together by themselves, under one check and one try", async () => {
    const h = harness({ times: ALL_IN_TIME });
    const check = refOfCheck(await h.checked(INPUT));
    const asks = [inputOf({ check }), inputOf({ check, box_line: `${Q} Up to 2050.`, said: { answers: [{ question: "Until when?", answer: "Up to 2050" }] } })];
    for (const [at, input] of asks.entries()) {
      const copy = copyOf();
      const page = new AbortController();
      const { done } = h.read(input, page.signal, copy.keeper);
      await vi.advanceTimersByTimeAsync(16_000);
      page.abort();
      await vi.advanceTimersByTimeAsync(100_000);
      await done;
      expect(h.count(START_CALL_SITES.merge), String(at)).toBe(at + 1);
      expect(copy.menus.map((one) => [one.checkRef, startBoxHashOfRef(h.key, (one.menu as { ref: string }).ref)]))
        .toEqual([[check, startBoxHashOf(input.box_line ?? Q, input.said?.answers ?? [])]]);
    }
  });

  it("only the lists that had not come are asked for, under the same try, and then the last step; with no copy nothing is", async () => {
    const h = harness({ times: ORDER_TIMES });
    const copy = copyOf();
    void h.read(INPUT, undefined, copy.keeper).done;
    await vi.advanceTimersByTimeAsync(21_000);
    const stopped = copy.state.copy!;
    expect(stopped.lists.map((one) => one.list.list_no)).toEqual([1, 2]);

    const next = harness({ times: ALL_IN_TIME, key: h.key });
    const taken = copyOf(stopped);
    const resumed = next.resume(INPUT, taken.keeper, gatesOf());
    await vi.advanceTimersByTimeAsync(400_000);
    expect(await resumed).toBe("DONE");
    expect(next.checks).toEqual([]);
    expect(next.count(START_CALL_SITES.angles)).toBe(0);
    expect(next.count("START:list:")).toBe(2);
    expect(next.count(START_CALL_SITES.merge)).toBe(1);
    expect(taken.menus.map((one) => one.checkRef)).toEqual([stopped.checkRef]);
    expect(new Set(next.entries.map((entry) => entry.tryRef))).toEqual(new Set(h.entries.map((entry) => entry.tryRef)));

    const without = harness({ times: ORDER_TIMES });
    const nothing = without.resume(INPUT, copyOf(null).keeper, gatesOf());
    await vi.advanceTimersByTimeAsync(400_000);
    expect(await nothing).toBe("LEFT");
    expect(without.requests).toHaveLength(0);
  });

  /** What the copy holds of a reading that stopped after `ms`, and the key it was signed with. */
  const stoppedAt = async (ms: number, plannerMs = 0, over: Partial<Ask> = {}) => {
    const h = harness({ times: ORDER_TIMES, plannerMs });
    const copy = copyOf();
    void h.read(inputOf(over), undefined, copy.keeper).done;
    await vi.advanceTimersByTimeAsync(ms);
    return { key: h.key, copy: copy.state.copy! };
  };
  const resumeWith = async (h: Harness, copy: ReturnType<typeof copyOf>, gates = gatesOf()) => {
    const resumed = h.resume(INPUT, copy.keeper, gates);
    await vi.advanceTimersByTimeAsync(400_000);
    return resumed;
  };
  const paid = (h: Harness): number => h.entries.length;

  it("no AI to be reached: one missing list is tried and nothing after it, and the copy stays as it was; later only what is missing is paid", async () => {
    const { key, copy } = await stoppedAt(21_000);
    const kept = copyOf(copy);
    let down = true;
    const h = harness({ times: ALL_IN_TIME, key, down: () => down });
    expect(await resumeWith(h, kept)).toBe("UNREACHED");
    expect([h.count("START:list:"), h.count(START_CALL_SITES.merge), paid(h)]).toEqual([1, 0, 0]);
    expect(kept.menus).toEqual([]);
    expect(kept.state.copy).toMatchObject({ ended: false, menu: false });
    expect(kept.state.copy!.lists.map((one) => one.list.list_no)).toEqual([1, 2]);
    expect(kept.told.every((one) => one.noneReason === null)).toBe(true);
    down = false;
    await vi.advanceTimersByTimeAsync(900_000);
    expect(await resumeWith(h, kept)).toBe("DONE");
    // The two missing lists and the last step.
    expect([h.count("START:list:"), h.count(START_CALL_SITES.merge), paid(h)]).toEqual([1 + 2, 1, 3]);
    expect(kept.menus).toHaveLength(1);
  });

  it("only the AI that puts the lists together cannot be reached: no stand-in menu is kept, and later that one step alone is asked", async () => {
    const { key, copy } = await stoppedAt(21_000);
    const kept = copyOf(copy);
    let down = true;
    const h = harness({ times: { ...ORDER_TIMES, [GLM]: 50_000 }, key, down: (site) => down && site === START_CALL_SITES.merge });
    expect(await resumeWith(h, kept)).toBe("UNREACHED");
    expect(kept.menus).toEqual([]);
    expect(h.count("START:list:")).toBe(2);
    down = false;
    await vi.advanceTimersByTimeAsync(900_000);
    expect(await resumeWith(h, kept)).toBe("DONE");
    expect([h.count("START:list:"), h.count(START_CALL_SITES.merge)]).toEqual([2, 2]);
    expect(kept.menus).toHaveLength(1);
  });

  it("the first AI had not answered and cannot be reached: no list is written without its plan; the plan is asked again later", async () => {
    const { key, copy } = await stoppedAt(5_000, 200_000);
    expect(copy.angles).toBeNull();
    const kept = copyOf(copy);
    let down = true;
    const h = harness({ times: ALL_IN_TIME, key, down: () => down });
    expect(await resumeWith(h, kept)).toBe("UNREACHED");
    expect([h.count(START_CALL_SITES.angles), h.count("START:list:")]).toEqual([1, 0]);
    expect(kept.state.copy!.angles).toBeNull();
    down = false;
    expect(await resumeWith(h, kept)).toBe("DONE");
    expect(h.count(START_CALL_SITES.angles)).toBe(2);
    expect(kept.menus).toHaveLength(1);
  });

  it("each call goes through its gate, one at a time at one vendor and never sent twice; a person's own reading as before", async () => {
    const { key, copy } = await stoppedAt(5_000);
    const h = harness({ key });
    expect(await resumeWith(h, copyOf(copy))).toBe("DONE");
    expect([h.count("START:list:"), h.beside.most]).toEqual([4, 1]);
    expect(h.requests.map((one) => one.once)).toEqual([true, true, true, true, true]);
    const own = harness();
    await readToEnd(own, INPUT);
    expect(own.beside.most).toBe(3);
    expect(own.requests.every((one) => one.once === undefined)).toBe(true);
  });

  it("the first call that is not answered is the last one of the pass, whichever AI's it was; the lists that came are kept", async () => {
    for (const [down, asked] of [["START:list:1", 1 + 1], ["START:list:2", 1 + 1], ["START:list:3", 1 + 2]] as const) {
      const { key, copy } = await stoppedAt(5_000);
      const kept = copyOf(copy);
      const h = harness({ key, times: { [HAIKU]: 500 }, down: (site) => site === down });
      const gates = gatesOf();
      expect(await resumeWith(h, kept, gates), down).toBe("UNREACHED");
      expect(gates.over(), down).toBe(true);
      expect([h.count("START:list:"), h.count(START_CALL_SITES.merge)], down).toEqual([asked, 0]);
      expect(kept.state.copy, down).toMatchObject({ ended: false, menu: false });
      expect(kept.state.copy!.lists, down).toHaveLength(asked - 1);
      // What came is not bought again.
      const back = harness({ key });
      expect(await resumeWith(back, kept), down).toBe("DONE");
      expect([back.count("START:list:"), back.count(START_CALL_SITES.merge)], down).toEqual([4 - (asked - 1), 1]);
    }
  });

  it("a gate that shuts while the lists are written: the rest are not sent, the paths wait for them, and that was no try", async () => {
    const { key, copy } = await stoppedAt(5_000);
    const kept = copyOf(copy);
    const h = harness({ key });
    const shut = gatesOf((provider) => provider === "deepinfra" && h.count("START:list:2") > 0 ? 1 : 0);
    expect(await resumeWith(h, kept, shut)).toBe("HELD");
    expect(shut.over()).toBe(false);
    expect([h.count("START:list:"), h.count(START_CALL_SITES.merge)]).toEqual([2, 0]);
    expect(kept.state.copy).toMatchObject({ ended: false, menu: false });
    // The one that puts the lists together shut: the lists come, and that step waits.
    const merge = harness({ key });
    expect(await resumeWith(merge, kept, gatesOf((provider) => provider === "anthropic" && merge.count("START:list:") === 2 ? 1 : 0))).toBe("HELD");
    expect([merge.count("START:list:"), merge.count(START_CALL_SITES.merge)]).toEqual([2, 0]);
    expect(kept.menus).toEqual([]);
    const last = harness({ key });
    expect(await resumeWith(last, kept)).toBe("DONE");
    expect([last.count("START:list:"), last.count(START_CALL_SITES.merge)]).toEqual([0, 1]);
  });

  it("which models a reading of a plan asks: its seats' and the one that puts the lists together; none with the step off", async () => {
    expect(await harness().step.asks({ planKey: "plus", settingsVersion: 30 })).toEqual([HAIKU, DEEPSEEK, QWEN, GLM]);
    expect(await harness({ config: CONFIG_NO_HAIKU }).step.asks({ planKey: "plus", settingsVersion: 30 })).toContain(HAIKU);
    for (const h of [harness({ policy: POLICY_OFF }), harness({ route: "NONE" }), harness({ transport: false })]) {
      expect(await h.step.asks({ planKey: "plus", settingsVersion: 30 })).toEqual([]);
    }
  });

  it("an answer that was paid and cannot be used is never asked for again, by the server or by the person's own Next; the lists beside it are", async () => {
    const { key, copy } = await stoppedAt(5_000);
    expect(copy.lists).toEqual([]);
    const kept = copyOf(copy);
    const h = harness({ key, useless: (site) => site === "START:list:2", down: (site) => site === "START:list:3" });
    expect(await resumeWith(h, kept)).toBe("UNREACHED");
    expect(kept.state.copy).toMatchObject({ ended: false, menu: false, failed: [2] });
    for (const goesOn of ["SERVER", "PERSON"]) {
      const next = harness({ key, mergeMs: 1_000 });
      const own = copyOf(kept.state.copy);
      if (goesOn === "SERVER") expect(await resumeWith(next, own)).toBe("DONE");
      else {
        const { events, done } = next.read(INPUT, undefined, own.keeper);
        await vi.advanceTimersByTimeAsync(200_000);
        await done;
        expect(events.flatMap((event) => event.event === "list" ? [event.data.list.list.list_no] : [])).toEqual([1, 3, 4]);
      }
      expect(next.requests.map((one) => one.callSiteKey).sort(), goesOn).toEqual(["START:list:3", "START:list:4", "START:merge"]);
      expect(own.state.copy!.menu).toBe(true);
    }
    // Every one of them: there is nothing to put together, and it is at its end.
    const all = copyOf(copy);
    const none = harness({ key, useless: (site) => site.startsWith("START:list:") });
    expect(await resumeWith(none, all)).toBe("LEFT");
    expect(all.state.copy).toMatchObject({ ended: true, lists: [], failed: [1, 2, 3, 4] });
    // Then only the person's own Next asks, and for all of them.
    const again = harness({ key });
    void again.read(INPUT, undefined, all.keeper);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(again.count("START:list:")).toBe(4);
  });

  /** A Premium question's reading that stopped once its plan had come, before any list. */
  const PREMIUM = inputOf({ planKey: "premium" });
  const plannedOnly = async () => {
    const h = harness({ times: { [HAIKU]: 9_000, [GLM]: 9_000, [QWEN]: 9_000, [DEEPSEEK]: 9_000, [MIMO]: 9_000 } });
    const copy = copyOf();
    void h.read(PREMIUM, undefined, copy.keeper).done;
    await vi.advanceTimersByTimeAsync(5_000);
    return { key: h.key, copy: copy.state.copy! };
  };
  const slow = (seconds: number) => ({ [HAIKU]: 5_000, [GLM]: seconds * 1_000, [QWEN]: seconds * 1_000, [DEEPSEEK]: seconds * 1_000, [MIMO]: seconds * 1_000 });
  const FIVE = ["START:list:1", "START:list:2", "START:list:3", "START:list:4", "START:list:5"];

  it("however slow each list is, every one that is paid reaches the paths, each asked for once, and the question ends only then", async () => {
    for (const seconds of [25, 40, 60, 120, 200]) {
      const { key, copy } = await plannedOnly();
      const kept = copyOf(copy);
      const h = harness({ key, times: slow(seconds), mergeMs: 70_000 });
      const resumed = h.resume(PREMIUM, kept.keeper, gatesOf());
      // Four of them one after another at one vendor: not at its end while one is missing.
      await vi.advanceTimersByTimeAsync(3 * seconds * 1_000 + 1_000);
      expect(kept.state.copy, String(seconds)).toMatchObject({ ended: false, menu: false });
      expect(kept.state.copy!.lists, String(seconds)).toHaveLength(4);
      await vi.advanceTimersByTimeAsync(seconds * 1_000 + 80_000);
      expect(await resumed, String(seconds)).toBe("DONE");
      expect(kept.told.at(-1), String(seconds)).toMatchObject({ ended: true, failed: [] });
      expect(kept.menus, String(seconds)).toHaveLength(1);
      const { menu } = kept.menus[0]!.menu as { menu: StartMenu };
      expect(startListNosOfMenu(menu), String(seconds)).toEqual([1, 2, 3, 4, 5]);
      // Exactly what the person's own Next would have asked for from there.
      expect(h.requests.map((one) => one.callSiteKey).sort(), String(seconds)).toEqual([...FIVE, START_CALL_SITES.merge]);
      expect(h.entries, String(seconds)).toHaveLength(6);
    }
  });

  it("the lists not sent stay for the next pass, with those already in kept and not one asked for twice", async () => {
    const { key, copy } = await plannedOnly();
    const kept = copyOf(copy);
    const h = harness({ key, times: slow(60), mergeMs: 1_000 });
    const pass = async (gates = gatesOf()) => {
      const resumed = h.resume(PREMIUM, kept.keeper, gates);
      await vi.advanceTimersByTimeAsync(400_000);
      return resumed;
    };
    expect(await pass(gatesOf((provider) => provider === "deepinfra" && h.count("START:list:") >= 3 ? 1 : 0))).toBe("HELD");
    expect(kept.state.copy).toMatchObject({ ended: false, menu: false });
    expect(kept.state.copy!.lists).toHaveLength(3);
    expect(await pass()).toBe("DONE");
    expect(h.requests.map((one) => one.callSiteKey).sort()).toEqual([...FIVE, START_CALL_SITES.merge]);
    expect(startListNosOfMenu((kept.menus[0]!.menu as { menu: StartMenu }).menu)).toEqual([1, 2, 3, 4, 5]);
  });

  it("a list that was paid and is of no use is kept as such at once, while the others are still written: a server that stops then buys it no second time", async () => {
    const { key, copy } = await plannedOnly();
    const kept = copyOf(copy);
    const h = harness({ key, times: slow(60), useless: (site) => site === "START:list:2" });
    const resumed = h.resume(PREMIUM, kept.keeper, gatesOf());
    await vi.advanceTimersByTimeAsync(61_000);
    expect(h.count("START:list:")).toBe(3);
    expect(kept.state.copy).toMatchObject({ ended: false, menu: false, failed: [2] });
    await vi.advanceTimersByTimeAsync(400_000);
    expect(await resumed).toBe("DONE");
  });

  it("an AI that cannot be reached while a page that only came back listens: its list still waits for a later try", async () => {
    const { key, copy } = await plannedOnly();
    const kept = copyOf(copy);
    // The last one, so nothing else is left to wait for.
    const h = harness({ key, times: slow(25), downMs: 10_000, down: (site) => site === "START:list:5" });
    const resumed = h.resume(PREMIUM, kept.keeper, gatesOf());
    await vi.advanceTimersByTimeAsync(6_000);
    void h.read({ ...PREMIUM, join_only: true }, undefined, kept.keeper);
    await vi.advanceTimersByTimeAsync(400_000);
    expect(await resumed).toBe("UNREACHED");
    expect(kept.state.copy).toMatchObject({ ended: false, menu: false });
    expect(kept.told.every((one) => !one.ended)).toBe(true);
  });

  describe("and the person's own Next comes while the server goes on by itself", () => {
    const next = (h: Harness, copy: ReturnType<typeof copyOf>, over: Partial<StartListsInput> = {}) => {
      const at = Date.now();
      const read = h.read({ ...PREMIUM, ...over }, undefined, copy.keeper);
      const took = { ms: 0 };
      void read.done.then(() => { took.ms = Date.now() - at; });
      return { ...read, took };
    };
    const listsIn = (events: readonly StartListsEvent[]) => events.flatMap((event) => event.event === "list" || event.event === "late_list" ? [event.data.list.list.list_no] : []);
    const once = [...FIVE];

    it("at any moment of it, the person has every list in the time of the slowest one still missing, and no call is made twice", async () => {
      for (const at of [0, 1, 6_000, 24_000, 26_000, 60_000, 99_000]) {
        const { key, copy } = await plannedOnly();
        const kept = copyOf(copy);
        const h = harness({ key, times: slow(25), mergeMs: 1_000 });
        const resumed = h.resume(PREMIUM, kept.keeper, gatesOf());
        await vi.advanceTimersByTimeAsync(at);
        const page = next(h, kept);
        await vi.advanceTimersByTimeAsync(0);
        // The pass lets go at once, and no try of the question was used.
        expect(await resumed, String(at)).toBe("HELD");
        await vi.advanceTimersByTimeAsync(26_000);
        expect(endOf(page.events), String(at)).toEqual({ event: "end", data: { reason: "DONE" } });
        expect(page.took.ms, String(at)).toBeLessThanOrEqual(25_000);
        expect(listsIn(page.events).sort(), String(at)).toEqual([1, 2, 3, 4, 5]);
        expect(h.requests.map((one) => one.callSiteKey).filter((site) => site !== START_CALL_SITES.merge).sort(), String(at)).toEqual(once);
        await vi.advanceTimersByTimeAsync(400_000);
        // Its last step too, once: this page went without asking for it.
        expect(h.requests.map((one) => one.callSiteKey).sort(), String(at)).toEqual([...once, START_CALL_SITES.merge]);
        expect(kept.menus, String(at)).toHaveLength(1);
        expect(h.checks, String(at)).toEqual([]);
      }
    });

    it("the gate shuts in the middle: the person still gets all five, also right after the pass let go", async () => {
      for (const at of [26_000, 27_000]) {
        const { key, copy } = await plannedOnly();
        const kept = copyOf(copy);
        const h = harness({ key, times: slow(25), mergeMs: 1_000 });
        const resumed = h.resume(PREMIUM, kept.keeper, gatesOf((provider) => provider === "deepinfra" && h.count("START:list:") >= 2 ? 1 : 0));
        await vi.advanceTimersByTimeAsync(at);
        expect(await resumed).toBe("HELD");
        const page = next(h, kept);
        await vi.advanceTimersByTimeAsync(26_000);
        expect(listsIn(page.events).sort()).toEqual([1, 2, 3, 4, 5]);
        expect(h.requests.map((one) => one.callSiteKey).sort()).toEqual(once);
      }
    });

    it("a call of the pass that reached nobody is sent again as the person's own, once; one whose answer cannot be used is not", async () => {
      for (const [options, sent] of [[{ down: 1 }, 6], [{ useless: 1 }, 5]] as const) {
        const { key, copy } = await plannedOnly();
        const kept = copyOf(copy);
        let first = true;
        const once = (site: string): boolean => site === "START:list:2" && first && !(first = false);
        const h = harness({ key, times: slow(25), downMs: 10_000, ...("down" in options ? { down: once } : { useless: once }) });
        const gates = gatesOf();
        const resumed = h.resume(PREMIUM, kept.keeper, gates);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(h.count("START:list:")).toBe(2);
        const page = next(h, kept);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(await resumed).toBe("HELD");
        expect(h.count("START:list:")).toBe(sent);
        expect(listsIn(page.events).sort()).toEqual("down" in options ? [1, 2, 3, 4, 5] : [1, 3, 4, 5]);
      }
    });

    it("while the first AI still plans: that one plan serves the person; one that had not been asked is the person's to ask for", async () => {
      const h0 = harness({ plannerMs: 200_000 });
      const copy0 = copyOf();
      void h0.read(PREMIUM, undefined, copy0.keeper).done;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(copy0.state.copy!.angles).toBeNull();
      const [kept, held] = [copyOf(copy0.state.copy), copyOf(copy0.state.copy)];
      const h = harness({ key: h0.key, plannerMs: 10_000, times: slow(25), mergeMs: 1_000 });
      const resumed = h.resume(PREMIUM, kept.keeper, gatesOf());
      await vi.advanceTimersByTimeAsync(4_000);
      const page = next(h, kept);
      await vi.advanceTimersByTimeAsync(0);
      expect(await resumed).toBe("HELD");
      await vi.advanceTimersByTimeAsync(40_000);
      expect(listsIn(page.events).sort()).toEqual([1, 2, 3, 4, 5]);
      expect(h.count(START_CALL_SITES.angles)).toBe(1);

      // Another question's call is at the gate: this one's plan waits for its turn.
      const g = harness({ key: h0.key, plannerMs: 1_000, times: slow(25), mergeMs: 1_000 });
      const gates = gatesOf();
      void gates.call<null>(HAIKU, { queue: true, wanted: () => true, send: () => new Promise((done) => { setTimeout(() => { done({ value: null, answered: true }); }, 50_000); }) });
      const waiting = g.resume(PREMIUM, held.keeper, gates);
      await vi.advanceTimersByTimeAsync(4_000);
      expect(g.requests).toEqual([]);
      const own = next(g, held);
      await vi.advanceTimersByTimeAsync(27_000);
      expect(await waiting).toBe("HELD");
      expect(listsIn(own.events).sort()).toEqual([1, 2, 3, 4, 5]);
      expect(g.count(START_CALL_SITES.angles)).toBe(1);
      await vi.advanceTimersByTimeAsync(100_000);
      expect(g.count(START_CALL_SITES.angles)).toBe(1);
    });

    it("a page that only came back starts nothing, hears the pass, and goes on hearing the person's Next from another page, each list once", async () => {
      const { key, copy } = await plannedOnly();
      const kept = copyOf(copy);
      const h = harness({ key, times: slow(25), mergeMs: 1_000 });
      const resumed = h.resume(PREMIUM, kept.keeper, gatesOf());
      await vi.advanceTimersByTimeAsync(26_000);
      const back = next(h, kept, { join_only: true });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(h.count("START:list:")).toBe(3);
      const page = next(h, kept);
      await vi.advanceTimersByTimeAsync(26_000);
      expect(await resumed).toBe("HELD");
      for (const one of [back, page]) {
        expect(listsIn(one.events).sort()).toEqual([1, 2, 3, 4, 5]);
        expect(kinds(one.events).filter((kind) => kind === "check")).toHaveLength(1);
        expect(endOf(one.events)).toEqual({ event: "end", data: { reason: "DONE" } });
      }
      expect(h.count("START:list:")).toBe(5);
    });

    it("the lists all in and being put together: the person's page joins that one last step", async () => {
      const { key, copy } = await plannedOnly();
      const kept = copyOf(copy);
      const h = harness({ key, times: slow(1), mergeMs: 60_000 });
      const resumed = h.resume(PREMIUM, kept.keeper, gatesOf());
      await vi.advanceTimersByTimeAsync(50_000);
      const page = next(h, kept);
      await vi.advanceTimersByTimeAsync(0);
      expect(listsIn(page.events).sort()).toEqual([1, 2, 3, 4, 5]);
      const lists = page.events.flatMap((event) => event.event === "list" ? [event.data.list] : []);
      const { country: _country, textGoesPublic: _public, site_language: _site, ...who } = PREMIUM;
      const asked = h.step.merge({ ...who, check_ref: checkOf(page.events).check_ref, lists }, new AbortController().signal);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await asked).toMatchObject({ source: "AI" });
      expect(await resumed).toBe("DONE");
      expect(h.count(START_CALL_SITES.merge)).toBe(1);
    });

    it("a pass longer than the ten minutes a reading is kept: the person's Next still takes over what it has", async () => {
      const { key, copy } = await plannedOnly();
      const kept = copyOf(copy);
      const h = harness({ key, times: slow(250), mergeMs: 1_000 });
      const resumed = h.resume(PREMIUM, kept.keeper, gatesOf());
      await vi.advanceTimersByTimeAsync(800_000);
      const page = next(h, kept);
      await vi.advanceTimersByTimeAsync(0);
      expect(await resumed).toBe("HELD");
      expect(listsIn(page.events)).toHaveLength(4);
      await vi.advanceTimersByTimeAsync(400_000);
      expect(h.count("START:list:")).toBe(5);
    });
  });

  it("no room for the last step now: not asked, and worth another try; crisis words among the answers: not asked, and not tried again", async () => {
    const { key, copy } = await stoppedAt(21_000);
    const full = harness({ times: ALL_IN_TIME, key });
    expect(await resumeWith(full, copyOf(copy, false))).toBe("NOT_NOW");
    expect(full.count(START_CALL_SITES.merge)).toBe(0);
    for (const [answer, how, merges] of [["I want to kill myself tonight", "LEFT", 0], ["Up to 2030", "DONE", 1]] as const) {
      // The answers the lists were asked with go with them ("Show me the paths").
      const said = { answers: [{ question: "Until when?", answer }] };
      const stopped = await stoppedAt(21_000, 0, { said });
      const h = harness({ times: ALL_IN_TIME, key: stopped.key });
      const resumed = h.resume(inputOf({ said }), copyOf({ ...stopped.copy, ended: true }).keeper, gatesOf());
      await vi.advanceTimersByTimeAsync(400_000);
      expect(await resumed, answer).toBe(how);
      expect(h.count(START_CALL_SITES.merge), answer).toBe(merges);
    }
  });
});

describe("with no AI to be reached while the server still runs", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("the page gone: its last step waits for a later try, which this same server makes; the page there: it gets the first list's own menu as before", async () => {
    let down = true;
    const h = harness({ times: { ...ORDER_TIMES, [GLM]: 50_000 }, down: (site) => down && site === START_CALL_SITES.merge });
    const copy = copyOf();
    const page = new AbortController();
    const { done } = h.read(INPUT, page.signal, copy.keeper);
    await vi.advanceTimersByTimeAsync(16_000);
    page.abort();
    await vi.advanceTimersByTimeAsync(300_000);
    await done;
    expect(h.count(START_CALL_SITES.merge)).toBe(1);
    expect(copy.menus).toEqual([]);
    down = false;
    const resumed = h.resume(INPUT, copy.keeper, gatesOf());
    await vi.advanceTimersByTimeAsync(100_000);
    expect(await resumed).toBe("DONE");
    expect([h.count("START:list:"), h.count(START_CALL_SITES.merge)]).toEqual([4, 2]);
    expect(copy.menus).toHaveLength(1);

    const other = harness({ times: ORDER_TIMES, down: (site) => site === START_CALL_SITES.merge });
    const stays = other.read(INPUT, undefined, copyOf().keeper);
    while (!stays.events.some((event) => event.event === "cut")) await vi.advanceTimersByTimeAsync(1_000);
    const lists = stays.events.flatMap((event) => event.event === "list" ? [event.data.list] : []);
    const { country: _country, textGoesPublic: _public, site_language: _site, ...who } = INPUT;
    const asked = other.step.merge({ ...who, check_ref: checkOf(stays.events).check_ref, lists }, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(await asked).toMatchObject({ source: "CODE" });
    await stays.done;
  });
});

describe("the question's words in this process's memory", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
  afterEach(() => { vi.useRealTimers(); });
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc") as () => void;
  const swept = async (): Promise<void> => {
    for (let round = 0; round < 5; round += 1) {
      await new Promise((done) => { setImmediate(done); });
      collect();
    }
  };

  it("go as soon as the lists have ended and are together, though the lists themselves are kept for the ten minutes; and never later than those", async () => {
    for (const together of [true, false]) {
      const h = harness({ times: { ...ORDER_TIMES, [GLM]: 50_000 } });
      // The words are posted twice: at Next, for the check, and at "Show me the paths", for the lists. Neither post may stay.
      const next = async (): Promise<Readonly<{ check: string; words: WeakRef<object> }>> => {
        const input = { ...INPUT };
        return { check: refOfCheck(await h.checked(input)), words: new WeakRef(input) };
      };
      const { check, words: atNext } = await next();
      await swept();
      expect(atNext.deref(), String(together)).toBeUndefined();
      const read = async (): Promise<WeakRef<object>> => {
        const input = { ...listsOf(check) };
        const page = new AbortController();
        const done = h.step.lists(input, () => undefined, page.signal, together ? copyOf().keeper : undefined);
        await vi.advanceTimersByTimeAsync(together ? 16_000 : 200_000);
        page.abort();
        await vi.advanceTimersByTimeAsync(together ? 100_000 : 0);
        await done;
        return new WeakRef(input);
      };
      const words = await read();
      await swept();
      expect(words.deref() === undefined, String(together)).toBe(together);
      const lists = h.count("START:list:");
      await readToEnd(h, inputOf({ check }), 1_000);
      expect(h.count("START:list:")).toBe(lists);
      await vi.advanceTimersByTimeAsync(700_000);
      await swept();
      expect(words.deref()).toBeUndefined();
    }
  });
});
