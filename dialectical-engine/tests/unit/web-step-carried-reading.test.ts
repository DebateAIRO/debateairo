// tests/unit/web-step-carried-reading.test.ts
// A debate continued after our passage sweep took a path's pack, quotes and saved replies, when that path had already been read:
// the copy that continues carries what is still stored (the picks, reader 1's notes and grades, readers 2 and 3's leads, each
// label with the page and finders it was shown with) and never reads or picks again, so the page and the AIs read the same quote
// under the same label even when the AIs would answer differently now. Only a quote longer than its shown 120 characters sends
// readers 2 and 3 back to the top pages, at the site's cost, to find it whole; a new quote takes a label only when it is that
// label's shown quote, whole. Made-up pages, scripted vendors behind the real gateway, the scripted Perplexity behind the real adapter.
import { describe, expect, it } from "vitest";
import { cutQuoteAtWordEdge } from "@debateai/contract";
import type { WebSealed } from "@debateai/db";
import type { PerplexitySearchPort, ProviderGateway } from "@debateai/providers";
import { callCreditsOf, createReplayBook, recordedCalls, replayingGateway, type RecordedAttempt } from "../../apps/runner/src/run-replay.js";
import { runWebStep, type WebStepPorts } from "../../apps/runner/src/web-step.js";
import { CANARY, membersOf, memoryStore, openedValue, perplexity, recorded, stepInput, team, type Behaviour } from "../support/web-step-world.js";

const READER = /^WEB:(?:read1|pick|read-top):/u;
/** A long first sentence, so readers copy a quote longer than the 120 characters a page shows. */
const longOpening = (query: string): string =>
  `The harbour authority's survey of ${query} counted every rider on every crossing over a whole year and found the queues grew each winter morning.`;

/** The in-memory store with 0139's three methods the step uses: the saved replies, the shown quotes, and their reader. */
function retainedStore() {
  const store = memoryStore();
  const replies = new Map<string, string>();
  const shown = new Map<string, Readonly<{ row: Record<string, unknown>; quote: string }>>();
  const retention: NonNullable<WebStepPorts["retention"]> = {
    recordReplyText: async (_run, artifactId, sealed) => { replies.set(artifactId, openedValue(sealed) as string); return "RECORDED"; },
    recordShownQuote: async (_run, extractId, sealed) => {
      if (shown.has(extractId)) return "ALREADY";
      const extract = store.extracts.get(extractId)!;
      const page = store.pages.get(extract.pageId as string)!;
      const search = store.searches.get(page.searchId as string)!;
      shown.set(extractId, { quote: (openedValue(sealed) as { quote: string }).quote, row: { extract_id: extractId, page_id: extract.pageId,
        path_ref: search.pathRef, label: extract.label, found_by: [...(extract.foundBy as number[])], created_at: "now", content: sealed.envelope } });
      return "RECORDED";
    },
    readShownQuotes: async () => [...shown.values()].map((entry) => entry.row as never)
  };
  const prepare = async (): Promise<WebStepPorts> => ({ ...(await store.prepare()), retention });
  return { store, replies, shown, prepare };
}
/** 0139's wipe: the picked pages' texts, every extract, pack and saved reply; the shown quotes, picks and readings stay. */
function sweep(world: ReturnType<typeof retainedStore>): void {
  for (const pageId of new Set([...world.store.picks.values()].flat())) world.store.texts.delete(pageId);
  world.store.extracts.clear();
  world.store.packs.clear();
  world.replies.clear();
}
const recordAfterSweep = (attempts: readonly RecordedAttempt[]): RecordedAttempt[] => attempts.map((attempt) => ({ ...attempt,
  attemptId: attempt.ledgerEntryRef, charged: true,
  ...(READER.test(attempt.callSiteKey) && attempt.outcome === "OK" ? { artifact: null, replyWiped: true } : {}) }));
/** The search with a long first sentence on every page, or only on the pages of searches whose words include `only`. */
const withLongOpenings = (base: PerplexitySearchPort, only?: string): PerplexitySearchPort => ({ search: async (request) => {
  const answer = await base.search(request);
  if (answer.outcome !== "FOUND" || (only !== undefined && !request.query.includes(only))) return answer;
  return { ...answer, pages: answer.pages.map((page) => ({ ...page, text: `${longOpening(page.title ?? "")} ${page.text}` })) };
} });
const packQuotes = (world: ReturnType<typeof retainedStore>): ReadonlyMap<string, string> => new Map([...world.store.packs.values()].flatMap((row) =>
  (openedValue(row.pack as WebSealed) as { extracts: Array<{ label: string; quote: string }> }).extracts.map((extract) => [extract.label, extract.quote] as const)));

