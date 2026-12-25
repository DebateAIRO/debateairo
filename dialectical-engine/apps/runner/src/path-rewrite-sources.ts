import {
  PATH_ID_PATTERN, PathSettlesSchema, PublicMaterialSchema, PurposeLinesSchema, purposeLinesMaterial, readingLevelOf, StoryBodySchema, StoryFateSchema,
  parseEndGamePlace, type NotebookEntry, type PathOutcome,
  type PathSettles, type PublicMaterial,
  type PurposeLines, type StoryFate
} from "@debateai/contract";
import {
  PATH_REWRITE_CARRIER, PATH_UPDATE_CARRIER, PUBLIC_DIG_INPUT_CARRIER, PUBLIC_MATERIAL_CARRIER, PostgresDigModelRunnerRepository, PostgresDigPicksRunnerRepository, PostgresPassageRetentionRepository,
  PostgresPathResultsRepository, PostgresPublicDebateRunnerRepository, PostgresPublicTreeRunnerRepository, PostgresStartPathsStore,
  PostgresTreeUpdateRunnerRepository, PostgresWebEvidenceRepository, RUN_PURPOSE_LINES_CARRIER, RunRepository, WEB_EVIDENCE_CARRIERS, WEB_SHOWN_QUOTE_CARRIER,
  decryptContentForRun, decryptLeasedContentForRun, prepareLeasedContentEncryptionForRun,
  withRunContentLease, type CryptoEnvelope, type PathLineEntry, type Pool, type StoredStartPathSet
} from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { readStoryEnrichment } from "@debateai/story";
import type { DossierText } from "./investigation-dossier.js";
import { ownPageLineOf, ownPageRowsOf, ownerOfRun } from "./own-page-rows.js";
import { outcomeWithIdsHere } from "./path-outcomes.js";
import type {
  PathRewriteDigPath, PathRewriteExtract, PathRewriteParentPath, PathRewritePoint
} from "./path-rewrite-material.js";
import type { PathRewriteDig, PathRewriteSources, PathRewriteStoredInput } from "./path-rewrite.js";
import { digEndGameOfAskContract } from "./result-debate.js";

/**
 * THE PATH REWRITE'S SOURCES IN POSTGRESQL (dig-model revision task W3-7): what `runDigPathRewrite` and the sweep read
 * besides the settled run's snapshot, on the runner's pool (debateai_runtime), each sealed value opened under its own
 * run's key. Every read is deterministic for the same stored rows, so a rewrite run again sends the same prompts.
 *  - `digOf`: 0135's picks (null for a run that keeps none, or whose picks hang under the main question: it gets its
 *    story), 0134's level, the dig's own ask (Free, the reading level) and the main question: the investigation's first
 *    debate's question, found by walking the picks' parents up (a debate with no pick set is the first). The main
 *    question's place, time and purpose lines (R22 decision 5): 0138's, written at its ask; an old debate has none; the locked
 *    question language: not read here (null: the reply's language is checked against the question line).
 *    The walk never leaves the digger's own runs: a debate on the way up that belongs to someone else stops it unread, and one
 *    of the digger's own public digs is as far as it goes. Above that dig is a public debate, which a private dig reads the way
 *    the public lane does (public-tree-sources.ts): the main question is that dig's copy of the page, with no place, time or
 *    purpose lines, and nothing of the debate's author's own run.
 *    The entry a dig was started from is read from the notes of that version only while they may be read for the author (`holdsNotesOf`); else the dig
 *    is said to start from what the person picked.
 *  - `parentPathOf`: the path on the parent's latest story (its line and fate; the map's path ids, "<ref>#2" for a
 *    position argued twice), its text replaced by the base rewrite's (0134, opened under that dig's key) when there is
 *    one; its points are the story path's points (each node's own words), each pointing at the point it argues when that
 *    point is on the path too (core.edge), disputed when the second AI disputed it (ledger.node_review), no trust word;
 *    and only the checked extracts their locators name (0132, W3-3's rule). V4 start step, Task 55: on a path debate the
 *    path is named by its id b<n>, and the point left out is that path's root in force (0160), its own answer. Task 55b: with
 *    no rewrite or climb written on it yet, a path b<n>'s text is its answer so far (0160; a FAILED one: its question, SET_ASIDE).
 *    A path b<n> of a first path debate needs no story: its points are every point under its root in force (`pointsUnderRoot`,
 *    the report's own read), so a rewrite sees the whole path and a debate whose story failed can still be dug.
 *    Asked with `items` (a dig that carries the end game's mark): the text and what the path settles are read from the rows of the path that
 *    stand on the author's own page (own-page-rows.ts `ownPageLineOf`, the one place that decides it), up to the base: its text from the newest
 *    of them, its items from the newest that says so in items, else from its answer so far (`settlesOnTheLine`); and the debate's other paths.
 *    A row left out is never opened. The base a writer names to the database is still the whole line's.
 *  - `pathRootsOf`: a run's roots in force (0160), each by its path id; none for a run that is no path debate.
 *  - `digExtractsOf`: the same extract rule on the dig's own points, whose passages it may read (decision 6).
 *  - `recordInput` / `storedInputOf`: 0135's identity.path_rewrite_input, the dig's own paths as `{ v: 2, dig_paths }`.
 *  - `ownWhatChangedOf`: what the dig's own finished rewrite (0134) says it changed, opened under the dig's key; null when it has
 *    none finished.
 *  - `parentCodesOf`: clear codes only, for a FAILED row (the base rewrite's version and fate, else the story's).
 */

const LOCATOR_EXTRACT_IDS = /(?<![A-Za-z0-9])S[0-9]{1,4}-[0-9]{1,4}(?![0-9])/gu;
/** R22 (decision 7): version 2 keeps no quote: a passage stored here would outlive the wipe. It is read back by its label. */
const INPUT_VERSION = 2;
const DIG_CHAIN_MAX = 12;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const unread = (what: string): never => { throw new TypedDomainError("PATH_REWRITE_SOURCE_UNREAD", what); };

type StoryPathRead = Readonly<{ answerVersion: number; positionNodeId: string; line: string; fate: StoryFate; nodeRefs: readonly string[] }>;

