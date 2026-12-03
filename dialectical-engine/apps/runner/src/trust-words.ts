import { trustOfPoint, type TrustWord } from "@debateai/contract";
import { PostgresPassageRetentionRepository, type Pool } from "@debateai/db";
import { LivenessRepository } from "@debateai/serve";

/** What the trust rule reads of one point: how it is known, its locator, its second AI's newest outcome and how fresh it is. */
export type PointTrustFacts = Readonly<{ nodeId: string; wayOfKnowing: string; locator: string | null; outcome: string | null; staleness: string }>;

/** The trust rule's facts of each point named, as stored; a point not found is left out. */
export async function readPointTrustFacts(pool: Pool, runId: string, pointIds: readonly string[]): Promise<readonly PointTrustFacts[]> {
  if (pointIds.length === 0) return [];
  const liveness = new LivenessRepository(pool);
  const rows = (await pool.query<{ node_id: string; way_of_knowing: string; locator: string | null; relevant_as_of: Date; outcome: string | null }>(
    `SELECT node.node_id::text AS node_id, node.way_of_knowing, node.locator, node.relevant_as_of, review.outcome
       FROM core.node AS node
       LEFT JOIN LATERAL (SELECT outcome FROM ledger.node_review WHERE node_id = node.node_id ORDER BY at_seq DESC LIMIT 1) AS review ON true
      WHERE node.run_id = $1 AND node.node_id = ANY($2::uuid[])`, [runId, [...pointIds]])).rows;
  const facts: PointTrustFacts[] = [];
  for (const row of rows) {
    const staleness = await liveness.readSubjectStaleness({ runId, subjectKind: "NODE", subjectRef: row.node_id, relevantAsOf: row.relevant_as_of });
    facts.push(Object.freeze({ nodeId: row.node_id, wayOfKnowing: row.way_of_knowing, locator: row.locator, outcome: row.outcome, staleness: staleness.state }));
  }
  return facts;
}

/**
 * Each point's trust word, by the contract's one rule (`trustOfPoint`), keyed by lower-case node id: the report's PDF prints them beside
 * its points. A looked-up point counts as checked when its locator is one of the run's kept quotes' codes and a second AI agreed. Unread
 * points have no word (the caller lets a failed read cost the words, never the report). Never in a writer's material: a word can change
 * with time.
 */
export async function trustWordsOf(pool: Pool, runId: string, free: boolean, pointIds: readonly string[]): Promise<ReadonlyMap<string, TrustWord>> {
  const words = new Map<string, TrustWord>();
  if (pointIds.length === 0) return words;
  const facts = await readPointTrustFacts(pool, runId, pointIds);
  const quotes = await new PostgresPassageRetentionRepository(pool).readShownQuotes(runId);
  const labels = new Set((quotes ?? []).map((quote) => quote.label));
  for (const point of facts) {
    const placed = trustOfPoint({ review: point.outcome === null ? null : { outcome: point.outcome }, staleness_state: point.staleness, way_of_knowing: point.wayOfKnowing,
      looked_up_checked: point.wayOfKnowing === "LOOKED_UP" && point.locator !== null && labels.has(point.locator) && point.outcome === "agree" }, { free, fell: false });
    if (placed.trust !== null) words.set(point.nodeId.toLowerCase(), placed.trust);
  }
  return words;
}
