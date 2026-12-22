// tests/integration/same-company-review-0275.test.ts
// Migration 0275 on real PostgreSQL: who may review a point (ledger.reject_same_maker_node_review_v2, which the trigger before every new row
// of ledger.node_review calls). A review by the author's own company is taken only inside a debate whose own receipt says one company;
// everything else gets the answer of 0019's function, which still stands in the database, uncalled, and which this file asks again.
//  - the receipt: exactly `one_company: true`, in the run the review belongs to; false, text, another place, no run row, a hidden run row: refused;
//  - the texts: another record than the author's, both of that run; a missing maker on either side: refused;
//  - another company's review: taken in both kinds of debate, as before; one review per point, never changed or deleted;
//  - the receipt cannot be made to say one company afterwards: no change of core.run passes, and no login may insert a run row itself.
// Reviews are written on the production runner login, the one that writes them on the server. Every value is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PoolClient } from "pg";
import { parseCostEnvelopeBasis, receiptIsOneCompany } from "@debateai/budget";
import { migrate, RunRepository, type Pool } from "@debateai/db";
import { GraphRepository } from "@debateai/graph";
import { LedgerRepository } from "@debateai/ledger";
import { computeStructuralCeilingBasis, debateShapePolicyStartValues, resolveDebateShapeV2 } from "@debateai/register";
import { fixtureDiscoveredPanel } from "../support/discoveredPanel.js";
import { provisionRlsLogins, shareContentCipher, type RlsLogins, type RlsProductionLogins } from "../support/rls-logins.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { recordNodeReviewAlone } from "../support/unsafeReviewWrites.js";

const timeout = 240_000;
const RUNNER_LOGIN = "debateai_prod_runner_runtime";
const FORBIDDEN = "P0001:PRODUCER_GRADING_FORBIDDEN";
const LINEAGE = "P0001:NODE_REVIEW_AUTHOR_LINEAGE_MISMATCH";
const TAKEN = "taken";
const DRIFT = "55000:SAME_COMPANY_REVIEW_0275_DRIFT";
/** The function the trigger calls, and 0019's, which stays uncalled. */
const GUARD = "ledger.reject_same_maker_node_review_v2()";
const EARLIER = "ledger.reject_same_maker_node_review()";
const stepSql = (): Promise<string> => readFile(new URL("../../migrations/0275_same_company_review.sql", import.meta.url), "utf8");
/** The two receipts most cases use: only the member matters to the trigger. */
const ONE = { one_company: true } as const;
const SEVERAL = {} as const;

let database: TestDatabase;
let logins: RlsLogins;
let production: RlsProductionLogins;
let owner: StoryEncryptedOwner;
/** The production runner login's pool, with the content cipher of the encrypted owner. */
let runner: Pool;
/** The API's content-provision login's pool, the one admission writes a run through. */
let provision: Pool;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  // Again over the applied chain: every step's postcondition is compared, this one's too.
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  logins = await provisionRlsLogins(database);
  production = await logins.production();
  provision = logins.loginPool("CONTENT_PROVISION_DATABASE_URL");
  runner = shareContentCipher(database.pool, production.loginPool("runner-runtime"));
}, 600_000);

