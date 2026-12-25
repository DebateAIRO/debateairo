/**
 * The site's own server for the part before Start (of a debate, and of a dig: its brief and its picks put together), with every AI stood in and COUNTED: the real API (buildApi) over the real start step,
 * the real clarifying port and the real saved-question service, listening on this computer. Only the AIs' answers, the database (a store
 * in memory) and the account's settings are stood in, so "how many AIs were asked" is the server's own answer, its ten-minute memory
 * included. `hold(kind)` keeps an AI's answer back until `letGo(kind)`, so a page can be reloaded while the AIs are still writing;
 * `restarted()` ends the server's process: an answer still held then never comes, and nothing asked before Start is remembered.
 */
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { setImmediate as soon } from "node:timers/promises";
import { buildApi, type AdmissionView, type AskApplication } from "@debateai/api";
import type { AskClarifyChargeEntry, LanguageCheckSpendEntry, PreStartChargeEntry } from "@debateai/budget";
import type { FundingBasis } from "@debateai/kernel";
import type { Answer, AnswerStory, AskRequest, PublicDebate, StartListsEvent } from "@debateai/contract";
import { MemorySavedQuestionKeyStore, generateDek } from "../../packages/crypto/src/index.js";
import type { MapCallOutcome, MapCallRequest, StartStepTiming } from "@debateai/map";
import {
  PREVIEW_REVIEWED_PROVIDER_REFS, PreviewGateUnsent, parsePreviewProviderTestConfig, parseProviderDiscoveryTargets, previewModelRow, previewTargetJsonRow,
  type ProviderDiscoveryTarget
} from "@debateai/providers";
import {
  BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, debateShapePolicyStartValues, debateShapeStartStepStartValues, withEndGamePolicy
} from "@debateai/register";
import { createAskClarify } from "../../apps/api/src/ask-clarify.js";
import type { CheckCharges } from "../../apps/api/src/check-charge.js";
import { createDigBrief } from "../../apps/api/src/dig-brief.js";
import type { AskQuestionCheck } from "../../apps/api/src/question-check/ask-gate.js";
import type { QuestionLanguageLock, QuestionLanguagePort } from "../../apps/api/src/question-language/decider.js";
import { createSavedQuestionService } from "../../apps/api/src/saved-questions/service.js";
import type { BeforeStartLinks } from "../../apps/api/src/start-step/before-start.js";
import { createStartCharges } from "../../apps/api/src/start-step/charge.js";
import { createStartGates } from "../../apps/api/src/start-step/gates.js";
import { createPersonGates, type PersonGatePorts } from "@debateai/providers";
import { startModelOfSeat } from "../../apps/api/src/start-step/seats.js";
import { newStartStepKey } from "../../apps/api/src/start-step/signing.js";
import { createStartStep } from "../../apps/api/src/start-step/step.js";
import { preStartKindOfCallSite, type StartTransport } from "../../apps/api/src/start-step/transport.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders, type TestHttpIdentity } from "./httpSession.js";
import { FakeSavedQuestionStore, MemoryUserDekStore, SAVED_ACTIVE } from "./saved-questions.js";

const HAIKU = "claude-haiku-5-5";
const LINE_UP = [HAIKU, "zai-org/GLM-5.3-Flash", "Qwen/Qwen3.8-Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017", "XiaomiMiMo/MiMo-V2.6-Pro"];
const realImmediate = globalThis.setImmediate;
const PLANS = billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.sourceRef);
/** Made-up prices and counts: never a real figure. */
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
const CONFIG = parsePreviewProviderTestConfig(JSON.stringify({
  deployment: "v3-preview", requested_thinking_level: "high", scope_id: "before-start-fixture",
  budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock", anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget-v1.sock",
  free_model_ids: LINE_UP.slice(0, 2), premium_model_ids: LINE_UP
}))!;
const LOCK: QuestionLanguageLock = Object.freeze({ language: Object.freeze({ code: "en", name: "English" }), source: "ELD_SITE" as const, siteLanguage: "en",
  rewriteAccepted: false, originalQuestionLine: null, trace: Object.freeze({ eld: null, fast: null, contractHash: null }), recordCode: "ELD_SITE", localReason: null });

