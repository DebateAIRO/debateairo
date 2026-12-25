// tests/integration/path-rewrite-database.test.ts
// W3-7 (dig-model revision 2026-10-30): the path rewrite switched on, on real PostgreSQL. A dig's picks are stored at
// start through 0135 under the dig's run key (API login); when the dig settles, the runner's composition (the runner's
// login) reads them, the parent's story path and the main question, writes and checks through the REAL gateway (scripted
// vendors on a fake fetch, every call in the ledger) and stores 0134's row; a rewrite killed after its writer answered is
// picked up by the sweep, which replays the writer from the ledger and buys only the checker; a parent with no readable
// path ends the turn FAILED and the next dig of the path writes; the erasure forgets a dig's picks. Data is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EndGameSchema, NotebookSchema, PathSettlesSchema, StoryBodySchema, settledItemsOf, type PathId } from "@debateai/contract";
import {
  configureContentEncryption, contentCipherFor, createPool, decryptContentForRun, migrate, PostgresDigPicksRepository, PostgresDigPicksRunnerRepository,
  PostgresInvestigationRepository, PostgresPathResultsRepository, PostgresStartPathsStore, withRunContentLease, type Pool
} from "@debateai/db";
import { createPostgresProviderGateway } from "@debateai/runner";
import { ServeRepository } from "@debateai/serve";
import { StoryRepository } from "@debateai/story";
import { readPromptFrame, type PromptPacket } from "@debateai/providers";
import {
  PATH_REWRITE_CHECKER_MODEL, PATH_REWRITE_WRITER_MODEL, composePathRewrite
} from "../../apps/runner/src/path-rewrite-composition.js";
import { runDigPathRewrite } from "../../apps/runner/src/path-rewrite.js";
import { sweepPathRewrites } from "../../apps/runner/src/path-rewrite-sweep.js";
import { provisionRlsLogins, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import {
  createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner
} from "../support/storyEncryptedOwner.js";
import { SETTLES_FIXTURE, outcomeFixture, settlingOutcomeFixture } from "../support/branchesFixture.js";
import { DIG_NODES, SATISFIED, contractIdOf, digPathsOf, digSnapshot, fieldsOf, fittingRewrite, inTheSameWords, pathOf } from "../support/path-rewrite-world.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let logins: RlsLogins | undefined;
let api: Pool;
let runner: Pool;
let erasure: Pool;
let owner: StoryEncryptedOwner;

const QUESTION = "Should Harbour Town build a second ferry pier?";
const OWN_WORDS = "I think tourists keep the ferries full all year.";
const SUGGESTED = "Does winter ridership fall?";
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
  erasure = createPool(logins.url("ERASURE_DATABASE_URL"));
}, 300_000);

