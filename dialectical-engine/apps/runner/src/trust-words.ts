import { receiptIsOneCompany } from "@debateai/budget";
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

/** Whether a run's receipt says it ran on the AIs of one company (`one_company`, the only record of that fact); false when unread. */
export async function readRunOneCompany(pool: Pick<Pool, "query">, runId: string): Promise<boolean> {
  const row = (await pool.query<{ basis: unknown }>("SELECT envelope_basis AS basis FROM core.run WHERE run_id = $1", [runId])).rows[0];
  return receiptIsOneCompany(row?.basis);
}

/**
 * The words of the points whose facts were read, by the contract's one rule: a looked-up point counts as checked when its locator is
 * one of `labels` (the run's kept quotes' codes) and a second AI agreed. `oneCompany`: the run's receipt says one company, so no word is
 * ever "Sure" (`trustOfPoint`'s limit). Keyed by lower-case node id; a point with no word is left out.
 */
export function trustWordsFrom(facts: readonly PointTrustFacts[], labels: ReadonlySet<string>, free: boolean, oneCompany: boolean): ReadonlyMap<string, TrustWord> {
  const words = new Map<string, TrustWord>();
  for (const point of facts) {
    const placed = trustOfPoint({ review: point.outcome === null ? null : { outcome: point.outcome }, staleness_state: point.staleness, way_of_knowing: point.wayOfKnowing,
      looked_up_checked: point.wayOfKnowing === "LOOKED_UP" && point.locator !== null && labels.has(point.locator) && point.outcome === "agree" },
    { free, fell: false, oneCompany });
    if (placed.trust !== null) words.set(point.nodeId.toLowerCase(), placed.trust);
  }
  return words;
}

/**
 * Each point's trust word, by the contract's one rule (`trustOfPoint`), keyed by lower-case node id: the report's PDF prints them beside
 * its points. A looked-up point counts as checked when its locator is one of the run's kept quotes' codes and a second AI agreed. A run
 * whose receipt says one company never has "Sure" (the run's own record is read for it). Unread points have no word (the caller lets a
 * failed read cost the words, never the report). Never in a writer's material: a word can change with time.
 */
export async function trustWordsOf(pool: Pool, runId: string, free: boolean, pointIds: readonly string[]): Promise<ReadonlyMap<string, TrustWord>> {
  if (pointIds.length === 0) return new Map();
  const facts = await readPointTrustFacts(pool, runId, pointIds);
  const quotes = await new PostgresPassageRetentionRepository(pool).readShownQuotes(runId);
  const labels = new Set((quotes ?? []).map((quote) => quote.label));
  return trustWordsFrom(facts, labels, free, await readRunOneCompany(pool, runId));
}