export type AiKind = "ANGLES" | "LIST" | "MERGE" | "MERGE_LATE" | "COMBINE" | "FIT" | "CLARIFY" | "BRIEF";
/** The run behind the public debate of a test. */
const PUBLIC_RUN = "44444444-4444-4444-8444-444444444444";
type Material = readonly Readonly<{ name: string; content: string }>[];
const fieldOf = (material: Material, name: string): unknown => JSON.parse(material.find((entry) => entry.name === name)?.content ?? "null");
const TITLES = ["Queues at the old pier", "Ferries in the winter", "Building costs"];
const idsOf = (material: Material, name: string): string[] => (fieldOf(material, name) as { id: string }[]).map((one) => one.id);

function replyOf(kind: AiKind, request: MapCallRequest<unknown>): string {
  const material = request.spec.material;
  if (kind === "ANGLES") return JSON.stringify({ question_language: "en", angles: [
    { angle_id: "against", kind: "OPPOSITE_CASE", label: "The case against a second pier", focus: "Why a second pier could be a mistake." },
    { angle_id: "worry", kind: "ASKER_WORRY", label: "What the town is worried about", focus: "What the people asking are afraid of." },
    { angle_id: "do", kind: "PRACTICAL", label: "What building it would take", focus: "What building and running it would need." },
    { angle_id: "winter", kind: "SPECIFIC", label: "The quiet winter months", focus: "How the pier is used when few ferries run." }] });
  if (kind === "LIST") {
    const angles = fieldOf(material, "angles") as { angle_id: string }[];
    return JSON.stringify({ paths: TITLES.map((title, at) => ({ angle_id: angles[at % angles.length]!.angle_id, title: `${title} ${request.seat.aiRef}`.slice(0, 60),
      question: `Would ${title.toLowerCase()} change whether the second pier is worth building?`, why: "It decides whether the second pier pays off for the town." })) });
  }
  if (kind === "MERGE") return JSON.stringify({ repeats: [], cards: [], suggestions: [],
    paths: idsOf(material, "suggestions").map((id) => ({ ids: [id], title: null, question: null })) });
  if (kind === "MERGE_LATE") return JSON.stringify({ repeats: [], fits: [],
    paths: idsOf(material, "new_suggestions").map((id) => ({ ids: [id], title: null, question: null })) });
  if (kind === "COMBINE") return JSON.stringify({ title: "Queues and winters together", question: "Would the queues and the winters, taken together, decide it?" });
  return JSON.stringify({ fits: null });
}

type Provider = "anthropic" | "deepinfra";
/** The gates the calls go through: told of each call and whether its vendor was reached, and asked for their state (real-gates.ts: the real ones). */
export interface StandInGates {
  readonly ports: NonNullable<Parameters<typeof createStartGates>[0]>;
  /** How many calls each gate takes beside each other. */
  readonly places: number;
  sent(provider: string, model: string, reached: boolean): Promise<void>;
}
/** Gates that count as the real ones do: calls never reached with no answer in between, the fifth of which stops the gate. */
function countingGates(): StandInGates & Readonly<{ counts: Record<Provider, number> }> {
  const counts: Record<Provider, number> = { anthropic: 0, deepinfra: 0 };
  const port = (provider: Provider) => ({ state: async () => ({ provider, state: counts[provider] >= 5 ? "halted" : "active", windowOpen: true,
    counts: { unsent_streak: counts[provider], in_flight: 0 } }) as never });
  return { counts, places: 10, ports: { anthropic: port("anthropic"), deepinfra: port("deepinfra") },
    sent: async (provider, _model, reached) => { counts[provider as Provider] = reached ? 0 : counts[provider as Provider] + 1; } };
}

