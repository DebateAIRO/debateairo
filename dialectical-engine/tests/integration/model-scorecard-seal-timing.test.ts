/**
 * A19 — how long sealing a scorecard at the 64 KiB bound takes, on a real
 * (embedded) PostgreSQL.
 *
 * The database re-canonicalises every row character by character
 * (register._canonical_json_value, migrations/0055), at a cost that grows with
 * the square of the size: ~100 KB took ~84 s on a quiet machine, which is why
 * the owners set the scorecard bound at 64 KiB on 2026-09-27
 * (`MODEL_SCORECARD_MAX_BYTES`). This row seals the largest example that fits
 * the bound and must finish in under a minute (measured 36-38 s).
 *
 * It is a WALL-CLOCK row, so it lives in its own file (review Minor 4): on a
 * slow or busy host only this file turns red, never the functional rows in
 * ./model-scorecard-register.test.ts. Like every integration file, it is
 * outside the CI gate (`test:ci-gate` runs tests/unit and tests/architecture).
 * Run it alone, on a quiet machine, when the number matters.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../../packages/db/src/index.js";
import {
  MODEL_SCORECARD_MAX_BYTES,
  MODEL_SCORECARD_ROW_KEY,
  parseCanonicalRegisterJson,
  parseRegisterVersionText,
  readEngineVersion,
  readModelScorecard,
  registerVersionToSafeLegacyNumber
} from "../../packages/register/src/index.js";
import { compatibleExampleScorecard } from "../support/modelScorecardFixture.js";
import { publishHostedPreviewVersion } from "../support/hostedPreviewSource.js";
import { publishReplacementRegisterFixture } from "../support/registerFixtures.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;

beforeEach(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
}, 180_000);

afterEach(async () => {
  if (database !== undefined) await database.stop();
});

describe("A19 · sealing a scorecard at the 64 KiB bound on PostgreSQL", () => {
  it("seals a scorecard just under the 64 KiB bound in under a minute, and says how long that took", async () => {
    const big = await compatibleExampleScorecard(4, MODEL_SCORECARD_MAX_BYTES);
    const bytes = Buffer.byteLength(JSON.stringify(big), "utf8");
    expect(bytes).toBeGreaterThan(MODEL_SCORECARD_MAX_BYTES - 1_024);
    expect(bytes).toBeLessThanOrEqual(MODEL_SCORECARD_MAX_BYTES);
    const engine = await readEngineVersion();
    // A hosted version published by publish kit v3 is the base; the clock times the seal of the one added row alone.
    const base = parseRegisterVersionText(String((await publishHostedPreviewVersion(database.pool)).hostedVersion));
    const row = Object.freeze({
      rowKey: MODEL_SCORECARD_ROW_KEY,
      valueJsonText: parseCanonicalRegisterJson(Buffer.from(JSON.stringify(big), "utf8")),
      sourceRef: "scorecard fixture: the largest example under the bound"
    });
    const started = performance.now();
    const published = await publishReplacementRegisterFixture(database.pool, base, [row], row.sourceRef);
    const elapsedMs = Math.round(performance.now() - started);
    console.info(`A19_SCORECARD_SEAL bytes=${bytes} elapsed_ms=${elapsedMs}`);
    await expect(readModelScorecard(
      database.pool, registerVersionToSafeLegacyNumber(published.registerVersion), engine
    )).resolves.toMatchObject({ state: "VALID" });
    expect(elapsedMs).toBeLessThan(60_000);
  }, 180_000);
});
