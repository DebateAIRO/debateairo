/**
 * WHEN THE AUTHOR'S OWN PAGE STANDS STILL (the owner's rule of 24 December 2026, repair OWN-PAGE). Pure, and shared by the page's reads here and
 * by the runner, so both always cut in the same place.
 *
 * Once a public debate holds a private dig of its author, what public digs wrote after that dig joined is no part of the author's own page: the
 * page goes on from what they dug on and from their own private digs, and the public page alone follows the public digs. A public dig is
 * anybody's, the author's own too. What public digs wrote before stays: it is the page the author dug on. With no private dig, nothing is cut.
 */
export type OwnPageDig = Readonly<{
  /** When the dig joined the debate. */
  joinedAt: string;
  /** The dig belongs to the public page. */
  publicSide: boolean;
  /** SERVED: it has an answer, also one that found nothing. ENDED_WITHOUT_ANSWER: it failed. RUNNING: neither yet. */
  standing: "RUNNING" | "SERVED" | "ENDED_WITHOUT_ANSWER";
}>;

/** Since when the page stands still: the joining of its first private dig that runs or has an answer; null: it follows the public page. */
export function ownPageStandsSince(digs: readonly OwnPageDig[]): string | null {
  const holding = digs.filter((dig) => !dig.publicSide && dig.standing !== "ENDED_WITHOUT_ANSWER").map((dig) => dig.joinedAt);
  return holding.reduce<string | null>((first, at) => (first === null || Date.parse(at) < Date.parse(first) ? at : first), null);
}

/**
 * Whether a row a dig wrote (a version of the answer, a path's text, an added path) is on the author's own page. `at`: when it was recorded;
 * null: it is still being written, so it would come after. In the same millisecond as `since`, a public row is not on the page.
 */
export function isOnOwnPage(row: Readonly<{ publicSide: boolean; at: string | null }>, since: string | null): boolean {
  if (since === null || !row.publicSide) return true;
  return row.at !== null && Date.parse(row.at) < Date.parse(since);
}

/** A version of the debate's answer, as the author's own page decides on it; the runner decides by the same members on what it hands their private digs. */
export type OwnPageVersion = Readonly<{
  /** The dig that wrote it belongs to the public page: anybody's, the author's own too. */
  publicSide: boolean;
  /** `isPaidByAuthor` of the version's own `paid_by_owner_ref`. */
  paidByAuthor: boolean;
  /** One the author paid for that may hold a visitor's text the page does not show now: it is among `versionsRestingOnUnshown`. */
  restsOnUnshown: boolean;
  /** The version's own `recorded_at`. */
  writtenAt: string;
  /** `recorded_at` of the public page's MAIN_ANSWER entry for it (0150's `read_public_debate_updates`), the time the map cuts by too; null: the page does not show it now (refused, waiting, on hold, not known). */
  pageTookAt: string | null;
}>;

/** Whether the author paid for a version. One that names nobody is not known to be theirs. */
export function isPaidByAuthor(paidByOwnerRef: string | null | undefined, authorOwnerRef: string): boolean {
  return paidByOwnerRef?.toLowerCase() === authorOwnerRef.toLowerCase();
}

/** A finished version of the debate's answer in the order it was stored, as `versionsRestingOnUnshown` follows it. */
export type OwnPageVersionLink = Readonly<{
  /** `update_id`. */
  id: string;
  /** `based_on_update_id`: the newest version when this one was stored; null: none. */
  basedOn: string | null;
  /** A public dig wrote it and the author did not pay for it. */
  visitors: boolean;
  /** The page shows it now: `pageTookAt` is not null. */
  shown: boolean;
  /** One a public dig of the author's wrote after reading a path's text the page does not show now (`readsUnshownText`, or the rows it names). Left out: no. */
  readUnshown?: boolean;
  /** What its own content says it was written on (`UnshownRead`): then `readUnshown` alone tells, and nothing that stands before it. Left out, as null: it does not say. */
  read?: UnshownRead;
}>;

