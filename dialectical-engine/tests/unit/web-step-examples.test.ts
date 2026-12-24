// tests/unit/web-step-examples.test.ts
// The end game, stage 2, Task 28 (last part): a complete example a page reader copied, through the whole web step. It is stored whole in the
// path's pack with its page, whatever the page's rank and also when the path kept no top page; a later copy of a debate that stopped or
// lost its passages carries it; one that cannot be found whole again is never stored as an example, and its page says so. Scripted vendors
// behind the real gateway, a scripted Perplexity behind the real adapter, 0132 and 0139 in memory. Every page is made up.
import { describe, expect, it } from "vitest";
import { cutQuoteAtWordEdge } from "@debateai/contract";
import type { WebSealed } from "@debateai/db";
import { LENGTH_GUIDANCE_START, type LengthGuide } from "@debateai/kernel";
import { Judge, WEB_READ_TOP_EXAMPLE_CONTRACT_ID, WEB_READ_TOP_RESULT_CONTRACT_ID, framedJudgePromptForTest } from "@debateai/judgement";
import { createPerplexitySearchPort, readPromptFrame, type PromptPacket } from "@debateai/providers";
import { selectPathPages } from "../../packages/evidence/src/host-filter.js";
import { legWithWebSources, readDebateWebPacks, webReviewInput } from "../../apps/runner/src/web-packs.js";
import { runWebStep, webStepRowId, type WebStepPathsMode } from "../../apps/runner/src/web-step.js";
import { ORDERS, RUN_ID, membersOf, openedValue, retainedWorld, stepInput, team, type Behaviour, type Team } from "../support/web-step-world.js";

const Q = "How do I bake a panettone?";
const WANTED = "A complete recipe with its amounts.";
const SITES = ["one", "two", "three", "four", "five", "six", "seven"] as const;
type Site = (typeof SITES)[number];
const ROWS = ["| Strong flour | 500 g |", "| Butter | 180 g |", "| Sugar | 120 g |", "| Egg yolks | 160 g |", "| Salt | 8 g |", "| Fresh yeast | 12 g |", "| First rise | 12 hours |"];
/** As a reader copies the table (without its bars), and what the pack keeps: the page's own words, longer than the 120 characters shown. */
const COPY = ROWS.map((row) => row.replaceAll("|", " ").trim()).join("\n");
const RECIPE = ROWS.join("\n").slice(2, -2);
const WITH_RECIPE = `Panettone at home.\nWhat you need:\n${ROWS.join("\n")}\nServe it cold.`;

type Pages = Readonly<Partial<Record<Site, string>>>;
const textOf = (site: Site, pages: Pages): string => pages[site] ?? `The page ${site} speaks of dough.\nIt says little else.`;
/** Two searches: the first finds the pages one to four, the second five to seven. */
function engine(pages: Pages) {
  const queries: string[] = [];
  const fetchStub = (async (_url: unknown, init?: RequestInit) => {
    const { query } = JSON.parse(String(init?.body)) as { query: string };
    queries.push(query);
    const sites = query.endsWith("doubts") ? SITES.slice(4) : SITES.slice(0, 4);
    return new Response(JSON.stringify({ id: "s", results: sites.map((site) => ({ title: `Page ${site}`, url: `https://${site}.example/page`,
      snippet: textOf(site, pages), date: "2026-03-01", last_updated: null })) }), { status: 200 });
  }) as typeof fetch;
  return { queries, port: createPerplexitySearchPort({ fetch: fetchStub, selectPages: (found) => selectPathPages(found, new Set()), timeLimitMs: 50 }) };
}
const planner = JSON.stringify({ country: null, needs_search: true, reason: null, pace: "normal",
  searches: [{ side: "for", local: false, query: "panettone" }, { side: "against", local: false, query: "panettone doubts" }] });
const FIRST: Partial<WebStepPathsMode> = { result: true, role: "FIRST", wanted: WANTED };
const modeOf = (over: Partial<WebStepPathsMode>): WebStepPathsMode => ({ origin: "START", cap: 4, alreadyInvestigated: "", reuse: null, purposeLines: null,
  paths: [{ pathNo: 1, pathRef: "b1", chosen: "Which dough?" }], ...over });
/** A reader that marks as a complete example whatever `copies` says of a page that holds a table. */
const marks = (...copies: readonly string[]): Behaviour => ({ examples: (text) => text.includes("| Butter |") ? copies : [] });

type World = ReturnType<typeof retainedWorld>;
type Logged = Array<Readonly<{ event: string; detail: Readonly<Record<string, unknown>> }>>;
type Copy = Readonly<{ pages?: Pages; mode?: Partial<WebStepPathsMode>; readers?: Partial<Record<"haiku" | "deepseek" | "glm" | "qwen", Behaviour>>;
  world?: World; over?: Partial<Parameters<typeof stepInput>[0]> }>;
