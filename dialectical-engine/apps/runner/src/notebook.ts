import {
  END_GAME_LIMITS, EndGameSourceSchema, NOTEBOOK_LEFTOVER_ORDER, type Notebook, type NotebookEntry, type PathGapRound, type PathSettles
} from "@debateai/contract";
import type { LeftoverArgued } from "@debateai/story";
import { isBackAs, isRefusedExample, isSaidAs, itemForm, itemNumbersOf, itemsNamedBy, nameForm, namedItemsOf, namesItsName, sameItemAmounts, withOther } from "./end-game-checks.js";
import type { PathRewritePoint } from "./path-rewrite-material.js";
import type { PathsDossierPath } from "./paths-main-answer.js";
import { amountRunsOf } from "./result-amounts.js";
import type { DebateWebPacks, WebPack, WebPackExtract, WebPackPage } from "./web-packs.js";

/**
 * THE NOTEBOOK OF A DEBATE (design 2026-12-22, part 4), built by code from what the run already stores, with no AI call: everything the
 * debate found, as numbered entries with a status, from which one AI writes the thing the person asked for. Its shape is the contract's
 * (packages/contract/src/notebook.ts). No entry is cut, shortened or silently left out.
 *
 * THE ORDER: what the person asked for (the brief); then each path in the person's order, first what it settled, one entry an item (or its
 * question, when it has no answer), then each attack on the path's own answer; then what two paths settled differently; then the examples found
 * on pages; then the gap round's points. Every path has an entry that carries its title.
 *
 * AN ITEM THE ARGUING LEFT DISPUTED is never told as settled: its entry is open, with the other side's version in `other`, when it gave one.
 * AN OBJECTION ends as its path said (Ruling 51): one an item rests on is argued; one that belongs to another path was not argued here; one the
 * path refused is set aside. One the judges dispute stays open, taken or refused. One the path named nowhere ends as the arguing on it did.
 * AN OBJECTION THE PATH DID NOT TAKE has the path's own reason in `reason`. The reasons stay in this notebook, which is the debate's own: none
 * is in a public page's (packages/contract `publicNotebookOf`).
 *
 * THE POINTS BEHIND AN ENTRY (`node_ids`): what a path settled, the points the item rests on, or, when it names none, those the path's outcome
 * rests on; an attack, its own point, then the points that answer it; a path without an answer, its root, when it has one; the brief, an
 * example and a gap point, none; a conflict, those of its two items. After a dig, a new entry that names no points of its own holds the dig's.
 *
 * WHAT IS LEFT OVER (`leftover`, Ruling 53) is told by code alone, by facts it can see: a CONFLICT, two paths' items of one name with other
 * amounts; a MISSING_PART, a path without an answer or that settled nothing, or a missing point of the whole question; an UNTAKEN_FIX, an
 * unanswered attack with an amount its path does not hold; an UNUSED_EXAMPLE, one no saved point cites; a MISPLACED objection, another path's.
 */

type NewEntry = Omit<NotebookEntry, "ref">;

/** An entry with the members given; the others are the empty ones. Its text has no space at its edges, as the contract reads it back. */
const entryOf = (entry: Pick<NewEntry, "kind" | "status" | "text"> & Partial<NewEntry>): NewEntry =>
  ({ path_id: null, path: null, attack: null, page: null, reason: null, node_ids: [], ...entry, text: entry.text.trim() });

/** The entries numbered N<after + 1>, N<after + 2>, … */
const numberedAfter = (after: number, entries: readonly NewEntry[]): NotebookEntry[] =>
  entries.map((entry, at) => ({ ref: `N${String(after + at + 1)}`, ...entry }));

/** Every character that ends a line (the contract's one-line rule names the same ones). */
const LINE_BREAKS = /[\n\r\u000B\u000C\u0085\u2028\u2029]+/u;
const said = (texts: readonly string[]): string[] => texts.map((text) => text.trim()).filter((text) => text !== "");

/** How the arguing on an attack ended: the judges left it disputed, some point that speaks against it answers it, or nobody did. */
function attackEndOf(attack: PathRewritePoint, answers: readonly PathRewritePoint[]): Pick<NewEntry, "attack" | "status"> {
  if (attack.disputed) return { attack: "DISPUTED", status: "OPEN" };
  return answers.length > 0 ? { attack: "ANSWERED", status: "ARGUED" } : { attack: "UNANSWERED", status: "NOT_ARGUED" };
}

type PathOf = Readonly<{ path_id: string; path: string }>;
/**
 * What a path settled, item by item; `nodeIds`: the points behind an item that names none. A path that settled nothing says so in one entry of
 * what is missing: that sentence is no settled thing.
 */
const itemEntriesOf = (from: PathOf, settles: Pick<PathSettles, "items" | "nothing_settled">, nodeIds: readonly string[]): NewEntry[] => [
  ...settles.items.map((one) => entryOf({ ...from, kind: "SETTLED", status: one.disputed ? "OPEN" : "SETTLED", text: one.item,
    node_ids: [...(one.rests_on.length === 0 ? nodeIds : one.rests_on)], ...(one.other === null ? {} : { other: one.other }) })),
  ...said(settles.nothing_settled === null ? [] : [settles.nothing_settled]).map((text) => entryOf({ ...from, kind: "GAP", status: "NOT_ARGUED", leftover: "MISSING_PART", text }))
];
/** The entry `itemEntriesOf` makes of a path that settled nothing, argued since or not: no other gap of a path is one nobody argued, or a part missing. */
const saysNothingSettled = (entry: NotebookEntry): boolean => entry.kind === "GAP" && entry.path_id !== null
  && (entry.status === "NOT_ARGUED" || entry.leftover === "MISSING_PART");

const sameId = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase();

type Refusal = PathSettles["not_taken"][number];
/**
 * What a path says of itself, item by item, as its objections are read; `settles` null: it does not say it so. `went`: of what it did not take, the
 * reasons an item it held before a dig went (`refusedItemsOf`): the point each names was taken, not refused.
 */
type PathSays = Readonly<{ pathId: string; settles: PathSettles | null; went?: readonly Refusal[] }>;
/**
 * The path's own reasons for not taking a point, with the point in a few words, and the other path of the debate it belongs to, when it named
 * one; null when it gave no reason.
 */
function refusalOf(path: PathSays, pointId: string, pathIds: ReadonlySet<string>)
  : Readonly<{ said: Pick<NewEntry, "reason" | "what">; belongsTo: NewEntry["belongs_to"] }> | null {
  const refusals = (path.settles?.not_taken ?? []).filter((one) => sameId(one.point, pointId) && path.went?.includes(one) !== true);
  if (refusals.length === 0) return null;
  return { said: { what: refusals[0]!.what, reason: refusals.map((one) => one.why).join(" ").slice(0, END_GAME_LIMITS.entryTextMaxChars) },
    belongsTo: refusals.find((one) => one.path_id !== null && one.path_id !== path.pathId && pathIds.has(one.path_id))?.path_id ?? undefined };
}

/**
 * How an objection stands in the notebook (Ruling 51), first by what its path did with it, then by the arguing on it. One nobody answered that
 * gives an amount none of the path's items holds is a fix the path did not take, also when the path said why.
 */
