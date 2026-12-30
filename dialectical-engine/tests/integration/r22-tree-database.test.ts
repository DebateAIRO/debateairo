// tests/integration/r22-tree-database.test.ts
// R22 tree lane (plan 2026-10-31-r22-owner-changes, decisions 1, 2, 3, 5, 23), on real PostgreSQL through the REAL gateway with
// scripted vendors on a fake fetch: every call is in the ledger, every text sealed under its run's key, and the database's own
// definers answer. A chain of digs is built the way the site builds it: each dig joined at start with its picks kept, then settled, and
// its rewrite run by the runner's composition on the runner's own login. Data is made up.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CostEnvelopeGuard, PostgresModelSpendStore } from "@debateai/budget";
import { AnswerSchema, StoryBodySchema, type Answer } from "@debateai/contract";
import {
  MAIN_ANSWER_UPDATE_CARRIER, configureContentEncryption, contentCipherFor, createPool, encryptAttestedContentForRun, migrate,
  PostgresDigPicksRepository, PostgresInvestigationRepository, PostgresPathSuggestionsRepository, PostgresTreeUpdateRunnerRepository, withRunContentLease,
  type Pool
} from "@debateai/db";
import { ServeRepository } from "@debateai/serve";
import { createPostgresProviderGateway } from "@debateai/runner";
import { StoryRepository, type StoryWriteInput } from "@debateai/story";
import { readPromptFrame, type PromptPacket } from "@debateai/providers";
import {
  PATH_REWRITE_CHECKER_MODEL, PATH_REWRITE_WRITER_MODEL, composePathRewrite
} from "../../apps/runner/src/path-rewrite-composition.js";
import { programClaimOn } from "../../apps/runner/src/program-claim.js";
import { postgresPurposeLines } from "../../apps/api/src/purpose-lines.js";
import {
  ownPathSuggestionsAnswerSetIdOf, ownPathSuggestionsSetIdOf, pathSuggestionsSetIdOf, postgresPathSuggestionsStore, writeOwnPathSuggestions,
  type DigSuggestionsJob
} from "../../apps/runner/src/dig-suggestions-step.js";
import { PATH_REWRITE_POLICY } from "@debateai/register";
import { TREE_SWEEP_DEFAULTS, advanceTree, newTreeSweepRound, pathUpdateIdOf, sweepTreeUpdates } from "../../apps/runner/src/path-climb.js";
import { owedDigSuggestions, runDigPathRewrite } from "../../apps/runner/src/path-rewrite.js";
import { PREVIEW_UNFINISHED_RUNS_SQL } from "../../apps/api/src/preview-budget-estimate.js";
import { sweepPathRewrites } from "../../apps/runner/src/path-rewrite-sweep.js";
import { closeInvestigation, investigationReportIdOf, sweepInvestigationClosings } from "../../apps/runner/src/investigation-close.js";
import { composeInvestigationClose } from "../../apps/runner/src/investigation-close-sources.js";
import { CLOSING_RESERVES, SATISFIED_STORY, fittingStory } from "../support/investigation-close-world.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import {
  createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner
} from "../support/storyEncryptedOwner.js";
import { DIG_NODES, SATISFIED, digSnapshot, fieldsOf, fittingRewrite, isChecker } from "../support/path-rewrite-world.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let logins: RlsLogins | undefined;
let api: Pool;
let runner: Pool;
/** The pool of a second runner program beside the first, as the old release and the new one stand during an update. */
let runnerBeside: Pool;
let erasure: Pool;
/** The API's request login as main.ts builds its request pool, its system pool the target outside a request. */
let requests: Pool;
let owner: StoryEncryptedOwner;
const LINEAGE = { maker: "maker-a", model_id: "model-a", transport: "openai-compatible-http", provider_ref: "provider:a" };
const UPDATE_BY_STRANGER = "99999999-0000-4000-8000-000000000001";

const QUESTION = "Should Harbour Town build a second ferry pier?";
const PATH_LINE = "Yes: a second pier would cut the queues.";

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  logins = await provisionRlsLogins(database);
  api = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  configureContentEncryption(api, contentCipherFor(database.pool)!);
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
  configureContentEncryption(runner, contentCipherFor(database.pool)!);
  runnerBeside = createPool(logins.url("RUNNER_DATABASE_URL"));
  configureContentEncryption(runnerBeside, contentCipherFor(database.pool)!);
  erasure = createPool(logins.url("ERASURE_DATABASE_URL"));
  requests = createPool(logins.url("DATABASE_URL"), { crossAccount: api });
}, 300_000);

