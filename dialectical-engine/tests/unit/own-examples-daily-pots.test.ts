/**
 * The end game, stage 2, Task 28e: the daily pots count the reading of complete examples. Task 28b charges a person for it (their paths' arguing
 * reads that path's own examples, whole); the estimate made before a debate starts, what an unfinished debate holds, and the settings check
 * left it out, so a debate could start on a nearly empty day and run dry in the middle.
 *  - Counted for exactly the debates whose stored ask is marked for it (`ownExamplesAskContractMember`), from the same count of calls and tokens as
 *    the person's charge (`ownExamplesMicrosOf`), at the dearest AI of each gate the panel uses, as the shared pages are.
 *  - It is money only: the debate makes no call more.
 *  - A new debate the day cannot carry is refused as any other is, before a run exists. A running debate is only counted, never asked again.
 *  - A dig that runs or waits in line keeps its mark where no pot can read it, so every dig its receipt can tell is counted, the careful side.
 * Every pot is made up; the prices are the preview's reviewed list prices.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Pool, PoolClient, QueryResult } from "pg";
import { AskRefusal, PostgresAskApplication, type RunCreationSettings } from "@debateai/api";
import { estimateWebPartMicros, ownExamplesMicrosOf, webCallTokens, type WebRolePrices } from "@debateai/budget";
import type { AskRequest, PurposeLines, Session } from "@debateai/contract";
import { WorkItemRepository } from "@debateai/battery";
import { RunRepository, type DiscoveredPanelMember } from "@debateai/db";
import { LivenessRepository } from "@debateai/liveness";
import { parsePreviewProviderTestConfig, previewModelRow, type PreviewGateRemaining, type PreviewGateState, type PreviewModelRow, type PreviewProviderTestConfig } from "@debateai/providers";
import {
  computeStructuralCeilingBasis, debateShapePolicyStartValues, debateShapeStartStepStartValues, END_GAME_ATTACKERS_START, engineSettingsOf,
  engineVersionPolicyStartValues, lengthGuidancePolicyStartValues, pathDebateArguingCalls, resolveDebateShape, resolveDebateShapeV2, resolveLengthGuidance,
  webSitesOf, type DebateShapePlanKey, type DebateShapePolicy, type WebSites
} from "@debateai/register";
import type { StartPathsSource } from "@debateai/contract";
import {
  assertPreviewBudgetAdmits, estimatePreviewGateNeeds, estimateUnfinishedRunHolds, nextBucharestMidnight, previewAdmissionFigures, PreviewDailyLimitRefusal, previewWebGateShares,
  previewWebSitesOf, type PreviewBudgetGateSettings, type PreviewGateKey, type PreviewGateNeed, type PreviewPanelMember, type PreviewUnfinishedRun
} from "../../apps/api/src/preview-budget-estimate.js";
import type { AskRoomPort, RoomDecision } from "../../apps/api/src/ask-room.js";
import { createWaitingAis } from "../../apps/api/src/waiting-for-ais.js";
import { ownExamplesAskContractMember } from "../../apps/api/src/start-paths-at-ask.js";
import { TEST_RELEASE_KEY } from "../support/releaseKey.js";

const GLM = "zai-org/GLM-5.3-Flash";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const HAIKU = "claude-haiku-5-5";
const row = (model: string): PreviewModelRow => previewModelRow(model)!;
const PANEL: readonly PreviewPanelMember[] = Object.freeze([GLM, DEEPSEEK, HAIKU].map((model_id, index) => Object.freeze({ provider_ref: `preview:m${index}`, model_id })));
const TERMS = Object.freeze({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1,
  maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5,
  reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3 });
const VERSION = Object.freeze({
  roleModels: Object.freeze({ answerWriter: GLM, answerChecker: DEEPSEEK, storyteller: GLM, storyChecker: DEEPSEEK }), roleProviderRefs: Object.freeze([]),
  storyRounds: 2, callOutputTokens: Object.freeze({ debate: 8192, storyteller: 32_768, storytellerRetry: 65_536, storyChecker: 8192 }), maxCooldownHoldsPerRun: 2 });
/** A settings version that writes end games, and one from before them. */
const BEFORE = debateShapePolicyStartValues();
const ENDS: DebateShapePolicy = { ...BEFORE, startStep: debateShapeStartStepStartValues(), endGameAttackers: END_GAME_ATTACKERS_START };
const LOOKS = Object.freeze({ QUICK: { depth: 1, scrutiny: "standard" }, THOROUGH: { depth: 2, scrutiny: "deep" } } as const);
type Look = keyof typeof LOOKS;
/** `ENDS`, whose owner switched end games off: the start step runs, no answer of the kind is written. */
const { endGameAttackers: _off, ...BEFORE_ENDS } = ENDS;
type Receipt = Readonly<Record<string, unknown>>;

