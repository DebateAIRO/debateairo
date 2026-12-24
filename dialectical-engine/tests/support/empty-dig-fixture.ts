// tests/support/empty-dig-fixture.ts: a dig's calls charged to its person, for the files that ask what an empty dig takes from their quota
// (apps/runner/src/empty-dig.ts). The amounts are made up; the rows are written past their triggers, as the database's own fixtures are.
import { randomUUID } from "node:crypto";
import { PostgresModelSpendStore } from "@debateai/budget";
import type { Pool } from "@debateai/db";

async function seeded(pool: Pool, statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}

/** One charged attempt of the run at `site`, ended now; its attempt id. */
export async function chargedCall(pool: Pool, runId: string, site: string, micros: number): Promise<string> {
  const attemptId = randomUUID();
  await seeded(pool, [
    [`INSERT INTO ledger.ledger_entry (sequence,run_id,attempt_id,action_kind,call_site_key,subject_item_id,stance_at_action,outcome,actor_ref,input_hash,contract_hash,started_at,finished_at)
      VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL',$3,'empty-dig-fixture','UNASSIGNED','OK','provider:a','input','contract',clock_timestamp(),clock_timestamp())`, [runId, attemptId, site]],
    [`INSERT INTO ledger.model_spend (spend_id,spend_source,spend_phase,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id)
      VALUES (gen_random_uuid(),'RUN','BODY',$1,'provider:a',(clock_timestamp() AT TIME ZONE 'UTC')::date,$2,1,1,$3)`, [runId, micros, attemptId]]]);
  return attemptId;
}

/** The run charged to the person's plan: its web search, its arguing and its paths' answers so far; what they come to. */
export async function chargedDig(pool: Pool, runId: string, ownerRef: string): Promise<number> {
  await seeded(pool, [[`INSERT INTO billing.run_charge_scope (run_id,owner_ref,admitted_at,funding_kind,plan_id,entitlement_event_id)
    VALUES ($1,$2,now() - interval '1 minute','SUBSCRIPTION','PLUS',gen_random_uuid()) ON CONFLICT DO NOTHING`, [runId, ownerRef]]]);
  const amounts = [["WEB:search:0", 5], ["JUDGE:attack:root0:r1:p0", 11], ["PATH_OUTCOME:WRITER:1:1", 7], ["PATH_OUTCOME:CHECKER:1:1", 3]] as const;
  for (const [site, micros] of amounts) await chargedCall(pool, runId, site, micros);
  return amounts.reduce((sum, [, micros]) => sum + micros, 0);
}

/** What the person's own quota counts now, as the money rule reads it. */
export const quotaOf = (pool: Pool, ownerRef: string): Promise<number> =>
  new PostgresModelSpendStore(pool).readOwnerSpentMicros(ownerRef, new Date(Date.now() - 24 * 60 * 60_000), new Date(Date.now() + 60_000)).then(Number);

/** The run's charged attempts, and those the site took over. */
export async function chargesOf(pool: Pool, runId: string): Promise<Readonly<{ rows: number; micros: number; waived: number }>> {
  const row = (await pool.query<{ rows: string; micros: string; waived: string }>(
    `SELECT count(*)::text AS rows, coalesce(sum(spend.charge_micros),0)::text AS micros,
       (SELECT count(*)::text FROM ledger.model_spend_call_waiver AS waiver WHERE waiver.run_id = $1) AS waived
     FROM ledger.model_spend AS spend WHERE spend.run_id = $1 AND spend.charge_micros > 0`, [runId])).rows[0]!;
  return { rows: Number(row.rows), micros: Number(row.micros), waived: Number(row.waived) };
}
