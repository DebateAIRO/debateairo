// tests/integration/path-results-repository.test.ts
// V4 start step, Task 21 (spec 2026-11-03 §2.7, §4.3): a path debate's results per path on real PostgreSQL through 0160's six definers, on the
// runner's login: which root argued each path (and where it moved after a reclaim), each path's answer so far and the gap round, the last two
// sealed under the debate's own key; erasure; the definers' refusals; and no role reading a table. Then 0280's parts: an answer version's
// end game and its notebook (stage 1 "one answer", Task 4), and (final review C1) what a result debate settles and the end game a report was
// told of, kept where the release before never looks, read back by this release, every 0160 row still read by the release before. Data is
// made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DIG_MODEL_LIMITS, EndGameSchema, NotebookSchema, PATH_RESULT_LIMITS, PathGapRoundSchema, PathOutcomeSchema, PathSettlesSchema, WEB_CONTRACT_LIMITS,
  settledTextOf, settlesBytesOf, type EndGame, type Notebook, type PathGapRound, type PathId, type PathOutcome, type PathSettles
} from "@debateai/contract";
import {
  PATH_RESULT_CARRIERS, PostgresPathResultsRepository, configureContentEncryption, contentCipherFor, createPool,
  decryptLeasedContentForRun, encryptAttestedContentForRun, endGamePartOf, migrate, notebookPartOf, prepareLeasedContentEncryptionForRun,
  reportEndGamePartOf, settledPartOf, withRunContentLease, type Pool, type WebSealed
} from "@debateai/db";
import { writeReportWithEndGame } from "../../packages/db/src/end-game-parts.js";
import * as wayBack from "../fixtures/way-back-835a6d892/strict-shapes.js";
import { provisionRlsLogins, type RlsLogins } from "../support/rls-logins.js";
import {
  createEncryptedStoryRun, createLegacyStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner
} from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let logins: RlsLogins | undefined;
let runner: Pool;
let owner: StoryEncryptedOwner;
let store: PostgresPathResultsRepository;

const QUESTION = "Should Harbour Town build a second ferry pier?";
const READY: PathOutcome = {
  state: "READY", text: { line: "Yes, for the summer queues.", summary: "Two piers halve the July wait; winter needs one." },
  what_changed: ["The winter numbers came in lower."], view: null, trust: "SURE_FOR_CASE", rests_on: ["pt01"]
} as unknown as PathOutcome;
const FAILED: PathOutcome = { state: "FAILED", text: null, what_changed: [], view: null, trust: null, rests_on: [] } as PathOutcome;
const ROUND: PathGapRound = { points: [{ text: "Nobody asked who pays for the dredging.", path_id: "b1" }, { text: "The ferry crews were not heard.", path_id: null }] };
const WORDS = ["queues", "dredging", "winter", "crews", "Harbour"];

type SqlError = { code?: string | undefined; message?: string | undefined };
async function sqlError(run: () => Promise<unknown>): Promise<SqlError> {
  try { await run(); return { code: undefined, message: undefined }; }
  catch (error) { return error as SqlError; }
}
const encrypted = (): Promise<string> => createEncryptedStoryRun(database.pool, owner, QUESTION);
const legacy = (): Promise<string> => createLegacyStoryRun(database.pool, QUESTION, `asker:${randomUUID()}`);
/** A real node of the run, in the clear (a legacy run), as tests/integration/map-choice-repository.test.ts makes them. */
async function node(runId: string, status: "complete" | "stale" = "complete"): Promise<string> {
  return (await database.pool.query<{ node_id: string }>(`
    INSERT INTO core.node (
      run_id, claim_text, claim_type, parent_node_id, child_kind, depth, sibling_ordinal,
      materialized_path, generation_status, path_status, exploration_decision,
      way_of_knowing, provenance_ref, locator, value_laden, created_at_seq
    ) VALUES ($1,'path root','unknown',NULL,NULL,0,0,'0',$2,'active','continue','REASONING',NULL,NULL,false,ledger.allocate_sequence())
    RETURNING node_id`, [runId, status])).rows[0]!.node_id;
}
/** A node of a sealed debate, written past its content triggers as the database's own fixtures do (its words do not matter here). */
async function sealedNode(runId: string): Promise<string> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    const id = (await seed.query<{ node_id: string }>(`
      INSERT INTO core.node (
        run_id, claim_text, claim_type, parent_node_id, child_kind, depth, sibling_ordinal,
        materialized_path, generation_status, path_status, exploration_decision,
        way_of_knowing, provenance_ref, locator, value_laden, created_at_seq
      ) VALUES ($1,'path root','unknown',NULL,NULL,0,0,'0','complete','active','continue','REASONING',NULL,NULL,false,ledger.allocate_sequence())
      RETURNING node_id`, [runId])).rows[0]!.node_id;
    await seed.query("COMMIT");
    return id;
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
/** The longest text the contract allows, in a script whose every character is three bytes once encoded. */
const widest = (length: number): string => "漢".repeat(length);
const stale = async (runId: string, nodeId: string): Promise<void> => {
  await database.pool.query("UPDATE core.node SET generation_status = 'stale' WHERE run_id = $1 AND node_id = $2", [runId, nodeId]);
};
/** The run's key cleanup intent: core.run_private_content_is_live is false from here on (0040's erasure, first half). */
async function erase(runId: string): Promise<void> {
  await database.pool.query(`INSERT INTO serve.private_run_key_cleanup_intent (request_ref,user_id,run_id,requested_at,cleanup_publication_refs)
    VALUES ($1,$2,$3,now(),'{}')`, [randomUUID(), owner.userId, runId]);
}
/** A row written past every trigger, as the database's own fixtures do. */
async function past(sql: string, values: readonly unknown[]): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
const raw = async (sql: string, values: readonly unknown[]): Promise<unknown> => (await runner.query(sql, [...values])).rows[0];

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  logins = await provisionRlsLogins(database);
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
  configureContentEncryption(runner, contentCipherFor(database.pool)!);
  store = new PostgresPathResultsRepository(runner);
}, 300_000);