/** A path debate's receipt as admission mints it; `thing`: the person asked for a thing. */
function receiptOf(input: Readonly<{ paths: number; look?: Look; plan?: DebateShapePlanKey; source?: StartPathsSource; thing?: boolean; web?: boolean; policy?: DebateShapePolicy;
  panel?: readonly PreviewPanelMember[]; oneCompany?: true; scrutiny?: "standard" | "exhaustive"; origin?: "START" | "DIG" }>): Receipt {
  const { paths, look = "QUICK", plan = "plus", source = "MENU", thing = true, web = true, policy = ENDS, panel = PANEL } = input;
  const makers = input.oneCompany === true ? 1 : new Set(panel.map((member) => row(member.model_id).maker)).size;
  const { depth, scrutiny } = { ...LOOKS[look], ...(input.scrutiny === undefined ? {} : { scrutiny: input.scrutiny }) };
  const shapeV2 = resolveDebateShapeV2(policy, plan, { depthMode: "adaptive", scrutiny, answerLength: "standard", paths, pathsSource: source, ...(thing ? { result: true } : {}) },
    makers, input.oneCompany === true);
  return computeStructuralCeilingBasis({ ...TERMS, panelSize: panel.length, depth, shapeV2, ...(input.oneCompany === true ? { oneCompany: true } : {}),
    length: resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan, answerLength: "standard" }),
    engine: engineSettingsOf(engineVersionPolicyStartValues(), { makers, mapOpening: false }),
    ...(web ? { web: webSitesOf({ kind: "PATHS", depth: look, paths, origin: input.origin ?? (source === "DIG_PICKS" ? "DIG" : "START") }) } : {}) });
}
type Needed = Readonly<Partial<Record<PreviewGateKey, bigint>>>;
const moneyOf = (needs: readonly PreviewGateNeed[]): Needed => Object.fromEntries(needs.map((need) => [need.gate, need.callsNanoUsd]));
const needsOf = (basis: Receipt, options: Readonly<{ panel?: readonly PreviewPanelMember[]; digReadsOwnExamples?: true }> = {}) =>
  estimatePreviewGateNeeds({ ...VERSION, basis, panel: options.panel ?? PANEL, ...(options.digReadsOwnExamples === true ? { digReadsOwnExamples: true } : {}) });
const withMargin = (value: bigint): bigint => (value * 115n + 99n) / 100n;
/** The same receipt without its web part. */
const withoutWeb = ({ web: _web, ...rest }: Receipt): Receipt => Object.freeze(rest);
/** What an estimate holds for the web beyond today's web part: the difference the reading makes, per gate. */
function readingOf(basis: Receipt, options: Readonly<{ panel?: readonly PreviewPanelMember[]; digReadsOwnExamples?: true; hold?: true; writesEndGames?: boolean }> = {}): Needed {
  const panel = options.panel ?? PANEL;
  const at = (one: Receipt) => moneyOf(options.hold === true ? estimateUnfinishedRunHolds({ basis: one, panel, registerVersion: 5 },
    { ...VERSION, ...(options.writesEndGames === undefined ? {} : { writesEndGames: options.writesEndGames }) }) : needsOf(one, options));
  const sites = previewWebSitesOf(basis);
  const plain = sites === null ? new Map() : previewWebGateShares(sites, panel.map((member) => row(member.model_id)), basis.one_company === true);
  const [all, bare] = [at(basis), at(withoutWeb(basis))];
  return Object.fromEntries(Object.entries(all).map(([gate, money]) =>
    [gate, money - (bare[gate as PreviewGateKey] ?? 0n) - ((plain.get(gate as PreviewGateKey) as { nanoUsd: bigint } | undefined)?.nanoUsd ?? 0n)]));
}
/** The arguing calls as the person's charge counts them, before any receipt exists. */
const arguingCalls = (paths: number, look: Look, plan: DebateShapePlanKey = "plus") =>
  pathDebateArguingCalls(ENDS, { plan, depthMode: "adaptive", scrutiny: LOOKS[look].scrutiny, answerLength: "standard" }, paths, LOOKS[look].depth);

afterEach(() => { vi.restoreAllMocks(); });

