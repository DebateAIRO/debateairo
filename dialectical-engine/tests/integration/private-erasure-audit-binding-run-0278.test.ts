import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@debateai/db";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * 0278, Deletes by debate, on a real database (migrations/lineage/README.md "Deletes by debate (0278)"). What was made before Start is given
 * back or not by when the person deleted the debate, asked once per debate; that read must not go through every person's Deletes. The index is
 * there, valid, on its table and with its column, and PostgreSQL, asked for the plan of the read 0277's function makes with whole-table reads
 * made its last choice, answers with a search of it.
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

describe("0278: when a debate was deleted is read through its own index", () => {
  it("identity.private_erasure_audit_binding_run is there, valid, on identity.private_erasure_audit_binding (run_id)", async () => {
    const built = (await client.query<{ definition: string; valid: boolean; ready: boolean; relation: string }>(`
      SELECT pg_get_indexdef(i.indexrelid) AS definition, i.indisvalid AS valid, i.indisready AS ready,
        n.nspname || '.' || t.relname AS relation
      FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE i.indexrelid = to_regclass('identity.private_erasure_audit_binding_run')`)).rows;
    expect(built).toEqual([{
      definition: "CREATE INDEX private_erasure_audit_binding_run ON identity.private_erasure_audit_binding USING btree (run_id)",
      valid: true, ready: true, relation: "identity.private_erasure_audit_binding"
    }]);
  });

  it("the read core.run_deleted_by_person_at makes searches it", async () => {
    const made = (await client.query<{ body: string }>("SELECT prosrc AS body FROM pg_proc WHERE oid='core.run_deleted_by_person_at(uuid)'::regprocedure")).rows[0]!.body;
    expect(made).toContain("p_run_id");
    const plan = (await client.query(`EXPLAIN (FORMAT JSON) ${made.replaceAll("p_run_id", "$1::uuid")}`, ["00000000-0000-4000-8000-000000000000"])).rows[0]["QUERY PLAN"][0].Plan as Plan;
    const searched = nodesOf(plan).filter((node) => node["Index Name"] === "private_erasure_audit_binding_run" && node["Index Cond"] !== undefined);
    expect(searched, JSON.stringify(plan)).toHaveLength(1);
    expect(nodesOf(plan).some((node) => node["Node Type"] === "Seq Scan"), JSON.stringify(plan)).toBe(false);
  });
});