afterAll(async () => {
  await runner?.end();
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

describe("which root argued each chosen path", () => {
  it("INSERTED, then ALREADY_PRESENT; the roots in force by root index", async () => {
    const runId = await legacy();
    const [first, second] = [await node(runId), await node(runId)];
    expect(await store.writePathRoot({ runId, pathId: "b2", rootIndex: 1, rootNodeId: second, maker: "maker-1" })).toBe("INSERTED");
    expect(await store.writePathRoot({ runId, pathId: "b1", rootIndex: 0, rootNodeId: first, maker: "maker-0" })).toBe("INSERTED");
    expect(await store.writePathRoot({ runId, pathId: "b1", rootIndex: 0, rootNodeId: first, maker: "maker-0" })).toBe("ALREADY_PRESENT");
    // A live root stays: another root for the same path is not taken.
    expect(await store.writePathRoot({ runId, pathId: "b1", rootIndex: 0, rootNodeId: await node(runId), maker: "maker-2" })).toBe("ALREADY_PRESENT");
    expect(await store.readPathRoots(runId)).toEqual([
      { pathId: "b1", rootIndex: 0, rootNodeId: first, maker: "maker-0", stale: false },
      { pathId: "b2", rootIndex: 1, rootNodeId: second, maker: "maker-1", stale: false }
    ]);
    expect(await store.readPathRoots(await legacy())).toEqual([]);
  });

  it("a live sealed debate, the kind path debates run on, keeps and reads its roots", async () => {
    const runId = await encrypted();
    const root = await sealedNode(runId);
    expect(await store.writePathRoot({ runId, pathId: "b1", rootIndex: 0, rootNodeId: root, maker: "maker-0" })).toBe("INSERTED");
    expect(await store.readPathRoots(runId)).toEqual([{ pathId: "b1", rootIndex: 0, rootNodeId: root, maker: "maker-0", stale: false }]);
    expect(await raw("SELECT core.read_path_roots($1) AS value", [runId])).not.toEqual({ value: null });
  });

  it("REPOINTED after a reclaim set the root aside, then the new root is in force; never onto a stale node", async () => {
    const runId = await legacy();
    const dead = await node(runId);
    expect(await store.writePathRoot({ runId, pathId: "b1", rootIndex: 0, rootNodeId: dead, maker: "maker-0" })).toBe("INSERTED");
    await stale(runId, dead);
    expect(await store.readPathRoots(runId)).toEqual([{ pathId: "b1", rootIndex: 0, rootNodeId: dead, maker: "maker-0", stale: true }]);
    // A move onto a node that is itself set aside is refused.
    const alsoDead = await node(runId, "stale");
    expect(await sqlError(() => store.writePathRoot({ runId, pathId: "b1", rootIndex: 0, rootNodeId: alsoDead, maker: "maker-1" })))
      .toMatchObject({ code: "55000", message: "PATH_ROOT_REPOINT_TARGET_STALE" });
    const live = await node(runId);
    expect(await store.writePathRoot({ runId, pathId: "b1", rootIndex: 0, rootNodeId: live, maker: "maker-1" })).toBe("REPOINTED");
    expect(await store.writePathRoot({ runId, pathId: "b1", rootIndex: 0, rootNodeId: live, maker: "maker-1" })).toBe("ALREADY_PRESENT");
    // The root index stays the first pass's; the maker is the one that wrote the root in force.
    expect(await store.readPathRoots(runId)).toEqual([{ pathId: "b1", rootIndex: 0, rootNodeId: live, maker: "maker-1", stale: false }]);
    // A second reclaim moves it again, from the root in force.
    await stale(runId, live);
    const third = await node(runId);
    expect(await store.writePathRoot({ runId, pathId: "b1", rootIndex: 0, rootNodeId: third, maker: "maker-2" })).toBe("REPOINTED");
    expect((await store.readPathRoots(runId))[0]).toMatchObject({ rootNodeId: third, maker: "maker-2", stale: false });
  });

  it("refuses another debate's node and a second path on the same root index", async () => {
    const runId = await legacy();
    const other = await legacy();
    const foreign = await node(other);
    expect((await sqlError(() => store.writePathRoot({ runId, pathId: "b1", rootIndex: 0, rootNodeId: foreign, maker: "maker-0" }))).code).toBe("23503");
    const root = await node(runId);
    expect(await store.writePathRoot({ runId, pathId: "b1", rootIndex: 0, rootNodeId: root, maker: "maker-0" })).toBe("INSERTED");
    expect((await sqlError(() => store.writePathRoot({ runId, pathId: "b2", rootIndex: 0, rootNodeId: root, maker: "maker-0" }))).code).toBe("23505");
    expect(await store.readPathRoots(runId)).toHaveLength(1);
  });
});

describe("each path's answer so far and the gap round, sealed per run", () => {
  it("records an outcome once and reads every path's back; the words are sealed", async () => {
    const runId = await encrypted();
    expect(await store.recordPathOutcome({ runId, pathId: "b1", outcome: READY })).toBe("RECORDED");
    expect(await store.recordPathOutcome({ runId, pathId: "b1", outcome: FAILED })).toBe("ALREADY");
    expect(await store.recordPathOutcome({ runId, pathId: "b2", outcome: FAILED })).toBe("RECORDED");
    expect(await store.readPathOutcomes(runId)).toEqual(new Map([["b1", READY], ["b2", FAILED]]));
    expect(await store.readPathOutcomes(await encrypted())).toEqual(new Map());
    const rows = (await database.pool.query<{ sealed: boolean; plain: string }>(`SELECT core.is_content_envelope(content_ciphertext) AS sealed,
      to_jsonb(outcome)::text AS plain FROM core.path_outcome AS outcome WHERE run_id = $1`, [runId])).rows;
    expect(rows.map((row) => row.sealed)).toEqual([true, true]);
    for (const row of rows) for (const word of WORDS) expect(row.plain, word).not.toContain(word);
  });

  it("records the gap round once and reads it back; the words are sealed", async () => {
    const runId = await encrypted();
    expect(await store.readPathGapRound(runId)).toBeNull();
    expect(await store.recordPathGapRound({ runId, roundCount: 1, round: ROUND })).toBe("RECORDED");
    expect(await store.recordPathGapRound({ runId, roundCount: 2, round: { points: [] } })).toBe("ALREADY");
    expect(await store.readPathGapRound(runId)).toEqual({ roundCount: 1, round: ROUND });
    const row = (await database.pool.query<{ sealed: boolean; plain: string }>(`SELECT core.is_content_envelope(content_ciphertext) AS sealed,
      to_jsonb(gap)::text AS plain FROM core.path_gap_round AS gap WHERE run_id = $1`, [runId])).rows[0]!;
    expect(row.sealed).toBe(true);
    for (const word of WORDS) expect(row.plain, word).not.toContain(word);
  });

  it("keeps the largest answer and gap round the contract accepts, in a three-byte script", async () => {
    const runId = await encrypted();
    const outcome = PathOutcomeSchema.parse({
      state: "READY_WITH_RESERVATION", text: { line: widest(DIG_MODEL_LIMITS.lineMaxChars), summary: widest(DIG_MODEL_LIMITS.summaryMaxChars), fate: "PARTLY_HELD" },
      what_changed: Array.from({ length: PATH_RESULT_LIMITS.whatChangedMax }, () => widest(DIG_MODEL_LIMITS.sentenceMaxChars)),
      view: { outcome: "HELPED", scope: "PATH", reason: widest(DIG_MODEL_LIMITS.reasonMaxChars),
        own_words: Array.from({ length: WEB_CONTRACT_LIMITS.digPicksMax }, () => widest(WEB_CONTRACT_LIMITS.pickTextMaxChars)) },
      trust: "STILL_ARGUED", rests_on: Array.from({ length: PATH_RESULT_LIMITS.restsOnMax }, () => widest(160))
    });
    expect(await store.recordPathOutcome({ runId, pathId: "b8", outcome })).toBe("RECORDED");
    expect((await store.readPathOutcomes(runId)).get("b8")).toEqual(outcome);
    const round = PathGapRoundSchema.parse({ points: Array.from({ length: PATH_RESULT_LIMITS.gapPointsMax },
      (_, at) => ({ text: widest(PATH_RESULT_LIMITS.gapPointMaxChars), path_id: at % 2 === 0 ? "b1" : null })) });
    expect(await store.recordPathGapRound({ runId, roundCount: 2, round })).toBe("RECORDED");
    expect(await store.readPathGapRound(runId)).toEqual({ roundCount: 2, round });
  });

  it("an erased debate answers RUN_ERASED to every write and reads as nothing", async () => {
    const runId = await encrypted();
    expect(await store.recordPathOutcome({ runId, pathId: "b1", outcome: READY })).toBe("RECORDED");
    expect(await store.recordPathGapRound({ runId, roundCount: 1, round: ROUND })).toBe("RECORDED");
    // Envelopes sealed while the debate is live, offered to the definers after it is erased.
    const [late, lateRound] = await withRunContentLease(runner, [runId], async () => [
      (await encryptAttestedContentForRun(runner, runId, PATH_RESULT_CARRIERS.outcome, "b2", FAILED))!,
      (await encryptAttestedContentForRun(runner, runId, PATH_RESULT_CARRIERS.gapRound, runId.toLowerCase(), ROUND))!] as const);
    await erase(runId);
    expect(await raw("SELECT core.record_path_outcome($1,$2,$3,$4::jsonb,$5) AS outcome",
      [runId, "b2", "FAILED", JSON.stringify(late.envelope), late.attestation])).toEqual({ outcome: "RUN_ERASED" });
    expect(await raw("SELECT core.record_path_gap_round($1,$2,$3::jsonb,$4) AS outcome",
      [runId, 2, JSON.stringify(lateRound.envelope), lateRound.attestation])).toEqual({ outcome: "RUN_ERASED" });
    expect(await store.recordPathOutcome({ runId, pathId: "b2", outcome: FAILED })).toBe("RUN_ERASED");
    expect(await store.recordPathGapRound({ runId, roundCount: 2, round: ROUND })).toBe("RUN_ERASED");
    expect(await store.writePathRoot({ runId, pathId: "b1", rootIndex: 0, rootNodeId: randomUUID(), maker: "maker-0" })).toBe("RUN_ERASED");
    expect(await store.readPathOutcomes(runId)).toEqual(new Map());
    expect(await store.readPathGapRound(runId)).toBeNull();
    expect(await store.readPathRoots(runId)).toEqual([]);
    for (const name of ["core.read_path_roots", "core.read_path_outcomes", "core.read_path_gap_round"]) {
      expect(await raw(`SELECT ${name}($1) AS value`, [runId]), name).toEqual({ value: null });
    }
  });
});

describe("the definers' refusals and the tables' rules", () => {
  it("refuses a debate without content encryption, plain text, a foreign attestation and bad codes", async () => {
    const plain = await legacy();
    await expect(store.recordPathOutcome({ runId: plain, pathId: "b1", outcome: READY })).rejects.toMatchObject({ code: "PATH_RESULTS_NOT_SEALED" });
    await expect(store.recordPathGapRound({ runId: plain, roundCount: 1, round: ROUND })).rejects.toMatchObject({ code: "PATH_RESULTS_NOT_SEALED" });
    const runId = await encrypted();
    // Sealed for b1, offered as b2: the attestation binds the envelope to its own path.
    const sealed = (await withRunContentLease(runner, [runId], () =>
      encryptAttestedContentForRun(runner, runId, PATH_RESULT_CARRIERS.outcome, "b1", READY)))!;
    expect(await sqlError(() => raw("SELECT core.record_path_outcome($1,$2,$3,$4::jsonb,$5) AS outcome",
      [runId, "b2", "READY", JSON.stringify(sealed.envelope), sealed.attestation])))
      .toMatchObject({ code: "22023", message: "CONTENT_ATTESTATION_INVALID" });
    expect(await sqlError(() => raw("SELECT core.record_path_outcome($1,$2,$3,$4::jsonb,$5) AS outcome",
      [runId, "b1", "READY", JSON.stringify({ text: "the queues" }), sealed.attestation]))).toMatchObject({ code: "22023" });
    expect(await sqlError(() => raw("SELECT core.record_path_outcome($1,$2,$3,$4::jsonb,$5) AS outcome",
      [plain, "b1", "READY", JSON.stringify(sealed.envelope), sealed.attestation]))).toMatchObject({ code: "22023" });
    for (const [pathId, state] of [["b9", "READY"], ["a1", "READY"], ["b1", "DONE"], [null, "READY"]] as const) {
      expect(await sqlError(() => raw("SELECT core.record_path_outcome($1,$2,$3,$4::jsonb,$5) AS outcome",
        [runId, pathId, state, JSON.stringify(sealed.envelope), sealed.attestation])), `${pathId} ${state}`)
        .toMatchObject({ code: "22023", message: "PATH_RESULTS_INVALID" });
    }
    for (const count of [-1, 3]) {
      expect(await sqlError(() => raw("SELECT core.record_path_gap_round($1,$2,$3::jsonb,$4) AS outcome",
        [runId, count, JSON.stringify(sealed.envelope), sealed.attestation])), String(count)).toMatchObject({ code: "22023", message: "PATH_RESULTS_INVALID" });
    }
    const root = await legacy();
    for (const [pathId, index, maker] of [["b0", 0, "maker-0"], ["b1", 8, "maker-0"], ["b1", -1, "maker-0"], ["b1", 0, "two words"]] as const) {
      expect(await sqlError(() => raw("SELECT core.write_path_root($1,$2,$3,$4,$5) AS outcome", [root, pathId, index, randomUUID(), maker])),
        `${pathId} ${index} ${maker}`).toMatchObject({ code: "22023", message: "PATH_RESULTS_INVALID" });
    }
    expect(await store.readPathOutcomes(runId)).toEqual(new Map());
  });

  it("no row is updated, deleted or truncated; the runtime cannot read a table; only debateai_runtime's members run the definers", async () => {
    const runId = await encrypted();
    expect(await store.recordPathOutcome({ runId, pathId: "b1", outcome: READY })).toBe("RECORDED");
    for (const table of ["core.path_root", "core.path_root_repoint", "core.path_outcome", "core.path_gap_round"]) {
      expect((await sqlError(() => database.pool.query(`DELETE FROM ${table} WHERE run_id = $1`, [runId]))).code, table).toBe("55000");
      expect((await sqlError(() => database.pool.query(`UPDATE ${table} SET run_id = run_id WHERE run_id = $1`, [runId]))).code, table).toBe("55000");
      expect((await sqlError(() => database.pool.query(`TRUNCATE ${table} CASCADE`))).code, table).toBe("55000");
    }
    expect((await sqlError(() => runner.query("SELECT * FROM core.path_outcome"))).code).toBe("42501");
    const signatures = ["core.write_path_root(uuid,text,integer,uuid,text)", "core.record_path_outcome(uuid,text,text,jsonb,bytea)",
      "core.record_path_gap_round(uuid,integer,jsonb,bytea)", "core.read_path_roots(uuid)", "core.read_path_outcomes(uuid)", "core.read_path_gap_round(uuid)"];
    const guards = ["core.enforce_content_ciphertext_path_outcome()", "core.enforce_content_attestation_v2_path_outcome()",
      "core.enforce_content_ciphertext_path_gap_round()", "core.enforce_content_attestation_v2_path_gap_round()"];
    // Every role but the superusers (the migrator owns the tables) and PostgreSQL's own pg_ roles.
    const rows = (await database.pool.query<{ role: string; target: string; kind: "table" | "definer" | "guard"; held: boolean; runtime: boolean }>(`
      WITH roles AS (SELECT rolname FROM pg_roles WHERE NOT rolsuper AND rolname !~ '^pg_'
        AND rolname <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'core.path_outcome'::regclass))
      SELECT roles.rolname AS role, f.name AS target, 'definer' AS kind, has_function_privilege(roles.rolname, f.name, 'EXECUTE') AS held,
        pg_has_role(roles.rolname, 'debateai_runtime', 'USAGE') AS runtime
      FROM roles CROSS JOIN unnest($1::text[]) AS f(name)
      UNION ALL
      SELECT roles.rolname, g.name, 'guard', has_function_privilege(roles.rolname, g.name, 'EXECUTE'), false
      FROM roles CROSS JOIN unnest($2::text[]) AS g(name)
      UNION ALL
      SELECT roles.rolname, t.relation, 'table', has_table_privilege(roles.rolname, t.relation, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'), false
      FROM roles CROSS JOIN unnest(ARRAY['core.path_root','core.path_root_repoint','core.path_outcome','core.path_gap_round']) AS t(relation)`,
      [signatures, guards])).rows;
    const runnerLogin = decodeURIComponent(new URL(logins!.url("RUNNER_DATABASE_URL")).username);
    expect(rows.filter((row) => row.kind === "definer" && row.role === runnerLogin && row.runtime && row.held)).toHaveLength(signatures.length);
    for (const row of rows) expect(row.held, `${row.role} ${row.target}`).toBe(row.kind === "definer" && row.runtime);
  });
});

/** An answer version's end game, and a part sealed and written by its name. */
const END_GAME: EndGame = EndGameSchema.parse({
  asked_for: "A complete recipe I can bake", title: "Two-day harbour bread",
  parts: [{ heading: "Ingredients", lines: [
    { text: "Flour: 500 g", state: "SETTLED", other: null, why: null, unargued_amount: false },
    { text: "Harbour butter: 180 g", state: "STILL_OPEN", other: "200 g", why: "nobody weighed it", unargued_amount: false }] }],
  choices: [], reasons: { why_this_version: "It rises before the queues.", stands_against: "", what_next: "Bake one loaf first." },
  open: [{ text: "Whether the winter dredging matters.", mark: "NOT_CHECKED", would_change: null }],
  set_aside: [{ what: "Candied peel", why: "it burns", reason: null }], checking_changed: null, builds_on: null, harm: false
});
const recordPart = (runId: string, part: string, sealed: Readonly<{ envelope: unknown; attestation: Buffer }>): Promise<unknown> =>
  raw("SELECT core.record_path_result_part($1,$2,$3::jsonb,$4) AS outcome", [runId, part, JSON.stringify(sealed.envelope), sealed.attestation]);
const sealPart = async (runId: string, part: string, value: unknown) => (await withRunContentLease(runner, [runId], () =>
  encryptAttestedContentForRun(runner, runId, PATH_RESULT_CARRIERS.part, part, value)))!;

/*
 * Stage 1 "one answer", Task 4 (0280, reshaped): one store for the end game (the thing the person asked for, the answer's structure) and the
 * notebook it was written from. Each answer version keeps the two as two sealed parts, written together or not at all; the first kept.
 */
describe("an answer version's end game and its notebook (0280)", () => {
  const OTHER: EndGame = { ...END_GAME, title: "Another bread, offered second" };
  const NOTEBOOK: Notebook = NotebookSchema.parse({
    v: 1,
    entries: [
      { ref: "N1", kind: "SETTLED", status: "SETTLED", path_id: "b1", path: "The dough", text: "Flour: 500 g", attack: null, page: null, reason: null, node_ids: ["n1"] },
      { ref: "N2", kind: "ATTACK", status: "ARGUED", path_id: "b1", path: "The dough", text: "The queues will not wait.", attack: "DISPUTED", page: null, reason: null, node_ids: ["n2"] }],
    rests_on: [{ part: 0, line: 0, refs: ["N1"] }], written: { artifact_ref: "a1", attempt: 1, check_refs: [], checked: false }
  });
  const withAttackText = (text: string): Notebook => ({ ...NOTEBOOK, entries: NOTEBOOK.entries.map((entry) => entry.kind === "ATTACK" ? { ...entry, text } : entry) });
  /** 0280's bound for an end game and for a notebook. */
  const END_GAME_PART_MAX_BYTES = 1_048_576;
  const UPDATE = "D4000000-0000-4000-8000-00000000000A";
  const partsOf = async (runId: string): Promise<string[]> => (await database.pool.query<{ part: string }>(
    "SELECT part FROM core.path_result_part WHERE run_id = $1 ORDER BY part", [runId])).rows.map((row) => row.part);

  it("keeps both once per answer version and reads each back; the first are kept; the words are sealed", async () => {
    const runId = await encrypted();
    expect(await store.readEndGame(runId, "first")).toBeNull();
    expect(await store.readNotebook(runId, "first")).toBeNull();
    expect(await store.recordEndGame({ runId, version: "first", endGame: END_GAME, notebook: NOTEBOOK })).toBe("RECORDED");
    expect(await store.recordEndGame({ runId, version: "first", endGame: OTHER, notebook: withAttackText("Another.") })).toBe("ALREADY");
    expect(await store.readEndGame(runId, "first")).toEqual(END_GAME);
    expect(await store.readNotebook(runId, "first")).toEqual(NOTEBOOK);
    // Another version keeps its own two, by its update id in either case.
    expect(await store.readEndGame(runId, UPDATE)).toBeNull();
    expect(await store.recordEndGame({ runId, version: UPDATE, endGame: OTHER, notebook: withAttackText("Another.") })).toBe("RECORDED");
    expect(await store.readEndGame(runId, UPDATE.toLowerCase())).toEqual(OTHER);
    expect(await store.readNotebook(runId, UPDATE)).toEqual(withAttackText("Another."));
    expect(await store.readEndGame(runId, "first")).toEqual(END_GAME);
    expect(await partsOf(runId)).toEqual([endGamePartOf("first"), endGamePartOf(UPDATE), notebookPartOf("first"), notebookPartOf(UPDATE)].sort());
    const rows = (await database.pool.query<{ sealed: boolean; plain: string }>(`SELECT core.is_content_envelope(content_ciphertext) AS sealed,
      to_jsonb(p)::text AS plain FROM core.path_result_part AS p WHERE run_id = $1`, [runId])).rows;
    expect(rows.map((row) => row.sealed)).toEqual([true, true, true, true]);
    for (const row of rows) for (const word of ["Flour", "Harbour", "queues", "dredging", "peel"]) expect(row.plain, word).not.toContain(word);
  });

  it("each reader is given one kind of part only, and a kind it does not know is refused", async () => {
    const runId = await encrypted();
    const reportId = "c4000000-0000-4000-8000-000000000004";
    const outcome = PathOutcomeSchema.parse({ ...READY, text: { ...READY.text, fate: "HELD_UP" }, settled: "Butter: 180 g" });
    expect(await store.recordPathOutcome({ runId, pathId: "b1", outcome })).toBe("RECORDED");
    expect(await store.recordEndGame({ runId, version: "first", endGame: END_GAME, notebook: NOTEBOOK })).toBe("RECORDED");
    expect(await recordPart(runId, reportEndGamePartOf(reportId), await sealPart(runId, reportEndGamePartOf(reportId), { result: {} }))).toEqual({ outcome: "RECORDED" });
    const kinds = async (kind: string | null) => ((await raw("SELECT core.read_path_result_parts($1,$2) AS value", [runId, kind])) as
      { value: Array<{ part: string }> }).value.map((row) => row.part);
    expect(await kinds("settled")).toEqual([settledPartOf("b1")]);
    expect(await kinds("report")).toEqual([reportEndGamePartOf(reportId)]);
    expect(await kinds("endgame")).toEqual([endGamePartOf("first")]);
    expect(await kinds("notebook")).toEqual([notebookPartOf("first")]);
    for (const kind of ["", "end", "endgame:first", "%", null]) {
      expect(await sqlError(() => kinds(kind)), String(kind)).toMatchObject({ code: "22023", message: "PATH_RESULTS_INVALID" });
    }
    // What a path settles is still put back beside them.
    expect((await store.readPathOutcomes(runId)).get("b1")!.settled).toBe("Butter: 180 g");
  });

  it("the notebook is never cut: a text over 12,000 characters is read back whole; a part over the size line writes neither", async () => {
    const [second, third, fourth] = [await encrypted(), await encrypted(), await encrypted()];
    const long = withAttackText("x".repeat(30_000));
    expect(await store.recordEndGame({ runId: second, version: "first", endGame: END_GAME, notebook: long })).toBe("RECORDED");
    expect(await store.readNotebook(second, "first")).toEqual(long);
    // Past the settled parts' size, within the notebook's.
    const wide = withAttackText("x".repeat(400_000));
    expect(await store.recordEndGame({ runId: second, version: UPDATE, endGame: END_GAME, notebook: wide })).toBe("RECORDED");
    expect(await store.readNotebook(second, UPDATE)).toEqual(wide);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await expect(store.recordEndGame({ runId: third, version: "first", endGame: END_GAME, notebook: withAttackText("Queues ".repeat(160_000)) }))
        .rejects.toMatchObject({ code: "END_GAME_PART_TOO_LARGE" });
      expect(await store.readEndGame(third, "first")).toBeNull();
      expect(await partsOf(third)).toEqual([]);
      // The size and the version go into the log, never a text.
      expect(warned).toHaveBeenCalledTimes(1);
      const line = JSON.parse(String(warned.mock.calls[0]![0])) as Record<string, unknown>;
      expect(line).toEqual({ kind: "END_GAME_PART_TOO_LARGE", version: "first", end_game_bytes: expect.any(Number), notebook_bytes: expect.any(Number) });
      expect(line.notebook_bytes).toBeGreaterThan(END_GAME_PART_MAX_BYTES);
      // The table stores the envelope with a space after each comma and colon, a few bytes more than was measured: its own size check
      // answers the same error, and neither part stays.
      const size = async (text: string): Promise<number> =>
        Buffer.byteLength(JSON.stringify((await sealPart(fourth, notebookPartOf("first"), withAttackText(text))).envelope), "utf8");
      const letters = 780_000 + 3 * Math.floor((END_GAME_PART_MAX_BYTES - await size("x".repeat(780_000))) / 4);
      expect(await size("x".repeat(letters))).toBeLessThanOrEqual(END_GAME_PART_MAX_BYTES);
      expect(await size("x".repeat(letters))).toBeGreaterThan(END_GAME_PART_MAX_BYTES - 9);
      await expect(store.recordEndGame({ runId: fourth, version: "first", endGame: END_GAME, notebook: withAttackText("x".repeat(letters)) }))
        .rejects.toMatchObject({ code: "END_GAME_PART_TOO_LARGE" });
      expect(warned).toHaveBeenCalledTimes(2);
      expect(await partsOf(fourth)).toEqual([]);
    } finally { warned.mockRestore(); }
    // What a path settles keeps the smaller size.
    const settled = await sealPart(fourth, settledPartOf("b1"), { settled: "x".repeat(250_000) });
    expect(await sqlError(() => recordPart(fourth, settledPartOf("b1"), settled))).toMatchObject({ code: "23514" });
  });

  it("a stored value that does not read as an end game or a notebook reads as none, and so does one that does not open: each is logged by its part's name, never a text", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const logged = (): unknown[] => { const lines = warned.mock.calls.map((call) => JSON.parse(String(call[0])) as unknown); warned.mockClear(); return lines; };
    const runId = await encrypted();
    for (const part of [endGamePartOf("first"), notebookPartOf("first")]) {
      expect(await recordPart(runId, part, await sealPart(runId, part, { v: 9 }))).toEqual({ outcome: "RECORDED" });
    }
    expect(await store.readEndGame(runId, "first")).toBeNull();
    expect(await store.readNotebook(runId, "first")).toBeNull();
    expect(logged()).toEqual(["endgame:first", "notebook:first"].map((part) => ({ kind: "END_GAME_PART_UNREAD", run_id: runId, part })));
    // One that is not there is no fault.
    expect(await store.readEndGame(runId, randomUUID())).toBeNull();
    expect(logged()).toEqual([]);
    // A broken row, written past the triggers as the database's own fixtures do: sealed for the notebook, kept as the end game.
    const other = await encrypted();
    const wrong = await sealPart(other, notebookPartOf("first"), END_GAME);
    await past("INSERT INTO core.path_result_part (run_id,part,content_ciphertext,content_attestation) VALUES ($1,$2,$3::jsonb,$4)",
      [other, endGamePartOf("first"), JSON.stringify(wrong.envelope), wrong.attestation]);
    expect(await store.readEndGame(other, "first")).toBeNull();
    expect(logged()).toEqual([{ kind: "END_GAME_PART_UNREAD", run_id: other, part: "endgame:first" }]);
    warned.mockRestore();
  });

  it("refuses a version it cannot name and a debate without content encryption", async () => {
    const runId = await encrypted();
    const sealed = await sealPart(runId, endGamePartOf("first"), END_GAME);
    for (const part of ["endgame:zero", "endgame:", "endgame:first ", "notebook:zero", "notebook", `endgame:${UPDATE}`]) {
      await expect(recordPart(runId, part, sealed), part).rejects.toMatchObject({ code: "22023", message: "PATH_RESULTS_INVALID" });
    }
    // Sealed as the end game, offered as the notebook.
    await expect(recordPart(runId, notebookPartOf("first"), sealed)).rejects.toMatchObject({ code: "22023", message: "CONTENT_ATTESTATION_INVALID" });
    // Sealed for another debate under the very same part name, offered for this one.
    const elsewhere = await encrypted();
    for (const [part, value] of [[endGamePartOf("first"), END_GAME], [notebookPartOf("first"), NOTEBOOK]] as const) {
      await expect(recordPart(runId, part, await sealPart(elsewhere, part, value)), part).rejects.toMatchObject({ code: "22023", message: "CONTENT_ATTESTATION_INVALID" });
    }
    await expect(store.recordEndGame({ runId: await legacy(), version: "first", endGame: END_GAME, notebook: NOTEBOOK }))
      .rejects.toMatchObject({ code: "PATH_RESULTS_NOT_SEALED" });
    expect(await partsOf(runId)).toEqual([]);
  });

  it("the copy's turn counts its newest task's retries and re-openings, and says what decides whether it can begin again", async () => {
    const runId = await encrypted();
    const FIRST = { turn: 0, retried: false, reopened: false, failedContinues: 0 };
    expect(await store.readEndGameTurn(runId)).toEqual(FIRST);
    const task = async (): Promise<string> => {
      const id = randomUUID();
      await past(`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,created_at_seq)
        VALUES ($1,$2,'row','[]'::jsonb,$3,'READY',ledger.allocate_sequence())`, [id, runId, `turn:${id}`]);
      return id;
    };
    const first = await task();
    expect(await store.readEndGameTurn(runId)).toEqual(FIRST);
    await past("INSERT INTO core.work_item_reopen (work_item_id,reopen_no,run_id) VALUES ($1,1,$2)", [first, runId]);
    expect(await store.readEndGameTurn(runId)).toEqual({ turn: 1, retried: false, reopened: true, failedContinues: 0 });
    await past("INSERT INTO core.work_item_retry (work_item_id,run_id,retry_after) VALUES ($1,$2,now())", [first, runId]);
    await past("INSERT INTO core.work_item_reopen (work_item_id,reopen_no,run_id) VALUES ($1,2,$2)", [first, runId]);
    expect(await store.readEndGameTurn(runId)).toEqual({ turn: 3, retried: true, reopened: true, failedContinues: 1 });
    // A newer task starts from nothing.
    await task();
    expect(await store.readEndGameTurn(runId)).toEqual(FIRST);
    expect(await store.readEndGameTurn(await encrypted())).toEqual(FIRST);
  });

  it("readEndGameVersions names the versions that have an end game, and none of a report's or an erased debate's", async () => {
    const [runId, none] = [await encrypted(), await encrypted()];
    expect(await store.recordEndGame({ runId, version: "first", endGame: END_GAME, notebook: NOTEBOOK })).toBe("RECORDED");
    // Its name is lower case whatever the writer was given; a part that does not open is still named, for nothing is opened.
    const later = endGamePartOf(UPDATE);
    expect(await recordPart(runId, later, await sealPart(runId, later, { v: 9 }))).toEqual({ outcome: "RECORDED" });
    const report = reportEndGamePartOf(randomUUID());
    for (const id of [runId, none]) expect(await recordPart(id, report, await sealPart(id, report, END_GAME))).toEqual({ outcome: "RECORDED" });
    expect(await store.readEndGameVersions(runId)).toEqual(new Set(["first", UPDATE.toLowerCase()]));
    expect(await store.readEndGameVersions(none)).toEqual(new Set());
    await erase(runId);
    expect(await store.readEndGameVersions(runId)).toEqual(new Set());
  });

  it("an erased debate answers RUN_ERASED and neither part opens; that it had an end game is still told, and nothing more", async () => {
    const [runId, other] = [await encrypted(), await encrypted()];
    const has = async (id: string) => ((await raw("SELECT core.run_has_end_game($1) AS has", [id])) as { has: boolean }).has;
    expect(await store.recordEndGame({ runId, version: "first", endGame: END_GAME, notebook: NOTEBOOK })).toBe("RECORDED");
    // Every other kind of part is no end game.
    expect(await store.recordPathOutcome({ runId: other, pathId: "b1", outcome: PathOutcomeSchema.parse({ ...READY,
      text: { ...READY.text, fate: "HELD_UP" }, settled: "Butter: 180 g" }) })).toBe("RECORDED");
    expect([await has(runId), await has(other), await has(randomUUID())]).toEqual([true, false, false]);
    // Sealed while the debate was live, offered once it is erased: the definer itself refuses it, whatever its caller checked.
    const late = await sealPart(other, endGamePartOf("first"), END_GAME);
    await erase(runId);
    await erase(other);
    expect(await recordPart(other, endGamePartOf("first"), late)).toEqual({ outcome: "RUN_ERASED" });
    expect(await store.recordEndGame({ runId, version: UPDATE, endGame: END_GAME, notebook: NOTEBOOK })).toBe("RUN_ERASED");
    expect(await store.recordEndGame({ runId: other, version: "first", endGame: END_GAME, notebook: NOTEBOOK })).toBe("RUN_ERASED");
    expect(await store.readEndGame(runId, "first")).toBeNull();
    expect(await store.readNotebook(runId, "first")).toBeNull();
    for (const kind of ["endgame", "notebook"]) {
      expect(await raw("SELECT core.read_path_result_parts($1,$2) AS value", [runId, kind])).toEqual({ value: null });
    }
    expect([await has(runId), await has(other)]).toEqual([true, false]);
  });
});

