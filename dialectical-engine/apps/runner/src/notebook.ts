import {
  END_GAME_LIMITS, EndGameSourceSchema, NOTEBOOK_LEFTOVER_ORDER, type Notebook, type NotebookEntry, type PathGapRound, type PathSettles
} from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import type { LeftoverArgued } from "@debateai/story";
import { itemNumbersOf, nameForm, namedItemsOf } from "./end-game-checks.js";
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
 * example and a gap point, none; a conflict, those of its two items. After a dig, every new entry holds the dig's points.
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

/**
 * The path's own reasons for not taking a point, with the point in a few words, and the other path of the debate it belongs to, when it named
 * one; null when it gave no reason.
 */
function refusalOf(path: PathsDossierPath, pointId: string, pathIds: ReadonlySet<string>)
  : Readonly<{ said: Pick<NewEntry, "reason" | "what">; belongsTo: NewEntry["belongs_to"] }> | null {
  const refusals = (path.outcome?.settles?.not_taken ?? []).filter((one) => sameId(one.point, pointId));
  if (refusals.length === 0) return null;
  return { said: { what: refusals[0]!.what, reason: refusals.map((one) => one.why).join(" ").slice(0, END_GAME_LIMITS.entryTextMaxChars) },
    belongsTo: refusals.find((one) => one.path_id !== null && one.path_id !== path.pathId && pathIds.has(one.path_id))?.path_id ?? undefined };
}

/**
 * How an objection stands in the notebook (Ruling 51), first by what its path did with it, then by the arguing on it. One nobody answered that
 * gives an amount none of the path's items holds is a fix the path did not take, also when the path said why.
 */
function objectionEndOf(attack: PathRewritePoint, standingOnIt: readonly PathRewritePoint[], path: PathsDossierPath, held: ReadonlySet<string>, pathIds: ReadonlySet<string>)
  : Pick<NewEntry, "attack" | "status"> & Partial<NewEntry> {
  if (path.outcome?.settles?.items.some((item) => item.rests_on.some((id) => sameId(id, attack.id))) === true) return attack.disputed ? attackEndOf(attack, []) : { attack: null, status: "ARGUED" };
  const end = attackEndOf(attack, standingOnIt.filter((point) => point.side === "against"));
  const refusal = refusalOf(path, attack.id, pathIds);
  if (refusal?.belongsTo !== undefined) return { attack: end.attack, status: "NOT_ARGUED", ...refusal.said, leftover: "MISPLACED", belongs_to: refusal.belongsTo };
  const fix: Partial<NewEntry> = end.attack === "UNANSWERED" && amountRunsOf(attack.text).some((amount) => !held.has(amount)) ? { leftover: "UNTAKEN_FIX" } : {};
  return refusal === null ? { ...end, ...fix } : { attack: end.attack, status: attack.disputed ? "OPEN" : "SET_ASIDE", ...refusal.said, ...fix };
}

/**
 * One path's entries. A path whose stored answer says nothing on what it settled (`settled` absent) has neither a settled entry nor one
 * without an answer: it has an answer, and what it settled was not kept. Its attacks are listed as any other path's; a point it refused with
 * a reason is one too, wherever it stands in the arguing. With none of these either, the path would have no entry and nothing would give its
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
  const held = new Set(answer.filter((entry) => entry.kind === "SETTLED").flatMap((entry) => [entry.text, entry.other ?? ""]).flatMap(amountRunsOf));
  const attacks = path.points.flatMap((attack) => {
    if (refusalOf(path, attack.id, pathIds) === null && (attack.onId !== null || attack.side !== "against")) return [];
    const standingOnIt = path.points.filter((point) => point.onId !== null && sameId(point.onId, attack.id));
    return [entryOf({ ...from, kind: "ATTACK", text: attack.text, node_ids: [attack.id, ...standingOnIt.map((point) => point.id)],
      ...objectionEndOf(attack, standingOnIt, path, held, pathIds) })];
  });
  const entries = [...answer, ...attacks];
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
const halfOf = ({ entry }: Settling): string => `\u2068${entry.path ?? ""} — ${entry.text}\u2069`;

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
 * Every example a page reader marked, each under the first path whose pack keeps it, the same text once (Ruling 53); of a page nobody marked,
 * the one that stands for it (`longestOf`), the page once across the paths (`samePage`). The entry is named by the page's title (its site when
 * it has none) and holds the example's place; the text itself travels with the page in the writer's material (`exampleSourcesOf`). One whose
 * text no saved point cites, at any of its places, is left over. After them, the pages whose only example was found and could not be kept,
 * set aside as one not read in full (`withExamplesNotRead`): nobody reads its text, and it is not lost without a word.
 */
