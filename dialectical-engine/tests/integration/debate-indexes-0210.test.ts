import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@debateai/db";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * 0210 to 0230, the indexes by debate, on a real database (migrations/lineage/README.md "Indexes by debate (0210-0230)").
 * A read of one debate's rows (or one answer's, one point's) must not go through every debate's. For each index: it is
 * there, valid, on its table and with its columns; and PostgreSQL, asked for the plan of a read by the index's first
 * column with whole-table reads made its last choice, answers with a search of this index. A step that built another
 * index, or a table that lost its index, turns the plan into a whole-table read and this test red.
 */
const INDEXES = [
  ["ledger", "ledger_entry", "ledger_entry_run", "run_id, subject_item_id"],
  ["core", "run_progress_event", "run_progress_event_run", "run_id, at_seq"],
  ["core", "work_item", "work_item_run", "run_id"],
  ["core", "work_item", "work_item_settled_artifact", "settled_artifact_ref"],
  ["serve", "answer", "answer_run", "run_id"],
  ["serve", "answer", "answer_work_item", "work_item_id"],
  ["serve", "abstention", "abstention_answer", "answer_id"],
  ["serve", "condition_mark", "condition_mark_answer", "answer_id, answer_version"],
  ["serve", "served_number", "served_number_answer", "answer_id"],
  ["serve", "served_number_event", "served_number_event_number", "served_number_id, at_seq"],
  ["ledger", "reduced_judgement", "reduced_judgement_node", "node_id"],
  ["core", "stranger_restatement", "stranger_restatement_subject", "subject_id"],
  ["ledger", "node_review", "node_review_run", "run_id"],
  ["ledger", "propagation_run", "propagation_run_run", "run_id"],
  ["core", "value_hinge", "value_hinge_run", "run_id"],
  ["core", "reversal_point", "reversal_point_hinge", "value_hinge_id"],
  ["core", "run_row_activation_event", "run_row_activation_event_run", "run_id"],
  ["memory", "memory_link", "memory_link_source_run", "source_run_id"],
  ["memory", "memory_link_event", "memory_link_event_link", "memory_link_id, at_seq"],
  ["memory", "candidate_record", "candidate_record_source_run", "source_run_id, at_seq"],
  ["memory", "pull_record", "pull_record_link", "memory_link_id"]
] as const;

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

describe("0210 to 0230: a read of one debate's rows reads that debate's alone", () => {
  it.each(INDEXES)("%s.%s is searched through %s", async (schema, table, index, columns) => {
    const built = (await client.query<{ definition: string; valid: boolean; ready: boolean; relation: string }>(`
      SELECT pg_get_indexdef(i.indexrelid) AS definition, i.indisvalid AS valid, i.indisready AS ready,
        n.nspname || '.' || t.relname AS relation
      FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid JOIN pg_class t ON t.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE i.indexrelid = to_regclass($1)`, [`${schema}.${index}`])).rows;
    expect(built).toEqual([{
      definition: `CREATE INDEX ${index} ON ${schema}.${table} USING btree (${columns})`, valid: true, ready: true,
      relation: `${schema}.${table}`
    }]);
    const first = columns.split(", ")[0]!;
    const type = (await client.query<{ type: string }>(`
      SELECT format_type(a.atttypid, a.atttypmod) AS type FROM pg_attribute a
      WHERE a.attrelid = to_regclass($1) AND a.attname = $2`, [`${schema}.${table}`, first])).rows[0]!.type;
    // A value no row has: the plan is the same for any one debate, answer or point.
    const absent = type === "uuid" ? "00000000-0000-4000-8000-000000000000" : "no-such-row";
    const plan = (await client.query(
      `EXPLAIN (FORMAT JSON) SELECT 1 FROM ${schema}.${table} WHERE ${first} = $1::${type}`, [absent]
    )).rows[0]["QUERY PLAN"][0].Plan as Plan;
    const searched = nodesOf(plan).filter((node) => node["Index Name"] === index && node["Index Cond"] !== undefined);
    expect(searched, JSON.stringify(plan)).toHaveLength(1);
    expect(nodesOf(plan).some((node) => node["Node Type"] === "Seq Scan"), JSON.stringify(plan)).toBe(false);
  });
});
