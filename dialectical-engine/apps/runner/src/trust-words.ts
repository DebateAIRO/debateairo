import { receiptIsOneCompany } from "@debateai/budget";
import { trustOfPoint, type TrustRulePoint, type TrustWord } from "@debateai/contract";
import { PostgresPassageRetentionRepository, type Pool } from "@debateai/db";
import { LivenessRepository } from "@debateai/serve";

/**
 * What the trust rule reads of one point: how it is known, its locator, its second AI's newest outcome, how fresh it is, and the companies
 * of the AI that wrote it and of the AI that checked it (null: not on record, or nobody checked it).
 */
export type PointTrustFacts = Readonly<{ nodeId: string; wayOfKnowing: string; locator: string | null; outcome: string | null; staleness: string;
  writerMaker: string | null; checkerMaker: string | null }>;

/** A point's facts as the contract's rule takes them. `checked`: the server's flag that a looked-up point's page backs it. */
export function trustRulePointOf(facts: Pick<PointTrustFacts, "wayOfKnowing" | "outcome" | "staleness" | "writerMaker" | "checkerMaker">,
  checked: boolean): TrustRulePoint {
  const company = (maker: string | null) => maker === null ? null : { maker };
  return { review: facts.outcome === null ? null : { outcome: facts.outcome, reviewer_lineage: company(facts.checkerMaker) },
    maker_lineage: company(facts.writerMaker), staleness_state: facts.staleness, way_of_knowing: facts.wayOfKnowing, looked_up_checked: checked };
}

/** The trust rule's facts of each point named, as stored; a point not found is left out. */
export async function readPointTrustFacts(pool: Pool, runId: string, pointIds: readonly string[]): Promise<readonly PointTrustFacts[]> {
  if (pointIds.length === 0) return [];
  const liveness = new LivenessRepository(pool);
  const rows = (await pool.query<{ node_id: string; way_of_knowing: string; locator: string | null; relevant_as_of: Date; outcome: string | null;
    writer_maker: string | null; checker_maker: string | null }>(
    `SELECT node.node_id::text AS node_id, node.way_of_knowing, node.locator, node.relevant_as_of, review.outcome,
            writer.maker AS writer_maker, checker.maker AS checker_maker
       FROM core.node AS node
       LEFT JOIN LATERAL (SELECT outcome, review_raw_artifact_ref FROM ledger.node_review
         WHERE node_id = node.node_id ORDER BY at_seq DESC LIMIT 1) AS review ON true
       LEFT JOIN ledger.raw_artifact AS writer ON writer.raw_artifact_id = node.provenance_ref
       LEFT JOIN ledger.raw_artifact AS checker ON checker.raw_artifact_id = review.review_raw_artifact_ref
      WHERE node.run_id = $1 AND node.node_id = ANY($2::uuid[])`, [runId, [...pointIds]])).rows;
  const facts: PointTrustFacts[] = [];
  for (const row of rows) {
    const staleness = await liveness.readSubjectStaleness({ runId, subjectKind: "NODE", subjectRef: row.node_id, relevantAsOf: row.relevant_as_of });
    facts.push(Object.freeze({ nodeId: row.node_id, wayOfKnowing: row.way_of_knowing, locator: row.locator, outcome: row.outcome,
      staleness: staleness.state, writerMaker: row.writer_maker, checkerMaker: row.checker_maker }));
  }
  return facts;
}

/** Whether a run's receipt says it ran on the AIs of one company (`one_company`, the only record of that fact); false when unread. */
export async function readRunOneCompany(pool: Pick<Pool, "query">, runId: string): Promise<boolean> {
  const row = (await pool.query<{ basis: unknown }>("SELECT envelope_basis AS basis FROM core.run WHERE run_id = $1", [runId])).rows[0];
  return receiptIsOneCompany(row?.basis);
}

/**
 * What the rule says of a run's points, by lower-case node id: `words`, each point's trust word (a point with none is left out), and
 * `sameCompanyAgreed`, the points with no word that carry the grey mark: only an AI of their writer's own company checked them, and agreed.
 */
export type PointTrustWords = Readonly<{ words: ReadonlyMap<string, TrustWord>; sameCompanyAgreed: ReadonlySet<string> }>;

/**
 * The words and grey marks of the points whose facts were read, by the contract's one rule: a looked-up point counts as checked when its
 * locator is one of `labels` (the run's kept quotes' codes) and a second AI agreed. `oneCompany`: the run's receipt says one company.
 */
export function trustWordsFrom(facts: readonly PointTrustFacts[], labels: ReadonlySet<string>, free: boolean, oneCompany: boolean): PointTrustWords {
  const words = new Map<string, TrustWord>();
  const sameCompanyAgreed = new Set<string>();
  for (const point of facts) {
    const checked = point.wayOfKnowing === "LOOKED_UP" && point.locator !== null && labels.has(point.locator) && point.outcome === "agree";
    const placed = trustOfPoint(trustRulePointOf(point, checked), { free, fell: false, oneCompany });
    if (placed.trust !== null) words.set(point.nodeId.toLowerCase(), placed.trust);
    if (placed.mark === "SAME_COMPANY_AGREED") sameCompanyAgreed.add(point.nodeId.toLowerCase());
  }
  return Object.freeze({ words, sameCompanyAgreed });
}

/**
 * Each point's trust word or grey mark, by the contract's one rule (`trustOfPoint`): the report's PDF prints them beside its points. A
 * looked-up point counts as checked when its locator is one of the run's kept quotes' codes and a second AI agreed. Who checked each point
 * decides whether an agreement gives it a word or the grey mark. Unread points have neither (the caller lets a failed read cost the
 * words, never the report). Never in a writer's material: a word can change with time.
 */
export async function trustWordsOf(pool: Pool, runId: string, free: boolean, pointIds: readonly string[],
  reads: TrustWordReads = postgresTrustWordReads(pool)): Promise<PointTrustWords> {
  if (pointIds.length === 0) return Object.freeze({ words: new Map<string, TrustWord>(), sameCompanyAgreed: new Set<string>() });
  const facts = await reads.facts(runId, pointIds);
  const labels = new Set(await reads.quoteLabels(runId));
  return trustWordsFrom(facts, labels, free, await reads.oneCompany(runId));
}

/** What the report's words are read from: the points' facts, the run's kept quotes' codes, and whether its receipt says one company. */
export type TrustWordReads = Readonly<{
  facts: (runId: string, pointIds: readonly string[]) => Promise<readonly PointTrustFacts[]>;
  quoteLabels: (runId: string) => Promise<readonly string[]>;
  oneCompany: (runId: string) => Promise<boolean>;
}>;

/** The reads on the runner's pool. */
export function postgresTrustWordReads(pool: Pool): TrustWordReads {
  return Object.freeze({
    facts: (runId: string, pointIds: readonly string[]) => readPointTrustFacts(pool, runId, pointIds),
    quoteLabels: async (runId: string) => ((await new PostgresPassageRetentionRepository(pool).readShownQuotes(runId)) ?? []).map((quote) => quote.label),
    oneCompany: (runId: string) => readRunOneCompany(pool, runId)
  });
}
