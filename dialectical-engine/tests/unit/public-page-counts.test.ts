import { describe, expect, it } from "vitest";
import { PublicContributionSchema, PublicDebateSchema, type CallCount, type PublicDebate, type RunTotals } from "@debateai/contract";
import type { PublicPageUpdateRead } from "@debateai/db";
import type { RunTotalsRows } from "@debateai/serve";
import { digCallsOf, pageCountsCopyOf, pageCountsIn, pageCountsOf, pageTotalsOf, type PageCounts } from "../../apps/api/src/public-page-counts.js";
import { mergedPublicDebate, textPiecesOf } from "../../apps/api/src/public-tree.js";
import { callsWithoutWeb } from "../../apps/ui/lib/v4/runCalls.js";
import { PUBLIC_REF_FOUR_DAY, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

/*
 * What a public page counts, kept current as digs land on it (apps/api/src/public-page-counts.ts): each page copy keeps its
 * dig's counts and the debate-as-published's, makers as salted digests; the public read adds up the copies it shows, makers
 * once. A copy the page does not show is not counted; a copy that carries no counts takes the line away rather than leave its
 * dig out. Only counts reach the page. Made-up ids and counts only.
 */

const PAGE = "f4000000-0000-4000-8000-0000000000a1";
const OTHER_PAGE = "f4000000-0000-4000-8000-0000000000a2";
const DIG_A = "a1000000-0000-4000-8000-000000000001";
const DIG_B = "a1000000-0000-4000-8000-000000000002";

/** One run's rows: `tries` by provider ref, `readings` by maker, `searches` by outcome. */
function rows(input: Readonly<{ runs?: number; tries?: readonly string[]; readings?: readonly Readonly<{ page: string; maker: string }>[]; searches?: readonly string[] }>): RunTotalsRows {
  return {
    runIds: Array.from({ length: input.runs ?? 1 }, (_, at) => `run-${String(at)}`),
    tries: (input.tries ?? []).map((actorRef) => ({ actorRef, maker: null })),
    searches: (input.searches ?? []).map((outcome) => ({ outcome })),
    readings: (input.readings ?? []).map((reading) => ({ pageId: reading.page, maker: reading.maker, outcome: "READ" }))
  };
}
const BASE = rows({ runs: 2, tries: ["preview:fixture-a", "preview:deepseek-v4-1-flash", "preview:gpt-6-luna-nanogpt"], searches: ["FOUND", "REFUSED"], readings: [{ page: "p1", maker: "z.ai" }] });
const COUNTS_A = pageCountsOf({ publicationRef: PAGE, digRunId: DIG_A, base: BASE,
  dig: rows({ tries: ["preview:gpt-6-luna-nanogpt", "preview:claude-haiku-5-5"], searches: ["FOUND"], readings: [{ page: "p9", maker: "anthropic" }] }) });
const COUNTS_B = pageCountsOf({ publicationRef: PAGE, digRunId: DIG_B, base: BASE, dig: rows({ tries: ["preview:qwen-3-8-flash"] }) });

describe("what a page copy keeps", () => {
  it("its dig's own counts and the debate-as-published's, with makers as digests of this page only", () => {
    expect(COUNTS_A).toMatchObject({ calls: 2, searches: 1, pages: 1, base: { calls: 3, searches: 1, pages: 1, digs: 1 } });
    // OpenAI on two gates is one maker; Anthropic tried and read, one maker.
    expect(COUNTS_A.maker_refs).toHaveLength(2);
    expect(COUNTS_A.base.maker_refs).toHaveLength(3);
    // The same maker is the same digest on one page, and another on another page: a digest says nothing outside its page.
    const openAi = pageCountsOf({ publicationRef: PAGE, digRunId: DIG_B, base: BASE, dig: rows({ tries: ["preview:gpt-6-luna-nanogpt"] }) }).maker_refs[0]!;
    expect(COUNTS_A.base.maker_refs).toContain(openAi);
    const elsewhere = pageCountsOf({ publicationRef: OTHER_PAGE, digRunId: DIG_B, base: BASE, dig: rows({ tries: ["preview:gpt-6-luna-nanogpt"] }) }).maker_refs[0]!;
    expect(elsewhere).not.toBe(openAi);
    // No name and no run id is kept.
    expect(JSON.stringify(COUNTS_A)).not.toMatch(/openai|z\.ai|deepseek|anthropic|preview|a1000000/iu);
  });

  it("is found in a copy, and a copy written before copies carried counts, or with a broken one, has none", () => {
    expect(pageCountsIn({ v: 1, segments: ["x"], counts_ref: COUNTS_A })).toEqual(COUNTS_A);
    expect(pageCountsIn({ v: 1, segments: ["x"] })).toBeNull();
    expect(pageCountsIn({ counts_ref: { ...COUNTS_A, maker_refs: ["OpenAI"] } })).toBeNull();
    expect(pageCountsIn({ counts_ref: { ...COUNTS_A, extra: 1 } })).toBeNull();
  });

  it("is no text a review can correct, nor one the flag's check reads", () => {
    expect(textPiecesOf({ line: "A line.", counts_ref: COUNTS_A })).toEqual([{ pointer: "/line", text: "A line." }]);
  });
});

describe("the page's totals from the copies it shows", () => {
  const PUBLISHED: RunTotals = { ais: 3, calls: 3, searches: 1, pages: 1, digs: 1 };

  it("with no copy, are the snapshot's own, as published (none on a copy published before totals)", () => {
    expect(pageTotalsOf(PUBLISHED, [])).toEqual(PUBLISHED);
    expect(pageTotalsOf(undefined, [])).toBeUndefined();
  });

  it("add each dig once (its newest copy) to the debate as published, makers once across all of them", () => {
    const newerA: PageCounts = { ...COUNTS_A, calls: 5 };
    // Base makers: Z.AI, DeepSeek, OpenAI; dig A adds Anthropic (OpenAI again is the same); dig B adds Alibaba.
    expect(pageTotalsOf(PUBLISHED, [COUNTS_A, COUNTS_B, newerA])).toEqual({ ais: 5, calls: 3 + 5 + 1, searches: 1 + 1 + 0, pages: 1 + 1 + 0, digs: 1 + 2 });
    // A copy given before its totals existed gets a true line once every copy it shows carries counts.
    expect(pageTotalsOf(undefined, [COUNTS_B])).toEqual({ ais: 4, calls: 4, searches: 1, pages: 1, digs: 2 });
  });

  it("have no line while the page shows a copy that carries no counts, rather than one that leaves its dig out", () => {
    expect(pageTotalsOf(PUBLISHED, [COUNTS_A, null])).toBeUndefined();
  });

  it("know how many searches the first debate sent itself, so the line can say that only the digs searched", () => {
    // A copy counted now keeps the first debate's own searches: the debate as published sent none, only its dig did.
    const own = pageCountsOf({ publicationRef: PAGE, digRunId: DIG_A, base: { ...rows({ runs: 2 }), searches: [{ outcome: "FOUND", first: false }] },
      dig: rows({ searches: ["FOUND"] }) });
    expect(own.base).toMatchObject({ searches: 1, digs: 1, first_searches: 0 });
    expect(pageTotalsOf(PUBLISHED, [own])).toMatchObject({ searches: 2, digs: 2, first_searches: 0 });
    // A copy written before copies kept it: known when the debate as published sent no search, or had no dig.
    const { first_searches: _kept, ...older } = own.base;
    expect(pageTotalsOf(PUBLISHED, [{ ...own, base: { ...older, searches: 0 } }])).toMatchObject({ searches: 1, first_searches: 0 });
    expect(pageTotalsOf(PUBLISHED, [{ ...own, base: { ...older, searches: 2, digs: 0 } }])).toMatchObject({ searches: 3, first_searches: 2 });
    // Not known otherwise: the totals leave it out, and the line says the searches as before.
    expect(pageTotalsOf(PUBLISHED, [COUNTS_A])).not.toHaveProperty("first_searches");
  });
});

describe("the public read", () => {
  const seeded = PublicDebateSchema.parse(seedPublicDebates()[0]);
  const { contributions: _seeded, main_answer_update: _main, ...withoutUpdates } = seeded;
  const snapshot = { ...withoutUpdates, calls: { paths: [], totals: { ais: 3, calls: 3, searches: 0, pages: 0, digs: 1 } } } as PublicDebate;
  const position = seeded.contributions![0]!.position_ref;
  const pathCopy = (counts?: PageCounts) => ({ v: 1, line: "A dig's line.", summary: "A dig's summary.", fate: "HELD_UP", what_changed: ["It changed."], own_rewrite: true,
    written_at: "2026-11-30T10:00:00.000Z", on_ref: null, dig_paths: [], ...(counts === undefined ? {} : pageCountsCopyOf(counts)) });
  const update = (seq: number, kind: "PATH" | "MAIN_ANSWER", content: unknown, contributed = true): PublicPageUpdateRead => ({
    update_seq: seq, update_id: `f2000000-0000-4000-8000-00000000000${String(seq)}`, kind, position_ref: kind === "PATH" ? position : null,
    recorded_at: "2026-11-30T10:00:00.000Z", contributed_at: contributed && kind === "PATH" ? "2026-11-30T10:00:00.000Z" : null,
    contributor: "Steady Lark", content: content as never });
  const read = (updates: readonly PublicPageUpdateRead[]) => mergedPublicDebate(snapshot, { updates, reports: [], open: (content) => content });

  it("counts the debate as published and every dig the page shows: contributions and the main answer it shows", () => {
    const page = read([update(1, "PATH", pathCopy(COUNTS_A)), update(2, "MAIN_ANSWER", { v: 1, segments: ["The answer now."], written_at: "2026-11-30T10:00:00.000Z", ...pageCountsCopyOf(COUNTS_B) })]);
    expect(page.calls?.totals).toEqual({ ais: 5, calls: 3 + 2 + 1, searches: 2, pages: 2, digs: 3 });
    expect(JSON.stringify(page)).not.toMatch(/counts_ref|maker_refs|dig_ref/u);
    expect(PublicDebateSchema.parse(page)).toEqual(page);
  });

  it("does not count a copy the page does not show: an earlier main answer the newer replaced, or a path copy with no contribution", () => {
    const page = read([
      update(1, "MAIN_ANSWER", { v: 1, segments: ["Older."], written_at: "2026-11-30T10:00:00.000Z", ...pageCountsCopyOf(COUNTS_B) }),
      update(2, "PATH", pathCopy(COUNTS_B), false),
      update(3, "MAIN_ANSWER", { v: 1, segments: ["Newer."], written_at: "2026-11-30T10:00:00.000Z", ...pageCountsCopyOf(COUNTS_A) })
    ]);
    expect(page.main_answer_update?.segments[0]?.text).toBe("Newer.");
    expect(page.calls?.totals).toEqual({ ais: 4, calls: 5, searches: 2, pages: 2, digs: 2 });
  });

  it("counts a path a dig added once, as any dig on the page, and the dig made on it since once more", () => {
    const added = (seq: number, counts: PageCounts, mark: boolean): PublicPageUpdateRead => ({ ...update(seq, "PATH", { ...pathCopy(counts), ...(mark ? { added_path: true } : {}) }),
      position_ref: "added:w" });
    const page = read([added(1, COUNTS_A, true), added(2, COUNTS_B, true)]);
    expect(page.contributions!.map((one) => [one.added_path ?? null, one.calls?.total ?? null])).toEqual([[true, 2], [null, 1]]);
    // As the first test's two digs: the debate as published, then each dig once.
    expect(page.calls?.totals).toEqual({ ais: 5, calls: 3 + 2 + 1, searches: 2, pages: 2, digs: 3 });
  });

  it("shows no totals while it shows a dig whose copy carries none, and keeps each path's calls", () => {
    const withPaths = { ...snapshot, calls: { paths: [{ path_id: "b1", counts: [{ kind: "ARGUING", calls: 4, retries: 0 }] }], totals: snapshot.calls!.totals } } as PublicDebate;
    const page = mergedPublicDebate(withPaths, { updates: [update(1, "PATH", pathCopy())], reports: [], open: (content) => content });
    expect(page.calls).toEqual({ paths: withPaths.calls!.paths });
  });

  it("keeps the paid-plan band away once a dig on the page searched the web, though the debate itself looked nothing up", () => {
    const freeSnapshot = { ...snapshot, calls: { paths: [{ path_id: "b1", counts: [{ kind: "ARGUING", calls: 4, retries: 0 }] }], totals: { ais: 2, calls: 4, searches: 0, pages: 0, digs: 0 } } } as PublicDebate;
    const freeBase = pageCountsOf({ publicationRef: PAGE, digRunId: DIG_A, base: rows({ tries: ["preview:fixture-a", "preview:fixture-a"] }), dig: rows({ tries: [] }) }).base;
    expect(callsWithoutWeb(mergedPublicDebate(freeSnapshot, { updates: [], reports: [], open: (content) => content }).calls, [])).toBe(4);
    const searched = mergedPublicDebate(freeSnapshot, { updates: [update(1, "PATH", pathCopy({ ...COUNTS_A, base: freeBase }))], reports: [], open: (content) => content });
    expect(searched.calls?.totals?.searches).toBe(1);
    expect(callsWithoutWeb(searched.calls, [])).toBeNull();
    // A dig that looked nothing up leaves the band where it was.
    const plain = mergedPublicDebate(freeSnapshot, { updates: [update(1, "PATH", pathCopy({ ...COUNTS_B, base: freeBase }))], reports: [], open: (content) => content });
    expect(callsWithoutWeb(plain.calls, [])).toBe(4);
  });
});

describe("the mock API's public page", () => {
  it("shows a debate whose totals count the visitor's dig on its page", () => {
    const debate = PublicDebateSchema.parse(seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF_FOUR_DAY));
    expect(debate.contributions).toHaveLength(1);
    expect(debate.calls?.totals?.digs).toBe(1);
    expect(debate.calls!.totals!.calls).toBeGreaterThan(debate.calls!.paths.flatMap((path) => path.counts).reduce((sum, one) => sum + one.calls + one.retries, 0));
  });
});

