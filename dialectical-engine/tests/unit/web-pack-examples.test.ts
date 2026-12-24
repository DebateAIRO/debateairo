// The end game, stage 2, Task 28 (early part): a path's complete examples, chosen from what the page readers copied and stored in its
// pack. The readers' results are written by hand and the store is in memory: nothing here runs the web step, a debate or the database.
// Plain words: an example (a whole recipe) is kept whole, in its page's own words, with its page beside it, even when that page is not
// among the top five; at most three a path. One that cannot be kept leaves a mark on its page, never silence.
import { describe, expect, it } from "vitest";
import type { WebSealed } from "@debateai/db";
import { EXAMPLE_LIMITS } from "../../packages/evidence/src/example-match.js";
import {
  WEB_PACK_EXTRACTS_MAX, WEB_STORED_ROW_ROOM, packExamplesOf, storePack, webStepRowId, webStoredRowBytes, type WebPackExamplePage
} from "../../apps/runner/src/web-step.js";
import type { ReaderOnePageResult } from "../../apps/runner/src/web-reader-all.js";
import type { WebTopReading } from "../../apps/runner/src/web-readers-top.js";
import { readDebateWebPacks, webPackOf, type WebPack } from "../../apps/runner/src/web-packs.js";
import { CIPHER, RUN_ID, memoryStore, openedValue } from "../support/web-step-world.js";

const TOP = ["p1", "p2", "p3", "p4", "p5"] as const;
const RECIPE = "| Strong flour | 500 g |\n| Butter | 180 g |\n| Salt | 8 g |";
/** As a reader copies the table: without its bars. What is kept is `IN_THE_PAGES_WORDS`, the page's own. */
const COPY = "Strong flour 500 g\nButter 180 g\nSalt 8 g";
const IN_THE_PAGES_WORDS = "Strong flour | 500 g |\n| Butter | 180 g |\n| Salt | 8 g";
const recipeNo = (n: number): string => `Dough ${String(n)}: flour ${String(n)}00 g, butter 180 g, salt 8 g.`;
const TOO_LONG = `Mix ${"and fold ".repeat(5_000)}well`;

/** One page of the path: reader 1's grade, its text, and what each reader copied from it as a complete example. */
type Page = Readonly<{ id: string; grade?: 0 | 1 | 2 | 3; text?: string; examples?: Readonly<Partial<Record<1 | 2 | 3, readonly string[]>>> }>;
type Quote = Readonly<{ pageId: string; quote: string; foundBy: readonly (1 | 2 | 3)[]; label?: string }>;
type Logged = Array<Readonly<{ event: string; detail: Readonly<Record<string, unknown>> }>>;

const textOfPage = (page: Page): string => page.text ?? `Page ${page.id} speaks of dough.`;
const readerOneOf = (pages: readonly Page[]): readonly ReaderOnePageResult[] => pages.map((page) => ({ pageId: page.id, outcome: "READ" as const,
  grade: page.grade ?? 2, adds: "It speaks of dough.", note: `Note on ${page.id}.`, extracts: [], extractsDropped: 0, examples: page.examples?.[1] ?? [],
  maker: "Anthropic", rawArtifactRef: "artifact", callSiteKey: "WEB:read1:0" }));
const topReadingsOf = (pages: readonly Page[]): readonly WebTopReading[] => ([2, 3] as const).flatMap((reader) => pages
  .filter((page) => page.examples?.[reader] !== undefined)
  .map((page) => ({ pageId: page.id, reader, maker: `maker-${String(reader)}`, outcome: "READ" as const, grade: 3 as const, examples: page.examples![reader]! })));

function chosen(pages: readonly Page[], logged: Logged = [], keptTop: readonly string[] = TOP): readonly WebPackExamplePage[] {
  const byId = new Map(pages.map((page) => [page.id, page]));
  return packExamplesOf({ runId: RUN_ID, path: 0, keptTop, readerOne: readerOneOf(pages), topReadings: topReadingsOf(pages),
    textOf: (pageId) => textOfPage(byId.get(pageId)!), log: (event, detail) => { logged.push({ event, detail }); } });
}

