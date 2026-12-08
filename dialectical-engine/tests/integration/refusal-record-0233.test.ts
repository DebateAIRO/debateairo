import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LedgerRepository, refusalIssuesOf, type AppendRawArtifactInput } from "@debateai/ledger";
import { RunRepository, migrate } from "../../packages/db/src/index.js";
import { fixtureDiscoveredPanel, fixtureStructuralCeiling } from "../support/discoveredPanel.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * Migration 0233: the refusal record on ledger.raw_artifact. The ledger writes what a refused reply broke (codes and paths of the
 * answer form's names, list positions and `?`), leaving out an entry that does not fit, so a billed reply is never lost to the
 * CHECK; the CHECK itself refuses every other shape written past the ledger; a row written without the column (the release
 * before) stays NULL. Run alone.
 */
let database: TestDatabase;
beforeAll(async () => { database = await startTestDatabase(); await migrate(database.pool); }, 600_000);
afterAll(async () => { await database?.stop(); });

async function run(): Promise<string> {
  return new RunRepository(database.pool).startRun({
    questionLine: "Is the refusal record kept?", principal: { kind: "legacy", legacyAskerId: `test:${randomUUID()}` },
    sessionId: randomUUID(), callerScope: "ASKER", asOf: new Date(), askerRiskTier: "casual", effectiveRiskTier: "casual",
    tierSource: "ASKER", tierProvenanceRef: "asker:test", compositionBudgetTier: "low", depthParams: { depth: 1 },
    discoveredPanel: fixtureDiscoveredPanel(1), strangerSampleRate: 0, envelopeBasis: fixtureStructuralCeiling(4), registerVersion: 1,
    batteryVersion: "test", askContract: {}, batteryRows: []
  });
}
const artifact = (runId: string, extra: Partial<AppendRawArtifactInput>): AppendRawArtifactInput => ({
  artifactId: randomUUID(), attemptId: randomUUID(), runId, providerRef: "provider:refusal", provider: "openai-compatible-http",
  model: "model:refusal", maker: "maker:refusal", modelVersion: "v1", rawText: "{\"satisfied\": \"yes\"}", metadata: {},
  parseStatus: "SCHEMA_FAILED" as const, parseError: "[]", inputHash: "4".repeat(64), contractHash: "5".repeat(64),
  contentHash: "6".repeat(64), ...extra
});
const column = async (ids: readonly string[]): Promise<unknown[]> => (await database.pool.query(
  "SELECT refusal_issues FROM ledger.raw_artifact WHERE raw_artifact_id = ANY($1::uuid[]) ORDER BY at_seq", [ids])).rows.map((row) => row.refusal_issues);