function objectionEndOf(attack: PathRewritePoint, standingOnIt: readonly PathRewritePoint[], path: PathSays, held: ReadonlySet<string>, pathIds: ReadonlySet<string>)
  : Pick<NewEntry, "attack" | "status"> & Partial<NewEntry> {
  const taken = path.settles?.items.some((item) => item.rests_on.some((id) => sameId(id, attack.id))) === true
    || path.went?.some((one) => sameId(one.point, attack.id)) === true;
  if (taken) return attack.disputed ? attackEndOf(attack, []) : { attack: null, status: "ARGUED" };
  const end = attackEndOf(attack, standingOnIt.filter((point) => point.side === "against"));
  const refusal = refusalOf(path, attack.id, pathIds);
  if (refusal?.belongsTo !== undefined) return { attack: end.attack, status: "NOT_ARGUED", ...refusal.said, leftover: "MISPLACED", belongs_to: refusal.belongsTo };
  const fix: Partial<NewEntry> = end.attack === "UNANSWERED" && amountRunsOf(attack.text).some((amount) => !held.has(amount)) ? { leftover: "UNTAKEN_FIX" } : {};
  return refusal === null ? { ...end, ...fix } : { attack: end.attack, status: attack.disputed ? "OPEN" : "SET_ASIDE", ...refusal.said, ...fix };
}

/** The amounts a path's settled items hold, their other sides' too. */
const amountsHeldBy = (entries: readonly NewEntry[]): ReadonlySet<string> =>
  new Set(entries.filter((entry) => entry.kind === "SETTLED").flatMap((entry) => [entry.text, entry.other ?? ""]).flatMap(amountRunsOf));

/** Whether a dig was started on this entry: its very words are among those sent. */
const isAmong = (startedOn: readonly string[], entry: NotebookEntry): boolean => startedOn.some((text) => text.trim() === entry.text);
/** An objection that nobody answered, argued now: what said that it was not goes. */
const arguedNow = ({ leftover: _leftover, belongs_to: _path, what: _what, ...entry }: NotebookEntry): NotebookEntry => ({ ...entry, attack: null, status: "ARGUED", reason: null });
/** The objections of a path that a dig was started on, those an answer still tells as not checked: nobody answered them, and the path gave no reason against them. */
export const objectionsDug = (notebook: Pick<Notebook, "entries">, pathId: string, startedOn: readonly string[]): readonly NotebookEntry[] => notebook.entries.filter((entry) => entry.path_id === pathId
  && entry.kind === "ATTACK" && entry.attack === "UNANSWERED" && entry.status !== "SET_ASIDE" && isAmong(startedOn, entry));

/**
 * An earlier objection of the path a dig changed, when nobody answered or argued it: judged again as a first debate's is (`objectionEndOf`), against what the
 * path settles `now`; `was`: what it settled before the dig, so an amount only the objection gave is told from one the path itself had. TAKEN, so argued: an item
 * rests on it, or went for it; or an item it names, or any when the dig was started on this very objection (`startedOn`), has every amount it asked for.
 * Else a reason of the path's now sets it aside, and one whose amounts the path holds is no fix it lacks. In doubt it stays as it was.
 */
function objectionNow(entry: NotebookEntry, path: PathSays, was: readonly NewEntry[], now: readonly NewEntry[], startedOn: readonly string[], pathIds: ReadonlySet<string>): NotebookEntry {
  const id = entry.node_ids[0];
  if (entry.kind !== "ATTACK" || entry.attack !== "UNANSWERED" || id === undefined) return entry;
  const held = amountsHeldBy(was);
  const end = objectionEndOf({ id, text: entry.text, onId: null, side: "against", trust: null, disputed: false }, [], path, new Set([...held, ...amountsHeldBy(now)]), pathIds);
  const asked = amountRunsOf(entry.text).filter((amount) => !held.has(amount));
  const isStart = isAmong(startedOn, entry);
  const given = new Set(now.filter((item) => item.status === "SETTLED" && (isStart || namesItsName(entry.text, item.text))).flatMap((item) => amountRunsOf(item.text)));
  const { leftover, belongs_to: _path, what: _what, ...rest } = entry;
  if (end.status === "ARGUED" || (leftover === "UNTAKEN_FIX" && end.reason === undefined && asked.length > 0 && asked.every((amount) => given.has(amount)))) return arguedNow(entry);
  if (end.reason !== undefined) return { ...rest, ...end };
  if (leftover !== "UNTAKEN_FIX" || end.leftover !== undefined) return entry;
  const { leftover: _fix, ...kept } = entry;
  return kept;
}

/** The objections among `points` to the path's own answer, and every point it refused with a reason, wherever that one stands in the arguing. `answer`: what the path settles. */
function objectionEntriesOf(from: PathOf, path: PathSays, points: readonly PathRewritePoint[], answer: readonly NewEntry[], pathIds: ReadonlySet<string>): NewEntry[] {
  const held = amountsHeldBy(answer);
  return points.flatMap((attack) => {
    if (refusalOf(path, attack.id, pathIds) === null && (attack.onId !== null || attack.side !== "against")) return [];
    const standingOnIt = points.filter((point) => point.onId !== null && sameId(point.onId, attack.id));
    return [entryOf({ ...from, kind: "ATTACK", text: attack.text, node_ids: [attack.id, ...standingOnIt.map((point) => point.id)],
      ...objectionEndOf(attack, standingOnIt, path, held, pathIds) })];
  });
}

/** Whether an item stands among `items`, word for word. */
const standsIn = (items: PathSettles["items"], text: string): boolean => items.some((one) => itemForm(one.item) === itemForm(text));
/** Of what a path did not take after a dig, the reasons an item it settled `before` went: the refusals that name one, which stands no more. */
const refusedItemsOf = (settles: PathSettles, before: readonly string[]): readonly Refusal[] => settles.not_taken.filter(({ what }) =>
  itemsNamedBy(what, before).some((text) => !standsIn(settles.items, text)) && !settles.items.some((one) => isSaidAs(what, one.item) && !before.some((text) => standsIn([one], text))));
/** Whether an item set aside is back among `items`: what the later dig settled counts. */
const isBackIn = (items: PathSettles["items"], what: string, before: readonly string[]): boolean => items.some((one) => isBackAs(what, one.item, before));
/** Each such item as what it is, an item the path set aside with its reason, never as the point that shows it, which held up. */
const wentEntriesOf = (from: PathOf, went: readonly Refusal[]): NewEntry[] => went.map(({ what, why, point }) =>
  entryOf({ ...from, kind: "ATTACK", status: "SET_ASIDE", text: what, what, reason: why, node_ids: [point] }));

/**
 * One path's entries. A path whose stored answer says nothing on what it settled (`settled` absent) has neither a settled entry nor one
 * without an answer: it has an answer, and what it settled was not kept. Its attacks are listed as any other path's. With none of these either, the path would have no entry and nothing would give its
 * title: its answer's own line stands for what it settled then. `pathIds`: the debate's paths, one of which an objection may belong to.
 */