/** The parent's latest story path with the map's id `pathId`; null when the parent has no story or no such path. */
async function storyPathOf(pool: Pool, runId: string, pathId: string): Promise<StoryPathRead | null> {
  const row = (await pool.query<{ story_id: string; answer_version: number; content: unknown; content_ciphertext: CryptoEnvelope | null }>(
    `SELECT story.story_id::text AS story_id, story.answer_version, story.content, story.content_ciphertext
       FROM serve.answer_story AS story
      WHERE story.run_id = $1
      ORDER BY story.answer_version DESC, story.created_at DESC
      LIMIT 1`, [runId])).rows[0];
  if (row === undefined) return null;
  const content = await withRunContentLease(pool, [runId], () =>
    decryptContentForRun<unknown>(pool, runId, "serve.answer_story", row.story_id, row.content_ciphertext, row.content));
  const body = StoryBodySchema.nullable().safeParse(isRecord(content) ? content.body : undefined);
  if (!body.success || body.data === null) return null;
  const seen = new Map<string, number>();
  for (const path of body.data.short.paths) {
    const times = (seen.get(path.position_ref) ?? 0) + 1;
    seen.set(path.position_ref, times);
    if ((times === 1 ? path.position_ref : `${path.position_ref}#${String(times)}`) !== pathId) continue;
    return Object.freeze({ answerVersion: Number(row.answer_version), positionNodeId: path.position_ref, line: path.line, fate: path.fate,
      nodeRefs: Object.freeze([...path.node_refs]) });
  }
  return null;
}

/**
 * What each point's locator names, in the locator's order, each once, with reader 1's note on its page. Decision 6:
 * "PASSAGE" is the dig's own rewrite right after it: the checked extract while it is stored (0139 holds it until that
 * rewrite is written), else its shown quote. "SHOWN" is every older debate's: only the shown quote, whether or not its
 * passages are still stored, so what a later prompt reads never depends on when the sweep ran.
 */
async function extractsOfPoints(pool: Pool, runId: string, pointIds: readonly string[], read: "PASSAGE" | "SHOWN"): Promise<ReadonlyMap<string, readonly PathRewriteExtract[]>> {
  const result = new Map<string, PathRewriteExtract[]>();
  if (pointIds.length === 0) return result;
  const located = (await pool.query<{ node_id: string; locator: string | null }>(
    "SELECT node_id::text AS node_id, locator FROM core.node WHERE run_id = $1 AND node_id = ANY($2::uuid[])", [runId, [...pointIds]])).rows;
  const named = located.flatMap((row) => [...new Set(row.locator?.match(LOCATOR_EXTRACT_IDS) ?? [])].map((label) => ({ pointId: row.node_id, label })));
  if (named.length === 0) return result;
  const evidence = await new PostgresWebEvidenceRepository(pool).read(runId);
  const shownQuotes = (await new PostgresPassageRetentionRepository(pool).readShownQuotes(runId)) ?? [];
  if (evidence === null || shownQuotes.length === 0) return result;
  const callerId = new Map(pointIds.map((id) => [id.toLowerCase(), id] as const));
  const cipher = await prepareLeasedContentEncryptionForRun(pool, runId);
  try {
    for (const { pointId, label } of named) {
      const shown = shownQuotes.find((candidate) => candidate.label === label);
      const page = shown === undefined ? undefined : evidence.pages.find((candidate) => candidate.page_id === shown.page_id);
      if (shown === undefined || page === undefined) continue;
      const extract = read === "PASSAGE" ? evidence.extracts.find((candidate) => candidate.label === label) : undefined;
      const quote = extract === undefined
        ? decryptLeasedContentForRun<unknown>(cipher, WEB_SHOWN_QUOTE_CARRIER, shown.extract_id, shown.content, null)
        : decryptLeasedContentForRun<unknown>(cipher, WEB_EVIDENCE_CARRIERS.extract, extract.extract_id, extract.content, null);
      const about = decryptLeasedContentForRun<unknown>(cipher, WEB_EVIDENCE_CARRIERS.page, page.page_id, page.content, null);
      if (!isRecord(quote) || typeof quote.quote !== "string" || !isRecord(about) || typeof about.site !== "string") continue;
      const reading = evidence.readings.find((candidate) => candidate.page_id === page.page_id && candidate.reader === 1 && candidate.outcome === "READ" && candidate.content !== null);
      const opened = reading === undefined ? null : decryptLeasedContentForRun<unknown>(cipher, WEB_EVIDENCE_CARRIERS.reading, reading.reading_id, reading.content, null);
      const id = callerId.get(pointId.toLowerCase()) ?? pointId;
      result.set(id, [...(result.get(id) ?? []), Object.freeze({ pointId: id, label, site: about.site,
        title: typeof about.title === "string" ? about.title : null, quote: quote.quote,
        ...(isRecord(opened) && typeof opened.note === "string" && opened.note !== "" ? { note: opened.note } : {}),
        // Task 28d: a complete example, whole; the shown quote is short already.
        ...(extract !== undefined && quote.example === true ? { example: true as const } : {}) })]);
    }
    await cipher.assertLive();
  } finally {
    await cipher.close();
  }
  return result;
}

/** The story path's points: each node's own words, in the story's order, the point it argues when that one is here too. */
export async function pointsOf(pool: Pool, runId: string, nodeIds: readonly string[]): Promise<readonly PathRewritePoint[]> {
  if (nodeIds.length === 0) return [];
  const nodes = (await pool.query<{ node_id: string; claim_text: string; content_ciphertext: CryptoEnvelope | null }>(
    "SELECT node_id::text AS node_id, claim_text, content_ciphertext FROM core.node WHERE run_id = $1 AND node_id = ANY($2::uuid[])",
    [runId, [...nodeIds]])).rows;
  const edges = (await pool.query<{ source_node_id: string; target_node_id: string; polarity: "support" | "attack" }>(
    `SELECT edge.source_node_id::text AS source_node_id, edge.target_node_id::text AS target_node_id, edge.polarity
       FROM core.edge AS edge
      WHERE edge.run_id = $1 AND edge.source_node_id = ANY($2::uuid[]) AND edge.target_node_id IS NOT NULL
      ORDER BY edge.edge_id`, [runId, [...nodeIds]])).rows;
  const reviews = (await pool.query<{ node_id: string; outcome: string }>(
    `SELECT review.node_id::text AS node_id, review.outcome FROM ledger.node_review AS review
      WHERE review.run_id = $1 AND review.node_id = ANY($2::uuid[]) ORDER BY review.at_seq`, [runId, [...nodeIds]])).rows;
  const disputed = new Map<string, boolean>();
  for (const review of reviews) disputed.set(review.node_id.toLowerCase(), review.outcome === "dispute");
  const here = new Set(nodeIds.map((id) => id.toLowerCase()));
  const texts = await withRunContentLease(pool, [runId], async () => {
    const cipher = await prepareLeasedContentEncryptionForRun(pool, runId);
    try {
      return new Map(nodes.map((node) => {
        const opened = decryptLeasedContentForRun<unknown>(cipher, "core.node", node.node_id, node.content_ciphertext, { claimText: node.claim_text });
        return [node.node_id.toLowerCase(), isRecord(opened) && typeof opened.claimText === "string" ? opened.claimText : unread("core.node")] as const;
      }));
    } finally {
      await cipher.close();
    }
  });
  return Object.freeze(nodeIds.flatMap((id) => {
    const text = texts.get(id.toLowerCase());
    if (text === undefined) return [];
    const edge = edges.find((candidate) => candidate.source_node_id.toLowerCase() === id.toLowerCase());
    const on = edge !== undefined && here.has(edge.target_node_id.toLowerCase())
      ? nodeIds.find((other) => other.toLowerCase() === edge.target_node_id.toLowerCase())! : null;
    return [Object.freeze({ id, text, onId: on, side: edge === undefined ? null : edge.polarity === "support" ? "for" as const : "against" as const,
      trust: null, disputed: disputed.get(id.toLowerCase()) === true })];
  }));
}