afterAll(async () => {
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

/** A run row with `receipt` as its envelope basis, written as the superuser. */
async function runWith(receipt: unknown): Promise<string> {
  const label = randomUUID();
  return (await database.pool.query<{ run_id: string }>(`
    INSERT INTO core.run (question_line, asker_id, session_id, caller_scope, as_of, asker_risk_tier, risk_tier, tier_source,
      tier_provenance_ref, composition_budget_tier, depth_params, agent_count, discovered_panel, stranger_sample_rate, envelope_basis,
      register_version, battery_version, created_at_seq)
    VALUES ($1, $2, $3, 'ASKER', now(), 'casual', 'casual', 'ASKER', 'asker:test', 'low', '{}', 1, $4::jsonb, 1, $5::jsonb, 1, 'test',
      ledger.allocate_sequence()) RETURNING run_id`,
  [`question ${label}`, `asker:${label}`, `session:${label}`, JSON.stringify(fixtureDiscoveredPanel(1)), JSON.stringify(receipt)])).rows[0]!.run_id;
}

/** One AI reply of `runId` by `maker`, through the product's writer. */
async function text(runId: string, maker: string): Promise<string> {
  const artifactId = randomUUID();
  await new LedgerRepository(database.pool).appendRawArtifact({
    artifactId, attemptId: randomUUID(), runId, providerRef: `provider:${maker}`, provider: "test-layer", model: `model:${maker}`, maker,
    modelVersion: `model:${maker}`, rawText: "{}", metadata: {}, parseStatus: "PARSED",
    inputHash: "a".repeat(64), contractHash: "b".repeat(64), contentHash: "c".repeat(64)
  });
  return artifactId;
}

type Point = Readonly<{ runId: string; nodeId: string; authorRef: string }>;
/** A point of `runId`, its text written by house-a. */
async function point(runId: string, authorRef?: string): Promise<Point> {
  const provenanceRef = authorRef ?? await text(runId, "house-a");
  const nodeId = await new GraphRepository(database.pool).withGraphWrite(runId, (writer) => writer.addNode({
    runId, claimType: "unknown", generationStatus: "complete", pathStatus: "active", explorationDecision: "continue",
    wayOfKnowing: "REASONING", locator: null, valueLaden: false, statementText: "The running costs are left out.",
    parentNodeId: null, childKind: null, siblingOrdinal: 0, provenanceRef
  }));
  return { runId, nodeId, authorRef: provenanceRef };
}

type Review = Readonly<{ runId: string; nodeId: string; authorRef: string; reviewRef: string }>;
const INSERT = `INSERT INTO ledger.node_review (node_review_id, run_id, node_id, author_raw_artifact_ref, review_raw_artifact_ref, outcome,
  reasons, at_seq) VALUES ($1, $2, $3, $4, $5, 'agree', '["made up"]', ledger.allocate_sequence())`;

/** The error as "code:first words", or "taken". */
async function outcomeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return TAKEN;
  } catch (error) {
    const { code, message } = error as { code?: string; message: string };
    return `${code ?? "none"}:${message.split(":")[0]}`;
  }
}
/** What a review gets on `client`, inside its transaction, which stays usable and keeps nothing. */
async function answerOn(client: PoolClient, review: Review): Promise<string> {
  await client.query("SAVEPOINT review");
  const outcome = await outcomeOf(client.query(INSERT, [randomUUID(), review.runId, review.nodeId, review.authorRef, review.reviewRef]));
  await client.query("ROLLBACK TO SAVEPOINT review");
  return outcome;
}
async function rolledBack<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    return await work(client);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}
/** What a review gets on the runner's login; nothing is kept. */
const answer = (review: Review): Promise<string> => rolledBack(runner, (client) => answerOn(client, review));

/** Rows written with their triggers and foreign keys set aside: states the tables' own checks do not let anyone reach. */
async function unchecked(statements: readonly (readonly [string, readonly unknown[]])[]): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } finally {
    seed.release();
  }
}
/** `row` of `table` written again with `changes`, unchecked. */
const copied = (table: string, key: string, id: string, changes: Readonly<Record<string, unknown>>): readonly [string, readonly unknown[]] =>
  [`INSERT INTO ${table} SELECT (jsonb_populate_record(NULL::${table}, to_jsonb(r) || $2::jsonb)).* FROM ${table} r WHERE r.${key} = $1`, [id, JSON.stringify(changes)]];
const nextSequence = async (): Promise<number> =>
  Number((await database.pool.query<{ seq: string }>("SELECT ledger.allocate_sequence()::text AS seq")).rows[0]!.seq);

const POLICY = debateShapePolicyStartValues();
const TERMS = Object.freeze({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1,
  maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5,
  reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3 });