function pathEntriesOf(path: PathsDossierPath, pathIds: ReadonlySet<string>): NewEntry[] {
  const from = { path_id: path.pathId, path: path.title };
  const outcome = path.outcome;
  const answer = outcome === null || outcome.state === "FAILED"
    ? [entryOf({ ...from, kind: "PATH_FAILED", status: "NOT_ARGUED", leftover: "MISSING_PART", text: path.question,
      node_ids: path.rootNodeId === null ? [] : [path.rootNodeId] })]
    : outcome.settles !== undefined ? itemEntriesOf(from, outcome.settles, outcome.rests_on)
    : said((outcome.settled ?? "").split(LINE_BREAKS))
      .map((text) => entryOf({ ...from, kind: "SETTLED", status: "SETTLED", text, node_ids: [...outcome.rests_on] }));
  const entries = [...answer, ...objectionEntriesOf(from, { pathId: path.pathId, settles: outcome?.settles ?? null }, path.points, answer, pathIds)];
  return entries.length > 0 ? entries : said([outcome?.text?.line ?? ""])
    .map((text) => entryOf({ ...from, kind: "SETTLED", status: "SETTLED", text, node_ids: [...outcome!.rests_on] }));
}

/* ----------------------------------------------------------------- what two paths settled differently */

/** An item with an amount, of one path; `amounts` and `other`: the runs of digits of the item and of its other side; `numbers`: its amount's, each whole. */
type Settling = Readonly<{ entry: NotebookEntry; amounts: readonly string[]; other: readonly string[]; numbers: readonly string[] }>;
/** Whether the shorter list begins the longer one: "12 hours" and "12 hours at 4 °C" are one amount, the second with a detail. */
const begins = (one: readonly string[], other: readonly string[]): boolean => {
  const [short, long] = one.length <= other.length ? [one, other] : [other, one];
  return short.every((number, at) => number === long[at]);
};
/** Whether two items of one name say the same: the same amounts, one's with a detail more, or one's other side already holds the other's. */
const agree = (one: Settling, other: Settling): boolean => {
  const same = one.amounts.length === other.amounts.length && one.amounts.every((amount, at) => amount === other.amounts[at]);
  return same || begins(one.numbers, other.numbers) || other.amounts.every((amount) => one.other.includes(amount)) || one.amounts.every((amount) => other.other.includes(amount));
};
/** L32, OWNER WORDING — approved 24 Dec 2026 as shown: `{path title} — {item} / {path title} — {item}`, each half keeping its own direction (U+2068, U+2069). */
const halfOf = ({ entry }: Pick<Settling, "entry">): string => `\u2068${entry.path ?? ""} — ${entry.text}\u2069`;

/**
 * What two paths settled differently (Rulings 53 and 60): items of one name (`nameForm`) with other amounts, one entry for each differing pair
 * of neighbours, in path order, among the paths that have the item. A path that has a name twice ("Water" in two doughs) agrees with its
 * neighbour when one of the two does. `entries`: every path's, numbered.
 */
function conflictEntriesOf(entries: readonly NotebookEntry[]): NewEntry[] {
  const settled = entries.filter((entry) => entry.kind === "SETTLED");
  const named = namedItemsOf(settled);
  /** By name, each path's items of it. */
  const byName = new Map<string, Settling[][]>();
  for (const entry of settled) {
    const item = named.get(entry.ref);
    if (item === undefined) continue;
    const name = nameForm(item.name);
    const paths = byName.get(name) ?? [];
    byName.set(name, paths);
    const settling: Settling = { entry, amounts: item.amounts, other: amountRunsOf(entry.other ?? ""), numbers: itemNumbersOf(entry.text) };
    if (paths.at(-1)?.[0]!.entry.path_id === entry.path_id) paths.at(-1)!.push(settling);
    else paths.push([settling]);
  }
  return [...byName.values()].flatMap((paths) => paths.slice(1).flatMap((after, at): NewEntry[] => {
    const before = paths[at]!;
    if (before.some((one) => after.some((other) => agree(one, other)))) return [];
    const [one, other] = [before[0]!, after[0]!];
    return [entryOf({ kind: "CONFLICT", status: "NOT_ARGUED", leftover: "CONFLICT", about: [one.entry.ref, other.entry.ref], text: `${halfOf(one)} / ${halfOf(other)}`,
      node_ids: [...new Set([...one.entry.node_ids, ...other.entry.node_ids])] })];
  }));
}

/** What a disagreement is about, whichever two paths have it and in whatever words: its item's name, and the item as each of the two says it. */
type Question = Readonly<{ name: string; sides: readonly [string, string] }>;
/** The question of each disagreement of `conflicts`, by its ref or, when it has none yet, its place, as `entries` hold its two items; none where they no longer do. */
function questionsOf(conflicts: readonly NewEntry[], entries: readonly NotebookEntry[]): ReadonlyMap<NewEntry, Question> {
  const settled = entries.filter((entry) => entry.kind === "SETTLED");
  const named = namedItemsOf(settled);
  return new Map(conflicts.flatMap((conflict): [NewEntry, Question][] => {
    const [one, other] = (conflict.about ?? []).map((ref) => settled.find((entry) => entry.ref === ref));
    const item = one === undefined ? undefined : named.get(one.ref);
    return item === undefined || other === undefined ? [] : [[conflict, { name: nameForm(item.name), sides: [one!.text, other.text] }]];
  }));
}
/** Whether two disagreements are one question: one name and the same two amounts. A third amount makes another one. */
const isOneQuestion = (one: Question | undefined, other: Question | undefined): boolean => one !== undefined && other !== undefined && one.name === other.name
  && [other.sides, [...other.sides].reverse()].some((sides) => one.sides.every((side, at) => sameItemAmounts(side, sides[at]!)));

/* ----------------------------------------------------------------- the examples */

/** Ruling 9: what counts as an example where no page reader marked one. An amount is a run of digits, as the amounts check reads it. */
const EXAMPLE_AMOUNTS_MIN = 3;
const EXAMPLE_CHARS_MIN = 400;

/** Whether a checked extract is long enough, with enough amounts, to be a complete example (a recipe, a plan) and not a passing fact. */
export function isExampleExtract(quote: string): boolean {
  return quote.length >= EXAMPLE_CHARS_MIN && amountRunsOf(quote).length >= EXAMPLE_AMOUNTS_MIN;
}

/** A page's address by its id, as the caller read it: null, or no entry, when it is not known. */
export type PageLinks = ReadonlyMap<string, string | null>;
const NO_LINKS: PageLinks = new Map();
/** A page's address as the notebook may hold it; one the contract refuses counts as not known. */
function linkIn(linkOf: PageLinks, pageId: string): string | null {
  const parsed = EndGameSourceSchema.shape.link.safeParse(linkOf.get(pageId) ?? null);
  return parsed.success ? parsed.data : null;
}

/**
 * Whether two pages of the packs are one. A page's id comes from the search that found it, so a page two paths found by different searches
 * has two ids: it is told by its site and title, unless something says they differ: their addresses, or, when one is not known, their dates.
 */
