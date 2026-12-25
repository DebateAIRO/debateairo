// tests/support/dig-run-harness.ts: a dig of a path debate through the real runner, for the files that argue one (the dig runs and the resumed
// copies): the debate on the five companies, its set sealed as Start seals it, a dig joined as the asks route joins one, and the stand-in answers of
// a debate whose answer is an end game. Every name, question and page is made up.
import { expect } from "vitest";
import { AskRequestSchema, type PurposeLines, type StartPaths } from "@debateai/contract";
import {
  PostgresDigPicksRepository, PostgresInvestigationRepository, PostgresStartPathsStore, PostgresTreeUpdateRunnerRepository, type Pool, type StoredPathViewpoint,
  type StoredStartPathSet
} from "@debateai/db";
import { mapPromptContractHash } from "@debateai/map";
import type { PerplexitySearchOutcome, PerplexitySearchRequest, ProviderCallRequest } from "@debateai/providers";
import { engineSettingsOf, engineVersionPolicyStartValues, lengthGuidancePolicyStartValues, resolveLengthGuidance } from "@debateai/register";
import { ServeRepository } from "@debateai/serve";
import { postgresPurposeLines } from "../../apps/api/src/purpose-lines.js";
import { signBriefCandidatePaths, storedSetOf, verifyStartPathsAtAsk } from "../../apps/api/src/start-paths-at-ask.js";
import { newStartStepKey } from "../../apps/api/src/start-step/signing.js";
import { engineContractHash } from "../../apps/runner/src/engine-contracts.js";
import { scriptedShapeAnswers } from "./debate-shape-harness.js";
import { laterStepContent, settlesOfLines } from "./gate-later-steps.js";
import { PATHS_SETTINGS, materialOf, pathsShapeOf, pathsWebSettings, plannedSearchFor, readEveryPage, storedPathsOf } from "./paths-run-harness.js";
import { FIVE_MAKER_REFS, OWNER_CALL_CONCURRENCY, type PreviewRunnerMoney, type previewDebateHarness } from "./preview-debate-harness.js";
import type { GateOverride, GateRequest, StubUsage } from "./preview-gate-stubs.js";
import type { StoryEncryptedOwner } from "./storyEncryptedOwner.js";

/** A brief's three candidates for the parent's card, made up: one path each. */
export const CANDIDATES = Object.freeze(["Queues peak only on winter mornings", "Queues come from the night ferries running empty", "Queues follow the tourist season"]);
/** The dig's three picks, made up: the first two combined into its path b1, the third its path b2. */
export const PICKS = Object.freeze(["Do winter crossings fall by half?", "Do the night ferries run empty?", "Would a second pier cut the queues?"]);

/** A dig's set as Start seals it for picks [[1, 2], [3]]: b1 the first two combined, b2 the third. */
export function digSet(runId: string): StoredStartPathSet {
  const pick = (pickNo: number): StoredPathViewpoint => Object.freeze({ viewpointId: null, pickNo, title: null, question: PICKS[pickNo - 1]!, own: false });
  return Object.freeze({ runId, source: "DIG_PICKS", width: 2, chosenBy: "PERSON", carryOnToReport: false, menu: null, paths: Object.freeze([
    Object.freeze({ pathId: "b1", pathNo: 1, author: "AI_COMBINED", title: "T1", question: "Q1?", viewpoints: Object.freeze([pick(1), pick(2)]),
      ownWords: Object.freeze([]) }),
    Object.freeze({ pathId: "b2", pathNo: 2, author: "AI_SUGGESTION", title: "T2", question: PICKS[2]!, viewpoints: Object.freeze([pick(3)]),
      ownWords: Object.freeze([]) })
  ]) });
}

/** A pick of a path left out before Start: its item ("more-kp07") and the item's question. */
export type LeftOutPick = Readonly<{ place: string; text: string }>;
/** A dig's set as Start seals it for one pick a path: b1 the first, b2 the second, …, each argued as its pick says it. */
export const leftOutSet = (picks: readonly LeftOutPick[]) => (runId: string): StoredStartPathSet => Object.freeze({ runId, source: "DIG_PICKS", width: picks.length, chosenBy: "PERSON",
  carryOnToReport: false, menu: null, paths: Object.freeze(picks.map((pick, at) => Object.freeze({ pathId: `b${String(at + 1)}` as "b1", pathNo: at + 1, author: "AI_SUGGESTION",
    title: `T${String(at + 1)}`, question: pick.text, ownWords: Object.freeze([]),
    viewpoints: Object.freeze([Object.freeze({ viewpointId: null, pickNo: at + 1, title: null, question: pick.text, own: false })]) }))) });

