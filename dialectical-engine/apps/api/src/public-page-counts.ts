import { createHash } from "node:crypto";
import { z } from "zod";
import { PublicDigCallsSchema, RUN_TOTALS_LIMITS, RunTotalsSchema, type CallCount, type PublicDigCalls, type RunTotals } from "@debateai/contract";
import { PostgresInvestigationRunnerRepository, type Pool } from "@debateai/db";
import { makerKeysOf, readRowsOfRuns, readRunCallRows, runAndDigsBelow, runCallCountsByKind, runCallsOf, runTotalsOf, type RunTotalsRows } from "@debateai/serve";

/**
 * WHAT A PUBLIC PAGE COUNTS, KEPT CURRENT AS DIGS LAND ON IT. The totals line under a public debate counts what a reader of the
 * page sees: the debate as it was published, and every dig whose copy the page shows (the owner's later digs and visitors'
 * alike). The first snapshot is written once, so its own totals stay those of the moment it was published; each later copy the
 * page's sweep writes (a dig's rewrite, its climbs, a main answer it changed) carries the counts of its dig, sealed with it under
 * the publication's key, and the public read adds up the counts of the copies it shows (`pageTotalsOf`).
 *
 * Plain words:
 *  - Each copy keeps its dig's own counts (that one run: its AI calls, by kind too, the searches it sent, the pages it read) and the counts of
 *    the debate as published (the first debate and the digs that had joined its investigation by then), both counted when the
 *    copy is written. A dig with several copies is counted once, from its newest copy; the debate as published from the newest.
 *  - Makers are a union across the debate and every dig, so a copy keeps a digest of each maker (salted with the publication, so
 *    no two pages share one), never a name, and the read counts the distinct digests. Only counts ever leave the server.
 *  - A copy the page does not show (refused by the check, taken off by a review, or not written because the dig did not finish)
 *    is not read, so it is not counted. A copy written before copies carried counts cannot be counted: while the page shows one,
 *    it has no totals line at all rather than a line that leaves a dig out.
 *  - The debate as published and the digs on the page are different runs: a dig started while the debate is public goes
 *    public-side (publicParentOf in ./index.ts), and the debate as published counts only digs that joined before it was public.
 * The counts are read on the sweep's own login outside any request (the cross-account marker's), which reads every account's
 * ledger and web rows; the public read itself reads nothing but the copies it already opens.
 */

const DIGEST = /^[0-9a-f]{32}$/u;
const count = z.number().int().min(0).max(RUN_TOTALS_LIMITS.countMax);
const makerRefs = z.array(z.string().regex(DIGEST)).max(RUN_TOTALS_LIMITS.aisMax);

/**
 * What a copy keeps under `counts_ref` (a name the review's text walker leaves out, apps/api public-tree.ts NOT_TEXT). The release
 * before reads it with this very strict shape and drops the page's totals line when it does not parse, so it gains no member: what
 * the counts gained since is kept beside it in the copy (`pageCountsCopyOf`), where that release never looks.
 */
export const StoredPageCountsSchema = z.object({
  dig_ref: z.string().regex(DIGEST),
  calls: count,
  searches: count,
  pages: count,
  maker_refs: makerRefs,
  base: z.object({ calls: count, searches: count, pages: count, digs: z.number().int().min(0).max(RUN_TOTALS_LIMITS.digsMax), maker_refs: makerRefs }).strict(),
  // The dig's calls by kind, its paths' and its own together (the owner's dig picture). Absent on a copy written before copies kept them.
  kinds: PublicDigCallsSchema.shape.counts
}).strict();
export type StoredPageCounts = z.infer<typeof StoredPageCountsSchema>;

/**
 * A copy's counts as the page adds them up: the stored counts, with `base.first_searches`, how many of the base's searches the first
 * debate itself sent (absent on a copy written before copies kept it).
 */
export const PageCountsSchema = StoredPageCountsSchema.extend({
  base: StoredPageCountsSchema.shape.base.extend({ first_searches: count.optional() }).strict()
}).strict();
export type PageCounts = z.infer<typeof PageCountsSchema>;

/** The members a copy carries for its counts: `counts_ref` in the stored shape, and the first debate's own searches beside it. */
export type PageCountsCopy = Readonly<{ counts_ref: StoredPageCounts; first_searches?: number }>;
export function pageCountsCopyOf(counts: PageCounts): PageCountsCopy {
  const { first_searches: firstSearches, ...base } = counts.base;
  return Object.freeze({ counts_ref: { ...counts, base }, ...(firstSearches === undefined ? {} : { first_searches: firstSearches }) });
}

/** A digest of a value, salted with the publication and what it names, so it says nothing outside this page's copies. */
function digestOf(publicationRef: string, what: "maker" | "dig", value: string): string {
  return createHash("sha256").update(["debateai:public-page-counts:v1", publicationRef.toLowerCase(), what, value].join("\0"), "utf8").digest("hex").slice(0, 32);
}

