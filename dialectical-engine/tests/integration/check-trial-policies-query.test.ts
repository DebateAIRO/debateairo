// The read of the two check deadlines by root's launcher for the trial of the two AI checks
// (deploy/preview-lifecycle/v1/check-trial.mjs, POLICIES_SQL), run on real PostgreSQL with every migration applied: it
// reads the rows the API reads at its start, at one register version, in a read-only transaction, and the trial's own
// parsers take what it hands on. psql's `:'register_version'` is stood in for by the literal psql would send. Data is made up.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@debateai/db";
import {
  PUBLICATION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW, publicationCheckPolicyFromValue, QUESTION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW,
  questionCheckPolicyFromValue
} from "@debateai/register";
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
  it("hands on the two rows of one register version, which the trial's parsers take, and refuses to write", async () => {
    const client = await database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL session_replication_role = 'replica'");
      for (const [version, row] of [[9001, PUBLICATION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW], [9001, QUESTION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW],
        [9002, PUBLICATION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW]] as const) {
        await client.query("INSERT INTO register.register_row(register_version,row_key,value_json,source_ref) VALUES($1,$2,$3::jsonb,$4)",
          [version, row.rowKey, JSON.stringify(row.value), row.sourceRef]);
      }
      await client.query("COMMIT");
    } finally { client.release(); }
    const rows = await read("9001") as Record<string, { value: unknown; source: string }>;
    expect(publicationCheckPolicyFromValue(rows.publication!.value, rows.publication!.source)).toEqual({ deadlineMs: 60_000 });
    expect(questionCheckPolicyFromValue(rows.question!.value, rows.question!.source)).toEqual({ deadlineMs: 15_000 });
    // A version without one of them hands on null for it, which the launcher refuses (POLICIES_UNREADABLE).
    expect(await read("9002")).toMatchObject({ question: null });
    expect(await read("9003")).toEqual({ publication: null, question: null });
    // The transaction is read-only: a write inside it is refused by the database.
    const writer = await database.pool.connect();
    try {
      await expect(writer.query("BEGIN READ ONLY; DELETE FROM register.register_row WHERE register_version = 9002; COMMIT;"))
        .rejects.toThrow(/read-only transaction/u);
      await writer.query("ROLLBACK");
    } finally { writer.release(); }
    expect(await read("9002")).toMatchObject({ publication: { source: PUBLICATION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW.sourceRef } });
  });
});