/** The runs of one test file, on its database and its owner. */
export function digRunHarness(ports: Readonly<{ harness: ReturnType<typeof previewDebateHarness>; pool: () => Pool; owner: () => StoryEncryptedOwner }>) {
  const { harness, owner: own } = ports;
  const database = Object.freeze({ get pool() { return ports.pool(); } });
  const q = (pool: Pool, sql: string, id: string) => pool.query(sql, [id]).then((result) => result.rows);

  /**
   * One path debate on the five companies (GLM by its writer ref beside the four, so the rewrite's Haiku and GLM are the run's own),
   * its set sealed as Start seals it; a dig first joins its parent's investigation under `dig.positionRef` and keeps its picks, as the
   * asks route does at start. The runner is composed with the path rewrite switched on; the web step on `web`'s plan, every search's
   * mode kept.
   */
  async function runOnFive(label: string, options: Readonly<{ plan: "plus" | "free"; count: number; set: (runId: string) => StoredStartPathSet;
    /** `picks`: the words picked on the path, one a pick (absent: `PICKS`). */
    dig?: Readonly<{ parentRunId: string; positionRef: string; level?: number; picks?: readonly string[] }>;
    /** A dig of a card under the main question ("w"), joined as the asks route joins one: no path under it, no picks unless given. */
    card?: Readonly<{ parentRunId: string; place: string; picks?: readonly LeftOutPick[] }>;
    web?: "PLUS" | "FREE"; before?: (request: GateRequest, chat: string) => GateOverride | null;
    /** The run's question line as asked (absent: the harness's own). */
    question?: string;
    /** Intent first, part 3a, Task 8: the run's step-2 lines, recorded as submit records them (absent: none). */
    purposeLines?: PurposeLines;
    /** The end game's attackers on the receipt, as an ask that wants a thing mints them (absent: no end game). */
    endGameAttackers?: number;
    /** Each page found reads as `text` gives it from its own text (absent: as found). */
    pageText?: (text: string) => string;
    /** Each call as the harness's seam changes it, or refuses it, as a copy that is lost there. */
    reword?: (request: ProviderCallRequest) => ProviderCallRequest;
    /** The run's stored ask, as submit writes one (a dig's marks); absent, none is stored. */
    askContract?: Readonly<Record<string, unknown>>;
    /** A dig on a public page: its picks as its paths, and no place in an investigation of the owner's. */
    onPublicPage?: true;
    /** What another process does while the run works. */
    meanwhile?: (runId: string) => Promise<void>;
    /** A hosted runner's money, the dig's own steps' seam with it (absent: nothing is charged). */
    money?: PreviewRunnerMoney;
    /** The tokens each answered call reports (absent: 100 in, 50 out). */
    usage?: (request: GateRequest, chat: string) => StubUsage | null;
    /** What the tree's updates log. */
    treeLog?: (event: string, detail: Record<string, unknown>) => void }>) {
    const source = options.dig === undefined && options.card === undefined && options.onPublicPage === undefined ? "MENU" : "DIG_PICKS";
    const plain = pathsShapeOf(options.plan, options.count, source, FIVE_MAKER_REFS.length);
    const shape = options.endGameAttackers === undefined ? plain : Object.freeze({ ...plain, endGameAttackers: options.endGameAttackers });
    const length = resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan: options.plan, answerLength: PATHS_SETTINGS.answerLength });
    const engine = engineSettingsOf(engineVersionPolicyStartValues(), { makers: FIVE_MAKER_REFS.length, mapOpening: false });
    const debate = await harness.admittedRun(label, { panelRefs: FIVE_MAKER_REFS, depth: 1, shapeV2: shape, settings: PATHS_SETTINGS, length, engine,
      owner: own(), ...(options.askContract === undefined ? {} : { askContract: options.askContract }), ...(options.question === undefined ? {} : { question: options.question }) });
    expect(await new PostgresStartPathsStore(database.pool).recordStartPaths(options.set(debate.runId))).toBe("RECORDED");
    if (options.purposeLines !== undefined) {
      expect(await postgresPurposeLines(database.pool).record(own().ownerRef, debate.runId, options.purposeLines)).toBe("RECORDED");
    }
    if (options.dig !== undefined) {
      const place = `path:${options.dig.positionRef}`;
      expect(await new PostgresInvestigationRepository(database.pool).join({ ownerRef: own().ownerRef, parentRunId: options.dig.parentRunId,
        childRunId: debate.runId, places: [place], mode: "quick" })).toMatchObject({ outcome: "JOINED", digLevel: options.dig.level ?? 1 });
      expect(await new PostgresDigPicksRepository(database.pool).record({ ownerRef: own().ownerRef, runId: debate.runId,
        parentRunId: options.dig.parentRunId, positionRef: options.dig.positionRef,
        picks: (options.dig.picks ?? PICKS).map((text, at) => ({ kind: "NEEDS_MORE_WEB" as const, suggestionId: `sg-${String(at + 1)}`, place, author: "AI_SUGGESTION" as const, text }))
      })).toBe("RECORDED");
    }
    if (options.card !== undefined) {
      expect(await new PostgresInvestigationRepository(database.pool).join({ ownerRef: own().ownerRef, parentRunId: options.card.parentRunId,
        childRunId: debate.runId, places: [...new Set([options.card.place, ...(options.card.picks ?? []).map((pick) => pick.place)])], mode: "quick" }))
        .toMatchObject({ outcome: "JOINED", digLevel: 1 });
      expect(await new PostgresDigPicksRepository(database.pool).record({ ownerRef: own().ownerRef, runId: debate.runId,
        parentRunId: options.card.parentRunId, positionRef: null, picks: (options.card.picks ?? []).map(({ place, text }) =>
          ({ kind: "HELPS_MAIN_QUESTION" as const, suggestionId: place, place, author: "AI_SUGGESTION" as const, text })) })).toBe("RECORDED");
    }
    const scripted = scriptedShapeAnswers(debate.question);
    const planSearch = options.web === "PLUS";
    const web = options.web === undefined ? null : pathsWebSettings(options.web);
    const searchModes: string[] = [];
    const port = web?.settings.search ?? null;
    const readAs = (outcome: PerplexitySearchOutcome): PerplexitySearchOutcome => options.pageText === undefined || outcome.outcome !== "FOUND" ? outcome
      : { ...outcome, pages: outcome.pages.map((page) => ({ ...page, text: options.pageText!(page.text) })) };
    const webSearch = web === null ? undefined : Object.freeze({ ...web.settings, search: port === null ? null : Object.freeze({
      search: (request: PerplexitySearchRequest, signal?: AbortSignal) => { searchModes.push(request.mode); return port.search(request, signal).then(readAs); } }) });
    // GLM answers (a debate script names no unbilled model), so the rewrite and the final steps sit in Haiku and GLM.
    const gates = await harness.startGates({}, { unbilled: [] }, (request, chat) => options.before?.(request, chat)
      ?? (planSearch ? plannedSearchFor(request, chat) ?? readEveryPage(request, chat) : null) ?? scripted(request, chat), undefined, options.usage);
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY,
      debateShape: { mapContractHash: mapPromptContractHash() }, engine: { engineContractHash: engineContractHash() },
      ...(webSearch === undefined ? {} : { webSearch }), pathRewrite: true,
      ...(options.money === undefined ? {} : { money: options.money }), ...(options.reword === undefined ? {} : { reword: options.reword }), ...(options.treeLog === undefined ? {} : { treeLog: options.treeLog }) });
    const [result] = await Promise.all([harness.completedRun(composed, debate, gates), options.meanwhile?.(debate.runId)]);
    return { debate, gates, result, calls: await harness.modelCalls(debate.runId), queries: web?.queries ?? [], searchModes };
  }

  const RESULT_LINES: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A plan I can follow",
    result: true, brief: "A plan for the quay with each step in order." }] }) as PurposeLines;
  const updates = () => new PostgresTreeUpdateRunnerRepository(database.pool);
  const versionsOf = async (rootId: string) => await updates().readMainAnswers(rootId) ?? [];
  const versionOf = async (rootId: string, digId: string) => (await versionsOf(rootId)).filter((row) => row.trigger_kind === "PATH_ADDED"
    && row.trigger_run_id.toLowerCase() === digId.toLowerCase());
  const updateCalls = async (digId: string) => (await harness.modelCalls(digId)).filter((call) => /^(?:ANSWER_UPDATE|ENDGAME|RESULT):/u.test(call.call_site_key));
  /** What the owner reads of the debate now. */
  const servedAnswer = async (rootId: string) => {
    const answerId = (await q(database.pool, `SELECT answer_id FROM serve.answer WHERE run_id=$1 ORDER BY answer_version DESC LIMIT 1`, rootId))[0]!.answer_id as string;
    return (await new ServeRepository(database.pool).readAnswerProjection(answerId, { ownerRef: own().ownerRef, legacyAskerId: null }))!;
  };

  type Told = Readonly<{ ref: string; kind: string; status: string; text: string }>;
  const notebookOf = (request: GateRequest): Told[] => JSON.parse(materialOf(request).fields.find((field) => field.name === "notebook")!.content) as Told[];
  /** An answer in which nothing is found: a line for each thing settled and each thing open, the lines given after them. */
  const answerAs = (title: string, lines: readonly string[] = [], change: Readonly<Record<string, unknown>> = {}) => (request: GateRequest): GateOverride | null => {
    if (request.kind !== "END_GAME_WRITE" && request.kind !== "END_GAME_REPAIR") return null;
    const { contractId } = materialOf(request);
    const entries = notebookOf(request);
    const settled = entries.filter((entry) => entry.status === "settled");
    const line = (text: string, state: string, refs: readonly string[]) => ({ text, state, other: null, why: state === "still_open" ? "Nobody settled it." : null, rests_on: refs });
    const examples = entries.filter((entry) => entry.kind.includes("example")).map((entry) => entry.ref);
    return { content: JSON.stringify({ title, parts: [{ heading: null, lines: [
      ...settled.map((entry, at) => line(entry.text, "settled", at === 0 ? [entry.ref, ...examples] : [entry.ref])),
      ...entries.filter((entry) => entry.status === "still open").map((entry) => line(entry.text, "still_open", [entry.ref])),
      ...lines.map((text) => line(text, "settled", [settled[0]!.ref]))] }], choices: [],
    entries: entries.map((entry) => ({ entry: entry.ref, used: true, why: null })), why_this_version: "It keeps what the paths settled.", stands_against: "",
    what_next: "Try it for one winter.", ...(request.kind === "END_GAME_REPAIR" ? { checking_changed: "It was put in order." } : {}),
    ...(contractId.includes(".after-dig.") ? { moved: "The dig added a path.", settled: "The queues follow the season.", still_open: null, ...change } : {}) }) };
  };
  /** Every path of the debate settles two amounts. */
  const SETTLED = Object.freeze(["Quay: 40 metres", "Lanes: 3"]);
  const settling = (request: GateRequest, chat: string): GateOverride | null => request.kind !== "PATH_OUTCOME_WRITER" ? null
    : { content: JSON.stringify({ ...JSON.parse(laterStepContent("PATH_OUTCOME_WRITER", chat, "en")) as object, ...settlesOfLines(SETTLED) }) };
  /** Pages long enough, with amounts enough, to be an example of what was asked for; each its own. */
  const longPage = (text: string): string => {
    const opening = text.slice(0, text.indexOf("."));
    return `${opening}, and the plan runs so: ${Array.from({ length: 12 }, (_, at) => `in step ${String(at + 1)} the crew marks ${String(at + 10)} metres of the quay`).join("; ")}.${text.slice(text.indexOf(".") + 1)}`;
  };
  const parentOf = (label: string, over: Partial<Parameters<typeof runOnFive>[1]> = {}) => runOnFive(label, { plan: "plus", count: 3,
    set: (runId) => storedPathsOf(runId, 3), purposeLines: RESULT_LINES, endGameAttackers: 0,
    before: (request, chat) => answerAs("The quay plan")(request) ?? settling(request, chat), ...over });

  /** A dig of paths left out before Start, one path a pick. */
  const leftOutDigOf = (parentId: string, label: string, picks: readonly LeftOutPick[], before: (request: GateRequest, chat: string) => GateOverride | null) =>
    runOnFive(label, { plan: "plus", count: picks.length, set: leftOutSet(picks), card: { parentRunId: parentId, place: picks[0]!.place, picks }, before });

  /** A card dig of `parentId` under the main question. */
  async function cardDigOf(parentId: string, label: string, before: (request: GateRequest, chat: string) => GateOverride | null,
    over: Partial<Parameters<typeof runOnFive>[1]> = {}, place = "w") {
    const key = newStartStepKey();
    const ownerScope = `owner:${own().ownerRef}`;
    const goal = "Which kind of winter queue is the most likely, and what follows from it?";
    const signed = signBriefCandidatePaths(key, { ownerScope, parentRunId: parentId, place }, CANDIDATES);
    const startPaths: StartPaths = { source: "DIG_PICKS", width: 3, chosen_by: "PERSON",
      paths: signed.map((path, at) => ({ title: path.title, question: path.question, members: [{ candidate_no: at + 1 }], combine_ref: path.ref })) };
    const ask = AskRequestSchema.parse({ question_line: goal, risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker:brief",
      composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "brief", as_of: "2026-12-03T00:00:00.000Z", steering_presets: [],
      plan_tier: "premium", steering_annotations: [], parent: { parent_run_id: parentId, places: [place], mode: "quick" }, start_paths: startPaths });
    const verified = verifyStartPathsAtAsk({ key, ownerScope, ask, planKey: "plus", settingsVersion: 1, widths: { options: [3, 5, 7], default: 5 },
      dig: { parentRunId: parentId, picks: [], pickAuthors: [], place }, now: new Date() });
    return runOnFive(label, { plan: "plus", count: 3, set: (runId) => storedSetOf(runId, verified), card: { parentRunId: parentId, place },
      question: goal, before, ...over });
  }
  return { runOnFive, parentOf, cardDigOf, leftOutDigOf, answerAs, settling, longPage, notebookOf, updates, versionsOf, versionOf, updateCalls, servedAnswer, RESULT_LINES, SETTLED };
}