/** The counts one copy keeps, from its dig's rows and the debate-as-published's rows, with the dig's calls by kind when known. */
export function pageCountsOf(input: Readonly<{ publicationRef: string; digRunId: string; dig: RunTotalsRows; base: RunTotalsRows; kinds?: readonly CallCount[] }>): PageCounts {
  const refs = (rows: RunTotalsRows): string[] => [...makerKeysOf(rows)].map((maker) => digestOf(input.publicationRef, "maker", maker)).sort();
  const dig = runTotalsOf(input.dig);
  const base = runTotalsOf(input.base);
  return PageCountsSchema.parse({
    dig_ref: digestOf(input.publicationRef, "dig", input.digRunId.toLowerCase()),
    calls: dig.calls, searches: dig.searches, pages: dig.pages, maker_refs: refs(input.dig).slice(0, RUN_TOTALS_LIMITS.aisMax),
    base: { calls: base.calls, searches: base.searches, pages: base.pages, digs: base.digs, maker_refs: refs(input.base).slice(0, RUN_TOTALS_LIMITS.aisMax),
      ...(base.first_searches === undefined ? {} : { first_searches: base.first_searches }) },
    ...(input.kinds === undefined || input.kinds.length === 0 ? {} : { kinds: [...input.kinds] })
  });
}

/**
 * The counts for a copy of `digRunId`'s on the page of `publicationRef`, read on the caller's pool (the sweep's, outside any
 * request): the dig alone, and the debate as published (`rootRunId` and the digs that joined its investigation by `publishedAt`).
 */
export async function readPageCounts(pool: Pick<Pool, "query">, input: Readonly<{
  publicationRef: string; rootRunId: string; publishedAt: Date; digRunId: string;
}>): Promise<PageCounts> {
  const investigation = await new PostgresInvestigationRunnerRepository(pool).ofRun(input.rootRunId);
  const before = (investigation?.members ?? []).filter((member) => Date.parse(member.joined_at) <= input.publishedAt.getTime());
  const [base, dig, sites] = await Promise.all([readRowsOfRuns(pool, runAndDigsBelow(input.rootRunId, before)), readRowsOfRuns(pool, [input.digRunId]),
    readRunCallRows(pool, input.digRunId)]);
  // The dig's calls by kind, as the owner's page counts them (packages/serve run-calls.ts), its paths and its own together.
  const kinds = runCallCountsByKind(runCallsOf({ runRef: input.digRunId, tries: sites.tries, pathOfNode: (nodeId) => sites.rootPlaceOf.get(nodeId) ?? null }));
  // The dig's own rows stand for one run: its "digs" count is not used.
  return pageCountsOf({ publicationRef: input.publicationRef, digRunId: input.digRunId, dig, base, kinds });
}

/**
 * Each shown dig's own calls, by its digest, from the newest copy of it the page shows (the same copies `pageTotalsOf` adds up):
 * its total, and its calls by kind when that copy kept them.
 */
export function digCallsOf(shown: readonly (PageCounts | null)[]): ReadonlyMap<string, PublicDigCalls> {
  const newest = new Map<string, PageCounts>();
  for (const one of shown) if (one !== null) newest.set(one.dig_ref, one);
  return new Map([...newest].flatMap(([ref, one]) => {
    const calls = PublicDigCallsSchema.safeParse({ total: one.calls, ...(one.kinds === undefined ? {} : { counts: one.kinds }) });
    return calls.success ? [[ref, calls.data] as const] : [];
  }));
}

/**
 * The page's totals from the counts of the copies it shows, in the order it shows them (null: a copy that carries none). No
 * copy: the snapshot's own totals, as published (absent on a copy published before totals). A copy without counts: no totals,
 * since the line would leave its dig out.
 */
export function pageTotalsOf(published: RunTotals | undefined, shown: readonly (PageCounts | null)[]): RunTotals | undefined {
  if (shown.length === 0) return published;
  if (shown.some((one) => one === null)) return undefined;
  const counted = shown as readonly PageCounts[];
  const base = counted.at(-1)!.base;
  const digs = new Map<string, PageCounts>();
  for (const one of counted) digs.set(one.dig_ref, one);
  const makers = new Set([...base.maker_refs, ...[...digs.values()].flatMap((one) => one.maker_refs)]);
  const sum = (pick: (one: Pick<PageCounts, "calls" | "searches" | "pages">) => number): number =>
    Math.min(pick(base) + [...digs.values()].reduce((total, one) => total + pick(one), 0), RUN_TOTALS_LIMITS.countMax);
  // The first debate's own searches: as the newest copy counted them, else known only when the debate as published sent none or had no dig.
  const first = base.first_searches ?? (base.searches === 0 ? 0 : base.digs === 0 ? base.searches : undefined);
  return RunTotalsSchema.parse({
    ais: Math.min(makers.size, RUN_TOTALS_LIMITS.aisMax),
    calls: sum((one) => one.calls),
    searches: sum((one) => one.searches),
    pages: sum((one) => one.pages),
    digs: Math.min(base.digs + digs.size, RUN_TOTALS_LIMITS.digsMax),
    ...(first === undefined ? {} : { first_searches: first })
  });
}

/**
 * A copy's counts, or null when it carries none (or none that read): its `counts_ref`, with the first debate's own searches the copy
 * keeps beside it when they read as a part of the base's searches.
 */
export function pageCountsIn(copy: unknown): PageCounts | null {
  if (typeof copy !== "object" || copy === null || !("counts_ref" in copy)) return null;
  const parsed = StoredPageCountsSchema.safeParse((copy as { counts_ref: unknown }).counts_ref);
  if (!parsed.success) return null;
  const first = count.safeParse((copy as { first_searches?: unknown }).first_searches);
  return first.success && first.data <= parsed.data.base.searches ? { ...parsed.data, base: { ...parsed.data.base, first_searches: first.data } } : parsed.data;
}