async function continuedAfterSweep(options: Readonly<{ long?: boolean; longOnly?: string; again?: Partial<Record<"haiku" | "deepseek" | "glm" | "qwen", Behaviour>>;
  search?: (base: PerplexitySearchPort) => PerplexitySearchPort }> = {}) {
  const world = retainedStore();
  const first = team();
  const firstResult = await runWebStep(stepInput({ members: membersOf(first.all),
    search: options.long === true ? withLongOpenings(perplexity().port, options.longOnly) : perplexity().port, prepare: world.prepare }));
  const firstQuotes = packQuotes(world);
  const firstPicks = new Map(world.store.picks);
  const shownBefore = new Map([...world.shown].map(([id, entry]) => [id, entry.quote]));
  sweep(world);
  const earlier = recordAfterSweep(recorded(first.all));
  const book = createReplayBook({ calls: recordedCalls(earlier), earlierNodes: [], credits: callCreditsOf(earlier),
    heldAttemptIds: earlier.map((attempt) => attempt.attemptId!) });
  const again = team(options.again ?? {});
  const madeAgain: string[] = [];
  const logged: Array<Readonly<{ event: string; detail: Readonly<Record<string, unknown>> }>> = [];
  const replayed = (gateway: ProviderGateway): ProviderGateway => replayingGateway(book, gateway, () => undefined, false, async () => undefined,
    async (_runId, _subject, callSiteKey) => { madeAgain.push(callSiteKey); });
  const engine = perplexity();
  const base = options.long === true ? withLongOpenings(engine.port, options.longOnly) : engine.port;
  const result = await runWebStep(stepInput({ members: membersOf(again.all, replayed), search: options.search?.(base) ?? base, prepare: world.prepare,
    log: (event, detail) => { logged.push({ event, detail }); } }));
  const asked = again.all.flatMap((vendor) => vendor.requests.map((request) => request.callSiteKey));
  return { world, firstTeam: first, firstResult, firstQuotes, firstPicks, shownBefore, again, asked, madeAgain, logged, result,
    searchedAgain: engine.queries };
}
/** What the page shows under each label, and what the AIs are given under it. */
function labelsAgree(world: ReturnType<typeof retainedStore>): void {
  const given = packQuotes(world);
  expect(given.size).toBeGreaterThan(0);
  for (const entry of world.shown.values()) {
    const quote = given.get(entry.row.label as string);
    expect(quote, entry.row.label as string).toBeDefined();
    // The shown quote is the given quote cut, or the given quote is the shown quote without its cut mark.
    expect(cutQuoteAtWordEdge(quote!) === entry.quote || quote === entry.quote.replace(/…$/u, ""), entry.row.label as string).toBe(true);
  }
}