/**
 * The author's own versions, by id in lower case, that rest on a visitor's version the page does not show now (refused, waiting, or not known): the
 * public lane writes a version from the newest one that is not refused, so a visitor's text the page refused later may stand in it. Followed from
 * version to version, through the author's own ones, up to the first one the page shows, whose text its check let through. A version named and not
 * listed is not known to be shown. The page judges each text on its own: it may show a visitor's version and refuse what the same dig wrote on a
 * path, which a later version was written from too; so one that read such a text (`readUnshown`) rests on it, and so do those written from it. All this is
 * for a version that does not say what it was written on. One that says it (`read`) is judged by the rows it names alone, whatever stands before it; one
 * that says the page showed all of it names none, and is its author's at once (the owner, 24 December 2026).
 */
export function versionsRestingOnUnshown(versions: readonly OwnPageVersionLink[]): ReadonlySet<string> {
  const byId = new Map(versions.map((version) => [version.id.toLowerCase(), version]));
  const rests = (version: OwnPageVersionLink): boolean => {
    if (version.read != null || version.readUnshown === true) return version.readUnshown === true;
    const passed = new Set<OwnPageVersionLink>();
    for (let at = version; at.basedOn !== null && !passed.has(at);) {
      passed.add(at);
      const base = byId.get(at.basedOn.toLowerCase());
      if (base === undefined || (base.visitors && !base.shown)) return true;
      if (base.shown) return false;
      if (base.readUnshown === true) return true;
      at = base;
    }
    return false;
  };
  return new Set(versions.filter((version) => !version.visitors && rests(version)).map((version) => version.id.toLowerCase()));
}

/**
 * A public dig's text of a level above that came out unchanged. "Unchanged" is code's measure (the runner's path-change.ts): some words can differ, and
 * they are kept. The page is never owed such a row (0250), so no check reads it: the page does not show it, and nobody else's dig may read it.
 */
export const isUncheckedLevel = (entry: Readonly<{ climb_step: number | null; changed: boolean | null }>): boolean => (entry.climb_step ?? 0) >= 1 && entry.changed !== true;

/** A finished text of a path, as `pathTextsRestingOnUnshown` follows it. */
export type OwnPagePathText = Readonly<{
  /** `entry_id` of the row. */
  id: string;
  positionRef: string;
  /** The dig that wrote it belongs to the public page. */
  publicSide: boolean;
  /** That dig is the author's own. */
  byAuthor: boolean;
  /** It climbed up from a dig below (`climb_step` 1 or more); a dig's own rewrite passed its one check before it was public. */
  climbed: boolean;
  /** The page shows it now; read for a climbed one only. Never true of one that came out unchanged (`changed` not true): no check ever reads its words. */
  shown: boolean;
  /** What the author's own climbed one says it was written on (`unshownReadOf`). Left out, as null: it does not say. */
  read?: UnshownRead;
}>;

/**
 * The same for the texts of the paths: the author's own climbed ones, by id in lower case, that rest on a visitor's climbed one the page does not
 * show now. One that says what it was written on is judged by the rows it names alone (`restsOnNamed`), whichever path or debate each is on: a dig under
 * another dig reads that one's paths too. Of one that does not, the line does not tell which text it was written from, so it is taken to be the public one before
 * it on its path. `line`: ONE debate's rows as 0138's line orders them, every finished one, closed or refused too, but for a public dig's own rewrite whose
 * contribution is not allowed, which no later dig ever read.
 */
export function pathTextsRestingOnUnshown(line: readonly OwnPagePathText[]): ReadonlySet<string> {
  const newest = new Map<string, string>();
  const publicRows = line.filter((row) => row.publicSide);
  const resting = (named: ReadonlySet<string>): ReadonlySet<string> => {
    newest.clear();
    return versionsRestingOnUnshown(publicRows.map((row) => {
      const path = row.positionRef.toLowerCase();
      const basedOn = newest.get(path) ?? null;
      newest.set(path, row.id);
      return { id: row.id, basedOn, visitors: !row.byAuthor, shown: row.shown || !row.climbed, readUnshown: named.has(row.id.toLowerCase()), read: row.read ?? null };
    }));
  };
  const rests = restingWithNamed(resting, (known) => {
    const rows = namedTextsOf(publicRows, known);
    return new Set(publicRows.filter((row) => row.byAuthor && row.read != null && restsOnNamed(row.read, rows)).map((row) => row.id.toLowerCase()));
  });
  return new Set(publicRows.filter((row) => row.climbed && rests.has(row.id.toLowerCase())).map((row) => row.id.toLowerCase()));
}

