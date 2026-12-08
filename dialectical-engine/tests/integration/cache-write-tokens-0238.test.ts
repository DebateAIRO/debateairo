import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LedgerRepository, type AppendRawArtifactInput } from "@debateai/ledger";
import { RunRepository, migrate } from "../../packages/db/src/index.js";
import { fixtureDiscoveredPanel, fixtureStructuralCeiling } from "../support/discoveredPanel.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * Migration 0238: what a call wrote to the vendor's prompt cache, on ledger.raw_artifact. The ledger writes the whole write and its
 * one-hour part, and makes them fit (a broken count, a part above the whole or without it written as not reported), so a billed
 * reply is never lost to the CHECKs; the CHECKs themselves refuse a negative count, a part above the whole and a part without it
 * written past the ledger; a row written without the columns (the release before) holds NULL in both; and the step applies a
 * second time over itself. The read of one debate's calls that shows the count is tested with 0236's
 * (tests/integration/debate-ai-calls-0236.test.ts). Counts are made up. Run alone.
 */
let database: TestDatabase;
beforeAll(async () => { database = await startTestDatabase(); await migrate(database.pool); }, 600_000);
afterAll(async () => { await database?.stop(); });

async function run(): Promise<string> {
  return new RunRepository(database.pool).startRun({
    questionLine: "Are the cache writes kept?", principal: { kind: "legacy", legacyAskerId: `test:${randomUUID()}` },
    sessionId: randomUUID(), callerScope: "ASKER", asOf: new Date(), askerRiskTier: "casual", effectiveRiskTier: "casual",
    tierSource: "ASKER", tierProvenanceRef: "asker:test", compositionBudgetTier: "low", depthParams: { depth: 1 },
    discoveredPanel: fixtureDiscoveredPanel(1), strangerSampleRate: 0, envelopeBasis: fixtureStructuralCeiling(4), registerVersion: 1,
    batteryVersion: "test", askContract: {}, batteryRows: []
  });
}
const artifact = (runId: string, extra: Partial<AppendRawArtifactInput>): AppendRawArtifactInput => ({
  artifactId: randomUUID(), attemptId: randomUUID(), runId, providerRef: "provider:cache", provider: "openai-compatible-http",
  model: "model:cache", maker: "maker:cache", modelVersion: "v1", rawText: "{\"satisfied\": true}", metadata: {},
  parseStatus: "PARSED" as const, parseError: null, inputHash: "4".repeat(64), contractHash: "5".repeat(64),
  contentHash: "6".repeat(64), cachedInputTokens: 4_400, ...extra
});
type Written = Readonly<{ cache_write_tokens: number | null; cache_write_1h_tokens: number | null }>;
const columns = async (ids: readonly string[]): Promise<Written[]> => (await database.pool.query(
  "SELECT cache_write_tokens, cache_write_1h_tokens FROM ledger.raw_artifact WHERE raw_artifact_id = ANY($1::uuid[]) ORDER BY at_seq", [ids])).rows as Written[];
/** A copy of a row the ledger wrote, written past the ledger with the two columns given: only the CHECKs stand in the way. */
let offset = 1_000_000;
const copied = async (id: string, total: number | null, oneHour: number | null) => {
  offset += 1;
  return database.pool.query(
    `INSERT INTO ledger.raw_artifact (raw_artifact_id, attempt_id, run_id, provider_ref, provider, model_id, maker, model_version, raw_text,
       metadata_json, parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq, input_hash_version, content_hash_version,
       cache_write_tokens, cache_write_1h_tokens)
     SELECT gen_random_uuid(), gen_random_uuid(), run_id, provider_ref, provider, model_id, maker, model_version, raw_text, metadata_json,
       parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq + $4::bigint, input_hash_version, content_hash_version, $2, $3
     FROM ledger.raw_artifact WHERE raw_artifact_id = $1 RETURNING cache_write_tokens, cache_write_1h_tokens`, [id, total, oneHour, offset]);
};
/** Both columns and both CHECKs as the catalog holds them. */
const shape = async () => ({
  columns: (await database.pool.query(`
    SELECT a.attname name, format_type(a.atttypid,a.atttypmod) type, a.attnotnull not_null, a.atthasdef defaulted
    FROM pg_attribute a WHERE a.attrelid='ledger.raw_artifact'::regclass AND a.attname IN ('cache_write_tokens','cache_write_1h_tokens') AND NOT a.attisdropped
    ORDER BY a.attname`)).rows,
  constraints: (await database.pool.query(`
    SELECT k.conname name, k.convalidated validated, pg_get_constraintdef(k.oid) definition FROM pg_constraint k
    WHERE k.conrelid='ledger.raw_artifact'::regclass AND k.conname IN ('raw_artifact_cache_write_tokens_non_negative','raw_artifact_cache_write_1h_tokens_within_total')
    ORDER BY k.conname`)).rows
});