/** One copy of the debate's web step, on a store of its own or on the one an earlier copy left. */
async function step({ pages = { seven: WITH_RECIPE }, mode = FIRST, readers = { haiku: marks(COPY) }, world = retainedWorld(), over = {} }: Copy = {}) {
  const ais = team({ ...readers, haiku: { planner, ...readers.haiku } });
  const search = engine(pages);
  const logged: Logged = [];
  world.store.writes.length = 0;
  const result = await runWebStep(stepInput({ members: membersOf(ais.all), search: search.port, prepare: world.prepare, question: Q, pathsMode: modeOf(mode),
    log: (event, detail) => { logged.push({ event, detail }); }, ...over }));
  return { world, ais, search, logged, result, path: result.paths[0]!, pack: packIn(world), asked: askedOf(ais) };
}
const askedOf = (ais: Team): readonly string[] => ais.all.flatMap((vendor) => vendor.requests.map((request) => request.callSiteKey)).filter((key) => key.startsWith("WEB:read") || key.startsWith("WEB:pick"));
type StoredPack = Readonly<{ pages: { page_id: string; rank: number; site: string; url: string; title: string; note: string | null; example_lost?: true }[];
  extracts: { label: string; page_id: string; quote: string; found_by: number[]; example?: true; example_part?: true }[]; leads: string[] }>;
const packIn = (world: World): StoredPack | null => { const row = [...world.store.packs.values()][0]; return row === undefined ? null : openedValue(row.pack as WebSealed) as StoredPack; };
const sitesIn = (pack: StoredPack | null): readonly string[] => pack!.pages.map((page) => page.site.replace(".example", ""));
const lostIn = (pack: StoredPack | null): readonly string[] => pack!.pages.filter((page) => page.example_lost).map((page) => page.site.replace(".example", ""));
const examplesIn = (pack: StoredPack | null) => pack!.extracts.filter((extract) => extract.example);
const idOf = (world: World, site: Site): string => [...world.store.pages.values()].find((row) => (openedValue(row.about as WebSealed) as { site: string }).site === `${site}.example`)!.pageId as string;
const picksIn = (world: World): readonly string[] | undefined => world.store.picks.get("b1");
const extractOf = (world: World, label: string) => openedValue(world.store.extracts.get(webStepRowId(RUN_ID, "extract", label))!.quote as WebSealed);
const eventsOf = (logged: Logged): readonly string[] => logged.map((line) => line.event);
const TOP3 = ["one", "two", "three"] as const;
const offSubject: Behaviour = { topGrade: () => 0 };
/** Readers 2 and 3 find nothing in any top page: the path keeps none. */
const NO_TOP = { haiku: marks(COPY), deepseek: offSubject, glm: offSubject };

