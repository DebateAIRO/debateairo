// tests/support/paths-run-harness.ts
// V4 start step, Task 53 (spec 2026-11-03 §4.2-§4.3): ONE PATH DEBATE, END TO END, over the preview harness
// (tests/support/preview-debate-harness.ts): a run admitted with shape receipt v2 (the sizes the admission would freeze at
// the start values, `resolveDebateShapeV2`), engine 2 and the length row, for one encrypted owner; the paths it was sealed
// with at Start written as Start writes them (0159, `PostgresStartPathsStore`), or none (a run that builds its own list);
// the run's own step-2 lines when given (0144's purpose lines, the API's port); the gates scripted by what was asked
// (`scriptedShapeAnswers`, the later steps' defaults), each path's web planner planning a search on Plus when asked; and the
// runner composed as main.ts composes it, to a completed answer. Every name, question and page is made up.
import { StartMenuSchema, type PurposeLines, type StartMenu, type StartPathsSource } from "@debateai/contract";
import {
  PostgresStartPathsStore, type PathProgressStore, type PathResultsStore, type Pool, type StoredStartPath, type StoredStartPathSet
} from "@debateai/db";
import type { PreviewGateRemaining, ProviderCallRequest } from "@debateai/providers";
import type { RotatedRoles } from "@debateai/scorecard";
import { mapPromptContractHash } from "@debateai/map";
import { debateShapePolicyStartValues, resolveDebateShapeV2, type DebateShapePlanKey, type DebateShapeV2Input } from "@debateai/register";
import type { DebateShapeSettings } from "@debateai/contract";
import { postgresPurposeLines } from "../../apps/api/src/purpose-lines.js";
import { searchCallSubject } from "../../apps/runner/src/call-lane-gateway.js";
import type { RunnerRetirementSignal } from "../../apps/runner/src/runner-retirement.js";
import type { OtherCompanyCheckers } from "../../apps/runner/src/other-company-checkers.js";
import type { ChecksSpareGates } from "../../apps/runner/src/checks-spare-gates.js";
import type { BackInLine } from "../../apps/runner/src/back-in-line.js";
import type { OwnCompanyChecks } from "../../apps/runner/src/own-company-checks.js";
import type { ReturningCompanies } from "../../apps/runner/src/returning-companies.js";
import type { WebStepRunnerSettings } from "../../apps/runner/src/web-step.js";
import { framedPromptsOf, scriptedShapeAnswers, type ShapePrompt } from "./debate-shape-harness.js";
import { readFramedMaterial, wirePacket } from "./framed-packet.js";
import {
  OWNER_CALL_CONCURRENCY, PANEL_REFS, RUN_RESILIENCE, type AdmittedRun, type PreviewGates, type PreviewRunnerMoney, type previewDebateHarness
} from "./preview-debate-harness.js";
import { NEW_GRADING_RUNNER, newGradingReceipt } from "./newGradingSettings.js";
import { otherCompanyCheckersOf, type NamedForTest } from "./other-company-gates.js";
import { stubChatBody, type GateOverride, type GateRequest } from "./preview-gate-stubs.js";
import type { StoryEncryptedOwner } from "./storyEncryptedOwner.js";
import { perplexity, searchMoney } from "./web-step-world.js";

type PathsHarness = ReturnType<typeof previewDebateHarness>;