/*
 * Final review C1 (the way back): what a result debate's path settles, and the end game a private report was told of, are kept in 0280's
 * parts, never in 0160's answer so far (which the release before, 835a6d892, reads with its strict schema). This release reads them back.
 */
describe("the way back: a result debate's parts (0280's core.path_result_part)", () => {
  const SETTLED = "Flour: 500 g\nHarbour butter: 180 g";
  /** A whole answer so far, as the contract has it (this file's READY leaves its text's fate out). */
  const WHOLE = PathOutcomeSchema.parse({ ...READY, text: { ...READY.text, fate: "HELD_UP" } });
  const SETTLED_READY = PathOutcomeSchema.parse({ ...WHOLE, settled: SETTLED });
  /** The release before's reader: 0160's rows as its definer hands them, each opened under the run's key, and nothing else. */
  async function oldReaderOutcomes(runId: string): Promise<Map<string, unknown>> {
    const rows = (await runner.query<{ outcomes: Array<{ path_id: string; content: never }> | null }>("SELECT core.read_path_outcomes($1) AS outcomes",
      [runId])).rows[0]!.outcomes ?? [];
    const leased = await prepareLeasedContentEncryptionForRun(runner, runId);
    try {
      return new Map(rows.map((row) => [row.path_id, decryptLeasedContentForRun<unknown>(leased, PATH_RESULT_CARRIERS.outcome, row.path_id, row.content, null)]));
    } finally { await leased.close(); }
  }
  const branchOf = (outcome: unknown) => ({ path_id: "b1", order: 1, title: "Path 1", question: "What does the first path add?",
    author: "AI_SUGGESTION", viewpoints: [], state: "ARGUED", root_node_id: "node-1", outcome });

  it("an outcome with settled: 0160's row holds the answer so far only and the release before reads it; this release reads settled back", async () => {
    const runId = await encrypted();
    expect(await store.recordPathOutcome({ runId, pathId: "b1", outcome: SETTLED_READY })).toBe("RECORDED");
    expect(await store.recordPathOutcome({ runId, pathId: "b2", outcome: WHOLE })).toBe("RECORDED");
    expect(await store.recordPathOutcome({ runId, pathId: "b1", outcome: FAILED })).toBe("ALREADY");
    expect(await store.readPathOutcomes(runId)).toEqual(new Map([["b1", SETTLED_READY], ["b2", WHOLE]]));
    const old = await oldReaderOutcomes(runId);
    expect(old).toEqual(new Map([["b1", WHOLE], ["b2", WHOLE]]));
    expect(wayBack.PathOutcomeSchema.safeParse(old.get("b1")).success).toBe(true);
    // The owner's Answer and the run read of the release before: its branches, with this row as their outcome.
    expect(wayBack.AnswerBranchesSchema.safeParse({ source: "MENU", width: 5, paths: [branchOf(old.get("b1"))], more: [], also_raised: [],
      main_trust: "SURE_FOR_CASE", carry_on_to_report: false }).success).toBe(true);
    // What the release before refuses, had settled been in the row (as it was before this fix): the answer, and the run read, FAILED.
    expect(wayBack.PathOutcomeSchema.safeParse(SETTLED_READY).success).toBe(false);
    // The part is sealed under the run's key, once per path.
    const parts = (await database.pool.query<{ part: string; sealed: boolean; plain: string }>(`SELECT part, core.is_content_envelope(content_ciphertext)
      AS sealed, to_jsonb(p)::text AS plain FROM core.path_result_part AS p WHERE run_id = $1`, [runId])).rows;
    expect(parts.map((row) => [row.part, row.sealed])).toEqual([[settledPartOf("b1"), true]]);
    for (const word of ["Flour", "Harbour"]) expect(parts[0]!.plain, word).not.toContain(word);
  });

  /** What a path of this debate settled item by item, and its outcome with its text beside them. */
  const SETTLES: PathSettles = PathSettlesSchema.parse({
    items: [{ item: "Harbour butter: 180 g", rests_on: ["pt01"], disputed: true, other: "200 g" }, { item: "Flour: 500 g", rests_on: [], disputed: false, other: null }],
    not_taken: [{ point: "pt02", what: "Dredging first", why: "The crews need the pier in winter.", path_id: "b2" }], nothing_settled: null
  });
  const settling = (settles: PathSettles): PathOutcome => PathOutcomeSchema.parse({ ...WHOLE, settled: settledTextOf(settles), settles });
  const openedPart = async (runId: string, part: string): Promise<unknown> => {
    const parts = (await runner.query<{ parts: Array<{ part: string; content: never }> }>("SELECT core.read_path_result_parts($1,'settled') AS parts", [runId])).rows[0]!.parts;
    const leased = await prepareLeasedContentEncryptionForRun(runner, runId);
    try { return decryptLeasedContentForRun<unknown>(leased, PATH_RESULT_CARRIERS.part, part, parts.find((one) => one.part === part)!.content, null); } finally { await leased.close(); }
  };

  it("an outcome with its items: they are kept beside its text in its one part, 0160's row holds neither and the release before reads it; both are read back", async () => {
    const runId = await encrypted();
    const outcome = settling(SETTLES);
    expect(await store.recordPathOutcome({ runId, pathId: "b1", outcome })).toBe("RECORDED");
    expect(await store.recordPathOutcome({ runId, pathId: "b2", outcome: SETTLED_READY })).toBe("RECORDED");
    expect(await store.readPathOutcomes(runId)).toEqual(new Map([["b1", outcome], ["b2", SETTLED_READY]]));
    const old = await oldReaderOutcomes(runId);
    expect(old).toEqual(new Map([["b1", WHOLE], ["b2", WHOLE]]));
    expect(Object.keys(old.get("b1") as object)).toEqual(["state", "text", "what_changed", "view", "trust", "rests_on"]);
    expect(wayBack.PathOutcomeSchema.safeParse(old.get("b1")).success).toBe(true);
    // One part per path, its text said the same in both; a path with no items writes the very part stage 1 writes.
    expect(JSON.stringify(await openedPart(runId, settledPartOf("b1")))).toBe(JSON.stringify({ settled: outcome.settled, settles: outcome.settles }));
    expect(JSON.stringify(await openedPart(runId, settledPartOf("b2")))).toBe(JSON.stringify({ settled: SETTLED }));
    const plain = (await database.pool.query<{ plain: string }>("SELECT to_jsonb(p)::text AS plain FROM core.path_result_part AS p WHERE run_id = $1", [runId])).rows;
    for (const row of plain) for (const word of ["Flour", "Harbour", "Dredging", "crews"]) expect(row.plain, word).not.toContain(word);
  });

  it("items whose text is not the outcome's own are refused and nothing is written", async () => {
    const runId = await encrypted();
    const { settled: _settled, ...withoutText } = settling(SETTLES);
    for (const outcome of [{ ...settling(SETTLES), settled: "another text" }, withoutText as PathOutcome]) {
      await expect(store.recordPathOutcome({ runId, pathId: "b1", outcome })).rejects.toMatchObject({ code: "PATH_SETTLES_TEXT_MOVED" });
    }
    expect(await store.readPathOutcomes(runId)).toEqual(new Map());
  });

  it("stored items that do not read, or say another text, are left out and logged by their part's name; the text beside them stays", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const runId = await encrypted();
      const settled = settledTextOf(SETTLES);
      const damaged = [{ ...SETTLES, items: "not a list" }, null, { ...SETTLES, items: SETTLES.items.slice(1) }];
      for (const [at, settles] of damaged.entries()) {
        const pathId = `b${String(at + 1)}` as PathId;
        const row = await withRunContentLease(runner, [runId], () => encryptAttestedContentForRun(runner, runId, PATH_RESULT_CARRIERS.outcome, pathId, WHOLE));
        expect(await raw("SELECT core.record_path_outcome($1,$2,$3,$4::jsonb,$5) AS outcome", [runId, pathId, WHOLE.state, JSON.stringify(row!.envelope), row!.attestation]))
          .toEqual({ outcome: "RECORDED" });
        expect(await recordPart(runId, settledPartOf(pathId), await sealPart(runId, settledPartOf(pathId), { settled, settles }))).toEqual({ outcome: "RECORDED" });
      }
      expect(await store.readPathOutcomes(runId)).toEqual(new Map(damaged.map((_, at) => [`b${String(at + 1)}`, { ...WHOLE, settled }])));
      expect(warned.mock.calls.map((call) => JSON.parse(String(call[0])) as unknown))
        .toEqual(damaged.map((_, at) => ({ kind: "END_GAME_PART_UNREAD", run_id: runId, part: `settled:b${String(at + 1)}` })));
    } finally { warned.mockRestore(); }
  });

  it("the largest items the form takes, in a three-byte script, are stored and read back whole", async () => {
    const runId = await encrypted();
    // Sixty items over the whole text's room, then refusals up to the part's own size line.
    const item = widest(Math.floor(PATH_RESULT_LIMITS.settledMaxChars / PATH_RESULT_LIMITS.settlesItemsMax) - 1);
    const items = Array.from({ length: PATH_RESULT_LIMITS.settlesItemsMax }, () => ({ item, rests_on: [randomUUID()], disputed: false, other: null }));
    const refusal = (whyChars: number) => ({ point: randomUUID(), what: widest(PATH_RESULT_LIMITS.settlesWhatMaxChars), why: widest(whyChars), path_id: "b2" as PathId });
    const of = (count: number, lastWhy: number): PathSettles => ({ items, nothing_settled: null,
      not_taken: Array.from({ length: count }, (_, at) => refusal(at === count - 1 ? lastWhy : PATH_RESULT_LIMITS.settlesWhyMaxChars)) });
    let count = 1;
    while (settlesBytesOf(of(count + 1, 1)) <= PATH_RESULT_LIMITS.settlesMaxBytes) count += 1;
    const why = Math.min(PATH_RESULT_LIMITS.settlesWhyMaxChars, 1 + Math.floor((PATH_RESULT_LIMITS.settlesMaxBytes - settlesBytesOf(of(count, 1))) / 3));
    const settles = PathSettlesSchema.parse(of(count, why));
    expect(settlesBytesOf(settles)).toBeGreaterThan(PATH_RESULT_LIMITS.settlesMaxBytes - 1_000);
    const outcome = settling(settles);
    expect(await store.recordPathOutcome({ runId, pathId: "b8", outcome })).toBe("RECORDED");
    expect((await store.readPathOutcomes(runId)).get("b8")).toEqual(outcome);
  });

  it("no part is written when the path's row is not (ALREADY), and a debate with no result writes none", async () => {
    const runId = await encrypted();
    expect(await store.recordPathOutcome({ runId, pathId: "b1", outcome: READY })).toBe("RECORDED");
    expect(await store.recordPathOutcome({ runId, pathId: "b1", outcome: SETTLED_READY })).toBe("ALREADY");
    expect(await store.readPathOutcomes(runId)).toEqual(new Map([["b1", READY]]));
    expect(await raw("SELECT core.read_path_result_parts($1,'settled') AS value", [runId])).toEqual({ value: [] });
  });

  it("a report whose part answers anything but RECORDED, or nothing at all, is not written: the statement undoes its version", async () => {
    // The product's own statement on one real connection, over a made-up report writer and a made-up part writer of this connection alone.
    const seat = await database.pool.connect();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await seat.query("CREATE TEMP TABLE made_up_report (report_id text NOT NULL)");
      await seat.query(`CREATE FUNCTION pg_temp.write_report(p_id text) RETURNS TABLE (outcome text) LANGUAGE sql VOLATILE AS $$
        INSERT INTO pg_temp.made_up_report VALUES (p_id) RETURNING 'RECORDED'::text $$`);
      const reportId = "c4000000-0000-4000-8000-000000000004";
      const sealed = { envelope: { v: 1 }, attestation: Buffer.alloc(32) } as unknown as WebSealed;
      const answering = async (part: string): Promise<string> => {
        await seat.query("CREATE OR REPLACE FUNCTION pg_temp.write_part(uuid,text,jsonb,bytea) RETURNS text LANGUAGE sql VOLATILE AS $$ SELECT " + part + "::text $$");
        const pool = { query: (sql: string, values: unknown[]) => seat.query(sql.replace("core.record_path_result_part(", "pg_temp.write_part("), values) } as unknown as Pool;
        return writeReportWithEndGame(pool, { sql: "SELECT outcome FROM pg_temp.write_report($1)", values: [reportId] }, reportId, { runId: randomUUID(), sealed });
      };
      const written = async (): Promise<number> => (await seat.query("SELECT 1 FROM pg_temp.made_up_report")).rows.length;
      for (const part of ["NULL", "'ALREADY'"]) {
        await expect(answering(part), part).rejects.toMatchObject({ code: "END_GAME_PARTS_NOT_KEPT" });
        expect(await written(), part).toBe(0);
      }
      expect(warned.mock.calls.map((call) => (JSON.parse(String(call[0])) as { end_game: string }).end_game)).toEqual(["NONE", "ALREADY"]);
      expect(await answering("'RECORDED'")).toBe("RECORDED");
      expect(await written()).toBe(1);
    } finally {
      warned.mockRestore();
      seat.release(true);
    }
  });

  it("the end game a report was told of is kept once per report and read back by report id; the first is kept; one that does not read costs no other", async () => {
    const runId = await encrypted();
    const reportId = "C4000000-0000-4000-8000-000000000004";
    expect(await store.readReportEndGames(runId)).toEqual(new Map());
    const part = reportEndGamePartOf(reportId);
    expect(await recordPart(runId, part, await sealPart(runId, part, END_GAME))).toEqual({ outcome: "RECORDED" });
    expect(await recordPart(runId, part, await sealPart(runId, part, { ...END_GAME, harm: !END_GAME.harm }))).toEqual({ outcome: "ALREADY" });
    // Parts that are no end game: the result an earlier release kept, and one that does not open under this debate's key.
    const [older, broken] = [reportEndGamePartOf("c5000000-0000-4000-8000-000000000005"), reportEndGamePartOf("c6000000-0000-4000-8000-000000000006")];
    expect(await recordPart(runId, older, await sealPart(runId, older, { result: { parts: [] } }))).toEqual({ outcome: "RECORDED" });
    const seed = await database.pool.connect();
    try {
      await seed.query("BEGIN");
      await seed.query("SET LOCAL session_replication_role = 'replica'");
      await seed.query(`INSERT INTO core.path_result_part (run_id, part, content_ciphertext, content_attestation)
        SELECT run_id, $2, content_ciphertext, content_attestation FROM core.path_result_part WHERE run_id=$1 AND part=$3`, [runId, broken, reportEndGamePartOf(reportId)]);
      await seed.query("COMMIT");
    } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
    expect(await store.readReportEndGames(runId)).toEqual(new Map([[reportId.toLowerCase(), END_GAME]]));
    // It is never read as an answer version's, nor as what a path settles.
    expect([await store.readHasEndGame(runId), await store.readEndGame(runId, reportId)]).toEqual([false, null]);
    expect(await store.recordPathOutcome({ runId, pathId: "b1", outcome: READY })).toBe("RECORDED");
    expect(await store.readPathOutcomes(runId)).toEqual(new Map([["b1", READY]]));
  });

  it("an erased debate answers RUN_ERASED and reads no part; the parts go with the debate's key", async () => {
    const runId = await encrypted();
    expect(await store.recordPathOutcome({ runId, pathId: "b1", outcome: SETTLED_READY })).toBe("RECORDED");
    const [part, late] = [reportEndGamePartOf("c4000000-0000-4000-8000-000000000004"), reportEndGamePartOf("c5000000-0000-4000-8000-000000000005")];
    const [sealed, sealedLate] = [await sealPart(runId, part, END_GAME), await sealPart(runId, late, END_GAME)];
    expect(await recordPart(runId, part, sealed)).toEqual({ outcome: "RECORDED" });
    await erase(runId);
    expect(await store.recordPathOutcome({ runId, pathId: "b2", outcome: SETTLED_READY })).toBe("RUN_ERASED");
    expect(await recordPart(runId, late, sealedLate)).toEqual({ outcome: "RUN_ERASED" });
    expect(await raw("SELECT core.read_path_result_parts($1,'settled') AS value", [runId])).toEqual({ value: null });
    expect(await store.readReportEndGames(runId)).toEqual(new Map());
    expect(await store.readPathOutcomes(runId)).toEqual(new Map());
  });

  it("refuses a bad part name, a plain debate, plain text and a part sealed for another name; no row changes; no role reads the table", async () => {
    const plain = await legacy();
    await expect(store.recordPathOutcome({ runId: plain, pathId: "b1", outcome: SETTLED_READY })).rejects.toMatchObject({ code: "PATH_RESULTS_NOT_SEALED" });
    const runId = await encrypted();
    const sealed = (await withRunContentLease(runner, [runId], () =>
      encryptAttestedContentForRun(runner, runId, PATH_RESULT_CARRIERS.part, settledPartOf("b1"), { settled: SETTLED })))!;
    for (const part of ["settled:b9", "settled:a1", "report:not-an-id", "report:C4000000-0000-4000-8000-000000000004", "other", ""]) {
      expect(await sqlError(() => raw("SELECT core.record_path_result_part($1,$2,$3::jsonb,$4) AS outcome",
        [runId, part, JSON.stringify(sealed.envelope), sealed.attestation])), part).toMatchObject({ code: "22023", message: "PATH_RESULTS_INVALID" });
    }
    // Sealed for b1's part, offered as b2's: the attestation binds the envelope to its own part.
    expect(await sqlError(() => raw("SELECT core.record_path_result_part($1,$2,$3::jsonb,$4) AS outcome",
      [runId, settledPartOf("b2"), JSON.stringify(sealed.envelope), sealed.attestation]))).toMatchObject({ code: "22023", message: "CONTENT_ATTESTATION_INVALID" });
    // Sealed for 0160's row of b1 (same key text, another table).
    const outcome = (await withRunContentLease(runner, [runId], () =>
      encryptAttestedContentForRun(runner, runId, PATH_RESULT_CARRIERS.outcome, settledPartOf("b1"), { settled: SETTLED })))!;
    expect((await sqlError(() => raw("SELECT core.record_path_result_part($1,$2,$3::jsonb,$4) AS outcome",
      [runId, settledPartOf("b1"), JSON.stringify(outcome.envelope), outcome.attestation]))).code).toBe("22023");
    expect((await sqlError(() => raw("SELECT core.record_path_result_part($1,$2,$3::jsonb,$4) AS outcome",
      [runId, settledPartOf("b1"), JSON.stringify({ settled: SETTLED }), sealed.attestation]))).code).toBe("22023");
    expect(await raw("SELECT core.read_path_result_parts($1,'settled') AS value", [runId])).toEqual({ value: [] });
    expect(await raw("SELECT core.record_path_result_part($1,$2,$3::jsonb,$4) AS outcome",
      [runId, settledPartOf("b1"), JSON.stringify(sealed.envelope), sealed.attestation])).toEqual({ outcome: "RECORDED" });
    expect(reportEndGamePartOf("C4000000-0000-4000-8000-000000000004")).toBe("report:c4000000-0000-4000-8000-000000000004");
    expect((await sqlError(() => database.pool.query("DELETE FROM core.path_result_part WHERE run_id = $1", [runId]))).code).toBe("55000");
    expect((await sqlError(() => database.pool.query("UPDATE core.path_result_part SET run_id = run_id WHERE run_id = $1", [runId]))).code).toBe("55000");
    expect((await sqlError(() => database.pool.query("TRUNCATE core.path_result_part CASCADE"))).code).toBe("55000");
    expect((await sqlError(() => runner.query("SELECT * FROM core.path_result_part"))).code).toBe("42501");
    const runnerLogin = decodeURIComponent(new URL(logins!.url("RUNNER_DATABASE_URL")).username);
    const held = (await database.pool.query<{ role: string; target: string; held: boolean; runtime: boolean }>(`
      WITH roles AS (SELECT rolname FROM pg_roles WHERE NOT rolsuper AND rolname !~ '^pg_'
        AND rolname <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'core.path_result_part'::regclass))
      SELECT roles.rolname AS role, f.name AS target, has_function_privilege(roles.rolname, f.name, 'EXECUTE') AS held,
        pg_has_role(roles.rolname, 'debateai_runtime', 'USAGE') AS runtime
      FROM roles CROSS JOIN unnest(ARRAY['core.record_path_result_part(uuid,text,jsonb,bytea)','core.read_path_result_parts(uuid,text)',
        'core.read_end_game_turn(uuid)','core.run_has_end_game(uuid)']) AS f(name)
      UNION ALL
      SELECT roles.rolname, g.name, has_function_privilege(roles.rolname, g.name, 'EXECUTE'), false
      FROM roles CROSS JOIN unnest(ARRAY['core.enforce_content_ciphertext_path_result_part()','core.enforce_content_attestation_v2_path_result_part()']) AS g(name)
      UNION ALL
      SELECT roles.rolname, 'core.path_result_part', has_table_privilege(roles.rolname, 'core.path_result_part', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'), false
      FROM roles`)).rows;
    expect(held.filter((row) => row.role === runnerLogin && row.runtime && row.held)).toHaveLength(4);
    for (const row of held) {
      expect(row.held, `${row.role} ${row.target}`).toBe(/^core\.(re|run_)/u.test(row.target) && row.runtime);
    }
  });
});