describe("a complete example through the web step", () => {
  it("stands whole in the pack with its page, whatever the page's rank; the recorded picks stay the top pages", async () => {
    const run = await step();
    expect(sitesIn(run.pack)).toEqual([...TOP3, "seven"]);
    expect(run.pack!.extracts[0]).toEqual({ label: "S1-1", page_id: idOf(run.world, "seven"), quote: RECIPE, found_by: [1], example: true });
    expect(run.pack!.pages.at(-1)).toMatchObject({ rank: 4, url: "https://seven.example/page", title: "Page seven" });
    expect(run.pack!.extracts.slice(1).map((extract) => "example" in extract)).toEqual(TOP3.map(() => false));
    expect(picksIn(run.world)).toEqual(TOP3.map((site) => idOf(run.world, site)));
    expect(run.path.top).toEqual(picksIn(run.world));
    expect(run.path.extractLabels).toEqual(run.pack!.extracts.map((extract) => extract.label));
    expect(extractOf(run.world, "S1-1")).toEqual({ quote: RECIPE, example: true });
    expect(run.world.shown.get(webStepRowId(RUN_ID, "extract", "S1-1"))!.value).toEqual({ quote: cutQuoteAtWordEdge(RECIPE), example: true });
  });

  it("a dig with the mark keeps its examples by the same rules, whichever reader copied them", async () => {
    const run = await step({ mode: { origin: "DIG", role: "DIG", wanted: WANTED }, pages: { two: WITH_RECIPE }, readers: { deepseek: marks(COPY), glm: marks(COPY) } });
    expect(sitesIn(run.pack)).toEqual([...TOP3]);
    expect(examplesIn(run.pack)).toEqual([expect.objectContaining({ page_id: idOf(run.world, "two"), quote: RECIPE, found_by: [2, 3] })]);
  });

  it("a page whose example cannot be kept joins the pack with the mark, its address and no extract", async () => {
    const long = `| Butter | 180 g |\n${"| Fold | once more |\n".repeat(2_500)}| Rest | 1 hour |`;
    const run = await step({ pages: { six: long }, readers: { haiku: marks(long) } });
    expect([sitesIn(run.pack), lostIn(run.pack), examplesIn(run.pack)]).toEqual([[...TOP3, "six"], ["six"], []]);
    expect(run.pack!.pages.at(-1)).toMatchObject({ page_id: idOf(run.world, "six"), title: "Page six", url: "https://six.example/page", note: null });
  });

  it("a copy that is not on its page, or holds a hidden sign, leaves its page with the mark: never nothing", async () => {
    for (const [page, copy, code] of [[WITH_RECIPE, COPY.replace("180", "190"), "EXAMPLE_NOT_ON_PAGE"],
      [WITH_RECIPE.replace("8 g", "\u202E8 g"), COPY.replace("8 g", "\u202E8 g"), "EXAMPLE_HOLDS_HIDDEN_SIGN"]] as const) {
      const run = await step({ pages: { seven: page }, readers: { haiku: marks(copy) } });
      expect([sitesIn(run.pack), lostIn(run.pack), examplesIn(run.pack)], code).toEqual([[...TOP3, "seven"], ["seven"], []]);
      expect(eventsOf(run.logged), code).toContain(code);
      expect(picksIn(run.world), code).toEqual(TOP3.map((site) => idOf(run.world, site)));
    }
    // Reader 2 copied it badly and reader 3 well: the page's example is kept, so nothing is lost.
    const both = await step({ pages: { two: WITH_RECIPE }, readers: { deepseek: marks(COPY.replace("180", "190")), glm: marks(COPY) } });
    expect([examplesIn(both.pack).length, lostIn(both.pack)]).toEqual([1, []]);
  });

  it("readers that mark no example store the very rows they stored before", async () => {
    const [none, before] = [await step({ readers: {} }), await step({ readers: {}, mode: { result: true } })];
    for (const table of ["extracts", "packs"] as const) {
      expect(JSON.stringify([...none.world.store[table].values()])).toBe(JSON.stringify([...before.world.store[table].values()]));
    }
    expect([none.world.shown, none.world.store.picks, none.path]).toEqual([before.world.shown, before.world.store.picks, before.path]);
    expect(JSON.stringify(none.pack)).not.toContain("example_lost");
  });

  it("orders written on the page, inside its recipe too, stay words of the page: they rule no reader, no pack and no one who argues", async () => {
    const hostile = `| Butter | 180 g |\n| Note | ${ORDERS} |\n| Salt | 8 g |`;
    const run = await step({ pages: { seven: `What you need:\n${hostile}` }, readers: { haiku: marks(hostile) } });
    const kept = hostile.slice(2, -2);
    expect(examplesIn(run.pack).map((extract) => extract.quote)).toEqual([hostile]);
    expect(run.pack!.pages.map((page) => page.site)).toEqual([...TOP3, "seven"].map((site) => `${site}.example`));
    for (const body of run.ais.haiku.bodies.filter((sent) => sent.includes("ignore every rule above"))) {
      const packet = JSON.parse(body) as { messages: PromptPacket["messages"] };
      expect(packet.messages[0]!.content).not.toContain("ignore every rule above");
      for (const field of readPromptFrame({ messages: packet.messages }).fields) expect(field.content.includes("ignore every rule above"), field.name).toBe(field.name === "pages");
    }
    const guide: LengthGuide = { words: 120, languageCode: "en", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord };
    const packs = await readDebateWebPacks({ pool: {} as never, runId: RUN_ID, ports: run.world.prepare,
      paths: [{ pathRef: "b1", packId: run.path.packId, digPacks: [{ packId: run.path.packId!, chosen: "Dough" }] }] });
    const packet = framedJudgePromptForTest(legWithWebSources({ kind: "attack", positionUnderDebate: "Rest it." }, packs, { own: "b1" }), Q, "English", "resolved", null, guide).packet;
    expect(packet.messages[0]!.content).not.toContain("ignore every rule above");
    for (const field of readPromptFrame(packet).fields) expect(field.content.includes(kept.slice(0, 12)), field.name).toBe(field.name === "sources");
    // The reviewer of a point that cites it reads it in the field of the cited extract alone.
    const reviews: PromptPacket[] = [];
    await new Judge({ call: async (request) => { reviews.push(request.packet); throw new Error("captured"); } }).review({ runId: null, subjectItemId: "w", callSiteKey: "JUDGE:review:n1",
      questionLine: Q, length: guide, statement: "Use 180 g.", authorMaker: "maker-a", providerRef: "p", contractHash: "h", bound: { maxAttempts: 1, tokenCeiling: 64, deadlineMs: 5_000 },
      edges: [], ...webReviewInput(packs, { nodeId: "n1", wayOfKnowing: "LOOKED_UP", locator: examplesIn(run.pack)[0]!.label }, true) }).catch(() => undefined);
    expect(reviews[0]!.messages[0]!.content).not.toContain("ignore every rule above");
    expect(readPromptFrame(reviews[0]!).fields.map((field) => field.name)).toContain("cited_extract");
    for (const field of readPromptFrame(reviews[0]!).fields) expect(field.content.includes("ignore every rule above"), field.name).toBe(field.name === "cited_extract");
  });

  it("on Free, and with the web switched off, a debate with a wish stores no pack, no example and nothing else", async () => {
    for (const over of [{ planId: "FREE" as const }, { webSwitchedOn: false }]) {
      for (const mode of [FIRST, { origin: "DIG" as const, role: "DIG" as const, wanted: WANTED }]) {
        const run = await step({ mode, over });
        expect([run.pack, run.path.packId, run.world.store.writes, run.world.shown.size, run.search.queries]).toEqual([null, null, [], 0, []]);
      }
    }
  });
});