/**
 * V4 start step, Task 55b: every point under a path's root, following the arrows from the root down (core.edge, in edge order), each
 * right after the one it argues, the root itself left out (it is the path's own answer); each read as `pointsOf` reads a story path's.
 */
export async function pointsUnderRoot(pool: Pool, runId: string, rootNodeId: string): Promise<readonly PathRewritePoint[]> {
  const edges = (await pool.query<{ source_node_id: string; target_node_id: string }>(
    `SELECT edge.source_node_id::text AS source_node_id, edge.target_node_id::text AS target_node_id
       FROM core.edge AS edge
      WHERE edge.run_id = $1 AND edge.target_node_id IS NOT NULL
      ORDER BY edge.edge_id`, [runId])).rows;
  const ordered: string[] = [];
  const seen = new Set([rootNodeId.toLowerCase()]);
  const visit = (target: string): void => {
    for (const edge of edges) {
      if (edge.target_node_id.toLowerCase() !== target.toLowerCase() || seen.has(edge.source_node_id.toLowerCase())) continue;
      seen.add(edge.source_node_id.toLowerCase());
      ordered.push(edge.source_node_id);
      visit(edge.source_node_id);
    }
  };
  visit(rootNodeId);
  return pointsOf(pool, runId, ordered);
}

/**
 * The id each point of a debate has now. A copy that takes a debate on saves its points anew, each from the reply it came from (`provenance_ref`), and
 * an answer an earlier copy stored names that copy's points. The replay book tells that inside a run (`nodeIdHere`); this reads the same from the rows,
 * for a debate that is over. A point that was not saved again keeps the id it has.
 */
async function pointIdsNowOf(pool: Pool, runId: string): Promise<(nodeId: string) => string> {
  const rows = (await pool.query<{ before: string; now: string }>(
    `SELECT earlier.node_id::text AS before, node.node_id::text AS now
       FROM core.node AS earlier
       JOIN core.node AS node ON node.run_id = earlier.run_id AND node.provenance_ref = earlier.provenance_ref AND node.generation_status <> 'stale'
      WHERE earlier.run_id = $1 AND earlier.generation_status = 'stale'
      ORDER BY node.created_at_seq`, [runId])).rows;
  const now = new Map(rows.map((row) => [row.before.toLowerCase(), row.now] as const));
  return (nodeId) => now.get(nodeId.toLowerCase()) ?? nodeId;
}

/** Each path's own verdict, its answer so far's fate, for the paths answered (a FAILED one has none). */
function verdictsOf(outcomes: ReadonlyMap<string, PathOutcome>): ReadonlyMap<string, StoryFate> {
  return new Map([...outcomes].flatMap(([pathId, outcome]) => outcome.state !== "FAILED" && outcome.text !== null ? [[pathId, outcome.text.fate] as const] : []));
}

/** A path-debate dig's own paths' verdicts, by path id (0160's answers so far); none for an R22 dig. */
export async function digVerdictsOf(pool: Pool, runId: string): Promise<ReadonlyMap<string, StoryFate>> {
  return verdictsOf(await new PostgresPathResultsRepository(pool).readPathOutcomes(runId));
}

/**
 * A path-debate dig's own paths from what its settled run stored, not from its snapshot: each root in force (0160, not stale), by
 * its path id, its claim the path's statement, every point under it (`pointsUnderRoot`), each point's checked extracts read by label.
 * `answered`: one of its paths has a finished answer so far, so the dig has something to write back. Nothing in force: none.
 */
export async function storedResultDigPathsOf(pool: Pool, runId: string): Promise<Readonly<{ digPaths: readonly PathRewriteDigPath[]; answered: boolean }>> {
  const results = new PostgresPathResultsRepository(pool);
  const outcomes = await results.readPathOutcomes(runId);
  const answered = [...outcomes.values()].some((outcome) => outcome.state === "READY" || outcome.state === "READY_WITH_RESERVATION");
  const verdicts = verdictsOf(outcomes);
  const roots = (await results.readPathRoots(runId)).filter((root) => !root.stale);
  const digPaths: PathRewriteDigPath[] = [];
  const claimed = new Set<string>();
  for (const root of roots) {
    const [statement] = await pointsOf(pool, runId, [root.rootNodeId]);
    if (statement === undefined) continue;
    claimed.add(root.rootNodeId.toLowerCase());
    const points = (await pointsUnderRoot(pool, runId, root.rootNodeId)).filter((point) => !claimed.has(point.id.toLowerCase()));
    for (const point of points) claimed.add(point.id.toLowerCase());
    // A point that argues the root itself has no `onId` (the root is not among the points), as the snapshot's walk gives it.
    const under = points;
    const extracts = await extractsOfPoints(pool, runId, under.map((point) => point.id), "PASSAGE");
    const ids = new Set(under.map((point) => point.id));
    const verdict = verdicts.get(root.pathId);
    digPaths.push(Object.freeze({ positionRef: root.pathId, statement: statement.text, points: Object.freeze(under),
      extracts: Object.freeze(under.flatMap((point) => extracts.get(point.id) ?? []).filter((entry) => ids.has(entry.pointId))),
      ...(verdict === undefined ? {} : { verdict }) }));
  }
  return Object.freeze({ digPaths: Object.freeze(digPaths), answered });
}