function samePage(one: WebPackPage, other: WebPackPage, linkOf: PageLinks): boolean {
  if (one.pageId === other.pageId) return true;
  if (one.title === null || one.title !== other.title || one.site !== other.site) return false;
  const [link, otherLink] = [linkIn(linkOf, one.pageId), linkIn(linkOf, other.pageId)];
  return link !== null && otherLink !== null ? link === otherLink : one.date === other.date;
}

/**
 * The complete examples a pack holds of one page: those a page reader marked, whatever they say (a letter has no amounts); on a page with no
 * marked one, each extract that reads as one (`isExampleExtract`). Never the beginning of a lost one.
 */
function examplesOn(pack: WebPack, pageId: string): readonly WebPackExtract[] {
  const whole = pack.extracts.filter((extract) => extract.pageId === pageId && extract.examplePart !== true);
  const marked = whole.filter((extract) => extract.example === true);
  return marked.length > 0 ? marked : whole.filter((extract) => isExampleExtract(extract.quote));
}
/** Of a page's examples, the longest: where no reader marked one, it stands for the page. */
const longestOf = (examples: readonly WebPackExtract[]): WebPackExtract => examples.reduce((longest, one) => (one.quote.length > longest.quote.length ? one : longest));
/** A pack's pages that hold an example, in the pack's order; `lost`: those whose only example was found and not kept. */
const examplePagesOf = (pack: WebPack | undefined): readonly WebPackPage[] => (pack?.pages ?? []).filter((page) => examplesOn(pack!, page.pageId).length > 0);
const lostExamplePagesOf = (pack: WebPack | undefined): readonly WebPackPage[] => (pack?.pages ?? []).filter((page) => page.exampleLost === true && examplesOn(pack!, page.pageId).length === 0);

/** The ids of the pages whose address decides which examples are one: every page of the paths' packs that holds an example, or lost its only one, each once. */
export function examplePageIdsOf(paths: readonly Readonly<{ pathId: string }>[], packs: DebateWebPacks | null): readonly string[] {
  const packOf = (path: Readonly<{ pathId: string }>): WebPack | undefined => packs?.packOf(path.pathId);
  return [...new Set([...paths.flatMap((path) => examplePagesOf(packOf(path))), ...paths.flatMap((path) => lostExamplePagesOf(packOf(path)))].map((page) => page.pageId))];
}

/**
 * A pack a dig read (`dig`: that dig's run), the addresses of its pages that hold an example or lost it, and the labels its saved points cite. Its
 * examples are told under the first-level path the dig changed, which its own path ids (`pack.pathRef`) do not name.
 */
export type DigPack = Readonly<{ dig: string; pack: WebPack; links: PageLinks; cited: ReadonlySet<string> }>;
/** A pack as its examples are read: the path they are told under, and which dig read it (null: the first debate). */
type PackRead = Readonly<{ path: PathOf; pack: WebPack; dig: string | null; cited: ReadonlySet<string> }>;
/** The examples a notebook holds already: their texts and their pages; `lost`: the pages of those that were lost. */
type ExamplesHeld = Readonly<{ texts: readonly string[]; pages: readonly EntryPage[]; lost: readonly EntryPage[] }>;
type EntryPage = NonNullable<NotebookEntry["page"]>;
/** Whether an entry's page is this one: by its site and title, unless their addresses differ (`samePage`; an entry keeps no date). */
const isEntryPage = (held: EntryPage, page: EntryPage): boolean => held.title !== null && held.title.trim() === page.title?.trim() && held.site.trim() === page.site.trim()
  && (held.link === null || page.link === null || held.link === page.link);

/**
 * Every example a page reader marked, each under the first path whose pack keeps it, the same text once (Ruling 53); of a page nobody marked,
 * the one that stands for it (`longestOf`), the page once across the paths (`samePage`). The entry is named by the page's title (its site when
 * it has none) and holds the example's place; the text itself travels with the page in the writer's material (`exampleSourcesOf`). One whose
 * text no saved point cites, at any of its places, is left over. After them, the pages whose only example was found and could not be kept,
 * set aside as one not read in full (`withExamplesNotRead`): nobody reads its text, and it is not lost without a word. `held`: what an earlier
 * notebook lists already, after a dig: none of it is listed again.
 */
function exampleEntriesOf(packsRead: readonly PackRead[], linkOf: PageLinks, held: ExamplesHeld = { texts: [], pages: [], lost: [] }): NewEntry[] {
  const citedTexts = new Set(packsRead.flatMap(({ pack, cited }) => pack.extracts.filter((extract) => cited.has(extract.label))).map((extract) => extract.quote));
  const listed: WebPackPage[] = [];
  const told = new Set<string>(held.texts);
  const pageOf = (page: WebPackPage): EntryPage => ({ title: page.title, site: page.site, link: linkIn(linkOf, page.pageId) });
  /** Whether the page stands in the notebook already; it does from now on. */
  const isListed = (page: WebPackPage): boolean => {
    if (listed.some((kept) => samePage(kept, page, linkOf)) || held.pages.some((one) => isEntryPage(one, pageOf(page)))) return true;
    listed.push(page);
    return false;
  };
  const entryOn = (path: PathOf, page: WebPackPage, more: Pick<NewEntry, "status"> & Partial<NewEntry>): NewEntry =>
    entryOf({ kind: "EXAMPLE", ...path, text: page.title ?? page.site, page: pageOf(page), ...more });
  const found = packsRead.flatMap(({ path, pack, dig }) => examplePagesOf(pack).flatMap((page) => {
    const examples = examplesOn(pack, page.pageId);
    const marked = examples[0]!.example === true;
    const again = isListed(page);
    const own = marked ? examples : again ? [] : [longestOf(examples)];
    return own.flatMap((example) => {
      if (marked && told.has(example.quote)) return [];
      told.add(example.quote);
      const used = (marked ? [example] : examples).some((one) => citedTexts.has(one.quote));
      return [entryOn(path, page, { status: "FOUND", extract: { dig, path_id: pack.pathRef, label: example.label }, ...(used ? {} : { leftover: "UNUSED_EXAMPLE" as const }) })];
    });
  }));
  const lost = packsRead.flatMap(({ path, pack }) => lostExamplePagesOf(pack)
    .flatMap((page) => (held.lost.some((one) => isEntryPage(one, pageOf(page))) || isListed(page) ? [] : [entryOn(path, page, { status: "SET_ASIDE" })])));
  return [...found, ...lost];
}

/** The pack an example's place names: the first debate's, or, when a dig read it, that dig's own. */
export const packOfExample = (extract: NonNullable<NotebookEntry["extract"]>, packs: DebateWebPacks | null, digPacks: readonly DigPack[]): WebPack | undefined =>
  (extract.dig === null ? packs?.packOf(extract.path_id)
    : digPacks.find(({ dig, pack }) => sameId(dig, extract.dig!) && pack.pathRef === extract.path_id)?.pack);
/**
 * Where each EXAMPLE entry's text is: its page and its text, at the place the entry holds (`extract`) in the first debate's packs or in a dig's
 * (`digPacks`); none when that pack is not there. An entry without a place is one that was lost, which has no text, or one of a notebook
 * written before the places were kept (`exampleSourcesByPage`): no entry of such a one has a place in the first debate's packs.
 */