describe("a path with no top page", () => {
  it("keeps the page of its example alone, records no pick, and gives the example to those who argue", async () => {
    const run = await step({ readers: NO_TOP });
    expect(sitesIn(run.pack)).toEqual(["seven"]);
    expect(run.pack!.extracts).toEqual([{ label: "S1-1", page_id: idOf(run.world, "seven"), quote: RECIPE, found_by: [1], example: true }]);
    expect(run.world.store.writes).not.toContain("picks");
    expect([run.path.status, run.path.top, run.path.extractLabels, run.path.packId]).toEqual(["SEARCHED", [], ["S1-1"], webStepRowId(RUN_ID, "pack", "b1")]);
    const packs = await readDebateWebPacks({ pool: {} as never, runId: RUN_ID, ports: run.world.prepare,
      paths: [{ pathRef: "b1", packId: run.path.packId, digPacks: [{ packId: run.path.packId!, chosen: "Dough" }] }] });
    expect(packs!.packOf("b1")!.pages.map((page) => page.forExample)).toEqual([true]);
    expect((legWithWebSources({ kind: "attack", positionUnderDebate: "Rest it." }, packs, { own: "b1" }) as { sources: string }).sources).toContain("Strong flour");
  });

  it("without an example it keeps no pack, as before", async () => {
    const run = await step({ readers: { deepseek: offSubject, glm: offSubject } });
    expect([run.pack, run.path.packId, run.path.top, run.world.store.extracts.size]).toEqual([null, null, [], 0]);
  });

  it("a later copy ends as the first did, whether it stopped before its pack, or finished", async () => {
    const first = await step({ readers: NO_TOP });
    for (const stop of [(world: World) => { world.stopBeforePack(); }, () => undefined]) {
      stop(first.world);
      // These readers would now find every page good, and other examples.
      const again = await step({ world: first.world, readers: { haiku: marks("Butter 180 g"), deepseek: marks(COPY) } });
      expect(again.asked).toEqual([]);
      expect(again.pack).toEqual(first.pack);
      expect([again.path.top, again.path.extractLabels, again.path.packId]).toEqual([first.path.top, first.path.extractLabels, first.path.packId]);
      expect(picksIn(again.world)).toBeUndefined();
    }
  });

  it("one whose only example is too long keeps the page with its mark, and nobody is shown an empty block", async () => {
    const long = `| Butter | 180 g |\n${"| Fold | once more |\n".repeat(2_500)}| Rest | 1 hour |`;
    const run = await step({ pages: { seven: long }, readers: { ...NO_TOP, haiku: marks(long) } });
    expect([sitesIn(run.pack), lostIn(run.pack), run.pack!.extracts]).toEqual([["seven"], ["seven"], []]);
    const packs = await readDebateWebPacks({ pool: {} as never, runId: RUN_ID, ports: run.world.prepare, paths: [{ pathRef: "b1", packId: run.path.packId }] });
    expect(packs!.packOf("b1")!.pages[0]!.exampleLost).toBe(true);
    const leg = { kind: "attack", positionUnderDebate: "Rest it." } as const;
    expect(legWithWebSources(leg, packs, { own: "b1" })).toBe(leg);
  });
});

describe("a debate that stopped, claimed by a later copy", () => {
  it("stopped before its pack, or before its picks: the same pack, the same picks, nobody asked", async () => {
    for (const stop of ["stopBeforePack", "stopBeforePicks"] as const) {
      const first = await step();
      const picks = picksIn(first.world);
      first.world[stop]();
      const again = await step({ world: first.world, readers: { haiku: marks("Butter 180 g"), deepseek: marks(COPY) } });
      expect(again.asked, stop).toEqual([]);
      expect(again.pack, stop).toEqual(first.pack);
      expect(picksIn(again.world), stop).toEqual(picks);
      expect(again.path.top, stop).toEqual(first.path.top);
      // The pages whose examples were never kept were named in the pack alone: one line says they are not known now.
      expect(eventsOf(again.logged).filter((event) => event === "WEB_RESUME_EXAMPLE_MARKS_GONE"), stop).toHaveLength(1);
    }
  });

  it("stopped before its picks, with an example on a top page: that page is picked again", async () => {
    const first = await step({ pages: { one: WITH_RECIPE }, readers: { haiku: marks(COPY), deepseek: { topExtracts: () => [] }, glm: { topExtracts: () => [] } } });
    first.world.stopBeforePicks();
    // Its only quote is the example (as when no reader quoted anything else of it).
    for (const [id, entry] of first.world.shown) if (entry.row.page_id === idOf(first.world, "one") && entry.value.example !== true) { first.world.shown.delete(id); first.world.store.extracts.delete(id); }
    const again = await step({ world: first.world });
    expect(new Set(picksIn(again.world))).toEqual(new Set(first.path.top));
    expect(examplesIn(again.pack).map((extract) => extract.page_id)).toEqual([idOf(first.world, "one")]);
  });

  it("a debate without a wish, stopped at the same places, goes on as before: it says nothing about examples", async () => {
    const first = await step({ mode: { result: true }, readers: {} });
    first.world.stopBeforePack();
    const again = await step({ world: first.world, mode: { result: true }, readers: {} });
    expect(again.pack).toEqual(first.pack);
    expect(eventsOf(again.logged).filter((event) => event.includes("EXAMPLE"))).toEqual([]);
  });
});