const ASKED = { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard", paths: 3, pathsSource: "MENU" } as const;
/** The receipt admission mints for a path debate of one company, or of four. */
const minted = (oneCompany: boolean) => oneCompany
  ? computeStructuralCeilingBasis({ ...TERMS, panelSize: 1, depth: 1, shapeV2: resolveDebateShapeV2(POLICY, "plus", ASKED, 1, true), oneCompany: true })
  : computeStructuralCeilingBasis({ ...TERMS, panelSize: 4, depth: 1, shapeV2: resolveDebateShapeV2(POLICY, "plus", ASKED, 4) });
/** The encrypted owner's debate, started as the API starts one, on its content-provision login, with the receipt admission mints. */
const admitted = (oneCompany: boolean): Promise<string> => new RunRepository(database.pool, provision).startRun({
  questionLine: "Should our town build a tram?", principal: { kind: "server", userId: owner.userId, ownerRef: owner.ownerRef },
  sessionId: owner.sessionId, callerScope: "ASKER", asOf: new Date(), askerRiskTier: "casual", effectiveRiskTier: "casual", tierSource: "ASKER",
  tierProvenanceRef: "asker:test", compositionBudgetTier: "low", depthParams: { depth: 1 }, discoveredPanel: fixtureDiscoveredPanel(oneCompany ? 1 : 4),
  strangerSampleRate: 0, envelopeBasis: minted(oneCompany), registerVersion: 1, batteryVersion: "test", askContract: {}, batteryRows: []
} as Parameters<RunRepository["startRun"]>[0]);

describe("0275 a one-company debate's points checked by the same company", () => {
  it("with the receipts admission mints, the product's review writer: the same company is taken in the one-company debate and refused in the other", async () => {
    for (const oneCompany of [true, false]) {
      const runId = await admitted(oneCompany);
      const stored = (await database.pool.query<{ envelope_basis: unknown }>("SELECT envelope_basis FROM core.run WHERE run_id = $1", [runId])).rows[0]!.envelope_basis;
      expect(receiptIsOneCompany(parseCostEnvelopeBasis(stored).wire)).toBe(oneCompany);
      const same = await point(runId);
      const reviewed = (of: Point, maker: string) => text(runId, maker).then((reviewRawArtifactRef) => recordNodeReviewAlone(runner, {
        runId, nodeId: of.nodeId, authorRawArtifactRef: of.authorRef, reviewRawArtifactRef, outcome: "agree", reasons: ["It holds."] }));
      expect(await outcomeOf(reviewed(same, "house-a")), String(oneCompany)).toBe(oneCompany ? TAKEN : FORBIDDEN);
      // Another company's review is taken in both.
      expect(await outcomeOf(reviewed(await point(runId), "house-b")), String(oneCompany)).toBe(TAKEN);
    }
  }, timeout);

  it("only the member `one_company`, at the receipt's top, with exactly the JSON value true, opens it", async () => {
    const answers: [string, string][] = [];
    for (const receipt of [ONE, { kind: "COMPUTED_STRUCTURAL_CEILING", one_company: true },
      SEVERAL, { one_company: false }, { one_company: "true" }, { one_company: "TRUE" }, { one_company: 1 }, { one_company: null },
      { one_company: [true] }, { one_company: { one_company: true } }, { shape: { one_company: true } }, { ONE_COMPANY: true }, { "one_company ": true },
      ["one_company"], [{ one_company: true }], "one_company", "{\"one_company\":true}", true, 1]) {
      const runId = await runWith(receipt);
      const of = await point(runId);
      answers.push([JSON.stringify(receipt), await answer({ ...of, reviewRef: await text(runId, "house-a") })]);
      // Another company's review never depends on the receipt.
      expect(await answer({ ...of, reviewRef: await text(runId, "house-b") }), JSON.stringify(receipt)).toBe(TAKEN);
    }
    expect(answers.filter(([, got]) => got === TAKEN).map(([receipt]) => receipt)).toEqual([
      "{\"one_company\":true}", "{\"kind\":\"COMPUTED_STRUCTURAL_CEILING\",\"one_company\":true}"]);
    expect(answers.filter(([, got]) => got !== TAKEN).map(([, got]) => got)).toEqual(Array.from({ length: 17 }, () => FORBIDDEN));
  }, timeout);

  it("no run row, or one the writer may not see, is a refusal", async () => {
    // A point and its texts under a run id with no run row: no table lets this be written, so it is seeded unchecked.
    const seen = await point(await runWith(ONE));
    const review = await text(seen.runId, "house-a");
    const ghost = { runId: randomUUID(), nodeId: randomUUID(), authorRef: randomUUID(), reviewRef: randomUUID() };
    await unchecked([
      copied("ledger.raw_artifact", "raw_artifact_id", seen.authorRef, { raw_artifact_id: ghost.authorRef, run_id: ghost.runId, at_seq: await nextSequence() }),
      copied("ledger.raw_artifact", "raw_artifact_id", review, { raw_artifact_id: ghost.reviewRef, run_id: ghost.runId, at_seq: await nextSequence() }),
      copied("core.node", "node_id", seen.nodeId, { node_id: ghost.nodeId, run_id: ghost.runId, provenance_ref: ghost.authorRef, created_at_seq: await nextSequence() })
    ]);
    // The content guard on the same table refuses it first; with that one set aside, this function refuses it too.
    expect(await rolledBack(database.pool, (client) => answerOn(client, ghost))).toBe("23503:CONTENT_ATTESTATION_RUN_UNRESOLVED");
    expect(await rolledBack(database.pool, async (client) => {
      await client.query("ALTER TABLE ledger.node_review DISABLE TRIGGER aaa_enforce_content_attestation_v2");
      return answerOn(client, ghost);
    })).toBe(FORBIDDEN);

    // The runner's login, with the run row alone hidden from it by row security: the same review it may write when it sees the row.
    const same = { ...seen, reviewRef: review };
    const asRunner = (hidden: boolean) => rolledBack(database.pool, async (client) => {
      if (hidden) await client.query("ALTER POLICY rls_all_accounts ON core.run USING (false)");
      await client.query(`SET LOCAL ROLE ${RUNNER_LOGIN}`);
      const rows = async (table: string, column: string, id: string) => (await client.query(`SELECT 1 FROM ${table} WHERE ${column} = $1`, [id])).rowCount;
      return [await rows("core.run", "run_id", seen.runId), await rows("core.node", "node_id", seen.nodeId),
        await rows("ledger.raw_artifact", "raw_artifact_id", review), await answerOn(client, same)];
    });
    expect(await asRunner(false)).toEqual([1, 1, 1, TAKEN]);
    expect(await asRunner(true)).toEqual([0, 1, 1, FORBIDDEN]);
  }, timeout);

  it("in a one-company debate: a text never reviews itself, both texts are of that debate, and a missing maker is refused on either side", async () => {
    const runId = await runWith(ONE);
    const of = await point(runId);
    expect(await answer({ ...of, reviewRef: await text(runId, "house-a") })).toBe(TAKEN);
    expect(await answer({ ...of, reviewRef: of.authorRef })).toBe(FORBIDDEN);
    // The review's text of another debate, itself a one-company one or not; and one that belongs to no debate.
    for (const elsewhere of [ONE, SEVERAL]) {
      expect(await answer({ ...of, reviewRef: await text(await runWith(elsewhere), "house-a") }), JSON.stringify(elsewhere)).toBe(FORBIDDEN);
    }
    const unbound = randomUUID();
    await unchecked([copied("ledger.raw_artifact", "raw_artifact_id", of.authorRef, { raw_artifact_id: unbound, run_id: null, at_seq: await nextSequence() })]);
    expect(await answer({ ...of, reviewRef: unbound })).toBe(FORBIDDEN);
    // The author's text of another debate, reviewed by a text of this one.
    const borrowed = await point(runId, await text(await runWith(ONE), "house-a"));
    expect(await answer({ ...borrowed, reviewRef: await text(runId, "house-a") })).toBe(FORBIDDEN);
    // The review named under another debate than the point's: the first check, before any maker is read.
    const other = await runWith(ONE);
    expect(await answer({ ...of, runId: other, reviewRef: await text(other, "house-a") })).toBe(LINEAGE);
    // A maker is missing when its text is not there (the column itself takes no empty value).
    expect(await answer({ ...of, reviewRef: randomUUID() })).toBe(FORBIDDEN);
    const authorless = { runId, nodeId: randomUUID(), authorRef: randomUUID() };
    await unchecked([copied("core.node", "node_id", of.nodeId, { node_id: authorless.nodeId, provenance_ref: authorless.authorRef, created_at_seq: await nextSequence() })]);
    expect(await answer({ ...authorless, reviewRef: await text(runId, "house-a") })).toBe(FORBIDDEN);
    expect(await answer({ ...authorless, reviewRef: randomUUID() })).toBe(FORBIDDEN);
  }, timeout);

  it("a debate of several companies gets 0019's answer for every review, and so does another company's review in a one-company debate", async () => {
    // 0019's own trigger, on its own function as the step left it.
    const source = await readFile(new URL("../../migrations/0019_xrev01_node_review.sql", import.meta.url), "utf8");
    const start = source.indexOf("DROP TRIGGER IF EXISTS reject_same_maker_node_review ON ledger.node_review;");
    const end = "EXECUTE FUNCTION ledger.reject_same_maker_node_review();";
    const before = source.slice(start, source.indexOf(end, start) + end.length);
    const cases: (readonly [string, Review, string])[] = [];
    for (const [kind, receipt] of [["several", SEVERAL], ["one", ONE]] as const) {
      const runId = await runWith(receipt);
      const of = await point(runId);
      const otherRun = await runWith(SEVERAL);
      cases.push([`${kind}: another company`, { ...of, reviewRef: await text(runId, "house-b") }, TAKEN],
        // Taken before and after: the rule about the texts' debate is asked of a same-company review only.
        [`${kind}: another company, its text of another debate`, { ...of, reviewRef: await text(otherRun, "house-b") }, TAKEN],
        [`${kind}: its own text`, { ...of, reviewRef: of.authorRef }, FORBIDDEN],
        [`${kind}: no such text`, { ...of, reviewRef: randomUUID() }, FORBIDDEN],
        [`${kind}: another debate's point`, { ...of, runId: otherRun, reviewRef: await text(otherRun, "house-b") }, LINEAGE],
        [`${kind}: another text as the author's`, { ...of, authorRef: await text(runId, "house-a"), reviewRef: await text(runId, "house-b") }, LINEAGE]);
      if (kind === "several") {
        cases.push(["several: the same company", { ...of, reviewRef: await text(runId, "house-a") }, FORBIDDEN],
          ["several: the same company, its text of a one-company debate", { ...of, reviewRef: await text(await runWith(ONE), "house-a") }, FORBIDDEN]);
      }
    }
    const answers = (setUp?: string) => rolledBack(database.pool, async (client) => {
      if (setUp !== undefined) await client.query(setUp);
      const got: [string, string][] = [];
      for (const [name, review] of cases) got.push([name, await answerOn(client, review)]);
      return got;
    });
    expect(await answers()).toEqual(cases.map(([name, , expected]) => [name, expected]));
    expect(await answers(before)).toEqual(await answers());
    // The comparison above really asked 0019's function: it refuses the one review the new one takes.
    const runId = await runWith(ONE);
    const of = await point(runId);
    const sameCompany = { ...of, reviewRef: await text(runId, "house-a") };
    expect(await answer(sameCompany)).toBe(TAKEN);
    expect(await rolledBack(database.pool, async (client) => { await client.query(before); return answerOn(client, sameCompany); })).toBe(FORBIDDEN);
  }, timeout);

  it("still takes one review per point, and no change, deletion or emptying of the table", async () => {
    const runId = await runWith(ONE);
    const of = await point(runId);
    await runner.query(INSERT, [randomUUID(), runId, of.nodeId, of.authorRef, await text(runId, "house-a")]);
    for (const maker of ["house-a", "house-b"]) expect(await answer({ ...of, reviewRef: await text(runId, maker) }), maker).toMatch(/^23505:/u);
    for (const sql of ["UPDATE ledger.node_review SET outcome = 'dispute' WHERE run_id = $1", "DELETE FROM ledger.node_review WHERE run_id = $1"]) {
      expect(await outcomeOf(runner.query(sql, [runId])), sql).toMatch(/^42501:/u);
      expect(await outcomeOf(database.pool.query(sql, [runId])), sql).toMatch(/^55000:append-only or immutable table node_review rejects/u);
    }
    expect(await outcomeOf(database.pool.query("TRUNCATE ledger.node_review CASCADE"))).toBe("55000:TRUNCATE_REJECTED");
    expect((await database.pool.query<{ outcome: string }>("SELECT outcome FROM ledger.node_review WHERE run_id = $1", [runId])).rows).toEqual([{ outcome: "agree" }]);
  }, timeout);

  it("a receipt never changes afterwards: every update or deletion of the run row is refused, the tables' owner and 0177's flag included", async () => {
    const runId = await runWith(SEVERAL);
    const of = await point(runId);
    const review = { ...of, reviewRef: await text(runId, "house-a") };
    const forged = "jsonb_set(envelope_basis, '{one_company}', 'true')";
    const attempts: readonly (readonly [string, string])[] = [
      [`UPDATE core.run SET envelope_basis = ${forged} WHERE run_id = $1`, "UPDATE"],
      [`UPDATE core.run SET asker_id = 'owner:${randomUUID()}', envelope_basis = ${forged} WHERE run_id = $1`, "UPDATE"],
      [`INSERT INTO core.run SELECT * FROM core.run WHERE run_id = $1 ON CONFLICT (run_id) DO UPDATE SET envelope_basis = '{"one_company":true}'`, "UPDATE"],
      ["DELETE FROM core.run WHERE run_id = $1", "DELETE"]
    ];
    for (const flag of [false, true]) {
      for (const [sql, operation] of attempts) {
        const got = await rolledBack(database.pool, async (client) => {
          if (flag) await client.query("SET LOCAL debateai.erased_owner_unlink = 'on'");
          return outcomeOf(client.query(sql, [runId]));
        });
        expect(got, `${String(flag)} ${sql}`).toBe(flag && operation === "UPDATE" ? "55000:ERASED_OWNER_ONLY"
          : `55000:append-only or immutable table run rejects ${operation}`);
      }
    }
    expect(await outcomeOf(database.pool.query("TRUNCATE core.run CASCADE"))).toBe("55000:TRUNCATE_REJECTED");
    expect((await database.pool.query("SELECT envelope_basis FROM core.run WHERE run_id = $1", [runId])).rows).toEqual([{ envelope_basis: {} }]);
    expect(await answer(review)).toBe(FORBIDDEN);
  }, timeout);

  it("no login may write a run row itself; only admission's function does, only the content-provision role may call it, and only for a run being admitted", async () => {
    // Every role that is not a superuser, the dev and production logins included, holds no way to write or replace the row or its guards.
    const roles = (await database.pool.query<{ rolname: string }>("SELECT rolname FROM pg_roles WHERE NOT rolsuper AND rolname NOT LIKE 'pg\\_%' ORDER BY rolname")).rows
      .map((row) => row.rolname);
    for (const expected of ["debateai_runtime", "debateai_content_provision", RUNNER_LOGIN, "debateai_prod_api_runtime", "debateai_dev_runtime"]) expect(roles).toContain(expected);
    const able = (await database.pool.query<{ rolname: string; may: string }>(`
      SELECT rolname, may FROM unnest($1::text[]) AS rolname, unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER']) AS may
      WHERE has_table_privilege(rolname, 'core.run', may)
        OR (may IN ('INSERT','UPDATE') AND has_any_column_privilege(rolname, 'core.run', may))
      UNION ALL SELECT rolname, 'OWNER' FROM unnest($1::text[]) AS rolname, pg_class AS c WHERE c.oid = 'core.run'::regclass AND pg_has_role(rolname, c.relowner, 'MEMBER')`,
    [roles])).rows;
    expect(able).toEqual([]);

    // The functions that write the table with their owner's rights: one inserts, one replaces an erased account's reference.
    const writers = async (verb: string) => (await database.pool.query<{ signature: string }>(`
      SELECT p.oid::regprocedure::text AS signature FROM pg_proc AS p WHERE p.prokind IN ('f', 'p') AND p.prosrc ~* $1 ORDER BY 1`, [`\\m${verb}\\s+core\\.run\\M`])).rows
      .map((row) => row.signature);
    expect(await writers("INSERT\\s+INTO")).toEqual(["core.create_encrypted_run(jsonb,uuid,uuid,jsonb)"]);
    expect(await writers("UPDATE")).toEqual(["identity.unlink_erased_owner_runs()"]);
    const ADMIT = "core.create_encrypted_run(jsonb,uuid,uuid,jsonb)";
    const callers = (await database.pool.query<{ rolname: string }>(`
      SELECT rolname FROM unnest($1::text[]) AS rolname WHERE has_function_privilege(rolname, $2, 'EXECUTE')
        AND NOT pg_has_role(rolname, 'debateai_content_provision', 'MEMBER')`, [roles, ADMIT])).rows;
    expect(callers).toEqual([]);
    expect((await database.pool.query("SELECT has_function_privilege('public', $1, 'EXECUTE') AS open", [ADMIT])).rows).toEqual([{ open: false }]);

    // The runner's and the API's own logins try it, with a receipt that says one company.
    const several = await runWith(SEVERAL);
    const copy = `INSERT INTO core.run (run_id, question_line, asker_id, session_id, caller_scope, as_of, asker_risk_tier, risk_tier, tier_source, tier_provenance_ref,
      composition_budget_tier, depth_params, agent_count, discovered_panel, stranger_sample_rate, envelope_basis, register_version, battery_version, created_at_seq)
      VALUES ($1, 'q', 'asker:x', 's', 'ASKER', now(), 'casual', 'casual', 'ASKER', 'x', 'low', '{}', 1, '[]', 1, '{"one_company":true}', 1, 'x', 999999999)`;
    for (const pool of [runner, production.loginPool("api-runtime"), production.loginPool("api-system"), provision]) {
      expect(await outcomeOf(pool.query(copy, [randomUUID()]))).toMatch(/^42501:permission denied/u);
      expect(await outcomeOf(pool.query("UPDATE core.run SET envelope_basis = '{\"one_company\":true}' WHERE run_id = $1", [several]))).toMatch(/^42501:permission denied/u);
    }

    // Admission's own function, called by its own role: nothing for a run nobody is admitting, and nothing over a run that exists.
    const existing = await admitted(false);
    for (const runId of [randomUUID(), existing]) {
      const row = { runId, questionLine: "⟦DEBATEAI:CIPHERTEXT:V1⟧", askerId: `owner:${owner.ownerRef}`, executionRef: randomUUID(), callerScope: "ASKER",
        asOf: new Date().toISOString(), askerRiskTier: "casual", riskTier: "casual", tierSource: "ASKER", tierProvenanceRef: "asker:test", compositionBudgetTier: "low",
        planTier: null, depthParams: { depth: 1 }, discoveredPanel: fixtureDiscoveredPanel(1), strangerSampleRate: 0, envelopeBasis: ONE, registerVersion: 1,
        batteryVersion: "test", askContract: { ciphertext: true, v: 1 }, contentCiphertext: {}, contentAttestation: randomBytes(32).toString("base64"),
        contentAttestationSecret: randomBytes(32).toString("base64") };
      expect((await provision.query("SELECT core.create_encrypted_run($1::jsonb, $2, $3, '[]'::jsonb) AS created", [JSON.stringify(row), owner.userId, owner.ownerRef])).rows)
        .toEqual([{ created: false }]);
    }
    expect((await database.pool.query("SELECT envelope_basis ? 'one_company' AS one FROM core.run WHERE run_id = $1", [existing])).rows).toEqual([{ one: false }]);
  }, timeout);

  it("has the writer's rights, 0056's path and no caller, leaves 0019's function as it was and uncalled, and applies a second time over itself", async () => {
    const shape = async (signature: string) => (await database.pool.query(`
      SELECT p.prosecdef, p.proconfig, p.provolatile, pg_get_userbyid(p.proowner) AS owner, md5(pg_get_functiondef(p.oid)) AS body, p.proacl::text AS acl
      FROM pg_proc AS p WHERE p.oid = to_regprocedure($1)`, [signature])).rows[0] as Record<string, unknown>;
    const triggers = async () => (await database.pool.query<{ name: string; fn: string; on: string }>(`
      SELECT t.tgname AS name, t.tgfoid::regprocedure::text AS fn, t.tgenabled AS on FROM pg_trigger AS t
      WHERE t.tgname = 'reject_same_maker_node_review' OR t.tgfoid::regproc::text LIKE 'ledger.reject_same_maker_node_review%'`)).rows;
    const first = await shape(GUARD);
    const earlier = await shape(EARLIER);
    for (const one of [first, earlier]) expect(one).toMatchObject({ prosecdef: false, proconfig: ["search_path=pg_catalog, pg_temp"], provolatile: "v" });
    // Same owner and grants as 0019's: nobody's but the owner's.
    expect([first.owner, first.acl]).toEqual([earlier.owner, earlier.acl]);
    expect(await triggers()).toEqual([{ name: "reject_same_maker_node_review", fn: GUARD, on: "O" }]);
    await database.pool.query(await stepSql());
    expect(await shape(GUARD)).toEqual(first);
    expect(await shape(EARLIER)).toEqual(earlier);
    expect(await triggers()).toEqual([{ name: "reject_same_maker_node_review", fn: GUARD, on: "O" }]);
  }, timeout);

  it("refuses to apply when what it promises does not hold: its trigger, either function's rights, path or grants, or 0019's function", async () => {
    const step = await stepSql();
    const tries = (setUp: string | undefined, sql: string) => rolledBack(database.pool, async (client) => {
      if (setUp !== undefined) await client.query(setUp);
      return outcomeOf(client.query(sql));
    });
    expect(await tries(undefined, step)).toBe(TAKEN);
    // A trigger lost or switched off is put back by the step itself.
    for (const lost of ["ALTER TABLE ledger.node_review DISABLE TRIGGER reject_same_maker_node_review", "DROP TRIGGER reject_same_maker_node_review ON ledger.node_review"]) {
      expect(await tries(lost, step), lost).toBe(TAKEN);
    }
    for (const broken of [`GRANT EXECUTE ON FUNCTION ${GUARD} TO debateai_runtime`, `GRANT EXECUTE ON FUNCTION ${EARLIER} TO debateai_runtime`,
      `ALTER FUNCTION ${EARLIER} RESET search_path`, `ALTER FUNCTION ${EARLIER} SECURITY DEFINER`, `DROP FUNCTION ${EARLIER}`,
      `CREATE OR REPLACE FUNCTION ${EARLIER} RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$ BEGIN RETURN NEW; END; $$`,
      `CREATE TRIGGER left_over BEFORE INSERT ON ledger.node_review FOR EACH ROW EXECUTE FUNCTION ${EARLIER}`]) {
      expect(await tries(broken, step), broken).toBe(DRIFT);
    }
    // The step itself written wrongly.
    for (const [right, wrong] of [
      [`EXECUTE FUNCTION ${GUARD};`, `WHEN (NEW.outcome = 'agree') EXECUTE FUNCTION ${GUARD};`], [`EXECUTE FUNCTION ${GUARD};`, `EXECUTE FUNCTION ${EARLIER};`],
      ["\nBEFORE INSERT ON ledger.node_review", "\nAFTER INSERT ON ledger.node_review"], [`REVOKE ALL ON FUNCTION ${GUARD} FROM PUBLIC;`, `GRANT ALL ON FUNCTION ${GUARD} TO PUBLIC;`],
      ["LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS", "LANGUAGE plpgsql AS"], ["LANGUAGE plpgsql SET", "LANGUAGE plpgsql SECURITY DEFINER SET"]
    ] as const) {
      expect(step.split(right), right).toHaveLength(2);
      expect(await tries(undefined, step.replace(right, wrong)), wrong).toBe(DRIFT);
    }
  }, timeout);
});