describe("a path already read is carried after the sweep, never read or picked again", () => {
  it("short quotes: nothing is asked again; the labels, top pages and quotes are the first reading's, though the AIs would now pick and quote otherwise", async () => {
    const run = await continuedAfterSweep({ again: {
      haiku: { pick: (ids) => [...ids].reverse().slice(0, 1) },
      deepseek: { topExtracts: () => [CANARY] }, glm: { topExtracts: () => [CANARY] } } });
    expect(run.asked.filter((key) => READER.test(key))).toEqual([]);
    expect(run.madeAgain).toEqual([]);
    expect(run.result.paths.map((path) => [path.status, path.top, path.extractLabels, path.pageIds]))
      .toEqual(run.firstResult.paths.map((path) => [path.status, path.top, path.extractLabels, path.pageIds]));
    expect(packQuotes(run.world)).toEqual(run.firstQuotes);
    expect(new Map(run.world.store.picks)).toEqual(run.firstPicks);
    expect(new Map([...run.world.shown].map(([id, entry]) => [id, entry.quote]))).toEqual(run.shownBefore);
    labelsAgree(run.world);
    expect(run.logged.filter((line) => line.event === "WEB_RESUME_READING_CARRIED").map((line) => line.detail))
      .toEqual([0, 1].map((path) => expect.objectContaining({ path, cut: 0, recovered: 0 })));
    // No quote is cut, so no page is read again: no search is sent again for the texts our sweep took.
    expect(run.searchedAgain).toEqual([]);
    // The step's answer has the same members as before: nothing new is shown or returned.
    for (const [at, path] of run.result.paths.entries()) expect(Object.keys(path).sort()).toEqual(Object.keys(run.firstResult.paths[at]!).sort());
  });

  it("a quote longer than 120 characters: readers 2 and 3 read the top pages again (site-paid) and the label takes the whole quote only when it is the shown one", async () => {
    const run = await continuedAfterSweep({ long: true, again: {
      haiku: { pick: (ids) => [...ids].reverse() },
      // DeepSeek copies the same passage as the first reading; GLM a different one, which takes no label.
      deepseek: { topExtracts: (text) => [text.slice(0, text.indexOf(".") + 1)] }, glm: { topExtracts: () => [CANARY] } } });
    for (const entry of run.world.shown.values()) expect(entry.quote.endsWith("…")).toBe(true);
    expect(run.asked.some((key) => key.startsWith("WEB:read1:") || key.startsWith("WEB:pick:"))).toBe(false);
    expect(run.asked.filter((key) => key.startsWith("WEB:read-top:")).length).toBeGreaterThan(0);
    expect(new Set(run.madeAgain)).toEqual(new Set(run.asked.filter((key) => READER.test(key))));
    expect(run.result.paths.map((path) => [path.top, path.extractLabels])).toEqual(run.firstResult.paths.map((path) => [path.top, path.extractLabels]));
    expect(packQuotes(run.world)).toEqual(run.firstQuotes);
    expect(new Map([...run.world.shown].map(([id, entry]) => [id, entry.quote]))).toEqual(run.shownBefore);
    labelsAgree(run.world);
    const carried = run.logged.filter((line) => line.event === "WEB_RESUME_READING_CARRIED").map((line) => line.detail);
    for (const line of carried) expect(line.recovered).toBe(line.cut);
    // Only the searches that found a top page with a cut quote are sent again, each once; a search that found none of them is not.
    const cutPages = new Set([...run.world.shown.values()].filter((entry) => entry.quote.endsWith("…")).map((entry) => entry.row.page_id as string));
    const needed = new Set([...run.world.store.pages.values()].filter((page) => cutPages.has(page.pageId as string)).map((page) => page.searchId as string));
    expect(run.searchedAgain).toHaveLength(needed.size);
  });

  // The search for cut quotes is kept, at the site's cost (ruling, 24 December): its most.
  it("the search for cut quotes: once a path in a copy, each of the path's own searches at most once in it, and the next copy sends none", async () => {
    const run = await continuedAfterSweep({ long: true, again: { deepseek: { topExtracts: (text) => [text.slice(0, text.indexOf(".") + 1)] } } });
    const fetches = run.logged.filter((line) => line.event === "WEB_RESUME_TEXTS_FETCHED").map((line) => [line.detail.path, line.detail.searches]);
    expect(fetches).toEqual([[0, 2], [1, 2]]);
    expect(run.searchedAgain).toHaveLength(4);
    expect(new Set(run.searchedAgain).size).toBe(run.searchedAgain.length);
    const next = perplexity();
    await runWebStep(stepInput({ members: membersOf(run.again.all), search: withLongOpenings(next.port), prepare: run.world.prepare }));
    expect(next.queries).toEqual([]);
  });

  it("a quote cut on the pages of one search only: only that search is sent again, the other pages stay unread and their quotes as they were", async () => {
    const run = await continuedAfterSweep({ long: true, longOnly: "harbour", again: { deepseek: { topExtracts: (text) => [text.slice(0, text.indexOf(".") + 1)] } } });
    const cut = [...run.world.shown.values()].filter((entry) => entry.quote.endsWith("…"));
    expect(cut.length).toBeGreaterThan(0);
    expect(cut.length).toBeLessThan(run.world.shown.size);
    expect(run.searchedAgain).toEqual(["harbour ferry pier queue times"]);
    expect(run.result.paths.map((path) => [path.top, path.extractLabels])).toEqual(run.firstResult.paths.map((path) => [path.top, path.extractLabels]));
    labelsAgree(run.world);
  });

  it("readers that now copy only other passages leave every label its shown quote's words: the page and the AIs still read the same quote", async () => {
    const run = await continuedAfterSweep({ long: true, again: { deepseek: { topExtracts: () => [CANARY] }, glm: { topExtracts: () => [CANARY] } } });
    expect(run.result.paths.map((path) => [path.top, path.extractLabels])).toEqual(run.firstResult.paths.map((path) => [path.top, path.extractLabels]));
    const given = packQuotes(run.world);
    for (const entry of run.world.shown.values()) expect(given.get(entry.row.label as string)).toBe(entry.quote.replace(/…$/u, ""));
    labelsAgree(run.world);
    expect(JSON.stringify([...given.values()])).not.toContain(CANARY);
  });

  it.each([
    { case: "short quotes", long: false },
    { case: "quotes longer than 120 characters", long: true }
  ])("a second Continue after a carried one ($case): the pack that copy wrote is carried as it stands, no reader is asked and no quote is written again", async ({ long }) => {
    const second = await continuedAfterSweep({ long, again: { deepseek: { topExtracts: (text) => [text.slice(0, text.indexOf(".") + 1)] } } });
    const extractsAfterSecond = [...second.world.store.extracts.keys()].sort();
    const shownAfterSecond = new Map([...second.world.shown].map(([id, entry]) => [id, entry.quote]));
    const givenAfterSecond = packQuotes(second.world);
    // The second copy held the texts it fetched in memory only: the third finds the pack stored and the texts gone.
    expect(second.world.store.packs.size).toBeGreaterThan(0);
    // The record the third copy reads: the first copy's (its saved replies taken) and the second's own calls.
    const earlier = [...recordAfterSweep(recorded(second.firstTeam.all)), ...recorded(second.again.all).map((attempt) => ({ ...attempt,
      attemptId: attempt.ledgerEntryRef, charged: true }))];
    const book = createReplayBook({ calls: recordedCalls(earlier), earlierNodes: [], credits: callCreditsOf(earlier),
      heldAttemptIds: earlier.map((attempt) => attempt.attemptId!) });
    // Readers that would now pick the other way round and copy more passages, each a different one.
    const third = team({ haiku: { pick: (ids) => [...ids].reverse() },
      deepseek: { topExtracts: (text) => [CANARY, text.slice(0, 40)] }, glm: { topExtracts: (text) => [CANARY, text.slice(10, 60)] } });
    const madeAgain: string[] = [];
    const logged: Array<Readonly<{ event: string; detail: Readonly<Record<string, unknown>> }>> = [];
    const replayed = (gateway: ProviderGateway): ProviderGateway => replayingGateway(book, gateway, () => undefined, false, async () => undefined,
      async (_runId, _subject, callSiteKey) => { madeAgain.push(callSiteKey); });
    const engine = perplexity();
    const result = await runWebStep(stepInput({ members: membersOf(third.all, replayed),
      search: long ? withLongOpenings(engine.port) : engine.port, prepare: second.world.prepare,
      log: (event, detail) => { logged.push({ event, detail }); } }));
    // Nothing of the pages is read again, so no search is sent again either.
    expect(engine.queries).toEqual([]);
    expect(third.all.flatMap((vendor) => vendor.requests.map((request) => request.callSiteKey)).filter((key) => READER.test(key))).toEqual([]);
    expect(madeAgain).toEqual([]);
    // No new extract row and no new shown quote (no S1-4 and the like that no AI was given).
    expect([...second.world.store.extracts.keys()].sort()).toEqual(extractsAfterSecond);
    expect(new Map([...second.world.shown].map(([id, entry]) => [id, entry.quote]))).toEqual(shownAfterSecond);
    // The AIs read the pack the second copy wrote, by its id: the same words under each label, and the same labels and top pages.
    expect(result.paths.map((path) => [path.status, path.top, path.packId, path.extractLabels, path.pageIds]))
      .toEqual(second.result.paths.map((path) => [path.status, path.top, path.packId, path.extractLabels, path.pageIds]));
    expect(packQuotes(second.world)).toEqual(givenAfterSecond);
    for (const path of result.paths) {
      const pack = second.world.store.packs.get(path.packId!)!;
      expect(pack.extractLabels).toEqual(path.extractLabels);
    }
    labelsAgree(second.world);
    expect(logged.filter((line) => line.event === "WEB_RESUME_PACK_CARRIED").map((line) => line.detail.path)).toEqual([0, 1]);
  });

  it("a top page whose text the web no longer gives back stays on top with its shown quotes, and is not read again", async () => {
    const run = await continuedAfterSweep({ long: true, search: (base) => ({ search: async (request) => {
      const answer = await base.search(request);
      return answer.outcome === "FOUND" ? { ...answer, pages: answer.pages.filter((page) => !page.url.endsWith("-1.example/page")) } : answer;
    } }) });
    expect(run.result.paths.map((path) => [path.top, path.extractLabels, path.pageIds]))
      .toEqual(run.firstResult.paths.map((path) => [path.top, path.extractLabels, path.pageIds]));
    labelsAgree(run.world);
    const sentPages = run.again.all.flatMap((vendor) => vendor.bodies).join("\n");
    expect(sentPages).not.toContain("-1.example");
  });
});
