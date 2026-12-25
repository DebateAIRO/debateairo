// tests/unit/path-dig-finds.test.ts
// The end game, stage 2, Task 33b: what the digs of a debate found, path by path, for the notebook its answer is written from again; and whose finds are
// never read. The reads are stand-ins; tests/integration/v2-paths-dig-run.test.ts reads the same from the database. Data made up.
import { describe, expect, it, vi } from "vitest";
import type { PathLineEntry } from "@debateai/db";
import type { DossierDig, DossierPath, DossierSource } from "../../apps/runner/src/investigation-dossier.js";
import { pathDigFindsOf, type PathDigFindsReads } from "../../apps/runner/src/path-dig-finds.js";
import { failedDig, firstPaths, investigationInput, readyDig, ROOT } from "../support/investigation-close-world.js";

const [ANA, BELOW, BOGDAN, CARD] = ["11111111-aaaa-4aaa-8aaa-111111111111", "22222222-aaaa-4aaa-8aaa-222222222222", "33333333-aaaa-4aaa-8aaa-333333333333", "44444444-aaaa-4aaa-8aaa-444444444444"] as const;
const [one, two] = firstPaths(1);
const OWN: readonly DossierPath[] = [{ ...one!, ref: "b1" }, { ...two!, ref: "b2" }];
const source = (code: string): DossierSource => ({ pointId: "p", site: "a.example", link: null, title: null, quote: "A quote.", line: null, code });
const dig = (runId: string, parentRunId: string, positionRef: string | null, over: Partial<DossierDig> = {}): DossierDig => readyDig({ runId, parentRunId, positionRef, ...over });
const row = (runId: string, positionRef = "b1"): PathLineEntry => ({ position_ref: positionRef, source: "PATH_REWRITE", entry_id: `entry-${runId}`, run_id: runId, state: "READY", held: false, hidden: false }) as never;
const pack = (pathRef: string) => ({ pathRef, pages: [], extracts: [] });
const SETTLES = { items: [{ item: "Boats: 5 an hour", rests_on: [], disputed: false, other: null }], not_taken: [], nothing_settled: null };
const CONTENT = { settles: SETTLES, result: "SETTLED", settled: "Five boats an hour." };

/** Ana's debate, dug by her on b1, unless told otherwise; `publicDigs`: the runs that are digs on its public page. */
function reads(over: Partial<PathDigFindsReads> & Readonly<{ publicDigs?: readonly string[]; newest?: Readonly<Record<string, string>> }> = {}) {
  const { publicDigs = [], newest = { b1: ANA }, ...more } = over;
  const ports = {
    isPrivate: vi.fn(async (runId: string) => !publicDigs.includes(runId)), newestOn: vi.fn(async (ref: string) => (newest[ref] === undefined ? null : row(newest[ref], ref))),
    contentOf: vi.fn(async (): Promise<unknown> => CONTENT), dugOf: vi.fn(async () => ({ path_id: "b1", text: "Whether five boats fit." })),
    packsOf: vi.fn(async (runId: string) => [{ pack: pack("b1"), links: new Map([[`page-${runId}`, null]]) }, { pack: pack("b2"), links: new Map() }]), ...more };
  return ports;
}
const treeOf = (digs: readonly DossierDig[], paths = OWN) => investigationInput({ first: { runId: ROOT, answer: null, paths }, digs });
const packsIn = (finds: Awaited<ReturnType<typeof pathDigFindsOf>>, ref: string) => finds.get(ref)?.packs.map((read) => [read.dig, read.pack.pathRef]);