/** The path's pack as it is stored after the readers' results `pages`, with the ordinary quotes `quotes`. */
async function stored(pages: readonly Page[], options: Readonly<{ quotes?: readonly Quote[]; keptTop?: readonly string[]; withoutExamples?: boolean;
  examples?: readonly WebPackExamplePage[]; seal?: (carrier: string, primaryKey: string, value: unknown) => WebSealed }> = {}) {
  const store = memoryStore();
  const logged: Logged = [];
  const shownQuotes = new Map<string, unknown>();
  const ports = await store.prepare();
  const cipher = options.seal === undefined ? ports.cipher : { ...ports.cipher, seal: options.seal as typeof ports.cipher.seal };
  const keptTop = options.keptTop ?? TOP;
  const examples = options.examples ?? chosen(pages, logged, keptTop);
  const about = (pageId: string) => ({ title: `Title of ${pageId}`, site: `${pageId}.example`, url: `https://${pageId}.example/page`, date: null, readDepth: "whole" });
  const outcome = await storePack({ input: { runId: RUN_ID }, group: { index: 0, pathRef: "b1" }, log: (event, detail) => { logged.push({ event, detail }); },
    ports: { store: ports.store, cipher, retention: { recordReplyText: async () => "RECORDED",
      recordShownQuote: async (_run, extractId, sealed) => { shownQuotes.set(extractId, openedValue(sealed)); return "RECORDED"; } } } },
  { keptTop, pageOf: about, noteOf: (pageId) => `Note on ${pageId}.`, quotes: options.quotes ?? [], leads: ["Look at old recipes."], leadsLeftOut: 0,
    ...(options.withoutExamples === true ? {} : { examples }) });
  const row = [...store.packs.values()][0];
  const value = row === undefined ? null : openedValue(row.pack as WebSealed);
  return { store, logged, shownQuotes, outcome, value, pack: value === null ? null : webPackOf(value)!, picks: store.picks.get("b1"),
    extractOf: (label: string) => openedValue(store.extracts.get(webStepRowId(RUN_ID, "extract", label))!.quote as WebSealed),
    shownOf: (label: string) => shownQuotes.get(webStepRowId(RUN_ID, "extract", label)) };
}
const packAfter = async (pages: readonly Page[], options: Parameters<typeof stored>[1] = {}): Promise<WebPack> => (await stored(pages, options)).pack!;
const examplesIn = (pack: WebPack) => pack.extracts.filter((extract) => extract.example);
const lostIn = (pack: WebPack) => pack.pages.filter((page) => page.exampleLost).map((page) => page.pageId);
const top = (over: Readonly<Record<string, Partial<Page>>> = {}): Page[] => TOP.map((id) => ({ id, ...over[id] }));
const onP7: Page = { id: "p7", grade: 1, text: `Before.\n${RECIPE}\nAfter.`, examples: { 1: [COPY] } };

