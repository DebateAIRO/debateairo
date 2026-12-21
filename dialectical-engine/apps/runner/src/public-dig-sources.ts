import { WEB_CONTRACT_LIMITS, trustOfPoint, type Node, type PublicDigCheckedPoint, type PublicDigSource, type WebSource } from "@debateai/contract";
import {
  PostgresPassageRetentionRepository, PostgresWebEvidenceRepository, WEB_EVIDENCE_CARRIERS, WEB_SHOWN_QUOTE_CARRIER, decryptLeasedContentForRun,
  prepareLeasedContentEncryptionForRun, type CryptoEnvelope, type Pool
} from "@debateai/db";
import { citedCodesOf, lookedUpChecked, serveWebEvidence } from "@debateai/serve";
import { readPointTrustFacts, readRunOneCompany, type PointTrustFacts } from "./trust-words.js";

/**
 * THE SOURCES UNDER A PUBLIC DIG'S PATHS. While a dig argues, the web step labels each checked extract it keeps "S<path>-<n>" ("S1-22"), and the
 * arguing AIs cite those codes: in a point's locator, and often in the point's own words too. When the dig goes on a public page its points go
 * there as plain text, so every code they cite is looked up here among the dig's own kept extracts and listed beside the path, as a first
 * debate's point lists its sources (the same shape, the same 120-character quote, the same page fields). Each point the contract's one rule
 * calls "Sure" (checked against the served page its locator names, a second AI agreeing) is named by its place and that page's code, so
 * the page marks it as a first debate's is, with that page.
 * Rules this file keeps:
 *  - a code is looked up only in its own dig: every dig starts again at S1-1, so one dig's "S1-3" says nothing about another's;
 *  - a code that names no kept extract of the dig (a code the AI got wrong, or an extract whose page or quote could not be read) is left out,
 *    never made up;
 *  - the quotes are the dig's shown quotes (kept for good), so the list is the same whenever it is made, before or after the passages go.
 */

/** One of the dig's paths as the page shows it: its points in the page's order, each with the locator its point was argued with. */
export type DigPathCitations = Readonly<{ positionRef: string; points: readonly Readonly<{ text: string; locator: string | null }>[] }>;

/**
 * Each path's sources, by its position ref: every code its points cite that names one of the dig's checked extracts (`checked`, by code), in the
 * order the points first cite them, with the places (from 1) of the points that cite it. A path that cites none has an empty list.
 */
export function publicDigSourcesOf(paths: readonly DigPathCitations[], checked: ReadonlyMap<string, WebSource>): ReadonlyMap<string, readonly PublicDigSource[]> {
  const result = new Map<string, readonly PublicDigSource[]>();
  for (const path of paths) {
    const citedBy = new Map<string, number[]>();
    path.points.forEach((point, at) => {
      const place = at + 1;
      // The page lists at most this many points; a place past it names no point there.
      if (place > WEB_CONTRACT_LIMITS.publicPointsMax) return;
      for (const code of citedCodesOf(point)) citedBy.set(code, [...(citedBy.get(code) ?? []), place]);
    });
    const listed = [...citedBy].flatMap(([code, places]) => {
      const source = checked.get(code);
      return source === undefined ? [] : [Object.freeze({ ...source, cited_by: Object.freeze(places) }) as PublicDigSource];
    });
    result.set(path.positionRef, Object.freeze(listed.slice(0, WEB_CONTRACT_LIMITS.publicDigPathSourcesMax)));
  }
  return result;
}

/** Each point's locator, by its node id (the dig's own points are its nodes); a point with no locator, or none stored, is absent. */
export async function readPointLocators(pool: Pool, runId: string, pointIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (pointIds.length === 0) return new Map();
  const rows = (await pool.query<{ node_id: string; locator: string | null }>(
    "SELECT node_id::text AS node_id, locator FROM core.node WHERE run_id = $1 AND node_id = ANY($2::uuid[])", [runId, [...pointIds]])).rows;
  return new Map(rows.flatMap((row) => row.locator === null ? [] : [[row.node_id.toLowerCase(), row.locator] as const]));
}

/**
 * Every checked extract the run kept, by its code, as the answer serves a source (`serveWebEvidence`): the shown quote, else the extract while
 * it is still stored, cut to 120 characters; the page's title, site, link, date and reader 1's note. Opened under the run's own key, so a run
 * whose key is gone throws. Empty when the run kept no search.
 */
export async function readCheckedSourcesOfRun(pool: Pool, runId: string): Promise<ReadonlyMap<string, WebSource>> {
  const [stored, shownQuotes] = await Promise.all([new PostgresWebEvidenceRepository(pool).read(runId),
    new PostgresPassageRetentionRepository(pool).readShownQuotes(runId)]);
  if (stored === null || stored.searches.length === 0) return new Map();
  const cipher = await prepareLeasedContentEncryptionForRun(pool, runId);
  try {
    const open = (carrier: (typeof WEB_EVIDENCE_CARRIERS)[keyof typeof WEB_EVIDENCE_CARRIERS] | typeof WEB_SHOWN_QUOTE_CARRIER, id: string,
      envelope: CryptoEnvelope | null): unknown => decryptLeasedContentForRun<unknown>(cipher, carrier, id, envelope, null);
    const quotes = shownQuotes ?? [];
    const served = serveWebEvidence({ plan: null, evidence: {
      searches: stored.searches.map((search) => ({ searchId: search.search_id, pathRef: search.path_ref, outcome: search.outcome })),
      pages: stored.pages.map((page) => ({ pageId: page.page_id, searchId: page.search_id, rank: page.rank, readDepth: page.read_depth,
        about: open(WEB_EVIDENCE_CARRIERS.page, page.page_id, page.content) })),
      readings: stored.readings.map((reading) => ({ pageId: reading.page_id, reader: reading.reader, outcome: reading.outcome,
        line: reading.reader === 1 && reading.outcome === "READ" ? open(WEB_EVIDENCE_CARRIERS.reading, reading.reading_id, reading.content) : null })),
      extracts: [...quotes.map((quote) => ({ pageId: quote.page_id, pathRef: quote.path_ref, label: quote.label,
        quote: open(WEB_SHOWN_QUOTE_CARRIER, quote.extract_id, quote.content) })),
      ...stored.extracts.filter((extract) => !quotes.some((quote) => quote.extract_id === extract.extract_id))
        .map((extract) => ({ pageId: extract.page_id, pathRef: extract.path_ref, label: extract.label,
          quote: open(WEB_EVIDENCE_CARRIERS.extract, extract.extract_id, extract.content) }))],
      picks: stored.picks.map((pick) => ({ pathRef: pick.path_ref, rank: pick.rank, pageId: pick.page_id })),
      researched: stored.researched.map((chosen) => ({ pageId: chosen.page_id, pathRef: chosen.path_ref, outcome: chosen.outcome }))
    } });
    await cipher.assertLive();
    return served?.sources ?? new Map();
  } finally {
    await cipher.close();
  }
}

