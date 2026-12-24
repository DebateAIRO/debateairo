// apps/runner/src/web-packs.ts
/**
 * WEB SEARCH: THE PACKS IN THE ARGUING CALLS, AND THE LOCATOR CHECKED (Perplexity plan 2026-10-30, task W4-1; design
 * PERPLEXITY-DESIGN.md v2 §3.5; owner answers of 2026-10-29/30, item 7: writers see only the cited extract).
 *
 * Plain words: the web step (web-step.ts, W3-1) keeps one PACK per path that read pages: its top pages and their checked
 * extracts, labelled S<path>-<n>. This file reads those packs back from the store, cuts each to the plan's size, and
 * says what each call of the debate is shown:
 *  - a path's case writer, defender and critic read its pack (the `sources` field of their sources variant);
 *  - a reply to a rival (the cross-reply) reads its own path's pack and the rival's;
 *  - the reviewer, the comparing judges, the answer writer and the storyteller never see a pack: only the one extract a
 *    point cites, copied by code from the stored pack; the answer checker reads the extracts the writer read (W4-7);
 *  - "looked up" stays only for a locator that is exactly an extract id of THIS debate's packs (`Judge.judge`'s
 *    `debateExtractIds`); any other locator becomes "reasoning", with the downgrade note the engine already has.
 *  - a dig keeps one pack per chosen path (R22), and every path of its own map reads them all, each under the words of the
 *    pick it belongs to and each cut on its own (`webPackShown`'s share), so one pick's pages can't crowd out another's. A
 *    cross-reply reads them once: its rival reads the same packs.
 *  - a path debate (V4 start step, Task 48) keeps one pack per chosen path, under its b<n>, and every leg reads them all, each under its
 *    path's title (`pathsPackShares`), cut as a dig's are; a path's root reads them under `path_question`.
 * Nothing here searches the web: the debate reads what the web step stored, and only that.
 *
 * The rules it keeps:
 * - No packs (Free, the web off, a path the planner left alone, an old run): every function hands back what it was
 *   given, the same object, so every prompt is today's, byte for byte.
 * - The cut is a code rule, the same bytes every time: a pack's top pages in the pick's rank, then their extracts, in the pick's rank
 *   of their page and, within a page, in the pack's own order; each extract is kept when the pack still fits in its size
 *   (WEB_PACK_LIMITS.bytes, or its share of WEB_DIG_SOURCES_BYTES), and left out when it does not (a later, shorter one may still fit).
 * - A complete example (stage 2, Task 28: a whole recipe or plan, in its page's words) is shown whole, with its page, or not at all,
 *   never cut. It takes room from the pages' notes, never from the top pages' own extracts (`webPackShown`).
 * - Page texts never reach here: a pack holds quotes, titles, sites and dates only (W3-0).
 */
import { z } from "zod";
import type { Pool } from "pg";
import { WEB_EVIDENCE_CARRIERS, webExtractTextRef } from "@debateai/db";
import { TypedDomainError, cutOnWholeCharacters, type EngineCitedExtract, type EngineMaterialSource } from "@debateai/kernel";
import type { JudgeLeg } from "@debateai/judgement";
import { examplePage } from "@debateai/evidence";
import { callPlaceOf } from "@debateai/serve";
import type { RecordedWords } from "./run-replay.js";
import { postgresWebStepPorts, webStepRowId, type WebStepPorts } from "./web-step.js";

/* ----------------------------------------------------------------- the size */

/**
 * The plan's pack: about 3,000 tokens a path (design §3.5). Counted in UTF-8 bytes of the pack as the leg reads it, at
 * 4 bytes a token (about an English token; the money seam still prices every call that reads it its own way, 2 bytes a
 * token, so no wall under-counts it).
 */
export const WEB_PACK_LIMITS = Object.freeze({ tokens: 3000, bytesPerToken: 4, bytes: 12_000 });
/**
 * The most bytes a case writer's `sources` text holds: its one pack at the cut, plus the list and the `for` member around
 * it. Root 0's room is framed with this many characters of sources when the web step keeps it (index.ts).
 */
export const WEB_ROOT_SOURCES_MAX_BYTES = WEB_PACK_LIMITS.bytes + 64;
/**
 * A dig's legs (R22): the most bytes of every pick's packs together, and the longest chosen words shown beside each pack. With
 * up to 3 picks each pack keeps the first debate's size; past that they share this total evenly, so the prompt stays bounded
 * and no pack is squeezed by another's size. Its `sources` text can never pass WEB_DIG_ROOT_SOURCES_MAX_BYTES.
 */