describe("a dig's own calls on the page", () => {
  const KINDS: readonly CallCount[] = [{ kind: "WEB", calls: 1, retries: 0 }, { kind: "ARGUING", calls: 1, retries: 1 }];
  const withKinds = pageCountsOf({ publicationRef: PAGE, digRunId: DIG_A, base: BASE, kinds: KINDS,
    dig: rows({ tries: ["preview:gpt-6-luna-nanogpt", "preview:claude-haiku-5-5", "preview:claude-haiku-5-5"] }) });

  it("a copy keeps the dig's calls by kind beside its total; a copy written before it keeps the total alone and still reads", () => {
    expect(withKinds.kinds).toEqual(KINDS);
    expect(withKinds.calls).toBe(3);
    expect(pageCountsIn({ counts_ref: COUNTS_A })?.kinds).toBeUndefined();
    expect(pageCountsIn({ counts_ref: { ...withKinds, kinds: [{ kind: "ARGUING", calls: 1, retries: 0 }, { kind: "WEB", calls: 1, retries: 0 }] } })).toBeNull();
  });

  it("is each shown dig's newest copy: its total, and its kinds when that copy kept them", () => {
    const older = { ...withKinds, calls: 1, kinds: [{ kind: "WEB" as const, calls: 1, retries: 0 }] };
    const calls = digCallsOf([older, COUNTS_B, null, withKinds]);
    expect(calls.get(withKinds.dig_ref)).toEqual({ total: 3, counts: KINDS });
    expect(calls.get(COUNTS_B.dig_ref)).toEqual({ total: 1 });
    expect(calls.size).toBe(2);
  });

  it("rides last and optional on a contribution, counts only", () => {
    const seeded = PublicDebateSchema.parse(seedPublicDebates()[0]).contributions![0]!;
    const { calls: _none, ...without } = seeded;
    expect(PublicContributionSchema.parse(without)).toEqual(without);
    expect(PublicContributionSchema.parse({ ...without, calls: { total: 3, counts: KINDS } }).calls).toEqual({ total: 3, counts: KINDS });
    expect(PublicContributionSchema.parse({ ...without, calls: { total: 3 } }).calls).toEqual({ total: 3 });
    // Then what a dig gave back, after it; then whether its dig ran on one company (the later-dig rule), last.
    expect(Object.keys(PublicContributionSchema.shape).slice(-6)).toEqual(["calls", "result", "basis", "settled", "still_open", "one_company"]);
    for (const extra of [{ model: "x" }, { cost: 1 }, { makers: 2 }]) {
      expect(PublicContributionSchema.safeParse({ ...without, calls: { total: 3, ...extra } }).success, JSON.stringify(extra)).toBe(false);
    }
  });

  it("the public read gives each contribution its dig's own calls, from the newest copy of that dig the page shows", () => {
    const seeded = PublicDebateSchema.parse(seedPublicDebates()[0]);
    const position = seeded.contributions![0]!.position_ref;
    const { contributions: _c, main_answer_update: _m, ...snapshot } = seeded;
    const copy = (counts: PageCounts | null, ownRewrite: boolean) => ({ v: 1, line: "A dig's line.", summary: "A dig's summary.", fate: "HELD_UP", what_changed: ["It changed."],
      own_rewrite: ownRewrite, written_at: "2026-11-30T10:00:00.000Z", on_ref: null, dig_paths: [], ...(counts === null ? {} : pageCountsCopyOf(counts)) });
    const update = (seq: number, content: unknown): PublicPageUpdateRead => ({ update_seq: seq, update_id: `f2000000-0000-4000-8000-00000000000${String(seq)}`, kind: "PATH",
      position_ref: position, recorded_at: "2026-11-30T10:00:00.000Z", contributed_at: "2026-11-30T10:00:00.000Z", contributor: "Steady Lark", content: content as never });
    const older = { ...withKinds, calls: 1, kinds: [{ kind: "WEB" as const, calls: 1, retries: 0 }] };
    const page = mergedPublicDebate(snapshot as PublicDebate, { reports: [], open: (content) => content,
      updates: [update(1, copy(older, true)), update(2, copy(COUNTS_B, true)), update(3, copy(withKinds, false)), update(4, copy(null, true))] });
    expect(page.contributions!.map((one) => one.calls ?? null)).toEqual([{ total: 3, counts: KINDS }, { total: 1 }, { total: 3, counts: KINDS }, null]);
    expect(PublicDebateSchema.parse(page)).toEqual(page);
  });
});