afterAll(async () => {
  await Promise.all([api?.end(), runner?.end(), runnerBeside?.end(), erasure?.end(), requests?.end()]);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;

async function firstDebate(): Promise<Readonly<{ root: string; position: string }>> {
  const root = await createEncryptedStoryRun(database.pool, owner, QUESTION);
  const { answerId } = await persistTerminalRun({ pool: database.pool, runId: root, fixtureKey: randomUUID(), factBundle: FACTS });
  const position = randomUUID();
  const paragraph = { text: "A paragraph.", node_refs: [position] };
  const body = StoryBodySchema.parse({ shape_id: "general",
    short: { headline: "Headline.", summary: "Summary.", confidence: "Fairly sure.",
      paths: [{ position_ref: position, fate: "HELD_UP", line: PATH_LINE, node_refs: [position] }], change: paragraph },
    why: { reasons: [paragraph] }, long: { sections: ["One", "Two", "Three"].map((title) => ({ title, paragraphs: [paragraph] })) },
    reviewer_note: null });
  expect(await new StoryRepository(database.pool).insert({ runId: root, answerId, answerVersion: 1, outcome: "READY", failureCode: null,
    shapeId: "general", packVersion: "2026-09-26.1", packFingerprint: "f".repeat(64),
    storytellerLineage: { maker: "maker-a", model_id: "model-a", transport: "openai-compatible-http", provider_ref: "provider:a" },
    checkerLineage: { maker: "maker-b", model_id: "model-b", transport: "openai-compatible-http", provider_ref: "provider:b" },
    rounds: 1, artifactRefs: [randomUUID()], body, reservation: null, verdictBasis: null, pointNumbers: null, languageTag: "en",
    storytellerRepairs: 0 })).toBe("INSERTED");
  return { root, position };
}

/** A dig of `parent`'s path, joined at start with its picks kept (the asks route's two steps), then settled. */
async function settledDig(parent: string, position: string, level: number): Promise<Readonly<{ dig: string; workItemId: string }>> {
  const dig = await createEncryptedStoryRun(database.pool, owner, `Level ${String(level)}: would winter ridership fill it?`);
  expect(await new PostgresInvestigationRepository(api).join({ ownerRef: owner.ownerRef, parentRunId: parent, childRunId: dig,
    places: [`path:${position}`], mode: "quick" })).toMatchObject({ outcome: "JOINED", digLevel: level });
  expect(await new PostgresDigPicksRepository(api).record({ ownerRef: owner.ownerRef, runId: dig, parentRunId: parent, positionRef: position,
    picks: [{ kind: "NEEDS_MORE_WEB", suggestionId: "sg-1", place: `path:${position}`, author: "AI_SUGGESTION", text: "Does winter ridership fall?" }] })).toBe("RECORDED");
  const { workItemId } = await persistTerminalRun({ pool: database.pool, runId: dig, fixtureKey: randomUUID(), factBundle: FACTS });
  return { dig, workItemId };
}

const contractOf = (packet: PromptPacket): string => readPromptFrame({ messages: packet.messages.slice(0, 2) }).contractId;
/** The path writer, either version: a dig's own rewrite asks v4, a climb's rewrite of a path above v3. */
const isRewriteWriter = (packet: PromptPacket): boolean => /^path-rewrite\.(?:writer\.v[345]|climb-writer\.v1)$/u.test(contractOf(packet));
/** The main answer's writer: the update's own (answer-update v1), or the report's. */
const isAnswerWriter = (packet: PromptPacket): boolean => /^(?:report\.|answer-update\.)/u.test(contractOf(packet));
let texts = 0;
/** A rewrite in new words each time: every level it reaches really changes. */
const freshRewrite = (packet: PromptPacket) => fittingRewrite(packet, { line: `Partly: draft ${String(++texts)} of what the pier does for the town.` });
/** A rewrite that says what the path already says: it changes nothing. */
function sameRewrite(packet: PromptPacket): string {
  const path = JSON.parse(fieldsOf(packet).get("path")!) as { line: string; summary?: string; fate: string };
  return fittingRewrite(packet, { line: path.line, summary: path.summary ?? "The same text as before.", fate: path.fate });
}

/** Haiku and GLM through the REAL gateway on the runner's login, each vendor a scripted fetch that reads what it was sent. */
type Behaviour = Readonly<{ writeSame?: (packet: PromptPacket) => boolean; failWriterWhen?: (packet: PromptPacket) => boolean; metered?: boolean;
  /** The suggestion calls are refused while this says so. */
  failSuggestWhen?: () => boolean;
  /** The replies that cannot be read. */
  unreadableWhen?: (packet: PromptPacket) => boolean;
  /** What a call waits for, once it is sent, before its answer comes. */
  answersAfter?: (packet: PromptPacket) => Promise<void> | undefined }>;
const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
/** The money seams as main.ts builds them, on the ledger, with made-up ceilings. */
function meteredSeams(pool: Pool) {
  const guard = () => new CostEnvelopeGuard({ store: new PostgresModelSpendStore(pool),
    policy: { perRunCeilingMicros: 250_000, dailyCeilingMicros: 2_000_000, perStoryCeilingMicros: 100_000, closingCeilingMicros: 440_000 } });
  return {
    buildPathRewriteCostEnvelopeSeam: (runId: string) => guard().pathRewriteSeam({ runId, price: PRICE, requireReportedUsage: true }),
    buildPathClimbCostEnvelopeSeam: (runId: string) => guard().pathClimbSeam({ runId, price: PRICE, requireReportedUsage: true }),
    buildAnswerUpdateCostEnvelopeSeam: (runId: string) => guard().answerUpdateSeam({ runId, price: PRICE, requireReportedUsage: true }),
    buildInvestigationReportCostEnvelopeSeam: (runId: string) => guard().investigationReportSeam({ runId, price: PRICE, requireReportedUsage: true })
  };
}
function vendors(behaviour: Behaviour = {}, pool: Pool = runner) {
  const sent = { haiku: [] as PromptPacket[], glm: [] as PromptPacket[] };
  const gateway = (name: "haiku" | "glm", model: string, maker: string) => createPostgresProviderGateway(pool, {
    endpoint: "http://fixture/v1", model, maker, ...(behaviour.metered === true ? meteredSeams(pool) : {}),
    fetchImplementation: async (_url, init) => {
      const packet = { messages: (JSON.parse(String(init?.body)) as { messages: PromptPacket["messages"] }).messages };
      sent[name].push(packet);
      await behaviour.answersAfter?.(packet);
      if (behaviour.failWriterWhen?.(packet) === true) return new Response("{}", { status: 400 });
      if (contractOf(packet).startsWith("web.suggest") && behaviour.failSuggestWhen?.() === true) return new Response("{}", { status: 400 });
      const content = behaviour.unreadableWhen?.(packet) === true ? "not json"
        : contractOf(packet).startsWith("web.suggest") ? JSON.stringify({ suggestions: [] })
        : contractOf(packet).startsWith("report.story-check.") ? SATISFIED_STORY
        : contractOf(packet).startsWith("report.story.") ? fittingStory(packet)
        : contractOf(packet).startsWith("report.graphic.") ? JSON.stringify({ graphics: [] })
        : contractOf(packet).includes("check") || isChecker(packet) ? SATISFIED
        : contractOf(packet).startsWith("report.") ? JSON.stringify({ segments: [{ text: `The whole debate now points to version ${String(++texts)}.`, rests_on: [] }] })
        // The update's own writer says what moved beside the answer.
        : contractOf(packet).startsWith("answer-update.") ? JSON.stringify({ segments: [{ text: `The whole debate now points to version ${String(++texts)}.`, rests_on: [] }],
          moved: "The answer now weighs what the dig found.", settled: "", still_open: null })
          : behaviour.writeSame?.(packet) === true ? sameRewrite(packet) : freshRewrite(packet);
      return new Response(JSON.stringify({ id: `${name}-${String(sent[name].length)}`, model,
        choices: [{ message: { content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 20 } }));
    }
  });
  const members = [{ provider: gateway("haiku", PATH_REWRITE_WRITER_MODEL, "Anthropic"), providerRef: "ref-haiku", maker: "Anthropic" },
    { provider: gateway("glm", PATH_REWRITE_CHECKER_MODEL, "Z.AI"), providerRef: "ref-glm", maker: "Z.AI" }];
  return { sent, members };
}

function composed(members: ReturnType<typeof vendors>["members"], logged: string[] = [], pool: Pool = runner) {
  const rewrite = composePathRewrite({ pool, members, log: (event) => { logged.push(event); },
    targets: [{ providerRef: "ref-haiku", model: PATH_REWRITE_WRITER_MODEL }, { providerRef: "ref-glm", model: PATH_REWRITE_CHECKER_MODEL }] });
  expect(rewrite).toBeDefined();
  return rewrite!;
}

/** Node ids are the debate's own: each dig's snapshot gets its own, as each settled run has. */
function nodesOf(dig: string) {
  const idOf = (name: string) => `${dig.slice(0, 8)}-0000-4000-8000-0000000000${name}`;
  return { yes: idOf("01"), no: idOf("02"), queues: idOf("03"), bridge: idOf("04"), buses: idOf("05") };
}
function ownNodes(snapshot: StoryWriteInput, dig: string) {
  const ids = nodesOf(dig);
  const to = new Map<string, string>(Object.entries(DIG_NODES).map(([name, id]) => [id, ids[name as keyof typeof ids]]));
  return { ...snapshot,
    nodes: snapshot.nodes.map((node) => ({ ...node, nodeId: to.get(node.nodeId)! })),
    arrows: snapshot.arrows.map((arrow) => ({ ...arrow, sourceNodeId: to.get(arrow.sourceNodeId)!, targetNodeId: to.get(arrow.targetNodeId!)! })),
    verdictBasis: { ...snapshot.verdictBasis, winner_node_id: ids.no, runner_up_node_id: ids.yes } } as StoryWriteInput;
}
const snapshotOf = (dig: string, workItemId: string, members: ReturnType<typeof vendors>["members"]) => ownNodes(digSnapshot(dig, {
  resolve: (ref: string) => { const member = members.find((entry) => entry.providerRef === ref);
    return member === undefined ? null : { provider: member.provider, providerRef: member.providerRef }; },
  backups: members }, { workItemId }), dig);

const rowOf = async (dig: string) => (await database.pool.query<{ outcome: string; failure_code: string | null; fate_before: string }>(
  "SELECT outcome, failure_code, fate_before FROM identity.path_rewrite WHERE run_id = $1", [dig])).rows;

const firstWriterField = (sent: readonly PromptPacket[], name: string) => {
  const writer = sent.find((packet) => !isChecker(packet));
  return fieldsOf(writer!).get(name);
};

describe("decision 1: a dig below level 1 reads its parent path from the parent dig's rewrite", () => {
  it("a two-level chain: the level-2 dig rewrites the level-1 dig's path, on the text that dig's rewrite wrote", async () => {
    const { root, position } = await firstDebate();
    const one = vendors();
    const rewrite = composed(one.members);
    const first = await settledDig(root, position, 1);
    expect(await runDigPathRewrite(rewrite.settings, snapshotOf(first.dig, first.workItemId, one.members))).toBe(true);
    expect(await rowOf(first.dig)).toMatchObject([{ outcome: "READY", failure_code: null, fate_before: "HELD_UP" }]);

    // `fittingRewrite` writes the level-1 dig's own paths: "No" (first, HELD_UP) and "Yes" (second, FELL).
    const two = vendors();
    const second = await settledDig(first.dig, nodesOf(first.dig).yes, 2);
    expect(await runDigPathRewrite(composed(two.members).settings, snapshotOf(second.dig, second.workItemId, two.members))).toBe(true);
    expect(await rowOf(second.dig)).toMatchObject([{ outcome: "READY", failure_code: null, fate_before: "FELL" }]);
    const path = JSON.parse(firstWriterField(two.sent.haiku, "path")!) as { line: string; fate: string; points: Array<{ text: string }> };
    expect(path).toMatchObject({ line: "Winter crowds fill both piers.", fate: "FELL" });
    // Its points are the ones the level-1 dig argued on that path, as its settled run gave them.
    expect(path.points.map((point) => point.text)).toEqual(["Buses carry the winter commuters."]);
    // The main question is the first debate's, not the level-1 dig's.
    expect(firstWriterField(two.sent.haiku, "question")).toBe(QUESTION);
  }, 120_000);

  it("a three-level chain: each level reads the level above's rewrite, on the path it dug", async () => {
    const { root, position } = await firstDebate();
    let parent = root;
    let dugPath = position;
    const levels: string[] = [];
    for (const level of [1, 2, 3]) {
      const team = vendors();
      const settled = await settledDig(parent, dugPath, level);
      expect(await runDigPathRewrite(composed(team.members).settings, snapshotOf(settled.dig, settled.workItemId, team.members))).toBe(true);
      expect(await rowOf(settled.dig)).toMatchObject([{ outcome: "READY", failure_code: null }]);
      if (level > 1) {
        expect(JSON.parse(firstWriterField(team.sent.haiku, "path")!)).toMatchObject({ line: "Winter ridership falls.", fate: "HELD_UP" });
      }
      levels.push(settled.dig);
      parent = settled.dig;
      dugPath = nodesOf(settled.dig).no;
    }
    expect(levels).toHaveLength(3);
  }, 180_000);

  it("a parent dig whose own rewrite failed: its path reads from what its settled run gave, and the turn still writes", async () => {
    const { root, position } = await firstDebate();
    const first = await settledDig(root, position, 1);
    const rewrite = composed(vendors().members);
    // No member answers: the level-1 dig's rewrite ends FAILED with its own paths stored (past its give-up time: 0197 keeps it
    // within its 24 hours for a later try).
    expect(await runDigPathRewrite({ ...rewrite.settings, giveUpMs: 0 }, ownNodes(digSnapshot(first.dig, { resolve: () => null, backups: [] }, { workItemId: first.workItemId }), first.dig))).toBe(true);
    expect(await rowOf(first.dig)).toMatchObject([{ outcome: "FAILED" }]);

    const team = vendors();
    const second = await settledDig(first.dig, nodesOf(first.dig).no, 2);
    await runDigPathRewrite(composed(team.members).settings, snapshotOf(second.dig, second.workItemId, team.members));
    expect(await rowOf(second.dig)).toMatchObject([{ outcome: "READY", failure_code: null }]);
    expect(JSON.parse(firstWriterField(team.sent.haiku, "path")!)).toMatchObject({ line: "No: winter ridership falls by half." });
  }, 120_000);
});

const updatesOf = async (dig: string) => (await database.pool.query<{ update_id: string; climb_step: number; parent_run_id: string; position_ref: string; outcome: string | null;
  changed: boolean | null; failure_code: string | null; fate_before: string | null }>(
  `SELECT turn.update_id, turn.climb_step, turn.parent_run_id, turn.position_ref, row_found.outcome, row_found.changed, row_found.failure_code, row_found.fate_before
     FROM identity.path_update_turn AS turn LEFT JOIN identity.path_update AS row_found ON row_found.update_id = turn.update_id
    WHERE turn.run_id = $1 ORDER BY turn.climb_step`, [dig])).rows;
const versionsOf = async (root: string) => (await database.pool.query<{ answer_seq: number; trigger_kind: string; trigger_run_id: string; paid_by_owner_ref: string | null;
  outcome: string; content_ciphertext: unknown }>(
  "SELECT answer_seq, trigger_kind, trigger_run_id, paid_by_owner_ref, outcome, content_ciphertext FROM identity.main_answer_update WHERE run_id = $1 ORDER BY answer_seq", [root])).rows;
const allCallSitesOf = async (run: string) => (await database.pool.query<{ call_site_key: string }>(
  `SELECT call_site_key FROM ledger.ledger_entry WHERE run_id = $1 AND action_kind = 'MODEL_CALL' ORDER BY sequence`, [run])).rows.map((row) => row.call_site_key);
const isSuggestSite = (key: string): boolean => key.startsWith("PATH_REWRITE:SUGGEST:");
/** The rewrites' and answer updates' calls, in order; the suggestions run all at once, so they are counted apart. */
const callSitesOf = async (run: string) => (await allCallSitesOf(run)).filter((key) => !isSuggestSite(key));
const suggestSitesOf = async (run: string) => (await allCallSitesOf(run)).filter(isSuggestSite).sort();

/** Digs stacked on one path, each settling and rewriting with its own vendors. */
async function chain(root: string, position: string, depth: number, behaviourOf: (level: number) => Behaviour = () => ({})) {
  const digs: string[] = [];
  const teams: Array<ReturnType<typeof vendors>> = [];
  let parent = root;
  let dugPath = position;
  for (let level = 1; level <= depth; level += 1) {
    const team = vendors(behaviourOf(level));
    const settled = await settledDig(parent, dugPath, level);
    await runDigPathRewrite(composed(team.members).settings, snapshotOf(settled.dig, settled.workItemId, team.members));
    digs.push(settled.dig);
    teams.push(team);
    parent = settled.dig;
    dugPath = nodesOf(settled.dig).no;
  }
  return { digs, teams };
}

describe("decision 2: a rewrite that really changed a path rewrites the path above, to the first debate", () => {
  it("a level-3 dig climbs two levels, each on the current text, paid on the dig's own run, and the main answer follows", async () => {
    const { root, position } = await firstDebate();
    const { digs: [one, two, three], teams } = await chain(root, position, 3);
    const team = teams[2]!;
    const updates = await updatesOf(three!);
    expect(updates).toMatchObject([
      { climb_step: 1, parent_run_id: one, position_ref: nodesOf(one!).no, outcome: "READY", changed: true, failure_code: null },
      { climb_step: 2, parent_run_id: root, position_ref: position, outcome: "READY", changed: true, failure_code: null }
    ]);
    expect(await updatesOf(one!)).toEqual([]);
    expect(await updatesOf(two!)).toMatchObject([{ climb_step: 1, parent_run_id: root, changed: true }]);
    // Every call is the dig's own run's, at the climb's own sites; the debates it rewrote are charged nothing.
    expect(await callSitesOf(three!)).toEqual(["PATH_REWRITE:WRITER:1", "PATH_REWRITE:CHECKER:1", "PATH_CLIMB:WRITER:1", "PATH_CLIMB:CHECKER:1",
      "PATH_CLIMB:WRITER:1", "PATH_CLIMB:CHECKER:1", "ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_CHECK:1"].map((key) => key));
    // Its own paths' suggestions, the path it rewrote and, Q-D8, the level it changed: each its own call site. The first debate's path has no
    // point here, so it has nothing a suggestion could start from.
    expect(await suggestSitesOf(three!)).toEqual(["1", "2", "97", "98"].map((path) => `PATH_REWRITE:SUGGEST:${path}`));
    // The level above is written on the same prompts, its follow-up's changed path at its new text.
    const climbs = team.sent.haiku.filter((packet) => isRewriteWriter(packet));
    expect(climbs).toHaveLength(3);
    const below = JSON.parse(fieldsOf(climbs[1]!).get("dig_paths")!) as Array<{ statement: string }>;
    const newText = JSON.parse(fieldsOf(climbs[2]!).get("dig_paths")!) as Array<{ statement: string }>;
    expect(below.map((path) => path.statement).join(" ")).toMatch(/^Partly: draft \d+/u);
    expect(newText.map((path) => path.statement).join(" ")).toMatch(/^Partly: draft \d+/u);
    expect(fieldsOf(climbs[2]!).get("question")).toBe(QUESTION);
    // The main answer: one version per trigger, each naming who paid, numbered on the root.
    const versions = await versionsOf(root);
    expect(versions.map((row) => [row.answer_seq, row.trigger_kind, row.trigger_run_id, row.paid_by_owner_ref, row.outcome])).toEqual([
      [1, "PATH_REWRITE", one, owner.ownerRef, "READY"], [2, "PATH_UPDATE", two, owner.ownerRef, "READY"], [3, "PATH_UPDATE", three, owner.ownerRef, "READY"]]);
    // The report's own prompts: the first update reads no earlier answer, a later one reads the version before.
    const answers = team.sent.haiku.filter((packet) => isAnswerWriter(packet));
    // Its material is the tree as it stands: the first debate's path at the climb's own text, which no dig's card holds.
    const climbedLine = (JSON.parse(fieldsOf(team.sent.glm.filter(isChecker).at(-1)!).get("rewrite")!) as { line: string }).line;
    expect((JSON.parse(fieldsOf(answers[0]!).get("first_debate")!) as { paths: Array<{ line: string; story_line?: string }> }).paths[0]).toMatchObject({ line: climbedLine, story_line: PATH_LINE });
    expect((JSON.parse(fieldsOf(teams[0]!.sent.haiku.find((packet) => isAnswerWriter(packet))!).get("first_debate")!) as { paths: Array<{ line: string }> }).paths[0]!.line).toMatch(/^Partly: draft/u);
    // The update's own writer over the v6 later follow-ups writer: it also says what moved.
    expect(answers.map(contractOf)).toEqual(["answer-update.later.follow-ups.v1"]);
    // The update's own check (the v5 check's words and its own criterion).
    expect(team.sent.glm.at(-1)!.messages[0]!.content).toContain("answer-update-check.v1");
    expect(JSON.parse(fieldsOf(answers[0]!).get("earlier_report") ?? "null")).not.toBeNull();
  }, 180_000);

  it("the money: the climb and the answer update are charged on the dig's run, each under its own source, and the first debate pays nothing", async () => {
    const { root, position } = await firstDebate();
    const { digs: [one, two] } = await chain(root, position, 2, () => ({ metered: true }));
    const spend = async (run: string) => (await database.pool.query<{ spend_source: string; calls: string }>(
      "SELECT spend_source, count(*)::text AS calls FROM ledger.model_spend WHERE run_id = $1 GROUP BY spend_source ORDER BY spend_source", [run])).rows;
    expect(await spend(two!)).toEqual([{ spend_source: "ANSWER_UPDATE", calls: "2" }, { spend_source: "PATH_CLIMB", calls: "2" }, { spend_source: "PATH_REWRITE", calls: String(2 + (await suggestSitesOf(two!)).length) }]);
    expect(await spend(one!)).toEqual([{ spend_source: "ANSWER_UPDATE", calls: "2" }, { spend_source: "PATH_REWRITE", calls: String(2 + (await suggestSitesOf(one!)).length) }]);
    expect(await spend(root)).toEqual([]);
    const [version] = (await versionsOf(root)).slice(-1);
    expect(version!.trigger_run_id).toBe(two);
    const spent = (await database.pool.query<{ spent_micros: string }>("SELECT spent_micros::text FROM identity.main_answer_update WHERE run_id = $1 ORDER BY answer_seq DESC LIMIT 1", [root])).rows[0]!;
    expect(Number(spent.spent_micros)).toBeGreaterThan(0);
  }, 180_000);

  it("one place after each climb's rewrite is recorded: it is told the path and how the level came out", async () => {
    const { root, position } = await firstDebate();
    const { digs: [one] } = await chain(root, position, 1);
    const team = vendors();
    const rewrite = composed(team.members);
    const levels: unknown[] = [];
    const settled = await settledDig(one!, nodesOf(one!).no, 2);
    const { afterStored: _unused, ...withoutClimb } = rewrite.settings;
    await runDigPathRewrite(withoutClimb, snapshotOf(settled.dig, settled.workItemId, team.members));
    expect(await advanceTree({ ...rewrite.treeSweep.tree, afterLevel: (level) => { levels.push(level); } }, settled.dig)).toBe("ANSWER_UPDATED");
    expect((await database.pool.query<{ settled: boolean }>("SELECT identity.dig_is_settled($1) AS settled", [settled.dig])).rows[0]!.settled).toBe(true);
    expect(levels).toEqual([{ digRunId: settled.dig, parentRunId: root, positionRef: position, updateId: pathUpdateIdOf(settled.dig, 1), outcome: "CHANGED" }]);
  }, 120_000);

  it("stops as soon as a level comes out unchanged: nothing above is written and the answer stays", async () => {
    const { root, position } = await firstDebate();
    const { digs: [one] } = await chain(root, position, 1);
    expect(await versionsOf(root)).toHaveLength(1);
    const logged: string[] = [];
    // The level-2 dig really changes the path it dug; the first debate's path above comes out the same.
    const team = vendors({ writeSame: (packet) => (JSON.parse(fieldsOf(packet).get("path")!) as { line: string }).line.startsWith("Partly") });
    const settled = await settledDig(one!, nodesOf(one!).no, 2);
    await runDigPathRewrite(composed(team.members, logged).settings, snapshotOf(settled.dig, settled.workItemId, team.members));
    expect(await updatesOf(settled.dig)).toMatchObject([{ climb_step: 1, parent_run_id: root, outcome: "READY", changed: false }]);
    expect(await versionsOf(root)).toHaveLength(1);
    expect((await callSitesOf(settled.dig)).filter((key) => key.startsWith("ANSWER_UPDATE:"))).toEqual([]);
  }, 120_000);

  it("a dig that changes nothing takes no turn above and pays for nothing more", async () => {
    const { root, position } = await firstDebate();
    const { digs: [one] } = await chain(root, position, 1, () => ({ writeSame: () => true }));
    expect(await rowOf(one!)).toMatchObject([{ outcome: "READY" }]);
    expect(await updatesOf(one!)).toEqual([]);
    expect(await versionsOf(root)).toEqual([]);
    expect(await callSitesOf(one!)).toEqual(["PATH_REWRITE:WRITER:1", "PATH_REWRITE:CHECKER:1"]);
  }, 60_000);

  it("a level every writer failed is kept for a later try, then, past its give-up, ends in a FAILED row, keeps the path's text, and the climb stops", async () => {
    const { root, position } = await firstDebate();
    const { digs: [one] } = await chain(root, position, 1);
    const team = vendors({ failWriterWhen: (packet) => isRewriteWriter(packet)
      && (JSON.parse(fieldsOf(packet).get("path")!) as { line: string }).line.startsWith("Partly") });
    const settled = await settledDig(one!, nodesOf(one!).no, 2);
    const composition = composed(team.members);
    await runDigPathRewrite(composition.settings, snapshotOf(settled.dig, settled.workItemId, team.members));
    expect(await rowOf(settled.dig)).toMatchObject([{ outcome: "READY" }]);
    // Ours (every writer unreachable): no row yet, the turn kept for the sweep.
    expect(await updatesOf(settled.dig)).toMatchObject([{ climb_step: 1, outcome: null }]);
    const giveUp = () => new Date(Date.now() + 25 * 60 * 60_000);
    await sweepTreeUpdates({ ...composition.treeSweep, tree: { ...composition.treeSweep.tree, now: giveUp }, now: giveUp, windowMs: 26 * 60 * 60_000 });
    const [update] = await updatesOf(settled.dig);
    expect(update).toMatchObject({ climb_step: 1, parent_run_id: root, outcome: "FAILED", changed: null });
    expect(update!.failure_code).toMatch(/^PATH_REWRITE_/u);
    expect(await versionsOf(root)).toHaveLength(1);
  }, 120_000);

  it("a climb killed after its writer answered goes on from the sweep: the writer is replayed, nothing is paid twice", async () => {
    const { root, position } = await firstDebate();
    const { digs: [one] } = await chain(root, position, 1);
    const settled = await settledDig(one!, nodesOf(one!).no, 2);
    const first = vendors();
    const writers = () => first.sent.haiku.filter((packet) => isRewriteWriter(packet)).length;
    let climbWriterAnswered = false;
    // The first runner dies once the climb's writer has answered: nothing it does after that returns, and a dead program holds no claim.
    const { claim: _gone, ...dying } = composed(first.members).settings;
    void runDigPathRewrite(dying, { ...snapshotOf(settled.dig, settled.workItemId, first.members),
      stepLease: <T>(use: () => Promise<T>) => (climbWriterAnswered ? new Promise<T>(() => undefined) : use().then((value) => {
        if (writers() >= 2) climbWriterAnswered = true;
        return value;
      })) });
    for (let at = 0; at < 2_000 && !climbWriterAnswered; at += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(climbWriterAnswered).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await updatesOf(settled.dig)).toMatchObject([{ climb_step: 1, outcome: null }]);
    expect((await callSitesOf(settled.dig)).filter((key) => key === "PATH_CLIMB:WRITER:1")).toHaveLength(1);

    // A new runner process: its own composition and members; the sweep finds the dig once it stood still.
    const again = vendors();
    const fresh = composed(again.members);
    const later = () => new Date(Date.now() + 60 * 60_000);
    const pass = await sweepTreeUpdates({ ...fresh.treeSweep, now: later });
    expect(pass.advanced).toBeGreaterThanOrEqual(1);
    expect(await updatesOf(settled.dig)).toMatchObject([{ climb_step: 1, outcome: "READY", changed: true }]);
    // The writer's answer came from the record: this runner bought only the checker, then the answer update.
    expect(again.sent.haiku.filter((packet) => isRewriteWriter(packet))).toHaveLength(0);
    expect(again.sent.glm.filter(isChecker)).toHaveLength(1);
    expect((await callSitesOf(settled.dig)).filter((key) => key === "PATH_CLIMB:WRITER:1")).toHaveLength(1);
    expect((await versionsOf(root)).map((row) => row.trigger_run_id)).toEqual([one, settled.dig]);
    // Run again: every row is there, so nothing is written or bought.
    const sentBefore = again.sent.haiku.length + again.sent.glm.length;
    const repeat = await sweepTreeUpdates({ ...fresh.treeSweep, now: later });
    expect(repeat.listed).toBeGreaterThanOrEqual(1);
    expect(again.sent.haiku.length + again.sent.glm.length).toBe(sentBefore);
    expect(await versionsOf(root)).toHaveLength(2);
  }, 180_000);

  it("a runner that stopped right after a dig's row: the sweep starts the climb that nothing else knew was owed", async () => {
    const { root, position } = await firstDebate();
    const { digs: [one] } = await chain(root, position, 1);
    const settled = await settledDig(one!, nodesOf(one!).no, 2);
    const first = vendors();
    const stopped = composed(first.members);
    const { afterStored: _dropped, ...withoutClimb } = stopped.settings;
    await runDigPathRewrite(withoutClimb, snapshotOf(settled.dig, settled.workItemId, first.members));
    expect(await rowOf(settled.dig)).toMatchObject([{ outcome: "READY" }]);
    expect(await updatesOf(settled.dig)).toEqual([]);
    const again = vendors();
    await sweepTreeUpdates({ ...composed(again.members).treeSweep, now: () => new Date(Date.now() + 60 * 60_000) });
    expect(await updatesOf(settled.dig)).toMatchObject([{ climb_step: 1, parent_run_id: root, outcome: "READY", changed: true }]);
    expect((await versionsOf(root)).map((row) => row.trigger_kind)).toEqual(["PATH_REWRITE", "PATH_UPDATE"]);
  }, 120_000);

  it("a runner that stopped right after a dig's row, before its own suggestions: the tree's sweep writes them once, with the climb", async () => {
    const { root, position } = await firstDebate();
    const { digs: [one] } = await chain(root, position, 1);
    const settled = await settledDig(one!, nodesOf(one!).no, 2);
    const first = vendors();
    const { afterStored: _dropped, suggest: _unasked, ...stoppedEarly } = composed(first.members).settings;
    await runDigPathRewrite(stoppedEarly, snapshotOf(settled.dig, settled.workItemId, first.members));
    expect(await rowOf(settled.dig)).toMatchObject([{ outcome: "READY" }]);
    const own = [nodesOf(settled.dig).no, nodesOf(settled.dig).yes];
    const ownSites = async () => (await suggestSitesOf(settled.dig)).filter((key) => ["PATH_REWRITE:SUGGEST:1", "PATH_REWRITE:SUGGEST:2"].includes(key));
    for (const ref of own) expect(await setsOn(settled.dig, ref)).toEqual([]);
    expect(await ownSites()).toEqual([]);
    const later = () => new Date(Date.now() + 60 * 60_000);
    await sweepTreeUpdates({ ...composed(vendors().members).treeSweep, now: later });
    for (const ref of own) expect(await setsOn(settled.dig, ref)).toEqual([{ set_id: ownPathSuggestionsSetIdOf(settled.dig, ref), run_id: settled.dig }]);
    expect(await ownSites()).toEqual(["PATH_REWRITE:SUGGEST:1", "PATH_REWRITE:SUGGEST:2"]);
    expect(await updatesOf(settled.dig)).toMatchObject([{ climb_step: 1, parent_run_id: root, outcome: "READY", changed: true }]);
    expect((await database.pool.query<{ settled: boolean }>("SELECT identity.dig_is_settled($1) AS settled", [settled.dig])).rows[0]!.settled).toBe(true);
    // Another pass: every path has its set, so nothing more is asked or paid.
    await sweepTreeUpdates({ ...composed(vendors().members).treeSweep, now: later });
    expect(await ownSites()).toEqual(["PATH_REWRITE:SUGGEST:1", "PATH_REWRITE:SUGGEST:2"]);
  }, 180_000);

  /**
   * A dig of level 2 whose own suggestions are refused while `failing()` says so (each refused call is sent its whole allowance of
   * attempts), with the estimate's own read of what it holds room for, and the sweep of a runner at a later time on this dig alone.
   */
  async function digWithFailedSuggestions(failing: () => boolean) {
    const { root, position } = await firstDebate();
    const { digs: [one] } = await chain(root, position, 1);
    const settled = await settledDig(one!, nodesOf(one!).no, 2);
    const team = vendors({ failSuggestWhen: failing });
    const composition = composed(team.members);
    await runDigPathRewrite(composition.settings, snapshotOf(settled.dig, settled.workItemId, team.members));
    const ownSites = async () => (await allCallSitesOf(settled.dig)).filter((key) => ["PATH_REWRITE:SUGGEST:1", "PATH_REWRITE:SUGGEST:2"].includes(key));
    const isSettled = async () => (await database.pool.query<{ settled: boolean }>("SELECT identity.dig_is_settled($1) AS settled", [settled.dig])).rows[0]!.settled;
    const held = async () => (await database.pool.query<{ held: number }>(`SELECT count(*)::int AS held FROM (${PREVIEW_UNFINISHED_RUNS_SQL}) AS unfinished`,
      [true, PREVIEW_STORY_HOLD_WINDOW_SECONDS])).rows[0]!.held;
    /** `minutes` from now, the asks sent under `contractHash` (another release's, after an upload; the same one, absent). */
    const sweepAt = (minutes: number, contractHash?: string) => {
      const at = () => new Date(Date.now() + minutes * 60_000);
      const store = postgresPathSuggestionsStore(runner);
      const settings = { ...composition.settings, now: at,
        ...(contractHash === undefined ? {} : { suggest: (job: DigSuggestionsJob) => writeOwnPathSuggestions(job, store, async () => "[]", contractHash) }) };
      return { ...composition.treeSweep, now: at, list: async () => [settled.dig],
        owed: (digRunId: string, askAgain: boolean) => owedDigSuggestions(settings, composition.sweep.roles, store, digRunId, askAgain) };
    };
    return { dig: settled.dig, ownSites, isSettled, held, sweepAt };
  }
  /** Each refused ask is sent its whole allowance at each of the dig's two own paths. */
  const SENDS_PER_ASK = 2 * PATH_REWRITE_POLICY.writerBound.maxAttempts;
  /** The estimate's hold window, module-private in apps/api preview-budget-estimate.ts (a source constant), read from its source. */
  const PREVIEW_STORY_HOLD_WINDOW_SECONDS = Number(/const PREVIEW_STORY_HOLD_WINDOW_SECONDS = (\d+);/u.exec(
    readFileSync(join(process.cwd(), "apps/api/src/preview-budget-estimate.ts"), "utf8"))![1]);

  it("a dig whose own suggestions failed stays held by the estimate before Start between the AI's asks; three asks in all, however many uploads give its call site a fresh allowance; then it is marked and no longer held", async () => {
    const dig = await digWithFailedSuggestions(() => true);
    // The first asks failed: the dig is not marked settled, so the estimate holds its room.
    expect(await dig.ownSites()).toHaveLength(SENDS_PER_ASK);
    expect(await dig.isSettled()).toBe(false);
    const heldBetween = await dig.held();
    // Twenty-one minutes on, after an upload (another contract hash, so a fresh allowance at the site): the second asks, counted
    // first, fail too. Still not marked, still held.
    await sweepTreeUpdates(dig.sweepAt(21, "b".repeat(64)));
    expect(await dig.ownSites()).toHaveLength(2 * SENDS_PER_ASK);
    expect(await dig.isSettled()).toBe(false);
    expect(await dig.held()).toBe(heldBetween);
    // Thirty-one minutes on, after another upload: the third and last asks fail. Nothing more will be asked, so the dig is marked
    // and the estimate stops holding it.
    await sweepTreeUpdates(dig.sweepAt(31, "c".repeat(64)));
    expect(await dig.ownSites()).toHaveLength(3 * SENDS_PER_ASK);
    expect(await dig.isSettled()).toBe(true);
    expect(await dig.held()).toBe(heldBetween - 1);
    // A fourth release would have a fresh allowance again: the store's count is the bound, so nothing is asked.
    await sweepTreeUpdates(dig.sweepAt(45, "d".repeat(64)));
    expect(await dig.ownSites()).toHaveLength(3 * SENDS_PER_ASK);
  }, 180_000);

  it("within one release, an ask again finds its call site's allowance used up: the set stays failed for good, and the dig is marked and no longer held", async () => {
    const dig = await digWithFailedSuggestions(() => true);
    expect(await dig.isSettled()).toBe(false);
    const heldBetween = await dig.held();
    await sweepTreeUpdates(dig.sweepAt(21));
    expect(await dig.ownSites()).toHaveLength(SENDS_PER_ASK);
    expect(await dig.isSettled()).toBe(true);
    expect(await dig.held()).toBe(heldBetween - 1);
    for (const ref of [nodesOf(dig.dig).no, nodesOf(dig.dig).yes]) {
      expect((await setsOn(dig.dig, ref)).at(-1)!.set_id).toBe(ownPathSuggestionsAnswerSetIdOf(dig.dig, ref, 2));
    }
  }, 180_000);

  it("rewrites of one path stay in order: a dig behind an unfinished climb waits, then writes on the climb's text", async () => {
    const { root, position } = await firstDebate();
    const { digs: [one] } = await chain(root, position, 1);
    // The level-2 dig's climb on the first debate's path dies before it writes: its turn holds the path.
    const climbing = await settledDig(one!, nodesOf(one!).no, 2);
    const first = vendors();
    let held = false;
    // A dead program holds no claim.
    const { claim: _gone, ...dying } = composed(first.members).settings;
    void runDigPathRewrite(dying, { ...snapshotOf(climbing.dig, climbing.workItemId, first.members),
      stepLease: <T>(use: () => Promise<T>) => (held ? new Promise<T>(() => undefined) : use().then((value) => {
        if (first.sent.haiku.filter((packet) => isRewriteWriter(packet)).length >= 2) held = true;
        return value;
      })) });
    for (let at = 0; at < 2_000 && !held; at += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await updatesOf(climbing.dig)).toMatchObject([{ parent_run_id: root, outcome: null }]);

    // A second dig of the first debate's path settles now: its turn is behind the climb's, so it writes nothing yet.
    const behind = await settledDig(root, position, 1);
    const waiting = vendors();
    const short = composed(waiting.members);
    await runDigPathRewrite({ ...short.settings, wait: { pollMs: 1, maxWaitMs: 20 } }, snapshotOf(behind.dig, behind.workItemId, waiting.members));
    expect(await rowOf(behind.dig)).toEqual([]);
    expect(waiting.sent.haiku).toEqual([]);

    // The sweeps: the climb ends, and the waiting dig writes on the climb's text.
    const again = vendors();
    const fresh = composed(again.members);
    const later = () => new Date(Date.now() + 60 * 60_000);
    await sweepTreeUpdates({ ...fresh.treeSweep, now: later });
    expect(await updatesOf(climbing.dig)).toMatchObject([{ outcome: "READY", changed: true }]);
    await sweepPathRewrites({ ...fresh.sweep, now: later });
    expect(await rowOf(behind.dig)).toMatchObject([{ outcome: "READY" }]);
    const line = (await new PostgresTreeUpdateRunnerRepository(runner).readLine(root))!.filter((entry) => entry.position_ref === position);
    expect(line.map((entry) => [entry.source, entry.run_id])).toEqual([["PATH_REWRITE", one], ["PATH_UPDATE", climbing.dig], ["PATH_REWRITE", behind.dig]]);
    const writer = again.sent.haiku.find((packet) => isRewriteWriter(packet)
      && fieldsOf(packet).get("picks") !== undefined && (JSON.parse(fieldsOf(packet).get("dig_paths")!) as Array<{ statement: string }>)[0]!.statement.startsWith("No:"));
    expect(writer).toBeDefined();
    // A story's line has no summary: only the rows written since carry one, so this text is the climb's.
    expect(JSON.parse(fieldsOf(writer!).get("path")!)).toMatchObject({ line: expect.stringMatching(/^Partly: draft/u), summary: expect.any(String) });
  }, 180_000);
});

async function withLines(root: string, lines: Readonly<Record<string, string>>): Promise<void> {
  // The ask's own port, on the API's login.
  expect(await postgresPurposeLines(api).record(owner.ownerRef, root, lines)).toBe("RECORDED");
}

const setsOn = async (debate: string, position: string) => (await database.pool.query<{ set_id: string; run_id: string }>(
  "SELECT set_id, run_id FROM identity.path_suggestions WHERE debate_run_id = $1 AND position_ref = $2 ORDER BY recorded_at", [debate, position])).rows;

describe("owner Q-D8: a climb's rewrite refreshes that path's suggestions", () => {
  it("a level that really changed gets its own set, under the dig that paid", async () => {
    const { root, position } = await firstDebate();
    const { digs: [one, two, three] } = await chain(root, position, 3);
    // Level 1's own suggestions on its own path, kept once its rewrite was stored, under level 1 on its own map. Then level 3's climb
    // rewrote that path at its step 1; level 2's own rewrite had already refreshed it, as its step 0.
    expect(await setsOn(one!, nodesOf(one!).no)).toEqual([{ set_id: ownPathSuggestionsSetIdOf(one!, nodesOf(one!).no), run_id: one },
      { set_id: pathSuggestionsSetIdOf(two!, one!, nodesOf(one!).no, 0), run_id: two },
      { set_id: pathSuggestionsSetIdOf(three!, one!, nodesOf(one!).no, 1), run_id: three }]);
    expect(await suggestSitesOf(three!)).toContain("PATH_REWRITE:SUGGEST:97");
    // What the page offers on that path is still the newest set: the climb's refresh, never the dig's own older one.
    expect((await new PostgresPathSuggestionsRepository(runner).readOfRun(one!))!.find((row) => row.position_ref === nodesOf(one!).no)!.run_id).toBe(three);
    // Each dig's own paths each have their set, under the dig, on its own map.
    for (const dig of [one!, two!, three!]) {
      expect(await setsOn(dig, nodesOf(dig).yes)).toEqual([{ set_id: ownPathSuggestionsSetIdOf(dig, nodesOf(dig).yes), run_id: dig }]);
    }
  }, 180_000);

  it("a level that came out unchanged makes no call and keeps the set it had", async () => {
    const { root, position } = await firstDebate();
    const { digs: [one, two] } = await chain(root, position, 2);
    const team = vendors({ writeSame: (packet) => (JSON.parse(fieldsOf(packet).get("path")!) as { line: string }).line.startsWith("Partly") });
    const settled = await settledDig(two!, nodesOf(two!).no, 3);
    await runDigPathRewrite(composed(team.members).settings, snapshotOf(settled.dig, settled.workItemId, team.members));
    expect(await updatesOf(settled.dig)).toMatchObject([{ climb_step: 1, parent_run_id: one, outcome: "READY", changed: false }]);
    expect(await suggestSitesOf(settled.dig)).not.toContain("PATH_REWRITE:SUGGEST:97");
    // Level 1's own set on its own path first, then level 2's refresh; the unchanged level adds none.
    expect((await setsOn(one!, nodesOf(one!).no)).map((set) => set.run_id)).toEqual([one, two]);
  }, 180_000);

  it("Free: the climb and the main answer's update run as on paid, with no suggestion call", async () => {
    const { root, position } = await firstDebate();
    const { digs: [, two] } = await chain(root, position, 2);
    const team = vendors();
    const rewrite = composed(team.members);
    const settled = await settledDig(two!, nodesOf(two!).no, 3);
    const { afterStored: _unused, ...withoutClimb } = rewrite.settings;
    await runDigPathRewrite(withoutClimb, snapshotOf(settled.dig, settled.workItemId, team.members));
    const versions = (await versionsOf(root)).length;
    const tree = rewrite.treeSweep.tree;
    const asFree = { ...tree, ports: { ...tree.ports, digOf: async (run: string) => {
      const dig = await tree.ports.digOf(run);
      return dig === null ? null : { ...dig, free: true };
    } } };
    expect(await advanceTree(asFree, settled.dig)).toBe("ANSWER_UPDATED");
    expect(await updatesOf(settled.dig)).toMatchObject([{ climb_step: 1, outcome: "READY", changed: true }, { climb_step: 2, parent_run_id: root, outcome: "READY", changed: true }]);
    expect(await versionsOf(root)).toHaveLength(versions + 1);
    expect((await suggestSitesOf(settled.dig)).filter((key) => ["PATH_REWRITE:SUGGEST:97", "PATH_REWRITE:SUGGEST:96"].includes(key))).toEqual([]);
  }, 180_000);
});

describe("decision 5: the purpose lines reach every rewrite and answer update", () => {
  it("are read from the first debate at every level; an old debate simply has none", async () => {
    const { root, position } = await firstDebate();
    await withLines(root, { place: "Harbour Town", time: "Before next spring", purpose: "A council vote" });
    const { teams } = await chain(root, position, 2);
    for (const team of teams) {
      for (const packet of team.sent.haiku.filter((sent) => !contractOf(sent).startsWith("web.suggest"))) {
        const fields = fieldsOf(packet);
        expect([fields.get("place"), fields.get("time"), fields.get("purpose")]).toEqual(["Harbour Town", "Before next spring", "A council vote"]);
      }
    }
    expect(teams[1]!.sent.haiku.map(contractOf).filter((contract) => !contract.startsWith("web.suggest"))).toEqual(["path-rewrite.writer.v5", "path-rewrite.climb-writer.v1", "answer-update.later.follow-ups.v1"]);

    const old = await firstDebate();
    const { teams: [oldTeam] } = await chain(old.root, old.position, 1);
    for (const packet of oldTeam!.sent.haiku.filter((sent) => !contractOf(sent).startsWith("web.suggest"))) for (const name of ["place", "time", "purpose"]) expect(fieldsOf(packet).has(name)).toBe(false);
  }, 180_000);
});

const projection = async (answerId: string): Promise<Answer> => {
  const answer = await new ServeRepository(api).readAnswerProjection(answerId, { ownerRef: owner.ownerRef, legacyAskerId: null });
  return AnswerSchema.parse(answer);
};

describe("decision 3: the main answer on the debate's answer", () => {
  it("serves the current version and its history, and the climbed text on the path; never who paid", async () => {
    const { root, position } = await firstDebate();
    const answerId = (await database.pool.query<{ answer_id: string }>("SELECT answer_id FROM serve.answer WHERE run_id = $1", [root])).rows[0]!.answer_id;
    expect((await projection(answerId)).main_answer).toBeUndefined();
    await withLines(root, { purpose: "A council vote" });
    const { digs: [one, two] } = await chain(root, position, 2);
    const answer = await projection(answerId);
    const main = answer.main_answer!;
    expect(main.history.map((version) => [version.version, version.trigger, version.position_ref])).toEqual([[1, "PATH_REWRITE", position], [2, "CHILD_PATH", position]]);
    expect(main.current).toEqual(main.history[1]);
    expect(main.current!.segments[0]!.text).toMatch(/^The whole debate now points to version/u);
    expect(answer.purpose_lines).toEqual({ purpose: "A council vote" });
    // The path's history is the whole line: the dig's own rewrite, then the row the deeper dig's change climbed up.
    const path = answer.path_rewrites!.paths.find((candidate) => candidate.position_ref === position)!;
    expect(path.history.map((rewrite) => [rewrite.dig_run_id, rewrite.cause ?? "DIG"])).toEqual([[one, "DIG"], [two, "CHILD_PATH"]]);
    const newest = path.history[1]!;
    expect(newest.state).toBe("READY");
    expect(path.current).toEqual("text" in newest ? newest.text : null);
    expect(answer.path_rewrites!.changed_since.count).toBe(1);
    const served = JSON.stringify(answer.main_answer);
    expect(served).not.toContain(owner.ownerRef);
    expect(served).not.toContain(one!);
    // The security review's F5 (0171): the owner's own request, on the API's request login, is served the same answer, its run-keyed
    // readers asking the session's owner; the system login above holds the cross-account marker and serves it with no session.
    const asOwner = asRequestOf(requests, await seedLiveSession(database.pool, owner.userId));
    configureContentEncryption(asOwner, contentCipherFor(database.pool)!);
    const own = AnswerSchema.parse(await new ServeRepository(asOwner).readAnswerProjection(answerId, { ownerRef: owner.ownerRef, legacyAskerId: null }));
    expect([own.main_answer, own.purpose_lines, own.path_rewrites]).toEqual([answer.main_answer, answer.purpose_lines, answer.path_rewrites]);
  }, 180_000);
});

describe("decision 23: erasing a dig leaves the answer version it made as written, and the name goes", () => {
  it("the version stays and opens under the first debate's key; what the dig caused on the tree goes; the payer's name goes with the account", async () => {
    const { root, position } = await firstDebate();
    const answerId = (await database.pool.query<{ answer_id: string }>("SELECT answer_id FROM serve.answer WHERE run_id = $1", [root])).rows[0]!.answer_id;
    const { digs: [one, two] } = await chain(root, position, 2);
    const before = (await projection(answerId)).main_answer!;
    expect(before.history).toHaveLength(2);

    // The level-2 dig is erased: its key is gone, its rows on the tree with it.
    await database.pool.query(`INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count)
      VALUES ($1,clock_timestamp(),1,0)`, [two]);
    await erasure.query("SELECT identity.forget_erased_debate_tree_updates($1)", [two]);
    await erasure.query("SELECT identity.forget_erased_debate_dig_model($1)", [two]);
    expect(await updatesOf(two!)).toEqual([]);

    // The version it made stays as written.
    const versions = await versionsOf(root);
    expect(versions.map((row) => row.trigger_run_id)).toEqual([one, two]);
    const after = (await projection(answerId)).main_answer!;
    expect(after.history).toEqual(before.history);
    expect(after.current).toEqual(before.current);

    // The account that paid goes: the row loses its name and the text stays. The account here is another person's (a public debate's digger).
    const diggerId = randomUUID();
    await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
      VALUES ($1,$2,'{}','{}','fixture-password',$3,'active',now())`, [diggerId, createHash("sha256").update(diggerId).digest(), `tree-${diggerId}`]);
    const digger = (await database.pool.query<{ owner_ref: string }>('SELECT owner_ref FROM identity."user" WHERE user_id=$1', [diggerId])).rows[0]!;
    const tree = new PostgresTreeUpdateRunnerRepository(runner);
    const sealed = await withRunContentLease(runner, [root], () => encryptAttestedContentForRun(runner, root, MAIN_ANSWER_UPDATE_CARRIER, UPDATE_BY_STRANGER,
      { v: 1, segments: ["A text a stranger's dig made."], position_ref: position, trigger: "PATH_REWRITE" }));
    const newest = (await tree.readMainAnswers(root))!.at(-1)!;
    expect((await tree.recordMainAnswer({ updateId: UPDATE_BY_STRANGER, rootRunId: root, basedOnUpdateId: newest.update_id, triggerKind: "PATH_UPDATE", triggerId: randomUUID(),
      triggerRunId: two!, paidByOwnerRef: digger.owner_ref, outcome: "READY", failureCode: null, writerLineage: LINEAGE, checkerLineage: LINEAGE, rounds: 1,
      artifactRefs: [], spentMicros: 5, content: sealed, settingsVersion: 4 })).outcome).toBe("RECORDED");
    await database.pool.query('DELETE FROM identity."user" WHERE owner_ref = $1', [digger.owner_ref]);
    const byStranger = (await versionsOf(root)).at(-1)!;
    expect(byStranger).toMatchObject({ paid_by_owner_ref: null, outcome: "READY" });
    expect((await projection(answerId)).main_answer!.current!.segments[0]!.text).toBe("A text a stranger's dig made.");
    expect(JSON.stringify((await projection(answerId)).main_answer)).not.toContain(digger.owner_ref);
  }, 180_000);
});

describe("the tree's sweep reaches every dig that stopped, however many digs there are", () => {
  /** Rows written with their triggers off: `count` digs whose rewrite's one call ended a second apart from `from` on, marked settled or not. */
  async function seededDigs(count: number, from: Date, settled: boolean): Promise<readonly string[]> {
    const digs = Array.from({ length: count }, () => randomUUID());
    const seed = await database.pool.connect();
    try {
      await seed.query("BEGIN");
      await seed.query("SET LOCAL session_replication_role = 'replica'");
      await seed.query(`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome,
          actor_ref, input_hash, contract_hash, started_at, finished_at)
        SELECT ledger.allocate_sequence(), dig.run_id, gen_random_uuid(), 'MODEL_CALL', 'PATH_REWRITE:WRITER:1', 'item-1', 'UNASSIGNED', 'OK',
          'ref-haiku', 'input', 'contract', $2::timestamptz + make_interval(secs => dig.at), $2::timestamptz + make_interval(secs => dig.at)
        FROM unnest($1::uuid[]) WITH ORDINALITY AS dig(run_id, at)`, [digs, from]);
      if (settled) await seed.query("INSERT INTO identity.dig_tree_settled (run_id, owner_ref) SELECT dig, $2 FROM unnest($1::uuid[]) AS dig", [digs, owner.ownerRef]);
      await seed.query("COMMIT");
    } catch (error) {
      await seed.query("ROLLBACK");
      throw error;
    } finally {
      seed.release();
    }
    return digs;
  }
  const later = () => new Date(Date.now() + 60 * 60_000);

  it("a dig that stopped after its row is picked up on the first pass, though more than a pass's share of finished digs stood still before it", async () => {
    const { root, position } = await firstDebate();
    const { digs: [one] } = await chain(root, position, 1);
    await seededDigs(TREE_SWEEP_DEFAULTS.limit + 30, new Date(Date.now() - 2 * 60 * 60_000), true);
    const settled = await settledDig(one!, nodesOf(one!).no, 2);
    const first = vendors();
    const { afterStored: _dropped, ...withoutClimb } = composed(first.members).settings;
    await runDigPathRewrite(withoutClimb, snapshotOf(settled.dig, settled.workItemId, first.members));
    expect(await rowOf(settled.dig)).toMatchObject([{ outcome: "READY" }]);
    expect(await updatesOf(settled.dig)).toEqual([]);
    const again = vendors();
    const fresh = composed(again.members);
    await sweepTreeUpdates({ ...fresh.treeSweep, now: later });
    expect(await updatesOf(settled.dig)).toMatchObject([{ climb_step: 1, parent_run_id: root, outcome: "READY", changed: true }]);
    expect((await versionsOf(root)).map((row) => row.trigger_kind)).toEqual(["PATH_REWRITE", "PATH_UPDATE"]);
    // Another process's pass over the same digs: every row is there, so nothing is bought.
    const calls = (await allCallSitesOf(settled.dig)).length;
    const sent = again.sent.haiku.length + again.sent.glm.length;
    await sweepTreeUpdates({ ...composed(again.members).treeSweep, now: later });
    expect([(await allCallSitesOf(settled.dig)).length, again.sent.haiku.length + again.sent.glm.length]).toEqual([calls, sent]);
  }, 180_000);

  it("a dig marked settled though its suggestions could not be asked (their store was not read) is still listed, and gets them once", async () => {
    const { root, position } = await firstDebate();
    const { digs: [one] } = await chain(root, position, 1);
    const settled = await settledDig(one!, nodesOf(one!).no, 2);
    const first = vendors();
    // What the suggestions answer when their store cannot be read: nothing asked, no time to come back.
    await runDigPathRewrite({ ...composed(first.members).settings, suggest: async () => ({ askedAgain: 0, nextAskAt: null }) },
      snapshotOf(settled.dig, settled.workItemId, first.members));
    expect((await database.pool.query<{ settled: boolean }>("SELECT identity.dig_is_settled($1) AS settled", [settled.dig])).rows[0]!.settled).toBe(true);
    for (const ref of [nodesOf(settled.dig).no, nodesOf(settled.dig).yes]) expect(await setsOn(settled.dig, ref)).toEqual([]);
    // A process that knows none of the digs yet walks its share on each pass.
    const sweep = { ...composed(vendors().members).treeSweep, now: later };
    const memory = [new Set<string>(), new Map<string, number>(), newTreeSweepRound()] as const;
    for (let pass = 0; pass < 3; pass += 1) await sweepTreeUpdates(sweep, ...memory);
    for (const ref of [nodesOf(settled.dig).no, nodesOf(settled.dig).yes]) {
      expect(await setsOn(settled.dig, ref)).toEqual([{ set_id: ownPathSuggestionsSetIdOf(settled.dig, ref), run_id: settled.dig }]);
    }
  }, 180_000);

  it("more digs waiting than one pass walks: the passes after it reach the others, oldest first, the finished ones last", async () => {
    // A stretch of time of its own, a day back, that no other dig of this file stood still in.
    const at = Date.now() - 24 * 60 * 60_000;
    const finishedDigs = await seededDigs(100, new Date(at - 3 * 60 * 60_000), true);
    const waitingDigs = await seededDigs(450, new Date(at - 2 * 60 * 60_000), false);
    const composition = composed(vendors().members);
    const walked: string[] = [];
    const tree = { ...composition.treeSweep.tree, ports: { ...composition.treeSweep.tree.ports,
      ownRewriteOf: async (dig: string) => { walked.push(dig); throw new Error("test: the store is away"); } } };
    const memory = [new Set<string>(), new Map<string, number>(), newTreeSweepRound()] as const;
    const pass = async (minutes: number) => {
      walked.length = 0;
      await sweepTreeUpdates({ tree, list: composition.treeSweep.list, windowMs: 6 * 60 * 60_000, now: () => new Date(at + minutes * 60_000) }, ...memory);
      return [...walked];
    };
    expect(await pass(0)).toEqual(waitingDigs.slice(0, 200));
    expect(await pass(5)).toEqual(waitingDigs.slice(200, 400));
    expect(await pass(10)).toEqual([...waitingDigs.slice(400), ...finishedDigs]);
    expect(await pass(15)).toEqual(waitingDigs.slice(0, 200));
  }, 180_000);

  it("a dig that stops during a long round is walked by the first pass after it stood still long enough, before the round goes on", async () => {
    // Another stretch of time of its own, two days back.
    const at = Date.now() - 48 * 60 * 60_000;
    const finishedDigs = await seededDigs(650, new Date(at - 3 * 60 * 60_000), true);
    const [stopped] = await seededDigs(1, new Date(at - 17 * 60_000), false);
    const composition = composed(vendors().members);
    const walked: string[] = [];
    const tree = { ...composition.treeSweep.tree, ports: { ...composition.treeSweep.tree.ports,
      ownRewriteOf: async (dig: string) => { walked.push(dig); throw new Error("test: the store is away"); } } };
    const memory = [new Set<string>(), new Map<string, number>(), newTreeSweepRound()] as const;
    const pass = async (minutes: number) => {
      walked.length = 0;
      await sweepTreeUpdates({ tree, list: composition.treeSweep.list, windowMs: 6 * 60 * 60_000, now: () => new Date(at + minutes * 60_000) }, ...memory);
      return [...walked];
    };
    expect(await pass(0)).toEqual(finishedDigs.slice(0, 200));
    expect(await pass(5)).toEqual([stopped, ...finishedDigs.slice(200, 399)]);
    expect(await pass(10)).toEqual(finishedDigs.slice(399, 599));
  }, 180_000);
});

describe("two runner programs beside each other (the old release and the new one during an update): one of them takes a dig, and its calls are bought once", () => {
  const later = () => new Date(Date.now() + 60 * 60_000);
  /** The tree's sweep an hour from now, over this test's own digs: the tests above left hundreds of theirs in the days before. */
  const ofToday = { now: later, windowMs: 4 * 60 * 60_000 };
  /** Two programs: each its own pool, its own set of digs at work and its own memory. The first one's calls named by `heldAt` wait for `letGo`. */
  function twoPrograms(heldAt: (packet: PromptPacket) => boolean, more: Behaviour = {}) {
    let letGo!: () => void;
    const answered = new Promise<void>((resolve) => { letGo = resolve; });
    let asked!: () => void;
    const inTheCall = new Promise<void>((resolve) => { asked = resolve; });
    const team = vendors({ metered: true, ...more, answersAfter: (packet) => {
      if (!heldAt(packet)) return undefined;
      asked();
      return answered;
    } });
    const besideTeam = vendors({ metered: true }, runnerBeside);
    return { first: composed(team.members), beside: composed(besideTeam.members, [], runnerBeside), team, besideTeam, inTheCall, letGo };
  }
  /** A dig of a dig, on the owner's subscription, whose own rewrite is stored and whose climb never began. */
  async function stoppedBeforeItsClimb() {
    const { root, position } = await firstDebate();
    const { digs: [one] } = await chain(root, position, 1);
    const settled = await settledDig(one!, nodesOf(one!).no, 2);
    await onTheMonth(settled.dig);
    const first = vendors({ metered: true });
    const { afterStored: _dropped, ...withoutClimb } = composed(first.members).settings;
    await runDigPathRewrite(withoutClimb, snapshotOf(settled.dig, settled.workItemId, first.members));
    expect(await rowOf(settled.dig)).toMatchObject([{ outcome: "READY" }]);
    return { root, dig: settled.dig };
  }
  const onTheMonth = (dig: string) => database.pool.query(`INSERT INTO billing.run_charge_scope
    (run_id, owner_ref, plan_id, entitlement_event_id, admitted_at, funding_kind) VALUES ($1,$2,'PLUS',$3,clock_timestamp(),'SUBSCRIPTION')`,
    [dig, owner.ownerRef, randomUUID()]);
  /** What the person's month holds, by the reader the month's wall asks. */
  const monthOf = () => new PostgresModelSpendStore(database.pool).readOwnerSpentMicros(owner.ownerRef, new Date(Date.now() - 86_400_000), new Date(Date.now() + 86_400_000));
  /** What `use` added to the person's month. */
  async function addedToTheMonth(use: () => Promise<unknown>): Promise<number> {
    const before = await monthOf();
    await use();
    return await monthOf() - before;
  }
  const climbCalls = async (dig: string) => (await callSitesOf(dig)).filter((key) => !key.startsWith("PATH_REWRITE:"));
  const ONE_CLIMB = ["PATH_CLIMB:WRITER:1", "PATH_CLIMB:CHECKER:1", "ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_CHECK:1"];

  it("a stopped climb: the second program leaves the dig to the one at work on it, and the person's month holds the climb once", async () => {
    const alone = await stoppedBeforeItsClimb();
    const once = await addedToTheMonth(() => sweepTreeUpdates({ ...composed(vendors({ metered: true }).members).treeSweep, ...ofToday }));
    expect(await climbCalls(alone.dig)).toEqual(ONE_CLIMB);
    expect(once).toBeGreaterThan(0);

    const both = await stoppedBeforeItsClimb();
    const { first, beside, inTheCall, letGo } = twoPrograms(isRewriteWriter);
    const added = await addedToTheMonth(async () => {
      const working = sweepTreeUpdates({ ...first.treeSweep, ...ofToday });
      await inTheCall;
      await sweepTreeUpdates({ ...beside.treeSweep, ...ofToday });
      letGo();
      await working;
    });
    expect(await updatesOf(both.dig)).toMatchObject([{ climb_step: 1, outcome: "READY", changed: true }]);
    expect((await versionsOf(both.root)).map((row) => row.trigger_kind)).toEqual(["PATH_REWRITE", "PATH_UPDATE"]);
    expect({ calls: await climbCalls(both.dig), added }).toEqual({ calls: ONE_CLIMB, added: once });
  }, 180_000);

  /** A dig on the owner's subscription whose material is stored and whose own rewrite never began. */
  async function stoppedBeforeItsRewrite() {
    const { root, position } = await firstDebate();
    const settled = await settledDig(root, position, 1);
    await onTheMonth(settled.dig);
    const first = vendors({ metered: true });
    const { settings } = composed(first.members);
    const turns = new Proxy(settings.turns, { get: (target, key) => key === "takeRewriteTurn" ? async () => { throw new Error("test: the runner stops here"); }
      : Reflect.get(target, key, target) as unknown });
    await runDigPathRewrite({ ...settings, turns }, snapshotOf(settled.dig, settled.workItemId, first.members));
    expect([await rowOf(settled.dig), await allCallSitesOf(settled.dig)]).toEqual([[], []]);
    return { root, dig: settled.dig };
  }

  it("a rewrite that never began: the second program leaves the dig to the one at work on it, and the person's month holds the dig's calls once", async () => {
    const alone = await stoppedBeforeItsRewrite();
    const once = await addedToTheMonth(() => sweepPathRewrites({ ...composed(vendors({ metered: true }).members).sweep, now: later }));
    const calls = await callSitesOf(alone.dig);
    expect(calls).toEqual(["PATH_REWRITE:WRITER:1", "PATH_REWRITE:CHECKER:1", "ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_CHECK:1"]);

    const both = await stoppedBeforeItsRewrite();
    const { first, beside, inTheCall, letGo } = twoPrograms(isRewriteWriter);
    const added = await addedToTheMonth(async () => {
      const working = sweepPathRewrites({ ...first.sweep, now: later });
      await inTheCall;
      await sweepPathRewrites({ ...beside.sweep, now: later });
      letGo();
      await working;
    });
    expect(await rowOf(both.dig)).toMatchObject([{ outcome: "READY" }]);
    expect({ calls: await callSitesOf(both.dig), added }).toEqual({ calls, added: once });
  }, 180_000);

  /** The connections that hold a claim on `dig` (the leases of a run's content are locks too, under keys of their own). */
  const claimsOn = async (dig: string): Promise<readonly number[]> => (await database.pool.query<{ pid: number }>(`SELECT pid FROM pg_locks
    WHERE locktype = 'advisory' AND granted AND objsubid = 1 AND (classid::bigint << 32 | objid::bigint) = hashtextextended($1,0)`,
    [`debateai:swept-dig:v1:${dig.toLowerCase()}`])).rows.map((row) => row.pid);
  /** Ends the connection that holds the claim, as the database does when a program is gone; how many there were. */
  const breakTheClaim = async (dig: string): Promise<number> => {
    const held = await claimsOn(dig);
    for (const pid of held) await database.pool.query("SELECT pg_terminate_backend($1)", [pid]);
    // The database lets go of the lock a moment after it is told to end the connection.
    for (let tries = 0; tries < 200 && (await claimsOn(dig)).length > 0; tries += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    return held.length;
  };

  it("the claim breaks in the middle of a call: nothing more is asked after it, and the program that takes over has the answer from the record", async () => {
    const alone = await stoppedBeforeItsClimb();
    const once = await addedToTheMonth(() => sweepTreeUpdates({ ...composed(vendors({ metered: true }).members).treeSweep, ...ofToday }));
    expect(await climbCalls(alone.dig)).toEqual(ONE_CLIMB);
    const { root, dig } = await stoppedBeforeItsClimb();
    const { first, beside, team, besideTeam, inTheCall, letGo } = twoPrograms(isRewriteWriter);
    const added = await addedToTheMonth(async () => {
      const working = sweepTreeUpdates({ ...first.treeSweep, ...ofToday });
      await inTheCall;
      expect(await breakTheClaim(dig)).toBe(1);
      // The program hears of it before its call is answered.
      await new Promise((resolve) => setTimeout(resolve, 200));
      letGo();
      await working;
      // The writer it was in the middle of is in the record; no checker was asked and no row written.
      expect(await climbCalls(dig)).toEqual(["PATH_CLIMB:WRITER:1"]);
      expect(await updatesOf(dig)).toMatchObject([{ climb_step: 1, outcome: null }]);
      expect(team.sent.glm).toEqual([]);
      await sweepTreeUpdates({ ...beside.treeSweep, ...ofToday });
    });
    expect(await updatesOf(dig)).toMatchObject([{ climb_step: 1, outcome: "READY", changed: true }]);
    expect((await versionsOf(root)).map((row) => row.trigger_kind)).toEqual(["PATH_REWRITE", "PATH_UPDATE"]);
    expect(besideTeam.sent.haiku.filter(isRewriteWriter)).toEqual([]);
    expect({ calls: await climbCalls(dig), added }).toEqual({ calls: ONE_CLIMB, added: once });
  }, 180_000);

  it("a sweep holds one connection for its claim, and takes none while others wait for one: the dig is left whole for a later pass", async () => {
    const { dig } = await stoppedBeforeItsClimb();
    const full = createPool(logins!.url("RUNNER_DATABASE_URL"), { max: 1 });
    try {
      const inUse = await full.connect();
      const claim = programClaimOn(full);
      expect(await claim(dig, async () => "worked")).toBeNull();
      expect(full.waitingCount).toBe(0);
      const waiting = full.query("SELECT 1");
      expect(await claim(dig, async () => "worked")).toBeNull();
      inUse.release();
      await waiting;
      expect(await claim(dig, async () => full.totalCount)).toBe(1);
    } finally {
      await full.end();
    }
    const { first, inTheCall, letGo } = twoPrograms(isRewriteWriter);
    const working = sweepTreeUpdates({ ...first.treeSweep, ...ofToday });
    await inTheCall;
    expect(await claimsOn(dig)).toHaveLength(1);
    letGo();
    await working;
    expect(await updatesOf(dig)).toMatchObject([{ outcome: "READY" }]);
    // Given back with the dig: nothing holds a connection between passes.
    expect(await claimsOn(dig)).toEqual([]);
  }, 180_000);

  it("the program at work on a dig dies in the middle of a call: the other one's next pass finishes the climb", async () => {
    const { root, dig } = await stoppedBeforeItsClimb();
    const { first, beside, inTheCall, letGo } = twoPrograms(isRewriteWriter);
    const dying = sweepTreeUpdates({ ...first.treeSweep, ...ofToday });
    await inTheCall;
    const memory = [new Set<string>(), new Map<string, number>(), newTreeSweepRound()] as const;
    await sweepTreeUpdates({ ...beside.treeSweep, ...ofToday }, ...memory);
    expect(await updatesOf(dig)).toMatchObject([{ outcome: null }]);
    expect(await breakTheClaim(dig)).toBe(1);
    await sweepTreeUpdates({ ...beside.treeSweep, ...ofToday }, ...memory);
    expect(await updatesOf(dig)).toMatchObject([{ climb_step: 1, outcome: "READY", changed: true }]);
    expect((await versionsOf(root)).map((row) => row.trigger_kind)).toEqual(["PATH_REWRITE", "PATH_UPDATE"]);
    expect(await climbCalls(dig)).toEqual(ONE_CLIMB);
    letGo();
    await dying;
  }, 180_000);

  it("a dig's own copy at its writer for longer than the sweep's wait: the second program leaves the dig to it, and the person's month holds the dig's calls once", async () => {
    const workedOn = async (sweptMeanwhile: boolean) => {
      const { root, position } = await firstDebate();
      const settled = await settledDig(root, position, 1);
      await onTheMonth(settled.dig);
      const { first, beside, team, inTheCall, letGo } = twoPrograms(isRewriteWriter);
      const added = await addedToTheMonth(async () => {
        const working = runDigPathRewrite(first.settings, snapshotOf(settled.dig, settled.workItemId, team.members));
        await inTheCall;
        if (sweptMeanwhile) await sweepPathRewrites({ ...beside.sweep, now: later });
        letGo();
        expect(await working).toBe(true);
      });
      expect(await rowOf(settled.dig)).toMatchObject([{ outcome: "READY" }]);
      return { calls: await callSitesOf(settled.dig), added };
    };
    const alone = await workedOn(false);
    expect(alone.added).toBeGreaterThan(0);
    expect(await workedOn(true)).toEqual(alone);
  }, 180_000);

  it("the one connection breaks under a climb, a rewrite and a dig's own copy: none of them asks anything more, and the second program finishes each from the record", async () => {
    const worked = async (breaks: boolean) => {
      const [climb, rewrite] = [await stoppedBeforeItsClimb(), await stoppedBeforeItsRewrite()];
      const { root, position } = await firstDebate();
      const { digs: [parent] } = await chain(root, position, 1);
      const live = await settledDig(parent!, nodesOf(parent!).no, 2);
      await onTheMonth(live.dig);
      let letGo!: () => void;
      const answered = new Promise<void>((resolve) => { letGo = resolve; });
      let waiting = 0;
      // The own copy is held at its climb's writer, once its rewrite is stored; the two sweeps at the first writer each asks.
      const isHeld = (packet: PromptPacket) => /climb/u.test(contractOf(packet)) || (waiting > 0 && isRewriteWriter(packet));
      const team = vendors({ metered: true, answersAfter: (packet) => {
        if (!isRewriteWriter(packet) || !isHeld(packet)) return undefined;
        waiting += 1;
        return answered;
      } });
      const held = async (count: number) => {
        for (let tries = 0; tries < 400 && waiting < count; tries += 1) await new Promise((resolve) => setTimeout(resolve, 25));
        expect(waiting).toBe(count);
      };
      const first = composed(team.members);
      const beside = composed(vendors({ metered: true }, runnerBeside).members, [], runnerBeside);
      const digs = [climb.dig, rewrite.dig, live.dig];
      const added = await addedToTheMonth(async () => {
        const working: Promise<unknown>[] = [runDigPathRewrite(first.settings, snapshotOf(live.dig, live.workItemId, team.members))];
        await held(1);
        // This one dig: the pass would else come to the own copy's afterwards, and rightly finish it under a claim of its own.
        working.push(sweepTreeUpdates({ ...first.treeSweep, ...ofToday, list: async () => [climb.dig] }));
        await held(2);
        working.push(sweepPathRewrites({ ...first.sweep, now: later }));
        await held(3);
        const claims = (await Promise.all(digs.map(claimsOn))).flat();
        expect([claims.length, new Set(claims).size]).toEqual([3, 1]);
        if (breaks) {
          expect(await breakTheClaim(climb.dig)).toBe(1);
          expect((await Promise.all(digs.map(claimsOn))).flat()).toEqual([]);
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        const sent = () => [...team.sent.haiku, ...team.sent.glm].map(contractOf).sort();
        const sentBefore = sent();
        letGo();
        await Promise.all(working);
        if (breaks) {
          expect(sent()).toEqual(sentBefore);
          expect([await updatesOf(climb.dig), await rowOf(rewrite.dig), await updatesOf(live.dig)]).toMatchObject([[{ outcome: null }], [], [{ outcome: null }]]);
          await sweepPathRewrites({ ...beside.sweep, now: later });
          await sweepTreeUpdates({ ...beside.treeSweep, ...ofToday });
        }
      });
      expect([await updatesOf(climb.dig), await rowOf(rewrite.dig), await rowOf(live.dig), await updatesOf(live.dig)])
        .toMatchObject([[{ outcome: "READY" }], [{ outcome: "READY" }], [{ outcome: "READY" }], [{ outcome: "READY" }]]);
      if (breaks) {
        // The program whose connection broke claims again, on a new one.
        const next = await stoppedBeforeItsClimb();
        await sweepTreeUpdates({ ...first.treeSweep, ...ofToday });
        expect(await climbCalls(next.dig)).toEqual(ONE_CLIMB);
      }
      return { calls: await Promise.all(digs.map(async (dig) => (await allCallSitesOf(dig)).sort())), added };
    };
    const whole = await worked(false);
    expect(await worked(true)).toEqual(whole);
  }, 300_000);

  it("the claim breaks while a reply is out that cannot be read: its repair is not asked by a program that no longer holds the dig", async () => {
    const { root, position } = await firstDebate();
    const { digs: [parent] } = await chain(root, position, 1);
    const live = await settledDig(parent!, nodesOf(parent!).no, 2);
    const { team, inTheCall, letGo } = twoPrograms(isRewriteWriter, { unreadableWhen: isRewriteWriter });
    const { settings } = composed(team.members);
    const working = runDigPathRewrite(settings, snapshotOf(live.dig, live.workItemId, team.members));
    await inTheCall;
    expect(await breakTheClaim(live.dig)).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    letGo();
    await working;
    expect([team.sent.haiku.length + team.sent.glm.length, await rowOf(live.dig)]).toEqual([1, []]);
  }, 60_000);

  it("the claim breaks while the climb's checker is asked: the level is not stored by the program that lost the dig, and the other one stores it from the record", async () => {
    const { root, position } = await firstDebate();
    const { digs: [parent] } = await chain(root, position, 1);
    const live = await settledDig(parent!, nodesOf(parent!).no, 2);
    const { beside, team, besideTeam, inTheCall, letGo } = twoPrograms((packet) => contractOf(packet) === "path-rewrite.checker.v3");
    const { settings } = composed(team.members);
    const working = runDigPathRewrite(settings, snapshotOf(live.dig, live.workItemId, team.members));
    await inTheCall;
    expect(await breakTheClaim(live.dig)).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    letGo();
    await working;
    expect(await updatesOf(live.dig)).toMatchObject([{ outcome: null }]);
    await sweepTreeUpdates({ ...beside.treeSweep, ...ofToday, list: async () => [live.dig] });
    expect(await updatesOf(live.dig)).toMatchObject([{ outcome: "READY" }]);
    expect([...besideTeam.sent.haiku, ...besideTeam.sent.glm].map(contractOf).filter((contract) => contract.startsWith("path-rewrite."))).toEqual([]);
  }, 60_000);

  /** A dig of a dig whose own copy loses its claim while the call named by `heldAt` is out; what it sent up to then and in all (but suggestions). */
  async function lostAt(heldAt: (packet: PromptPacket) => boolean, more: Behaviour = {}) {
    const { root, position } = await firstDebate();
    const { digs: [parent] } = await chain(root, position, 1);
    const live = await settledDig(parent!, nodesOf(parent!).no, 2);
    const { beside, team, besideTeam, inTheCall, letGo } = twoPrograms(heldAt, more);
    const asked = (by: ReturnType<typeof vendors>) => [...by.sent.haiku, ...by.sent.glm].map(contractOf).filter((contract) => !contract.startsWith("web.suggest"));
    const working = runDigPathRewrite(composed(team.members).settings, snapshotOf(live.dig, live.workItemId, team.members));
    await inTheCall;
    expect(await breakTheClaim(live.dig)).toBe(1);
    // The program hears of it before its call is answered.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const before = asked(team);
    letGo();
    await working;
    return { root, dig: live.dig, before, after: asked(team), beside, askedBeside: () => asked(besideTeam) };
  }

  it.each([
    ["climb's writer", (packet: PromptPacket) => contractOf(packet).startsWith("path-rewrite.climb-writer.")],
    ["main answer's writer", isAnswerWriter]
  ] as const)("the claim breaks while the %s is asked, whose reply cannot be read: its repair is not asked", async (_who, heldAt) => {
    const { before, after } = await lostAt(heldAt, { unreadableWhen: heldAt });
    expect(before.length).toBeGreaterThan(2);
    expect(after).toEqual(before);
  }, 60_000);

  it("the claim breaks while the main answer's checker is asked: the answer is not stored by the program that lost the dig, and the other one stores it from the record", async () => {
    const { root, dig, before, after, beside, askedBeside } = await lostAt((packet) => contractOf(packet).startsWith("answer-update-check."));
    expect(after).toEqual(before);
    expect((await versionsOf(root)).map((row) => row.trigger_kind)).toEqual(["PATH_REWRITE"]);
    await sweepTreeUpdates({ ...beside.treeSweep, ...ofToday, list: async () => [dig] });
    expect((await versionsOf(root)).map((row) => row.trigger_kind)).toEqual(["PATH_REWRITE", "PATH_UPDATE"]);
    expect(askedBeside()).toEqual([]);
  }, 60_000);

  it("the claim breaks while the checker of the dig's own rewrite is asked: the rewrite is not stored by the program that lost the dig, and the other one stores it from the record", async () => {
    const { dig, before, after, beside, askedBeside } = await lostAt((packet) => contractOf(packet) === "path-rewrite.checker.v4");
    expect([after, await rowOf(dig)]).toEqual([before, []]);
    await sweepPathRewrites({ ...beside.sweep, now: later, list: async (at, limit) => (await beside.sweep.list(at, limit)).filter((open) => open.runId === dig) });
    expect(await rowOf(dig)).toMatchObject([{ outcome: "READY" }]);
    // The climb after it is the other program's own.
    expect(askedBeside().filter((contract) => /^path-rewrite\.(?:writer|checker\.v4)/u.test(contract))).toEqual([]);
  }, 60_000);

  it("no connection is free for the claim: a private dig's own copy goes on without one", async () => {
    const busy = createPool(logins!.url("RUNNER_DATABASE_URL"));
    configureContentEncryption(busy, contentCipherFor(database.pool)!);
    // More callers waiting than the pool has connections.
    Object.defineProperty(busy, "waitingCount", { get: () => 1_000 });
    try {
      const { root, position } = await firstDebate();
      const live = await settledDig(root, position, 1);
      expect(await programClaimOn(busy)(live.dig, async () => "worked")).toBeNull();
      const claimed: number[] = [];
      const team = vendors({ metered: true, answersAfter: async () => { claimed.push(...await claimsOn(live.dig)); } }, busy);
      expect(await runDigPathRewrite(composed(team.members, [], busy).settings, snapshotOf(live.dig, live.workItemId, team.members))).toBe(true);
      expect(claimed).toEqual([]);
      expect(await rowOf(live.dig)).toMatchObject([{ outcome: "READY" }]);
      expect((await versionsOf(root)).map((row) => row.trigger_kind)).toEqual(["PATH_REWRITE"]);
    } finally {
      await busy.end();
    }
  }, 60_000);

  it("a dig under the main question, its story written: its own copy leaves the main answer to the program that holds the dig", async () => {
    const { root } = await firstDebate();
    const { settings } = composed(vendors().members);
    const looks = vi.spyOn(runner, "query");
    const looked = () => looks.mock.calls.filter(([text]) => String(text).includes("read_dig_picks_of_run")).length;
    try {
      const holder = await runnerBeside.connect();
      await holder.query("SELECT pg_advisory_lock(hashtextextended($1,0))", [`debateai:swept-dig:v1:${root.toLowerCase()}`]);
      await settings.afterStory!(root, (use) => use());
      expect(looked()).toBe(0);
      await holder.query("SELECT pg_advisory_unlock_all()");
      holder.release();
      await settings.afterStory!(root, (use) => use());
      expect(looked()).toBeGreaterThan(0);
    } finally {
      looks.mockRestore();
    }
  }, 60_000);

  /** A debate whose person, on a subscription, asked for its report. */
  async function reportAsked(): Promise<Readonly<{ root: string; reportId: string }>> {
    const { root } = await firstDebate();
    await onTheMonth(root);
    const investigations = new PostgresInvestigationRepository(asRequestOf(requests, await seedLiveSession(database.pool, owner.userId)));
    const id = (await investigations.open(owner.ownerRef, root))!;
    expect(await investigations.close(owner.ownerRef, id)).toMatchObject({ outcome: "CLOSED", reportVersion: 1 });
    return { root, reportId: investigationReportIdOf(id, 1) };
  }
  const REPORT_TARGETS = [{ providerRef: "ref-haiku", model: PATH_REWRITE_WRITER_MODEL }, { providerRef: "ref-glm", model: PATH_REWRITE_CHECKER_MODEL }];
  const closingsOf = (members: ReturnType<typeof vendors>["members"], pool: Pool, compose = composeInvestigationClose) => compose({ pool, members,
    targets: REPORT_TARGETS, priceOf: () => null, reserveMicros: CLOSING_RESERVES, log: () => undefined })!;
  const reportRowsOf = async (root: string) => (await database.pool.query<{ outcome: string; story_outcome: string | null }>(
    `SELECT report.outcome, report.story_outcome FROM identity.investigation_report AS report
       JOIN identity.investigation AS debate ON debate.investigation_id = report.investigation_id WHERE debate.root_run_id = $1`, [root])).rows;
  const isReportWriter = (packet: PromptPacket): boolean => /^report\.answer\.(?!check)/u.test(contractOf(packet));
  /** The second program's own copy of the closing's modules, on a pool of its own: nothing one keeps in memory helps the other. */
  async function closingsBeside() {
    vi.resetModules();
    const db = await import("@debateai/db");
    const { composeInvestigationClose: composeOther } = await import("../../apps/runner/src/investigation-close-sources.js");
    const { sweepInvestigationClosings: sweepOther } = await import("../../apps/runner/src/investigation-close.js");
    expect(sweepOther).not.toBe(sweepInvestigationClosings);
    const pool = db.createPool(logins!.url("RUNNER_DATABASE_URL"));
    db.configureContentEncryption(pool, contentCipherFor(database.pool)!);
    const team = vendors({ metered: true }, runnerBeside);
    const settings = closingsOf(team.members, pool, composeOther);
    return { team, sweep: () => sweepOther(settings), close: () => pool.end() };
  }

  /** What a report buys when one program writes it. */
  async function reportAlone() {
    const { root } = await reportAsked();
    const added = await addedToTheMonth(() => sweepInvestigationClosings(closingsOf(vendors({ metered: true }).members, runner)));
    expect(await reportRowsOf(root)).toEqual([{ outcome: "READY", story_outcome: "READY" }]);
    expect(added).toBeGreaterThan(0);
    return { calls: await allCallSitesOf(root), added };
  }

  it("a report being written: the second program leaves it to the one at work on it, and the person's month holds its calls once", async () => {
    const { calls, added: once } = await reportAlone();
    const { root: both } = await reportAsked();
    const { team, inTheCall, letGo } = twoPrograms(isReportWriter);
    const fresh = await closingsBeside();
    const added = await addedToTheMonth(async () => {
      const working = sweepInvestigationClosings(closingsOf(team.members, runner));
      await inTheCall;
      await fresh.sweep().finally(() => { letGo(); });
      await working;
    });
    await fresh.close();
    expect(await reportRowsOf(both)).toEqual([{ outcome: "READY", story_outcome: "READY" }]);
    expect({ calls: await allCallSitesOf(both), added }).toEqual({ calls, added: once });
  }, 180_000);

  it("the program writing a report loses its claim in the middle: nothing is stored as failed or late, and the other one's next pass writes it with nothing bought again", async () => {
    const { calls, added: once } = await reportAlone();
    const { root, reportId } = await reportAsked();
    const { team, inTheCall, letGo } = twoPrograms(isReportWriter);
    const fresh = await closingsBeside();
    const added = await addedToTheMonth(async () => {
      const working = sweepInvestigationClosings(closingsOf(team.members, runner));
      await inTheCall;
      expect(await breakTheClaim(`report:${reportId}`)).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 200));
      letGo();
      await working;
      expect([await allCallSitesOf(root), await reportRowsOf(root)]).toEqual([calls.slice(0, 1), []]);
      expect((await database.pool.query("SELECT kind FROM identity.late_work WHERE item_id = $1", [reportId])).rows).toEqual([]);
      await fresh.sweep();
    });
    await fresh.close();
    expect(await reportRowsOf(root)).toEqual([{ outcome: "READY", story_outcome: "READY" }]);
    expect({ calls: await allCallSitesOf(root), added }).toEqual({ calls, added: once });
  }, 180_000);

  it("a report the other program stored between this one's list and its claim: nothing of it is asked again, a story that failed included", async () => {
    const { root, reportId } = await reportAsked();
    const failing = closingsOf(vendors({ metered: true, failWriterWhen: (packet) => contractOf(packet).startsWith("report.story.") }).members, runner);
    const listed = (await failing.reports.readUnreported(100)).filter((closing) => investigationReportIdOf(closing.investigationId, closing.reportVersion) === reportId);
    expect(listed).toHaveLength(1);
    expect(await closeInvestigation(failing, listed[0]!)).toBe("RECORDED");
    expect(await reportRowsOf(root)).toEqual([{ outcome: "READY", story_outcome: "FAILED" }]);
    const second = vendors({ metered: true }, runnerBeside);
    // Another release counts a step's tries from none again, so it would ask the failed story anew.
    expect(await closeInvestigation({ ...closingsOf(second.members, runnerBeside), contractHash: "c".repeat(64) }, listed[0]!)).toBe("ALREADY");
    expect([second.sent.haiku, second.sent.glm]).toEqual([[], []]);
  }, 180_000);
});