function storedPoint(value: unknown): PathRewritePoint {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.text !== "string"
    || !(value.onId === null || typeof value.onId === "string") || !(value.side === null || value.side === "for" || value.side === "against")
    || !(value.trust === null || typeof value.trust === "string") || typeof value.disputed !== "boolean") return unread("point");
  return Object.freeze({ id: value.id, text: value.text, onId: value.onId, side: value.side, trust: value.trust, disputed: value.disputed });
}
function storedExtractPoint(value: unknown): string {
  if (!isRecord(value) || typeof value.pointId !== "string" || typeof value.label !== "string") return unread("extract");
  return value.pointId;
}
/**
 * 0135's stored dig paths, checked member by member (the same objects `pathRewriteDigPathsOf` built), with each path's
 * extracts read again by `extractsOf` (stored as labels only): the same bytes while the dig's passages are held.
 */
export function storedDigPathsOf(value: unknown, extractsOf: ReadonlyMap<string, readonly PathRewriteExtract[]> = new Map()): readonly PathRewriteDigPath[] {
  if (!isRecord(value) || value.v !== INPUT_VERSION || !Array.isArray(value.dig_paths)) return unread("input");
  return Object.freeze(value.dig_paths.map((path: unknown) => {
    if (!isRecord(path) || typeof path.positionRef !== "string" || typeof path.statement !== "string"
      || !Array.isArray(path.points) || !Array.isArray(path.extracts)) return unread("dig path");
    const cited = new Set(path.extracts.map(storedExtractPoint));
    const points = Object.freeze(path.points.map(storedPoint));
    const verdict = path.verdict === undefined ? null : StoryFateSchema.safeParse(path.verdict);
    if (verdict !== null && !verdict.success) return unread("dig path");
    return Object.freeze({ positionRef: path.positionRef, statement: path.statement, points,
      extracts: Object.freeze(points.flatMap((point) => cited.has(point.id) ? extractsOf.get(point.id) ?? [] : [])),
      ...(verdict === null ? {} : { verdict: verdict.data }) });
  }));
}

/** R22 decisions 5 and 29: a debate's step-2 lines, opened under its own key; null when it has none (an old debate). */
export async function purposeLinesOf(pool: Pool, runId: string): Promise<PurposeLines | null> {
  const sealed = await new PostgresTreeUpdateRunnerRepository(pool).readPurposeLines(runId);
  if (sealed === null) return null;
  const opened = await withRunContentLease(pool, [runId], () => decryptContentForRun<unknown>(pool, runId, RUN_PURPOSE_LINES_CARRIER, runId, sealed, null));
  const parsed = PurposeLinesSchema.safeParse(opened);
  return parsed.success ? parsed.data : null;
}

/**
 * V4 start step, Task 55b: a path debate's path b<n> before any rewrite or climb: its answer so far (its line, summary and fate); a FAILED
 * one is named as not finished (its question, SET_ASIDE). Null when no answer so far is stored for it (the story's line stands).
 */
export function pathOutcomeBaseOf(set: StoredStartPathSet, outcomes: ReadonlyMap<string, PathOutcome>, pathId: string):
  Readonly<{ line: string; summary: string | null; fate: StoryFate }> | null {
  const outcome = outcomes.get(pathId);
  if (outcome === undefined) return null;
  if (outcome.state !== "FAILED" && outcome.text !== null) {
    return Object.freeze({ line: outcome.text.line, summary: outcome.text.summary, fate: outcome.text.fate });
  }
  const question = set.paths.find((path) => path.pathId === pathId)?.question;
  return question === undefined ? null : Object.freeze({ line: question, summary: null, fate: "SET_ASIDE" as const });
}

/**
 * The words of a path-debate dig's picks that it found something on, each pick by the dig's own path that argued it (`viewpoints`): never one whose path
 * failed; and, when some path settled something, only those. When none did, what the dig settled cannot be laid to one of them, so each answered one counts.
 */
export function picksFoundOn(set: Pick<StoredStartPathSet, "paths">, outcomes: ReadonlyMap<string, PathOutcome>, picks: readonly Readonly<{ pickNo: number; text: string }>[]): readonly string[] {
  const outcomesOf = (pickNo: number) => set.paths.filter((path) => path.viewpoints.some((viewpoint) => viewpoint.pickNo === pickNo)).map((path) => outcomes.get(path.pathId));
  const didSettle = (outcome: PathOutcome | undefined): boolean => (outcome?.settles === undefined ? (outcome?.settled ?? "").trim() !== "" : outcome.settles.items.length > 0);
  const answered = picks.filter(({ pickNo }) => { const own = outcomesOf(pickNo); return own.length === 0 || own.some((outcome) => outcome?.state !== "FAILED"); });
  const settled = answered.filter(({ pickNo }) => outcomesOf(pickNo).some(didSettle));
  return Object.freeze((settled.length > 0 ? settled : answered).map((pick) => pick.text));
}

/**
 * What a path settles, item by item: the newest of its rows that holds items (`rows`: the opened contents of its finished rewrites and climbs up
 * to the base, newest first; a row without items, written while the switch was off or before this release, is passed over and the path keeps the
 * items it had), else its answer so far (`outcome`). Null: it never settled anything. Undefined: a text only, since a row or the answer so far
 * holds a text without items, items that do not read, or cannot be opened (null in `rows`).
 */
export function settlesOnTheLine(rows: readonly unknown[], outcome: Readonly<{ settled?: string | undefined; settles?: unknown }> | null): PathSettles | null | undefined {
  const read = (settles: unknown): PathSettles | undefined => {
    const parsed = PathSettlesSchema.safeParse(settles);
    return parsed.success ? parsed.data : undefined;
  };
  for (const row of rows) {
    if (!isRecord(row)) return undefined;
    if (row.settles !== undefined) return read(row.settles);
  }
  if (outcome?.settles !== undefined) return read(outcome.settles);
  return outcome?.settled === undefined ? null : undefined;
}

/**
 * Another person's row as a dig may read it: the items it settled, as its public page shows them, and nothing of what it did not take or why. Those are
 * that person's own, and the page shows them to nobody. The line of a path that settled nothing stays, for the row to read; no AI is given it.
 */
export function asThePageShows(row: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return isRecord(row.settles) ? Object.freeze({ ...row, settles: Object.freeze({ ...row.settles, not_taken: [] }) }) : row;
}

