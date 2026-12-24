import {
  PostgresInvestigationRunnerRepository, PostgresPublicDebateRunnerRepository, PostgresPublicPageRepository, PostgresPublicTreeRunnerRepository,
  type PathLineEntry, type Pool, type PublicContributionRead, type PublicPageUpdateRead
} from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";

/**
 * WHICH ROWS OF A PATH STAND ON ITS AUTHOR'S OWN PAGE, for a private dig that rewrites the path in items (the owner's rule of 24 December 2026). The
 * words such a dig starts from, and the items, are read from these rows and no others:
 *  - what the author's private digs wrote, always;
 *  - what the author's own public digs wrote, by when it was written, whatever the page's check said of it;
 *  - what anybody else's public dig wrote, only while the public page shows it, by when the page took it. Refused, waiting, unknown, or on a list
 *    that cannot be read: it is passed over, and the row before it stands.
 * Once the debate holds a private dig of its author's, nothing a public dig wrote from then on stands there.
 *
 * STAGE 2's PLAIN FORM OF THE RULE. The repair OWN-PAGE of stage 1 brings the whole one under the same name, with the same two functions, and takes
 * this file's place where the two branches meet. It differs in one thing: a private dig that failed counts here, and does not count there.
 */

type Log = (event: string, detail: Record<string, unknown>) => void;
const lower = (id: string): string => id.toLowerCase();

/** How many texts waiting for the page's check are asked for at once: the database's own most. */
const PAGE_OWED_MOST = 200;

/** The public page's two lists, each read once and only when asked for. One that cannot be read lets nothing through. */
export type PageLists = Readonly<{
  /** The texts still waiting for the page's check. `whole` false: there may be more than were read, or none could be read. */
  waiting: () => Promise<Readonly<{ ids: ReadonlySet<string>; whole: boolean }>>;
  /** What the page shows now. */
  shown: (publicationRef: string) => Promise<readonly PublicPageUpdateRead[]>;
}>;
export function pageListsOf(pool: Pool, runId: string, log?: Log): PageLists {
  const unread = (list: "WAITING" | "SHOWN") => (error: unknown): null => {
    log?.("PUBLIC_PAGE_LIST_UNREAD", { runId, list, code: error instanceof TypedDomainError ? error.code : error instanceof Error ? error.name : "UNTYPED" });
    return null;
  };
  let waiting: ReturnType<PageLists["waiting"]> | null = null;
  const shown = new Map<string, Promise<readonly PublicPageUpdateRead[]>>();
  return Object.freeze({
    waiting: () => waiting ??= new PostgresPublicPageRepository(pool).readPageOwed(PAGE_OWED_MOST).catch(unread("WAITING"))
      .then((owed) => Object.freeze({ ids: new Set((owed ?? []).map((one) => lower(one.source_id))), whole: owed !== null && owed.length < PAGE_OWED_MOST })),
    shown: (ref) => {
      const read = shown.get(ref) ?? new PostgresPublicDebateRunnerRepository(pool).readPageUpdates(ref).catch(unread("SHOWN")).then((updates) => updates ?? []);
      shown.set(ref, read);
      return read;
    }
  });
}

/**
 * When the page took a text a public dig wrote on a path (null: the page does not show it). The page names a text by its dig and its path's name,
 * and two debates' paths may share a name, so the row itself must also be none that still waits. The caller leaves out the rows the page refused.
 * A level above a dig that came out unchanged is never on the page's list (0250 takes the changed ones alone): no check ever read it, so it is not shown.
 */
export async function pathShownAt(lists: PageLists, entry: PathLineEntry, contribution: PublicContributionRead): Promise<string | null> {
  if (entry.entry_id === null || (entry.kind === "CLIMB" && entry.changed === false)) return null;
  const waiting = await lists.waiting();
  if (!waiting.whole || waiting.ids.has(lower(entry.entry_id))) return null;
  return (await lists.shown(contribution.publication_ref))
    .filter((one) => one.kind === "PATH" && one.contributed_at === contribution.contributed_at && one.position_ref === entry.position_ref)
    .reduce<string | null>((last, { recorded_at: at }) => (last === null || Date.parse(at) > Date.parse(last) ? at : last), null);
}

