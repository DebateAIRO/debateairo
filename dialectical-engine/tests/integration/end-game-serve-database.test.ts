// tests/integration/end-game-serve-database.test.ts
// The end game, stage 1, Task 10: THE ANSWER AND ITS STRUCTURE COME FROM ONE VERSION, on real PostgreSQL, through the API's own application
// and ServeRepository on the API's login. No runner runs: the parts, the versions, the lines and the calls are written directly, as the
// runner's login and the ask write them. Pinned: the answer serves the end game of exactly the version whose text it serves (the first, or
// the newest update), never an older one's under newer text; without one the advice line stays when the debate's own lines say harm, or when
// they are missing or cannot be read, also inside a caller's lease, and never for a debate that had no end game, for a dig's own answer or
// where the end game says it; a stranger reads none of it; the data export's own read carries the structure and never the notebook; an erased
// debate gives nothing; and the run read says WRITING until the writer's reply is recorded, then CHECKING where another AI is there, its newest
// call answered (with one AI alone, or the other away, it stays WRITING), only once every path is done and only for a debate whose receipt holds an end game. Data is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PostgresAskApplication, buildApi, type ApiOptions, type Dispatcher, type RunCreationSettings } from "@debateai/api";
import {
  AnswerSchema, EndGameSchema, NotebookSchema, PLAN_TIER_ROSTERS, PublicDebateSchema, RunProjectionSchema, endGamePlainTexts, type Answer, type EndGame, type PathId, type PurposeLines, type RunProjection,
  type Session
} from "@debateai/contract";
import {
  MAIN_ANSWER_UPDATE_CARRIER, PATH_RESULT_CARRIERS, PostgresDigModelRepository, PostgresDigPicksRepository, PostgresInvestigationRepository, PostgresPathResultsRepository, PostgresStartPathsStore, PostgresTreeUpdateRepository, PostgresTreeUpdateRunnerRepository,
  RUN_PURPOSE_LINES_CARRIER, RunRepository, configureContentEncryption, contentCipherFor, createPool, encryptAttestedContentForRun, endGamePartOf, migrate,
  notebookPartOf,
  withRunContentLease, type Pool, type StoredStartPath
} from "@debateai/db";
import { LedgerRepository } from "@debateai/ledger";
import {
  END_GAME_ATTACKERS_START, computeStructuralCeilingBasis, debateShapePolicyStartValues, debateShapeReceiptV2, debateShapeSiteCountsV2, debateShapeStartStepStartValues,
  debateShapeV2FormulaOf, engineVersionPolicyStartValues, lengthGuidancePolicyStartValues, resolveDebateShapeV2
} from "@debateai/register";
import { ServeRepository } from "@debateai/serve";
import { accountMemoryStoreFrom } from "../../apps/api/src/account-memory.js";
import { publicEndGameOf } from "../../apps/api/src/public-tree.js";
import { digOnPageOfAskContract } from "../../apps/runner/src/result-debate.js";
import { OwnerViewAdapter } from "../../apps/api/src/data-export/owner-view-adapter.js";
import { postgresPurposeLines } from "../../apps/api/src/purpose-lines.js";
import { SETTLED_ITEMS_FIXTURE, SETTLES_MEMBERS, outcomeFixture, settlingOutcomeFixture } from "../support/branchesFixture.js";
import { fixtureDiscoveredPanel, fixtureStructuralCeiling } from "../support/discoveredPanel.js";
import { TEST_APP_ORIGIN, persistLiveSession, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";
import { TEST_RELEASE_KEY } from "../support/releaseKey.js";
import { provisionRlsLogins, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { createTestAskAdmissionPoolFacades, startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let logins: RlsLogins | undefined;
let runner: Pool;
let api: Pool;
let owner: StoryEncryptedOwner;

const PATHS: readonly StoredStartPath[] = ([[1, "Dough"], [2, "Rise"], [3, "Oven"]] as const).map(([no, title]) => ({ pathId: `b${no}` as PathId, pathNo: no,
  author: "AI_SUGGESTION", title, question: `What about the ${title.toLowerCase()}?`, viewpoints: [{ viewpointId: null, pickNo: null, title, question: `What about the ${title.toLowerCase()}?`,
    own: false }], ownWords: [] }));
const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;
const SESSION = { session_id: "33333333-3333-4333-8333-333333333333" } as Session;
const LINEAGE = { maker: "maker-a", model_id: "model-a", transport: "openai-compatible-http", provider_ref: "provider:a" };
const OWNER = () => ({ ownerRef: owner.ownerRef, legacyAskerId: null });

/** Words only the notebook holds: nothing that serves or exports an answer may carry them. */
const NOTEBOOK_WORDS = "only-the-notebook-says-this";
const NOTEBOOK = NotebookSchema.parse({ v: 1, entries: [{ ref: "N1", kind: "SETTLED", status: "SETTLED", path_id: "b1", path: "Dough", text: NOTEBOOK_WORDS, attack: null,
  page: null, reason: null, node_ids: [] }], rests_on: [{ part: 0, line: 0, refs: ["N1"] }], written: null });
const endGameOf = (title: string, harm = false): EndGame => EndGameSchema.parse({ asked_for: "A recipe I can bake", title,
  parts: [{ heading: null, lines: [{ text: "Flour: 500 g", state: "SETTLED", other: null, why: null, unargued_amount: false }] }], choices: [],
  reasons: { why_this_version: "It keeps what the paths settled.", stands_against: "", what_next: "Bake it once." }, open: [], set_aside: [],
  checking_changed: null, builds_on: null, harm });
const linesOf = (harm: boolean): PurposeLines => ({ answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake", result: true,
  brief: "A full recipe." }], ...(harm ? { harm: true } : {}) }) as PurposeLines;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  logins = await provisionRlsLogins(database);
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
  configureContentEncryption(runner, contentCipherFor(database.pool)!);
  api = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  configureContentEncryption(api, contentCipherFor(database.pool)!);
}, 300_000);

