import type { Pool, PoolClient } from "pg";

/**
 * What the count of a debate's AI calls reads (./run-calls.ts): each model-call try's call site, oldest
 * first, and each node's root place. Ids and call sites only: no content, no price, no model. The caller has checked
 * that the run is the reader's (`core.run_is_owned_by`). A try is one ledger attempt of a model call; an entry the
 * evaluator keeps for itself is not the debate's, and neither is a try the site took over (`SITE_TAKEN_ATTEMPTS_OF_RUN_SQL`). A
 * node's place is that of the root above it, through the map's roots and the roots they moved to (0119).
 */
export type RunCallRows = Readonly<{
  tries: readonly Readonly<{ callSiteKey: string }>[];
  rootPlaceOf: ReadonlyMap<string, number>;
}>;

/**
 * The tries the site took over (0165's call waiver: an earlier copy's call bought again, or a call made again because our passage
 * sweep took its answer), as a materialized `taken (attempt_id)` for a query whose first parameter names one run. The counts a person
 * and the public see leave them out, so the call the person paid for counts once and the site's repeats are no retries; the Owner's
 * AI cost page reads its own rows and still counts them. Read through 0165's reader that every request login may run, once per owner
 * of the runs (their charge scope, as the reader asks): a run with no charge scope has nothing taken over. Ids only. Each form is
 * written whole, with its own run parameter, so the text itself shows which runs it reads.
 */
export const SITE_TAKEN_ATTEMPTS_OF_RUN_SQL = `taken AS MATERIALIZED (
      SELECT DISTINCT taken.attempt_id
        FROM (SELECT DISTINCT scope.owner_ref FROM billing.run_charge_scope AS scope WHERE scope.run_id = $1) AS owner
        CROSS JOIN LATERAL pg_catalog.unnest(ledger.call_waived_attempts(owner.owner_ref)) AS taken(attempt_id))`;

/** The same, for a query whose first parameter is a list of runs. */
export const SITE_TAKEN_ATTEMPTS_OF_RUNS_SQL = `taken AS MATERIALIZED (
      SELECT DISTINCT taken.attempt_id
        FROM (SELECT DISTINCT scope.owner_ref FROM billing.run_charge_scope AS scope WHERE scope.run_id = ANY($1::uuid[])) AS owner
        CROSS JOIN LATERAL pg_catalog.unnest(ledger.call_waived_attempts(owner.owner_ref)) AS taken(attempt_id))`;

export async function readRunCallRows(executor: Pick<Pool, "query"> | PoolClient, runId: string): Promise<RunCallRows> {
  const [tries, places] = await Promise.all([
    executor.query<{ call_site_key: string; first_sequence: number | string }>(
      `WITH ${SITE_TAKEN_ATTEMPTS_OF_RUN_SQL}
       SELECT DISTINCT ON (entry.attempt_id) entry.call_site_key, min(entry.sequence) OVER (PARTITION BY entry.attempt_id) AS first_sequence
         FROM ledger.ledger_entry AS entry
        WHERE entry.run_id = $1 AND entry.action_kind = 'MODEL_CALL' AND entry.attempt_id IS NOT NULL
          AND entry.call_site_key IS NOT NULL
          AND NOT evaluator.ledger_entry_is_authenticated_scope(entry.ledger_entry_id)
          AND NOT EXISTS (SELECT 1 FROM taken WHERE taken.attempt_id = entry.attempt_id)
        ORDER BY entry.attempt_id, entry.sequence DESC`, [runId]),
    executor.query<{ node_id: string; root_index: number | string }>(
      `WITH RECURSIVE up AS (
         SELECT node.node_id AS start_id, node.node_id, node.parent_node_id FROM core.node AS node WHERE node.run_id = $1
         UNION ALL
         SELECT up.start_id, parent.node_id, parent.parent_node_id
           FROM up JOIN core.node AS parent ON parent.run_id = $1 AND parent.node_id = up.parent_node_id
       ), roots AS (
         SELECT position.root_node_id, position.root_index FROM core.map_position AS position WHERE position.run_id = $1
         UNION
         SELECT moved.root_node_id, position.root_index
           FROM core.map_position_repoint AS moved
           JOIN core.map_position AS position ON position.run_id = moved.run_id AND position.answer_id = moved.answer_id
          WHERE moved.run_id = $1
       )
       SELECT up.start_id::text AS node_id, min(roots.root_index) AS root_index
         FROM up JOIN roots ON roots.root_node_id = up.node_id
        WHERE up.parent_node_id IS NULL
        GROUP BY up.start_id`, [runId])
  ]);
  const ordered = [...tries.rows].sort((a, b) => Number(a.first_sequence) - Number(b.first_sequence));
  return Object.freeze({
    tries: Object.freeze(ordered.map((row) => Object.freeze({ callSiteKey: row.call_site_key }))),
    rootPlaceOf: new Map(places.rows.map((row) => [row.node_id.toLowerCase(), Number(row.root_index)] as const))
  });
}
