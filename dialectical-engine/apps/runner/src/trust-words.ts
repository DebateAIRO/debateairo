import { trustOfPoint, type TrustWord } from "@debateai/contract";
import { PostgresPassageRetentionRepository, type Pool } from "@debateai/db";
import { LivenessRepository } from "@debateai/serve";

/**
 * Decision 27: each point's trust word, by the contract's one rule (`trustOfPoint`), for the stored version's PDF. Unread points have
 * no word (the caller lets a failed read cost the words, never the report). Never in the writer's material: a word can change with time.
 */
export async function trustWordsOf(pool: Pool, runId: string, free: boolean, pointIds: readonly string[]): Promise<ReadonlyMap<string, TrustWord>> {
  const words = new Map<string, TrustWord>();
  if (pointIds.length === 0) return words;
  const liveness = new LivenessRepository(pool);
  const rows = (await pool.query<{ node_id: string; way_of_knowing: string; locator: string | null; relevant_as_of: Date; outcome: string | null }>(
    `SELECT node.node_id::text AS node_id, node.way_of_knowing, node.locator, node.relevant_as_of, review.outcome
       FROM core.node AS node
       LEFT JOIN LATERAL (SELECT outcome FROM ledger.node_review WHERE node_id = node.node_id ORDER BY at_seq DESC LIMIT 1) AS review ON true
      WHERE node.run_id = $1 AND node.node_id = ANY($2::uuid[])`, [runId, [...pointIds]])).rows;
  const quotes = await new PostgresPassageRetentionRepository(pool).readShownQuotes(runId);
  const labels = new Set((quotes ?? []).map((quote) => quote.label));
  for (const row of rows) {
    const staleness = await liveness.readSubjectStaleness({ runId, subjectKind: "NODE", subjectRef: row.node_id, relevantAsOf: row.relevant_as_of });
    const placed = trustOfPoint({ review: row.outcome === null ? null : { outcome: row.outcome }, staleness_state: staleness.state, way_of_knowing: row.way_of_knowing,
      looked_up_checked: row.way_of_knowing === "LOOKED_UP" && row.locator !== null && labels.has(row.locator) && row.outcome === "agree" }, { free, fell: false });
    if (placed.trust !== null) words.set(row.node_id.toLowerCase(), placed.trust);
  }
  return words;
}
