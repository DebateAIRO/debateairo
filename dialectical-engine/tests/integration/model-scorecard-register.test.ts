/**
 * A19 — the sealed model scorecard row on a real (embedded) PostgreSQL.
 *
 * Proves that:
 *  - a hosted settings version can carry ONE additive `modelScorecard` row, which the register reader reads back VALID;
 *  - a new scorecard is a NEW version, while every earlier version still reads exactly what it sealed;
 *  - a version without the row reads ABSENT, and the row is never a required one;
 *  - a sealed row the engine refuses is read REFUSED, by its reason, and the hosted start-up questions refuse that version.
 *
 * The base is a hosted version published by publish kit v3 (the hosted publication the upload runs); the scorecard row is
 * sealed over it through the register's own publication port. How long sealing a scorecard at the 64 KiB bound takes is
 * measured apart, in ./model-scorecard-seal-timing.test.ts, so a slow host can turn only that wall-clock row red.
 */
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../../packages/db/src/index.js";
import {
  MODEL_SCORECARD_ROW_KEY,
  parseCanonicalRegisterJson,
  parseRegisterVersionText,
  readEngineVersion,
  readModelScorecard,
  registerVersionToSafeLegacyNumber,
  type RegisterPublicationRow,
  type RegisterVersionText
} from "../../packages/register/src/index.js";
import { PREVIEW_REVIEWED_PROVIDER_REFS, previewTargetJsonRow } from "../../packages/providers/src/preview-models.js";
import { compatibleExampleScorecard } from "../support/modelScorecardFixture.js";
import { verifyHostedBootReadiness } from "../support/hostedBootReadiness.js";
import { publishHostedPreviewVersion } from "../support/hostedPreviewSource.js";
import {
  publishRegisterFixture,
  publishReplacementRegisterFixture,
  readCompleteRegisterFixtureRows
} from "../support/registerFixtures.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let hosted: RegisterVersionText;

beforeEach(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  hosted = parseRegisterVersionText(String((await publishHostedPreviewVersion(database.pool)).hostedVersion));
}, 180_000);

afterEach(async () => {
  if (database !== undefined) await database.stop();
});

/** The preview's own provider targets, as the hosted start-up reads them (every reviewed ref, priced, https). */
const TARGETS = JSON.stringify(PREVIEW_REVIEWED_PROVIDER_REFS.map(previewTargetJsonRow));

function scorecardRow(document: unknown, sourceRef: string): RegisterPublicationRow {
  return Object.freeze({
    rowKey: MODEL_SCORECARD_ROW_KEY,
    valueJsonText: parseCanonicalRegisterJson(Buffer.from(JSON.stringify(document), "utf8")),
    sourceRef
  });
}

async function sealScorecard(base: RegisterVersionText, document: unknown, sourceRef: string): Promise<RegisterVersionText> {
  return (await publishReplacementRegisterFixture(database.pool, base, [scorecardRow(document, sourceRef)], sourceRef)).registerVersion;
}

async function sealedRows(registerVersion: RegisterVersionText) {
  return (await database.pool.query<{ row_key: string; v: string; source_ref: string }>(
    "SELECT row_key,value_json::text AS v,source_ref FROM register.register_row WHERE register_version=$1 ORDER BY row_key",
    [registerVersion]
  )).rows;
}

async function scorecardAt(registerVersion: RegisterVersionText) {
  return readModelScorecard(
    database.pool, registerVersionToSafeLegacyNumber(registerVersion), await readEngineVersion()
  );
}

describe("A19 · the sealed model scorecard row on PostgreSQL", () => {
  it("seals a scorecard as ONE additive row the register reader reads back VALID", async () => {
    const before = await sealedRows(hosted);
    const version = await sealScorecard(hosted, await compatibleExampleScorecard(4), "scorecard fixture: version 4");
    await expect(scorecardAt(version)).resolves.toMatchObject({ state: "VALID", scorecard: { scorecardVersion: 4 } });
    const after = await sealedRows(version);
    expect(after.filter((row) => row.row_key === MODEL_SCORECARD_ROW_KEY)).toHaveLength(1);
    expect(after.filter((row) => row.row_key !== MODEL_SCORECARD_ROW_KEY)).toEqual(before);
    // The version the scorecard was sealed over reads none: the row is additive.
    await expect(scorecardAt(hosted)).resolves.toEqual({ state: "ABSENT" });
  }, 120_000);

  it("supersedes cleanly: each scorecard is its own version, one without reads ABSENT, no sealed version changes", async () => {
    const first = await sealScorecard(hosted, await compatibleExampleScorecard(4), "scorecard fixture: version 4");
    const firstRows = await sealedRows(first);
    const second = await sealScorecard(first, await compatibleExampleScorecard(5), "scorecard fixture: version 5");
    const withdrawn = (await publishRegisterFixture(database.pool, {
      publicationId: randomUUID(),
      baseRegisterVersion: second,
      rows: await readCompleteRegisterFixtureRows(database.pool, hosted),
      sourceRef: "scorecard fixture: the hosted rows again, without a scorecard"
    })).registerVersion;
    expect(new Set([first, second, withdrawn]).size).toBe(3);
    await expect(scorecardAt(first)).resolves.toMatchObject({ state: "VALID", scorecard: { scorecardVersion: 4 } });
    await expect(scorecardAt(second)).resolves.toMatchObject({ state: "VALID", scorecard: { scorecardVersion: 5 } });
    await expect(scorecardAt(withdrawn)).resolves.toEqual({ state: "ABSENT" });
    expect(await sealedRows(first)).toEqual(firstRows);
    // Optional by design: the manifest of required rows never names it.
    const required = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM register.required_row WHERE row_key=$1", [MODEL_SCORECARD_ROW_KEY]
    );
    expect(required.rows[0]!.count).toBe("0");
  }, 120_000);

  it("reads a sealed scorecard row the engine refuses as REFUSED, and the hosted start-up questions refuse that version", async () => {
    // The hosted version itself passes the start-up questions; only the malformed row sealed over it fails them.
    await verifyHostedBootReadiness(database.pool, hosted, TARGETS);
    const version = await sealScorecard(hosted, { kind: "NOT_A_SCORECARD" }, "scorecard fixture: a malformed scorecard");
    await expect(scorecardAt(version)).resolves.toMatchObject({ state: "REFUSED", reason: "SCHEMA_INVALID" });
    await expect(verifyHostedBootReadiness(database.pool, version, TARGETS))
      .rejects.toThrow("HOSTED_BOOT_CHECK_REFUSED:MODEL_SCORECARD:SCHEMA_INVALID");
  }, 120_000);
});