export function exampleSourcesOf(notebook: Notebook, packs: DebateWebPacks | null, linkOf: PageLinks, digPacks: readonly DigPack[] = [])
  : ReadonlyMap<string, Readonly<{ pageId: string; quote: string }>> {
  const older = notebook.entries.some((entry) => entry.extract?.dig === null) ? [] : [...exampleSourcesByPage(notebook, packs, linkOf)];
  return new Map([...older, ...notebook.entries.flatMap(({ ref, extract }): (readonly [string, Readonly<{ pageId: string; quote: string }>])[] => {
    const held = extract === undefined ? undefined : packOfExample(extract, packs, digPacks)?.extracts.find((one) => one.label === extract.label);
    return held === undefined ? [] : [[ref, Object.freeze({ pageId: held.pageId, quote: held.quote })]];
  })]);
}

/**
 * The same where no entry holds its place: the entry's page, and that page's longest example. An entry names no page id, so its page is found
 * again: in the pack of the entry's path, in the pack's order, the page of its site, title and (when the entry has one) address, no page and no
 * copy of it for two entries. An entry whose page is not there has none.
 */
function exampleSourcesByPage(notebook: Notebook, packs: DebateWebPacks | null, linkOf: PageLinks): ReturnType<typeof exampleSourcesOf> {
  const taken: WebPackPage[] = [];
  return new Map(notebook.entries.flatMap((entry): (readonly [string, Readonly<{ pageId: string; quote: string }>])[] => {
    const named = entry.kind === "EXAMPLE" && entry.extract === undefined ? entry.page : null;
    const pack = named === null || entry.path_id === null ? undefined : packs?.packOf(entry.path_id);
    const page = examplePagesOf(pack).find((candidate) => candidate.title?.trim() === named!.title?.trim() && candidate.site.trim() === named!.site.trim()
      && (named!.link === null || linkIn(linkOf, candidate.pageId) === named!.link) && !taken.some((kept) => samePage(kept, candidate, linkOf)));
    if (pack === undefined || page === undefined) return [];
    taken.push(page);
    return [[entry.ref, Object.freeze({ pageId: page.pageId, quote: longestOf(examplesOn(pack, page.pageId)).quote })]];
  }));
}

/**
 * The notebook of a debate, before the writing. `packs`: null when the debate kept no page; `gap`: null when it had no gap round; `linkOf`:
 * the addresses of the pages that hold an example (`examplePageIdsOf`), absent when none is known; `citedExtracts`: the label of every page
 * extract a saved point cites, the openings counted (a label is unique in a debate, and every path reads every path's pages).
 */
export function notebookOf(input: Readonly<{ brief: string; paths: readonly PathsDossierPath[]; gap: PathGapRound | null;
  packs: DebateWebPacks | null; linkOf?: PageLinks; citedExtracts: ReadonlySet<string> }>): Notebook {
  const titleOf = new Map<string, string>(input.paths.map((path) => [path.pathId, path.title]));
  const gaps = (input.gap?.points ?? []).map((point) => entryOf({ kind: "GAP", text: point.text, path_id: point.path_id,
    ...(point.path_id === null ? { status: "NOT_ARGUED", leftover: "MISSING_PART" } : { status: "FOUND", path: titleOf.get(point.path_id) ?? null }) }));
  // Numbered first: a conflict names its two items by their refs.
  const ofPaths = numberedAfter(0, [entryOf({ kind: "BRIEF", status: "FOUND", text: input.brief }), ...input.paths.flatMap((path) => pathEntriesOf(path, new Set(titleOf.keys())))]);
  return {
    v: 1,
    entries: [...ofPaths, ...numberedAfter(ofPaths.length, [...conflictEntriesOf(ofPaths),
      ...exampleEntriesOf(input.paths.flatMap((path): PackRead[] => { const pack = input.packs?.packOf(path.pathId);
        return pack === undefined ? [] : [{ path: { path_id: path.pathId, path: path.title }, pack, dig: null, cited: input.citedExtracts }]; }), input.linkOf ?? NO_LINKS), ...gaps])],
    rests_on: [],
    written: null
  };
}

/**
 * The notebook with the examples `refs` names set aside: their extracts did not fit the writer's call. Their entries stay, whole, and the
 * answer's lines and its writing are kept as given. One that was argued is not set aside: what was said of it stands in its entry, or that it is open.
 */
export function withExamplesNotRead(notebook: Notebook, refs: readonly string[]): Notebook {
  const notRead = new Set(refs);
  return { ...notebook, entries: notebook.entries.map((entry) =>
    (entry.kind === "EXAMPLE" && notRead.has(entry.ref) && entry.argument === undefined && !isRefusedExample(entry) ? { ...entry, status: "SET_ASIDE" } : entry)) };
}

/* ----------------------------------------------------------------- what is left over */

/** What the debate left over and nobody argued yet, in the order it is argued (`NOTEBOOK_LEFTOVER_ORDER`), then in the notebook's own. */
export function leftoversOf(notebook: Notebook): readonly NotebookEntry[] {
  return NOTEBOOK_LEFTOVER_ORDER.flatMap((kind) => notebook.entries.filter((entry) => entry.leftover === kind && entry.argument === undefined && !isRefusedExample(entry)));
}

/**
 * The notebook once leftovers were argued, by their refs: each holds what the two AIs said. When the second took the first one's proposal the
 * point is argued; else it stays open, its other side the change the first one asked for or, when it asked for none, what the second says the
 * answer should now hold. A ref that names no leftover is passed over.
 *
 * A PAGE'S EXAMPLE THEY DID NOT AGREE ON stays open by its name alone, with nothing either said (this narrows Ruling 80). The example is a stranger's
 * own words, an AI that read it may repeat an order in it, and code puts an open point's other side on the person's page after the last check. The
 * kind of the leftover decides, never its text. ONE THEY AGREED ON is argued with the first one's words alone: a second AI that obeyed the page and
 * still said that it agrees would else bring the page's words to the answer's writer by itself. Nothing tells two that both obeyed from two that agree.
 */
export function notebookWithArgued(notebook: Notebook, argued: ReadonlyMap<string, LeftoverArgued>): Notebook {
  return { ...notebook, entries: notebook.entries.map((entry): NotebookEntry => {
    const step = argued.get(entry.ref);
    if (step === undefined || entry.leftover === undefined) return entry;
    if (entry.kind === "EXAMPLE") return step.agrees ? { ...entry, status: "ARGUED", argument: step.argument.trim() } : { ...entry, status: "OPEN" };
    const both = { ...entry, attack: null, argument: step.argument.trim(), reply: step.reply.trim() };
    return step.agrees ? { ...both, status: "ARGUED" } : { ...both, status: "OPEN", other: said([step.change ?? "", step.answerNow])[0]! };
  }) };
}

/** The highest number among the refs, the entries about to go counted, so a new ref never names two things. */
const highestRefOf = (notebook: Notebook): number => Math.max(0, ...notebook.entries.map((entry) => Number(entry.ref.slice(1))));
/** The notebook with a path's newer entries: with a settled one among them, what the path settled before, or that it settled nothing, and its missing answer go. */
function withPathEntries(previous: Notebook, pathId: string, added: readonly NewEntry[]): Notebook {
  const settles = added.some((entry) => entry.kind === "SETTLED");
  const gone = (entry: NotebookEntry): boolean => settles && entry.path_id === pathId && (entry.kind === "SETTLED" || entry.kind === "PATH_FAILED" || saysNothingSettled(entry));
  return {
    v: 1,
    entries: [...previous.entries.filter((entry) => !gone(entry)), ...numberedAfter(highestRefOf(previous), added)],
    rests_on: [],
    written: null
  };
}

