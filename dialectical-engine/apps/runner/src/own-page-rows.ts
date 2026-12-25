import {
  MAIN_ANSWER_UPDATE_CARRIER, PATH_UPDATE_CARRIER, PostgresInvestigationRunnerRepository, PostgresPublicDebateRunnerRepository, PostgresPublicPageRepository,
  PostgresPublicTreeRunnerRepository, PostgresTreeUpdateRunnerRepository, type MainAnswerUpdateRead, type PathLineEntry, type Pool, type PublicContributionRead, type PublicPageUpdateRead
} from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import {
  isOnOwnPage, isPaidByAuthor, isUncheckedLevel, isVersionOnOwnPage, ownPageStandsSince, ownVersionsResting, pathTextsRestingOnUnshown, readUnshownReads,
  mayHoldUnshown, type OwnPageDig, type OwnPageReadText, type UnshownRead
} from "@debateai/serve";

export { isUncheckedLevel };

/**
 * WHAT OF A DEBATE STANDS ON ITS AUTHOR'S OWN PAGE, for the runner (the owner's rule of 24 December 2026, repair OWN-PAGE; packages/serve/src/own-page.ts
 * holds the rule, own-page-reader.ts the site's half). The author's next private dig, the answer written from it and their report read these rows and no
 * others:
 *  - what their private digs wrote, always;
 *  - what their own public digs wrote, by when it was written, whatever the page's check said of it: they paid for it, and it stays on their page,
 *    but one that names rows it was written on which the page does not show may hold a visitor's words, so it is judged as a visitor's is. One that says the
 *    page showed all of it is theirs at once, whatever stands before it. Only one that says neither, from a release before the signs, is judged by what stood
 *    before it: a version by the visitors' path texts and versions the page does not show, a path's text by those of its path;
 *  - what anybody else's public dig wrote, only while the public page shows it, by when the page took it. Refused, never checked, still waiting, on
 *    a page that is hidden, or on a list that cannot be read: it is passed over, and the row before it stands.
 * Once the debate holds a private dig of its author's, nothing a public dig wrote after that dig joined is on the page.
 *
 * The database keeps its own order: a row is stored only when the writer names the newest row of the WHOLE line. So these rows are for the words;
 * the row that is named is never looked for here.
 */

type Log = (event: string, detail: Record<string, unknown>) => void;
const lower = (id: string): string => id.toLowerCase();
const codeOf = (error: unknown): string => error instanceof TypedDomainError ? error.code : error instanceof Error ? error.name : "UNTYPED";
const finished = (state: string): boolean => state === "READY" || state === "READY_WITH_RESERVATION";

/** How many texts waiting for the page's check are asked for at once: the database's own most. */
const PAGE_OWED_MOST = 200;

const pageListUnread = (log: Log | undefined, runId: string, list: "WAITING" | "SHOWN" | "REFUSED", error: unknown): null => {
  log?.("PUBLIC_PAGE_LIST_UNREAD", { runId, list, code: codeOf(error) });
  return null;
};

/**
 * The public page's two lists, each read once and only when asked for. One that cannot be read is logged, by its name and a code, and says nothing: whoever
 * asks takes that for "not let through".
 */
export type PageLists = Readonly<{
  /** The texts still waiting for the page's check, in lower case. `whole` false: there may be more than were read, or none could be read. */
  waiting: () => Promise<Readonly<{ ids: ReadonlySet<string>; whole: boolean }>>;
  /** What the page shows now. */
  shown: (publicationRef: string) => Promise<readonly PublicPageUpdateRead[]>;
}>;