export const WEB_DIG_SOURCES_BYTES = WEB_PACK_LIMITS.bytes * 3;
export const WEB_DIG_CHOSEN_MAX_CHARS = 300 as const;
const WEB_DIG_PICKS_MOST = 16 as const;
export const WEB_DIG_ROOT_SOURCES_MAX_BYTES = WEB_DIG_SOURCES_BYTES + WEB_DIG_PICKS_MOST * (WEB_DIG_CHOSEN_MAX_CHARS * 4 + 64);
/**
 * The end game, stage 2, Task 28b: a path's own complete examples, whole, in the calls that argue that path, on a run marked for it
 * (result-debate.ts `readsOwnExamplesOf`): the most bytes of all of them together, and with each one's id, title and site around them, for a path's three at most.
 * The second is the most a call is ever sent (`ownExamplesText`), and what the price before Start counts for each arguing call
 * (packages/budget web-estimate.ts `ownExampleTokensPerCall`).
 */
const OWN_EXAMPLES_LIMITS = Object.freeze({ bytes: 16_000, examples: 3, titleMaxChars: 300, bytesPerCharacter: 4, aroundBytes: 400 });
export const OWN_EXAMPLES_MAX_BYTES = OWN_EXAMPLES_LIMITS.bytes;
export const WEB_OWN_EXAMPLES_FIELD_MAX_BYTES = OWN_EXAMPLES_LIMITS.bytes
  + OWN_EXAMPLES_LIMITS.examples * (OWN_EXAMPLES_LIMITS.titleMaxChars * OWN_EXAMPLES_LIMITS.bytesPerCharacter + OWN_EXAMPLES_LIMITS.aroundBytes);
/**
 * The bytes of sources a path debate's web step keeps room for in the first opening: every path's packs, and on a run that reads its own
 * examples their field too. Every other run keeps what it was promised when it started: more room kept would stop its web step earlier.
 */
export function webRootSourcesRoomBytes(ownExamples: boolean): number {
  return WEB_DIG_ROOT_SOURCES_MAX_BYTES + (ownExamples ? WEB_OWN_EXAMPLES_FIELD_MAX_BYTES : 0);
}
/** Each pick's bytes when `packs` picks kept a pack. */
export function webDigPackBytes(packs: number): number {
  return Math.min(WEB_PACK_LIMITS.bytes, Math.floor(WEB_DIG_SOURCES_BYTES / Math.max(packs, 1)));
}

/* ----------------------------------------------------------------- the stored pack */

const text = z.string().min(1);
/** The pack's sealed value, as web-step.ts writes it (`recordPack`): only the members read here are checked. */
const storedPackSchema = z.object({
  path_ref: text,
  pages: z.array(z.object({
    page_id: text, rank: z.number().int().min(1), title: z.string().nullable(), site: text, date: z.string().nullable(),
    read_depth: z.enum(["whole", "preview", "abstract"]),
    /** Decision 8: reader 1's note; absent on a page it wrote none for. */
    note: z.string().nullable().optional(),
    /** Stage 2, Task 28: the page holds a complete example the pack does not keep; absent on every other page. */
    example_lost: z.boolean().optional()
  })),
  extracts: z.array(z.object({ label: z.string().regex(/^S[1-9][0-9]*-[1-9][0-9]*$/u), page_id: text, quote: text,
    /** Stage 2, Task 28: the extract is a complete example of what the person asked for; absent on every other extract. */
    example: z.boolean().optional(),
    /** Stage 2, Task 28: the extract is only the beginning of a complete example a sweep cut and nobody found whole again; absent on every other. */
    example_part: z.boolean().optional() }))
});

export type WebPackPage = Readonly<{
  pageId: string; rank: number; title: string | null; site: string; date: string | null; readDepth: "whole" | "preview" | "abstract";
  note?: string;
  /** The page holds a complete example that was found and not kept (too long, past the path's number, or no room). */
  exampleLost?: true;
  /** The page is none of the path's recorded picks: it stands in the pack only for its example. Told by `readDebateWebPacks`, never stored. */
  forExample?: true;
}>;
/**
 * `example`: the extract is a complete example of what the person asked for, whole, in its page's own words. `examplePart`: only the beginning of
 * one that is lost; it stands here so that a point citing it still names its page, and no pack shows it.
 */