export const CLARIFY_WHEN = "Until when?";
export const CLARIFY_OUTCOME = "What should the answer give you?";

export async function beforeStartServer(options: Readonly<{
  /** The clarifying AI also writes the outcome question (CLARIFY_OUTCOME), asked under the real sealed instruction. */
  outcome?: boolean;
  /** That question's first answer is the one assumed for a person who gives none. */
  outcomeAssumed?: boolean;
  /** The clarifying calls one person may make (made up; ample when not given). */
  clarifyLimits?: Readonly<{ perHour: number; perDay: number }>;
  /** Which kept questions are away because their debates wait (0293's rows). */
  waiting?: Parameters<typeof createSavedQuestionService>[0]["waiting"];
  /** false: a server from before the kept copy was finished by itself. */
  finishesKept?: boolean;
  /** The server also takes a Start: the start step on for its settings version, the ask accepted (`started`), and the question check there. */
  takesStart?: boolean;
  identities?: readonly TestHttpIdentity[]; gates?: StandInGates;
  /** The language check and the question check ask their AIs too, through the guard: the first AI, once more when it was not reached, then the backup. */
  checksAsk?: boolean;
  /** The two checks as the site runs them (checks-with-counts.ts), and where they are counted. Not given: stand-ins that cost nothing. */
  checks?: Readonly<{ questionCheck: AskQuestionCheck; questionLanguage: QuestionLanguagePort; charges: CheckCharges }>;
  /** The start step's own deadlines, where a test cannot wait for the site's. */
  timing?: Readonly<Partial<Record<keyof StartStepTiming, number>>>;
  /** The wait until a gate's reading counts a call (stand-in gates count it at once). */
  gatePause?: (ms: number) => Promise<void>;
  /** Which of several servers makes the pass (the database's lock); none given: this is the only one. */
  oneAtATime?: <T>(pass: (mine: () => boolean) => Promise<T>) => Promise<T | null>;
  /** The money, where a test looks at it: what each paid call records, the giving at Start, and the application that takes the Start. */
  money?: Readonly<{
    record: (entry: AskClarifyChargeEntry | PreStartChargeEntry) => Promise<void>; recordSite?: (entry: LanguageCheckSpendEntry) => Promise<void>; beforeStart?: BeforeStartLinks; application?: Partial<AskApplication>;
    /** The clarifying call's reservation, made on the person's request before the call. */
    reserve?: Parameters<typeof createAskClarify>[0]["reserve"];
  }>;
  /** Somebody else's public debates, as the routes read them. A dig's points on one go through the gates as a press on it does. */
  publicTree?: unknown;
  /** What the process before it left: the database, the folder of keys, the key it signed with and its person. */
  from?: Readonly<{ maria: TestHttpIdentity; store: FakeSavedQuestionStore; keys: MemorySavedQuestionKeyStore; key: ReturnType<typeof newStartStepKey> }>;
  /** The debates a dig is asked for: each run's answer and story as its owner reads them, a public debate, and the brief its AI writes. */
  digs?: Readonly<{ answer?: (runId: string) => Answer; story?: () => AnswerStory; publicDebate?: PublicDebate; brief: object }>;
}> = {}) {
  const maria = options.from?.maria ?? testHttpIdentity("before-start-maria");
  const identities = [maria, ...(options.identities ?? [])];
  const key = options.from?.key ?? newStartStepKey();
  const asked: { kind: AiKind; line: string }[] = [];
  const held = new Map<AiKind, Array<() => void>>();
  /** The AIs of these kinds, or of these vendors, cannot be reached: each call ends at once, unanswered and unpaid. Each time one was sent is counted apart, as nothing was bought. */
  const outOfReach = new Set<AiKind | Provider>();
  const standIns = countingGates();
  const gates = options.gates ?? standIns;
  // The guard every call before Start goes through, over the same gates. Without a wait of the test's own, its waits take no time but pass.
  let waited = 0;
  const guarded = Object.fromEntries(Object.entries(gates.ports).map(([gate, port]) => [gate, { state: () => port!.state(), places: async () => gates.places }]));
  const personGates = createPersonGates(guarded as PersonGatePorts, options.gatePause ?? (async (ms) => { waited += ms; await soon(); }), () => Date.now() + waited);
  let unanswered = 0;
  /** A call whose vendor cannot be reached, as its gate and the page's road see it. */
  const unreached = (provider: Provider, model: string): Promise<never> => personGates.send(provider, async () => {
    unanswered += 1;
    await gates.sent(provider, model, false);
    throw new PreviewGateUnsent();
  });
  let clarifyCharged = 0;
  let clarifySitePaid = 0;
  let startSitePaid = 0;
  let briefCharged = 0;
  let briefSitePaid = 0;
  const answered = (kind: AiKind): Promise<void> => {
    const waiting = held.get(kind);
    return waiting === undefined ? Promise.resolve() : new Promise((resolve) => { waiting.push(resolve); });
  };
  const money = options.money;
  const record = async (entry: AskClarifyChargeEntry | PreStartChargeEntry): Promise<void> => { await money?.record(entry); };
  const making = money?.beforeStart === undefined ? {} : { making: money.beforeStart.making };
  const charges = createStartCharges({ record, recordSite: async (entry) => { startSitePaid += 1; await money?.recordSite?.(entry); }, ...making, priceOf: () => PRICE, clock: () => new Date(), report: () => undefined });
  const targetOf = (model: string): ProviderDiscoveryTarget | null => TARGETS.find((target) => target.model === model) ?? null;
  const transport: StartTransport = Object.freeze({
    targetOf,
    callerFor: (input) => Object.freeze({
      async call<T>(request: MapCallRequest<T>): Promise<MapCallOutcome<T>> {
        const kind = preStartKindOfCallSite(request.callSiteKey) as AiKind;
        const model = startModelOfSeat(request.seat.aiRef);
        const target = targetOf(model)!;
        const seam = input.seamFor(kind as never, target);
        await seam.assertCallAllowed(PROJECTION);
        const { provider } = previewModelRow(model)!;
        if (outOfReach.has(kind) || outOfReach.has(provider as Provider)) {
          // The policy's one resend, which only a call made once, and one the guard did not let through, go without.
          await unreached(provider as Provider, model).catch(async (error: unknown) => {
            if (input.once !== true && error instanceof PreviewGateUnsent) await unreached(provider as Provider, model);
          }).catch(() => undefined);
          input.onCallEnd({ callSiteKey: request.callSiteKey, model, outcome: "FAILED", ms: 1 });
          return { kind: "FAILED", code: "TEST_OUT_OF_REACH" };
        }
        try {
          await personGates.send(provider as Provider, async () => {
            asked.push({ kind, line: JSON.stringify(request.spec.material) });
            await answered(kind);
            await gates.sent(provider, model, true);
          }, undefined, undefined, input.goes);
        } catch {
          input.onCallEnd({ callSiteKey: request.callSiteKey, model, outcome: "FAILED", ms: 1 });
          return { kind: "FAILED", code: "TEST_GATE_NOT_ASKED" };
        }
        await seam.recordCall({ providerRef: target.providerRef, usage: USAGE, projection: PROJECTION });
        const reply = replyOf(kind, request as MapCallRequest<unknown>);
        const outcome: MapCallOutcome<T> = request.spec.classify(reply, STOP).parseStatus === "PARSED"
          ? { kind: "OK", value: request.spec.read(reply, STOP) } : { kind: "FAILED", code: "TEST_UNPARSED" };
        input.onCallEnd({ callSiteKey: request.callSiteKey, model, outcome: outcome.kind, ms: 1 });
        return outcome;
      }
    })
  });
  let checksAsked = 0;
  const checkCall = async (provider: Provider, model: string): Promise<void> => {
    if (outOfReach.has(provider)) await unreached(provider, model);
    await personGates.send(provider, async () => { checksAsked += 1; await gates.sent(provider, model, true); });
  };
  /** The texts the question check was given, at Next, at "Show me the paths" and at Start, in order. */
  const checked: string[] = [];
  /** The asks a Start had accepted. */
  const started: AskRequest[] = [];
  /** As the site's own: a question no AI could read is not let through; the language is then the one the server reads by itself. */
  const questionCheck = { check: async (text = "") => {
    checked.push(text);
    if (options.checksAsk !== true) return { outcome: "PASS" as const };
    return checkCall("anthropic", HAIKU).catch((error: unknown) => {
      if (error instanceof PreviewGateUnsent) return checkCall("anthropic", HAIKU);
      throw error;
    }).catch(() => checkCall("deepinfra", LINE_UP[3]!)).then(() => ({ outcome: "PASS" as const }), () => ({ outcome: "UNAVAILABLE" as const }));
  } };
  const languageCheck = async (): Promise<typeof LOCK> => {
    if (options.checksAsk === true) await checkCall("anthropic", HAIKU).catch(() => undefined);
    return LOCK;
  };
  /** The start step's lines, by their event. */
  const reported: string[] = [];
  const fresh = () => createStartStep({ route: "PREVIEW", key, transport, charges, report: (line) => { reported.push(String(line.event)); },
    ...(options.timing === undefined ? {} : { timing: options.timing as Partial<StartStepTiming> }),
    settingsFor: async () => Object.freeze({ debateShapePolicy: { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() },
      previewConfig: CONFIG, questionLanguage: options.checks?.questionLanguage ?? Object.freeze({ decide: languageCheck }) }),
    questionCheck: options.checks?.questionCheck ?? questionCheck as never, ...(options.checks === undefined ? {} : { checkCharges: options.checks.charges }) });
  let running = fresh();
  /** One step for the API, over whichever process answers now. */
  const step: ReturnType<typeof fresh> = { route: running.route, check: (...given) => running.check(...given), lists: (...given) => running.lists(...given), merge: (...given) => running.merge(...given),
    combine: (...given) => running.combine(...given), resume: (...given) => running.resume(...given), copyMade: (...given) => { running.copyMade(...given); },
    fit: (...given) => running.fit(...given), asks: (...given) => running.asks(...given) };
  const freshClarify = () => createAskClarify({ limits: options.clarifyLimits ?? { perHour: 50, perDay: 100 },
    transportFor: (onUsage) => async ({ packet }) => {
      if (outOfReach.has("CLARIFY") || outOfReach.has("anthropic")) await unreached("anthropic", HAIKU);
      await personGates.send("anthropic", async () => {
        asked.push({ kind: "CLARIFY", line: JSON.stringify(packet) });
        await answered("CLARIFY");
        await gates.sent("anthropic", HAIKU, true);
      });
      await onUsage({ inputTokens: 100, outputTokens: 50, projected: false });
      return JSON.stringify({ questions: [{ text: CLARIFY_WHEN, answers: ["Up to 2030", "Up to 2050"] }],
        purpose: { text: "What do you want the answer for?", answers: ["To vote on it", "To write to the council"] },
        ...(options.outcome === true ? { outcome: { text: CLARIFY_OUTCOME, answers: ["A complete plan", "A judgement with its reasons"],
          sentences: ["What I want to get is: a complete plan.", "What I want to get is: a judgement with its reasons."],
          briefs: ["The plan names every step, in order.", null], ...(options.outcomeAssumed === true ? { assumed: 1 } : {}) } } : {}) });
    },
    reserve: money?.reserve ?? (async () => undefined), record: async (entry) => { clarifyCharged += 1; await record(entry); }, recordSite: async () => { clarifySitePaid += 1; }, ...making, clock: () => new Date(), report: () => undefined,
    ...(options.outcome === true ? {} : { sealed: [] }) });
  let clarifying = freshClarify();
  const askClarify: ReturnType<typeof freshClarify> = { read: (...given) => clarifying.read(...given), joined: (...given) => clarifying.joined!(...given) };
  const { digs } = options;
  const freshBrief = () => createDigBrief({ limits: { perHour: 50, perDay: 100 },
    transportFor: (onUsage) => async ({ packet }) => {
      asked.push({ kind: "BRIEF", line: JSON.stringify(packet) });
      await answered("BRIEF");
      await onUsage({ inputTokens: 100, outputTokens: 50, projected: false });
      return JSON.stringify(digs!.brief);
    },
    reserve: async () => undefined, record: async () => { briefCharged += 1; }, recordSite: async () => { briefSitePaid += 1; }, clock: () => new Date(), report: () => undefined });
  let briefing = freshBrief();
  const store = options.from?.store ?? new FakeSavedQuestionStore(() => new Date());
  const users = new MemoryUserDekStore();
  for (const identity of identities) await users.store(identity.authenticated.userId, generateDek());
  const keys = options.from?.keys ?? new MemorySavedQuestionKeyStore(users);
  /** Every use of a question's key, by the question's id: a kept copy is opened with it and in no other way. */
  const opens: string[] = [];
  const load = keys.load.bind(keys);
  keys.load = async (id, identity) => {
    opens.push(id);
    return load(id, identity);
  };
  /** What the account's settings answer now. */
  const account: { consents: boolean; room: boolean; funding: FundingBasis | null } = { consents: true, room: true, funding: null };
  /** The active accounts, by their owner_ref. */
  const owners = new Map(identities.map(({ authenticated }) => [authenticated.ownerRef, authenticated.userId]));
  const reports: string[] = [];
  const service = createSavedQuestionService({ store, keys, key, ...(options.waiting === undefined ? {} : { waiting: options.waiting }), report: (code: string) => { reports.push(code); } });
  const { finish: _finish, keptReading: _kept, stopped: _stopped, takeUp: _takeUp, takenUp: _takenUp, ...before } = service;
  const savedQuestions = options.finishesKept === false ? before : service;
  // Settings under which a debate writes the thing a person asks for: the outcome question is asked only under them.
  const view: AdmissionView = Object.freeze({ registerVersion: SAVED_ACTIVE, modelScorecardInForce: false,
    debateShapePolicy: withEndGamePolicy({ ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() }) });
  const api = buildApi({
    application: { readRunAnswer: async (runId: string) => digs?.answer?.(runId) ?? null,
      readRun: async (runId: string) => digs?.answer === undefined ? null
        : { run_ref: runId, question_line: digs.answer(runId).question_line, state: "SETTLED", terminal_reason: null, hold_until: null, argument_language: { tag: "en", name: "English" } },
      ...(options.takesStart === true ? { linkPreStartTry: async () => 0,
        submit: async (ask: AskRequest) => { started.push(ask); return { run_ref: "11111111-1111-4111-8111-111111111111", status: "QUEUED" as const }; } } : {}),
      ...money?.application } as unknown as AskApplication,
    ...(digs === undefined ? {} : { digBrief: { read: (...given: Parameters<typeof briefing.read>) => briefing.read(...given) },
      ...(digs.story === undefined ? {} : { stories: { readStory: async () => ({ body: digs.story!().story }) } }),
      ...(digs.publicDebate === undefined ? {} : { publicTree: { readPublicDebate: async () => digs.publicDebate, tree: {
        readTreeOfRun: async () => null, readCards: async () => ({ taken: new Map(), links: [] }),
        readDigParent: async () => ({ root_run_id: PUBLIC_RUN, parent_run_id: PUBLIC_RUN, level: 1, writing: false }) } },
        // A person with a paid plan and no private copy yet: a dig kept private would make one from the public page as it is now.
        askBilling: { plans: PLANS, coarseFit: {}, clock: () => new Date(), entitlements: { current: async () => ({ planId: "PLUS", eventId: PUBLIC_RUN }) } },
        privateCopy: { offered: true, digOfRun: async () => null, isUnderReview: async () => false, readPublicDebate: async () => digs.publicDebate,
          copies: { readOwnCopy: async () => null, checkDig: async () => ({ outcome: "ALLOWED", digLevel: 1 }) } } }) }),
    sessions: { ...testSessionApplication(identities), readSensitiveDataConsent: async () => account.consents ? "given" as const : "withdrawn" as const },
    // A public debate's page of the dig tests asks the room for more than this one answer; they need none.
    ...(digs?.publicDebate === undefined ? { askRoom: { readPersonPool: async () => ({ empty: !account.room, funding: account.funding }),
      ...(options.publicTree === undefined ? {} : { readRoom: async () => ({ planId: null, newStarts: account.room ? "OPEN" : "BLOCKED_UNTIL_RESET" }) }) } } : {}),
    ...(options.publicTree === undefined ? {} : { publicTree: options.publicTree, publicDigGates: createStartGates(gates.ports, options.gatePause ?? (async () => undefined)) }),
    questionCheck: options.checks !== undefined ? options.checks.questionCheck : options.takesStart === true ? questionCheck : { check: async () => ({ outcome: "PASS" as const }) }, ...(money?.beforeStart === undefined ? {} : { beforeStart: money.beforeStart }),
    ...(options.checks === undefined ? {} : { checkCharges: options.checks.charges }),
    allowedOrigin: TEST_APP_ORIGIN, startStep: step, startStepKey: key, admissionView: async () => view, savedQuestions, askClarify,
    activeAccountOf: async (ownerRef: string) => owners.get(ownerRef) ?? null, startGates: createStartGates(gates.ports, options.gatePause ?? (async () => undefined)),
    startPassesOneAtATime: options.oneAtATime ?? (async (pass: (mine: () => boolean) => Promise<unknown>) => pass(() => true))
  } as never);
  await api.listen({ port: 0, host: "127.0.0.1" });
  const { port } = api.server.address() as AddressInfo;

  /** `fetch` as the page uses it, over node's own http: a body that streams, and an abort that closes the connection. */
  const fetchAs = (identity: TestHttpIdentity): typeof fetch => (async (input: unknown, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const method = (init.method ?? "GET").toUpperCase();
    const headers = { ...Object.fromEntries(new Headers(init.headers)), ...testSessionHeaders(identity, method !== "GET") };
    return new Promise<Response>((resolve, reject) => {
      // An abort with a reason of its own is a connection that broke, not one the page closed.
      const gone = (): Error => init.signal?.reason instanceof TypeError ? init.signal.reason : new DOMException("The operation was aborted.", "AbortError");
      if (init.signal?.aborted === true) { reject(gone()); return; }
      const out = httpRequest({ host: "127.0.0.1", port, method, path: `${url.pathname}${url.search}`, headers }, (incoming) => {
        const status = incoming.statusCode ?? 500;
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            incoming.on("data", (chunk: Buffer) => { controller.enqueue(new Uint8Array(chunk)); });
            incoming.on("end", () => { controller.close(); });
            incoming.on("error", () => { try { controller.error(gone()); } catch { /* already closed */ } });
          }
        });
        const plain = Object.entries(incoming.headers).flatMap(([name, value]) => typeof value === "string" ? [[name, value] as [string, string]] : []);
        resolve(new Response(status === 204 ? null : body, { status, headers: plain }));
      });
      out.on("error", (error) => { reject(init.signal?.aborted === true ? gone() : new TypeError(String(error))); });
      init.signal?.addEventListener("abort", () => { out.destroy(); reject(gone()); }, { once: true });
      if (typeof init.body === "string") out.write(init.body);
      out.end();
    });
  }) as typeof fetch;

  /** `fetch` answered inside this process, with no connection: for a page whose timers are all the test's own. */
  let inside = 0;
  const fetchInside = (identity: TestHttpIdentity): typeof fetch => (async (input: unknown, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const method = (init.method ?? "GET").toUpperCase();
    inside += 1;
    const answer = await api.inject({ method: method as "GET", url: `${url.pathname}${url.search}`,
      headers: { ...Object.fromEntries(new Headers(init.headers)), ...testSessionHeaders(identity, method !== "GET") },
      ...(typeof init.body === "string" ? { payload: init.body } : {}) }).finally(() => { inside -= 1; });
    return new Response(answer.statusCode === 204 ? null : answer.body, { status: answer.statusCode, headers: { "content-type": String(answer.headers["content-type"] ?? "") } });
  }) as typeof fetch;

  return {
    fetchInside,
    /**
     * Every request made through `fetchInside` is answered, and the page has had the turns to read it. Real turns, whatever clock a test
     * fakes; `pass` lets that clock go on while a request is out, for the server's own short waits stand on the same clock.
     */
    answeredInside: async (pass?: () => Promise<unknown>): Promise<void> => {
      for (let quiet = 0, turn = 0; quiet < 25; quiet = inside === 0 ? quiet + 1 : 0, turn += 1) {
        if (turn > 5_000) throw new Error("A request was never answered.");
        if (inside > 0) await pass?.();
        await new Promise((done) => { realImmediate(done); });
      }
    },
    /** The pass the server makes by itself, once a minute after it starts, over the readings that stopped with the one before. */
    resumeTick: (): Promise<number> => api.startResumeTick(),
    /** The count of each stand-in gate: calls that never reached its vendor, with no answer in between. */
    counts: standIns.counts, personGates, checked, started,
    owners, opens, account, outOfReach, unanswered: (): number => unanswered, maria, key, store, keys, step, service, api, reports, fetchAs,
    /** The checks and the clarifying port as Start's own route has them, and how many calls of the two checks were answered. */
    questionCheck, askClarify, checksAsked: (): number => checksAsked,
    /** The clarifying calls that were charged to a person. */
    clarifyCharged: (): number => clarifyCharged,
    /** The clarifying calls the site paid for: nobody had their answer. */
    clarifySitePaid: (): number => clarifySitePaid,
    /** The calls of the start step the site paid for: they answered after their person was told that the time ran out. */
    startSitePaid: (): number => startSitePaid,
    /** The calls for a dig's brief that were charged to a person, and those the site paid for: nobody had their answer. */
    briefCharged: (): number => briefCharged,
    briefSitePaid: (): number => briefSitePaid,
    /** How many times an AI was asked, of one kind or of all. */
    asked: (kind?: AiKind): number => asked.filter((one) => kind === undefined || one.kind === kind).length,
    /** What the AIs of one kind were given to read, all of them together. */
    wordsOf: (kind: AiKind): string => asked.filter((one) => one.kind === kind).map((one) => one.line).join("\n"),
    /** The server is another process now (an upload, a restart): nothing asked before Start is remembered, and what was still being written never comes. */
    restarted: (): void => {
      running = fresh();
      clarifying = freshClarify();
      briefing = freshBrief();
      for (const kind of held.keys()) held.set(kind, []);
    },
    reported,
    hold: (kind: AiKind): void => { if (!held.has(kind)) held.set(kind, []); },
    /** Every answer held of this kind, or only the first `count` of them (the others stay held). */
    letGo: (kind: AiKind, count?: number): void => {
      const waiting = held.get(kind) ?? [];
      if (count === undefined) held.delete(kind);
      for (const go of waiting.splice(0, count ?? waiting.length)) go();
    },
    close: async (): Promise<void> => {
      for (const kind of [...held.keys()]) for (const go of held.get(kind) ?? []) go();
      api.server.closeAllConnections();
      await api.close();
    }
  };
}
export type BeforeStartServer = Awaited<ReturnType<typeof beforeStartServer>>;
export type { StartListsEvent };