/**
 * Each path's checked points, by its position ref: each point the contract's one rule (`trustOfPoint`) calls "Sure", by its place (from 1,
 * as `cited_by` counts them) and the code its locator names. The rule is fed as the answer's own points are (`lookedUpChecked`): the
 * locator is one of the dig's SERVED sources (`readCheckedSourcesOfRun`, the map `serveWebEvidence` builds), a second AI agreed, and the
 * point is fresh. A Free dig never has one. A path with none is absent.
 */
export async function readPublicDigChecked(pool: Pool, digRunId: string, free: boolean,
  paths: readonly Readonly<{ positionRef: string; points: readonly Readonly<{ id: string }>[] }>[],
  reads: PublicDigCheckedReads = postgresPublicDigCheckedReads(pool)): Promise<ReadonlyMap<string, readonly PublicDigCheckedPoint[]>> {
  const ids = paths.flatMap((path) => path.points.map((point) => point.id));
  if (ids.length === 0) return new Map();
  const facts = await reads.facts(digRunId, ids);
  const served = await reads.served(digRunId);
  // A dig run on the AIs of one company (its own receipt) has no "Sure" point, so nothing is marked checked.
  return publicDigCheckedOf(paths, facts, served, free, await reads.oneCompany(digRunId));
}

/** What a public dig's checked marks are read from: its points' facts, its served sources, and whether its receipt says one company. */
export type PublicDigCheckedReads = Readonly<{
  facts: (runId: string, pointIds: readonly string[]) => Promise<readonly PointTrustFacts[]>;
  served: (runId: string) => Promise<ReadonlyMap<string, WebSource>>;
  oneCompany: (runId: string) => Promise<boolean>;
}>;

/** The reads on the runner's pool. */
export function postgresPublicDigCheckedReads(pool: Pool): PublicDigCheckedReads {
  return Object.freeze({
    facts: (runId: string, pointIds: readonly string[]) => readPointTrustFacts(pool, runId, pointIds),
    served: (runId: string) => readCheckedSourcesOfRun(pool, runId),
    oneCompany: (runId: string) => readRunOneCompany(pool, runId)
  });
}

/** The checked points of each path, from the points' facts and the dig's served sources, within the page's number of points. */
export function publicDigCheckedOf(paths: readonly Readonly<{ positionRef: string; points: readonly Readonly<{ id: string }>[] }>[],
  facts: readonly PointTrustFacts[], served: ReadonlyMap<string, WebSource>, free: boolean, oneCompany = false): ReadonlyMap<string, readonly PublicDigCheckedPoint[]> {
  const byId = new Map(facts.map((point) => [point.nodeId.toLowerCase(), point] as const));
  const result = new Map<string, readonly PublicDigCheckedPoint[]>();
  for (const path of paths) {
    const marks = path.points.flatMap((point, at): PublicDigCheckedPoint[] => {
      const fact = byId.get(point.id.toLowerCase());
      if (fact === undefined || fact.locator === null || at + 1 > WEB_CONTRACT_LIMITS.publicPointsMax) return [];
      const review = fact.outcome === null ? null : { outcome: fact.outcome };
      const checked = lookedUpChecked({ way_of_knowing: fact.wayOfKnowing as Node["way_of_knowing"], locator: fact.locator, review }, served);
      const placed = trustOfPoint({ review, staleness_state: fact.staleness, way_of_knowing: fact.wayOfKnowing, looked_up_checked: checked },
        { free, fell: false, oneCompany });
      return placed.basis === "WEB_CHECKED_AND_AGREED" ? [Object.freeze({ place: at + 1, extract_id: fact.locator })] : [];
    });
    if (marks.length > 0) result.set(path.positionRef, Object.freeze(marks));
  }
  return result;
}

/** The dig's sources for its paths as the page shows them: its points' locators read, its checked extracts opened, every cited code looked up. */
export async function readPublicDigSources(pool: Pool, digRunId: string,
  paths: readonly Readonly<{ positionRef: string; points: readonly Readonly<{ id: string; text: string }>[] }>[]): Promise<ReadonlyMap<string, readonly PublicDigSource[]>> {
  const locators = await readPointLocators(pool, digRunId, paths.flatMap((path) => path.points.map((point) => point.id)));
  const checked = await readCheckedSourcesOfRun(pool, digRunId);
  return publicDigSourcesOf(paths.map((path) => ({ positionRef: path.positionRef,
    points: path.points.map((point) => ({ text: point.text, locator: locators.get(point.id.toLowerCase()) ?? null })) })), checked);
}