export type WebPackExtract = Readonly<{ label: string; pageId: string; quote: string; example?: true; examplePart?: true }>;
/** One path's pack: its top pages, best first, then the pages that stand there for an example, and its checked extracts in the pack's own order. */
export type WebPack = Readonly<{ pathRef: string; pages: readonly WebPackPage[]; extracts: readonly WebPackExtract[] }>;

/** A stored pack's opened value as a pack, or null when it is not one (that pack is left out, never failing the run). */
export function webPackOf(value: unknown): WebPack | null {
  const parsed = storedPackSchema.safeParse(value);
  if (!parsed.success) return null;
  const pages = [...parsed.data.pages].sort((left, right) => left.rank - right.rank);
  const known = new Set(pages.map((page) => page.page_id));
  return Object.freeze({
    pathRef: parsed.data.path_ref,
    pages: Object.freeze(pages.map((page) => Object.freeze({ pageId: page.page_id, rank: page.rank, title: page.title, site: page.site,
      date: page.date, readDepth: page.read_depth, ...(typeof page.note === "string" && page.note !== "" ? { note: page.note } : {}),
      ...(page.example_lost === true ? { exampleLost: true as const } : {}) }))),
    // An extract of a page the pack does not list has no page to name: left out.
    extracts: Object.freeze(parsed.data.extracts.filter((extract) => known.has(extract.page_id))
      .map((extract) => Object.freeze({ label: extract.label, pageId: extract.page_id, quote: extract.quote,
        ...(extract.example === true ? { example: true as const } : {}), ...(extract.example_part === true ? { examplePart: true as const } : {}) })))
  });
}

/** The pack with each page that stands there only for an example told apart from the path's recorded picks, its top pages. */
function withPagesForExamples(pack: WebPack, picked: ReadonlySet<string>): WebPack {
  const forExample = (page: WebPackPage): boolean => !picked.has(page.pageId)
    && (page.exampleLost === true || pack.extracts.some((extract) => extract.example === true && extract.pageId === page.pageId));
  if (!pack.pages.some(forExample)) return pack;
  return Object.freeze({ ...pack, pages: Object.freeze(pack.pages.map((page) => forExample(page) ? Object.freeze({ ...page, forExample: true as const }) : page)) });
}

/* ----------------------------------------------------------------- the cut */

/** How a pack reads in a leg's `sources` field (code's keys): pages by their rank, extracts by their id. */
type ShownPack = Readonly<{
  pages: readonly Readonly<{ page: number; title: string | null; site: string; date: string | null; read: string; note?: string }>[];
  extracts: readonly Readonly<{ id: string; page: number; quote: string }>[];
}>;

const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), "utf8");

/** Whether an ordinary quote lies inside one of `examples`, on the same page: the example says it already. Whole words and amounts are compared. */
export function insideExamples(examples: readonly WebPackExtract[]): (quote: WebPackExtract) => boolean {
  const pages = examples.map((example) => ({ pageId: example.pageId, text: examplePage(example.quote) }));
  return (quote) => pages.some((page) => page.pageId === quote.pageId && page.text.find(quote.quote).kind === "FOUND");
}

/**
 * THE CUT: the pack as a leg reads it, within `limit` (a first debate's: WEB_PACK_LIMITS.bytes; a path debate's and a dig's: their share).
 *  1. The top pages in the pick's rank with their notes, then their own quotes in that rank and the pack's own order; each kept while the
 *     whole still fits, a later one still tried. A pack without examples is this, and only this.
 *  2. Then each complete example, whole or not at all, when it fits beside those quotes; the notes give their room to it, the quotes never.
 *     A page that stands in the pack only for its example is listed with that example, or not at all; so one with only the lost mark never is.
 *     A quote that lies inside an example shown here is passed over: it is read there. Inside one that is not shown, it stays.
 *  3. Then the notes again, in rank order, and the quotes still left out, each while it fits.
 * The beginning of a lost example (`examplePart`) is never shown: it would read as a quote of its own.
 * The examples stand before the quotes. No mark is shown: the AIs' instructions name none. Pure: the same pack gives the same bytes every time.
 */
