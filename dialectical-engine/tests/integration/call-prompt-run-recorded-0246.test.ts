import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@debateai/db";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * 0246, the call records by debate, on a real database (migrations/lineage/README.md "Call records by debate (0246)"). A debate
 * taken up again after its runner died reads its own call records of the last 80 minutes whose send got no answer; that read
 * must not go through every debate's records. The index is there, valid, on its table and with its columns, and PostgreSQL,
 * asked for the plan of that read with whole-table reads made its last choice, answers with a search of it.
 */
type Plan = { "Node Type": string; "Index Name"?: string; "Index Cond"?: string; Plans?: Plan[] };
const nodesOf = (plan: Plan): Plan[] => [plan, ...(plan.Plans ?? []).flatMap(nodesOf)];

let database: TestDatabase;
let client: PoolClient;
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  client = await database.pool.connect();
  // A whole-table read becomes the planner's last choice, so an empty table does not hide a missing index.
  await client.query("SET enable_seqscan = off");
});
afterAll(async () => { client?.release(); await database?.stop(); });

describe("0246: a debate's call records of the last 80 minutes are read through their own index", () => {
  it("ledger.call_prompt_run_recorded is there, valid, on ledger.call_prompt (run_id, recorded_at)", async () => {
    const built = (await client.query<{ definition: string; valid: boolean; ready: boolean; relation: string }>(`
      SELECT pg_get_indexdef(i.indexrelid) AS definition, i.indisvalid AS valid, i.indisready AS ready,
        n.nspname || '.' || t.relname AS relation
      FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE i.indexrelid = to_regclass('ledger.call_prompt_run_recorded')`)).rows;
    expect(built).toEqual([{
      definition: "CREATE INDEX call_prompt_run_recorded ON ledger.call_prompt USING btree (run_id, recorded_at)",
      valid: true, ready: true, relation: "ledger.call_prompt"
    }]);
  });

  it("the runner's read of one debate's recent records searches it", async () => {
    const plan = (await client.query(
      `EXPLAIN (FORMAT JSON) SELECT prompt.attempt_id FROM ledger.call_prompt AS prompt
        WHERE prompt.run_id = $1::uuid AND prompt.recorded_at > clock_timestamp() - make_interval(mins => 80)
        ORDER BY prompt.recorded_at DESC LIMIT 64`, ["00000000-0000-4000-8000-000000000000"]
    )).rows[0]["QUERY PLAN"][0].Plan as Plan;
    const searched = nodesOf(plan).filter((node) => node["Index Name"] === "call_prompt_run_recorded" && node["Index Cond"] !== undefined);
    expect(searched, JSON.stringify(plan)).toHaveLength(1);
    expect(nodesOf(plan).some((node) => node["Node Type"] === "Seq Scan"), JSON.stringify(plan)).toBe(false);
  });
});