/** What a rewrite's opened row settles, item by item, beside its text (`DossierText.items`): the items alone, never what it did not take. No member when it names none. */
export function itemsOfRow(row: unknown): Pick<DossierText, "items"> {
  const read = PathSettlesSchema.safeParse(isRecord(row) ? row.settles : undefined);
  return read.success && read.data.items.length > 0 ? { items: read.data.items } : {};
}

/** The copy sealed for this dig or this report's carrier (0147), opened under the key of the run it is kept with. Null: there is none. */
export async function openPublicMaterial(pool: Pool, materialId: string): Promise<PublicMaterial | null> {
  const row = await new PostgresPublicTreeRunnerRepository(pool).readMaterial(materialId);
  if (row === null) return null;
  const opened = await withRunContentLease(pool, [row.run_id], () => decryptContentForRun<unknown>(pool, row.run_id, PUBLIC_MATERIAL_CARRIER, materialId, row.content, null));
  return PublicMaterialSchema.parse(opened);
}

/** What 0135's row keeps of the dig's paths: each extract by its point and label, never its words (decision 7). */
export function digPathsForStore(digPaths: readonly PathRewriteDigPath[]): Readonly<{ v: number; dig_paths: readonly unknown[] }> {
  return Object.freeze({ v: INPUT_VERSION, dig_paths: digPaths.map((path) =>
    Object.freeze({ ...path, extracts: path.extracts.map(({ pointId, label }) => Object.freeze({ pointId, label })) })) });
}

/**
 * Whether the notebook of a version of the debate `root` may be read for its author's own private dig: the first answer's always, a later one's only when
 * it stands on the author's own page and its parts may be read there (own-page-rows.ts `holdsParts`).
 */
async function holdsNotesOf(pool: Pool, root: string, version: string): Promise<boolean> {
  if (version === "first") return true;
  const found = (await ownPageRowsOf(pool, root).versions()).find(({ row }) => row.update_id.toLowerCase() === version.toLowerCase());
  return found !== undefined && await found.holdsParts();
}
/**
 * The notebook's entry a private dig of the debate `root` was started from, as its ask's mark names it by version and ref. Null: no mark, a mark that names no
 * entry (a dig from anywhere else, or on a point no entry stands behind), or a version whose notes are not its author's to read.
 */
async function markedEntryOf(pool: Pool, root: string, askContract: unknown): Promise<NotebookEntry | null> {
  const mark = digEndGameOfAskContract(askContract);
  if (mark === null || mark.version === null || mark.ref === null || !await holdsNotesOf(pool, root, mark.version)) return null;
  const notebook = await new PostgresPathResultsRepository(pool).readNotebook(root, mark.version);
  return notebook?.entries.find((entry) => entry.ref === mark.ref) ?? null;
}
/**
 * What a private dig under the main question of `root` was started from, when that is an open point of the debate's answer: such a dig has no pick, and the
 * one place it was joined under (`places`) says only which version and where in its list. `card`: that place with the entry's own words, as a pick on a card has
 * them; `point`: the entry, for the notebook to find it by. Null for a dig from anywhere else, when the entry does not read, and for a dig that was erased.
 */
export async function openPointCardOf(pool: Pool, root: string, digRunId: string, places: readonly string[]): Promise<OpenPointCard | null> {
  const place = places[0];
  if (places.length !== 1 || place === undefined || parseEndGamePlace(place) === null) return null;
  const ask = await new RunRepository(pool).readStoredAsk(digRunId).catch((error: unknown) => {
    if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return null;
    throw error;
  });
  const entry = ask === null ? null : await markedEntryOf(pool, root, ask.askContract);
  return entry === null ? null : Object.freeze({ card: Object.freeze({ place, text: entry.text }), point: Object.freeze({ path_id: entry.path_id, text: entry.text }) });
}
export type OpenPointCard = Readonly<{ card: Readonly<{ place: string; text: string }>; point: Pick<NotebookEntry, "path_id" | "text"> }>;