afterAll(async () => {
  await Promise.all([api?.end(), runner?.end(), erasure?.end()]);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;

/** The parent's story: one path on `position`, with the line the rewrite starts from. */
async function storyOn(parent: string, answerId: string, position: string): Promise<void> {
  const paragraph = { text: "A paragraph.", node_refs: [position] };
  const body = StoryBodySchema.parse({ shape_id: "general",
    short: { headline: "Headline.", summary: "Summary.", confidence: "Fairly sure.",
      paths: [{ position_ref: position, fate: "HELD_UP", line: PATH_LINE, node_refs: [position] }], change: paragraph },
    why: { reasons: [paragraph] }, long: { sections: ["One", "Two", "Three"].map((title) => ({ title, paragraphs: [paragraph] })) },
    reviewer_note: null });
  expect(await new StoryRepository(database.pool).insert({ runId: parent, answerId, answerVersion: 1, outcome: "READY", failureCode: null,
    shapeId: "general", packVersion: "2026-09-26.1", packFingerprint: "f".repeat(64),
    storytellerLineage: { maker: "maker-a", model_id: "model-a", transport: "openai-compatible-http", provider_ref: "provider:a" },
    checkerLineage: { maker: "maker-b", model_id: "model-b", transport: "openai-compatible-http", provider_ref: "provider:b" },
    rounds: 1, artifactRefs: [randomUUID()], body, reservation: null, verdictBasis: null, pointNumbers: null, languageTag: "en",
    storytellerRepairs: 0 })).toBe("INSERTED");
}

/** A first debate (with its answer, and its story unless `story` is false) and the position its story path names. */
async function parentDebate(story = true): Promise<Readonly<{ parent: string; answerId: string; position: string }>> {
  const parent = await createEncryptedStoryRun(database.pool, owner, QUESTION);
  const { answerId } = await persistTerminalRun({ pool: database.pool, runId: parent, fixtureKey: randomUUID(), factBundle: FACTS });
  const position = randomUUID();
  if (story) await storyOn(parent, answerId, position);
  return { parent, answerId, position };
}

/** A dig of the parent, joined at start with its picks kept (the asks route's two steps), then settled. */
async function settledDig(parent: string, position: string, askContract?: Readonly<Record<string, unknown>>, digLevel = 1): Promise<Readonly<{ dig: string; workItemId: string }>> {
  const dig = await createEncryptedStoryRun(database.pool, owner, "Would winter ridership fill a second pier?", undefined, askContract === undefined ? {} : { askContract });
  expect(await new PostgresInvestigationRepository(api).join({ ownerRef: owner.ownerRef, parentRunId: parent, childRunId: dig,
    places: [`path:${position}`], mode: "quick" })).toMatchObject({ outcome: "JOINED", digLevel });
  expect(await new PostgresDigPicksRepository(api).record({ ownerRef: owner.ownerRef, runId: dig, parentRunId: parent, positionRef: position,
    picks: [{ kind: "NEEDS_MORE_WEB", suggestionId: "sg-1", place: `path:${position}`, author: "AI_SUGGESTION", text: SUGGESTED },
      { kind: "OWN_VIEW", suggestionId: null, place: `path:${position}`, author: "PERSON_OWN_VIEW", text: OWN_WORDS }] })).toBe("RECORDED");
  const { workItemId } = await persistTerminalRun({ pool: database.pool, runId: dig, fixtureKey: randomUUID(), factBundle: FACTS });
  return { dig, workItemId };
}

/** A rewrite in items that changes nothing (`adds`: a dig's own adds that item), with the verdict on the person's own view its picks ask for. */
const inItems = (packet: PromptPacket, adds?: string): string => inTheSameWords(packet, adds === undefined || contractIdOf(packet).includes("climb") ? undefined
  : (items, ref) => [...items.map((one) => ({ ...one, rests_on: [] })), { item: adds, rests_on: [ref], disputed: false, other: null }], { view: (JSON.parse(fittingRewrite(packet)) as { view: unknown }).view });

/** Haiku and GLM through the REAL gateway on the runner's login, each vendor a scripted fetch that reads what it was sent. */
function vendors(adds?: string) {
  const sent = { haiku: [] as PromptPacket[], glm: [] as PromptPacket[] };
  const gateway = (name: "haiku" | "glm", model: string, maker: string) => createPostgresProviderGateway(runner, {
    endpoint: "http://fixture/v1", model, maker,
    fetchImplementation: async (_url, init) => {
      const packet = { messages: (JSON.parse(String(init?.body)) as { messages: PromptPacket["messages"] }).messages };
      sent[name].push(packet);
      return new Response(JSON.stringify({ id: `${name}-${String(sent[name].length)}`, model,
        choices: [{ message: { content: contractIdOf(packet).includes("checker") ? SATISFIED : contractIdOf(packet).includes("end-game") ? inItems(packet, adds) : fittingRewrite(packet) }, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 20 } }));
    }
  });
  const members = [{ provider: gateway("haiku", PATH_REWRITE_WRITER_MODEL, "Anthropic"), providerRef: "ref-haiku", maker: "Anthropic" },
    { provider: gateway("glm", PATH_REWRITE_CHECKER_MODEL, "Z.AI"), providerRef: "ref-glm", maker: "Z.AI" }];
  return { sent, members };
}

function composed(members: ReturnType<typeof vendors>["members"], logged: string[] = []) {
  const rewrite = composePathRewrite({ pool: runner, members, log: (event) => { logged.push(event); },
    targets: [{ providerRef: "ref-haiku", model: PATH_REWRITE_WRITER_MODEL }, { providerRef: "ref-glm", model: PATH_REWRITE_CHECKER_MODEL }] });
  expect(rewrite).toBeDefined();
  return rewrite!;
}

const snapshotOf = (dig: string, workItemId: string, members: ReturnType<typeof vendors>["members"],
  overrides: Parameters<typeof digSnapshot>[2] = {}) => digSnapshot(dig, {
  resolve: (ref: string) => { const member = members.find((entry) => entry.providerRef === ref);
    return member === undefined ? null : { provider: member.provider, providerRef: member.providerRef }; },
  backups: members }, { workItemId, ...overrides });

const rowOf = async (dig: string) => (await database.pool.query<{ outcome: string; failure_code: string | null; fate_before: string;
  based_on_rewrite_id: string | null; content_ciphertext: unknown }>(
  "SELECT outcome, failure_code, fate_before, based_on_rewrite_id, content_ciphertext FROM identity.path_rewrite WHERE run_id = $1", [dig])).rows;
const writerEntries = async (dig: string) => Number((await database.pool.query(
  `SELECT count(*) AS n FROM ledger.ledger_entry WHERE run_id = $1 AND action_kind = 'MODEL_CALL' AND call_site_key LIKE 'PATH_REWRITE:WRITER:%'`,
  [dig])).rows[0].n);

describe("0135 a dig's picks, kept at start", () => {
  it("are stored once, their texts sealed under the dig's key, their codes in clear; the runner reads them back", async () => {
    const { parent, position } = await parentDebate();
    const { dig } = await settledDig(parent, position);
    const rows = (await database.pool.query<{ pick_no: number; kind: string; suggestion_id: string | null; author: string; content: unknown }>(
      "SELECT pick_no, kind, suggestion_id, author, content_ciphertext AS content FROM identity.dig_pick WHERE run_id = $1 ORDER BY pick_no", [dig])).rows;
    expect(rows.map(({ content: _content, ...codes }) => codes)).toEqual([
      { pick_no: 1, kind: "NEEDS_MORE_WEB", suggestion_id: "sg-1", author: "AI_SUGGESTION" },
      { pick_no: 2, kind: "OWN_VIEW", suggestion_id: null, author: "PERSON_OWN_VIEW" }]);
    for (const row of rows) expect(JSON.stringify(row.content)).not.toMatch(/winter|tourists/u);
    const read = await new PostgresDigPicksRunnerRepository(runner).read(dig);
    expect(read).toMatchObject({ parentRunId: parent, positionRef: position, input: null,
      picks: [{ pickNo: 1, text: SUGGESTED, author: "AI_SUGGESTION" }, { pickNo: 2, text: OWN_WORDS, author: "PERSON_OWN_VIEW" }] });
    // A second write changes nothing; a malformed payload is refused before any read.
    expect(await new PostgresDigPicksRepository(api).record({ ownerRef: owner.ownerRef, runId: dig, parentRunId: parent, positionRef: position,
      picks: [] })).toBe("ALREADY");
    await expect(api.query("SELECT identity.record_dig_picks($1,$2,$3,$4,'{}'::jsonb)", [owner.ownerRef, dig, parent, position]))
      .rejects.toMatchObject({ code: "22023" });
    // No request role reads the table.
    await expect(runner.query("SELECT count(*) FROM identity.dig_pick")).rejects.toMatchObject({ code: "42501" });
  });
});

describe("W3-7 the path rewrite on the database", () => {
  it("a settled dig's rewrite reads its picks, the parent's path and the main question, and its row is stored", async () => {
    const { parent, position } = await parentDebate();
    const { dig, workItemId } = await settledDig(parent, position);
    const team = vendors();
    const rewrite = composed(team.members);
    expect(await runDigPathRewrite(rewrite.settings, snapshotOf(dig, workItemId, team.members))).toBe(true);
    expect((await rowOf(dig)).map((row) => [row.outcome, row.failure_code, row.fate_before])).toEqual([["READY", null, "HELD_UP"]]);
    const fields = fieldsOf(team.sent.haiku[0]!);
    expect(fields.get("question")).toBe(QUESTION);
    expect(JSON.parse(fields.get("path")!)).toMatchObject({ line: PATH_LINE, fate: "HELD_UP" });
    expect(JSON.parse(fields.get("picks")!)).toEqual([{ text: SUGGESTED, marked: "AI_SUGGESTION" }, { text: OWN_WORDS, marked: "PERSON_OWN_VIEW" }]);
    expect(team.sent.glm).toHaveLength(1);
    // The material was stored before the turn, and the sweep has nothing to do.
    expect((await new PostgresDigPicksRunnerRepository(runner).read(dig))?.input?.workItemId).toBe(workItemId);
    expect(await new PostgresDigPicksRunnerRepository(runner).readUnwritten(new Date(Date.now() + 3_600_000), 50)).toEqual([]);
  });

  it("a rewrite killed after its writer answered is picked up by the sweep, and nothing is paid twice", async () => {
    const { parent, position } = await parentDebate();
    const { dig, workItemId } = await settledDig(parent, position);
    const first = vendors();
    const killed = composed(first.members);
    let writerAnswered = false;
    void runDigPathRewrite(killed.settings, snapshotOf(dig, workItemId, first.members, {
      stepLease: <T>(use: () => Promise<T>) => (writerAnswered ? new Promise<T>(() => undefined) : use().then((value) => {
        if (first.sent.haiku.length > 0) writerAnswered = true;
        return value;
      }))
    }));
    for (let at = 0; at < 2_000 && !writerAnswered; at += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(writerAnswered).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await rowOf(dig)).toEqual([]);
    expect(first.sent.glm).toHaveLength(0);
    expect(await writerEntries(dig)).toBe(1);

    // A new runner process: its own composition and members; the sweep lists the dig once it stood still.
    const again = vendors();
    const fresh = composed(again.members);
    const later = () => new Date(Date.now() + 60 * 60_000);
    expect((await new PostgresDigPicksRunnerRepository(runner).readUnwritten(later(), 50)).map((open) => open.runId)).toContain(dig);
    const pass = await sweepPathRewrites({ ...fresh.sweep, now: later });
    expect(pass.rewritten).toBeGreaterThanOrEqual(1);
    expect((await rowOf(dig)).map((row) => row.outcome)).toEqual(["READY"]);
    // Nothing of the rewrite's writer is sent again. What haiku is asked now is the suggestions on the dig's own paths (W4-3) and the main answer on the report's prompts (R22).
    const rewriteCalls = (packets: readonly PromptPacket[]) => packets.filter((packet) => packet.messages[0]!.content.includes("path-rewrite."));
    expect(rewriteCalls(again.sent.haiku)).toHaveLength(0);
    expect(rewriteCalls(again.sent.glm)).toHaveLength(1);
    expect(first.sent.haiku).toHaveLength(1);
    expect(await writerEntries(dig)).toBe(1);
  });

  it("a parent path that cannot be read, past its give-up time, ends the turn FAILED, the path keeping its text, and the next dig writes", async () => {
    const { parent, answerId, position } = await parentDebate(false);
    const first = await settledDig(parent, position);
    const team = vendors();
    const rewrite = composed(team.members);
    // 0197: within its 24 hours the failure would be kept for a later try (tests/integration/private-dig-rewrite-attempts-0197.test.ts).
    await runDigPathRewrite({ ...rewrite.settings, giveUpMs: 0 }, snapshotOf(first.dig, first.workItemId, team.members));
    expect((await rowOf(first.dig)).map((row) => [row.outcome, row.failure_code, row.content_ciphertext])).toEqual([
      ["FAILED", "PATH_REWRITE_PARENT_UNREAD", null]]);
    expect(team.sent.haiku).toHaveLength(0);
    // The parent's story arrives; the next dig of the path is at the front at once, on the story's line.
    await storyOn(parent, answerId, position);
    const second = await settledDig(parent, position);
    await runDigPathRewrite(rewrite.settings, snapshotOf(second.dig, second.workItemId, team.members));
    expect((await rowOf(second.dig)).map((row) => [row.outcome, row.based_on_rewrite_id])).toEqual([["READY", null]]);
    expect(JSON.parse(fieldsOf(team.sent.haiku[0]!).get("path")!)).toMatchObject({ line: PATH_LINE });
  });

  it("erasing a dig forgets its picks and its rewrite's material", async () => {
    const { parent, position } = await parentDebate();
    const { dig } = await settledDig(parent, position);
    await new PostgresDigPicksRunnerRepository(runner).recordInput(dig, randomUUID(), { v: 1, dig_paths: [] });
    const seed = await database.pool.connect();
    try {
      await seed.query("BEGIN");
      await seed.query("SET LOCAL session_replication_role = 'replica'");
      await seed.query(`INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count)
        VALUES ($1,clock_timestamp(),1,0)`, [dig]);
      await seed.query("COMMIT");
    } finally { seed.release(); }
    expect((await erasure.query<{ rows: number }>("SELECT identity.forget_erased_debate_dig_picks($1) AS rows", [dig])).rows[0]!.rows).toBe(4);
    expect((await erasure.query<{ rows: number }>("SELECT identity.forget_erased_debate_dig_picks($1) AS rows", [dig])).rows[0]!.rows).toBe(0);
    expect(Number((await database.pool.query("SELECT count(*) AS n FROM identity.dig_pick WHERE run_id = $1", [dig])).rows[0].n)).toBe(0);
  });
});

describe("the end game, stage 2, Task 26b · a marked dig's rewrite, on the real stores", () => {
  const POINT_TEXT = "Whether the pier pays for itself in winter.";
  const NOTEBOOK = NotebookSchema.parse({ v: 1, entries: [{ ref: "N7", kind: "SETTLED", status: "SETTLED", path_id: "b1", path: "Butter", text: POINT_TEXT, attack: null,
    page: null, reason: null, node_ids: [] }], rests_on: [{ part: 0, line: 0, refs: ["N7"] }], written: null });
  const END_GAME = EndGameSchema.parse({ asked_for: "A recipe I can bake", title: "Panettone at home",
    parts: [{ heading: null, lines: [{ text: "Flour: 500 g", state: "SETTLED", other: null, why: null, unargued_amount: false }] }], choices: [],
    reasons: { why_this_version: "It keeps what the paths settled.", stands_against: "", what_next: "Bake it once." }, open: [], set_aside: [],
    checking_changed: null, builds_on: null, harm: false });

  /** A path debate whose first path settled the fixture's items, with its notebook, settled. */
  async function pathDebate(): Promise<string> {
    const parent = await createEncryptedStoryRun(database.pool, owner, QUESTION);
    expect(await new PostgresStartPathsStore(runner).recordStartPaths({ runId: parent, source: "RUN_BUILT", width: 2, chosenBy: "AIS", carryOnToReport: false, menu: null,
      paths: (["Butter", "Oven"] as const).map((title, at) => ({ pathId: `b${String(at + 1)}` as PathId, pathNo: at + 1, author: "AI_SUGGESTION" as const, title,
        question: `What about the ${title.toLowerCase()}?`, viewpoints: [{ viewpointId: null, pickNo: null, title, question: `What about the ${title.toLowerCase()}?`, own: false }], ownWords: [] })) }))
      .toBe("RECORDED");
    const results = new PostgresPathResultsRepository(runner);
    expect(await results.recordPathOutcome({ runId: parent, pathId: "b1", outcome: settlingOutcomeFixture() })).toBe("RECORDED");
    expect(await results.recordPathOutcome({ runId: parent, pathId: "b2", outcome: outcomeFixture("READY") })).toBe("RECORDED");
    expect(await results.recordEndGame({ runId: parent, version: "first", endGame: END_GAME, notebook: NOTEBOOK })).toBe("RECORDED");
    await persistTerminalRun({ pool: database.pool, runId: parent, fixtureKey: randomUUID(), factBundle: FACTS });
    return parent;
  }
  const storedOf = async (dig: string): Promise<Record<string, unknown>> => {
    const row = (await database.pool.query<{ rewrite_id: string; content_ciphertext: never }>("SELECT rewrite_id::text AS rewrite_id, content_ciphertext FROM identity.path_rewrite WHERE run_id = $1", [dig])).rows[0]!;
    return (await withRunContentLease(runner, [dig], () => decryptContentForRun<Record<string, unknown> | null>(runner, dig, "identity.path_rewrite", row.rewrite_id, row.content_ciphertext, null)))!;
  };
  const itemsShown = async (parent: string) =>
    (await new ServeRepository(api).readRunAnswerProjection(parent, { ownerRef: owner.ownerRef, legacyAskerId: null }))!.branches!.paths[0]!.settled_items;

  it("reads the path's items, the other paths and the notebook's entry; keeps the items; the next dig and the path's card read them from the row", async () => {
    const parent = await pathDebate();
    const team = vendors();
    const rewrite = composed(team.members);
    const first = await settledDig(parent, "b1", { audience: "story-test", dig_run: true, dig_end_game: { version: "first", ref: "N7" } });
    expect(await runDigPathRewrite(rewrite.settings, snapshotOf(first.dig, first.workItemId, team.members))).toBe(true);
    const packet = team.sent.haiku[0]!;
    expect([team.sent.haiku[0]!, team.sent.glm[0]!].map(contractIdOf)).toEqual(["path-rewrite.writer.end-game.v2", "path-rewrite.checker.end-game.v2"]);
    expect(pathOf(packet).items!.map((one) => one.item)).toEqual(SETTLES_FIXTURE.items.map((one) => one.item));
    expect(JSON.parse(fieldsOf(packet).get("dug")!)).toEqual({ kind: "a point under a path", text: POINT_TEXT });
    expect(JSON.parse(fieldsOf(packet).get("other_paths")!)).toEqual([{ id: "b2", title: "Oven", question: "What about the oven?" }]);
    const settles = PathSettlesSchema.parse((await storedOf(first.dig)).settles);
    expect(settles.items).toEqual(SETTLES_FIXTURE.items);
    expect(settles.not_taken.slice(0, 1)).toEqual(SETTLES_FIXTURE.not_taken);
    expect(await itemsShown(parent)).toEqual(settledItemsOf(settles));

    // A dig started while the switch was off is written as before; its path's card shows no items, and the next marked dig still finds them.
    const unmarked = await settledDig(parent, "b1");
    await runDigPathRewrite(rewrite.settings, snapshotOf(unmarked.dig, unmarked.workItemId, team.members));
    expect(await storedOf(unmarked.dig)).not.toHaveProperty("settles");
    expect(await itemsShown(parent)).toBeUndefined();
    const next = await settledDig(parent, "b1", { audience: "story-test", dig_run: true, dig_end_game: { version: null, ref: null } });
    await runDigPathRewrite(rewrite.settings, snapshotOf(next.dig, next.workItemId, team.members));
    const asked = team.sent.haiku.filter((one) => contractIdOf(one) === "path-rewrite.writer.end-game.v2");
    expect(asked).toHaveLength(2);
    expect(pathOf(asked[1]!).items!.map((one) => one.item)).toEqual(settles.items.map((one) => one.item));
  });

  it("a dig under that dig: the level above is written in items on the real line, stored with them, and the debate's card shows them", async () => {
    const parent = await pathDebate();
    const marked = { audience: "story-test", dig_run: true, dig_end_game: { version: null, ref: null } };
    const team = vendors();
    const rewrite = composed(team.members);
    const first = await settledDig(parent, "b1", marked);
    await runDigPathRewrite(rewrite.settings, snapshotOf(first.dig, first.workItemId, team.members));
    const position = ((await storedOf(first.dig)).dig_paths as Array<{ position_ref: string }>)[0]!.position_ref;
    const under = await settledDig(first.dig, position, marked, 2);
    const later = vendors("Rise: 14 h");
    const logged: string[] = [];
    // Each dig's points have ids of their own, as every real debate's do.
    const { nodes, arrows, verdictBasis } = snapshotOf(under.dig, under.workItemId, later.members);
    const own = (id: string) => `${under.dig.slice(0, 8)}${id.slice(8)}`;
    await runDigPathRewrite(composed(later.members, logged).settings, snapshotOf(under.dig, under.workItemId, later.members, {
      nodes: nodes.map((one) => ({ ...one, nodeId: own(one.nodeId) })),
      arrows: arrows.map((one) => ({ ...one, sourceNodeId: own(one.sourceNodeId), targetNodeId: own(one.targetNodeId!) })),
      verdictBasis: { ...verdictBasis, winner_node_id: own(DIG_NODES.no), runner_up_node_id: own(DIG_NODES.yes) } }));
    const climb = later.sent.haiku.filter((one) => contractIdOf(one) === "path-rewrite.climb-writer.end-game.v2");
    expect(climb, logged.join(" ")).toHaveLength(1);
    expect(pathOf(climb[0]!).items!.map((one) => one.item)).toEqual(SETTLES_FIXTURE.items.map((one) => one.item));
    expect(digPathsOf(climb[0]!).map((one) => one.statement).join("\n")).toContain("Rise: 14 h");
    const [row, ...others] = (await database.pool.query<{ update_id: string; outcome: string; content_ciphertext: never }>(
      `SELECT row.update_id::text AS update_id, row.outcome, row.content_ciphertext FROM identity.path_update AS row
         JOIN identity.path_update_turn AS turn ON turn.update_id = row.update_id WHERE turn.run_id = $1 AND turn.climb_step > 0`, [under.dig])).rows;
    expect([row!.outcome, others]).toEqual(["READY", []]);
    const stored = (await withRunContentLease(runner, [under.dig], () => decryptContentForRun<Record<string, unknown> | null>(runner, under.dig, "identity.path_update", row!.update_id, row!.content_ciphertext, null)))!;
    const settles = PathSettlesSchema.parse(stored.settles);
    expect(settles.items.map((one) => one.item)).toEqual(SETTLES_FIXTURE.items.map((one) => one.item));
    expect(await itemsShown(parent)).toEqual(settledItemsOf(settles));
  });
});