export function webPackShown(pack: WebPack, limit: number = WEB_PACK_LIMITS.bytes): ShownPack {
  const rankOf = new Map(pack.pages.map((page) => [page.pageId, page.rank] as const));
  const byRank = (extracts: readonly WebPackExtract[]): readonly WebPackExtract[] => extracts.map((extract, order) => ({ extract, order }))
    .sort((left, right) => rankOf.get(left.extract.pageId)! - rankOf.get(right.extract.pageId)! || left.order - right.order).map(({ extract }) => extract);
  const known = pack.extracts.filter((extract) => rankOf.has(extract.pageId) && extract.examplePart !== true);
  const allQuotes = byRank(known.filter((extract) => extract.example !== true));

  const listed = new Set<string>();
  const noted = new Set<string>();
  let examples: readonly WebPackExtract[] = [];
  let quotes: readonly WebPackExtract[] = [];
  const shown = (over: Readonly<{ listed?: ReadonlySet<string>; noted?: ReadonlySet<string>; examples?: readonly WebPackExtract[];
    quotes?: readonly WebPackExtract[] }> = {}): ShownPack => Object.freeze({
    pages: Object.freeze(pack.pages.filter((page) => (over.listed ?? listed).has(page.pageId)).map((page) => Object.freeze({
      page: page.rank, title: page.title, site: page.site, date: page.date, read: page.readDepth,
      ...(page.note === undefined || !(over.noted ?? noted).has(page.pageId) ? {} : { note: page.note }) }))),
    extracts: Object.freeze([...over.examples ?? examples, ...byRank(over.quotes ?? quotes)].map((extract) =>
      Object.freeze({ id: extract.label, page: rankOf.get(extract.pageId)!, quote: extract.quote })))
  });
  const fits = (over: Parameters<typeof shown>[0]): boolean => bytesOf(shown(over)) <= limit;

  // 1. What the pack shows without its examples.
  for (const page of pack.pages) {
    if (page.forExample === true || !fits({ listed: new Set([...listed, page.pageId]), noted: new Set([...noted, page.pageId]) })) continue;
    listed.add(page.pageId);
    noted.add(page.pageId);
  }
  for (const quote of allQuotes) if (listed.has(quote.pageId) && fits({ quotes: [...quotes, quote] })) quotes = [...quotes, quote];

  // 2. The examples, beside every one of those quotes.
  const ownQuotes = quotes;
  let inside: (quote: WebPackExtract) => boolean = () => false;
  for (const example of byRank(known.filter((extract) => extract.example === true))) {
    if (bytesOf(example.quote) > limit) continue;
    const next = [...examples, example];
    const insideNext = insideExamples(next);
    const quotesNext = ownQuotes.filter((quote) => !insideNext(quote));
    if (!fits({ listed: new Set([...listed, example.pageId]), noted: new Set(), examples: next, quotes: quotesNext })) continue;
    listed.add(example.pageId);
    examples = next;
    quotes = quotesNext;
    inside = insideNext;
  }
  if (examples.length === 0) return shown();

  // 3. The notes again, and then what still fits.
  noted.clear();
  for (const page of pack.pages) if (listed.has(page.pageId) && fits({ noted: new Set([...noted, page.pageId]) })) noted.add(page.pageId);
  for (const quote of allQuotes) {
    if (listed.has(quote.pageId) && !quotes.includes(quote) && !inside(quote) && fits({ quotes: [...quotes, quote] })) quotes = [...quotes, quote];
  }
  return shown();
}

/**
 * THE PACKS READ TOGETHER, each as its even share of the room shows it (`webDigPackBytes`). A pack whose pages all stand there for a
 * complete example, without a top page (stage 2, Task 28), is read for that example only: where it is lost, or finds no room in the share,
 * the pack is no block of its own and takes no share from the others. Its lost mark is read from the pack itself (`packOf`). Every other
 * pack shares as it always did.
 */
export function webPacksShown<T extends Readonly<{ pack: WebPack }>>(reads: readonly T[]): readonly Readonly<{ read: T; shown: ShownPack }>[] {
  const at = (among: readonly T[]) => among.map((read) => Object.freeze({ read, shown: webPackShown(read.pack, webDigPackBytes(among.length)) }));
  const forExamplesOnly = (pack: WebPack): boolean => pack.pages.length > 0 && pack.pages.every((page) => page.forExample === true);
  const holdsExample = (pack: WebPack): boolean => pack.extracts.some((extract) => extract.example === true);
  const first = at(reads.filter(({ pack }) => !forExamplesOnly(pack) || holdsExample(pack)));
  const kept = first.filter(({ read, shown }) => !forExamplesOnly(read.pack) || shown.extracts.length > 0);
  return Object.freeze(kept.length === first.length ? first : at(kept.map(({ read }) => read)));
}

/* ----------------------------------------------------------------- the debate's packs */

/** Which material field a pack backs in a leg (the leg's own field names; `path_question`: a path's root, V4 start step Task 48). */
export type WebPackFor = "assigned_answer" | "position_under_debate" | "own_position" | "other_makers_position" | "path_question";