export function postgresPathRewriteSources(pool: Pool): PathRewriteSources {
  const picks = new PostgresDigPicksRunnerRepository(pool);
  const digModel = new PostgresDigModelRunnerRepository(pool);
  const runs = new RunRepository(pool);
  const tree = new PostgresTreeUpdateRunnerRepository(pool);
  const contributions = new PostgresPublicDebateRunnerRepository(pool);
  const pathResults = new PostgresPathResultsRepository(pool);
  /** V4 start step, Task 55: a path debate's roots in force (ids and codes only, no lease), each by its path id; [] for any other run. */
  const pathRootsOf = async (runId: string): Promise<readonly Readonly<{ ref: string; rootNodeId: string }>[]> =>
    Object.freeze((await pathResults.readPathRoots(runId)).filter((root) => !root.stale)
      .map((root) => Object.freeze({ ref: root.pathId, rootNodeId: root.rootNodeId })));
  const startPaths = new PostgresStartPathsStore(pool);
  /** V4 start step, Task 55b: a path debate's path's answer so far as its first text (`pathOutcomeBaseOf`); null on any other run. */
  const outcomeBaseOf = async (runId: string, pathId: string) => {
    if (await startPaths.readStartPathIds(runId) === null) return null;
    const set = await startPaths.readStartPaths(runId);
    return set === null ? null : pathOutcomeBaseOf(set, await pathResults.readPathOutcomes(runId), pathId);
  };

  const rewriteText = async (parentRunId: string, baseRewriteId: string) => {
    const entry = (await digModel.readPathRewrites(parentRunId))?.paths.find((candidate) => candidate.rewrite_id === baseRewriteId);
    if (entry === undefined || entry.parent_answer_version === null || entry.fate_after === null) return unread("base rewrite");
    return entry;
  };

  const updateTextOf = async (parentRunId: string, updateId: string) => {
    const entry = (await tree.readLine(parentRunId))?.find((candidate) => candidate.source === "PATH_UPDATE" && candidate.entry_id?.toLowerCase() === updateId.toLowerCase());
    if (entry === undefined || entry.content === null) return unread("base update");
    const opened = await withRunContentLease(pool, [entry.run_id], () => decryptContentForRun<unknown>(pool, entry.run_id,
      PATH_UPDATE_CARRIER, updateId, entry.content, null));
    const written = isRecord(opened) && isRecord(opened.text) ? opened.text : null;
    const fate = StoryFateSchema.safeParse(written?.fate);
    if (written === null || typeof written.line !== "string" || typeof written.summary !== "string" || !fate.success) return unread("base update text");
    return Object.freeze({ line: written.line, summary: written.summary, fate: fate.data });
  };

  /** A debate's newest answer version; 1 when it has none stored yet. */
  const answerVersionOf = async (runId: string): Promise<number> => {
    const version = (await pool.query<{ answer_version: number }>(
      "SELECT answer_version FROM serve.answer WHERE run_id = $1 ORDER BY answer_version DESC LIMIT 1", [runId])).rows[0];
    return version === undefined ? 1 : Number(version.answer_version);
  };

  /**
   * The finished rows of path `positionRef` up to `baseId` that a private dig may read, newest first; a base no longer on the line: none is after
   * it. The own-page rule is asked of the whole line, as it wants it (a closed or refused row says what a later one rests on); the line is cut after.
   */
  const rowsUpTo = async (parentRunId: string, positionRef: string, baseId: string): Promise<readonly PathLineEntry[]> => {
    const whole = (await tree.readLine(parentRunId)) ?? [];
    const own = new Set(await ownPageLineOf(pool, parentRunId, whole));
    const line = whole.filter((entry) => entry.position_ref === positionRef && entry.entry_id !== null
      && (entry.state === "READY" || entry.state === "READY_WITH_RESERVATION") && !entry.held && !entry.hidden);
    const at = line.findIndex((entry) => entry.entry_id!.toLowerCase() === baseId.toLowerCase());
    return (at === -1 ? line : line.slice(0, at + 1)).filter((entry) => own.has(entry)).reverse();
  };
  /**
   * What path `positionRef` settles on `line` (`rowsUpTo`), and the debate's other paths. Each row opens under its own dig's key; one of a
   * visitor's, on the author's own page, gives only what that page shows (`asThePageShows`).
   */
  const itemsOf = async (parentRunId: string, positionRef: string, line: readonly PathLineEntry[]): Promise<Pick<PathRewriteParentPath, "settles" | "otherPaths">> => {
    const rewrites = line.length === 0 ? [] : (await digModel.readPathRewrites(parentRunId))?.paths ?? [];
    const rows: unknown[] = [];
    let author: Promise<string | null> | null = null;
    const isAuthors = async (runId: string): Promise<boolean> => {
      const owner = await (author ??= ownerOfRun(pool, parentRunId));
      return owner !== null && await ownerOfRun(pool, runId) === owner;
    };
    for (const entry of line) {
      const climbed = entry.source === "PATH_UPDATE";
      const content = climbed ? entry.content : rewrites.find((candidate) => candidate.rewrite_id === entry.entry_id)?.content ?? null;
      const opened = await withRunContentLease(pool, [entry.run_id], () => decryptContentForRun<unknown>(pool, entry.run_id,
        climbed ? PATH_UPDATE_CARRIER : PATH_REWRITE_CARRIER, entry.entry_id!, content as CryptoEnvelope | null, null)).catch((error: unknown) => {
        // An older dig that was erased: what it settled is gone, so the path is rewritten as a text.
        if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return null;
        throw error;
      });
      rows.push(climbed && isRecord(opened) && !await isAuthors(entry.run_id) ? asThePageShows(opened) : opened);
      if (!isRecord(opened) || opened.settles !== undefined) break;
    }
    const outcome = [...await pathResults.readPathOutcomes(parentRunId)].find(([pathId]) => pathId === positionRef)?.[1] ?? null;
    // The first dig after a debate was taken on: the items name the points as the copy that stored them did.
    const settles = settlesOnTheLine(rows, outcome === null ? null : outcomeWithIdsHere(outcome, await pointIdsNowOf(pool, parentRunId)));
    const others = ((await startPaths.readStartPaths(parentRunId))?.paths ?? []).filter((path) => path.pathId !== positionRef);
    return Object.freeze({ ...(settles === undefined ? {} : { settles }),
      otherPaths: Object.freeze(others.map((path) => Object.freeze({ id: path.pathId, title: path.title, question: path.question }))) });
  };

  /**
   * What a public dig stored of itself, opened under its own key: its paths (0147's own store, for 0135's is a private dig's), and its own
   * rewrite's row as it is sealed (0138's line, on the debate it dug); `rewrite` null when it has none to read. Null: no public dig, or it stored nothing.
   */
  const publicDigStoredOf = async (runId: string): Promise<Readonly<{ input: unknown; rewrite: unknown }> | null> => {
    const row = await new PostgresPublicTreeRunnerRepository(pool).readDigInput(runId);
    const contribution = row === null ? null : await contributions.readContribution(runId);
    if (row === null || contribution === null) return null;
    const line = await tree.readLine(contribution.parent_run_id) ?? await new PostgresPublicTreeRunnerRepository(pool).readLine(contribution.parent_run_id) ?? [];
    const own = line.filter((entry) => entry.source === "PATH_UPDATE" && entry.kind === "PUBLIC_DIG" && entry.run_id.toLowerCase() === runId.toLowerCase()
      && (entry.state === "READY" || entry.state === "READY_WITH_RESERVATION")).at(-1);
    return withRunContentLease(pool, [runId], async () => Object.freeze({
      input: await decryptContentForRun<unknown>(pool, runId, PUBLIC_DIG_INPUT_CARRIER, runId.toLowerCase(), row.content, null),
      rewrite: own === undefined || own.entry_id === null || own.content === null ? null
        : await decryptContentForRun<unknown>(pool, runId, PATH_UPDATE_CARRIER, own.entry_id, own.content, null) }));
  };
  /** What a dig's own rewrite wrote for one of its paths; null when it wrote none that reads. */
  const writtenLineOf = (opened: unknown, positionRef: string): Readonly<{ line: string; fate: StoryFate }> | null => {
    const line: unknown = isRecord(opened) && Array.isArray(opened.dig_paths) ? opened.dig_paths.find((candidate: unknown) => isRecord(candidate)
      && typeof candidate.position_ref === "string" && candidate.position_ref.toLowerCase() === positionRef.toLowerCase()) : undefined;
    const fate = isRecord(line) ? StoryFateSchema.safeParse(line.fate) : null;
    return isRecord(line) && typeof line.line === "string" && fate?.success === true ? Object.freeze({ line: line.line, fate: fate.data }) : null;
  };

  /**
   * R22 decision 1: one path of a dig, for the dig dug from it. Its points and sources are what the dig's settled run gave its own
   * rewrite (0135's stored paths); its line and fate are what that rewrite wrote for it (`dig_paths`). A dig whose own rewrite failed or
   * is still writing has no such line: its answer on that path stands, and its fate is not known. Null: no such path, or nothing stored.
   * A public dig of the person's own, dug on in private, keeps both in the public tree's store (`publicDigStoredOf`).
   */
  const digPathOf = async (parentRunId: string, positionRef: string): Promise<Readonly<{ answerVersion: number; line: string; fate: StoryFate;
    rewritten: boolean; points: readonly PathRewritePoint[]; extracts: readonly PathRewriteExtract[] }> | null> => {
    const kept = (await picks.read(parentRunId))?.input?.value ?? null;
    const inPublic = kept === null ? await publicDigStoredOf(parentRunId) : null;
    const stored = kept ?? inPublic?.input ?? null;
    if (stored === null) return null;
    const path = storedDigPathsOf(stored).find((candidate) => candidate.positionRef.toLowerCase() === positionRef.toLowerCase());
    if (path === undefined) return null;
    const answerVersion = await answerVersionOf(parentRunId);
    const own = (await digModel.readPathRewrites(parentRunId))?.own ?? null;
    let written = inPublic === null ? null : writtenLineOf(inPublic.rewrite, positionRef);
    if (own !== null && (own.state === "READY" || own.state === "READY_WITH_RESERVATION") && own.rewrite_id !== null) {
      const opened = await withRunContentLease(pool, [parentRunId], () => decryptContentForRun<unknown>(pool, parentRunId,
        PATH_REWRITE_CARRIER, own.rewrite_id!, (own.content ?? null) as CryptoEnvelope | null, null));
      written = writtenLineOf(opened, positionRef);
    }
    return Object.freeze({ answerVersion, line: written?.line ?? path.statement, fate: written?.fate ?? "SET_ASIDE",
      rewritten: written !== null, points: path.points, extracts: path.extracts });
  };

  return Object.freeze({
    digOf: async (runId: string): Promise<PathRewriteDig | null> => {
      const own = await picks.read(runId);
      if (own === null || own.positionRef === null) return null;
      const level = await digModel.readDigLevel(runId);
      if (level < 1) return null;
      const ask = await runs.readStoredAsk(runId);
      if (ask === null) return unread("ask");
      // The walk up never leaves the digger's own runs. Each debate on the way is checked before anything of it is read: someone
      // else's stops the walk unread (none is reached by a private dig's own links; a stray one fails closed), and one of the
      // digger's own public digs ends it there, its picks unread: what is above it is the public debate, read from its copy.
      const digger = await ownerOfRun(pool, runId);
      if (digger === null) return unread("owner");
      let root = own.parentRunId;
      let publicDig = false;
      for (let hops = 0; ; hops += 1) {
        if (await ownerOfRun(pool, root) !== digger) return unread("owner");
        if (await contributions.readContribution(root) !== null) {
          publicDig = true;
          break;
        }
        const above = hops < DIG_CHAIN_MAX ? await picks.read(root) : null;
        if (above === null) break;
        root = above.parentRunId;
      }
      let question: PathRewriteDig["question"];
      if (publicDig) {
        // The public lane's main question (public-tree-sources.ts): the page as the dig copied it, no place, time or purpose lines.
        // A public dig whose copy was never kept (the API stopped between its join and its copy) reads as unread, as on that lane.
        const page = await openPublicMaterial(pool, root) ?? unread("public copy");
        question = Object.freeze({ line: page.question, place: null, time: null, purpose: null, readingLevel: readingLevelOf(ask.depthParams), language: null });
      } else {
        const main = await runs.readStoredAsk(root);
        if (main === null) return unread("ask");
        // Decision 5: the step-2 lines are the first debate's, written at its ask; an old debate has none. Decision 29: its question already says them.
        const lines = purposeLinesMaterial(main.questionLine, await purposeLinesOf(pool, root));
        question = Object.freeze({ line: main.questionLine, place: lines.place, time: lines.time, purpose: lines.purpose,
          readingLevel: readingLevelOf(ask.depthParams), language: null });
      }
      // The end game, stage 2: the mark of a dig in a debate with an end game, and the entry of that debate's notebook it was started from.
      const marked = digEndGameOfAskContract(ask.askContract) !== null;
      return Object.freeze({
        parentRunId: own.parentRunId, positionRef: own.positionRef, level, free: ask.planTier === "free", question,
        picks: Object.freeze(own.picks.map((pick) => Object.freeze({ text: pick.text, by: pick.author }))),
        // What the dig itself asked, with the lines it carried (a dig from its brief: the person's answers and the note for the debaters).
        digQuestion: ask.questionLine,
        ...(marked ? { endGame: Object.freeze({ dug: publicDig ? null : await markedEntryOf(pool, root, ask.askContract) }) } : {})
      });
    },
    parentPathOf: async ({ parentRunId, positionRef, items, ...base }): Promise<PathRewriteParentPath> => {
      // In items: the rows of the author's own page alone, so the base may be an older row than the one named, or none.
      const baseId = base.baseRewriteId ?? base.baseUpdateId ?? null;
      const onPage = items !== true ? null : baseId === null ? [] : await rowsUpTo(parentRunId, positionRef, baseId);
      const { baseRewriteId, baseUpdateId } = onPage === null ? base : Object.freeze({
        baseRewriteId: onPage[0]?.source === "PATH_REWRITE" ? onPage[0].entry_id : null, baseUpdateId: onPage[0]?.source === "PATH_UPDATE" ? onPage[0].entry_id : null });
      const story = await storyPathOf(pool, parentRunId, positionRef);
      // R22 decision 1: a dig has no story, so a path of a dig (a dig of level 2 or deeper is dug from one) is read from that dig.
      const digPath = story === null ? await digPathOf(parentRunId, positionRef) : null;
      // A first path debate's path b<n> is read from the debate itself: its root in force (0160) and its answer so far. Its story is
      // not needed, so a debate whose story failed or is still being written can be dug, and its path can be rewritten.
      const ownPath = digPath === null && PATH_ID_PATTERN.test(positionRef);
      const rootInForce = ownPath ? (await pathRootsOf(parentRunId)).find((root) => root.ref === positionRef)?.rootNodeId ?? null : null;
      const storyless = story === null && ownPath ? await outcomeBaseOf(parentRunId, positionRef) : null;
      if (story === null && digPath === null && storyless === null) return unread("parent path");
      let text: Readonly<{ answerVersion: number; line: string; summary: string | null; fate: StoryFate }> = story !== null
        ? { answerVersion: story.answerVersion, line: story.line, summary: null, fate: story.fate }
        : digPath !== null ? { answerVersion: digPath.answerVersion, line: digPath.line, summary: null, fate: digPath.fate }
        : { answerVersion: await answerVersionOf(parentRunId), line: storyless!.line, summary: storyless!.summary, fate: storyless!.fate };
      if (baseRewriteId !== null) {
        const entry = await rewriteText(parentRunId, baseRewriteId);
        const opened = await withRunContentLease(pool, [entry.run_id], () => decryptContentForRun<unknown>(pool, entry.run_id,
          PATH_REWRITE_CARRIER, baseRewriteId, (entry.content ?? null) as CryptoEnvelope | null, null));
        const written = isRecord(opened) && isRecord(opened.text) ? opened.text : null;
        const fate = StoryFateSchema.safeParse(written?.fate);
        if (written === null || typeof written.line !== "string" || typeof written.summary !== "string" || !fate.success) return unread("base text");
        text = { answerVersion: entry.parent_answer_version!, line: written.line, summary: written.summary, fate: fate.data };
      } else if (baseUpdateId !== null && baseUpdateId !== undefined) {
        // R22 decision 2: the path's newest text is a climb's row, sealed under the dig that started the climb.
        const written = await updateTextOf(parentRunId, baseUpdateId);
        text = { answerVersion: text.answerVersion, line: written.line, summary: written.summary, fate: written.fate };
      } else if (PATH_ID_PATTERN.test(positionRef) && digPath?.rewritten !== true) {
        // V4 start step, Task 55b: a path debate's path b<n> that nothing rewrote yet stands as its answer so far (FAILED: its question).
        // Review of Task 88 (R22 decision 1, r22-end-to-end path 4): a dig's path b<n> that the dig's own rewrite wrote a line for
        // was rewritten: that line stands, never the dig's answer so far under it.
        const base = await outcomeBaseOf(parentRunId, positionRef);
        if (base !== null) text = { answerVersion: text.answerVersion, line: base.line, summary: base.summary, fate: base.fate };
      }
      const inItems = onPage === null ? {} : await itemsOf(parentRunId, positionRef, onPage);
      if (digPath !== null) {
        return Object.freeze({ positionRef, answerVersion: text.answerVersion, line: text.line, summary: text.summary, fate: text.fate,
          points: digPath.points, extracts: digPath.extracts, ...inItems });
      }
      // The path's own answer is its line, not one of its points. On a path debate (V4 start step, Task 55) the path is named by its id
      // b<n>, its answer is that path's root in force, and its points are every point under that root, as the report reads it
      // (`pointsUnderRoot`): whole, whichever of them the storyteller named. A path whose root dropped and that has no story keeps its
      // answer so far and no point. On R22 the path is the storyteller's: the points its story names, without the story path's position.
      const points = rootInForce !== null ? await pointsUnderRoot(pool, parentRunId, rootInForce)
        : story === null ? Object.freeze([])
        : await pointsOf(pool, parentRunId, story.nodeRefs.filter((id) => id.toLowerCase() !== story.positionNodeId.toLowerCase()));
      // Decision 6: the parent is an older debate: AI text and the shown quote, never a passage.
      const extracts = await extractsOfPoints(pool, parentRunId, points.map((point) => point.id), "SHOWN");
      return Object.freeze({ positionRef, answerVersion: text.answerVersion, line: text.line, summary: text.summary, fate: text.fate,
        points, extracts: Object.freeze(points.flatMap((point) => extracts.get(point.id) ?? [])), ...inItems });
    },
    readEnrichment: (input) => readStoryEnrichment(pool, input),
    digExtractsOf: (runId, pointIds) => extractsOfPoints(pool, runId, pointIds, "PASSAGE"),
    digPathsFromStore: (runId: string) => storedResultDigPathsOf(pool, runId),
    digVerdictsOf: (runId: string) => digVerdictsOf(pool, runId),
    pathRootsOf,
    recordInput: (runId, workItemId, digPaths) => picks.recordInput(runId, workItemId, digPathsForStore(digPaths)),
    storedInputOf: async (runId: string): Promise<PathRewriteStoredInput | null> => {
      const input = (await picks.read(runId))?.input ?? null;
      if (input === null) return null;
      const stored = storedDigPathsOf(input.value);
      const extracts = await extractsOfPoints(pool, runId, stored.flatMap((path) => path.points.map((point) => point.id)), "PASSAGE");
      return Object.freeze({ workItemId: input.workItemId, digPaths: storedDigPathsOf(input.value, extracts) });
    },
    ownWhatChangedOf: async (digRunId: string): Promise<readonly string[] | null> => {
      const own = (await digModel.readPathRewrites(digRunId))?.own ?? null;
      if (own === null || (own.state !== "READY" && own.state !== "READY_WITH_RESERVATION") || own.rewrite_id === null) return null;
      const opened = await withRunContentLease(pool, [digRunId], () => decryptContentForRun<unknown>(pool, digRunId, PATH_REWRITE_CARRIER,
        own.rewrite_id!, (own.content ?? null) as CryptoEnvelope | null, null));
      const sentences = isRecord(opened) ? opened.what_changed : undefined;
      if (!Array.isArray(sentences) || !sentences.every((sentence): sentence is string => typeof sentence === "string")) return unread("own rewrite");
      return Object.freeze([...sentences]);
    },
    parentCodesOf: async ({ parentRunId, positionRef, baseRewriteId }) => {
      if (baseRewriteId !== null) {
        const entry = await rewriteText(parentRunId, baseRewriteId);
        return Object.freeze({ answerVersion: entry.parent_answer_version!, fate: entry.fate_after! });
      }
      const story = await storyPathOf(pool, parentRunId, positionRef).catch(() => null);
      // V4 start step, Task 55b: a path debate's path b<n> was first written as its answer so far: its fate is the one before.
      const base = PATH_ID_PATTERN.test(positionRef) ? await outcomeBaseOf(parentRunId, positionRef).catch(() => null) : null;
      if (story !== null) return Object.freeze({ answerVersion: story.answerVersion, fate: base?.fate ?? story.fate });
      return Object.freeze({ answerVersion: await answerVersionOf(parentRunId), fate: base?.fate ?? "SET_ASIDE" });
    }
  });
}