describe("a page that holds a complete example", () => {
  it("joins the pack after the top pages, whatever its rank, with the example whole, in the page's words, and its page beside it", async () => {
    const run = await stored([...top(), { id: "p6" }, onP7]);
    expect(run.pack!.pages.map((page) => page.pageId)).toEqual([...TOP, "p7"]);
    expect(run.pack!.pages.at(-1)).toEqual({ pageId: "p7", rank: 6, title: "Title of p7", site: "p7.example", date: null, readDepth: "whole", note: "Note on p7." });
    expect(run.pack!.extracts).toEqual([{ label: "S1-1", pageId: "p7", quote: IN_THE_PAGES_WORDS, example: true }]);
    // It stands only in the pack: the recorded picks are the top pages alone, five at most.
    expect(run.picks).toEqual([...TOP]);
    expect(run.outcome.labels).toEqual(["S1-1"]);
  });

  it("the mark stands in the pack, in the extract's own content and in its shown quote; the address stands in the pack too", async () => {
    const run = await stored([...top(), onP7], { quotes: [{ pageId: "p1", quote: "Dough needs rest.", foundBy: [1, 2] }] });
    expect(run.extractOf("S1-1")).toEqual({ quote: IN_THE_PAGES_WORDS, example: true });
    expect(run.shownOf("S1-1")).toEqual({ quote: expect.stringContaining("Strong flour | 500 g"), example: true });
    expect(run.extractOf("S1-2")).toEqual({ quote: "Dough needs rest." });
    expect(run.shownOf("S1-2")).toEqual({ quote: "Dough needs rest." });
    const value = run.value as { pages: { page_id: string; url: string }[]; extracts: object[] };
    expect(value.pages.at(-1)).toMatchObject({ page_id: "p7", url: "https://p7.example/page" });
    expect(value.extracts).toEqual([{ label: "S1-1", page_id: "p7", quote: IN_THE_PAGES_WORDS, found_by: [1], example: true },
      { label: "S1-2", page_id: "p1", quote: "Dough needs rest.", found_by: [1, 2] }]);
  });

  it("a top page keeps its place, and is listed once", async () => {
    const pack = await packAfter(top({ p2: { text: RECIPE, examples: { 2: [COPY] } } }));
    expect(pack.pages.map((page) => page.pageId)).toEqual([...TOP]);
    expect(examplesIn(pack).map((extract) => extract.pageId)).toEqual(["p2"]);
  });

  it("the same passage found by two readers is one extract, and so is a part of it copied by a third", async () => {
    const run = await stored(top({ p1: { text: RECIPE, examples: { 1: [COPY], 2: ["Butter 180 g\nSalt 8 g"], 3: [RECIPE, COPY] } } }));
    // Reader 3 also copied the table with its bars: the longest is kept.
    expect(examplesIn(run.pack!)).toHaveLength(1);
    expect(examplesIn(run.pack!)[0]!.quote).toContain(IN_THE_PAGES_WORDS);
    const both = await stored(top({ p1: { text: RECIPE, examples: { 1: [COPY], 3: [COPY] } } }));
    expect((both.value as { extracts: { found_by: number[] }[] }).extracts.map((extract) => extract.found_by)).toEqual([[1, 3]]);
  });

  it("an example whose letters stand inside another's, with another amount, is another example: both are kept", async () => {
    const text = "Large: 1'500 g flour, 8 g salt.\nSmall: 500 g flour, 8 g salt.";
    const pack = await packAfter(top({ p1: { text, examples: { 1: ["1'500 g flour, 8 g salt.", "500 g flour, 8 g salt."] } } }));
    expect(examplesIn(pack).map((extract) => extract.quote)).toEqual(["1'500 g flour, 8 g salt.", "500 g flour, 8 g salt."]);
  });

  it("copies that only overlap, one with the heading and one with the closing words, are one example and take one of the three places", async () => {
    const text = `Dough of the house\n${RECIPE}\nRest it 12 hours.\nElse: ${recipeNo(1)}\nOr: ${recipeNo(2)}`;
    const run = await stored(top({ p1: { text, examples: { 1: [`Dough of the house\n${COPY}`, recipeNo(1)], 2: [`${COPY}\nRest it 12 hours.`], 3: [recipeNo(2)] } } }));
    const value = run.value as { extracts: { quote: string; found_by: number[] }[] };
    expect(value.extracts.map((extract) => [extract.quote, extract.found_by])).toEqual([[`Dough of the house\n${RECIPE}\nRest it 12 hours.`, [1, 2]],
      [recipeNo(1), [1]], [recipeNo(2), [3]]]);
    expect(lostIn(run.pack!)).toEqual([]);
  });

  it("two that overlap and are too long together: the longer is kept, whole, and the page says that it lost one", async () => {
    const [start, end] = [`Dough: ${"fold and rest\n".repeat(2_000)}`, `${"shape and wait\n".repeat(1_900)}Bake it.`];
    const middle = "Now weigh 500 g of flour.\n";
    const pack = await packAfter(top({ p1: { text: `${start}${middle}${end}`, examples: { 1: [`${start}${middle}`.trim()], 2: [`${middle}${end}`] } } }));
    expect(examplesIn(pack).map((extract) => extract.quote)).toEqual([`${middle}${end}`]);
    expect(lostIn(pack)).toEqual(["p1"]);
  });

  it("an ordinary extract that lies inside the example stays in the stored pack: what is shown decides whether it is needed (web-packs-legs)", async () => {
    const quotes: readonly Quote[] = [{ pageId: "p7", quote: "Butter | 180 g", foundBy: [1] }, { pageId: "p1", quote: "Butter | 180 g", foundBy: [1] },
      { pageId: "p7", quote: "80 g", foundBy: [1] }, { pageId: "p7", quote: "Before.", foundBy: [1] }];
    const run = await stored([...top(), onP7], { quotes });
    expect(run.pack!.extracts.map((extract) => [extract.pageId, extract.quote])).toEqual([["p7", IN_THE_PAGES_WORDS],
      ...quotes.map((quote) => [quote.pageId, quote.quote])]);
    expect(run.store.extracts.size).toBe(5);
  });

  it("read back from the store, a page is told apart as one that stands there for its example by the recorded picks, not by its rank", async () => {
    const run = await stored([...top({ p5: { text: RECIPE, examples: { 1: [COPY] } } }), onP7,
      { id: "p8", text: `${TOO_LONG}.`, examples: { 1: [TOO_LONG] } }], { quotes: [{ pageId: "p1", quote: "Dough needs rest.", foundBy: [1] }] });
    const packs = await readDebateWebPacks({ pool: {} as never, runId: RUN_ID, ports: () => run.store.prepare() });
    expect(packs!.packOf("b1")!.pages.map((page) => [page.pageId, page.forExample, page.exampleLost])).toEqual([["p1", undefined, undefined],
      ["p2", undefined, undefined], ["p3", undefined, undefined], ["p4", undefined, undefined], ["p5", undefined, undefined], ["p8", true, true], ["p7", true, undefined]]);
  });
});