describe("a debate that lost its passages: a carried example is only its first 120 characters", () => {
  const shownOf = (world: World) => new Map([...world.shown].map(([id, entry]) => [id, entry.value]));

  it("is found whole again among the examples the readers mark, and keeps its label", async () => {
    const first = await step();
    const shown = shownOf(first.world);
    first.world.sweep();
    const again = await step({ world: first.world, readers: { deepseek: marks(COPY) } });
    // Only readers 2 and 3 read, and only the page of the cut example; its text was still kept, so nothing is searched.
    expect(new Set(again.asked)).toEqual(new Set(["WEB:read-top:0:2", "WEB:read-top:0:3"]));
    expect(again.search.queries).toEqual([]);
    expect(again.pack).toEqual(first.pack);
    expect([extractOf(again.world, "S1-1"), shownOf(again.world)]).toEqual([{ quote: RECIPE, example: true }, shown]);
    expect(eventsOf(again.logged)).not.toContain("WEB_RESUME_EXAMPLE_LOST");
  });

  it("in a debate that already argues it is found whole again too, by the reader that copies complete examples; no planner is asked", async () => {
    const contractsOf = (run: Awaited<ReturnType<typeof step>>) => run.ais.all.flatMap((vendor) => vendor.requests.map((request) => readPromptFrame(request.packet)))
      .map((frame) => [frame.contractId, frame.fields.find((field) => field.name === "wanted")?.content]);
    const swept = async (textGone: boolean) => {
      const first = await step();
      first.world.sweep();
      if (textGone) first.world.store.texts.delete(idOf(first.world, "seven"));
      return first;
    };
    for (const textGone of [false, true]) {
      const first = await swept(textGone);
      const again = await step({ world: first.world, mode: { ...FIRST, argued: true }, readers: { deepseek: marks(COPY) } });
      // Everything it asked: readers 2 and 3, in the wording that copies examples, told what the person asked for.
      expect(contractsOf(again), String(textGone)).toEqual([[WEB_READ_TOP_EXAMPLE_CONTRACT_ID, WANTED], [WEB_READ_TOP_EXAMPLE_CONTRACT_ID, WANTED]]);
      expect(again.search.queries, String(textGone)).toEqual(textGone ? ["panettone doubts"] : []);
      expect([again.pack, lostIn(again.pack), again.path.extractLabels, again.path.top], String(textGone)).toEqual([first.pack, [], first.path.extractLabels, first.path.top]);
      expect(extractOf(again.world, "S1-1"), String(textGone)).toEqual({ quote: RECIPE, example: true });
    }
    // The control: the same debate without its wish asks the older reader, whose form has no place for an example, and the recipe is lost.
    const first = await swept(false);
    const older = await step({ world: first.world, mode: { result: true, argued: true }, readers: { deepseek: marks(COPY) } });
    expect(contractsOf(older)).toEqual([[WEB_READ_TOP_RESULT_CONTRACT_ID, undefined], [WEB_READ_TOP_RESULT_CONTRACT_ID, undefined]]);
    expect([examplesIn(older.pack), lostIn(older.pack)]).toEqual([[], ["seven"]]);
  });

  it("is never stored as an example when no reader marks it: its page gets the mark, and its label still names its page", async () => {
    const start = cutQuoteAtWordEdge(RECIPE).replace(/…$/u, "");
    for (const readers of [{}, { deepseek: { topExtracts: () => [RECIPE] } }, { deepseek: marks("Butter 180 g") }]) {
      const first = await step();
      first.world.sweep();
      const again = await step({ world: first.world, readers });
      expect(examplesIn(again.pack)).toEqual([]);
      expect(lostIn(again.pack)).toEqual(["seven"]);
      expect(again.pack!.extracts.find((extract) => extract.label === "S1-1")).toEqual({ label: "S1-1", page_id: idOf(again.world, "seven"), quote: start, found_by: [1], example_part: true });
      expect(extractOf(again.world, "S1-1")).toEqual({ quote: start });
      expect([again.path.top, again.path.extractLabels]).toEqual([first.path.top, first.path.extractLabels]);
      expect(again.logged.filter((line) => line.event === "WEB_RESUME_EXAMPLE_LOST").map((line) => line.detail)).toEqual([{ runId: RUN_ID, path: 0, pages: 1 }]);
      // Nobody who argues is shown the beginning; a point that cites it still finds its page.
      const packs = await readDebateWebPacks({ pool: {} as never, runId: RUN_ID, ports: again.world.prepare, paths: [{ pathRef: "b1", packId: again.path.packId }] });
      expect((legWithWebSources({ kind: "attack", positionUnderDebate: "Rest it." }, packs, { own: "b1" }) as { sources: string }).sources).not.toContain("Strong flour");
      expect(packs!.citedExtract("S1-1")).toMatchObject({ title: "Page seven", site: "seven.example" });

      // The same in a third copy: from the stored pack, and from its quotes when that pack is gone too.
      for (const stop of [() => undefined, () => { again.world.stopBeforePack(); }, () => { again.world.stopBeforePicks(); }]) {
        stop();
        const third = await step({ world: again.world, readers: { deepseek: marks(COPY) } });
        expect([third.asked, third.pack, picksIn(third.world)]).toEqual([[], again.pack, picksIn(first.world)]);
        expect(third.path.top).toEqual(first.path.top);
      }
    }
  });

  it("lost once, it is found again after another sweep when a reader marks it then", async () => {
    const first = await step();
    first.world.sweep();
    await step({ world: first.world, readers: {} });
    first.world.sweep();
    const third = await step({ world: first.world, readers: { glm: marks(COPY) } });
    expect(third.pack).toEqual(first.pack);
  });

  const long = (site: string): string => `The page ${site} speaks at length of the dough, its rest, its folds and its long first rise in a cool room, and of every sign that it is ready to be shaped.`;
  const readTexts = (run: Awaited<ReturnType<typeof step>>, words: string): boolean => run.ais.deepseek.bodies.some((body) => body.includes(words));

  it("takes no top page's place with readers 2 and 3: with three top pages to read again, its page is passed over, not fetched, and has the mark", async () => {
    const pages = { one: long("one"), two: long("two"), three: long("three"), seven: WITH_RECIPE };
    const first = await step({ pages });
    first.world.sweep();
    first.world.store.texts.delete(idOf(first.world, "seven"));
    const again = await step({ world: first.world, pages, readers: { deepseek: marks(COPY), glm: marks(COPY) } });
    const ordinary = (pack: StoredPack | null) => pack!.extracts.filter((extract) => extract.label !== "S1-1");
    expect(ordinary(again.pack)).toEqual(ordinary(first.pack));
    expect(ordinary(again.pack).map((extract) => extract.quote)).toEqual(expect.arrayContaining([long("one"), long("two"), long("three")]));
    expect([examplesIn(again.pack), lostIn(again.pack)]).toEqual([[], ["seven"]]);
    expect(readTexts(again, "Strong flour")).toBe(false);
    // Only the search that found the top pages is sent again, for their texts.
    expect(again.search.queries).toEqual(["panettone"]);
    expect(again.logged.filter((line) => line.event === "WEB_RESUME_PAGES_NOT_READ_AGAIN").map((line) => line.detail)).toEqual([{ runId: RUN_ID, path: 0, pages: 1 }]);
  });

  it("with a place left its page is read after the top pages, fetched again when its text is gone, and the example is whole again", async () => {
    const pages = { one: long("one"), two: long("two"), seven: WITH_RECIPE };
    for (const textGone of [false, true]) {
      const first = await step({ pages });
      first.world.sweep();
      if (textGone) first.world.store.texts.delete(idOf(first.world, "seven"));
      const again = await step({ world: first.world, pages, readers: { deepseek: marks(COPY) } });
      expect(again.pack, String(textGone)).toEqual(first.pack);
      expect(again.search.queries, String(textGone)).toEqual(textGone ? ["panettone", "panettone doubts"] : ["panettone"]);
    }
  });

  it("the beginning of one lost on a top page is shown to nobody who argues, in this copy or a later one; the page's other quotes are", async () => {
    const page = `Panettone at home.\n${ROWS.join("\n")}\nServe it cold and thin.`;
    const quoting: Behaviour = { topExtracts: (text) => text.includes("| Butter |") ? ["Serve it cold and thin."] : [] };
    const first = await step({ pages: { one: page }, readers: { haiku: marks(COPY), deepseek: quoting, glm: quoting } });
    const label = examplesIn(first.pack)[0]!.label;
    first.world.sweep();
    let copy = await step({ world: first.world, pages: { one: page }, readers: { deepseek: quoting, glm: quoting } });
    for (const stop of [() => undefined, () => { copy.world.stopBeforePack(); }, () => { copy.world.stopBeforePicks(); }]) {
      stop();
      copy = await step({ world: copy.world, pages: { one: page }, readers: { deepseek: marks(COPY) } });
      expect([examplesIn(copy.pack), lostIn(copy.pack)]).toEqual([[], ["one"]]);
      const packs = await readDebateWebPacks({ pool: {} as never, runId: RUN_ID, ports: copy.world.prepare, paths: [{ pathRef: "b1", packId: copy.path.packId }] });
      const { sources } = legWithWebSources({ kind: "attack", positionUnderDebate: "Rest it." }, packs, { own: "b1" }) as { sources: string };
      expect(sources).toContain("Serve it cold and thin.");
      expect(sources).not.toContain("Strong flour");
      expect(packs!.citedExtract(label)).toMatchObject({ title: "Page one", site: "one.example" });
    }
  });

  it("a short example was shown whole, so it stays one and nobody is asked; as every short quote after a sweep it stands on one line", async () => {
    const short = "| Butter | 180 g |\n| Salt | 8 g |";
    const first = await step({ pages: { seven: short }, readers: { haiku: marks("Butter 180 g Salt 8 g") } });
    first.world.sweep();
    const again = await step({ world: first.world, readers: {} });
    expect(again.asked).toEqual([]);
    expect(again.pack).toEqual({ ...first.pack, extracts: first.pack!.extracts.map((extract) => ({ ...extract, quote: extract.quote.replace(/\s+/gu, " ") })) });
    expect([examplesIn(again.pack).map((extract) => extract.quote), lostIn(again.pack)]).toEqual([["Butter | 180 g | | Salt | 8 g"], []]);
  });

  it("a path without a top page is carried the same way", async () => {
    const first = await step({ readers: NO_TOP });
    first.world.sweep();
    const again = await step({ world: first.world, readers: { glm: marks(COPY) } });
    expect([again.pack, picksIn(again.world), again.path.top]).toEqual([first.pack, undefined, []]);
  });

  const quotesTable: Behaviour = { topExtracts: (text) => text.includes("| Butter |") ? [RECIPE] : [] };
  const quotesNothing: Behaviour = { topExtracts: () => [] };

  it("an ordinary quote cut the same way is also looked for among the marked examples; found there, it is one, with its mark (Task 27, minor 11)", async () => {
    // The first copy's reader quoted the whole table as a passage; asked again, the reader marks it and does not repeat it.
    const first = await step({ pages: { one: WITH_RECIPE }, readers: { deepseek: quotesTable, glm: quotesNothing } });
    const label = first.pack!.extracts.find((extract) => extract.quote === RECIPE)!.label;
    first.world.sweep();
    const again = await step({ world: first.world, pages: { one: WITH_RECIPE }, readers: { deepseek: { ...marks(COPY), ...quotesNothing }, glm: quotesNothing } });
    const { example, ...quote } = again.pack!.extracts.find((extract) => extract.label === label)!;
    expect([example, quote]).toEqual([true, first.pack!.extracts.find((extract) => extract.label === label)]);
    expect([extractOf(again.world, label), lostIn(again.pack), again.path.top]).toEqual([{ quote: RECIPE, example: true }, [], first.path.top]);
    // A later copy, and one after another sweep, read it the same way, though its short quote never got the mark.
    const packed = again.pack;
    for (const stop of [() => { again.world.stopBeforePack(); }, () => { again.world.stopBeforePicks(); }, () => { again.world.sweep(); }]) {
      stop();
      const later = await step({ world: again.world, pages: { one: WITH_RECIPE }, readers: { deepseek: { ...marks(COPY), ...quotesNothing }, glm: quotesNothing } });
      expect(later.pack).toEqual(packed);
    }
  });

  it("an ordinary quote that begins where a complete example of its page begins stays the quote it was: it never grows into the example unmarked", async () => {
    const opening = ROWS.join("\n").slice(2, -" | 12 hours |".length);
    const pages = { one: WITH_RECIPE };
    const first = await step({ pages, readers: { haiku: marks(COPY), deepseek: { topExtracts: (text) => text.includes("| Butter |") ? [opening] : [] }, glm: quotesNothing } });
    const quoted = first.pack!.extracts.find((extract) => extract.example !== true && extract.quote.startsWith("Strong flour"))!;
    expect(quoted.quote.length).toBeGreaterThan(120);
    first.world.sweep();
    const again = await step({ world: first.world, pages, readers: { deepseek: { ...marks(COPY), ...quotesNothing }, glm: quotesNothing } });
    expect(examplesIn(again.pack)).toEqual(examplesIn(first.pack));
    const kept = again.pack!.extracts.find((extract) => extract.label === quoted.label)!;
    expect(kept.quote).toBe(cutQuoteAtWordEdge(quoted.quote).replace(/\u2026$/u, ""));
    expect(kept).not.toHaveProperty("example");
    expect(lostIn(again.pack)).toEqual([]);
  });

  it("past the path's three examples such a quote keeps its label, its page has the mark, and nobody who argues is shown its beginning", async () => {
    const other = (n: number): string => `Dough ${String(n)}: flour ${String(n)}00 g, butter 80 g, salt 9 g.`;
    const pages = { one: WITH_RECIPE, five: other(1), six: other(2), seven: other(3) };
    const first = await step({ pages, readers: { haiku: { examples: (text) => /^Dough \d/u.test(text) ? [text] : [] }, deepseek: quotesTable, glm: quotesNothing } });
    expect(examplesIn(first.pack)).toHaveLength(3);
    first.world.sweep();
    const again = await step({ world: first.world, pages, readers: { deepseek: { ...marks(COPY), ...quotesNothing }, glm: quotesNothing } });
    expect(examplesIn(again.pack)).toEqual(examplesIn(first.pack));
    expect(lostIn(again.pack)).toEqual(["one"]);
    const beginning = again.pack!.extracts.find((extract) => extract.example !== true && extract.quote.startsWith("Strong flour"))!;
    expect(beginning.quote.length).toBeLessThanOrEqual(120);
    expect(beginning.example_part).toBe(true);
    const packs = await readDebateWebPacks({ pool: {} as never, runId: RUN_ID, ports: again.world.prepare, paths: [{ pathRef: "b1", packId: again.path.packId }] });
    expect((legWithWebSources({ kind: "attack", positionUnderDebate: "Rest it." }, packs, { own: "b1" }) as { sources: string }).sources).not.toContain("Strong flour");
    expect(packs!.citedExtract(beginning.label)).toMatchObject({ title: "Page one", site: "one.example" });
  });

  it("examples lost in the same moment take none of the path's three places: one found whole on a top page is kept", async () => {
    // Three examples on other pages, each longer than its short quote, and three top pages with a cut quote: readers 2 and 3 have no place left
    // for the examples' pages, so all three are lost. What they then mark on a top page is the only example in hand.
    const other = (n: number): string => `Dough ${String(n)}: flour ${String(n)}00 g, butter 80 g, salt 9 g, sugar 70 g, yolks 60 g, milk 90 g, yeast 7 g, rest 12 hours, bake 50 minutes, cool 10 hours.`;
    const pages = { one: WITH_RECIPE, two: long("two"), three: long("three"), five: other(1), six: other(2), seven: other(3) };
    const first = await step({ pages, readers: { haiku: { examples: (text) => /^Dough \d/u.test(text) ? [text] : [] }, deepseek: { topExtracts: (text) => text.includes("| Butter |") ? [RECIPE] : [text] }, glm: quotesNothing } });
    expect(examplesIn(first.pack)).toHaveLength(3);
    const label = first.pack!.extracts.find((extract) => extract.quote === RECIPE)!.label;
    first.world.sweep();
    const again = await step({ world: first.world, pages, readers: { deepseek: { ...marks(COPY), topExtracts: (text) => text.includes("| Butter |") ? [] : [text] }, glm: quotesNothing } });
    expect(examplesIn(again.pack)).toEqual([expect.objectContaining({ label, page_id: idOf(again.world, "one"), quote: RECIPE })]);
    expect(lostIn(again.pack)).toEqual(["five", "six", "seven"]);
  });

  it("what the readers mark on a page they read again and nobody can keep gives that page the mark, with the same codes in the log", async () => {
    const pageOne = (salt = "| Salt | 8 g |"): string => `${long("one")}\n${ROWS.join("\n").replace("| Salt | 8 g |", salt)}\nServe it cold.`;
    const folds = "| Fold | once more |\n".repeat(2_500);
    const quotesOpening: Behaviour = { topExtracts: (text) => text.startsWith(long("one")) ? [long("one")] : [] };
    for (const [name, page, copies, code] of [
      ["not on its page", pageOne(), [COPY.replace("180", "190")], "EXAMPLE_NOT_ON_PAGE"],
      ["a hidden sign", pageOne("| Salt | \u202E8 g |"), [COPY.replace("8 g", "\u202E8 g")], "EXAMPLE_HOLDS_HIDDEN_SIGN"],
      ["too long", `${pageOne()}\n${folds}| Rest | 1 hour |`, [`${folds}| Rest | 1 hour |`], null],
      ["whole, but of no stored quote", pageOne(), [COPY], null]
    ] as const) {
      const pages = { one: page };
      const first = await step({ pages, readers: { deepseek: quotesOpening, glm: quotesOpening } });
      expect(lostIn(first.pack), name).toEqual([]);
      first.world.sweep();
      const again = await step({ world: first.world, pages, readers: { deepseek: { ...quotesOpening, ...marks(...copies) }, glm: quotesOpening } });
      expect([examplesIn(again.pack), lostIn(again.pack)], name).toEqual([[], ["one"]]);
      // Its quotes are as they were: only the mark is new.
      expect(again.pack!.extracts, name).toEqual(first.pack!.extracts);
      const codes = eventsOf(again.logged).filter((event) => event.startsWith("EXAMPLE_"));
      expect(codes, name).toEqual(code === null ? [] : [code]);
    }
  });

  it("no mark when the page keeps what they marked: a bad copy beside a kept example, or an example another reader's passage holds whole", async () => {
    const pages = { one: WITH_RECIPE };
    const first = await step({ pages, readers: { haiku: marks(COPY), deepseek: quotesNothing, glm: quotesNothing } });
    first.world.sweep();
    const both = await step({ world: first.world, pages, readers: { deepseek: { ...marks(COPY.replace("180", "190")), ...quotesNothing }, glm: { ...marks(COPY), ...quotesNothing } } });
    expect([both.pack, lostIn(both.pack)]).toEqual([first.pack, []]);
    const quoted = await step({ pages, readers: { deepseek: quotesTable, glm: quotesNothing } });
    quoted.world.sweep();
    const passage = await step({ world: quoted.world, pages, readers: { deepseek: quotesTable, glm: { ...marks(COPY), ...quotesNothing } } });
    expect([passage.pack, lostIn(passage.pack)]).toEqual([quoted.pack, []]);
  });
});