function exampleEntriesOf(paths: readonly PathsDossierPath[], packs: DebateWebPacks | null, linkOf: PageLinks, citedExtracts: ReadonlySet<string>): NewEntry[] {
  const packsRead = paths.flatMap((path) => { const pack = packs?.packOf(path.pathId); return pack === undefined ? [] : [{ path, pack }]; });
  const citedTexts = new Set(packsRead.flatMap(({ pack }) => pack.extracts).filter((extract) => citedExtracts.has(extract.label)).map((extract) => extract.quote));
  const listed: WebPackPage[] = [];
  const told = new Set<string>();
  /** Whether the page stands in the notebook already; it does from now on. */
  const isListed = (page: WebPackPage): boolean => {
    if (listed.some((kept) => samePage(kept, page, linkOf))) return true;
    listed.push(page);
    return false;
  };
  const entryOn = (path: PathsDossierPath, page: WebPackPage, more: Pick<NewEntry, "status"> & Partial<NewEntry>): NewEntry =>
    entryOf({ kind: "EXAMPLE", path_id: path.pathId, path: path.title, text: page.title ?? page.site,
      page: { title: page.title, site: page.site, link: linkIn(linkOf, page.pageId) }, ...more });
  const found = packsRead.flatMap(({ path, pack }) => examplePagesOf(pack).flatMap((page) => {
    const examples = examplesOn(pack, page.pageId);
    const marked = examples[0]!.example === true;
    const again = isListed(page);
    const own = marked ? examples : again ? [] : [longestOf(examples)];
    return own.flatMap((example) => {
      if (marked && told.has(example.quote)) return [];
      told.add(example.quote);
      const used = (marked ? [example] : examples).some((one) => citedTexts.has(one.quote));
      return [entryOn(path, page, { status: "FOUND", extract: { dig: null, path_id: path.pathId, label: example.label }, ...(used ? {} : { leftover: "UNUSED_EXAMPLE" as const }) })];
    });
  }));
  const lost = packsRead.flatMap(({ path, pack }) => lostExamplePagesOf(pack).flatMap((page) => (isListed(page) ? [] : [entryOn(path, page, { status: "SET_ASIDE" })])));
  return [...found, ...lost];
}

/**
 * Where each EXAMPLE entry's text is: its page and its text, at the place the entry holds (`extract`) in the first debate's packs; none when
 * that pack is not there, or when a dig read it. An entry without a place is one that was lost, which has no text, or one of a notebook
 * written before the places were kept (`exampleSourcesByPage`).
 */
export function exampleSourcesOf(notebook: Notebook, packs: DebateWebPacks | null, linkOf: PageLinks)
  : ReadonlyMap<string, Readonly<{ pageId: string; quote: string }>> {
  if (!notebook.entries.some((entry) => entry.extract !== undefined)) return exampleSourcesByPage(notebook, packs, linkOf);
  return new Map(notebook.entries.flatMap(({ ref, extract }): (readonly [string, Readonly<{ pageId: string; quote: string }>])[] => {
    const held = extract === undefined || extract.dig !== null ? undefined : packs?.packOf(extract.path_id)?.extracts.find((one) => one.label === extract.label);
    return held === undefined ? [] : [[ref, Object.freeze({ pageId: held.pageId, quote: held.quote })]];
  }));
}

/**
 * The same where no entry holds its place: the entry's page, and that page's longest example. An entry names no page id, so its page is found
 * again: in the pack of the entry's path, in the pack's order, the page of its site, title and (when the entry has one) address, no page and no
 * copy of it for two entries. An entry whose page is not there has none.
 */
function exampleSourcesByPage(notebook: Notebook, packs: DebateWebPacks | null, linkOf: PageLinks): ReturnType<typeof exampleSourcesOf> {
  const taken: WebPackPage[] = [];
  return new Map(notebook.entries.flatMap((entry): (readonly [string, Readonly<{ pageId: string; quote: string }>])[] => {
    const named = entry.kind === "EXAMPLE" ? entry.page : null;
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
      ...exampleEntriesOf(input.paths, input.packs, input.linkOf ?? NO_LINKS, input.citedExtracts), ...gaps])],
    rests_on: [],
    written: null
  };
}

/**
 * The notebook with the examples `refs` names set aside: their extracts did not fit the writer's call. Their entries stay, whole, and the
 * answer's lines and its writing are kept as given. One that was argued is not set aside: what was said of it stands in its entry.
 */
export function withExamplesNotRead(notebook: Notebook, refs: readonly string[]): Notebook {
  const notRead = new Set(refs);
  return { ...notebook, entries: notebook.entries.map((entry) =>
    (entry.kind === "EXAMPLE" && notRead.has(entry.ref) && entry.argument === undefined ? { ...entry, status: "SET_ASIDE" } : entry)) };
}

/* ----------------------------------------------------------------- what is left over */

/** What the debate left over and nobody argued yet, in the order it is argued (`NOTEBOOK_LEFTOVER_ORDER`), then in the notebook's own. */
export function leftoversOf(notebook: Notebook): readonly NotebookEntry[] {
  return NOTEBOOK_LEFTOVER_ORDER.flatMap((kind) => notebook.entries.filter((entry) => entry.leftover === kind && entry.argument === undefined));
}