describe("the estimate before a debate starts counts the reading of complete examples", () => {
  it("each gate the panel uses, at its dearest AI: the charge's own calls and tokens, with the estimate's 15%", () => {
    for (const look of ["QUICK", "THOROUGH"] as const) for (const paths of [3, 5, 7]) {
      const calls = arguingCalls(paths, look);
      const own = webCallTokens(webSitesOf({ kind: "PATHS", depth: look, paths, origin: "START", ownExamples: true }), calls).ownExamples!;
      const at = (model: string) => BigInt(own.calls) * BigInt(own.inputTokens) * row(model).inputNanoUsdPerToken;
      const found = readingOf(receiptOf({ paths, look }));
      expect(Object.keys(found).sort(), `${look} ${String(paths)}`).toEqual(["anthropic", "deepinfra"]);
      // The two parts are summed before the margin is rounded up, so a gate may differ by the one nano-dollar of that rounding.
      for (const [gate, model] of [["deepinfra", DEEPSEEK], ["anthropic", HAIKU]] as const) {
        const difference = found[gate]! - withMargin(at(model));
        expect(difference >= -1n && difference <= 1n, `${look} ${String(paths)} ${gate}: ${String(found[gate])}`).toBe(true);
      }
    }
  });

  it("is the person's own charge (`ownExamplesMicrosOf`) at the same price, before the margin", () => {
    const paths = 5;
    const haiku = Object.freeze({ inputMicrosPerMillionTokens: Number(row(HAIKU).inputNanoUsdPerToken) * 1000, outputMicrosPerMillionTokens: Number(row(HAIKU).outputNanoUsdPerToken) * 1000 });
    const prices: WebRolePrices = { readerOne: haiku, pick: haiku, topReaders: haiku, planner: haiku, pack: haiku };
    const calls = arguingCalls(paths, "THOROUGH");
    const charged = ownExamplesMicrosOf({ pathsWebPartMicros: ({ ownExamples, ...web }) => estimateWebPartMicros(webSitesOf({ kind: "PATHS", origin: "START", ...web,
      ...(ownExamples === undefined ? {} : { ownExamples: true }) }), prices, undefined, ownExamples === undefined ? undefined : calls).totalMicros },
    { depth: "THOROUGH", paths, origin: "START" }, { depth: 2, shape: { plan: "plus", depthMode: "adaptive", scrutiny: "deep", answerLength: "standard" } });
    const counted = readingOf(receiptOf({ paths, look: "THOROUGH" })).anthropic! * 100n / 115n / 1000n;
    // The charge rounds each call up to a whole micro-dollar; the gate counts nano-dollars.
    expect(charged).toBeGreaterThan(0);
    expect(Number(counted)).toBeLessThanOrEqual(charged);
    expect(charged - Number(counted)).toBeLessThanOrEqual(calls);
  });

  it("no call more, no gate more and no search more: the reading is inside calls the debate already counts", () => {
    const [thing, judgement] = [receiptOf({ paths: 5 }), receiptOf({ paths: 5, thing: false })];
    const callsOfWeb = (basis: Receipt) => {
      const [all, bare] = [needsOf(basis), needsOf(withoutWeb(basis))];
      return all.map((need) => [need.gate, need.callsWithMargin - bare.find((one) => one.gate === need.gate)!.callsWithMargin]);
    };
    expect(callsOfWeb(thing)).toEqual(callsOfWeb(judgement));
  });

  it("a debate on one company's AIs, too: on its own gate alone", () => {
    const panel = [{ provider_ref: "preview:m0", model_id: DEEPSEEK }];
    const found = readingOf(receiptOf({ paths: 3, panel, oneCompany: true }), { panel });
    expect(Object.keys(found)).toEqual(["deepinfra"]);
    expect(found.deepinfra! > 0n).toBe(true);
  });
});