export type DebateWebPacks = Readonly<{
  /** Every extract id of this debate's packs (the locator check's list). */
  extractIds: ReadonlySet<string>;
  /** The pack of a path, by its ref (the map's answer id), or undefined when the path kept none. */
  packOf: (pathRef: string) => WebPack | undefined;
  /** R22: a dig's map path: every pick's pack it reads, in pick order, each with the pick's words; none on a first debate's. */
  digPacksOf: (pathRef: string) => readonly WebDigPackRead[];
  /** The extract a locator names, exactly, as the reviewer, judges and writers read it; undefined for any other locator. */
  citedExtract: (locator: string | null) => EngineCitedExtract | undefined;
  /** R22: each extract's name and text, for the recorded form of every prompt that carries it (passage-record.ts). */
  passages: ReadonlyMap<string, string>;
  /**
   * Whether the arguing legs read the same packs in the same order (a path debate, a dig's map paths): their `sources` texts
   * are then the same bytes wherever the legs back the same field, so the debate frames them under one fence and sends them first.
   */
  sharedByLegs: boolean;
  /** The end game, stage 2, Task 28c: the AIs that argue a path read its own examples whole (`packsWithOwnExamples`); absent: they do not. */
  ownExamples?: true;
}>;

/** One pick's pack as a dig's map path reads it. */
export type WebDigPackRead = Readonly<{ chosen: string; pack: WebPack }>;
/** R22: a path of a dig's own map and the picks' packs it reads, by the pick's path_ref, in pick order. */
export type WebPackShare = Readonly<{ pathRef: string; reads: readonly Readonly<{ keptUnder: string; chosen: string }>[] }>;

/**
 * V4 start step, Task 48 (spec 2026-11-03 §4.3: "every path's arguing sees all chosen paths' pages, each labelled with its path"): a
 * path debate's shares. Every path reads every path's pack, its own among them, in the paths' order, each under its path's `label`
 * (its title); `debateWebPacks` leaves out a path that kept none. Cut and shown as a dig's picks are (`webSourcesText`).
 */
export function pathsPackShares(paths: readonly Readonly<{ pathRef: string; label: string }>[]): readonly WebPackShare[] {
  const reads = Object.freeze(paths.map((path) => Object.freeze({ keptUnder: path.pathRef, chosen: path.label })));
  return Object.freeze(paths.map((path) => Object.freeze({ pathRef: path.pathRef, reads })));
}

/**
 * The debate's packs, or null when it kept none (then nothing in the debate changes). `shared` names a dig's map paths and the
 * picks' packs they read; none on a first debate, where each path reads only its own.
 */
export function debateWebPacks(packs: readonly WebPack[], shared: readonly WebPackShare[] = [], runId?: string): DebateWebPacks | null {
  const kept = packs.filter((pack) => pack.extracts.length > 0 || pack.pages.length > 0);
  if (kept.length === 0) return null;
  const byPath = new Map(kept.map((pack) => [pack.pathRef, pack] as const));
  const digByPath = new Map(shared.map((share) => [share.pathRef, Object.freeze(share.reads.flatMap((read): WebDigPackRead[] => {
    const pack = byPath.get(read.keptUnder);
    return pack === undefined ? [] : [Object.freeze({ chosen: read.chosen, pack })];
  }))] as const));
  const extracts = new Map<string, EngineCitedExtract>();
  const passages = new Map<string, string>();
  for (const pack of kept) {
    const pageOf = new Map(pack.pages.map((page) => [page.pageId, page] as const));
    for (const extract of pack.extracts) {
      const page = pageOf.get(extract.pageId)!;
      extracts.set(extract.label, Object.freeze({ id: extract.label, quote: extract.quote, title: page.title, site: page.site, date: page.date,
        ...(page.note === undefined ? {} : { note: page.note }), ...(extract.example === true ? { example: true as const } : {}) }));
      if (runId !== undefined) passages.set(webExtractTextRef(webStepRowId(runId, "extract", extract.label)), extract.quote);
    }
  }
  return Object.freeze({
    extractIds: new Set(extracts.keys()),
    packOf: (pathRef) => byPath.get(pathRef),
    digPacksOf: (pathRef) => digByPath.get(pathRef) ?? Object.freeze([]),
    citedExtract: (locator) => locator === null ? undefined : extracts.get(locator),
    passages,
    sharedByLegs: [...digByPath.values()].some((reads) => reads.length > 0)
  });
}