/**
 * The notebook once leftovers were argued, by their refs: each holds what the two AIs said. When the second took the first one's proposal the
 * point is argued; else it stays open, its other side the change the first one asked for or, when it asked for none, what the second says the
 * answer should now hold. A ref that names no leftover is passed over.
 */
export function notebookWithArgued(notebook: Notebook, argued: ReadonlyMap<string, LeftoverArgued>): Notebook {
  return { ...notebook, entries: notebook.entries.map((entry): NotebookEntry => {
    const step = argued.get(entry.ref);
    if (step === undefined || entry.leftover === undefined) return entry;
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

/** A dig that settles nothing: the highest ref could be among those removed and be given again at the next dig, so none is ever put in. */
export const END_GAME_DIG_SETTLES_NOTHING = "END_GAME_DIG_SETTLES_NOTHING" as const;

/**
 * The notebook the answer is written from again after a dig (Ruling 22): the dug path's settled entries give way to what it settles now, one
 * entry a text, and what the dig left open is added as an open gap. A path that had no answer has one now, so the entry that said it had
 * none goes too. Every other entry keeps its ref, and the new ones are numbered after the highest, the removed ones counted, so a ref never
 * names two things. Its lines and its writing are those to come: none yet.
 *
 * `items`: what the path settles now, item by item, when the dig rewrote it so: entries of their own after its words, as a path of the first
 * debate has them (`itemEntriesOf`).
 *
 * PRECONDITION: a dig always brings at least one settled text; one that brings none is refused with END_GAME_DIG_SETTLES_NOTHING.
 */
export function notebookAfterDig(previous: Notebook, dig: Readonly<{ pathId: string; path: string; settled: readonly string[];
  items?: PathSettles["items"]; stillOpen: string | null; nodeIds: readonly string[] }>): Notebook {
  const settled = said(dig.settled);
  if (settled.length === 0) throw new TypedDomainError(END_GAME_DIG_SETTLES_NOTHING, "A dig brings what its path settles now");
  const from = { path_id: dig.pathId, path: dig.path, node_ids: [...dig.nodeIds] };
  return withPathEntries(previous, dig.pathId, [
    ...settled.map((text) => entryOf({ ...from, kind: "SETTLED", status: "SETTLED", text })),
    ...itemEntriesOf(from, { items: dig.items ?? [], nothing_settled: null }, dig.nodeIds),
    ...said(dig.stillOpen === null ? [] : [dig.stillOpen]).map((text) => entryOf({ ...from, kind: "GAP", status: "OPEN", text }))
  ]);
}

/** A path a dig added that has no answer: what such a path of the first debate has (`pathEntriesOf`), its question, its points kept. */
export function notebookWithFailedPath(previous: Notebook, path: Readonly<{ pathId: string; question: string; nodeIds: readonly string[] }>): Notebook {
  return withPathEntries(previous, path.pathId, [entryOf({ kind: "PATH_FAILED", status: "NOT_ARGUED", path_id: path.pathId, path: path.question.trim(),
    text: path.question, node_ids: [...path.nodeIds] })]);
}

/**
 * The notebook of a version just written, with what its writing says the dig left open: an open gap of the dug path, once a text, under the
 * next free ref. The answer's own lines and writing stay as they are: the next dig's writing reads this entry, this one named it itself.
 */
export function notebookWithLeftOpen(written: Notebook, open: Readonly<{ pathId: string; text: string; nodeIds: readonly string[] }>): Notebook {
  const text = open.text.trim();
  const ofPath = written.entries.filter((entry) => entry.path_id === open.pathId);
  if (text === "" || ofPath.some((entry) => entry.kind === "GAP" && entry.text === text)) return written;
  return { ...written, entries: [...written.entries, ...numberedAfter(highestRefOf(written), [entryOf({ kind: "GAP", status: "OPEN", path_id: open.pathId,
    path: ofPath.find((entry) => entry.path !== null)?.path ?? null, text, node_ids: [...open.nodeIds] })])] };
}

/**
 * The owner's notebook with what an allowed dig on the debate's public page changed: `positionRef`, the path it dug, settles what the
 * visitor's notebook says it settles, and what it left open there is added, once a text. Nothing else of the visitor's is taken, and
 * nothing of the path is taken away when the visitor's notebook says nothing it settled. Read for the owner's own next dig, never stored.
 */
export function notebookWithPublicDig(previous: Notebook, publicNotebook: Notebook, positionRef: string): Notebook {
  const ofPath = (notebook: Notebook): readonly NotebookEntry[] => notebook.entries.filter((entry) => entry.path_id === positionRef);
  const known = new Set(ofPath(previous).map((entry) => entry.text));
  const added = ofPath(publicNotebook).filter((entry) => entry.kind === "SETTLED" || (entry.kind === "GAP" && entry.status === "OPEN" && !known.has(entry.text)));
  return withPathEntries(previous, positionRef, added.map(({ ref: _ref, ...entry }) => entry));
}