describe("exactly the debates that are charged for it", () => {
  const v1 = (): Receipt => computeStructuralCeilingBasis({ ...TERMS, panelSize: PANEL.length, depth: 1,
    shape: resolveDebateShape({ policy: BEFORE, plan: "plus", makers: 3, settings: { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" } })!,
    length: resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan: "plus", answerLength: "standard" }),
    engine: engineSettingsOf(engineVersionPolicyStartValues(), { makers: 3, mapOpening: true }), web: webSitesOf({ kind: "START", depth: "QUICK", paths: 3 }) as WebSites });
  const FREE = [PANEL[0]!, PANEL[1]!];
  const CASES: readonly Readonly<{ name: string; basis: Receipt; marked?: true; panel?: readonly PreviewPanelMember[]; reads: boolean }>[] = [
    { name: "a debate that wants a thing", basis: receiptOf({ paths: 5 }), reads: true },
    { name: "a run that builds its own list", basis: receiptOf({ paths: 5, source: "RUN_BUILT" }), reads: true },
    { name: "a dig marked for its debate's answer", basis: receiptOf({ paths: 2, source: "DIG_PICKS", thing: false }), marked: true, reads: true },
    { name: "a dig of a debate without such an answer", basis: receiptOf({ paths: 2, source: "DIG_PICKS", thing: false }), reads: false },
    { name: "a marked dig without the web", basis: receiptOf({ paths: 2, source: "DIG_PICKS", thing: false, web: false }), marked: true, reads: false },
    { name: "a judgement debate", basis: receiptOf({ paths: 5, thing: false }), reads: false },
    { name: "a debate without the web", basis: receiptOf({ paths: 5, web: false }), reads: false },
    { name: "a version from before end games", basis: receiptOf({ paths: 5, policy: BEFORE }), reads: false },
    { name: "Free", basis: receiptOf({ paths: 3, plan: "free", panel: FREE, web: false }), panel: FREE, reads: false },
    { name: "a debate from before the chosen paths", basis: v1(), reads: false }
  ];

  it.each(CASES)("$name", ({ basis, marked, panel, reads }) => {
    // The one rule that writes the mark a person is charged by decides here as well.
    expect(ownExamplesAskContractMember(basis, marked === true)).toEqual(reads ? { own_examples: true } : {});
    const found = readingOf(basis, { ...(panel === undefined ? {} : { panel }), ...(marked === true ? { digReadsOwnExamples: true } : {}) });
    expect(Object.values(found).some((money) => money! > 0n)).toBe(reads);
    if (!reads) for (const money of Object.values(found)) expect(money).toBe(0n);
  });
});

describe("what the reading of one dig comes to, as the release guide's point (k) says it", () => {
  const cents = (basis: Receipt, panel: readonly PreviewPanelMember[]): string =>
    (Number(Object.values(readingOf(basis, { panel, digReadsOwnExamples: true })).reduce((sum, money) => sum! + money!, 0n)) / 1e7).toFixed(2);
  const FOUR = [...PANEL, { provider_ref: "preview:m3", model_id: "XiaomiMiMo/MiMo-V2.6-Pro" }];
  const FIVE = [...FOUR, { provider_ref: "preview:m4", model_id: "gpt-6-luna" }];
  const dig = (paths: number, scrutiny: "standard" | "exhaustive", panel: readonly PreviewPanelMember[]) =>
    cents(receiptOf({ paths, look: "THOROUGH", scrutiny, plan: "max", source: "DIG_PICKS", thing: false, panel }), panel);

  it("in cents, with the reviewed prices: one path at standard scrutiny, seven at exhaustive", () => {
    expect([dig(1, "standard", FOUR), dig(7, "exhaustive", FOUR)]).toEqual(["3.80", "64.66"]);
    expect([dig(1, "standard", FIVE), dig(7, "exhaustive", FIVE)]).toEqual(["4.70", "79.91"]);
  });
});

describe("what is held for a running dig: its receipt does not say whether its paths read examples, so every dig it can tell is held with them", () => {
  const dig = { look: "THOROUGH", thing: false } as const;
  const HELD: ReadonlyArray<Readonly<{ name: string; basis: Receipt; held: boolean }>> = [
    { name: "a dig of three picks", basis: receiptOf({ ...dig, paths: 3, source: "DIG_PICKS" }), held: true },
    { name: "a private dig that names no pick: one path of its own", basis: receiptOf({ ...dig, paths: 1, source: "RUN_BUILT", origin: "DIG" }), held: true },
    { name: "a dig on a public page that names no pick: its receipt says START", basis: receiptOf({ ...dig, paths: 1, source: "RUN_BUILT" }), held: true },
    { name: "a first debate that asks for no thing", basis: receiptOf({ ...dig, paths: 5, source: "RUN_BUILT" }), held: false },
    { name: "a first debate on the one path its person kept", basis: receiptOf({ ...dig, paths: 1, source: "MENU" }), held: false },
    { name: "a dig of a site without web search", basis: receiptOf({ ...dig, paths: 3, source: "DIG_PICKS", web: false }), held: false },
    { name: "a Free dig", basis: receiptOf({ paths: 3, source: "DIG_PICKS", thing: false, plan: "free", web: false, panel: PANEL.slice(0, 2) }), held: false }
  ];
  it.each(HELD)("$name", ({ basis, held }) => {
    const none = Object.fromEntries(Object.keys(readingOf(basis, { hold: true })).map((gate) => [gate, 0n]));
    // As much as a new dig that is charged for the reading needs of each gate, never more; or nothing.
    expect(readingOf(basis, { hold: true })).toEqual(held ? readingOf(basis, { digReadsOwnExamples: true }) : none);
    expect(Object.values(readingOf(basis, { hold: true })).some((money) => money! > 0n)).toBe(held);
    // A settings version that writes no end game marks no dig for it.
    expect(readingOf(basis, { hold: true, writesEndGames: true })).toEqual(readingOf(basis, { hold: true }));
    expect(readingOf(basis, { hold: true, writesEndGames: false })).toEqual(none);
  });

  it("THE FIRST EDGE, known and kept: a dig into a debate without such an answer has the same receipt, so it is held about one percent too much", () => {
    for (const paths of [1, 3, 7]) {
      const basis = receiptOf({ ...dig, paths, source: "DIG_PICKS" });
      const sum = (needs: Needed): number => Number(Object.values(needs).reduce((all, money) => all! + money!, 0n));
      const [tooMuch, all] = [sum(readingOf(basis, { hold: true })), sum(moneyOf(estimateUnfinishedRunHolds({ basis, panel: PANEL, registerVersion: 5 }, VERSION)))];
      expect(tooMuch / all).toBeGreaterThan(0.005);
      expect(tooMuch / all).toBeLessThan(0.02);
    }
  });

  it("THE SECOND EDGE, known and kept: a dig without picks is told by its one path of its own, which a first debate has only where the site's width is 1", () => {
    // Today's widths are 3, 5 and 7, so a first debate that builds its own list has three paths at least.
    expect(Object.values(debateShapeStartStepStartValues().widths).flatMap((widths) => widths.options).sort().at(0)).toBe(3);
    const first = receiptOf({ ...dig, paths: 1, source: "RUN_BUILT" });
    expect(readingOf(first, { hold: true })).toEqual(readingOf(first, { digReadsOwnExamples: true }));
  });
});

describe("a budget never stops a running debate", () => {
  it("an unfinished debate holds the same reading a new one needs; one that only writes its story holds none", () => {
    const basis = receiptOf({ paths: 5, look: "THOROUGH" });
    expect(readingOf(basis, { hold: true })).toEqual(readingOf(basis));
    expect(readingOf(basis, { hold: true }).deepinfra! > 0n).toBe(true);
    const story = (one: Receipt) => estimateUnfinishedRunHolds({ basis: one, panel: PANEL, registerVersion: 5, phase: "STORY" }, VERSION);
    for (const one of [basis, receiptOf({ paths: 3, source: "DIG_PICKS", thing: false })]) expect(story(one)).toEqual(story(withoutWeb(one)));
  });

  it("the check is asked only where a debate would start: before its run exists, or while it still waits; the runner never asks it", () => {
    const root = join(import.meta.dirname, "../..");
    const files = (at: string): string[] => readdirSync(join(root, at), { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts")).map((name) => `${at}/${name}`);
    const asks = (words: RegExp) => [...files("apps/api/src"), ...files("apps/runner/src")].filter((name) => words.test(readFileSync(join(root, name), "utf8"))).sort();
    expect(asks(/await assertPreviewBudgetAdmits\(/u)).toEqual(["apps/api/src/index.ts", "apps/api/src/waiting-for-ais.ts"]);
    expect(asks(/from "[^"]*preview-budget-estimate\.js"/u).filter((name) => name.startsWith("apps/runner/"))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// A nearly empty day, through the ask itself: the door, the code and the words are today's, and nothing was written.
// ---------------------------------------------------------------------------------------------------------------------

describe("a new debate the day cannot carry", () => {
  const CONFIG = parsePreviewProviderTestConfig(JSON.stringify({ deployment: "v3-preview", free_model_ids: [GLM, DEEPSEEK], premium_model_ids: [GLM, DEEPSEEK, HAIKU],
    requested_thinking_level: "high", budget_socket: "/run/debateai-v3-preview/provider-budget.sock", anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget.sock",
    perplexity_budget_socket: "/run/debateai-v3-preview/perplexity-budget.sock", scope_id: "own-examples-fixture" })) as PreviewProviderTestConfig;
  const DISCOVERED = Object.freeze(PANEL.map((member) => Object.freeze({ ...member, maker: row(member.model_id).maker, probe_evidence_ref: `probe:${member.provider_ref}`,
    probed_at: "2026-12-25T00:00:00.000Z" }))) as readonly DiscoveredPanelMember[];
  const OWNER_REF = "44444444-4444-4444-8444-444444444444";
  const session: Session = { session_id: "33333333-3333-4333-8333-333333333333", asker_id: `owner:${OWNER_REF}`, caller_scope: "ASKER",
    ownership_provenance: "server_session", provisional_identity_model: false };
  const principal = Object.freeze({ kind: "server" as const, userId: "66666666-6666-4666-8666-666666666666", ownerRef: OWNER_REF });
  const THING = Object.freeze({ answers: [Object.freeze({ question: "What do you want to get?", answer: "A recipe", result: true as const, brief: "Every step, in order." })] }) as PurposeLines;
  const ask = (lines: PurposeLines | null): AskRequest => ({ question_line: "How do I bake a plain bread?", risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker:pots",
    composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "own examples pots", as_of: "2026-12-25T00:00:00.000Z", steering_presets: [], plan_tier: "premium",
    steering_annotations: [], ...(lines === null ? {} : { purpose_lines: lines }) });
  const stubPool = (): Pool => {
    const query = vi.fn(async () => ({ rows: [{ locked: true, unlocked: true }], rowCount: 1 } as unknown as QueryResult));
    return { connect: vi.fn(async () => Object.assign(new EventEmitter(), { query, release: vi.fn() }) as unknown as PoolClient), query } as unknown as Pool;
  };

  /** A dig that names no pick: one path. `rootResult`: its first debate has an end game, as the route found. */
  const DIG = Object.freeze({ parent: Object.freeze({ parent_run_id: "77777777-7777-4777-8777-777777777777", places: ["path:b1"], mode: "quick" as const }) });
  /** The person's room (the hosted site): it lets every ask start, so only the day's pots can refuse one. */
  const START: RoomDecision = Object.freeze({ kind: "START", worst: "FITS", worstScope: null });
  const openRoom = (): AskRoomPort => ({
    precheck: async (): Promise<unknown> => Object.freeze({ admission: START, estimateMicros: 1, now: new Date("2026-12-25T10:00:00.000Z"), personUses: [], waitReason: Object.freeze({ waitsFor: "SITE" as const, personRecheckAt: null }) }),
    decide: async (_question: unknown, apply: Parameters<AskRoomPort["decide"]>[1]) => apply({ admission: START, estimateMicros: 1, now: new Date("2026-12-25T10:00:00.000Z"), tx: {} as PoolClient })
  } as unknown as AskRoomPort);

  /** The site with `left` nano-dollars in the DeepInfra pot, and what `submit` wrote. `room`: behind the person's room. */
  function site(left: bigint, unfinished: readonly PreviewUnfinishedRun[] = [], over: Readonly<{ room?: boolean; policy?: DebateShapePolicy }> = {}) {
    const written: string[] = [];
    const contracts: Receipt[] = [];
    const receipts: Receipt[] = [];
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(LivenessRepository.prototype, "recordQuery").mockImplementation(async () => { written.push("query"); return 1; });
    vi.spyOn(RunRepository.prototype, "startRun").mockImplementation(async (run) => { written.push("run"); contracts.push(run.askContract as Receipt); throw new Error("FIXTURE_STOPS_HERE"); });
    vi.spyOn(WorkItemRepository.prototype, "enqueue").mockImplementation(async () => { written.push("job"); return "job"; });
    const remaining = (money: bigint): PreviewGateRemaining => Object.freeze({ state: "active", windowOpen: true, remainingNanoUsd: money, remainingCalls: 1_000_000,
      maxConcurrentCalls: 0, largestReservationNanoUsd: 0n, enabledModels: [GLM, DEEPSEEK, HAIKU] });
    const gate: PreviewBudgetGateSettings = Object.freeze({ ...VERSION, askProbeModelIds: [], readUnfinishedRuns: async () => unfinished, termsForVersion: async () => VERSION,
      remaining: { deepinfra: async () => remaining(left), anthropic: async () => remaining(10n ** 15n) } });
    const settings = { previewProviderTestConfig: CONFIG, previewTeamUserIds: [principal.userId], previewBudgetGate: gate, strangerSampleRate: 0, releaseKey: TEST_RELEASE_KEY, registerVersion: 1, batteryVersion: "battery:pots",
      settlementWatchHandle: "watch:pots", resolveDiscoveredPanel: async () => DISCOVERED,
      resolveEnvelopeBasis: async ({ depthParams, panelSize, backupSequencesProvisioned, shape, shapeV2, length, engine, web }) => {
        const basis = computeStructuralCeilingBasis({ ...TERMS, panelSize, depth: Number(depthParams.depth), backupSequencesProvisioned, ...(shape === null ? {} : { shape }),
          ...(shapeV2 == null ? {} : { shapeV2 }), ...(length === null ? {} : { length }), ...(engine === null ? {} : { engine }), ...(web === null ? {} : { web }) });
        receipts.push(basis);
        return basis;
      },
      resolveRisk: (effectiveRiskTier, tierSource, tierProvenanceRef) => ({ effectiveRiskTier, tierSource: tierSource as never, tierProvenanceRef }),
      ...(over.room === true ? { room: openRoom() } : {}), debateShapePolicy: over.policy ?? ENDS, lengthGuidancePolicy: lengthGuidancePolicyStartValues(), engineVersionPolicy: engineVersionPolicyStartValues() } as RunCreationSettings;
    const application = new PostgresAskApplication(stubPool(), { dispatch: vi.fn() }, settings, { read: async () => [] }, stubPool(), { server: stubPool(), legacy: stubPool() });
    return { gate, written, receipts, contracts, submit: (lines: PurposeLines | null = THING) => application.submit(ask(lines), session, principal).then(() => null, (error: unknown) => error),
      dig: (rootResult: boolean) => application.submit({ ...ask(null), ...DIG }, session, principal, undefined, rootResult ? { rootResult: true } : {}).then(() => null, (error: unknown) => error) };
  }
  /** What the receipt `submit` minted needs of the DeepInfra gate, as admission works it out. */
  async function minted(lines: PurposeLines | null = THING) {
    const one = site(10n ** 15n);
    await one.submit(lines);
    const basis = one.receipts[0]!;
    vi.restoreAllMocks();
    const { needs } = await previewAdmissionFigures(one.gate, { basis, panel: PANEL, storyTier: "low" });
    return { basis, needed: needs.find((need) => need.gate === "deepinfra")!.callsNanoUsd, reading: readingOf(basis).deepinfra! };
  }

  it("starts with room for all it needs; short of the reading alone it is refused by today's door, in today's words, and nothing is written or charged", async () => {
    const { basis, needed, reading } = await minted();
    expect(basis).toMatchObject({ shape: { end_game_attackers: 2 }, web: { kind: "PATHS" } });
    expect(reading > 0n).toBe(true);
    const enough = site(needed);
    await enough.submit();
    expect(enough.written).toContain("run");
    vi.restoreAllMocks();
    // One nano-dollar short: this debate started before the reading was counted.
    const short = site(needed - 1n);
    const refusal = await short.submit() as AskRefusal;
    expect(short.written).toEqual([]);
    expect(refusal).toBeInstanceOf(AskRefusal);
    expect(refusal.code).toBe("DAILY_COST_ENVELOPE_REACHED");
    vi.restoreAllMocks();
    // The same refusal, but for its figures, as a debate that reads no example gets on an empty day.
    const plain = await minted(null);
    expect(plain.reading).toBe(0n);
    const clock = () => new Date("2026-12-25T10:00:00.000Z");
    const told = async (left: bigint, one: Receipt) => {
      const error = await assertPreviewBudgetAdmits(site(left).gate, { basis: one, panel: PANEL, storyTier: "low" }, clock).then(() => null, (caught: unknown) => caught) as PreviewDailyLimitRefusal;
      expect(error).toBeInstanceOf(PreviewDailyLimitRefusal);
      expect(error.retryAt).toEqual(nextBucharestMidnight(clock()));
      return [error.code, error.message.replace(/\d+/gu, "#")];
    };
    expect(await told(needed - 1n, basis)).toEqual(await told(plain.needed - 1n, plain.basis));
  });

  it("beside a running debate: only the new one is refused; the running one is read, and nothing of it is written", async () => {
    const { basis, needed } = await minted();
    const running: PreviewUnfinishedRun = Object.freeze({ basis, panel: PANEL, phase: "DEBATE", registerVersion: 5, storyTier: "low" });
    const before = JSON.stringify(running);
    const { held } = await previewAdmissionFigures(site(0n, [running]).gate, { basis, panel: PANEL, storyTier: "low" });
    vi.restoreAllMocks();
    const both = needed + held.get("deepinfra")!.nanoUsd;
    const enough = site(both, [running]);
    await enough.submit();
    expect(enough.written).toContain("run");
    vi.restoreAllMocks();
    const short = site(both - 1n, [running]);
    expect((await short.submit() as AskRefusal).code).toBe("DAILY_COST_ENVELOPE_REACHED");
    expect(short.written).toEqual([]);
    expect(JSON.stringify(running)).toBe(before);
  });

  /** What a dig needs of the DeepInfra gate: with the reading, without it, and the reading alone; and what `submit` wrote of it on a full pot. */
  async function mintedDig(rootResult: boolean, over: Readonly<{ room?: boolean; policy?: DebateShapePolicy }>) {
    const one = site(10n ** 15n, [], over);
    await one.dig(rootResult);
    const [basis, contract] = [one.receipts[0]!, one.contracts[0]!];
    vi.restoreAllMocks();
    const needed = async (reads: boolean) => (await previewAdmissionFigures(one.gate, { basis, panel: PANEL, storyTier: "low", ...(reads ? { digReadsOwnExamples: true as const } : {}) }))
      .needs.find((need) => need.gate === "deepinfra")!.callsNanoUsd;
    return { basis, contract, plain: await needed(false), withReading: await needed(true) };
  }
  const ROADS = [{ road: "today's road", room: false }, { road: "the person's room", room: true }] as const;

  it.each(ROADS)("a dig into a debate with such an answer ($road): counted before it starts; one short is refused by today's door, and nothing is written", async ({ room }) => {
    const { basis, contract, plain, withReading } = await mintedDig(true, { room });
    expect(basis).toMatchObject({ web: { kind: "PATHS", origin: "DIG" } });
    // Its person is charged for the reading: the mark the charge goes by.
    expect(contract).toMatchObject({ dig_run: true, dig_end_game: { version: null, ref: null }, own_examples: true });
    expect(withReading > plain).toBe(true);
    const enough = site(withReading, [], { room });
    await enough.dig(true);
    expect(enough.written).toContain("run");
    vi.restoreAllMocks();
    const short = site(withReading - 1n, [], { room });
    const refusal = await short.dig(true) as AskRefusal;
    expect(short.written).toEqual([]);
    expect(refusal).toBeInstanceOf(AskRefusal);
    expect(refusal.code).toBe("DAILY_COST_ENVELOPE_REACHED");
    // Today's words, but for the figures.
    vi.restoreAllMocks();
    const judgement = site(plain - 1n, [], { room });
    const today = await judgement.dig(false) as AskRefusal;
    expect([refusal.code, refusal.message.replace(/\d+/gu, "#")]).toEqual([today.code, today.message.replace(/\d+/gu, "#")]);
  });

  it.each(ROADS.flatMap((road) => [{ ...road, who: "a debate with no such answer", rootResult: false, policy: ENDS },
    { ...road, who: "a debate with one, on a settings version that writes none", rootResult: true, policy: BEFORE_ENDS }]))(
    "a dig into $who ($road) is not charged for the reading, and starts on what it needs without it", async ({ room, rootResult, policy }) => {
      const { contract, plain, withReading } = await mintedDig(rootResult, { room, policy });
      expect(contract).toMatchObject({ dig_run: true });
      expect(contract).not.toHaveProperty("own_examples");
      expect(withReading > plain).toBe(true);
      const enough = site(plain, [], { room, policy });
      await enough.dig(rootResult);
      expect(enough.written).toContain("run");
    });

  it.each(ROADS)("beside a running dig ($road): only the new dig is refused; the running one is read, holds the reading too, and nothing of it is written", async ({ room }) => {
    const { basis, plain, withReading } = await mintedDig(true, { room });
    const running: PreviewUnfinishedRun = Object.freeze({ basis, panel: PANEL, phase: "DEBATE", registerVersion: 5, storyTier: "low" });
    const before = JSON.stringify(running);
    const { held } = await previewAdmissionFigures(site(0n, [running], { room }).gate, { basis, panel: PANEL, storyTier: "low" });
    vi.restoreAllMocks();
    expect(readingOf(basis, { hold: true })).toEqual(readingOf(basis, { digReadsOwnExamples: true }));
    expect(readingOf(basis, { hold: true }).deepinfra).toBe(withReading - plain);
    const both = withReading + held.get("deepinfra")!.nanoUsd;
    const enough = site(both, [running], { room });
    await enough.dig(true);
    expect(enough.written).toContain("run");
    vi.restoreAllMocks();
    const short = site(both - 1n, [running], { room });
    expect((await short.dig(true) as AskRefusal).code).toBe("DAILY_COST_ENVELOPE_REACHED");
    expect(short.written).toEqual([]);
    expect(JSON.stringify(running)).toBe(before);
    expect(withReading > plain).toBe(true);
  });

  it("a running dig whose own settings version cannot be read is held with the reading, also where the settings in force write no end game", async () => {
    const { basis, plain, withReading } = await mintedDig(true, {});
    const running: PreviewUnfinishedRun = Object.freeze({ basis, panel: PANEL, phase: "DEBATE", registerVersion: 5, storyTier: "low" });
    const heldAt = async (termsForVersion: PreviewBudgetGateSettings["termsForVersion"]): Promise<bigint> => {
      const gate: PreviewBudgetGateSettings = { ...site(0n, [running]).gate, writesEndGames: false, termsForVersion };
      return (await previewAdmissionFigures(gate, { basis, panel: PANEL, storyTier: "low" })).held.get("deepinfra")!.nanoUsd;
    };
    const writes = await heldAt(async () => ({ ...VERSION, writesEndGames: true }));
    expect(writes - await heldAt(async () => ({ ...VERSION, writesEndGames: false }))).toBe(withReading - plain);
    // Not known counts as yes: the dig may have been marked before end games were switched off.
    expect(await heldAt(async () => { throw new Error("VERSION_UNREADABLE"); })).toBe(writes);
  });

  /** The line's own look at a run that waits, on a pot of `left`: every AI answers, and every gate clears its own count. */
  const look = (left: bigint, receipt: Receipt) => {
    const state = (provider: string) => async () => ({ provider, state: "active", windowOpen: true, enabledModels: [GLM, DEEPSEEK, HAIKU], trials: { clearsFrom: 1 },
      counts: { today_posts: 0, max_paid_posts_per_day: 1_000, unsent_streak: 0 } }) as unknown as PreviewGateState;
    const ais = createWaitingAis({ addresses: DISCOVERED.map((member) => ({ providerRef: member.provider_ref, maker: member.maker, model: member.model_id })),
      gates: { deepinfra: { state: state("deepinfra") }, anthropic: { state: state("anthropic") } }, readLatest: async () => [], readAbsentSince: async () => null, clock: () => new Date("2026-12-25T10:01:00.000Z") });
    return ais.pass(site(left).gate).standing({ panel: DISCOVERED, receipt, storyTier: "low", rotated: false });
  };

  it.each(ROADS)("a dig refused at Start for the reading alone waits in line ($road), and stays there on the same short pot; with room for all of it, it starts", async ({ room }) => {
    const { basis, plain, withReading } = await mintedDig(true, { room });
    expect((await site(withReading - 1n, [], { room }).dig(true) as AskRefusal).code).toBe("DAILY_COST_ENVELOPE_REACHED");
    vi.restoreAllMocks();
    expect([await look(plain, basis), await look(withReading - 1n, basis), await look(withReading, basis)]).toEqual(["BUSY", "BUSY", "READY"]);
  });

  it("THE FIRST EDGE in line: a dig into a debate without such an answer starts at once on what it needs, and once it waits it waits for the reading's room too", async () => {
    const { basis, contract, plain, withReading } = await mintedDig(false, {});
    expect(contract).not.toHaveProperty("own_examples");
    expect([await look(plain, basis), await look(withReading, basis)]).toEqual(["BUSY", "READY"]);
  });

  it("a debate that waits in line is looked at as it was at Start: with the reading when it asks for a thing, without when it asks for none", async () => {
    for (const lines of [THING, null]) {
      const { basis, needed } = await minted(lines);
      expect([await look(needed - 1n, basis), await look(needed, basis)]).toEqual(["BUSY", "READY"]);
    }
  });
});