export function pageListsOf(pool: Pool, runId: string, log?: Log): PageLists {
  const unread = (list: "WAITING" | "SHOWN") => (error: unknown): null => pageListUnread(log, runId, list, error);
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

/** When the public page took a text; null: it does not show it now. */
export type PageTakes = Readonly<{
  /** Of what a dig wrote, the entries `is` picks: of several of one name the last, so the answer is never too early. */
  takenAt: (contribution: PublicContributionRead, is: (update: PublicPageUpdateRead) => boolean) => Promise<string | null>;
  /** The same for one row of a line's paths, a public dig's (`contribution`). */
  pathTakenAt: (lineRunId: string, entry: PathLineEntry, contribution: PublicContributionRead) => Promise<string | null>;
}>;

/** THE ONE RULE of the runner for "the page shows it": what the author's own page has, and what a public dig's words may rest on with no check. */
export function pageTakesOf(pool: Pool, runId: string, lists: PageLists, log?: Log): PageTakes {
  const refused = new Map<string, Promise<ReadonlySet<string> | null>>();
  const takenAt: PageTakes["takenAt"] = async (contribution, is) =>
    (await lists.shown(contribution.publication_ref)).filter((one) => one.contributed_at === contribution.contributed_at && is(one))
      .reduce<string | null>((last, { recorded_at: at }) => last === null || Date.parse(at) > Date.parse(last) ? at : last, null);
  /** The rows of a line the page refused, in lower case; null when that cannot be read. */
  const refusedOn = (lineRunId: string): Promise<ReadonlySet<string> | null> => {
    const held = refused.get(lower(lineRunId)) ?? new PostgresPublicTreeRunnerRepository(pool).readLine(lineRunId)
      .then((line) => new Set((line ?? []).flatMap((entry) => entry.hidden && entry.entry_id !== null ? [lower(entry.entry_id)] : [])),
        (error: unknown) => pageListUnread(log, runId, "REFUSED", error));
    refused.set(lower(lineRunId), held);
    return held;
  };
  return Object.freeze({
    takenAt,
    /**
     * The page names a path's text by its dig and its path alone, and two digs' paths may share a name (b1), so the row itself must also be none the
     * page refused (0147 marks it on the public line) and none that still waits.
     */
    pathTakenAt: async (lineRunId, entry, contribution) => {
      // The page's entry of that name is another row's: the dig's own path can share it.
      if (isUncheckedLevel(entry)) return null;
      const at = await takenAt(contribution, (one) => one.kind === "PATH" && one.position_ref === entry.position_ref);
      if (at === null || entry.entry_id === null) return null;
      const off = await refusedOn(lineRunId);
      if (off === null || off.has(lower(entry.entry_id))) return null;
      const waiting = await lists.waiting();
      return waiting.whole && !waiting.ids.has(lower(entry.entry_id)) ? at : null;
    }
  });
}

/** The versions of a debate's answer the page shows of what one dig wrote, in lower case. */
export const versionsShownOf = async (lists: PageLists, contribution: PublicContributionRead): Promise<readonly string[]> => (await lists.shown(contribution.publication_ref))
  .filter((one) => one.kind === "MAIN_ANSWER" && one.contributed_at === contribution.contributed_at).map((one) => lower(one.update_id));

/**
 * THE ONE QUESTION of the runner for "does the page keep this version's structure and notebook beside it?" (`contribution`, the public dig that wrote it).
 * The page may show a version as its plain text alone, its check never having read the rest: nothing of that rest is then read for anybody's dig, on the
 * public page or in private. A page that cannot be read is logged and keeps nothing.
 */
export async function pageKeepsPartsOf(pool: Pool, runId: string, lists: PageLists, contribution: PublicContributionRead, log?: Log): Promise<boolean> {
  const shown = await versionsShownOf(lists, contribution);
  const kept = await new PostgresPublicPageRepository(pool).readResult(contribution.publication_ref).catch((error: unknown) => {
    log?.("PUBLIC_PAGE_LIST_UNREAD", { runId, list: "PIECES", code: codeOf(error) });
    return [];
  });
  return kept.some(({ piece }) => shown.includes(lower(piece)));
}

export type OwnPageRows = Readonly<{
  /** Of the rows of `lineRunId`'s paths (0138's line, whole and in its order), those on the author's own page. */
  lineOf: (lineRunId: string, entries: readonly PathLineEntry[]) => Promise<readonly PathLineEntry[]>;
  /**
   * The versions of the debate's answer on the author's own page that count, oldest first. `byVisitor`: a public dig wrote it. `holdsParts`: whether its
   * structure and its notebook may be read too: always when it stands there as the author's own; one that stands there because the public page took it, only
   * when that page keeps them (`pageKeepsPartsOf`).
   */
  versions: () => Promise<readonly OwnPageVersion[]>;
}>;

export type OwnPageVersion = Readonly<{ row: MainAnswerUpdateRead; byVisitor: boolean; holdsParts: () => Promise<boolean> }>;

/** One reading of the page around `runId`, any debate of the author's (the first one, or a dig of theirs). Made anew for each reading: nothing is kept after it. */
export function ownPageRowsOf(pool: Pool, runId: string, log?: Log): OwnPageRows {
  const contributions = new PostgresPublicDebateRunnerRepository(pool);
  const lists = pageListsOf(pool, runId, log);
  const { takenAt, pathTakenAt } = pageTakesOf(pool, runId, lists, log);
  const once = <T>(read: (id: string) => Promise<T>) => {
    const kept = new Map<string, Promise<T>>();
    return (id: string): Promise<T> => {
      const held = kept.get(lower(id)) ?? read(lower(id));
      kept.set(lower(id), held);
      return held;
    };
  };
  const contributionOf = once((id) => contributions.readContribution(id));
  const ownerOf = once((id) => ownerOfRun(pool, id));
  let standsSince: Promise<string | null> | null = null;
  const since = (): Promise<string | null> => standsSince ??= ownPageSinceOf(pool, runId, contributionOf, ownerOf);
  const isAuthors = async (digRunId: string): Promise<boolean> => {
    const author = await ownerOf(runId);
    return author !== null && await ownerOf(digRunId) === author;
  };
  /** The rows of one line with what the page says of each, and the texts among them as the shared rule follows them. `paid`: digs whose version the author paid for, theirs also once deleted. */
  const readLineOf = async (lineRunId: string, entries: readonly PathLineEntry[], paid: ReadonlySet<string> = new Set()) => {
    const rows = [];
    for (const entry of entries) {
      // A rewrite (0134) is a private dig's always, and only a public dig's row can be off the page.
      const contribution = entry.source === "PATH_REWRITE" ? null : await contributionOf(entry.run_id);
      rows.push({ entry, contribution, byAuthor: contribution === null || paid.has(lower(entry.run_id)) || await isAuthors(entry.run_id), climbed: (entry.climb_step ?? 0) >= 1 });
    }
    // What the author's own climbed rows say they were written on.
    const reads = new Map<string, UnshownRead>();
    for (const { entry } of rows.filter((row) => row.contribution !== null && row.byAuthor && row.climbed && row.entry.entry_id !== null && finished(row.entry.state))) {
      for (const [id, one] of await readUnshownReads(pool, entry.run_id, PATH_UPDATE_CARRIER, [{ id: entry.entry_id!, content: entry.content }])) reads.set(id, one);
    }
    // The page is asked for a visitor's rows, and for the author's own that climbed only when a visitor's stands on the line too, or one names a row it read.
    const visited = rows.some((row) => !row.byAuthor) || [...reads.values()].some((one) => one !== null && one.length > 0);
    const read = [];
    for (const row of rows) {
      const { entry, contribution, byAuthor, climbed } = row;
      read.push({ ...row, pageTookAt: contribution === null || (byAuthor && !(climbed && visited)) ? null : await pathTakenAt(lineRunId, entry, contribution) });
    }
    const texts = read.flatMap(({ entry, contribution, byAuthor, climbed, pageTookAt }): readonly OwnPageReadText[] =>
      entry.entry_id === null || !finished(entry.state) || (contribution !== null && !climbed && (entry.held || entry.hidden)) ? []
        : [{ id: entry.entry_id, positionRef: entry.position_ref, publicSide: contribution !== null, byAuthor, climbed, shown: pageTookAt !== null,
          writtenAt: entry.recorded_at, unchecked: isUncheckedLevel(entry), read: reads.get(lower(entry.entry_id)) ?? null }]);
    return { read, texts };
  };
  return Object.freeze({
    lineOf: async (lineRunId, entries) => {
      const { read, texts } = await readLineOf(lineRunId, entries);
      const resting = pathTextsRestingOnUnshown(texts);
      const kept: PathLineEntry[] = [];
      for (const { entry, contribution, byAuthor, pageTookAt } of read) {
        const at = byAuthor && !(entry.entry_id !== null && resting.has(lower(entry.entry_id))) ? entry.recorded_at : pageTookAt;
        if (contribution === null || (at !== null && isOnOwnPage({ publicSide: true, at }, await since()))) kept.push(entry);
      }
      return Object.freeze(kept);
    },
    versions: async () => {
      const tree = new PostgresTreeUpdateRunnerRepository(pool);
      const stored = (await tree.readMainAnswers(runId)) ?? [];
      const author = await ownerOf(runId);
      const found = [];
      for (const row of stored) {
        const contribution = await contributionOf(row.trigger_run_id);
        found.push({ row, contribution, paidByAuthor: author !== null && isPaidByAuthor(row.paid_by_owner_ref, author) });
      }
      // The debate's paths are read, and a version opened, only for one a public dig of the author's wrote: it may have read a visitor's text.
      const authorsPublic = found.filter((one) => one.contribution !== null && one.paidByAuthor).map((one) => one.row);
      const texts = authorsPublic.length === 0 ? []
        : (await readLineOf(runId, (await tree.readLine(runId)) ?? [], new Set(authorsPublic.map((row) => lower(row.trigger_run_id))))).texts;
      const reads = await readUnshownReads(pool, runId, MAIN_ANSWER_UPDATE_CARRIER, authorsPublic.map((row) => ({ id: row.update_id, content: row.content })));
      const readOf = (row: MainAnswerUpdateRead): UnshownRead => reads.get(lower(row.update_id)) ?? null;
      // The page is asked only when a visitor wrote a version or such a text: until then every one is the author's own.
      const asked = authorsPublic.some((row) => mayHoldUnshown(readOf(row), texts, row.recorded_at)) || found.some((one) => one.contribution !== null && !one.paidByAuthor);
      const versions = [];
      for (const { row, contribution, paidByAuthor } of found) {
        // The site tells a version by its dig's path on the page, so a version whose dig shows no path there is passed over here too.
        const pageTookAt = !asked || contribution === null || contribution.outcome !== "ALLOWED" || await takenAt(contribution, (one) => one.kind === "PATH") === null
          ? null : await takenAt(contribution, (one) => one.kind === "MAIN_ANSWER");
        versions.push({ row, contribution, paidByAuthor, pageTookAt });
      }
      const resting = ownVersionsResting(versions.map(({ row, contribution, paidByAuthor, pageTookAt }) => ({ id: row.update_id, basedOn: row.based_on_update_id,
        visitors: contribution !== null && !paidByAuthor, shown: pageTookAt !== null, authorsPublic: contribution !== null && paidByAuthor, writtenAt: row.recorded_at, read: readOf(row) })), texts);
      const kept: OwnPageVersion[] = [];
      for (const { row, contribution, paidByAuthor, pageTookAt } of versions) {
        if (!finished(row.outcome) || row.content === null || (contribution !== null && contribution.outcome !== "ALLOWED")) continue;
        const restsOnUnshown = resting.has(lower(row.update_id));
        if (contribution === null || isVersionOnOwnPage({ publicSide: true, paidByAuthor, restsOnUnshown, writtenAt: row.recorded_at, pageTookAt }, await since())) {
          kept.push(Object.freeze({ row, byVisitor: contribution !== null,
            holdsParts: async () => contribution === null || (paidByAuthor && !restsOnUnshown) || await pageKeepsPartsOf(pool, runId, lists, contribution, log) }));
        }
      }
      return Object.freeze(kept);
    }
  });
}

/**
 * THE ONE FUNCTION for the rows of a path (stage 2's items of a path call it too): of `entries`, the line of `runId` as
 * `PostgresTreeUpdateRunnerRepository.readLine` gives it, those on the author's own page, in the same order. Ask it before the text a dig starts from
 * is looked for, and before any row is opened. It throws only when the database cannot be read.
 */
export const ownPageLineOf = (pool: Pool, runId: string, entries: readonly PathLineEntry[], log?: Log): Promise<readonly PathLineEntry[]> =>
  ownPageRowsOf(pool, runId, log).lineOf(runId, entries);

/**
 * Whether a public dig's own text that does not say the page showed all it was written on (`isFromShown`) still rests on words the page does not show: false
 * only when the page has taken every row its mark names since (`read`, of the line of `lineRunId`, the debate it was dug on). One that is not on that line any
 * more, deleted with its dig, was never shown to have been taken; nor were those of a text that names none (null: a mark without rows, or neither sign), nor
 * any on a page that cannot be read.
 */
export async function restsOnUnshown(pool: Pool, runId: string, lineRunId: string, read: readonly string[] | null, log?: Log): Promise<boolean> {
  if (read === null) return true;
  const contributions = new PostgresPublicDebateRunnerRepository(pool);
  const { pathTakenAt } = pageTakesOf(pool, runId, pageListsOf(pool, runId, log), log);
  const line = (await new PostgresPublicTreeRunnerRepository(pool).readLine(lineRunId)) ?? [];
  for (const id of read) {
    const entry = line.find((one) => one.entry_id !== null && lower(one.entry_id) === lower(id));
    const wrote = entry === undefined ? null : await contributions.readContribution(entry.run_id);
    if (entry === undefined || wrote?.outcome !== "ALLOWED" || await pathTakenAt(lineRunId, entry, wrote) === null) return true;
  }
  return false;
}

/**
 * The rows of a line that staff closed (0150: whatever a public dig wrote before the last review step on its page). They are listed as hidden and
 * without their text, yet the database still counts them when it says which row stands before a turn (0138 `path_line_front` reads 0250's rows,
 * which know nothing of a review). Whoever is to name that row must count them too, or nothing they write is ever stored. In lower case.
 */
export async function closedRowsOf(pool: Pool, entries: readonly PathLineEntry[]): Promise<ReadonlySet<string>> {
  const contributions = new PostgresPublicDebateRunnerRepository(pool);
  const closed = new Set<string>();
  for (const [at, entry] of entries.entries()) {
    if (!entry.hidden || entry.held || entry.content !== null || entry.entry_id === null || !finished(entry.state)) continue;
    // A public dig's own text is hidden for the database too when the dig was not allowed, or was written again in a later round.
    if (entry.kind === "PUBLIC_DIG" && ((await contributions.readContribution(entry.run_id))?.outcome !== "ALLOWED"
      || entries.slice(at + 1).some((later) => later.run_id === entry.run_id && later.climb_step === entry.climb_step))) continue;
    closed.add(lower(entry.entry_id));
  }
  return closed;
}

/** Who owns the run now: 0037's latest ownership event, a clear id that opens nothing. Null when it has none, or when this login cannot see it. */
export async function ownerOfRun(pool: Pool, runId: string): Promise<string | null> {
  return (await pool.query<{ owner_ref: string }>(
    "SELECT event.owner_ref::text AS owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = $1 ORDER BY event.at_seq DESC LIMIT 1",
    [runId])).rows[0]?.owner_ref ?? null;
}

/**
 * Since when the author's page stands still, as the site's reader tells it. The runner's login may not ask for "a person's own contributions", so the
 * author's public digs on the debate are found among their own runs, each asked for its contribution. Null also on a debate that is not the author's: a
 * dig of theirs on somebody else's page follows that page.
 */
async function ownPageSinceOf(pool: Pool, runId: string, contributionOf: (id: string) => Promise<PublicContributionRead | null>, ownerOf: (id: string) => Promise<string | null>): Promise<string | null> {
  const investigations = new PostgresInvestigationRunnerRepository(pool);
  const author = await ownerOf(runId);
  if (author === null) return null;
  let root = lower(runId);
  // Two steps at most: a private dig, the public dig it hangs under, the debate, which is the root of itself.
  for (let step = 0; ; step += 1) {
    if (step === 4) throw new TypeError("OWN_PAGE_ROOT_UNRESOLVED");
    const next = lower((await contributionOf(root))?.root_run_id ?? (await investigations.ofRun(root))?.root_run_id ?? root);
    if (next === root) break;
    root = next;
  }
  if (await ownerOf(root) !== author) return null;
  const publicDigs = (await pool.query<{ run_id: string }>(
    `SELECT lower(own.run_id::text) AS run_id FROM (SELECT DISTINCT ON (event.run_id) event.run_id, event.owner_ref FROM core.run_ownership_event AS event
        WHERE event.run_id IN (SELECT mine.run_id FROM core.run_ownership_event AS mine WHERE mine.owner_ref = $1::uuid) ORDER BY event.run_id, event.at_seq DESC) AS own
      WHERE own.owner_ref = $1::uuid AND lower(identity.read_public_contribution_of_run(own.run_id)->>'root_run_id') = $2`, [author, root])).rows.map((row) => row.run_id);
  const joined = new Map<string, string>();
  for (const debate of [root, ...publicDigs]) {
    for (const member of (await investigations.ofRun(debate))?.members ?? []) {
      if (member.parent_run_id !== null && await contributionOf(member.run_id) === null) joined.set(lower(member.run_id), member.joined_at);
    }
  }
  if (joined.size === 0) return null;
  const standing = (await pool.query<{ run_id: string; served: boolean; failed: boolean }>(
    `SELECT lower(run.run_id::text) AS run_id, EXISTS (SELECT 1 FROM serve.answer AS answer WHERE answer.run_id = run.run_id) AS served,
        EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = run.run_id AND work.state = 'FAILED') AS failed
       FROM core.run AS run WHERE run.run_id = ANY($1::uuid[])`, [[...joined.keys()]])).rows;
  return ownPageStandsSince(standing.map((row): OwnPageDig => ({ joinedAt: joined.get(row.run_id)!, publicSide: false,
    standing: row.served ? "SERVED" : row.failed ? "ENDED_WITHOUT_ANSWER" : "RUNNING" })));
}