afterAll(async () => {
  await Promise.all([runner?.end(), api?.end()]);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

/** The API's own application on the API's login (run-path-progress-database.test.ts's settings). */
function application(): PostgresAskApplication {
  const dispatcher: Dispatcher = { dispatch: async () => undefined };
  const settings: RunCreationSettings = {
    strangerSampleRate: 0, registerVersion: 1, releaseKey: TEST_RELEASE_KEY, batteryVersion: "s1t10:serve", settlementWatchHandle: "s1t10:serve",
    resolveDiscoveredPanel: async () => fixtureDiscoveredPanel(2),
    resolveEnvelopeBasis: async ({ panelSize }) => fixtureStructuralCeiling(12, panelSize, 1),
    resolveRisk: (effectiveRiskTier, tierSource, tierProvenanceRef) => ({
      effectiveRiskTier, tierSource: tierSource as "ASKER" | "MACHINE_DEFAULT" | "DEPLOYMENT_POLICY", tierProvenanceRef })
  };
  return new PostgresAskApplication(api, dispatcher, settings, undefined, database.pool, createTestAskAdmissionPoolFacades(database.pool));
}

const results = () => new PostgresPathResultsRepository(runner);
const sealed = async (runId: string, carrier: typeof MAIN_ANSWER_UPDATE_CARRIER | typeof RUN_PURPOSE_LINES_CARRIER | "serve.composed_text", id: string, value: unknown) =>
  (await withRunContentLease(database.pool, [runId], () => encryptAttestedContentForRun(database.pool, runId, carrier, id, value)))!;

type Debate = Readonly<{ endGame?: EndGame | "UNREADABLE" | undefined; lines?: PurposeLines | "UNREADABLE" | undefined; receipt?: boolean; source?: "RUN_BUILT" | "DIG_PICKS"; panel?: number }>;
/** A path debate of the owner's with its three paths, its lines and its first version's parts, as given, argued by `panel` AIs; still running. */
async function debate({ endGame, lines, receipt = endGame !== undefined, source = "RUN_BUILT", panel = 2 }: Debate = {}): Promise<string> {
  const resolved = resolveDebateShapeV2(debateShapePolicyStartValues(), "plus",
    { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard", paths: 3, pathsSource: source }, 4);
  const shape = receipt ? { ...resolved, endGameAttackers: 2 } : resolved;
  const runId = await new RunRepository(database.pool).startRun({
    questionLine: "How do I bake a panettone at home?", askContract: { audience: "s1t10-serve" },
    principal: { kind: "server", userId: owner.userId, ownerRef: owner.ownerRef }, sessionId: owner.sessionId, callerScope: "ASKER",
    asOf: new Date("2026-12-22T00:00:00.000Z"), askerRiskTier: "casual", effectiveRiskTier: "casual", tierSource: "ASKER",
    tierProvenanceRef: "s1t10:serve", compositionBudgetTier: "low", depthParams: { depth: 1 }, discoveredPanel: fixtureDiscoveredPanel(panel),
    strangerSampleRate: 1, registerVersion: 1, releaseKey: TEST_RELEASE_KEY, batteryVersion: "s1t10:serve", batteryRows: [],
    envelopeBasis: { ...fixtureStructuralCeiling(10, panel), formula_version: debateShapeV2FormulaOf(shape),
      shape: debateShapeReceiptV2(shape, debateShapeSiteCountsV2(shape, 1), 0) }
  });
  expect(await new PostgresStartPathsStore(runner).recordStartPaths({ runId, source, width: 3, chosenBy: source === "DIG_PICKS" ? "PERSON" : "AIS",
    carryOnToReport: false, paths: PATHS, menu: null })).toBe("RECORDED");
  if (lines !== undefined) {
    const value = await sealed(runId, RUN_PURPOSE_LINES_CARRIER, runId, lines === "UNREADABLE" ? { answers: "not a list" } : lines);
    expect(await new PostgresTreeUpdateRepository(api).recordPurposeLines(owner.ownerRef, runId, value)).toBe("RECORDED");
  }
  if (endGame !== undefined) {
    expect(await results().recordEndGame({ runId, version: "first", endGame: endGame === "UNREADABLE" ? { parts: "not an end game" } as never : endGame,
      notebook: NOTEBOOK })).toBe("RECORDED");
  }
  return runId;
}
const pathsDone = async (runId: string, ids: readonly PathId[] = ["b1", "b2", "b3"]): Promise<void> => {
  for (const pathId of ids) expect(await results().recordPathOutcome({ runId, pathId, outcome: outcomeFixture(pathId === "b3" ? "FAILED" : "READY") })).toBe("RECORDED");
};
/** The debate's answer: its first text as given (the run stores an end game's two plain texts), else the components alone. */
async function settle(runId: string, text: readonly string[] = []): Promise<void> {
  const { answerId } = await persistTerminalRun({ pool: database.pool, runId, fixtureKey: `s1t10-${randomUUID()}`, factBundle: FACTS });
  if (text.length === 0) return;
  const composedId = randomUUID();
  const value = await sealed(runId, "serve.composed_text", composedId, { segments: text.map((one, at) =>
    ({ segment_id: `s${String(at + 1)}`, text: one, load_bearing: at === 0, served_number_refs: [] })) });
  await seeded([[`INSERT INTO serve.composed_text (composed_text_id, fact_bundle_id, segments, raw_artifact_ref, attempt, content_ciphertext, content_attestation)
      SELECT $1, answer.fact_bundle_id, '[]'::jsonb, $2, 1, $3::jsonb, $4 FROM serve.answer AS answer WHERE answer.answer_id = $5`,
    [composedId, randomUUID(), JSON.stringify(value.envelope), value.attestation, answerId]],
  ["UPDATE serve.answer SET composed_text_id = $1 WHERE answer_id = $2", [composedId, answerId]]]);
}
/** Rows written past their triggers and references, as the database's own fixtures write them. */
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
/** The debate's erasure, as its tombstone says it. */
const tombstone = (runId: string) => seeded([[`INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count)
  VALUES ($1,clock_timestamp(),1,0)`, [runId]]]);
/** The next version of the debate's answer, with its own end game (its text that structure's two, unless given) or, as the release before writes it, without one. */
async function newerVersion(runId: string, basedOnUpdateId: string | null, endGame?: EndGame, text?: readonly string[]): Promise<string> {
  const updateId = randomUUID();
  const segments = text ?? (endGame === undefined ? [`Text of ${updateId}.`] : [...endGamePlainTexts(endGame)]);
  const partOf = async (part: string, value: unknown) => (await withRunContentLease(database.pool, [runId], () =>
    encryptAttestedContentForRun(database.pool, runId, PATH_RESULT_CARRIERS.part, part, value)))!;
  expect(await new PostgresTreeUpdateRunnerRepository(runner).recordMainAnswer({ updateId, rootRunId: runId, basedOnUpdateId, triggerKind: "PATH_UPDATE", triggerId: randomUUID(),
    triggerRunId: randomUUID(), paidByOwnerRef: owner.ownerRef, outcome: "READY", failureCode: null, writerLineage: LINEAGE, checkerLineage: LINEAGE, rounds: 1, artifactRefs: [],
    spentMicros: 1, settingsVersion: 4,
    content: await sealed(runId, MAIN_ANSWER_UPDATE_CARRIER, updateId, { v: 1, segments, position_ref: "b1", trigger: "PATH_REWRITE" }),
    ...(endGame === undefined ? {} : { endGameParts: { endGame: await partOf(endGamePartOf(updateId), endGame), notebook: await partOf(notebookPartOf(updateId), NOTEBOOK) } }) }))
    .toMatchObject({ outcome: "RECORDED" });
  return updateId;
}
const readAnswer = (runId: string, ownership: Readonly<{ ownerRef: string; legacyAskerId: null }> = OWNER()): Promise<Answer | null> =>
  new ServeRepository(api).readRunAnswerProjection(runId, ownership);
async function answerOf(runId: string): Promise<Answer> {
  const answer = await readAnswer(runId);
  expect(answer).not.toBeNull();
  AnswerSchema.parse(answer);
  expect(JSON.stringify(answer)).not.toContain(NOTEBOOK_WORDS);
  return answer!;
}
/** Settled with the text a run would store: its end game's own, unless another is given. */
const settled = async (given: Debate, text?: readonly string[]): Promise<string> => {
  const runId = await debate(given);
  await pathsDone(runId);
  await settle(runId, text ?? (given.endGame === undefined || given.endGame === "UNREADABLE" ? [] : endGamePlainTexts(given.endGame)));
  return runId;
};
const FIRST = endGameOf("Panettone at home");

describe("the answer serves the end game of the version whose text it serves", () => {
  it("the first version's, last; then each newer version's own; never an older one's under a newer text", async () => {
    const runId = await settled({ endGame: FIRST, lines: linesOf(false) });
    const first = await answerOf(runId);
    expect(first.end_game).toEqual(FIRST);
    expect(first.end_game_version).toBe("first");
    expect(first).not.toHaveProperty("main_answer");
    expect(Object.keys(first).at(-1)).toBe("end_game");
    for (const key of ["advice_line", "result"]) expect(first).not.toHaveProperty(key);

    const second = endGameOf("Panettone, a longer rise");
    const update = await newerVersion(runId, null, second);
    const after = await answerOf(runId);
    expect(after.main_answer!.current!.segments).toEqual(endGamePlainTexts(second).map((text) => ({ text })));
    expect(after.end_game).toEqual(second);
    expect(after.end_game_version).toBe(update);
    expect(Object.keys(after).at(-1)).toBe("end_game");

    // The release before writes a newer version with no structure: neither of the two older ones is served under its text.
    const plain = await newerVersion(runId, update);
    const last = await answerOf(runId);
    expect(last.main_answer!.current!.segments).toEqual([{ text: `Text of ${plain}.` }]);
    for (const key of ["end_game_version", "end_game", "advice_line"]) expect(last).not.toHaveProperty(key);
  });

  it("the advice line stays on a version without a structure only when the lines say harm, or when there are none to ask", async () => {
    const newerWithout = async (lines: Debate["lines"]): Promise<Answer> => {
      const runId = await settled({ endGame: endGameOf("A dose", true), lines });
      // Its end game says it itself.
      const before = await answerOf(runId);
      expect(before.end_game?.harm).toBe(true);
      expect(before).not.toHaveProperty("advice_line");
      await newerVersion(runId, null);
      const after = await answerOf(runId);
      expect(after).not.toHaveProperty("end_game");
      return after;
    };
    const harmful = await newerWithout(linesOf(true));
    expect(harmful.advice_line).toBe(true);
    expect(Object.keys(harmful).at(-1)).toBe("advice_line");
    expect((await newerWithout(undefined)).advice_line).toBe(true);
    expect((await newerWithout("UNREADABLE")).advice_line).toBe(true);
    expect(await newerWithout(linesOf(false))).not.toHaveProperty("advice_line");
  });

  it("a structure beside another text is never served, on the first version or a newer one: the text stays, the line is said, and the log names the code and the run alone", async () => {
    const dose = endGameOf("A dose", true);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const told = (runId: string) => errors.mock.calls.map((call) => String(call[0])).filter((line) => line.includes(runId));
    // Another copy stored its end game after this one had settled on the ordinary answer.
    const runId = await settled({ endGame: dose, lines: linesOf(true) }, ["The ordinary answer.", "Its reasons."]);
    const line = JSON.stringify({ event: "serve.end_game_unread", run_id: runId, diagnostic: "TEXT_MISMATCH" });
    const first = await answerOf(runId);
    expect(first.composed_text.map((segment) => segment.text)).toEqual(["The ordinary answer.", "Its reasons."]);
    expect(first).toMatchObject({ advice_line: true });
    for (const key of ["end_game_version", "end_game"]) expect(first).not.toHaveProperty(key);
    expect(told(runId)).toEqual([line]);
    // The same inside a caller's lease (a publication's read).
    expect(await withRunContentLease(api, [runId], () => readAnswer(runId))).not.toHaveProperty("end_game");
    const update = await newerVersion(runId, null, dose, ["Another text."]);
    const newer = await answerOf(runId);
    expect(newer.main_answer!.current!.segments).toEqual([{ text: "Another text." }]);
    expect(newer).toMatchObject({ advice_line: true });
    expect(newer).not.toHaveProperty("end_game");
    expect(told(runId)).toEqual([line, line, line]);
    // What is compared is the text as it was stored, before the contract trims a version's: one character more is another text.
    const [answer, details] = endGamePlainTexts(dose);
    const spaced = await newerVersion(runId, update, dose, [answer, `${details} `]);
    const trimmed = await answerOf(runId);
    expect(trimmed.main_answer!.current!.segments).toEqual([{ text: answer }, { text: details }]);
    expect(trimmed).not.toHaveProperty("end_game");
    expect(told(runId)).toEqual([line, line, line, line]);
    await newerVersion(runId, spaced, dose);
    expect((await answerOf(runId)).end_game).toEqual(dose);
    expect(told(runId)).toHaveLength(4);
    errors.mockRestore();
  });

  it("a structure that does not read: none served, the line said, also inside a caller's lease (a publication's read)", async () => {
    const runId = await settled({ endGame: "UNREADABLE", lines: linesOf(true) });
    const plain = await answerOf(runId);
    expect(plain).toMatchObject({ advice_line: true });
    expect(plain).not.toHaveProperty("end_game");
    const leased = await withRunContentLease(api, [runId], () => readAnswer(runId));
    expect(leased).toMatchObject({ advice_line: true });
    // The same lease carries a readable structure too: the first version's, whose text such a read serves.
    const whole = await settled({ endGame: FIRST, lines: linesOf(false) });
    expect((await withRunContentLease(api, [whole], () => readAnswer(whole)))!.end_game).toEqual(FIRST);
  });

  it("a debate that asked for a thing and was given the ordinary answer (too wide for the end game: no part stored) says the line when its lines say harm", async () => {
    for (const [lines, said] of [[linesOf(true), true], [undefined, true], [linesOf(false), undefined]] as const) {
      const answer = await answerOf(await settled({ receipt: true, lines }));
      expect(answer).not.toHaveProperty("end_game");
      expect(answer.advice_line).toBe(said);
    }
  });

  it("a judgement debate marked harm, and a dig's own answer, have neither, not even as null", async () => {
    for (const given of [{ lines: linesOf(true) }, { lines: linesOf(true), endGame: FIRST, receipt: false, source: "DIG_PICKS" as const }]) {
      const answer = await answerOf(await settled(given));
      for (const key of ["end_game_version", "end_game", "advice_line", "result"]) expect(Object.hasOwn(answer, key)).toBe(false);
      expect(Object.keys(answer).at(-1)).toBe("branches");
    }
  });

  it("a judgement debate's whole answer is today's, member for member and in today's order", async () => {
    const answer = await answerOf(await settled({ lines: linesOf(true) }, ["The ordinary answer.", "Its reasons."]));
    const pathOf = (order: number, title: string, question: string, state: string, outcome: Readonly<Record<string, unknown>>) => ({ path_id: `b${String(order)}`, order, title, question,
      author: "AI_SUGGESTION", viewpoints: [{ title, question, own: false }], state, root_node_id: null, outcome });
    const ready = { state: "READY", text: { line: "The costs come before the savings.", summary: "Building takes ten years; savings come later.", fate: "HELD_UP" },
      what_changed: ["The costs were checked against two sources."], view: null, trust: "SURE_FOR_CASE", rests_on: ["n1"] };
    // Written out from what the commit before stage 2's shapes (04abbd609) served for this very debate; only its ids, its moment and its two AIs (one then) differ.
    const todays = {
      answer_id: answer.answer_id, answer_version: 1, run_ref: answer.run_ref, question_line: "How do I bake a panettone at home?", terminal: "COMPONENTS_ONLY",
      verdict_state: null, verdict_unavailable: { reason_ref: "serve-gate:COMPONENTS_ONLY_DEFECT" }, confidence_band: null, band_ceiling: null, answer_form: null,
      serve_state: "COMPONENTS_ONLY",
      composed_text: [{ segment_id: "s1", text: "The ordinary answer.", load_bearing: true, served_number_refs: [] },
        { segment_id: "s2", text: "Its reasons.", load_bearing: false, served_number_refs: [] }],
      number_slots: [], abstention: null, shadow_suppressions: [], nodes: [], edges: [], badges: [], residual_objections: [], value_hinges: [], condition_marks: ["DEFECT"],
      condition_mark_records: [], reversal_point: "none", builds_on_previous: { value: false, answer_ref: null }, memory_disclosure: null, risk_tier: "casual",
      tier_source: "ASKER", tier_provenance_ref: "s1t10:serve",
      cost_envelope: { basis: { kind: "COMPUTED_STRUCTURAL_CEILING", depth: 1, hold_cap: 1, serve_leg: { selected: "SYNTHESIS_LOOP", synthesis_loop_sites: 6 },
        call_sites: { panel: 0, serve: 6, author: 1, reviewer: 0 }, panel_size: 2, formula_version: "DR-185-shape-v2", bounds_source_ref: "test:engine+register",
        per_site_attempts: { judge: 1, organ: 1, panel_member: 1, cooldown_site: 3 }, max_model_attempts: 10, final_retry_attempts: 1 },
      state: "WITHIN", consumed_model_attempts: 0, protected_core: "NEVER_SKIPPABLE" },
      composition_budget_tier: "low", conformance_outcome: "NOT_RUN", ledger_digest_handle: `ledger:${answer.run_ref}`, inspection_handle: `inspection:${answer.answer_id}`,
      as_of: "2026-12-22T00:00:00.000Z", staleness_state: "FRESH", relevant_as_of: answer.relevant_as_of,
      purpose_lines: { answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake", result: true, brief: "A full recipe." }], harm: true },
      branches: { source: "RUN_BUILT", width: 3, paths: [pathOf(1, "Dough", "What about the dough?", "ARGUED", ready), pathOf(2, "Rise", "What about the rise?", "ARGUED", ready),
        pathOf(3, "Oven", "What about the oven?", "FAILED", { state: "FAILED", text: null, what_changed: [], view: null, trust: null, rests_on: [] })],
      more: [], also_raised: [], main_trust: "SURE_FOR_CASE", carry_on_to_report: false }
    };
    expect(answer).toEqual(todays);
    expect(Object.keys(answer)).toEqual(Object.keys(todays));
  });

  it("a path that settled its items: the answer and the run read carry them beside its outcome, never what one rests on or what was not taken", async () => {
    const runId = await debate({ endGame: FIRST, lines: linesOf(false) });
    expect(await results().recordPathOutcome({ runId, pathId: "b1", outcome: settlingOutcomeFixture() })).toBe("RECORDED");
    await pathsDone(runId, ["b2", "b3"]);
    const run = await application().readRun(runId, SESSION, OWNER());
    await settle(runId, endGamePlainTexts(FIRST));
    const answer = await answerOf(runId);
    for (const branches of [run!.branches!, answer.branches!]) {
      expect(branches.paths[0]).toMatchObject({ settled_items: SETTLED_ITEMS_FIXTURE, outcome: { settled: "Butter: 180 g (200 g)\nYeast: 7 g (?)\nSalt: 8 g" } });
      for (const other of branches.paths.slice(1)) expect(other).not.toHaveProperty("settled_items");
    }
    for (const text of [JSON.stringify(run), JSON.stringify(answer)]) expect(text).not.toMatch(SETTLES_MEMBERS);
  });

  it("where the first text is withheld (its number was evicted) its structure is too, and the line stays; a newer version's text keeps its own", async () => {
    const runId = await settled({ endGame: endGameOf("A dose", true), lines: linesOf(true) });
    const { answer_id: answerId, answer_version: answerVersion } = await answerOf(runId);
    const numberId = randomUUID();
    await seeded([[`INSERT INTO serve.served_number (served_number_id, run_id, answer_id, answer_version, number_ref, value, number_kind, source_ref, producer, replay_handle, provenance_ref)
        VALUES ($1,$2,$3,$4,'n1',0.5,'confidence','source','producer','handle',$5)`, [numberId, runId, answerId, answerVersion, randomUUID()]],
      ...(["PRESENT", "EVICTED"] as const).map((status) => [`INSERT INTO serve.served_number_event (served_number_id, status, reason, at_seq)
        VALUES ($1,$2,$3,ledger.allocate_sequence())`, [numberId, status, status === "EVICTED" ? "MISSING-NUMBER" : null]] as const)]);
    const withheld = await answerOf(runId);
    expect(withheld).toMatchObject({ composed_text: [], advice_line: true });
    expect(withheld).not.toHaveProperty("end_game");
    const newer = endGameOf("A smaller dose", true);
    await newerVersion(runId, null, newer);
    expect((await answerOf(runId)).end_game).toEqual(newer);
  });

  it("nobody but the debate's owner reads it, and an erased debate gives nothing", async () => {
    const runId = await settled({ endGame: FIRST, lines: linesOf(true) });
    expect(await readAnswer(runId, { ownerRef: randomUUID(), legacyAskerId: null })).toBeNull();
    expect((await answerOf(runId)).end_game).toEqual(FIRST);
    await tombstone(runId);
    await expect(readAnswer(runId)).rejects.toMatchObject({ code: "PRIVATE_CONTENT_ERASED" });
  });

  it("the data export's own reads carry the structure and never the notebook", async () => {
    const runId = await settled({ endGame: FIRST, lines: linesOf(false) });
    const answer = await answerOf(runId);
    const view = new OwnerViewAdapter({ application: application() } as never, { exists: async () => true }, { readStates: async () => [] });
    const exported = [await view.readRun(owner.ownerRef, runId), await view.readRunAnswer(owner.ownerRef, runId),
      await view.readAnswer(owner.ownerRef, answer.answer_id, answer.answer_version)];
    for (const one of exported.slice(1)) expect((one as Answer).end_game).toEqual(FIRST);
    // Only a NOTEBOOK's `rests_on` (a list of objects) is looked for: `branches.paths[].outcome.rests_on` (a list of texts) was always the owner's.
    expect(JSON.stringify(exported)).not.toMatch(/notebook|rests_on":\[\{/u);
    expect(JSON.stringify(exported)).not.toContain(NOTEBOOK_WORDS);
  });
});

// Stage 2, Task 31a: from POST /v1/asks through the real submit to the stored ask, on the API's own logins, with no runner. The page sends the
// point's place alone.
describe("a dig started on the site from an open point of the answer", () => {
  const POINT = "Flour: 500 g (450 g). One path found it lighter.";
  const withOpen = (title: string): EndGame => EndGameSchema.parse({ ...endGameOf(title), open: [
    { text: POINT, mark: "STILL_OPEN", would_change: null, dig: { ref: "N1", path_id: "b1" } }] });

  /** The request's own login reads a stored text only where the reply it came from is stored too (0130's rls_account), as every run stores it. */
  const storedReply = async (root: string): Promise<void> => {
    const artifactId = randomUUID();
    await new LedgerRepository(database.pool).appendRawArtifact({ artifactId, attemptId: randomUUID(), runId: root, providerRef: "provider:house-a", provider: "test-layer",
      model: "model:house-a", maker: "house-a", modelVersion: "model:house-a", rawText: "{}", metadata: {}, parseStatus: "PARSED", inputHash: "a".repeat(64),
      contractHash: "b".repeat(64), contentHash: "c".repeat(64) });
    await seeded([["UPDATE serve.composed_text SET raw_artifact_ref = $1 WHERE composed_text_id = (SELECT composed_text_id FROM serve.answer WHERE run_id = $2)", [artifactId, root]]]);
  };

  /** `publicTree`: the debate's public page, as the site is given it, and that debate (`root`); without one no debate of this site is public. */
  async function site(publicTree?: NonNullable<ApiOptions["publicTree"]> & Readonly<{ root: string }>) {
    const pools = logins!.apiPools();
    const request = pools.runtime;
    for (const pool of [request, pools.contentProvision]) if (contentCipherFor(pool) === undefined) configureContentEncryption(pool, contentCipherFor(database.pool)!);
    const settings: RunCreationSettings = {
      strangerSampleRate: 0, registerVersion: 1, releaseKey: TEST_RELEASE_KEY, batteryVersion: "s2t31a:ask", settlementWatchHandle: "s2t31a:ask",
      resolveDiscoveredPanel: async () => PLAN_TIER_ROSTERS.free.map((model_id, at) => ({ provider_ref: `provider:s2t31a:${String(at)}`, maker: `Maker ${String(at)}`, model_id,
        probe_evidence_ref: randomUUID(), probed_at: "2026-12-24T00:00:00.000Z" })),
      resolveEnvelopeBasis: async ({ depthParams, panelSize, backupSequencesProvisioned, shape, shapeV2, length, engine, web }) => computeStructuralCeilingBasis({
        judgeMaxAttempts: 3, organMaxAttempts: 3, maxRecompose: 1, maxCooldownHoldsPerRun: 1, finalRetryAttempts: 1, branchingFactor: 2, compositionSegmentCap: 4,
        fixedOrgansPerComposition: 6, reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, maxDepth: 5, panelSize, depth: Number(depthParams.depth),
        backupSequencesProvisioned, ...(shape === null ? {} : { shape }), ...(shapeV2 == null ? {} : { shapeV2 }), ...(length === null ? {} : { length }), engine,
        ...(web === null ? {} : { web }) }),
      resolveRisk: (effectiveRiskTier, tierSource, tierProvenanceRef) => ({ effectiveRiskTier, tierSource: tierSource as "ASKER" | "MACHINE_DEFAULT" | "DEPLOYMENT_POLICY", tierProvenanceRef }),
      debateShapePolicy: { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues(), endGameAttackers: END_GAME_ATTACKERS_START },
      lengthGuidancePolicy: lengthGuidancePolicyStartValues(), engineVersionPolicy: engineVersionPolicyStartValues(),
      startPaths: new PostgresStartPathsStore(request), purposeLines: postgresPurposeLines(request)
    };
    const base = testHttpIdentity(publicTree === undefined ? "s2t31a" : "s2t31d");
    const identity = { ...base, authenticated: { ...base.authenticated, userId: owner.userId, ownerRef: owner.ownerRef,
      session: { ...base.authenticated.session, asker_id: `owner:${owner.ownerRef}` } } };
    // The database knows the person by this session's own row.
    await persistLiveSession(database.pool, identity);
    const http = buildApi({
      application: new PostgresAskApplication(request, { dispatch: async () => undefined }, settings, undefined, pools.contentProvision,
        { server: pools.serverAskAdmission, legacy: pools.legacyAskAdmission }),
      sessions: { ...testSessionApplication([identity]), readSensitiveDataConsent: async () => "given" as const }, allowedOrigin: TEST_APP_ORIGIN,
      questionCheck: { check: async () => ({ outcome: "PASS" as const }) } as never, purposeLines: postgresPurposeLines(request),
      digModel: new PostgresDigModelRepository(request), digPicks: new PostgresDigPicksRepository(request), investigations: new PostgresInvestigationRepository(request),
      accountMemory: accountMemoryStoreFrom((text, values) => request.query(text, values)), ...(publicTree === undefined ? {} : { publicTree, publicFlags: { repository: { readTarget: async () => publicTree.root } } as never })
    } as ApiOptions);
    const headers = testSessionHeaders(identity, true);
    return { http,
      digFrom: (parent: string, place: string, more: Readonly<{ only_you?: true }> = {}) => http.inject({ method: "POST", url: "/v1/asks", headers, payload: { question_line: "Is 450 g of flour lighter?", risk_tier: "casual",
        tier_source: "ASKER", tier_provenance_ref: "asker-declaration:s2t31a", composition_budget_tier: "low", plan_tier: "free",
        depth_params: { depth: 1, depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" }, decision_scope: "test-layer scope", as_of: "2026-12-24T00:00:00.000Z",
        steering_presets: [], steering_annotations: [], parent: { parent_run_id: parent, places: [place], mode: "quick", ...more } } }),
      placesOf: async (run: string) => (await http.inject({ method: "GET", url: `/v1/runs/${run}/dig-links`, headers })).json<{ parent: { places: string[] } }>().parent.places };
  }

  it("its stored ask names the version and the notebook's entry, never the words; its link keeps the path beside the place, also under a newer answer", async () => {
    const root = await settled({ endGame: withOpen("Panettone at home"), lines: linesOf(false) });
    await storedReply(root);
    const { http, digFrom, placesOf } = await site();
    try {
      const sent = await digFrom(root, "eg:first:0");
      expect(sent.statusCode, sent.body).toBe(202);
      const dig = sent.json<{ run_ref: string }>().run_ref;
      const storedAsk = async (run: string) => (await new RunRepository(runner).readStoredAsk(run))!.askContract as Readonly<Record<string, unknown>>;
      const stored = await storedAsk(dig);
      expect(stored).toMatchObject({ dig_run: true, dig_end_game: { version: "first", ref: "N1" }, dig_on_page: false });
      expect(JSON.stringify(stored)).not.toContain("450 g).");
      expect(await placesOf(dig)).toEqual(["eg:first:0", "path:b1"]);

      const update = await newerVersion(root, null, withOpen("Panettone, a longer rise"));
      expect(await placesOf(dig)).toEqual(["eg:first:0", "path:b1"]);
      const gone = await digFrom(root, "eg:first:0");
      expect([gone.statusCode, gone.json()]).toEqual([400, { error: "DIG_OPEN_POINT_GONE", message: "DIG_OPEN_POINT_GONE" }]);
      const again = await digFrom(root, `eg:${update}:0`);
      expect(again.statusCode, again.body).toBe(202);
      expect(await storedAsk(again.json<{ run_ref: string }>().run_ref)).toMatchObject({ dig_end_game: { version: update, ref: "N1" }, dig_on_page: false });
    } finally {
      await http.close();
    }
  }, 120_000);

  // Its public page is a stand-in here (public-tree-flow.test.ts digs on a real one); the ask is made, charged and stored by the product's own code.
  it("the same debate on a public page: the stored ask of each dig that goes on the page says so, and the runner reads it so; one the page does not show stays the person's (Task 31d)", async () => {
    const game = withOpen("Panettone at home");
    const root = await settled({ endGame: { ...game, open: [...game.open, { text: "Only the person's own map says this.", mark: "STILL_OPEN", would_change: null, dig: { ref: "N1", path_id: "b1" } }] }, lines: linesOf(false) });
    await storedReply(root);
    const publicRef = randomUUID();
    const page = PublicDebateSchema.parse({ public_ref: publicRef, author_pseudonym: "Clear Forest", published_at: "2026-12-24T00:00:00.000Z", question: "How do I bake it?", language: "en",
      answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: [{ text: "Bake it." }], badges: [], residual_objections: [],
        reversal_point: "none", as_of: "2026-12-24T00:00:00.000Z", nodes: [], edges: [], tree_included: false },
      story_short: { headline: "Headline.", summary: "Summary.", confidence: "Fairly sure.", reviewer_note: null, change: { text: "A dearer flour.", node_refs: [] },
        paths: [{ position_ref: "b1", fate: "HELD_UP", line: "The dough holds.", node_refs: [] }] },
      end_game: publicEndGameOf(game) });
    const nothing = async () => ({ outcome: "NOT_PUBLIC" as const, digLevel: null });
    const { http, digFrom } = await site({ root, pool: api, ownPage: { holdsPrivateDig: async () => false }, readPublicDebate: async () => page, readPublicPageForDig: async () => null,
      contributions: { readOwn: async () => [], recordPicks: async () => "RECORDED" },
      tree: { readTreeOfRun: async (run: string) => (run === root ? { publication_ref: publicRef, dig_update_id: null } : null), readDigParent: async () => ({ root_run_id: root, parent_run_id: root, level: 1, writing: false }),
        readCards: async () => ({ taken: new Map(), arriving: new Set(), joined: new Map() }), holdCards: async () => ({ outcome: "HELD" }), releaseCards: async () => "RELEASED", join: nothing, joinCards: nothing }
    } as unknown as NonNullable<Parameters<typeof site>[0]>);
    try {
      for (const [place, onPage] of [["path:b1", true], ["w", true], ["eg:first:0", true], ["eg:first:1", false]] as const) {
        const sent = await digFrom(root, place, onPage ? {} : { only_you: true });
        expect(sent.statusCode, `${place} ${sent.body}`).toBe(202);
        const { askContract } = (await new RunRepository(runner).readStoredAsk(sent.json<{ run_ref: string }>().run_ref))!;
        expect(askContract, place).toMatchObject({ dig_run: true, dig_end_game: onPage ? { version: null, ref: null } : { version: "first", ref: "N1" }, dig_on_page: onPage });
        expect(digOnPageOfAskContract(askContract), place).toBe(onPage);
      }
    } finally {
      await http.close();
    }
  }, 120_000);
});

describe("the run read says whether the answer is being written or checked", () => {
  async function runRead(runId: string): Promise<RunProjection> {
    const run = await application().readRun(runId, SESSION, OWNER());
    expect(run).not.toBeNull();
    RunProjectionSchema.parse(run);
    return run!;
  }
  /** The debate's two AIs, as its own list names them. */
  const [WRITER, OTHER] = fixtureDiscoveredPanel(2).map((member) => member.provider_ref) as [string, string];
  /** One call at `callSiteKey` as the runner's ledger keeps it, made by the debate's first AI unless another is named. */
  const call = async (runId: string, callSiteKey: string, outcome: "OK" | "FAILED", actorRef = WRITER): Promise<void> => {
    const rawArtifactRef = randomUUID();
    const attemptId = randomUUID();
    const ledger = new LedgerRepository(database.pool);
    await ledger.appendRawArtifact({ artifactId: rawArtifactRef, attemptId, runId, providerRef: actorRef, provider: "test-layer", model: "model:house-a", maker: "house-a",
      modelVersion: "model:house-a", rawText: "{}", metadata: {}, parseStatus: outcome === "OK" ? "PARSED" : "SCHEMA_FAILED", inputHash: "a".repeat(64), contractHash: "b".repeat(64),
      contentHash: "c".repeat(64) });
    await ledger.append({ runId, attemptId, actionKind: "MODEL_CALL", callSiteKey, subjectItemId: `${runId}:main-answer`, stanceAtAction: "UNASSIGNED", outcome, actorRef,
      inputHash: "a".repeat(64), contractHash: "b".repeat(64), rawArtifactRef, startedAt: new Date(), finishedAt: new Date() });
  };

  it("nothing while a path is still argued; WRITING once all are done; CHECKING from the writer's reply; nothing once it is served", async () => {
    const runId = await debate({ receipt: true, lines: linesOf(false) });
    await pathsDone(runId, ["b1", "b2"]);
    expect(await runRead(runId)).not.toHaveProperty("answer_step");
    await pathsDone(runId, ["b3"]);
    expect((await runRead(runId)).answer_step).toBe("WRITING");
    // A try that gave no usable reply is not the writer's reply, nor is another step's call.
    await call(runId, "COMPOSER:SYNTHESIZER:INITIAL:1", "FAILED");
    await call(runId, "JUDGE:OTHER:1", "OK", OTHER);
    expect((await runRead(runId)).answer_step).toBe("WRITING");
    // A backup writer's reply is one.
    await call(runId, "COMPOSER:SYNTHESIZER:RETRY:3", "OK");
    expect((await runRead(runId)).answer_step).toBe("CHECKING");
    await settle(runId);
    expect(await runRead(runId)).not.toHaveProperty("answer_step");
  });

  it("a reply its structure repair answered is the writer's reply", async () => {
    const runId = await debate({ receipt: true });
    await pathsDone(runId);
    await call(runId, "JUDGE:OTHER:1", "OK", OTHER);
    await call(runId, "COMPOSER:SYNTHESIZER:INITIAL:1", "FAILED");
    await call(runId, "REPAIR:STRUCTURE:COMPOSER:SYNTHESIZER:INITIAL:1", "OK");
    expect((await runRead(runId)).answer_step).toBe("CHECKING");
  });

  it("a debate with a single AI never says that others check: WRITING until it is served", async () => {
    const runId = await debate({ receipt: true, panel: 1 });
    await pathsDone(runId);
    expect((await runRead(runId)).answer_step).toBe("WRITING");
    await call(runId, "COMPOSER:SYNTHESIZER:INITIAL:1", "OK");
    expect((await runRead(runId)).answer_step).toBe("WRITING");
    await settle(runId);
    expect(await runRead(runId)).not.toHaveProperty("answer_step");
  });

  it("a second AI that never answered in this debate is not said to check: WRITING", async () => {
    const runId = await debate({ receipt: true });
    await pathsDone(runId);
    await call(runId, "COMPOSER:SYNTHESIZER:INITIAL:1", "OK");
    expect((await runRead(runId)).answer_step).toBe("WRITING");
  });

  it("a second AI whose last call failed is not said to check, though it answered before: WRITING, and CHECKING once it answers again", async () => {
    const runId = await debate({ receipt: true });
    await pathsDone(runId);
    await call(runId, "JUDGE:OTHER:1", "OK", OTHER);
    await call(runId, "JUDGE:OTHER:2", "FAILED", OTHER);
    await call(runId, "COMPOSER:SYNTHESIZER:INITIAL:1", "OK");
    expect((await runRead(runId)).answer_step).toBe("WRITING");
    await call(runId, "POST_COMPOSE_R9:EVALUATOR:1", "OK", OTHER);
    expect((await runRead(runId)).answer_step).toBe("CHECKING");
  });

  it("one AI model listed twice is one AI: WRITING, never that others check", async () => {
    const runId = await debate({ receipt: true });
    await seeded([["UPDATE core.run SET discovered_panel = jsonb_set(discovered_panel, '{1,model_id}', discovered_panel->0->'model_id') WHERE run_id = $1", [runId]]]);
    await pathsDone(runId);
    await call(runId, "JUDGE:OTHER:1", "OK", OTHER);
    await call(runId, "COMPOSER:SYNTHESIZER:INITIAL:1", "OK");
    expect((await runRead(runId)).answer_step).toBe("WRITING");
  });

  it("a judgement debate's run read has no such member, its answer written or not, and a stranger reads none", async () => {
    const runId = await debate({ receipt: false, lines: linesOf(true) });
    await pathsDone(runId);
    const before = await runRead(runId);
    expect("answer_step" in before).toBe(false);
    await call(runId, "COMPOSER:SYNTHESIZER:INITIAL:1", "OK");
    expect(JSON.stringify(await runRead(runId))).toBe(JSON.stringify(before));
    const theirs = await debate({ receipt: true });
    await pathsDone(theirs);
    expect(await new ServeRepository(api).readRunAnswerStep(theirs, OWNER())).toBe("WRITING");
    expect(await new ServeRepository(api).readRunAnswerStep(theirs, { ownerRef: randomUUID(), legacyAskerId: null })).toBeNull();
  });
});