/** What a public row says it was written on: the rows the page did not show at that moment, by id; none ([]): the page showed all of it; null: it does not say. */
export type UnshownRead = readonly string[] | null;
/** A row as one that names it asks after it. */
type NamedRow = Readonly<{ visitors: boolean; shown: boolean; read: UnshownRead; /** Whether it rests on a visitor's, when it does not say itself. */ rests: boolean }>;
const namedTextsOf = (texts: readonly OwnPagePathText[], resting: ReadonlySet<string>): ReadonlyMap<string, NamedRow> => new Map(texts.filter((row) => row.publicSide)
  .map((row) => [row.id.toLowerCase(), { visitors: !row.byAuthor, shown: row.shown || !row.climbed, read: row.read ?? null, rests: resting.has(row.id.toLowerCase()) }]));

/**
 * Whether the page does not show one of the rows named now. One of the author's own is theirs whatever the page says of it, so what IT was written on is
 * asked instead. One that is not among `rows` is not known to be shown: it is gone, or stands on a visitor's own line, which the author may not read.
 */
function restsOnNamed(read: readonly string[], rows: ReadonlyMap<string, NamedRow>): boolean {
  const passed = new Set<string>();
  const unshown = (id: string): boolean => {
    const key = id.toLowerCase();
    if (passed.has(key)) return false;
    passed.add(key);
    const row = rows.get(key);
    if (row === undefined) return true;
    if (row.shown) return false;
    return row.visitors || (row.read === null ? row.rests : row.read.some(unshown));
  };
  return read.some(unshown);
}

/**
 * The rows that rest on something not shown, with those the marks tell of. A row that does not say may stand on a marked one that rests, and another may name
 * that row in turn, so what is known is asked again until nothing is added.
 */
function restingWithNamed(resting: (named: ReadonlySet<string>) => ReadonlySet<string>, namedBy: (known: ReadonlySet<string>) => ReadonlySet<string>): ReadonlySet<string> {
  let known = resting(new Set());
  for (;;) {
    const next = resting(namedBy(known));
    if (next.size === known.size) return next;
    known = next;
  }
}

/** The same text, as a version of the answer written later read it. */
export type OwnPageReadText = OwnPagePathText & Readonly<{ /** The row's own `recorded_at`. */ writtenAt: string | null; /** `isUncheckedLevel` of the row: no public dig reads it. */ unchecked: boolean }>;

/**
 * Whether a version of the answer a public dig wrote at `writtenAt`, which does not say itself what it was written on, was written from a visitor's text the page
 * does not show now: of each path it read the newest public text, so that one counts when it is a visitor's the page does not show, or the author's own that rests
 * on one. A text the page refused before the version was written was not read, but nothing says when; it counts. A text that came out unchanged
 * is passed over as the newest one, but the author's own after it rests on it: the releases that wrote such versions did read it. `line`: as in
 * `pathTextsRestingOnUnshown`, the debate's own.
 */
export function readsUnshownText(line: readonly OwnPageReadText[], writtenAt: string): boolean {
  const before = line.filter((row) => row.publicSide && row.writtenAt !== null && Date.parse(row.writtenAt) <= Date.parse(writtenAt));
  const resting = pathTextsRestingOnUnshown(before);
  const newest = new Map(before.filter((row) => !row.unchecked).map((row) => [row.positionRef.toLowerCase(), row]));
  return [...newest.values()].some((row) => row.climbed && !row.shown && (!row.byAuthor || resting.has(row.id.toLowerCase())));
}

/** Whether a version of the author's may rest on a visitor's text, so that the page has to be asked: it names rows, or does not say and read such a text. */
export const mayHoldUnshown = (read: UnshownRead, line: readonly OwnPageReadText[], writtenAt: string): boolean =>
  (read === null ? readsUnshownText(line, writtenAt) : read.length > 0);