/**
 * The `sources` text a leg reads: one entry per pack it is given, in the order given (own path first), each naming the
 * field it backs. Undefined when none of the paths kept a pack that shows anything (the leg is then today's).
 */
export function webSourcesText(packs: DebateWebPacks | null,
  entries: readonly Readonly<{ pathRef: string | null; for: WebPackFor }>[]): string | undefined {
  if (packs === null) return undefined;
  // A pack is shown once (R22). A first debate's paths each read their own, so no two entries share one. A dig's map paths all read
  // the same picks' packs: each pick once, under its own words, naming every field it backs, also on a cross-reply.
  const digFors = entries.filter((entry) => entry.pathRef !== null && packs.digPacksOf(entry.pathRef).length > 0).map((entry) => entry.for);
  let digShown = false;
  const shown = entries.flatMap((entry): object[] => {
    if (entry.pathRef === null) return [];
    const reads = packs.digPacksOf(entry.pathRef);
    if (reads.length > 0) {
      if (digShown) return [];
      digShown = true;
      // A pick's words are cut on whole characters: half an emoji in a prompt can make a vendor refuse the request.
      return webPacksShown(reads).map(({ read, shown }) => Object.freeze({ for: digFors.join(", "), chosen: cutOnWholeCharacters(read.chosen, WEB_DIG_CHOSEN_MAX_CHARS), ...shown }));
    }
    const pack = packs.packOf(entry.pathRef);
    return pack === undefined ? [] : webPacksShown([{ pack }]).map(({ shown }) => Object.freeze({ for: entry.for, ...shown }));
  });
  return shown.length === 0 ? undefined : JSON.stringify(shown);
}

/**
 * THE PATH'S OWN EXAMPLES (Task 28c), as every leg that argues that path reads them beside the shared `sources`: the complete examples of its
 * own pack that the packs shown to it do not already hold, best page first, each whole or not at all, within OWN_EXAMPLES_MAX_BYTES together
 * (each counted as JSON writes it, without its two quotation marks); one that does not fit is passed over and a smaller one after it still
 * tried. The whole text stays within WEB_OWN_EXAMPLES_FIELD_MAX_BYTES, which is priced; only a title of signs JSON writes six bytes long could
 * pass it, and then none is sent. Undefined: nothing to add (a run without the mark, a path that kept no pack or no example, or every example shown already), and the leg
 * sends today's bytes. Pure: the stored packs and the mark alone decide, so every copy of a run sends the same bytes.
 */
export function ownExamplesText(packs: DebateWebPacks | null, pathRef: string | null): string | undefined {
  if (packs?.ownExamples !== true || pathRef === null) return undefined;
  const pack = packs.packOf(pathRef);
  if (pack === undefined || !pack.extracts.some((extract) => extract.example === true)) return undefined;
  const reads = packs.digPacksOf(pathRef);
  const shownAlready = new Set(webPacksShown<Readonly<{ pack: WebPack }>>(reads.length > 0 ? reads : [{ pack }])
    .flatMap(({ shown }) => shown.extracts.map((extract) => extract.id)));
  let room: number = OWN_EXAMPLES_MAX_BYTES;
  const pages: ShownPack["pages"][number][] = [];
  const extracts: ShownPack["extracts"][number][] = [];
  for (const page of pack.pages) {
    const kept = pack.extracts.filter((extract) => {
      if (extract.pageId !== page.pageId || extract.example !== true || shownAlready.has(extract.label)) return false;
      const bytes = bytesOf(extract.quote) - 2;
      if (bytes > room) return false;
      room -= bytes;
      return true;
    });
    if (kept.length === 0) continue;
    pages.push(Object.freeze({ page: page.rank, title: page.title === null ? null : cutOnWholeCharacters(page.title, OWN_EXAMPLES_LIMITS.titleMaxChars),
      site: page.site, date: page.date, read: page.readDepth }));
    extracts.push(...kept.map((extract) => Object.freeze({ id: extract.label, page: page.rank, quote: extract.quote })));
  }
  if (extracts.length === 0) return undefined;
  const text = JSON.stringify({ pages, extracts });
  return Buffer.byteLength(text, "utf8") > WEB_OWN_EXAMPLES_FIELD_MAX_BYTES ? undefined : text;
}