describe("the limits: nothing is cut, and nothing goes in silence", () => {
  const four = [...top({ p2: { text: recipeNo(1), examples: { 1: [recipeNo(1)] } } }),
    { id: "p6", grade: 1 as const, text: recipeNo(2), examples: { 1: [recipeNo(2)] } }, { id: "p7", grade: 3 as const, text: recipeNo(3), examples: { 1: [recipeNo(3)] } },
    { id: "p8", grade: 2 as const, text: recipeNo(4), examples: { 1: [recipeNo(4)] } }];

  it("three a path, best page first; the page of the fourth joins with the mark and no extract", async () => {
    const pack = await packAfter(four);
    expect(EXAMPLE_LIMITS.perPath).toBe(3);
    expect(examplesIn(pack).map((extract) => extract.pageId)).toEqual(["p2", "p7", "p8"]);
    expect(lostIn(pack)).toEqual(["p6"]);
    expect(pack.pages.map((page) => [page.pageId, page.rank])).toEqual([...TOP.map((id, at) => [id, at + 1]), ["p7", 6], ["p8", 7], ["p6", 8]]);
    expect(pack.extracts.some((extract) => extract.pageId === "p6")).toBe(false);
  });

  it("one too long is not cut: its page joins with the mark and no extract", async () => {
    const pack = await packAfter([...top(), { id: "p7", text: `${TOO_LONG}.`, examples: { 1: [TOO_LONG] } }]);
    expect(Buffer.byteLength(TOO_LONG, "utf8")).toBeGreaterThan(EXAMPLE_LIMITS.maxBytes);
    expect(pack.pages.map((page) => page.pageId)).toEqual([...TOP, "p7"]);
    expect(lostIn(pack)).toEqual(["p7"]);
    expect(pack.extracts).toEqual([]);
  });

  it("a page with one example kept and one too long has both: the extract and the mark", async () => {
    const pack = await packAfter([...top(), { id: "p7", text: `${recipeNo(1)}\n${TOO_LONG}.`, examples: { 1: [recipeNo(1), TOO_LONG] } }]);
    expect(examplesIn(pack).map((extract) => extract.quote)).toEqual([recipeNo(1)]);
    expect(lostIn(pack)).toEqual(["p7"]);
  });

  it("one that is not on its page is logged by its code, with ids only, and shown nowhere; its page, which keeps no other, has the mark", async () => {
    const run = await stored([...top(), { ...onP7, examples: { 1: ["Strong flour 500 g\nButter 190 g\nSalt 8 g"] } }]);
    expect(run.pack!.pages.map((page) => page.pageId)).toEqual([...TOP, "p7"]);
    expect(run.pack!.extracts).toEqual([]);
    expect(lostIn(run.pack!)).toEqual(["p7"]);
    expect(run.logged).toEqual([{ event: "EXAMPLE_NOT_ON_PAGE", detail: { runId: RUN_ID, path: 0, pageId: "p7", readers: [1] } }]);
  });

  it("one whose words hold a sign that hides or turns text is logged by its own code, never as missing from its page, and shown nowhere; its page has the mark", async () => {
    for (const sign of ["\u202E", "\u{E0041}"]) {
      const text = `Butter 180 g, ${sign}salt 8 g.`;
      const run = await stored([...top(), { id: "p7", text, examples: { 1: [text], 2: [text] } }]);
      expect([run.pack!.extracts, lostIn(run.pack!)]).toEqual([[], ["p7"]]);
      expect(run.logged).toEqual([{ event: "EXAMPLE_HOLDS_HIDDEN_SIGN", detail: { runId: RUN_ID, path: 0, pageId: "p7", readers: [1, 2] } }]);
    }
  });

  it("a copy that could not be used beside one that is kept leaves no mark: the page's example was taken in whole", async () => {
    const bad = "Strong flour 500 g\nButter 190 g\nSalt 8 g";
    const hidden = "Or butter \u202E180 g.";
    const text = `${RECIPE}\n${hidden}`;
    for (const examples of [{ 1: [bad], 2: [COPY] }, { 1: [COPY, bad] }, { 1: [COPY], 3: [hidden] }]) {
      for (const page of [{ id: "p2", text, examples }, { id: "p7", text, examples }]) {
        const run = await stored([...top().filter((one) => one.id !== page.id), page]);
        expect(examplesIn(run.pack!).map((extract) => extract.pageId)).toEqual([page.id]);
        expect(lostIn(run.pack!)).toEqual([]);
        expect(run.logged).toHaveLength(1);
      }
    }
  });

  it("a copy that begins in the middle of a line, right behind a number, may be refused: its page then has the mark, never nothing", async () => {
    for (const [text, copy] of [["Serves 4 \u2013 500 g flour, 180 g butter, 8 g salt.", "500 g flour, 180 g butter, 8 g salt."],
      ["Panettone 2026 \u2013 500 g flour, 180 g butter.", "500 g flour, 180 g butter."], ["Flour W350 500 g, butter 180 g.", "500 g, butter 180 g."],
      ["Day 1 \u2013 8:00 mix, 12:00 bake.", "8:00 mix, 12:00 bake."]] as const) {
      const run = await stored([...top(), { id: "p7", text, examples: { 1: [copy] } }]);
      expect([lostIn(run.pack!), run.pack!.extracts], copy).toEqual([["p7"], []]);
      // The whole line is found.
      expect(examplesIn(await packAfter([...top(), { id: "p7", text, examples: { 1: [text] } }]))).toHaveLength(1);
    }
  });

  it("a page that joined and holds nothing but the mark goes without its note, which nobody would read", async () => {
    const pack = (await stored(four)).value as { pages: { page_id: string; note: string | null }[] };
    expect(pack.pages.map((page) => [page.page_id, page.note])).toEqual([...[...TOP, "p7", "p8"].map((id) => [id, `Note on ${id}.`]), ["p6", null]]);
  });

  it("a pack past its room says how many pages it holds, those of the examples too", async () => {
    const seal = (carrier: string, primaryKey: string, value: unknown): WebSealed => {
      const sealed = CIPHER.seal(carrier, primaryKey, value);
      return carrier === "identity.web_pack" ? { ...sealed, envelope: { ...sealed.envelope, pad: "x".repeat(WEB_STORED_ROW_ROOM.pack) } as never } : sealed;
    };
    const run = await stored(four, { seal });
    expect([run.pack, run.outcome.packId]).toEqual([null, null]);
    expect(run.logged.find((line) => line.event === "WEB_PACK_OVER_ROOM")!.detail).toEqual({ runId: RUN_ID, path: 0, pages: 8 });
  });

  it("without a top page the pack holds the examples' pages alone, and no pick is recorded", async () => {
    const run = await stored([onP7], { keptTop: [] });
    expect(run.pack!.pages.map((page) => [page.pageId, page.rank])).toEqual([["p7", 1]]);
    expect(run.pack!.extracts).toEqual([{ label: "S1-1", pageId: "p7", quote: IN_THE_PAGES_WORDS, example: true }]);
    expect([run.picks, run.store.writes]).toEqual([undefined, ["extract", "pack"]]);
  });

  it("examples are stored first, so the 64 extracts of a pack never leave one out", async () => {
    const quotes = Array.from({ length: 80 }, (_unused, at): Quote => ({ pageId: "p1", quote: `Fact number ${String(at)}.`, foundBy: [1] }));
    const pack = await packAfter([...top(), onP7], { quotes });
    expect(pack.extracts).toHaveLength(WEB_PACK_EXTRACTS_MAX);
    expect(pack.extracts[0]).toMatchObject({ label: "S1-1", pageId: "p7", example: true });
    expect(pack.extracts[1]).toEqual({ label: "S1-2", pageId: "p1", quote: "Fact number 0." });
  });

  it("one past its own row's room is left out with the mark, and the ordinary extract inside it stays", async () => {
    const seal = (carrier: string, primaryKey: string, value: unknown): WebSealed => {
      const sealed = CIPHER.seal(carrier, primaryKey, value);
      return carrier === "identity.web_extract" && (value as { example?: true }).example === true
        ? { ...sealed, envelope: { ...sealed.envelope, pad: "x".repeat(WEB_STORED_ROW_ROOM.extract) } as never } : sealed;
    };
    const run = await stored([...top(), onP7], { seal, quotes: [{ pageId: "p7", quote: "Butter | 180 g", foundBy: [1] }] });
    expect(run.pack!.extracts).toEqual([{ label: "S1-1", pageId: "p7", quote: "Butter | 180 g" }]);
    expect(lostIn(run.pack!)).toEqual(["p7"]);
    expect(run.logged.map((line) => line.event)).toEqual(["WEB_STORED_ROOM_CUT"]);
    expect(run.logged[0]!.detail).toMatchObject({ quotes: 1 });
  });

  it("one the pack itself has no room for leaves the mark, and is not written as a row either", async () => {
    // The key in this test makes a pack's row grow by 100 KB per quote, so the third example is past 256 KiB.
    const seal = (carrier: string, primaryKey: string, value: unknown): WebSealed => {
      const sealed = CIPHER.seal(carrier, primaryKey, value);
      return carrier === "identity.web_pack"
        ? { ...sealed, envelope: { ...sealed.envelope, pad: "x".repeat(100_000 * (value as { extracts: unknown[] }).extracts.length) } as never } : sealed;
    };
    const run = await stored(four, { seal });
    expect(examplesIn(run.pack!).map((extract) => extract.pageId)).toEqual(["p2", "p7"]);
    expect(lostIn(run.pack!)).toEqual(["p8", "p6"]);
    expect(run.store.extracts.size).toBe(2);
  });

  it("three examples of the full size fit their rows and the pack's room, whole", async () => {
    const long = (n: number) => `Dough ${String(n)}: ${"fold and rest\n".repeat(2_850)}done`;
    const run = await stored([...top(), ...[1, 2, 3].map((n): Page => ({ id: `x${String(n)}`, text: long(n), examples: { 1: [long(n)] } }))]);
    expect(Buffer.byteLength(long(1), "utf8")).toBeGreaterThan(39_900);
    expect(examplesIn(run.pack!).map((extract) => extract.quote)).toEqual([long(1), long(2), long(3)]);
    expect(lostIn(run.pack!)).toEqual([]);
    expect(webStoredRowBytes([...run.store.packs.values()][0]!.pack as WebSealed)).toBeLessThanOrEqual(WEB_STORED_ROW_ROOM.pack);
  });
});