/** A finished version of the debate's answer as `ownVersionsResting` judges it. */
export type OwnPageStoredVersion = Pick<OwnPageVersionLink, "id" | "basedOn" | "visitors" | "shown"> & Readonly<{
  /** A public dig of the author's wrote it. */
  authorsPublic: boolean;
  /** `recorded_at`. */
  writtenAt: string;
  /** What it says it was written on, of one of `authorsPublic`; null: it does not say. */
  read: UnshownRead;
}>;

/**
 * THE ONE RULE for which of the author's own versions, by id in lower case, may hold a visitor's words the page does not show now. One that says what it was written
 * on is judged by exactly those rows, so a text the page refused before it was begun takes nothing from the author; one that does not say, from a release before
 * this one, by the paths' texts that stood before it (`readsUnshownText`) and the visitors' versions before it (`versionsRestingOnUnshown`). `line`: the
 * debate's own.
 */
export function ownVersionsResting(versions: readonly OwnPageStoredVersion[], line: readonly OwnPageReadText[]): ReadonlySet<string> {
  const byTexts = new Set(versions.filter((version) => version.authorsPublic && version.read === null && readsUnshownText(line, version.writtenAt)).map((version) => version.id));
  const resting = (named: ReadonlySet<string>): ReadonlySet<string> => versionsRestingOnUnshown(versions.map((version) => ({ id: version.id, basedOn: version.basedOn, visitors: version.visitors,
    shown: version.shown, readUnshown: byTexts.has(version.id) || named.has(version.id), read: version.read })));
  const texts = namedTextsOf(line, pathTextsRestingOnUnshown(line));
  return restingWithNamed(resting, (known) => {
    const rows = new Map([...texts,
      ...versions.map((version) => [version.id.toLowerCase(), { visitors: version.visitors, shown: version.shown, read: version.read, rests: known.has(version.id.toLowerCase()) }] as const)]);
    return new Set(versions.filter((version) => version.authorsPublic && version.read !== null && restsOnNamed(version.read, rows)).map((version) => version.id));
  });
}

/**
 * The rows of a path's line that the author's list holds, in order: those `listed`, each dig's newest attempt alone (0196, 0197: an attempt is a row of its own
 * at the end of the line). A finished row left out, a visitor's, may have made something else of the path, and the author's next text was written on that: the
 * list would then not follow on, so it starts after that row; when its dig is deleted the row is gone from the line, and it starts at that next text.
 */
export function authorsListOf<T extends Readonly<{ run_id: string; position_ref: string }>>(line: readonly T[],
  row: Readonly<{ listed: (entry: T) => boolean; finished: (entry: T) => boolean; fatesOf: (entry: T) => Readonly<{ before: string | null; after: string | null }> }>): readonly T[] {
  const digOf = (entry: T): string => `${entry.position_ref} ${entry.run_id}`.toLowerCase();
  const newestOf = new Map(line.map((entry) => [digOf(entry), entry]));
  type Path = { kept: T[]; /** What the newest finished text it holds came to. */ after: string | null; /** Where in `kept` the newest finished row left out since stood. */ gap: number | null };
  const paths = new Map<string, Path>();
  for (const entry of line) {
    if (newestOf.get(digOf(entry)) !== entry) continue;
    const path = paths.get(entry.position_ref) ?? { kept: [], after: null, gap: null };
    paths.set(entry.position_ref, path);
    if (!row.listed(entry)) {
      if (row.finished(entry)) path.gap = path.kept.length;
      continue;
    }
    if (row.finished(entry)) {
      const { before, after } = row.fatesOf(entry);
      if (path.after !== null && before !== path.after) path.kept.splice(0, path.gap ?? path.kept.length);
      [path.after, path.gap] = [after, null];
    }
    path.kept.push(entry);
  }
  const kept = new Set([...paths.values()].flatMap((path) => path.kept));
  return line.filter((entry) => kept.has(entry));
}