/** What a notebook's path holds as settled, or its word that it settled nothing. */
export const settledTextsOn = (notebook: Notebook, pathId: string): readonly string[] => settledOn(notebook.entries, pathId).map((entry) => entry.text);
const settledOn = (entries: readonly NotebookEntry[], pathId: string): readonly NotebookEntry[] =>
  entries.filter((entry) => entry.path_id === pathId && (entry.kind === "SETTLED" || saysNothingSettled(entry)));
/** Whether a notebook's path holds exactly what `settles` says, each item with its other side, in whatever order. */
export function holdsItems(notebook: Notebook, pathId: string, settles: PathSettles): boolean {
  const formOf = (entries: readonly (NotebookEntry | NewEntry)[]): string => JSON.stringify(entries.map((entry) => JSON.stringify([entry.text, entry.other ?? null])).sort());
  return formOf(settledOn(notebook.entries, pathId)) === formOf(itemEntriesOf({ path_id: pathId, path: "" }, settles, []));
}

/**
 * What two paths settled differently, looked for again after a dig by the same rule (`conflictEntriesOf`). `before`: the notebook's conflicts so far, and
 * `was`, the entries they were about; `order`: the paths in the person's order, since what a dig brought stands last. A conflict that is still there keeps
 * its entry, so its ref, its status and what was argued of it, and is about the items as they stand now; one that is not there any more goes (`kept` has
 * none of it); `added`: the new ones.
 *
 * STILL THERE is told by its text, else by its question (`isOneQuestion`): then it is told in the words of now. A question that was settled between any
 * two paths is settled between all of them: one of it that nobody argued, or that is new, ends as that one did.
 */
function conflictsAgain(before: readonly NotebookEntry[], was: readonly NotebookEntry[], entries: readonly NotebookEntry[], order: readonly string[])
  : Readonly<{ kept: ReadonlyMap<string, NotebookEntry>; added: readonly NewEntry[] }> {
  const placeOf = (entry: NotebookEntry): number => { const at = order.indexOf(entry.path_id ?? ""); return at === -1 ? order.length : at; };
  const found = conflictEntriesOf(entries.filter((entry) => entry.path_id !== null).sort((one, other) => placeOf(one) - placeOf(other)));
  const kept = new Map<string, NotebookEntry>();
  const others = found.filter((conflict) => {
    const [one, other] = conflict.about!.map((ref) => halfOf({ entry: entries.find((entry) => entry.ref === ref)! })) as [string, string];
    const same = before.find((entry) => !kept.has(entry.ref) && (entry.text === `${one} / ${other}` || entry.text === `${other} / ${one}`));
    if (same === undefined) return true;
    kept.set(same.ref, { ...same, about: same.text === conflict.text ? conflict.about! : [...conflict.about!].reverse(), node_ids: conflict.node_ids });
    return false;
  });
  const [asked, asks] = [questionsOf(before, was), questionsOf(others, entries)];
  const added = others.flatMap((conflict): NewEntry[] => {
    const same = before.filter((entry) => isOneQuestion(asked.get(entry), asks.get(conflict)));
    const own = same.find((entry) => !kept.has(entry.ref));
    const settled = same.find((entry) => entry.status === "ARGUED");
    const ended = own !== undefined && own.status !== "NOT_ARGUED" ? own : settled;
    const now: NewEntry = ended === undefined ? conflict : { ...endingOf(ended), ...conflict, status: ended.status };
    if (own === undefined) return [now];
    kept.set(own.ref, { ref: own.ref, ...now });
    return [];
  });
  return { kept, added };
}
/** What was argued of a leftover: what its two AIs said, and the other side they left. */
const endingOf = ({ argument, reply, other }: NotebookEntry): Pick<NotebookEntry, "argument" | "reply" | "other"> =>
  ({ ...(argument === undefined ? {} : { argument }), ...(reply === undefined ? {} : { reply }), ...(other === undefined ? {} : { other }) });

/** What a dig brings the notebook. Without `settles` and `order` only the first six are read, as stage 1 reads them. */
export type DigForNotebook = Readonly<{
  pathId: string;
  path: string;
  /** The texts the path settles now, an entry each; with `settles`, what this dig settled in a text of its own, one or none. A blank one is none. */
  settled: readonly string[];
  /** What the path settles now, item by item, as entries of their own after those texts. Read only without `settles`. */
  items?: PathSettles["items"];
  stillOpen: string | null;
  nodeIds: readonly string[];
  /** What the path's newest text settles, item by item, and did not take. Null: that text says it in no items. Absent: nobody read it for this path. */
  settles?: PathSettles | null;
  /** The dig's own points: its objections, with what stands on them. */
  objections?: readonly PathRewritePoint[];
  packs?: readonly DigPack[];
  /** The entry the dig was started from, by its path and its text. Null: none, or not known. */
  dug?: Readonly<{ path_id: string | null; text: string }> | null;
  /** The words the dig was started on, its picks as they were sent. */
  startedOn?: readonly string[];
  /** Of those, the ones the dig found something on (`picksFoundOn`, ./path-rewrite-sources.ts). Absent: each, or not known. */
  foundOn?: readonly string[];
  /** Whether the dig settled something, as its own check left it. */
  didSettle?: boolean;
  /** The debate's paths, in the person's order. Given: the notebook follows the dig as with `settles`, also for a path without. */
  order?: readonly string[];
  /** The texts of the examples the notebook holds so far, by their refs (`exampleSourcesOf`). */
  exampleTexts?: ReturnType<typeof exampleSourcesOf>;
}>;

/**
 * The notebook the answer is written from again after a dig (Ruling 22). A path that had no answer has one now, so the entry that said it had none
 * goes, and the one that said it settled nothing. Every other entry keeps its ref, and the new ones are numbered after the highest, the removed ones
 * counted, so a ref never names two things: whatever takes an entry away brings one. Its lines and its writing are those to come: none yet.
 *
 * TWO SHAPES, told by `settles`:
 *  - absent, as stage 1 built it: the path's settled entries give way to its words now, an entry a text, with its items beside them, and what the dig
 *    left open is added as an open gap;
 *  - given: the notebook follows the path ITEM BY ITEM. Its items take the place of what it settled before, and its words are no entry any more: the
 *    items say them, and the writer reads the words themselves in the path. Null (Ruling 95): the path's items stay, and what the dig settled is one
 *    more settled entry.
 *
 * With `settles` or `order` also: the entry the dig was started from goes once the dig settled something (Ruling 68); the path's earlier objections that
 * nobody argued are judged again against its items (`objectionNow`), and those the dig was started on are argued then too, whether the path took them or not; the dig's own objections come in as
 * a first debate's do (`objectionEntriesOf`), with each item the path says went and why (`refusedItemsOf`); one that is back is set aside no more; and the examples of its pages, found or
 * lost (`exampleEntriesOf`), so a lost one whose page is now read whole goes; what two paths settled differently is looked for again (`conflictsAgain`); and what the dig left open comes last, once a text.
 */