describe("migration 0238 — cache writes", () => {
  it("is two nullable integer columns with their CHECKs, not yet validated, and no default", async () => {
    const found = await shape();
    expect(found.columns).toEqual([
      { name: "cache_write_1h_tokens", type: "integer", not_null: false, defaulted: false },
      { name: "cache_write_tokens", type: "integer", not_null: false, defaulted: false }
    ]);
    expect(found.constraints.map((row) => [row.name, row.validated])).toEqual([
      ["raw_artifact_cache_write_1h_tokens_within_total", false], ["raw_artifact_cache_write_tokens_non_negative", false]]);
  });

  it("writes the whole write and its one-hour part as reported, 0 kept as 0, and null when none is given", async () => {
    const runId = await run();
    const ledger = new LedgerRepository(database.pool);
    const ids = [
      await ledger.appendRawArtifact(artifact(runId, { cacheWriteTokens: 1_100, cacheWriteOneHourTokens: 440 })),
      await ledger.appendRawArtifact(artifact(runId, { cacheWriteTokens: 2_200, cacheWriteOneHourTokens: 2_200 })),
      await ledger.appendRawArtifact(artifact(runId, { cacheWriteTokens: 3_300, cacheWriteOneHourTokens: null })),
      await ledger.appendRawArtifact(artifact(runId, { cacheWriteTokens: 0, cacheWriteOneHourTokens: 0 })),
      await ledger.appendRawArtifact(artifact(runId, {}))
    ];
    expect(await columns(ids)).toEqual([
      { cache_write_tokens: 1_100, cache_write_1h_tokens: 440 },
      { cache_write_tokens: 2_200, cache_write_1h_tokens: 2_200 },
      { cache_write_tokens: 3_300, cache_write_1h_tokens: null },
      { cache_write_tokens: 0, cache_write_1h_tokens: 0 },
      { cache_write_tokens: null, cache_write_1h_tokens: null }
    ]);
  });

  it("writes what does not fit as not reported, so the billed reply is always written: a broken count, a part above the whole or without it", async () => {
    const runId = await run();
    const ledger = new LedgerRepository(database.pool);
    const ids = [
      await ledger.appendRawArtifact(artifact(runId, { cacheWriteTokens: -1, cacheWriteOneHourTokens: null })),
      await ledger.appendRawArtifact(artifact(runId, { cacheWriteTokens: 1.5, cacheWriteOneHourTokens: 1 })),
      await ledger.appendRawArtifact(artifact(runId, { cacheWriteTokens: 2_147_483_648, cacheWriteOneHourTokens: null })),
      await ledger.appendRawArtifact(artifact(runId, { cacheWriteTokens: 440, cacheWriteOneHourTokens: 1_100 })),
      await ledger.appendRawArtifact(artifact(runId, { cacheWriteTokens: null, cacheWriteOneHourTokens: 440 })),
      await ledger.appendRawArtifact(artifact(runId, { cacheWriteTokens: 1_100, cacheWriteOneHourTokens: -1 }))
    ];
    expect(await columns(ids)).toEqual([
      { cache_write_tokens: null, cache_write_1h_tokens: null },
      { cache_write_tokens: null, cache_write_1h_tokens: null },
      { cache_write_tokens: null, cache_write_1h_tokens: null },
      { cache_write_tokens: 440, cache_write_1h_tokens: null },
      { cache_write_tokens: null, cache_write_1h_tokens: null },
      { cache_write_tokens: 1_100, cache_write_1h_tokens: null }
    ]);
  });

  it.each([
    ["a negative whole write", -1, null, "raw_artifact_cache_write_tokens_non_negative"],
    ["a negative one-hour part", 1_100, -1, "raw_artifact_cache_write_1h_tokens_within_total"],
    ["a one-hour part above the whole", 440, 1_100, "raw_artifact_cache_write_1h_tokens_within_total"],
    ["a one-hour part without the whole", null, 440, "raw_artifact_cache_write_1h_tokens_within_total"]
  ] as const)("refuses %s written past the ledger", async (_name, total, oneHour, check) => {
    const runId = await run();
    const id = await new LedgerRepository(database.pool).appendRawArtifact(artifact(runId, {}));
    await expect(copied(id, total, oneHour)).rejects.toThrow(check);
  });

  it("takes every shape the CHECKs admit written past the ledger: none, the whole alone, a part equal to it or below it, zero", async () => {
    const runId = await run();
    const id = await new LedgerRepository(database.pool).appendRawArtifact(artifact(runId, {}));
    for (const [total, oneHour] of [[null, null], [1_100, null], [1_100, 1_100], [1_100, 440], [0, 0], [2_147_483_647, 0]] as const) {
      expect((await copied(id, total, oneHour)).rows, `${String(total)} ${String(oneHour)}`).toEqual([{ cache_write_tokens: total, cache_write_1h_tokens: oneHour }]);
    }
  });

  it("a row written without naming the columns, as the release before writes it, holds NULL in both", async () => {
    const runId = await run();
    const id = await new LedgerRepository(database.pool).appendRawArtifact(artifact(runId, { cacheWriteTokens: 1_100, cacheWriteOneHourTokens: 440 }));
    const written = (await database.pool.query(
      `INSERT INTO ledger.raw_artifact (raw_artifact_id, attempt_id, run_id, provider_ref, provider, model_id, maker, model_version, raw_text,
         metadata_json, parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq, input_hash_version, content_hash_version)
       SELECT gen_random_uuid(), gen_random_uuid(), run_id, provider_ref, provider, model_id, maker, model_version, raw_text, metadata_json,
         parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq + 3000000, input_hash_version, content_hash_version
       FROM ledger.raw_artifact WHERE raw_artifact_id = $1 RETURNING cache_write_tokens, cache_write_1h_tokens`, [id])).rows;
    expect(written).toEqual([{ cache_write_tokens: null, cache_write_1h_tokens: null }]);
  });

  it("applies a second time over itself: the columns, the CHECKs and the rows stay as they were, and the new read still answers", async () => {
    const runId = await run();
    const id = await new LedgerRepository(database.pool).appendRawArtifact(artifact(runId, { cacheWriteTokens: 1_100, cacheWriteOneHourTokens: 440 }));
    const before = await shape();
    const functions = async () => (await database.pool.query(`
      SELECT p.oid::regprocedure::text signature, pg_get_userbyid(p.proowner) owner, p.proacl::text acl, md5(pg_get_functiondef(p.oid)) body
      FROM pg_proc p WHERE p.oid IN ('ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean)'::regprocedure,
        'staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean)'::regprocedure) ORDER BY 1`)).rows;
    const functionsBefore = await functions();
    expect(functionsBefore).toHaveLength(2);
    const sql = await readFile(new URL("../../migrations/0238_cache_write_tokens.sql", import.meta.url), "utf8");
    await database.pool.query(sql);
    expect(await shape()).toEqual(before);
    expect(await functions()).toEqual(functionsBefore);
    expect(await columns([id])).toEqual([{ cache_write_tokens: 1_100, cache_write_1h_tokens: 440 }]);
    // The run's own tree, read by the new read: its one call has no ledger row, so the tree lists none.
    const answer = (await database.pool.query("SELECT ledger.read_debate_ai_calls_v2($1::uuid,NULL,false,true) AS read", [runId])).rows[0]!.read as
      { root_run_id: string; calls: number; rows: unknown[] };
    expect(answer).toMatchObject({ root_run_id: runId, calls: 0, rows: [] });
  });
});