/**
 * Whether this debate's paths read their own examples: settled once per copy, before the first opening, so that every copy of one run sends the
 * same bytes and nothing answered is asked and paid again. `asked`: the mark in its stored ask, as this copy read it (false when it could not
 * be read, too). Its record goes before that: an opening that held the examples, and they are read to the end; an opening of a path that has
 * some to read and was not shown them, and they are not. Nothing on record tells: the mark decides.
 */
export function packsWithOwnExamples(packs: DebateWebPacks, input: Readonly<{ asked: boolean; recorded: readonly RecordedWords[];
  pathRefs: readonly string[] }>): DebateWebPacks {
  const reading: DebateWebPacks = Object.freeze({ ...packs, ownExamples: true as const });
  const openings = input.recorded.filter(({ contractId }) => /^judge\.path-root\./u.test(contractId));
  if (openings.some((opening) => opening.ownExamples === true)) return reading;
  const wentWithout = openings.some(({ callSiteKey }) => {
    const { pathAt } = callPlaceOf(callSiteKey, () => null);
    return pathAt !== null && ownExamplesText(reading, input.pathRefs[pathAt] ?? null) !== undefined;
  });
  return input.asked && !wentWithout ? reading : packs;
}

/**
 * WHO READS WHICH PACK: the leg with its `sources`, or the very same leg when it reads none. An engine-2 case writer reads
 * its path's pack; a defender or critic, the pack of the path its chain is under; a cross-reply, its own path's then the
 * rival's. A path debate's root (V4 start step, Task 48) reads its path's, under `path_question` (with `pathsPackShares`, every path's).
 * Every other leg (today's openings, an assigned root without engine 2) reads none. A path's opening and every point argued on it read the
 * path's own examples beside its packs (`ownExamplesText`), but for a leg in stage 1's words (`result`), which keeps the table it has. Where
 * no pack shows anything (Task 28d: the only page kept stands there for an example too long for them), that path's list of packs is empty.
 */
export function legWithWebSources(leg: JudgeLeg, packs: DebateWebPacks | null,
  paths: Readonly<{ own: string | null; rival?: string | null }>): JudgeLeg {
  if (packs === null) return leg;
  const sources = leg.kind === "assigned-root" && leg.engine !== undefined
    ? webSourcesText(packs, [{ pathRef: paths.own, for: "assigned_answer" }])
    : leg.kind === "support" || leg.kind === "attack"
      ? webSourcesText(packs, [{ pathRef: paths.own, for: "position_under_debate" }])
      : leg.kind === "cross-root"
        ? webSourcesText(packs, [{ pathRef: paths.own, for: "own_position" }, { pathRef: paths.rival ?? null, for: "other_makers_position" }])
        : leg.kind === "path-root"
          ? webSourcesText(packs, [{ pathRef: paths.own, for: "path_question" }])
          : undefined;
  const ownExamples = leg.kind === "path-root" || ((leg.kind === "support" || leg.kind === "attack") && leg.result !== true)
    ? ownExamplesText(packs, paths.own) : undefined;
  if (sources === undefined && ownExamples === undefined) return leg;
  return Object.freeze({ ...leg, sources: sources ?? "[]", ...(ownExamples === undefined ? {} : { ownExamples }) });
}

/* ----------------------------------------------------------------- what the readers of a point see */

/** A node as the readers' material reads it: its way of knowing and its locator (after the locator check). */
export type WebCitingNode = Readonly<{ nodeId: string; wayOfKnowing: string; locator: string | null }>;

/** The extract each looked-up node cites (only those whose locator is one of this debate's), by node id. */
export function webCitedExtractsOf(packs: DebateWebPacks | null, nodes: readonly WebCitingNode[]): ReadonlyMap<string, EngineCitedExtract> {
  const cited = new Map<string, EngineCitedExtract>();
  if (packs === null) return cited;
  for (const node of nodes) {
    if (node.wayOfKnowing !== "LOOKED_UP") continue;
    const extract = packs.citedExtract(node.locator);
    if (extract !== undefined) cited.set(node.nodeId, extract);
  }
  return cited;
}

/**
 * The review's `cited_extract` (item 6), spread into its call: on a lengthed review of a looked-up point whose locator is
 * one of this debate's extract ids, that extract as one JSON text; nothing otherwise (today's review, byte for byte).
 */
export function webReviewInput(packs: DebateWebPacks | null, node: WebCitingNode, lengthed: boolean): Readonly<{ citedExtract?: string }> {
  if (packs === null || !lengthed) return {};
  const extract = webCitedExtractsOf(packs, [node]).get(node.nodeId);
  return extract === undefined ? {}
    : { citedExtract: JSON.stringify({ id: extract.id, quote: extract.quote, title: extract.title, site: extract.site, date: extract.date,
      ...(extract.note === undefined ? {} : { note: extract.note }) }) };
}

