// The read of the two check deadlines by root's launcher for the trial of the two AI checks
// (deploy/preview-lifecycle/v1/check-trial.mjs, POLICIES_SQL), run on real PostgreSQL with every migration applied: it
// reads the rows the API reads at its start, at one register version, in a read-only transaction, and the trial's own
// parsers take what it hands on. The rows are put there by the register's own historical import. psql's `:'register_version'` is stood in for by the literal psql would send. Data is made up.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@debateai/db";
import {
  PUBLICATION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW, publicationCheckPolicyFromValue, QUESTION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW,
  questionCheckPolicyFromValue
} from "@debateai/register";
import { importHistoricalRegisterFixture, readLegacyDevelopmentV4Rows, registerFixtureRow } from "../support/registerFixtures.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const launcher = await import("../../deploy/" + "preview-lifecycle/v1/check-trial.mjs");
const SQL: string = launcher.POLICIES_SQL;

let database: TestDatabase;
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
}, 300_000);
afterAll(async () => { await database?.stop(); });

/** The launcher's statements at `version`, as psql runs them: the one SELECT's single text value. */
async function read(version: string): Promise<unknown> {
  const results = await database.pool.query(SQL.replaceAll(":'register_version'", `'${version}'`)) as unknown as { command: string; rows: Record<string, unknown>[] }[];
  const selected = results.filter(result => result.command === "SELECT");
  expect(selected).toHaveLength(1);
  return JSON.parse(String(Object.values(selected[0]!.rows[0]!)[0]));
}

describe("the launcher's read of the two check deadlines", () => {
  it("hands on the two rows of one register version, which the trial's parsers take", async () => {
    // A historical version through the register's own import: the frozen development rows, with the two checks' rows added
    // where the frozen set lacks them.
    const row = (source: typeof PUBLICATION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW | typeof QUESTION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW) =>
      registerFixtureRow(source.rowKey, source.value, source.sourceRef);
    const added = [row(PUBLICATION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW), row(QUESTION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW)];
    const frozen = (await readLegacyDevelopmentV4Rows()).filter(item => !added.some(extra => extra.rowKey === item.rowKey));
    await importHistoricalRegisterFixture(database.pool, 1, [...frozen, ...added]);
    const rows = await read("1") as Record<string, { value: unknown; source: string }>;
    expect(publicationCheckPolicyFromValue(rows.publication!.value, rows.publication!.source)).toEqual({ deadlineMs: 60_000 });
    expect(questionCheckPolicyFromValue(rows.question!.value, rows.question!.source)).toEqual({ deadlineMs: 15_000 });
    expect(rows.publication!.source).toBe(PUBLICATION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW.sourceRef);
    // A version without them hands on null for each, which the launcher refuses (POLICIES_UNREADABLE).
    expect(await read("3")).toEqual({ publication: null, question: null });
  });
});
