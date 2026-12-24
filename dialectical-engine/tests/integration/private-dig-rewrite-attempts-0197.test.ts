// tests/integration/private-dig-rewrite-attempts-0197.test.ts
// Migration 0197 on real PostgreSQL: a private dig's rewrite (0134) that failed on our side is kept for a later try within its 24 hours,
// stored FAILED past them, and then finished by another attempt: opened by the release sweep (once per release) or by the Owner, on a
// turn of its own at the end of the path's line, its answered calls replayed free (a written draft is checked again, never written
// again) and its new calls the person's. Shaped like the live failures: every checker's reply unusable, and the dig's stored input
// unreadable. Then the rules (no fourth attempt, one per release), what the person reads, the Team page's list, and the erasure.
// The runner's composition on the runner's login, the REAL gateway, scripted vendors on a fake fetch. Data is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { StoryBodySchema } from "@debateai/contract";
import {
  configureContentEncryption, contentCipherFor, createPool, migrate, PostgresDigAttemptRunnerRepository, PostgresDigModelRunnerRepository,
  PostgresDigPicksRepository, PostgresInvestigationRepository, type Pool
} from "@debateai/db";
import { createPostgresProviderGateway } from "@debateai/runner";
import { ServeRepository } from "@debateai/serve";
import { StoryRepository } from "@debateai/story";
import { readPromptFrame, type PromptPacket } from "@debateai/providers";
import { retryOf } from "../../packages/serve/src/path-rewrites.js";
import { PATH_REWRITE_CHECKER_MODEL, PATH_REWRITE_WRITER_MODEL, composePathRewrite } from "../../apps/runner/src/path-rewrite-composition.js";
import { runDigPathRewrite, type PathRewriteRunnerSettings } from "../../apps/runner/src/path-rewrite.js";
import { sweepPathRewrites } from "../../apps/runner/src/path-rewrite-sweep.js";
import { openAttemptsAfterRelease } from "../../apps/runner/src/public-contribution.js";
import { delayedDigs } from "../../apps/runner/src/dig-retry.js";
import { provisionRlsLogins, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import {
  createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner
} from "../support/storyEncryptedOwner.js";
import { SATISFIED, digSnapshot, fittingRewrite, isChecker } from "../support/path-rewrite-world.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let logins: RlsLogins | undefined;
let api: Pool;
let runner: Pool;
let erasure: Pool;
let owner: StoryEncryptedOwner;

const QUESTION = "Should Harbour Town build a second ferry pier?";
const PATH_LINE = "Yes: a second pier would cut the queues.";
const DAY = 24 * 60 * 60_000;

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

/** A first debate with its answer and its story: one path, the line the rewrite starts from. */
async function parentDebate(): Promise<Readonly<{ parent: string; position: string }>> {
  const parent = await createEncryptedStoryRun(database.pool, owner, QUESTION);
  const { answerId } = await persistTerminalRun({ pool: database.pool, runId: parent, fixtureKey: randomUUID(), factBundle: FACTS });
  const position = randomUUID();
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
  return { parent, position };
}

/** A private dig of the parent, joined at start with its picks kept, then settled. */
async function settledDig(parent: string, position: string): Promise<Readonly<{ dig: string; workItemId: string }>> {
  const dig = await createEncryptedStoryRun(database.pool, owner, "Would winter ridership fill a second pier?");
  expect(await new PostgresInvestigationRepository(api).join({ ownerRef: owner.ownerRef, parentRunId: parent, childRunId: dig,
    places: [`path:${position}`], mode: "quick" })).toMatchObject({ outcome: "JOINED", digLevel: 1 });
  expect(await new PostgresDigPicksRepository(api).record({ ownerRef: owner.ownerRef, runId: dig, parentRunId: parent, positionRef: position,
    picks: [{ kind: "NEEDS_MORE_WEB", suggestionId: "sg-1", place: `path:${position}`, author: "AI_SUGGESTION", text: "Does winter ridership fall?" }] }))
    .toBe("RECORDED");
  const { workItemId } = await persistTerminalRun({ pool: database.pool, runId: dig, fixtureKey: randomUUID(), factBundle: FACTS });
  return { dig, workItemId };
}

/** Haiku writes, GLM checks, through the REAL gateway; GLM's replies are unusable while `checkerUnusable()` says so. */
function vendors(checkerUnusable: () => boolean = () => false) {
  const sent = { haiku: [] as PromptPacket[], glm: [] as PromptPacket[] };
  const gateway = (name: "haiku" | "glm", model: string, maker: string) => createPostgresProviderGateway(runner, {
    endpoint: "http://fixture/v1", model, maker,
    fetchImplementation: async (_url, init) => {
      const packet = { messages: (JSON.parse(String(init?.body)) as { messages: PromptPacket["messages"] }).messages };
      sent[name].push(packet);
      const content = isChecker(packet) ? (checkerUnusable() ? "not a verdict" : SATISFIED) : fittingRewrite(packet);
      return new Response(JSON.stringify({ id: `${name}-${String(sent[name].length)}`, model, choices: [{ message: { content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 20 } }));
    }
  });
  const members = [{ provider: gateway("haiku", PATH_REWRITE_WRITER_MODEL, "Anthropic"), providerRef: "ref-haiku", maker: "Anthropic" },
    { provider: gateway("glm", PATH_REWRITE_CHECKER_MODEL, "Z.AI"), providerRef: "ref-glm", maker: "Z.AI" }];
  // The rewrite writer's own prompts (the suggestions asked once the row is stored go to the same writer and are not counted).
  const writes = () => sent.haiku.filter((packet) => /^path-rewrite\.writer\./u.test(readPromptFrame({ messages: packet.messages.slice(0, 2) }).contractId)).length;
  return { sent, members, writes };
}

function composed(members: ReturnType<typeof vendors>["members"], releaseKey?: string) {
  const rewrite = composePathRewrite({ pool: runner, members, log: () => undefined, ...(releaseKey === undefined ? {} : { releaseKey }),
    targets: [{ providerRef: "ref-haiku", model: PATH_REWRITE_WRITER_MODEL }, { providerRef: "ref-glm", model: PATH_REWRITE_CHECKER_MODEL }] });
  expect(rewrite).toBeDefined();
  return rewrite!;
}

const snapshotOf = (dig: string, workItemId: string, members: ReturnType<typeof vendors>["members"]) => digSnapshot(dig, {
  resolve: (ref: string) => { const member = members.find((entry) => entry.providerRef === ref);
    return member === undefined ? null : { provider: member.provider, providerRef: member.providerRef }; },
  backups: members }, { workItemId });

const rowsOf = async (dig: string) => (await database.pool.query<{ attempt: number; outcome: string; failure_code: string | null }>(
  "SELECT attempt, outcome, failure_code FROM identity.path_rewrite WHERE run_id = $1 ORDER BY attempt", [dig])).rows;
const turnsOf = async (dig: string) => (await database.pool.query<{ attempt: number; path_seq: number }>(
  "SELECT attempt, path_seq FROM identity.path_rewrite_turn WHERE run_id = $1 ORDER BY attempt", [dig])).rows;
/** The checker calls the dig's run made (every one of its rewrite's calls is the dig's, on its never-walled PATH_REWRITE seam). */
const checkerCallsOf = async (dig: string) => Number((await database.pool.query<{ n: string }>(
  "SELECT count(*)::text AS n FROM ledger.ledger_entry WHERE run_id = $1 AND action_kind = 'MODEL_CALL' AND call_site_key LIKE 'PATH_REWRITE:CHECKER:%'", [dig])).rows[0]!.n);
const ownOf = async (dig: string) => (await new PostgresDigModelRunnerRepository(runner).readPathRewrites(dig))!.own!;
/** The settings with a clock `ms` ahead of the database's (a turn taken now is that much older) and no waits kept from earlier tries. */
const later = (settings: PathRewriteRunnerSettings, ms: number): PathRewriteRunnerSettings => ({ ...settings, delays: delayedDigs(), now: () => new Date(Date.now() + ms) });

describe("0197: a private dig's rewrite gets another try", () => {
  it("live shape 1: every checker's reply unusable: kept for a later try within 24 hours, FAILED past them, and the next release's attempt checks the same draft, never writing it again, charged to the person", async () => {
    const { parent, position } = await parentDebate();
    const { dig, workItemId } = await settledDig(parent, position);
    let unusable = true;
    const team = vendors(() => unusable);
    const rewrite = composed(team.members, "r-0197-shape-1");
    // Within its 24 hours: nothing stored, the turn kept, and the person reads that it is late.
    await runDigPathRewrite(rewrite.settings, snapshotOf(dig, workItemId, team.members));
    expect(await rowsOf(dig)).toEqual([]);
    expect(await turnsOf(dig)).toHaveLength(1);
    const written = team.writes();
    expect(written).toBeGreaterThanOrEqual(1);
    // Past them, the sweep's try ends it FAILED; its writer's draft is replayed from the ledger, not written again.
    await sweepPathRewrites({ ...rewrite.sweep, rewrite: later(rewrite.sweep.rewrite, DAY + 60_000), now: () => new Date(Date.now() + DAY + 60_000) });
    expect(await rowsOf(dig)).toEqual([{ attempt: 1, outcome: "FAILED", failure_code: "PATH_REWRITE_CHECK_UNAVAILABLE" }]);
    expect(team.writes()).toBe(written);
    expect(retryOf(await ownOf(dig))).toBe("DELAYED");
    const asked = await checkerCallsOf(dig);
    // The next release opens attempt 2, once; the sweep takes it at once, on a turn at the end of the path's line.
    unusable = false;
    expect(await openAttemptsAfterRelease(rewrite.publicTree)).toBeGreaterThanOrEqual(1);
    expect((await new PostgresDigAttemptRunnerRepository(runner).read(dig)).map((row) => [row.attempt, row.step, row.release_key]))
      .toEqual([[2, "REWRITE", "r-0197-shape-1"]]);
    expect(await openAttemptsAfterRelease(rewrite.publicTree)).toBe(0);
    expect(retryOf(await ownOf(dig))).toBe("DELAYED");
    await sweepPathRewrites({ ...rewrite.sweep, now: () => new Date() });
    expect(await rowsOf(dig)).toEqual([{ attempt: 1, outcome: "FAILED", failure_code: "PATH_REWRITE_CHECK_UNAVAILABLE" }, { attempt: 2, outcome: "READY", failure_code: null }]);
    const turns = await turnsOf(dig);
    expect(turns.map((turn) => turn.attempt)).toEqual([1, 2]);
    expect(turns[1]!.path_seq).toBeGreaterThan(turns[0]!.path_seq);
    // The draft attempt 1 wrote is checked again: the writer is never asked again; the checker's new calls are the person's.
    expect(team.writes()).toBe(written);
    expect(await checkerCallsOf(dig)).toBeGreaterThan(asked);
    expect(Number((await database.pool.query<{ n: string }>("SELECT count(*)::text AS n FROM ledger.model_spend_call_waiver WHERE run_id=$1", [dig])).rows[0]!.n)).toBe(0);
    // What the person's map reads: the dig's own rewrite is attempt 2's, finished; the path's history lists the dig once.
    const own = await ownOf(dig);
    expect(own).toMatchObject({ state: "READY", attempt: 2, attempt_open: false });
    expect(retryOf(own)).toBeUndefined();
    const history = (await new PostgresDigModelRunnerRepository(runner).readPathRewrites(parent))!.paths.filter((entry) => entry.run_id === dig);
    expect(history.map((entry) => [entry.attempt, entry.state])).toEqual([[2, "READY"]]);
    // Finished: the next release opens nothing for it.
    await openAttemptsAfterRelease(composed(team.members, "r-0197-shape-1b").publicTree);
    expect(await new PostgresDigAttemptRunnerRepository(runner).read(dig)).toHaveLength(1);
  });

  it("a dig's own path text that can no longer be read back is written again: the old writing is the site's, the checks that failed stay the person's", async () => {
    const { parent, position } = await parentDebate();
    const { dig, workItemId } = await settledDig(parent, position);
    let unusable = true;
    const team = vendors(() => unusable);
    const rewrite = composed(team.members, "r-0197-again");
    await runDigPathRewrite(rewrite.settings, snapshotOf(dig, workItemId, team.members));
    const written = team.writes();
    // Every call so far was charged to the person, and the words the draft was asked with are gone: its answer can be handed back to nobody.
    await database.pool.query(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO ledger.model_spend (spend_id,spend_source,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id)
        SELECT gen_random_uuid(),'PATH_REWRITE',run_id,actor_ref,current_date,100,10,20,attempt_id FROM ledger.ledger_entry
         WHERE run_id='${dig}' AND action_kind='MODEL_CALL' AND call_site_key LIKE 'PATH_REWRITE:%';
      DELETE FROM ledger.call_prompt AS prompt USING ledger.ledger_entry AS entry
       WHERE entry.attempt_id = prompt.attempt_id AND entry.run_id='${dig}' AND entry.call_site_key LIKE 'PATH_REWRITE:WRITER:%'; COMMIT`);
    unusable = false;
    await sweepPathRewrites({ ...rewrite.sweep, rewrite: later(rewrite.sweep.rewrite, 60 * 60_000), now: () => new Date(Date.now() + 60 * 60_000) });
    expect(await rowsOf(dig)).toEqual([{ attempt: 1, outcome: "READY", failure_code: null }]);
    expect(team.writes()).toBe(written + 1);
    expect((await database.pool.query<{ key: string }>(`SELECT entry.call_site_key AS key FROM ledger.model_spend_call_waiver AS waiver
      JOIN ledger.ledger_entry AS entry ON entry.attempt_id = waiver.attempt_id AND entry.run_id = waiver.run_id AND entry.action_kind = 'MODEL_CALL'
      WHERE waiver.run_id=$1`, [dig])).rows.map((row) => row.key)).toEqual(["PATH_REWRITE:WRITER:1"]);
  });

  it("live shape 2: the dig's stored input unreadable: FAILED INPUT_UNREAD past its give-up; the Owner's attempt with a writer and checker chosen finishes it", async () => {
    const { parent, position } = await parentDebate();
    const { dig, workItemId } = await settledDig(parent, position);
    const team = vendors();
    const rewrite = composed(team.members);
    // The first try's turn is taken and its input stored, and its runner stops before the row (as a crash leaves it).
    const stopped: PathRewriteRunnerSettings = { ...rewrite.settings, sources: { ...rewrite.settings.sources,
      parentPathOf: async () => { throw new Error("the runner stopped"); } } };
    await runDigPathRewrite(stopped, snapshotOf(dig, workItemId, team.members));
    expect(await rowsOf(dig)).toEqual([]);
    // Past its give-up, the stored input cannot be read: the sweep ends it FAILED with INPUT_UNREAD, no call sent.
    const unreadable = later({ ...rewrite.sweep.rewrite, sources: { ...rewrite.sweep.rewrite.sources,
      storedInputOf: async () => { throw new Error("input unreadable"); } } }, DAY + 60_000);
    await sweepPathRewrites({ ...rewrite.sweep, rewrite: unreadable, giveUpMs: 0, now: () => new Date(Date.now() + DAY + 60_000) });
    expect(await rowsOf(dig)).toEqual([{ attempt: 1, outcome: "FAILED", failure_code: "PATH_REWRITE_INPUT_UNREAD" }]);
    // The Team page lists it as private, with the pseudonym and codes only.
    const listed = ((await database.pool.query<{ steps: Array<Record<string, unknown>> }>("SELECT identity.failed_private_dig_steps(30, 200) AS steps")).rows[0]!.steps)
      .find((row) => row.dig_run_id === dig)!;
    expect(listed).toMatchObject({ private: true, publication_ref: null, outcome: "UNAVAILABLE", position_ref: position,
      levels: [expect.objectContaining({ step: 0, attempt: 1, outcome: "FAILED", failure_code: "PATH_REWRITE_INPUT_UNREAD" })], attempts: [] });
    expect(JSON.stringify(listed)).not.toContain("ridership");
    // The Owner's "Try again with…": haiku writes, GLM checks (two companies).
    const operation = randomUUID();
    const opened = (await database.pool.query<{ opened: { outcome: string; attempt: number } }>(
      "SELECT identity.open_private_dig_attempt($1,'STAFF',NULL,$2,$3,'ref-haiku','ref-glm') AS opened", [dig, operation, randomUUID()])).rows[0]!.opened;
    expect(opened).toEqual({ outcome: "OPENED", attempt: 2 });
    expect(retryOf(await ownOf(dig))).toBe("DELAYED");
    await sweepPathRewrites({ ...rewrite.sweep, now: () => new Date() });
    expect(await rowsOf(dig)).toEqual([{ attempt: 1, outcome: "FAILED", failure_code: "PATH_REWRITE_INPUT_UNREAD" }, { attempt: 2, outcome: "READY", failure_code: null }]);
    expect(team.writes()).toBeGreaterThanOrEqual(1);
  });

  it("the person's own page lists the path's texts, a dig that came out on its second attempt once, and the dig's own answer has its text", async () => {
    const { parent, position } = await parentDebate();
    const { dig, workItemId } = await settledDig(parent, position);
    let unusable = true;
    const team = vendors(() => unusable);
    const rewrite = composed(team.members, "r-0197-own-page");
    await runDigPathRewrite(later(rewrite.settings, DAY + 60_000), snapshotOf(dig, workItemId, team.members));
    unusable = false;
    await openAttemptsAfterRelease(rewrite.publicTree);
    await sweepPathRewrites({ ...rewrite.sweep, now: () => new Date() });
    expect((await rowsOf(dig)).map((row) => row.outcome)).toEqual(["FAILED", "READY"]);
    const read = async (run: string) => (await new ServeRepository(database.pool).readRunAnswerProjection(run, { ownerRef: owner.ownerRef, legacyAskerId: null }))!;
    const answer = await read(parent);
    expect(answer.path_rewrites?.paths.map((path) => [path.position_ref, path.history.map((one) => [one.dig_run_id, one.dig_level, one.state])])).toEqual([[position, [[dig, 1, "READY"]]]]);
    expect((await read(dig)).dig?.rewrite).toMatchObject({ dig_run_id: dig, state: "READY" });
  });

  it("the rules: at most three attempts, one per release, none while the newest row is not FAILED; the third FAILED reads NOT_FINISHED; erasing the debate takes the attempts", async () => {
    const { parent, position } = await parentDebate();
    const { dig, workItemId } = await settledDig(parent, position);
    const team = vendors(() => true);
    const rewrite = composed(team.members);
    const final = { ...rewrite.settings, giveUpMs: 0 };
    const sweepFinal = { ...rewrite.sweep, rewrite: { ...rewrite.sweep.rewrite, giveUpMs: 0, delays: delayedDigs() }, now: () => new Date() };
    await runDigPathRewrite(final, snapshotOf(dig, workItemId, team.members));
    const open = (key: string) => database.pool.query<{ opened: { outcome: string; attempt: number | null } }>(
      "SELECT identity.open_private_dig_attempt($1,'SWEEP',$2,NULL,NULL,NULL,NULL) AS opened", [dig, key]).then((result) => result.rows[0]!.opened);
    expect(await open("r-a")).toEqual({ outcome: "OPENED", attempt: 2 });
    expect(await open("r-a")).toEqual({ outcome: "ALREADY", attempt: null });
    // Attempt 2 has not written its row: nothing more opens.
    expect(await open("r-b")).toEqual({ outcome: "NOT_FAILED", attempt: null });
    await sweepPathRewrites(sweepFinal);
    expect(await open("r-b")).toEqual({ outcome: "OPENED", attempt: 3 });
    await sweepPathRewrites(sweepFinal);
    expect((await rowsOf(dig)).map((row) => [row.attempt, row.outcome])).toEqual([[1, "FAILED"], [2, "FAILED"], [3, "FAILED"]]);
    expect(await open("r-c")).toEqual({ outcome: "NO_ATTEMPT_LEFT", attempt: null });
    expect(retryOf(await ownOf(dig))).toBe("NOT_FINISHED");
    // A turn of a fourth attempt is refused by the table itself.
    await expect(database.pool.query("SELECT * FROM identity.take_path_rewrite_turn_attempt($1, 4::smallint)", [dig])).rejects.toThrow(/PATH_REWRITE_INVALID/u);
    // The debate's erasure: its rewrites and turns go (0134), and its attempts with its first turn.
    await database.pool.query("INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [dig]);
    await erasure.query("SELECT identity.forget_erased_debate_dig_model($1)", [dig]);
    expect((await database.pool.query("SELECT 1 FROM identity.dig_attempt WHERE dig_run_id = $1", [dig])).rowCount).toBe(0);
    expect(await turnsOf(dig)).toEqual([]);
  });

  it("who may call what: the runner's on the marker, the Team page's list on the staff owner alone", async () => {
    const may = async (role: string, signature: string) => (await database.pool.query<{ ok: boolean }>("SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [role, signature])).rows[0]!.ok;
    const roles = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
      "debateai_data_export_worker", "debateai_rls_all_accounts"];
    for (const signature of ["identity.take_path_rewrite_turn_attempt(uuid,smallint)", "identity.open_private_dig_attempt(uuid,text,text,uuid,uuid,text,text)",
      "identity.read_private_dig_attempt_candidates(timestamptz,text,integer)",
      "identity.record_path_rewrite_attempt(smallint,text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint)"]) {
      for (const role of roles) expect(await may(role, signature), `${role} ${signature}`).toBe(role === "debateai_rls_all_accounts");
    }
    for (const role of roles) expect(await may(role, "identity.failed_private_dig_steps(integer,integer)"), role).toBe(false);
    expect(await may("debateai_staff_security_owner", "identity.failed_private_dig_steps(integer,integer)")).toBe(true);
  });
});