/** Decision 10: the panel's `cited_extract`, the same one the review reads; nothing when the graded point cites none. */
export const webPanelInput = webReviewInput;

/** The comparing judges' source with each cited extract on its case or point; the same source when none cites one. */
export function engineSourceWithCitedExtracts(source: EngineMaterialSource, cited: ReadonlyMap<string, EngineCitedExtract>):
  EngineMaterialSource {
  if (cited.size === 0) return source;
  const withCited = <T extends Readonly<Record<string, unknown>>>(entry: T, nodeId: string): T => {
    const extract = cited.get(nodeId);
    return extract === undefined ? entry : Object.freeze({ ...entry, citedExtract: extract });
  };
  return Object.freeze({
    ...source,
    answers: Object.freeze(source.answers.map((answer) => withCited(answer, answer.rootNodeId))),
    points: Object.freeze(source.points.map((point) => withCited(point, point.nodeId)))
  });
}

/* ----------------------------------------------------------------- the store */

/** A path's web step outcome as the packs reader reads it: the pack it names (`WebStepPathOutcome`'s two members). */
export type WebPackOfPath = Readonly<{ pathRef: string; packId: string | null; digPacks?: readonly Readonly<{ packId: string; chosen: string }>[] }>;

/**
 * The run's packs, read back from the web store (0132) and opened under the run's key on a content lease of their own,
 * closed before returning. A pack that does not open or is not a pack is left out (logged); a store that cannot be read
 * leaves the debate without packs (logged), unless `abandon` names the error (the run must stop). Null when none is kept.
 * W4-7, R22: `paths` are the web step's outcomes; a dig's map path reads every pick's pack its outcome names, in that order. Without
 * them, or on a first debate, each path reads only its own.
 */
export async function readDebateWebPacks(input: Readonly<{
  pool: Pool;
  runId: string;
  paths?: readonly WebPackOfPath[];
  ports?: (pool: Pool, runId: string) => Promise<WebStepPorts>;
  abandon?: (error: unknown) => boolean;
  log?: (event: string, detail: Readonly<Record<string, unknown>>) => void;
}>): Promise<DebateWebPacks | null> {
  const log = input.log ?? ((event, detail) => { console.warn(JSON.stringify({ kind: "DEBATEAI_WEB_PACKS", event, ...detail })); });
  let ports: WebStepPorts | null = null;
  try {
    ports = await (input.ports ?? postgresWebStepPorts)(input.pool, input.runId);
    const read = await ports.store.read(input.runId);
    /** Each opened pack's path, by its pack id (the ids the step's outcomes name). */
    const keptUnder = new Map<string, string>();
    const packs = (read?.packs ?? []).flatMap((stored) => {
      let opened: unknown;
      try {
        opened = ports!.cipher.open(WEB_EVIDENCE_CARRIERS.pack, stored.pack_id, stored.content);
      } catch (error) {
        log("WEB_PACK_UNOPENED", { runId: input.runId, code: error instanceof TypedDomainError ? error.code : "UNTYPED" });
        return [];
      }
      const pack = webPackOf(opened);
      if (pack === null || pack.pathRef !== stored.path_ref) {
        log("WEB_PACK_INVALID", { runId: input.runId });
        return [];
      }
      keptUnder.set(stored.pack_id, stored.path_ref);
      return [withPagesForExamples(pack, new Set(read!.picks.filter((pick) => pick.path_ref === stored.path_ref).map((pick) => pick.page_id)))];
    });
    const shared = (input.paths ?? []).flatMap((path): WebPackShare[] => {
      if (path.digPacks === undefined) return [];
      return [Object.freeze({ pathRef: path.pathRef, reads: Object.freeze(path.digPacks.flatMap((pick) => {
        const home = keptUnder.get(pick.packId);
        return home === undefined ? [] : [Object.freeze({ keptUnder: home, chosen: pick.chosen })];
      })) })];
    });
    // The store's order is its own; the debate reads packs by path, so the order never reaches a prompt.
    return debateWebPacks(packs, shared, input.runId);
  } catch (error) {
    if (input.abandon?.(error) === true) throw error;
    log("WEB_PACKS_UNREAD", { runId: input.runId, code: error instanceof TypedDomainError ? error.code : "UNTYPED" });
    return null;
  } finally {
    await ports?.close();
  }
}