/**
 * Whether a version of the answer is on the author's own page. A visitor's is there only while the page shows it, and only when the page took it
 * before the author's page stood still: one let through later never changes that page, whenever it was written. One the author paid for is
 * theirs, so what the page's check says of it (refused, waiting) takes nothing from their own page; it is cut by when it was written, as their
 * paths' texts are; but one that rests on a visitor's version or text the page does not show (`restsOnUnshown`) is judged by the page as that one is, or the
 * visitor's text would reach the author through it. A version a review of the team closed has no text in any reader (0150's `public_review_row_closed`), the author's neither: that
 * is the database's, not decided here, and the version before it stands.
 */
export function isVersionOnOwnPage(version: OwnPageVersion, since: string | null): boolean {
  if (!version.publicSide) return true;
  if (version.paidByAuthor && !version.restsOnUnshown) return isOnOwnPage({ publicSide: true, at: version.writtenAt }, since);
  return version.pageTookAt !== null && isOnOwnPage({ publicSide: true, at: version.pageTookAt }, since);
}

/**
 * An id no row can have: named by the mark of a text nobody can tell what it was written on. It is never found, so it counts as not shown and the page is asked
 * every time, where a mark that names none is judged by the careful rule of rows that do not say.
 */
export const NO_ROW_ID = "00000000-0000-0000-0000-000000000000";
/**
 * A public dig's row (a path's text or a version of the answer) keeps this mark under its seal when its words were written on words the page did not
 * show at that moment: another dig's text of a level above, or another dig's version, that still waited for the page's check. The page may refuse
 * those later, or their owner delete them, so what was written on them is never copied without a check. The mark names the rows read (`update_id`, ids
 * alone): what became of each can be asked later, and one that is not found any more is not shown. A mark that names none is one from before it did, and
 * counts the same. Words taken from an earlier reading of the sources (the runner's `wordsReused`) are marked with `NO_ROW_ID`. Read member by member: a
 * release that does not know it reads the row as before. It is the engine's own: no person is shown it.
 */
export const withUnshownMark = <T extends object>(content: T, read: readonly string[]): T => Object.freeze({ ...content, from_unshown: Object.freeze([...read]) });
/**
 * The other sign, kept in the same way: the page showed every word the row was written on. A row with neither sign is one from a release before this one, and says
 * nothing. It opens no door by itself: what is copied to the page with no check asks `isFromShown` beside the conditions it had.
 */
export const withShownMark = <T extends object>(content: T): T => Object.freeze({ ...content, from_shown: true });
const markOf = (content: unknown): Readonly<{ from_unshown?: unknown; from_shown?: unknown }> => (typeof content === "object" && content !== null ? content : {});
export const isFromUnshown = (content: unknown): boolean => markOf(content).from_unshown !== undefined;
/** The rows the mark names; null: there is no mark, or one that does not say which. */
export function unshownReadOf(content: unknown): readonly string[] | null {
  const read = markOf(content).from_unshown;
  return Array.isArray(read) && read.length > 0 && read.every((id): id is string => typeof id === "string") ? read : null;
}
/** What a public row says it was written on, by either sign. */
export const unshownReadBy = (content: unknown): UnshownRead => (!isFromUnshown(content) && markOf(content).from_shown === true ? [] : unshownReadOf(content));
/** Whether a row says that the page showed all it was written on. One that says nothing, of a release from before the signs, does not: nobody knows. */
export const isFromShown = (content: unknown): boolean => unshownReadBy(content)?.length === 0;
/** Whether a row tells nothing of what it was written on: neither sign, or a mark that names none. */
export const saysNothing = (content: unknown): boolean => unshownReadBy(content) === null;
/**
 * Whether a path's text was written item by item (`settles`): a form a later release writes, whose rows this one meets when the site goes back to it or while
 * both serve. That release lets no such text out without a check, whatever its signs say, so here too it never counts as one with nothing new to check, and
 * what is written on it counts as written on words the page does not show until the page has taken it.
 */
export const isInItems = (content: unknown): boolean => typeof content === "object" && content !== null && (content as Readonly<{ settles?: unknown }>).settles !== undefined;
/** The same content without either sign, for a person's own copy of it. */
export function withoutUnshownMark(content: unknown): unknown {
  return isFromUnshown(content) || markOf(content).from_shown !== undefined
    ? Object.fromEntries(Object.entries(content as object).filter(([name]) => name !== "from_unshown" && name !== "from_shown")) : content;
}