export function notebookAfterDig(previous: Notebook, dig: DigForNotebook): Notebook {
  const place = { path_id: dig.pathId, path: dig.path };
  const from = { ...place, node_ids: [...dig.nodeIds] };
  const words = said(dig.settled).map((text) => entryOf({ ...from, kind: "SETTLED", status: "SETTLED", text }));
  const now = dig.settles === undefined ? [...words, ...itemEntriesOf(place, { items: dig.items ?? [], nothing_settled: null }, dig.nodeIds)]
    : dig.settles === null ? words.filter((entry) => !settledTextsOn(previous, dig.pathId).includes(entry.text)) : itemEntriesOf(place, dig.settles, dig.nodeIds);
  const open = said(dig.stillOpen === null ? [] : [dig.stillOpen]).map((text) => entryOf({ ...from, kind: "GAP", status: "OPEN", text }));
  if (dig.settles === undefined && dig.order === undefined) return withPathEntries(previous, dig.pathId, [...now, ...open]);

  const isDug = (entry: Pick<NotebookEntry, "path_id" | "text">): boolean => words.length > 0 && now.length > 0 && dig.dug !== undefined && dig.dug !== null
    && entry.path_id === dig.dug.path_id && entry.text === dig.dug.text.trim();
  const before = settledTextsOn(previous, dig.pathId);
  const givesWay = (entry: NotebookEntry): boolean => now.length > 0 && entry.path_id === dig.pathId
    && (entry.kind === "PATH_FAILED" || saysNothingSettled(entry) || (entry.kind === "SETTLED" && dig.settles !== null)
      || (entry.status === "SET_ASIDE" && entry.what !== undefined && isBackIn(dig.settles?.items ?? [], entry.what, before)));
  const settledNow = numberedAfter(highestRefOf(previous), now);
  const went = dig.settles === undefined || dig.settles === null ? [] : refusedItemsOf(dig.settles, before);
  const says: PathSays = { pathId: dig.pathId, settles: dig.settles ?? null, went };
  const allPaths = new Set(previous.entries.flatMap((entry) => entry.path_id ?? []));
  /** What it was started on, but what it found nothing on: that counts as not dug. */
  const foundOn = dig.foundOn ?? dig.startedOn ?? [];
  const judged = previous.entries.filter((entry) => !isDug(entry) && !givesWay(entry)).map((entry) => (says.settles === null || entry.path_id !== dig.pathId ? entry
    : objectionNow(entry, says, settledOn(previous.entries, dig.pathId), now, foundOn, allPaths)));
  // Those the dig was started on are argued once the dig settled something, whichever way it went (`isDug` has the same rule), but one it found nothing on.
  const checked = new Set(dig.didSettle === true ? objectionsDug({ entries: judged }, dig.pathId, foundOn) : []);
  const staying = judged.map((entry) => (checked.has(entry) ? arguedNow(entry) : entry));

  const answer = [...staying.filter((entry) => entry.path_id === dig.pathId), ...settledNow];
  const known = new Set(staying.filter((entry) => entry.kind === "ATTACK").flatMap((entry) => entry.node_ids.slice(0, 1)).map((id) => id.toLowerCase()));
  const pathIds = new Set([...staying, ...settledNow].flatMap((entry) => entry.path_id ?? []));
  const objections = [...objectionEntriesOf(place, says, dig.objections ?? [], answer, pathIds)
    .filter((entry) => !known.has(entry.node_ids[0]!.toLowerCase())), ...wentEntriesOf(place, went)];

  const conflicts = staying.filter((entry) => entry.kind === "CONFLICT");
  const order = [...new Set([...dig.order ?? [], ...previous.entries.flatMap((entry) => entry.path_id ?? [])])];
  // With nothing new settled there is no other disagreement than before.
  const again = now.length === 0 ? { kept: new Map(conflicts.map((entry) => [entry.ref, entry] as const)), added: [] }
    : conflictsAgain(conflicts, previous.entries, [...staying, ...settledNow], order);

  const listed = staying.filter((entry) => entry.kind === "EXAMPLE" && entry.page !== null);
  const textOf = (entry: NotebookEntry): string | undefined => dig.exampleTexts?.get(entry.ref)?.quote;
  const wasLost = (entry: NotebookEntry): boolean => entry.kind === "EXAMPLE" && entry.status === "SET_ASIDE" && entry.extract === undefined && textOf(entry) === undefined;
  const examples = exampleEntriesOf((dig.packs ?? []).map(({ dig: run, pack, cited }) => ({ path: place, pack, dig: run, cited })),
    new Map((dig.packs ?? []).flatMap(({ links }) => [...links])), { texts: listed.flatMap((entry) => textOf(entry) ?? []),
      pages: listed.filter((entry) => !wasLost(entry)).map((entry) => entry.page!), lost: listed.filter(wasLost).map((entry) => entry.page!) });
  const isReadNow = (entry: NotebookEntry): boolean => wasLost(entry) && examples.some((one) => one.extract !== undefined && isEntryPage(one.page!, entry.page!));

  const stays = staying.flatMap((entry) => (entry.kind === "CONFLICT" ? again.kept.get(entry.ref) ?? [] : isReadNow(entry) ? [] : [entry]));
  const isListed = (entry: NewEntry): boolean => stays.some((one) => one.kind === "GAP" && one.status !== "FOUND" && nameForm(one.text) === nameForm(entry.text));
  return { v: 1, rests_on: [], written: null, entries: [...stays, ...settledNow, ...numberedAfter(highestRefOf({ ...previous, entries: [...previous.entries, ...settledNow] }),
    [...objections, ...again.added.filter((entry) => !isDug(entry)), ...examples, ...open.filter((entry) => !isListed(entry))])] };
}

/** A path a dig added that has no answer: what such a path of the first debate has (`pathEntriesOf`), its question, its points kept. */
export function notebookWithFailedPath(previous: Notebook, path: Readonly<{ pathId: string; question: string; nodeIds: readonly string[] }>): Notebook {
  return withPathEntries(previous, path.pathId, [entryOf({ kind: "PATH_FAILED", status: "NOT_ARGUED", path_id: path.pathId, path: path.question.trim(),
    text: path.question, node_ids: [...path.nodeIds] })]);
}

/**
 * The notebook of a version just written, with what its writing says the dig left open: an open gap of the dug path, once a text, under the
 * next free ref. The answer's own lines and writing stay as they are: the next dig's writing reads this entry, this one named it itself.
 * `byForm`: the notebook follows its digs item by item, so two texts are one as `notebookAfterDig` has it there (`nameForm`), not letter for letter.
 */