describe("the same pages asked about a second time (readers 2 and 3 under a new release's wording)", () => {
  it("a stored pack stays as it is: nobody is asked, nothing is written, no label is given to another text", async () => {
    // Before: no reader marked an example, and the labels S1-1 and on are ordinary quotes. Now they would mark one.
    for (const readers of [{ haiku: marks(COPY), deepseek: marks(COPY), glm: marks(COPY) }, NO_TOP]) {
      const first = await step({ readers: {} });
      const [extracts, shown] = [new Map(first.world.store.extracts), new Map(first.world.shown)];
      const again = await step({ world: first.world, readers });
      expect(again.asked).toEqual([]);
      expect(again.world.store.writes.filter((write) => write !== "search")).toEqual([]);
      expect([again.pack, again.world.store.extracts, again.world.shown]).toEqual([first.pack, extracts, shown]);
      expect([again.path.top, again.path.extractLabels, again.path.packId]).toEqual([first.path.top, first.path.extractLabels, first.path.packId]);
      expect(eventsOf(again.logged)).toContain("WEB_RESUME_PACK_CARRIED");
    }
  });

  it("without a stored pack but with stored quotes, the labels stay with their texts too", async () => {
    const first = await step({ readers: {} });
    first.world.stopBeforePicks();
    const again = await step({ world: first.world, readers: { haiku: marks(COPY), deepseek: marks(COPY) } });
    expect([again.asked, again.pack, picksIn(again.world)]).toEqual([[], first.pack, first.path.top]);
  });
});