describe("what does not change", () => {
  const quotes: readonly Quote[] = [{ pageId: "p1", quote: "Dough needs rest.", foundBy: [1, 2] }, { pageId: "p2", quote: "Butter goes in last.", foundBy: [3] }];

  it("a path whose readers marked no example stores today's rows, byte for byte", async () => {
    const run = await stored(top(), { quotes });
    const without = await stored(top(), { quotes, withoutExamples: true });
    const today = { path_ref: "b1", pages: TOP.map((id, at) => ({ page_id: id, rank: at + 1, title: `Title of ${id}`, site: `${id}.example`,
      url: `https://${id}.example/page`, date: null, read_depth: "whole", note: `Note on ${id}.` })),
    extracts: [{ label: "S1-1", page_id: "p1", quote: "Dough needs rest.", found_by: [1, 2] }, { label: "S1-2", page_id: "p2", quote: "Butter goes in last.", found_by: [3] }],
    leads: ["Look at old recipes."] };
    for (const one of [run, without]) {
      expect(JSON.stringify(one.value)).toBe(JSON.stringify(today));
      expect(JSON.stringify([one.extractOf("S1-1"), one.shownOf("S1-1")])).toBe(JSON.stringify([{ quote: "Dough needs rest." }, { quote: "Dough needs rest." }]));
      expect(one.picks).toEqual([...TOP]);
      expect(one.logged).toEqual([]);
    }
  });

  it("a carried example keeps the label it was stored under", async () => {
    const run = await stored([], { quotes: [{ pageId: "p1", quote: "Dough needs rest.", foundBy: [1], label: "S1-1" }],
      examples: [{ pageId: "p7", examples: [{ quote: IN_THE_PAGES_WORDS, foundBy: [1], label: "S1-4" }], lost: false }] });
    expect(run.pack!.extracts.map((extract) => [extract.label, extract.example])).toEqual([["S1-4", true], ["S1-1", undefined]]);
    expect(run.pack!.pages.map((page) => page.pageId)).toEqual([...TOP, "p7"]);
  });
});