/** Who owns the run now: 0037's latest ownership event, a clear id that opens nothing. Null when it has none, or when this login cannot see it. */
async function ownerOf(pool: Pool, runId: string): Promise<string | null> {
  return (await pool.query<{ owner_ref: string }>(
    "SELECT event.owner_ref::text AS owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = $1 ORDER BY event.at_seq DESC LIMIT 1",
    [runId])).rows[0]?.owner_ref ?? null;
}

/**
 * When the author's first private dig joined the debate `rootRunId`, under the debate itself or under one of their own public digs on it; null: there
 * is none, or the debate is not the author's (a dig of theirs on somebody else's page follows that page).
 */
async function firstPrivateDigAt(pool: Pool, rootRunId: string, author: string, contributionOf: (runId: string) => Promise<PublicContributionRead | null>): Promise<string | null> {
  if (await ownerOf(pool, rootRunId) !== author) return null;
  const investigations = new PostgresInvestigationRunnerRepository(pool);
  const publicDigs = (await pool.query<{ run_id: string }>(
    `SELECT own.run_id::text AS run_id FROM (SELECT DISTINCT event.run_id FROM core.run_ownership_event AS event WHERE event.owner_ref = $1::uuid) AS own
      WHERE lower(identity.read_public_contribution_of_run(own.run_id)->>'root_run_id') = $2`, [author, lower(rootRunId)])).rows.map((row) => row.run_id);
  let first: string | null = null;
  for (const debate of [rootRunId, ...publicDigs]) {
    for (const { run_id: runId, parent_run_id: parent, joined_at: at } of (await investigations.ofRun(debate))?.members ?? []) {
      if (parent !== null && (first === null || Date.parse(at) < Date.parse(first)) && await contributionOf(runId) === null) first = at;
    }
  }
  return first;
}

/**
 * THE ONE FUNCTION that decides it: of `entries`, rows of `runId`'s line as `PostgresTreeUpdateRunnerRepository.readLine` gives them, those on the
 * author's own page, in the same order. Ask it before the text a dig starts from is looked for, and before any row is opened: a row it leaves out is
 * never opened. The row a writer NAMES to the database stays the newest of the whole line, and is never looked for here. It throws only when the
 * database cannot be read.
 */
export async function ownPageLineOf(pool: Pool, runId: string, entries: readonly PathLineEntry[], log?: Log): Promise<readonly PathLineEntry[]> {
  const contributions = new PostgresPublicDebateRunnerRepository(pool);
  const read = new Map<string, Promise<PublicContributionRead | null>>();
  const contributionOf = (id: string): Promise<PublicContributionRead | null> => {
    const held = read.get(lower(id)) ?? contributions.readContribution(id);
    read.set(lower(id), held);
    return held;
  };
  // A rewrite (0134) is a private dig's always; a row of the line's other table is a private dig's climb, or a public dig's.
  const rows = [];
  for (const entry of entries) rows.push({ entry, contribution: entry.source === "PATH_REWRITE" ? null : await contributionOf(entry.run_id) });
  const root = rows.find((row) => row.contribution !== null)?.contribution?.root_run_id;
  if (root === undefined) return entries;
  const author = await ownerOf(pool, runId);
  const since = author === null ? null : await firstPrivateDigAt(pool, root, author, contributionOf);
  const lists = pageListsOf(pool, runId, log);
  const refused = await new PostgresPublicTreeRunnerRepository(pool).readLine(runId)
    .then((line) => new Set((line ?? []).flatMap((entry) => (entry.hidden && entry.entry_id !== null ? [lower(entry.entry_id)] : []))));
  const kept: PathLineEntry[] = [];
  for (const { entry, contribution } of rows) {
    if (contribution !== null) {
      const at = author !== null && await ownerOf(pool, entry.run_id) === author ? entry.recorded_at
        : entry.entry_id === null || refused.has(lower(entry.entry_id)) ? null : await pathShownAt(lists, entry, contribution);
      if (at === null || (since !== null && Date.parse(at) >= Date.parse(since))) continue;
    }
    kept.push(entry);
  }
  return Object.freeze(kept);
}