export function notebookWithLeftOpen(written: Notebook, open: Readonly<{ pathId: string; text: string; nodeIds: readonly string[]; byForm?: boolean }>): Notebook {
  const text = open.text.trim();
  const ofPath = written.entries.filter((entry) => entry.path_id === open.pathId);
  const formOf = open.byForm === true ? nameForm : (one: string): string => one;
  if (text === "" || ofPath.some((entry) => entry.kind === "GAP" && formOf(entry.text) === formOf(text))) return written;
  return { ...written, entries: [...written.entries, ...numberedAfter(highestRefOf(written), [entryOf({ kind: "GAP", status: "OPEN", path_id: open.pathId,
    path: ofPath.find((entry) => entry.path !== null)?.path ?? null, text, node_ids: [...open.nodeIds] })])] };
}

/* ----------------------------------------------------------------- the open point a dig settled */

/** An open point of an answer as a dig was started from it: its entry's path and words, or, `path_id` absent, the words alone, as a page tells it. */
export type PointDug = Readonly<{ path_id?: string | null; text: string }>;
/** Whether an entry says something that nothing settled yet, so that an answer may list it as open. */
const isStillOpen = (entry: NotebookEntry): boolean => entry.kind !== "BRIEF" && (entry.status === "OPEN" || entry.status === "NOT_ARGUED" || entry.status === "FOUND");
/** An entry's words, or the same with its other side, as an answer lists it: a page's point holds both in its text and has no path. */
const saysPoint = (entry: NotebookEntry, { path_id: pathId, text }: PointDug): boolean => (entry.text.trim() === text.trim() && (pathId === undefined || entry.path_id === pathId))
  || (entry.other !== undefined && (pathId ?? null) === null && withOther(entry.text, entry.other).trim() === text.trim());
/** The refs of the open entries that say the point. Two with the same words are one, and close together; none: the notebook does not hold it. */
export const refsOfPoint = (notebook: Notebook, point: PointDug): readonly string[] =>
  notebook.entries.filter((entry) => isStillOpen(entry) && saysPoint(entry, point)).map((entry) => entry.ref);

/** `refs`, and with a disagreement among them every other one still open on the same question (`isOneQuestion`): what settles one settles them all. */
export function refsClosedWith(notebook: Notebook, refs: ReadonlySet<string>): ReadonlySet<string> {
  const conflicts = notebook.entries.filter((entry) => entry.kind === "CONFLICT");
  if (!conflicts.some((entry) => refs.has(entry.ref))) return refs;
  const asked = questionsOf(conflicts, notebook.entries);
  const closing = conflicts.filter((entry) => refs.has(entry.ref));
  return new Set([...refs, ...conflicts.filter((entry) => isStillOpen(entry) && closing.some((one) => isOneQuestion(asked.get(one), asked.get(entry)))).map((entry) => entry.ref)]);
}

/**
 * The notebook with an open point closed (Ruling 132): each of `refs` still open there, and every disagreement on the same question (`refsClosedWith`), is argued now, and a leftover says what settled it, where that is known. It is not taken
 * out: the two paths of a disagreement still name different amounts, so the next dig would find it again, as new, where an argued one is kept
 * (`conflictsAgain`). What an earlier step left between two AIs (its other side, the reply) goes: that is what was settled.
 */
export function notebookWithPointClosed(notebook: Notebook, refs: ReadonlySet<string>, settled: string): Notebook {
  const closing = refsClosedWith(notebook, refs);
  return closing.size === 0 ? notebook : { ...notebook, entries: notebook.entries.map((entry) => {
    if (!closing.has(entry.ref) || !isStillOpen(entry)) return entry;
    const { other: _other, reply: _reply, argument: _argument, ...rest } = entry;
    return { ...rest, status: "ARGUED", ...(entry.leftover === undefined || settled.trim() === "" ? {} : { argument: settled.trim() }) };
  }) };
}

/**
 * The owner's notebook with what an allowed dig on the debate's public page changed: `positionRef`, the path it dug, settles what the
 * visitor's notebook says it settles, an item still disputed among it, and what that notebook has there beside it is added, once each: what is left open, the
 * objections set aside or sent to another path, and the examples, by their page alone, for the text of one is in a pack of the visitor's own dig, which
 * nobody else's dig reads. What two paths then settle differently is looked for again (`conflictsAgain`). Nothing else of the visitor's is taken, and
 * nothing of the path is taken away when the visitor's notebook says nothing it settled. Read for the owner's own next dig, and stored only inside the
 * version that dig then writes.
 *
 * An open point the visitor's dig closed is closed here too. Their notebook says it as argued, in the page's words (`notebookWithPointClosed`: nothing else
 * makes a gap or a disputed item argued there); `listed`, the open points of the owner's own answer, says which entry of this notebook stood behind those words.
 */
export function notebookWithPublicDig(previous: Notebook, publicNotebook: Notebook, positionRef: string,
  listed: readonly Readonly<{ text: string; dig?: Readonly<{ ref: string | null }> | undefined }>[] = []): Notebook {
  const closed = publicNotebook.entries.filter((entry) => entry.status === "ARGUED" && (entry.kind === "GAP" || entry.kind === "SETTLED")).map((entry) => entry.text);
  const refs = closed.flatMap((text) => [...refsOfPoint(previous, { text }), ...listed.filter((item) => item.text.trim() === text.trim()).flatMap((item) => item.dig?.ref ?? [])]);
  const book = notebookWithPointClosed(previous, new Set(refs), "");
  const ofPath = (notebook: Notebook): readonly NotebookEntry[] => notebook.entries.filter((entry) => entry.path_id === positionRef);
  const known = ofPath(book);
  const isKnown = (entry: NotebookEntry): boolean => known.some((one) => one.kind === entry.kind
    && (entry.page !== null && one.page !== null ? isEntryPage(one.page, entry.page) : one.text === entry.text || (entry.kind === "ATTACK" && one.node_ids.some((id) => id === entry.node_ids[0]))));
  const paths = new Set(book.entries.map((entry) => entry.path_id));
  const isTaken = (entry: NotebookEntry): boolean => entry.kind === "SETTLED" || (!isKnown(entry) && ((entry.kind === "GAP" && entry.status === "OPEN") || entry.kind === "EXAMPLE"
    || (entry.kind === "ATTACK" && (entry.status === "SET_ASIDE" || entry.leftover === "MISPLACED"))));
  const added = ofPath(publicNotebook).filter(isTaken).map(({ ref: _ref, extract: _extract, ...entry }): NewEntry => {
    if (entry.belongs_to === undefined || paths.has(entry.belongs_to)) return entry;
    // Sent to a path this notebook does not know: refused by its own, and nothing more.
    const { belongs_to: _path, leftover: _leftover, ...refused } = entry;
    return refused;
  });
  const joined = withPathEntries(book, positionRef, added);
  if (!added.some((entry) => entry.kind === "SETTLED")) return joined;
  const conflicts = joined.entries.filter((entry) => entry.kind === "CONFLICT");
  const again = conflictsAgain(conflicts, book.entries, joined.entries.filter((entry) => entry.kind !== "CONFLICT"), [...new Set(previous.entries.flatMap((entry) => entry.path_id ?? []))]);
  const kept = joined.entries.flatMap((entry) => (entry.kind === "CONFLICT" ? again.kept.get(entry.ref) ?? [] : [entry]));
  return { ...joined, entries: [...kept, ...numberedAfter(highestRefOf(joined), again.added)] };
}