describe("what a debate's digs found, path by path", () => {
  it("a path its author dug: what it settles, what the dig settled, the point it was started from, and the pages of the dig with what its points cite", async () => {
    const ports = reads();
    const finds = await pathDigFindsOf(treeOf([dig(ANA, ROOT, "b1", { ownMaterial: { answer: [], paths: [], sources: [source("S1-2"), { ...source(""), code: undefined }] } as never })]), ports);
    expect([...finds.keys()]).toEqual(["b1"]);
    expect(finds.get("b1")).toMatchObject({ runId: ANA, settles: SETTLES, settled: "Five boats an hour.", dug: { path_id: "b1", text: "Whether five boats fit." } });
    expect(packsIn(finds, "b1")).toEqual([[ANA, "b1"], [ANA, "b2"]]);
    expect([...finds.get("b1")!.packs[0]!.cited]).toEqual(["S1-2"]);
  });

  it("a text without items, or with some that do not read, has none; an erased one has nothing at all, and its path keeps an entry", async () => {
    const from = async (content: unknown) => (await pathDigFindsOf(treeOf([dig(ANA, ROOT, "b1")]), reads({ contentOf: async () => content }))).get("b1");
    expect(await from({ result: "SETTLED", settled: "Five boats an hour." })).toMatchObject({ settles: null, settled: "Five boats an hour." });
    expect(await from({ ...CONTENT, settles: { items: [] } })).toMatchObject({ settles: null, settled: "Five boats an hour." });
    expect(await from(null)).toMatchObject({ settles: null, settled: null });
  });

  it("a text with neither items nor what the dig settled gives the path's own line, and the point the dig was started from is not named: it stays", async () => {
    const changed: DossierPath = { ...one!, ref: "b1", current: { line: "Honey: 5 g", summary: "S.", fate: null } as never };
    const finds = await pathDigFindsOf(treeOf([dig(ANA, ROOT, "b1")], [changed, OWN[1]!]), reads({ contentOf: async () => ({ line: "Honey: 5 g" }) }));
    expect(finds.get("b1")).toMatchObject({ settles: null, settled: "Honey: 5 g", dug: null });
  });

  it("the pages of a dig further down belong to the first-level path it climbs to; those of one that failed, or that hangs under nothing, to none", async () => {
    const tree = treeOf([dig(ANA, ROOT, "b1"), dig(BELOW, ANA, "b2", { level: 2 }), failedDig({ runId: BOGDAN, parentRunId: ANA, positionRef: "b1" }), dig(CARD, CARD, "b1")]);
    const finds = await pathDigFindsOf(tree, reads({ newest: { b1: BELOW, b2: ANA } }));
    expect(finds.get("b1")).toMatchObject({ runId: BELOW });
    expect(packsIn(finds, "b1")).toEqual([[ANA, "b1"], [ANA, "b2"], [BELOW, "b1"], [BELOW, "b2"]]);
    expect(packsIn(finds, "b2")).toEqual([]);
  });

  it("of a path a dig added: the pages of that path alone, and those of the digs under it; never items", async () => {
    const added: DossierPath = { ...one!, ref: `b1@${CARD}`, sources: [source("S1-7")], added: { runId: CARD, pathId: "b1", name: "n", question: "q", places: [] } };
    const ports = reads();
    const finds = await pathDigFindsOf(treeOf([dig(ANA, ROOT, added.ref)], [...OWN, added]), ports);
    expect(packsIn(finds, added.ref)).toEqual([[CARD, "b1"], [ANA, "b1"], [ANA, "b2"]]);
    expect(finds.get(added.ref)).toMatchObject({ runId: CARD, settles: null, settled: null, dug: null });
    expect([...finds.get(added.ref)!.packs[0]!.cited]).toEqual(["S1-7"]);
    expect(ports.newestOn).not.toHaveBeenCalledWith(added.ref);
  });
});

describe("whose finds are never read", () => {
  it("a path whose newest text a visitor's dig wrote gives nothing: not what it settles, not what it was started from, not one page; none of it is even opened", async () => {
    const ports = reads({ publicDigs: [BOGDAN], newest: { b1: BOGDAN } });
    expect((await pathDigFindsOf(treeOf([dig(BOGDAN, ROOT, "b1")]), ports)).size).toBe(0);
    for (const read of [ports.contentOf, ports.dugOf, ports.packsOf]) expect(read).not.toHaveBeenCalled();
  });

  it("beside the author's own dig, a visitor's on the same path, under it, or one that added a path gives no page", async () => {
    const theirs: DossierPath = { ...one!, ref: `b1@${CARD}`, added: { runId: CARD, pathId: "b1", name: "n", question: "q", places: [] } };
    const ports = reads({ publicDigs: [BOGDAN, BELOW, CARD] });
    const finds = await pathDigFindsOf(treeOf([dig(BOGDAN, ROOT, "b1"), dig(ANA, ROOT, "b1"), dig(BELOW, ANA, "b1", { level: 2 })], [...OWN, theirs]), ports);
    expect(packsIn(finds, "b1")).toEqual([[ANA, "b1"], [ANA, "b2"]]);
    expect(packsIn(finds, theirs.ref)).toEqual([]);
    expect([...finds.values()].flatMap((one) => one.privateDigs)).toEqual([ANA]);          // whose objections may come in too
    expect(ports.packsOf).toHaveBeenCalledTimes(1);
    expect(ports.packsOf).toHaveBeenCalledWith(ANA);
  });
});