describe("migration 0233 — the refusal record", () => {
  it("is one nullable text[] column with its CHECK, not yet validated, and no default", async () => {
    const shape = (await database.pool.query(`
      SELECT format_type(a.atttypid,a.atttypmod) type, a.attnotnull not_null, a.atthasdef defaulted,
        (SELECT k.convalidated FROM pg_constraint k WHERE k.conrelid=a.attrelid AND k.conname='raw_artifact_refusal_issues_shaped') validated
      FROM pg_attribute a WHERE a.attrelid='ledger.raw_artifact'::regclass AND a.attname='refusal_issues' AND NOT a.attisdropped`)).rows;
    expect(shape).toEqual([{ type: "text[]", not_null: false, defaulted: false, validated: false }]);
  });

  it("writes each entry as code or code@path, reads it back, and writes null when none is given", async () => {
    const runId = await run();
    const ledger = new LedgerRepository(database.pool);
    const refused = await ledger.appendRawArtifact(artifact(runId, { refusalIssues: [
      { code: "invalid_type", path: "satisfied" }, { code: "TEXT_NOT_IN_QUESTION_LANGUAGE", path: "problem" },
      { code: "unrecognized_keys", path: null }, { code: "too_big", path: "segments.3.text" }, { code: "custom", path: "?.0.?" }
    ] }));
    const accepted = await ledger.appendRawArtifact(artifact(runId, { parseStatus: "PARSED", parseError: null }));
    const rows = await column([refused, accepted]);
    expect(rows).toEqual([
      ["invalid_type@satisfied", "TEXT_NOT_IN_QUESTION_LANGUAGE@problem", "unrecognized_keys", "too_big@segments.3.text", "custom@?.0.?"],
      null
    ]);
    expect(refusalIssuesOf(rows[0])).toEqual([
      { code: "invalid_type", path: "satisfied" }, { code: "TEXT_NOT_IN_QUESTION_LANGUAGE", path: "problem" },
      { code: "unrecognized_keys", path: null }, { code: "too_big", path: "segments.3.text" }, { code: "custom", path: "?.0.?" }
    ]);
  });

  it("leaves out what does not fit, so the billed reply is always written: a word with a space, a long code or path, the ninth entry", async () => {
    const runId = await run();
    const ledger = new LedgerRepository(database.pool);
    const ten = Array.from({ length: 10 }, (_, index) => ({ code: `CODE_${index}`, path: null }));
    const ids = [
      await ledger.appendRawArtifact(artifact(runId, { refusalIssues: [{ code: "invalid type", path: "problem" }, { code: "too_big", path: "the pier is late" }] })),
      await ledger.appendRawArtifact(artifact(runId, { refusalIssues: [{ code: "C".repeat(65), path: null }, { code: "too_big", path: `a${".b".repeat(48)}` }] })),
      await ledger.appendRawArtifact(artifact(runId, { refusalIssues: ten })),
      await ledger.appendRawArtifact(artifact(runId, { refusalIssues: [{ code: "too_big", path: "segments.0" }, { code: "too_big", path: "segments.0" }] }))
    ];
    expect(await column(ids)).toEqual([null, null, ten.slice(0, 8).map((issue) => issue.code), ["too_big@segments.0"]]);
  });

  it.each([
    ["an entry with a space", "{\"invalid_type@the pier\"}"],
    ["two entries hidden in one", "{\"invalid_type@problem too_big@part\"}"],
    ["a word of prose", "{\"The pier is late\"}"],
    ["a ninth entry", `{${Array.from({ length: 9 }, () => "\"custom\"").join(",")}}`],
    ["an empty list", "{}"],
    ["an empty entry", "{\"\"}"],
    ["a NULL entry", "{NULL}"],
    ["a code of 65 characters", `{"${"C".repeat(65)}"}`],
    ["a path of 97 characters", `{"custom@${"a".repeat(97)}"}`],
    ["a name of 65 characters", `{"custom@${"a".repeat(65)}"}`],
    ["a position of seven digits", "{\"custom@segments.1234567\"}"],
    ["a segment mixing digits and letters", "{\"custom@segments.1a\"}"],
    ["an empty segment", "{\"custom@segments..text\"}"],
    ["punctuation in a code", "{\"too-big@part\"}"],
    ["a quote in a path", "{\"custom@part'\"}"],
    ["a two-dimensional array", "{{\"custom\"},{\"custom\"}}"]
  ])("refuses %s written past the ledger", async (_name, value) => {
    const runId = await run();
    const id = await new LedgerRepository(database.pool).appendRawArtifact(artifact(runId, {}));
    // A database superuser writes past the ledger: only the CHECK stands between it and the column.
    await expect(database.pool.query(
      `INSERT INTO ledger.raw_artifact (raw_artifact_id, attempt_id, run_id, provider_ref, provider, model_id, maker, model_version, raw_text,
         metadata_json, parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq, input_hash_version, content_hash_version,
         refusal_issues)
       SELECT gen_random_uuid(), gen_random_uuid(), run_id, provider_ref, provider, model_id, maker, model_version, raw_text, metadata_json,
         parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq + 1000000, input_hash_version, content_hash_version, $2::text[]
       FROM ledger.raw_artifact WHERE raw_artifact_id = $1`, [id, value])).rejects.toThrow("raw_artifact_refusal_issues_shaped");
  });

  it("takes the record's whole shape written past the ledger: eight entries, a 64-character code, a 96-character path", async () => {
    const runId = await run();
    const id = await new LedgerRepository(database.pool).appendRawArtifact(artifact(runId, {}));
    const longest = `custom@${"a".repeat(64)}.${"0".repeat(6)}.?.${"b".repeat(22)}`;
    expect(longest.length - "custom@".length).toBe(96);
    const value = [`${"C".repeat(64)}`, longest, "invalid_type@segments.12.rests_on.0", "custom@?", "too_big@part", "PARSE_FAILED",
      "unrecognized_keys@segments.0", "TEXT_NOT_IN_QUESTION_LANGUAGE@problem"];
    const inserted = (await database.pool.query(
      `INSERT INTO ledger.raw_artifact (raw_artifact_id, attempt_id, run_id, provider_ref, provider, model_id, maker, model_version, raw_text,
         metadata_json, parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq, input_hash_version, content_hash_version,
         refusal_issues)
       SELECT gen_random_uuid(), gen_random_uuid(), run_id, provider_ref, provider, model_id, maker, model_version, raw_text, metadata_json,
         parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq + 2000000, input_hash_version, content_hash_version, $2::text[]
       FROM ledger.raw_artifact WHERE raw_artifact_id = $1 RETURNING refusal_issues`, [id, value])).rows;
    expect(inserted).toEqual([{ refusal_issues: value }]);
  });

  it("a row written without naming the column, as the release before writes it, holds NULL", async () => {
    const runId = await run();
    const id = await new LedgerRepository(database.pool).appendRawArtifact(artifact(runId, {}));
    const copied = (await database.pool.query(
      `INSERT INTO ledger.raw_artifact (raw_artifact_id, attempt_id, run_id, provider_ref, provider, model_id, maker, model_version, raw_text,
         metadata_json, parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq, input_hash_version, content_hash_version)
       SELECT gen_random_uuid(), gen_random_uuid(), run_id, provider_ref, provider, model_id, maker, model_version, raw_text, metadata_json,
         parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq + 3000000, input_hash_version, content_hash_version
       FROM ledger.raw_artifact WHERE raw_artifact_id = $1 RETURNING refusal_issues`, [id])).rows;
    expect(copied).toEqual([{ refusal_issues: null }]);
  });
});
