import { describe, expect, it } from "vitest";
import { z } from "zod";
import { PublicRunCallsSchema } from "@debateai/contract";
import { runTotalsOf } from "@debateai/serve";
import { publishableCallsOf } from "../../apps/api/src/publications.js";
import { pageCountsCopyOf, pageCountsIn, pageCountsOf, pageTotalsOf } from "../../apps/api/src/public-page-counts.js";

/*
 * What a public page's snapshot stores stays readable by the release before this one, so a switch back serves every page published
 * since. That release parses the stored calls with the strict shapes copied below: its totals know `ais`, `calls`, `searches`,
 * `pages` and `digs` and refuse any other member, as here. The paths' rules are copied looser (any path id, any kind), which only lets
 * more through, so a refusal here is a refusal there. The first debate's own searches ride only on the page's copies, beside their
 * counts: that release reads a copy's `counts_ref` with its own strict shape, and a copy it could not read would leave its page
 * without a totals line, so `counts_ref` keeps that shape and the count is a member of the copy it never reads. Made-up counts only.
 */
const COUNT_MAX = 10_000_000;
const OLD_COUNT = z.number().int().min(0).max(COUNT_MAX);
const OLD_RUN_TOTALS = z.object({
  ais: z.number().int().min(0).max(100),
  calls: OLD_COUNT,
  searches: OLD_COUNT,
  pages: OLD_COUNT,
  digs: z.number().int().min(0).max(10_000)
}).strict();
const OLD_CALL_COUNT = z.object({ kind: z.string(), calls: OLD_COUNT, retries: OLD_COUNT }).strict();
const OLD_PUBLIC_RUN_CALLS = z.object({
  paths: z.array(z.object({ path_id: z.string(), counts: z.array(OLD_CALL_COUNT) }).strict()),
  totals: OLD_RUN_TOTALS.optional()
}).strict();
/** The older release's copy counts (its apps/api/src/public-page-counts.ts): `base` strict, with no `first_searches`. */
const DIGEST = /^[0-9a-f]{32}$/u;
const OLD_PAGE_COUNTS = z.object({
  dig_ref: z.string().regex(DIGEST), calls: OLD_COUNT, searches: OLD_COUNT, pages: OLD_COUNT, maker_refs: z.array(z.string().regex(DIGEST)).max(100),
  base: z.object({ calls: OLD_COUNT, searches: OLD_COUNT, pages: OLD_COUNT, digs: z.number().int().min(0).max(10_000),
    maker_refs: z.array(z.string().regex(DIGEST)).max(100) }).strict(),
  kinds: z.array(OLD_CALL_COUNT).optional()
}).strict();

const PATHS = [{ path_id: "b1", counts: [{ kind: "ARGUING" as const, calls: 5, retries: 0 }] }];
/** A debate and one dig, each search marked with whose it was: this release counts the first debate's own apart. */
const ROWS = {
  runIds: ["root", "dig"], tries: [{ actorRef: "provider:x", maker: null }],
  searches: [{ outcome: "FOUND", first: false }, { outcome: "FOUND", first: false }], readings: []
};

describe("a snapshot this release publishes, read by the release before it", () => {
  it("stores its totals without the first debate's own searches, so the older strict shape reads it", () => {
    const totals = runTotalsOf(ROWS);
    expect(totals.first_searches).toBe(0);
    // What the totals would be stored as with the count in them: the older release refuses the page.
    expect(OLD_PUBLIC_RUN_CALLS.safeParse({ paths: PATHS, totals }).success).toBe(false);
    const stored = publishableCallsOf(PATHS, totals)!;
    expect(stored.totals).toEqual({ ais: 1, calls: 1, searches: 2, pages: 0, digs: 1 });
    expect(OLD_PUBLIC_RUN_CALLS.parse(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
    // This release reads it too, and a snapshot without totals or without a path's calls is as before.
    expect(PublicRunCallsSchema.parse(stored)).toEqual(stored);
    expect(publishableCallsOf(PATHS, null)).toEqual({ paths: PATHS });
    expect(publishableCallsOf([], totals)).toBeNull();
  });

  it("keeps the count on the page's copies beside their counts, which the older release reads whole: its page keeps its totals line", () => {
    const counts = pageCountsOf({ publicationRef: "f4000000-0000-4000-8000-0000000000a1", digRunId: "a1000000-0000-4000-8000-000000000001",
      base: { runIds: ["root"], tries: [], searches: [], readings: [] }, dig: { runIds: ["dig"], tries: [], searches: [{ outcome: "FOUND" }], readings: [] } });
    expect(counts.base.first_searches).toBe(0);
    // What the sweep stores: `counts_ref` in the older shape, the count beside it.
    const copy = pageCountsCopyOf(counts);
    expect(copy.first_searches).toBe(0);
    expect(OLD_PAGE_COUNTS.parse(JSON.parse(JSON.stringify(copy.counts_ref)))).toEqual(copy.counts_ref);
    // This release reads both, and the page's line knows only the dig searched.
    expect(pageCountsIn(copy)).toEqual(counts);
    expect(pageTotalsOf(undefined, [pageCountsIn(copy)])).toMatchObject({ searches: 1, digs: 1, first_searches: 0 });
    // A copy written before copies kept the count reads without it; a count larger than the base's searches is not read.
    expect(pageCountsIn({ counts_ref: copy.counts_ref })?.base).not.toHaveProperty("first_searches");
    expect(pageCountsIn({ ...copy, first_searches: 5 })?.base).not.toHaveProperty("first_searches");
  });
});