export const PATHS_SETTINGS: DebateShapeSettings = Object.freeze({ depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" });

/** Path n's made-up title and question: "T<n>", "Q<n>?". */
export const pathTitleOf = (pathNo: number): string => `T${String(pathNo)}`;
export const pathQuestionOf = (pathNo: number): string => `Q${String(pathNo)}?`;
/** Menu viewpoint i (0-based): pt<list><item>, six to a list, as the contract numbers them. */
const viewpointIdOf = (at: number): string => `pt${String(Math.floor(at / 6) + 1)}${String((at % 6) + 1)}`;

/**
 * A menu of `count + 1` paths, one viewpoint each, "T<n>" / "Q<n>?": the first `count` are the ones chosen; the last is left
 * unchosen, so the gap round is told it was raised.
 */
export function pathsMenuOf(count: number): StartMenu {
  const all = Array.from({ length: count + 1 }, (_, at) => at);
  return StartMenuSchema.parse({
    menu_id: "M".repeat(22), revision: 1, language: { code: "en", name: "English" },
    angles: [{ angle_id: "g1", kind: "GENERAL", label: "The whole picture" }],
    viewpoints: all.map((at) => ({ viewpoint_id: viewpointIdOf(at), title: pathTitleOf(at + 1), question: pathQuestionOf(at + 1),
      why: "It could change the answer.", angle_id: "g1", repeat_ids: [] })),
    repeats: [],
    paths: all.map((at) => ({ path_ref: `kp${String(at).padStart(2, "0")}`, title: pathTitleOf(at + 1), question: pathQuestionOf(at + 1),
      viewpoint_ids: [viewpointIdOf(at)], put_together: false, is_new: false })),
    cards: [], suggestions: []
  });
}

/** The set Start seals for a menu's (or a dig's) `count` paths, chosen by the person, each its own path "T<n>". */
export function storedPathsOf(runId: string, count: number, source: "MENU" | "DIG_PICKS" = "MENU"): StoredStartPathSet {
  const paths: StoredStartPath[] = Array.from({ length: count }, (_, at) => Object.freeze({
    pathId: `b${String(at + 1)}` as StoredStartPath["pathId"], pathNo: at + 1, author: "AI_SUGGESTION" as const,
    title: pathTitleOf(at + 1), question: pathQuestionOf(at + 1),
    viewpoints: Object.freeze([Object.freeze({ viewpointId: source === "MENU" ? viewpointIdOf(at) : null, pickNo: null,
      title: pathTitleOf(at + 1), question: pathQuestionOf(at + 1), own: false })]),
    ownWords: Object.freeze([])
  }));
  return Object.freeze({ runId, source, width: count, chosenBy: "PERSON" as const, carryOnToReport: false, paths: Object.freeze(paths),
    menu: source === "MENU" ? Object.freeze({ menu: pathsMenuOf(count), lateLists: Object.freeze([]) }) : null });
}

/** The panel's refs for a run on `makers` companies: the four-member panel, cut. */
export const panelOf = (makers: number): readonly string[] => PANEL_REFS.slice(0, makers);

/** A request's framed material fields (its contract id first). */
export function materialOf(request: GateRequest): ReturnType<typeof readFramedMaterial> {
  return readFramedMaterial(wirePacket(stubChatBody(request.provider, request.body)));
}

/** Each path's web planner (web.plan-dig.v4) planning two searches, for and against, named by its own path title. */
export function plannedSearchFor(request: GateRequest, chat: string): GateOverride | null {
  if (request.kind !== "WEB_DIG_PLAN") return null;
  const frame = readFramedMaterial(wirePacket(chat));
  const chosen = frame.fields.find((field) => field.name === "chosen")?.content ?? "";
  const tag = /T(\d)/u.exec(chosen)?.[1] ?? "0";
  return { content: JSON.stringify({ country: null, needs_search: true, reason: null, pace: "normal",
    searches: [{ side: "for", local: false, query: `ferry pier queues path ${tag}` }, { side: "against", local: false, query: `ferry riders fall path ${tag}` }] }) };
}

/** Every page read, its first sentence one extract (web.read-all, and the thorough pass's read-top); no complete example, where its form asks for them. */
export function readEveryPage(request: GateRequest, chat: string): GateOverride | null {
  if (request.kind !== "WEB_READ_ALL" && request.kind !== "WEB_READ_TOP") return null;
  const frame = readFramedMaterial(wirePacket(chat));
  const pages = JSON.parse(frame.fields.find((field) => field.name === "pages")?.content ?? "[]") as { page_id: string; text?: string }[];
  const opening = (text: string | undefined): string[] => text === undefined ? [] : [text.slice(0, text.indexOf(".") + 1)];
  const examples = /^web\.read-(?:all|top)\.result\.v2$/u.test(frame.contractId) ? { examples: [] } : {};
  if (request.kind === "WEB_READ_TOP") {
    return { content: JSON.stringify({ pages: pages.map((page) => ({ page_id: page.page_id, grade: 3, extracts: opening(page.text), ...examples })),
      worth_looking_into: [] }) };
  }
  return { content: JSON.stringify({ pages: pages.map((page) => ({ page_id: page.page_id, grade: 3, adds: "It adds a figure.",
    ...(frame.contractId === "web.read-all.v1" ? {} : { note: "The page reports one figure." }), extracts: opening(page.text), ...examples })) }) };
}

export type PathsDebateOptions = Readonly<{
  label: string;
  owner: StoryEncryptedOwner;
  /** The plan the receipt was priced on (default "plus"; "free" never searches and has no gap round). */
  plan?: DebateShapePlanKey;
  /** The way back in line, as main.ts wires it on the preview; absent, too few companies at the first pickup stop the debate. */
  backInLine?: BackInLine;
  /** How many paths (default 3). */
  paths?: number;
  /** Where the set comes from (default MENU, written before the run; RUN_BUILT: none, the run builds its own). */
  source?: StartPathsSource;
  /** The companies on the panel (default 4). */
  makers?: number;
  /**
   * The end game's attackers on the receipt (`end_game_attackers`, billed as `serve_leg.attack_sites`), as the admission mints them for an
   * ask that wants a thing; absent, a receipt without an end game (today's).
   */
  endGameAttackers?: number;
  /** Sizes of the receipt in place of the plan's own, for a receipt no plan of today mints (Free with a thorough debate's rounds); absent, the plan's. */
  sizes?: Pick<DebateShapeV2Input, "scrutiny" | "scrutinyRoundsPerPoint" | "scrutinyPointsPerDebate">;
  depth?: number;
  /** The run's shape settings in place of `PATHS_SETTINGS` (a fixed depth, a deeper scrutiny). */
  settings?: DebateShapeSettings;
  /** The run's stored ask, as submit writes one (a dig's marks); absent, none is stored. */
  askContract?: Readonly<Record<string, unknown>>;
  /** The run's id, fixed (tests/support/fixed-run-id.ts: needs the test file's node:crypto mock); absent, a random one. */
  runId?: string;
  question?: string;
  /** The run's own reading level (depth params); absent, none. */
  readingLevel?: "simple" | "standard" | "expert";
  /** The run's step-2 lines (0144), written for its owner before the run. */
  purposeLines?: PurposeLines;
  /** The web step: on (the run's plan read as `webPlan`) or absent (no web settings on the runner). */
  web?: Readonly<{ webPlan: "PLUS" | "FREE"; planSearch?: boolean;
    /** What a page says after its own two lines (a long recipe); absent, nothing. */
    added?: (query: string, rank: number) => string }>;
  /** Asked before the script for every gate request; null lets the script answer. */
  before?: (request: GateRequest, chat: string) => GateOverride | null;
  /** The runner's progress store (default 0161's on the runner's pool). */
  pathProgress?: PathProgressStore;
  /** Intent first, part 3a: the runner's answers-so-far and result store (default the runner's pool's). */
  pathResults?: PathResultsStore;
  /** The admitted run, given; absent, a new one. */
  debate?: AdmittedRun;
  /** Review Focus 2: the Anthropic gate offers the FINAL_WRITER tier (its `/remaining` names final-writer room), as on the preview. */
  finalWriterTier?: boolean;
  /** Review of Task 53 (Review Focus 3): the preview's run resilience (the sit-out book), as main.ts composes it. */
  resilience?: boolean;
  /** Review of Task 53: false admits a menu's or a dig's run without writing its set (Start never sealed it); absent, it is written. */
  sealSet?: false;
  /**
   * Review of Task 53: the run's rotation pin, written by hand; absent, the one admission picks from the question (so the
   * storyteller differs from run to run).
   */
  pin?: RotatedRoles;
  /** Grouped panel scoring: the run's settings version's panelScoringPolicy mode; absent, PER_ARGUMENT (one call per argument). */
  panelScoring?: "PER_ARGUMENT" | "PER_PATH";
  /** The register's callConcurrencyPolicy row; absent, the owner's start values; null, no row (one call at a time). */
  callConcurrency?: typeof OWNER_CALL_CONCURRENCY | null;
  /** Each call as the harness's `reword` seam changes it (or refuses it, as a check of ours would); absent, as sent. */
  reword?: (request: ProviderCallRequest) => ProviderCallRequest;
  /** The panel's refs, in their order; absent, the first `makers` of the four-member panel. */
  panelRefs?: readonly string[];
  /**
   * The receipt the door writes for a debate admitted on the AIs of one company (`oneCompanyShape`, minted with `oneCompany`): no grader, the `one_company`
   * member. Absent: a debate of several companies.
   */
  oneCompany?: true;
  /** The AIs of other companies that head a one-company debate's list of checkers, or the runner's shared setting itself; absent, none. */
  otherCheckers?: (() => readonly NamedForTest[]) | OtherCompanyCheckers;
  /** What notices that a missing company is back, given with the `otherCheckers` that ask the AIs it names; absent, nobody is looked for. */
  returningCompanies?: Pick<ReturningCompanies, "pickup">;
  /** The runner's shared book of the debate's own company's checks; absent, its own over gates that are always open. */
  ownChecks?: OwnCompanyChecks;
  /** The runner's rule that no check closes a gate, one for every debate of a runner; absent, checks are made as any other call. */
  checksSpareGates?: ChecksSpareGates;
  /** Runs before each AI is asked at the pickup whether it answers. */
  atPickup?: (providerRef: string) => Promise<void>;
  /** No rotation pin: the debate's answer roles are the register's own refs (a one-company debate never has one). */
  noRotation?: true;
  /** Each model's claim probes in turn (the stubs' `probeScripts`: UNBILLED makes the member absent at the claim); absent, all OK. */
  probeScripts?: Readonly<Record<string, readonly ("OK" | "UNBILLED")[]>>;
  /** The gates' debate scripts; `{ unbilled: [] }` serves GLM as every other model. Absent, a GLM request is a billed vendor 500 (startGates). */
  gateDebate?: Parameters<PathsHarness["startGates"]>[1];
  /** The release the runner is (a run the real door admitted is stamped with the door's own); absent, `legacy`. */
  releaseKey?: string;
  /** What each gate says it serves; absent, the stubs' default (the five reviewed models). */
  enabledModels?: Parameters<PathsHarness["startGates"]>[5];
  /** A hosted runner's money (each call charged through its guard); absent, no money bound and nothing charged. */
  money?: PreviewRunnerMoney;
  /** The release's retirement signal (an upload stops this copy at its next call), as main.ts passes it; absent, the runner never retires. */
  retirement?: Pick<RunnerRetirementSignal, "claimsStopped" | "callsStopped">;
  /** How long each gate request takes to be answered (milliseconds), so calls overlap; absent, every one is answered at once. */
  delayMs?: (request: GateRequest) => number;
  /** The path rewrite switched on, as main.ts composes it: a settled dig rewrites its parent's path in its story's place. GLM then answers. */
  pathRewrite?: true;
}>;

/** A made-up Anthropic gate `/remaining` with room for one final-writer call (the FINAL_WRITER tier offered). */
export const FINAL_WRITER_ROOM: PreviewGateRemaining = Object.freeze({
  state: "active", windowOpen: true, remainingNanoUsd: 9_000_000_000n, remainingCalls: 500, maxConcurrentCalls: 4,
  largestReservationNanoUsd: 100_000_000n, enabledModels: Object.freeze(["claude-haiku-5-5"]),
  largestFinalWriterReservationNanoUsd: 400_000_000n, finalWriterMaxInFlight: 1
});

export type PathsDebateRun = Readonly<{
  debate: AdmittedRun; gates: PreviewGates; shape: DebateShapeV2Input; result: Readonly<{ kind: "COMPLETED"; answerId: string }>;
  calls: Awaited<ReturnType<PathsHarness["modelCalls"]>>; prompts: readonly ShapePrompt[]; queries: readonly string[];
  /** Every hold and halt record the run made, in the order made (the composed runner's). */
  holdRecords: Awaited<ReturnType<PathsHarness["previewRunner"]>>["holdRecords"];
}>;

/** The sizes the admission freezes for a path debate at the start values. */
export function pathsShapeOf(plan: DebateShapePlanKey, paths: number, source: StartPathsSource, makers: number,
  settings: DebateShapeSettings = PATHS_SETTINGS): DebateShapeV2Input {
  return resolveDebateShapeV2(debateShapePolicyStartValues(), plan, { ...settings, paths, pathsSource: source }, makers);
}

/** Admits a path debate for `owner` (engine 2, the length row, receipt v2) and writes what Start would have written. */
export async function admittedPathsRun(harness: PathsHarness, pool: Pool, options: PathsDebateOptions): Promise<Readonly<{
  debate: AdmittedRun; shape: DebateShapeV2Input }>> {
  const plan = options.plan ?? "plus";
  const count = options.paths ?? 3;
  const source = options.source ?? "MENU";
  const settings = options.settings ?? PATHS_SETTINGS;
  const panelRefs = options.panelRefs ?? panelOf(options.makers ?? PANEL_REFS.length);
  const makers = options.oneCompany === true ? 1 : options.makers ?? panelRefs.length;
  // One company: the sizes as two companies' less the grading (`oneCompanyShape`), as `resolveDebateShapeV2` gives for one company.
  // The end game's attackers as given (an ask that wants a thing), on the shape as minted.
  const minted: DebateShapeV2Input = Object.freeze({ ...pathsShapeOf(plan, count, source, options.oneCompany === true ? 2 : makers, settings),
    ...(options.endGameAttackers === undefined ? {} : { endGameAttackers: options.endGameAttackers }), ...options.sizes });
  const shape: DebateShapeV2Input = options.oneCompany === true ? Object.freeze({ ...minted, graders: 0, closeCallExtraGraders: 0 }) : minted;
  const { length, engine } = newGradingReceipt({ makers, mapOpening: false, plan, answerLength: settings.answerLength });
  const debate = options.debate ?? await harness.admittedRun(options.label, {
    panelRefs, depth: options.depth ?? 1, shapeV2: minted, ...(options.pin === undefined ? {} : { pin: options.pin }),
    ...(options.oneCompany === true ? { oneCompany: true as const } : {}),
    ...(options.noRotation === true ? { noRotation: true as const } : {}),
    ...(options.askContract === undefined ? {} : { askContract: options.askContract }), ...(options.runId === undefined ? {} : { runId: options.runId }),
    settings: { ...settings, ...(options.readingLevel === undefined ? {} : { readingLevel: options.readingLevel }) } as DebateShapeSettings,
    length, engine, owner: options.owner, ...(options.question === undefined ? {} : { question: options.question })
  });
  if (options.debate === undefined && source !== "RUN_BUILT" && options.sealSet !== false) {
    const recorded = await new PostgresStartPathsStore(pool).recordStartPaths(storedPathsOf(debate.runId, count, source === "DIG_PICKS" ? "DIG_PICKS" : "MENU"));
    if (recorded !== "RECORDED") throw new Error(`test: the start set was not recorded (${recorded})`);
  }
  if (options.debate === undefined && options.purposeLines !== undefined) {
    const kept = await postgresPurposeLines(pool).record(options.owner.ownerRef, debate.runId, options.purposeLines);
    if (kept !== "RECORDED") throw new Error(`test: the purpose lines were not recorded (${kept})`);
  }
  return { debate, shape };
}

/** The web step's settings: the given plan read for every run, the scripted Perplexity behind the real adapter. */
export function pathsWebSettings(webPlan: "PLUS" | "FREE", added?: (query: string, rank: number) => string): Readonly<{ settings: WebStepRunnerSettings; queries: readonly string[] }> {
  const search = perplexity(undefined, added === undefined ? {} : { added });
  const money = searchMoney();
  return { queries: search.queries, settings: Object.freeze({ switchedOn: true, search: search.port, searchSubject: searchCallSubject(undefined),
    searchSeamOf: () => money.seam(), readRunPlan: async () => webPlan }) };
}

/**
 * The scripted gates and the runner composed as main.ts for one admitted path debate. Exported for a test that argues one debate in two
 * copies (the first lost partway, the second claiming the same work item again), each with its own gates and runner.
 */
export async function composedPathsRunner(harness: PathsHarness, debate: AdmittedRun, options: PathsDebateOptions) {
  const scripted = scriptedShapeAnswers(debate.question);
  const before = options.before;
  const planSearch = options.web?.planSearch === true;
  const gates = await harness.startGates(options.probeScripts ?? {}, options.gateDebate ?? (options.pathRewrite === true ? { unbilled: [] } : undefined), (request, chat) => before?.(request, chat)
    ?? (planSearch ? plannedSearchFor(request, chat) ?? readEveryPage(request, chat) : null) ?? scripted(request, chat), options.delayMs, undefined,
  options.enabledModels);
  const web = options.web === undefined ? null : pathsWebSettings(options.web.webPlan, options.web.added);
  const composed = await harness.previewRunner(gates, "resend", {
    ...(options.callConcurrency === null ? {} : { callConcurrency: options.callConcurrency ?? OWNER_CALL_CONCURRENCY }),
    ...(options.panelScoring === undefined ? {} : { panelScoring: options.panelScoring }),
    debateShape: { mapContractHash: mapPromptContractHash() },
    engine: NEW_GRADING_RUNNER,
    ...(options.money === undefined ? {} : { money: options.money }),
    ...(web === null ? {} : { webSearch: web.settings }),
    ...(options.pathProgress === undefined ? {} : { pathProgress: options.pathProgress }),
    ...(options.pathResults === undefined ? {} : { pathResults: options.pathResults }),
    ...(options.finalWriterTier === true ? { gateRemaining: { anthropic: async () => FINAL_WRITER_ROOM } } : {}),
    ...(options.resilience === true ? { resilience: RUN_RESILIENCE } : {}),
    ...(options.reword === undefined ? {} : { reword: options.reword }),
    ...(options.money === undefined ? {} : { money: options.money }),
    ...(options.otherCheckers === undefined ? {} : { oneCompanyOtherCheckers:
      typeof options.otherCheckers === "function" ? otherCompanyCheckersOf(options.otherCheckers) : options.otherCheckers }),
    ...(options.returningCompanies === undefined ? {} : { returningCompanies: options.returningCompanies }),
    ...(options.ownChecks === undefined ? {} : { oneCompanyOwnChecks: options.ownChecks }),
    ...(options.checksSpareGates === undefined ? {} : { checksSpareGates: options.checksSpareGates }),
    ...(options.backInLine === undefined ? {} : { backInLine: options.backInLine }),
    ...(options.atPickup === undefined ? {} : { atPickup: options.atPickup }),
    ...(options.releaseKey === undefined ? {} : { releaseKey: options.releaseKey }),
    ...(options.retirement === undefined ? {} : { retirement: options.retirement }),
    ...(options.pathRewrite === true ? { pathRewrite: true } : {})
  });
  return { gates, composed, web };
}

/**
 * Review of Task 53: one path debate the runner refuses, as it refuses it: the code it threw, the work item's state and terminal
 * reason, and every model call it made first (none, for a refusal before any call).
 */
export async function refusedPathsRun(harness: PathsHarness, pool: Pool, options: PathsDebateOptions): Promise<Readonly<{
  code: string | null; state: string; terminalReason: string | null; calls: Awaited<ReturnType<PathsHarness["modelCalls"]>>; gates: PreviewGates; runId: string }>> {
  const { debate } = await admittedPathsRun(harness, pool, options);
  const { gates, composed } = await composedPathsRunner(harness, debate, options);
  let code: string | null = null;
  try {
    const result = await composed.runner.executeWorkItem(debate.workItemId);
    throw new Error(`test: the run was not refused (${JSON.stringify(result)})`);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("test:")) throw error;
    code = typeof (error as { code?: unknown }).code === "string" ? (error as { code: string }).code : null;
  }
  const row = (await pool.query<{ state: string; terminal_reason: string | null }>(
    `SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1`, [debate.workItemId])).rows[0]!;
  return { code, state: row.state, terminalReason: row.terminal_reason, calls: await harness.modelCalls(debate.runId), gates, runId: debate.runId };
}

/** One path debate, admitted (or given), argued against the scripted gates by a runner composed as main.ts, to its answer. */
export async function runPathsDebate(harness: PathsHarness, pool: Pool, options: PathsDebateOptions): Promise<PathsDebateRun> {
  const { debate, shape } = await admittedPathsRun(harness, pool, options);
  const { gates, composed, web } = await composedPathsRunner(harness, debate, options);
  const result = await harness.completedRun(composed, debate, gates);
  return { debate, gates, shape, result, calls: await harness.modelCalls(debate.runId), prompts: framedPromptsOf(gates.requests),
    queries: web?.queries ?? [], holdRecords: composed.holdRecords };
}
