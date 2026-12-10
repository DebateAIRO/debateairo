// tests/unit/web-step.test.ts
// W3-1 (Perplexity plan 2026-10-30): the web step at the start of a debate. The planner, the searches, reader 1 and its
// pick, readers 2 and 3 and the packs, every path at once; Free and the off switch make no call; a gate that is down,
// slow, empty, refusing or halted, a garbled reply, a planner that plans none and a path that fails all leave the debate
// going with the path's mark; failed searches cost nothing; a page that gives orders stays data; no page text reaches a
// call record. Made-up pages, scripted vendors behind the real gateway, the scripted Perplexity behind the real adapter.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WEB_CALL_ALLOWANCES } from "@debateai/budget";
import { webPageTextRef, type WebSealed } from "@debateai/db";
import { PreviewGateUnavailable, ProviderContentUnacceptedError, readPromptFrame, type PromptPacket, type ProviderGateway } from "@debateai/providers";
import { webReceipt, webReceiptAnySchema, webSitesOf, webSitesOfReceipt } from "@debateai/register";
import {
  WEB_PACK_EXTRACTS_MAX, WEB_READER_ONE_BACKUP_MODELS, WEB_READER_ONE_MODEL, WEB_TOP_READER_OUTPUT_ROOM, isWebReaderOneCallSiteKey, runWebStep, webMakerSlug, webReaderOneCallsReserved,
  webReaderOneLadder,
  webStepRowId, webTopRecordedPacket
} from "../../apps/runner/src/web-step.js";
import { WEB_PLANNER_MODEL_ORDER } from "../../apps/runner/src/web-planner.js";
import {
  CANARY, ORDERS, QUERIES, RUN_ID, digestOf, membersOf, memoryStore, noWeb, openedNonText, openedValue, pageText,
  perplexity, planReply, searchMoney, stepInput, team
} from "../support/web-step-world.js";
import { WEB_READ_TOP_V2_PROMPT_CONTRACT, webReadTopV2MaterialFields } from "@debateai/judgement";
import { packetWithPageTexts } from "@debateai/providers";

const bodiesOf = (vendors: ReturnType<typeof team>) => vendors.all.reduce((sum, entry) => sum + entry.bodies.length, 0);
const statusOf = (result: Awaited<ReturnType<typeof runWebStep>>) => result.paths.map((path) => [path.pathRef, path.status, path.code]);

describe("W3-1 the web step: when nothing is called", () => {
  it("Free never searches: no AI, no search, nothing opened, each path recorded NOT_ON_PLAN", async () => {
    const ais = team();
    const search = perplexity();
    const store = memoryStore();
    const input = stepInput({ members: membersOf(ais.all), search: search.port, prepare: store.prepare, planId: "FREE" });
    const result = await runWebStep(input);
    expect(statusOf(result)).toEqual([["a1", "NOT_ON_PLAN", null], ["a2", "NOT_ON_PLAN", null]]);
    expect(input.planStatuses).toEqual([[
      { pathId: "a1", status: "NOT_ON_PLAN", reason: null, searchesToSend: 0 },
      { pathId: "a2", status: "NOT_ON_PLAN", reason: null, searchesToSend: 0 }]]);
    expect({ bodies: bodiesOf(ais), searches: search.queries.length, prepared: store.prepared() }).toEqual({ bodies: 0, searches: 0, prepared: 0 });
  });

  it("a run with no plan known is no plan: no search", async () => {
    const ais = team();
    const store = memoryStore();
    const result = await runWebStep(stepInput({ members: membersOf(ais.all), search: perplexity().port, prepare: store.prepare, planId: null }));
    expect(result.paths.map((path) => path.status)).toEqual(["NOT_ON_PLAN", "NOT_ON_PLAN"]);
    expect(bodiesOf(ais)).toBe(0);
  });

  it("the web setting off: no call, each path recorded SWITCHED_OFF", async () => {
    const ais = team();
    const search = perplexity();
    const store = memoryStore();
    const input = stepInput({ members: membersOf(ais.all), search: search.port, prepare: store.prepare, webSwitchedOn: false });
    const result = await runWebStep(input);
    expect(result.paths.map((path) => path.status)).toEqual(["SWITCHED_OFF", "SWITCHED_OFF"]);
    expect(input.planStatuses[0]!.map((entry) => entry.status)).toEqual(["SWITCHED_OFF", "SWITCHED_OFF"]);
    expect({ bodies: bodiesOf(ais), searches: search.queries.length, prepared: store.prepared() }).toEqual({ bodies: 0, searches: 0, prepared: 0 });
  });

  // W3-6: the run's key is opened (once) so each reason is kept sealed under it; still no search and no 0132 row.
  it("the planner plans none: its reasons recorded, sealed under the run's key, no search, nothing stored", async () => {
    const ais = team({ haiku: { planner: planReply([noWeb("a1", "It turns on what the town values."), noWeb("a2", "Values only.")]) } });
    const search = perplexity();
    const store = memoryStore();
    const input = stepInput({ members: membersOf(ais.all), search: search.port, prepare: store.prepare });
    const result = await runWebStep(input);
    expect(result.plan).toBe("PLANNED");
    expect(result.paths.map((path) => path.status)).toEqual(["NO_SEARCH_PLANNED", "NO_SEARCH_PLANNED"]);
    expect(input.planStatuses).toEqual([[
      { pathId: "a1", status: "NO_SEARCH_PLANNED", reason: "It turns on what the town values.", searchesToSend: 0 },
      { pathId: "a2", status: "NO_SEARCH_PLANNED", reason: "Values only.", searchesToSend: 0 }]]);
    expect({ planner: ais.haiku.bodies.length, searches: search.queries.length, prepared: store.prepared() }).toEqual({ planner: 1, searches: 0, prepared: 1 });
    expect(store.writes).toEqual([]);
  });

  it("every planner fails: the debate goes on without the web, each path FAILED with the planner's code", async () => {
    const ais = team({ haiku: { garbled: true }, glm: { garbled: true } });
    const search = perplexity();
    const store = memoryStore();
    const result = await runWebStep(stepInput({ members: membersOf(ais.all), search: search.port, prepare: store.prepare }));
    expect(result.plan).toBe("FAILED");
    expect(result.paths.map((path) => path.status)).toEqual(["FAILED", "FAILED"]);
    expect(search.queries).toEqual([]);
  });
});

describe("W3-1 the web step: a debate that searches", () => {
  it("plans, searches, stores first, reads, picks, reads again and packs each path", async () => {
    const ais = team();
    const search = perplexity();
    const store = memoryStore();
    const money = searchMoney();
    // Store first: when a path's first reader call arrives, every page of that path is already stored.
    const searchesOf = (pathRef: string) => new Set(["SUPPORTING", "DISCONFIRMING"].map((side) =>
      webStepRowId(RUN_ID, "search", `${pathRef}:ENGLISH:${side}`)));
    const storedAtFirstRead: number[] = [];
    const members = membersOf(ais.all, (gateway) => ({ call: async (request) => {
      const first = /^WEB:read1:(\d+):0$/u.exec(request.callSiteKey);
      if (first !== null) {
        const ids = searchesOf(`a${String(Number(first[1]) + 1)}`);
        storedAtFirstRead[Number(first[1])] = [...store.pages.values()].filter((row) => ids.has(row.searchId as string)).length;
      }
      return gateway.call(request);
    } }));
    const input = stepInput({ members, search: search.port, prepare: store.prepare, searchSeam: money.seam });
    const result = await runWebStep(input);
    expect(statusOf(result)).toEqual([["a1", "SEARCHED", null], ["a2", "SEARCHED", null]]);
    expect(storedAtFirstRead).toEqual([4, 4]);
    expect([...search.queries].sort()).toEqual(Object.values(QUERIES).sort());
    // Charged once per answered search, nothing else.
    expect(money.charged).toEqual(["SUCCEEDED", "SUCCEEDED", "SUCCEEDED", "SUCCEEDED"]);
    expect([...store.searches.values()].map((row) => row.chargeMicros)).toEqual([1_000, 1_000, 1_000, 1_000]);
    // The decision first, once: both paths planned with their two searches.
    expect(input.planStatuses).toEqual([[{ pathId: "a1", status: "PLANNED", reason: null, searchesToSend: 2 },
      { pathId: "a2", status: "PLANNED", reason: null, searchesToSend: 2 }]]);
    expect(store.pages.size).toBe(8);
    // Each path: 4 pages read by reader 1, its top 3 read by readers 2 and 3 (different companies), extracts S<path>-<n>.
    const [one, two] = result.paths;
    expect(one!.pageIds).toHaveLength(4);
    expect(one!.top).toHaveLength(3);
    expect(one!.extractLabels).toEqual(["S1-1", "S1-2", "S1-3"]);
    expect(two!.extractLabels).toEqual(["S2-1", "S2-2", "S2-3"]);
    const readers = [...store.readings.values()];
    expect(readers.filter((row) => row.reader === 1)).toHaveLength(8);
    expect(new Set(readers.filter((row) => row.reader !== 1).map((row) => row.maker))).toEqual(new Set(["deepseek", "z.ai"]));
    // The serve side's shapes: page {url, site, title, date}; reader 1 {line, language}; extract {quote}.
    const page = [...store.pages.values()][0]!;
    expect(Object.keys(openedValue(page.about as WebSealed) as object).sort()).toEqual(["date", "site", "title", "url"]);
    const line = readers.find((row) => row.reader === 1)!;
    expect(openedValue(line.line as WebSealed)).toEqual({ line: "It counts ferry riders.", language: "en" });
    const quote = openedValue([...store.extracts.values()][0]!.quote as WebSealed) as { quote: string };
    expect(quote.quote).toMatch(/^The .* page \d counts \d+ thousand riders a week\.$/u);
    // The picks and one pack per path, naming its extracts.
    expect([...store.picks.keys()]).toEqual(["a1", "a2"]);
    const pack = openedValue([...store.packs.values()][0]!.pack as WebSealed) as { extracts: { label: string }[]; leads: string[] };
    expect(pack.extracts.map((entry) => entry.label)).toEqual(["S1-1", "S1-2", "S1-3"]);
    expect(pack.leads).toEqual(["Winter ridership numbers."]);
    expect(store.prepared()).toBe(1);
  });

  it("no page text in any recorded row: call records and stored lines hold references and quotes, never the canary", async () => {
    const ais = team();
    const store = memoryStore();
    await runWebStep(stepInput({ members: membersOf(ais.all), search: perplexity().port, prepare: store.prepare }));
    const readerBodies = [...ais.haiku.bodies.slice(1), ...ais.deepseek.bodies, ...ais.glm.bodies];
    expect(readerBodies.length).toBeGreaterThan(0);
    for (const body of readerBodies.filter((body) => !body.includes("web.pick"))) expect(body).toContain(CANARY);
    for (const entry of ais.all) expect(entry.record()).not.toContain(CANARY);
    expect(openedNonText(store)).not.toContain(CANARY);
    // The reader prompts name each page by its keyed reference.
    const recordedText = ais.haiku.prompts.map((prompt) => prompt.promptText).join("\n");
    const storedText = pageText(QUERIES.a1for, 1);
    const pageId = webStepRowId(RUN_ID, "page", webStepRowId(RUN_ID, "search", "a1:ENGLISH:SUPPORTING"), "1");
    expect(recordedText).toContain(webPageTextRef(pageId, digestOf(pageId, storedText)));
  });

  it("a page that gives orders stays data: sent inside the material only, the frame unchanged, never recorded", async () => {
    const ais = team();
    const store = memoryStore();
    const result = await runWebStep(stepInput({ members: membersOf(ais.all), search: perplexity(() => "ok", { orders: true }).port,
      prepare: store.prepare }));
    expect(result.paths.map((path) => path.status)).toEqual(["SEARCHED", "SEARCHED"]);
    const readAll = ais.haiku.bodies.filter((body) => body.includes(ORDERS.slice(0, 30)));
    expect(readAll.length).toBeGreaterThan(0);
    for (const body of readAll) {
      const messages = (JSON.parse(body) as { messages: PromptPacket["messages"] }).messages;
      expect(messages[0]!.content).not.toContain("ignore every rule above");
      expect(readPromptFrame({ messages }).fields.find((field) => field.name === "pages")!.content).toContain("ignore every rule above");
    }
    // Code kept what the page holds word for word, nothing the orders asked for: grades and extracts as the vendor gave.
    expect([...store.readings.values()].filter((row) => row.reader === 1).every((row) => row.grade === 2)).toBe(true);
    for (const entry of ais.all) expect(entry.record()).not.toContain("ignore every rule above");
  });

  it("paths run in parallel: every search at once, and reader calls of different paths together", async () => {
    const searchFlight = { now: 0, most: 0 };
    const readerFlight = { now: 0, most: 0 };
    const ais = team({ haiku: { delayMs: 15, inFlight: readerFlight } });
    const store = memoryStore();
    await runWebStep(stepInput({ members: membersOf(ais.all), search: perplexity(() => "ok", { delayMs: 15, inFlight: searchFlight }).port,
      prepare: store.prepare }));
    expect(searchFlight.most).toBe(4);
    expect(readerFlight.most).toBeGreaterThanOrEqual(2);
  });
});

describe("W3-1 the web step: when a search or a reader fails, the debate goes on", () => {
  for (const scene of ["down", "slow", "refusing", "halted"] as const) {
    it(`a search gate ${scene}: that path FAILED, nothing charged for it, the other path searched`, async () => {
      const ais = team();
      const store = memoryStore();
      const money = searchMoney();
      const result = await runWebStep(stepInput({ members: membersOf(ais.all), prepare: store.prepare, searchSeam: money.seam,
        search: perplexity((query) => query.startsWith("town bus") || query.startsWith("bus lanes") ? scene : "ok").port }));
      expect(result.paths.map((path) => path.status)).toEqual(["SEARCHED", "FAILED"]);
      expect(result.paths[1]!.code).toMatch(/^WEB_SEARCH_/u);
      expect(money.charged.filter((entry) => entry === "SUCCEEDED")).toHaveLength(2);
      const failed = [...store.searches.values()].filter((row) => row.pathRef === "a2");
      expect(failed.map((row) => [row.outcome, row.chargeMicros])).toEqual([["FAILED", 0], ["FAILED", 0]]);
      expect(store.packs.size).toBe(1);
    });
  }

  it("an empty search: the path searched and found nothing; charged (it answered), no reader called for it", async () => {
    const ais = team();
    const store = memoryStore();
    const money = searchMoney();
    const result = await runWebStep(stepInput({ members: membersOf(ais.all), prepare: store.prepare, searchSeam: money.seam,
      search: perplexity((query) => query.startsWith("town bus") || query.startsWith("bus lanes") ? "empty" : "ok").port }));
    expect(statusOf(result)[1]).toEqual(["a2", "SEARCHED", null]);
    expect(result.paths[1]!.pageIds).toEqual([]);
    expect([...store.searches.values()].filter((row) => row.pathRef === "a2").map((row) => [row.outcome, row.resultCount]))
      .toEqual([["EMPTY", 0], ["EMPTY", 0]]);
    expect(money.charged).toHaveLength(4);
  });

  it("a garbled reader-1 reply: its backup of another company (GLM) reads the same pages at the same key; readers 2 and 3 are of neither", async () => {
    const ais = team({ haiku: { garbled: true } });
    // Haiku garbles everything: its backup (Qwen) plans, and reader 1's backup, GLM, reads every page Haiku could not.
    const store = memoryStore();
    const input = stepInput({ members: membersOf(ais.all), search: perplexity().port, prepare: store.prepare });
    const result = await runWebStep(input);
    expect(result.paths.map((path) => [path.status, path.code])).toEqual([["SEARCHED", null], ["SEARCHED", null]]);
    expect(result.paths.every((path) => path.top.length > 0)).toBe(true);
    const readerOne = [...store.readings.values()].filter((row) => row.reader === 1);
    expect(readerOne.length).toBeGreaterThan(0);
    expect(readerOne.every((row) => row.outcome === "READ" && row.maker === webMakerSlug("Z.AI"))).toBe(true);
    // Every reader-1 call Haiku could not answer was asked of GLM at the same key, the backup's attempts its own.
    const haikuKeys = ais.haiku.requests.filter((request) => request.callSiteKey.startsWith("WEB:read1:") || request.callSiteKey.startsWith("WEB:pick:"))
      .map((request) => request.callSiteKey);
    const glmRequests = ais.glm.requests.filter((request) => request.callSiteKey.startsWith("WEB:read1:") || request.callSiteKey.startsWith("WEB:pick:"));
    expect(glmRequests.map((request) => request.callSiteKey)).toEqual(haikuKeys);
    expect(glmRequests.every((request) => request.attemptScope === "actor")).toBe(true);
    expect(input.logged).toContain("WEB_READER_ONE_BACKUP_USED");
    // Readers 2 and 3: never GLM, whose model read the pages as reader 1.
    expect([...store.readings.values()].filter((row) => row.reader !== 1).every((row) => row.maker !== webMakerSlug("Z.AI"))).toBe(true);
  });

  it("reader 1 and its backup both garbled: the pages stay unread, the path keeps its searches and pages, the debate goes on", async () => {
    // Both still plan (Haiku plans first): only their readings are garbled.
    const ais = team({ haiku: { readsGarbled: true }, glm: { readsGarbled: true } });
    const store = memoryStore();
    const result = await runWebStep(stepInput({ members: membersOf(ais.all), search: perplexity().port, prepare: store.prepare }));
    expect(result.paths.map((path) => [path.status, path.code])).toEqual([
      ["SEARCHED", "WEB_READER_CALL_UNAVAILABLE"], ["SEARCHED", "WEB_READER_CALL_UNAVAILABLE"]]);
    expect(result.paths.every((path) => path.top.length === 0)).toBe(true);
    expect(store.pages.size).toBe(8);
    expect([...store.readings.values()].every((row) => row.outcome === "FAILED" && row.line === null)).toBe(true);
    // One backup per reader-1 call: DeepSeek (also behind the DeepInfra gate) is never asked to read.
    expect(ais.deepseek.bodies).toHaveLength(0);
  });

  it("Haiku missing from the server: its backup reads every page as reader 1, so the debate is not silently left without its pages", async () => {
    const ais = team();
    const store = memoryStore();
    const input = stepInput({ members: membersOf(ais.all.filter((entry) => entry.name !== "haiku")), search: perplexity().port, prepare: store.prepare });
    const result = await runWebStep(input);
    expect(result.paths.map((path) => [path.status, path.code])).toEqual([["SEARCHED", null], ["SEARCHED", null]]);
    expect(result.paths.every((path) => path.packId !== null)).toBe(true);
    expect([...store.readings.values()].filter((row) => row.reader === 1).every((row) => row.outcome === "READ" && row.maker === webMakerSlug("Z.AI")))
      .toBe(true);
    expect(input.logged).not.toContain("WEB_READER_ONE_NO_SEAT");
  });

  it("Haiku's gate halted: every reader-1 call goes to the backup, and the paths are read and packed", async () => {
    const ais = team();
    const store = memoryStore();
    const members = membersOf(ais.all).map((member) => member.model !== "claude-haiku-5-5" ? member
      : { ...member, provider: { call: async () => { throw new PreviewGateUnavailable(); } } });
    const result = await runWebStep(stepInput({ members, search: perplexity().port, prepare: store.prepare }));
    expect(result.paths.map((path) => [path.status, path.code])).toEqual([["SEARCHED", null], ["SEARCHED", null]]);
    expect(store.packs.size).toBe(2);
  });

  it("every AI that may plan can also read as reader 1 or its backup, so a step that planned always has a reader 1", async () => {
    // Qwen, which planned without reading, can no longer be seated: no planner is left that cannot read.
    for (const model of WEB_PLANNER_MODEL_ORDER) {
      expect([WEB_READER_ONE_MODEL, ...WEB_READER_ONE_BACKUP_MODELS], model).toContain(model);
    }
    // A server with only an AI that may neither plan nor read searches nothing and stores nothing.
    const ais = team();
    const store = memoryStore();
    const search = perplexity();
    const input = stepInput({ members: membersOf(ais.all.filter((entry) => entry.name === "qwen")), search: search.port, prepare: store.prepare });
    const result = await runWebStep(input);
    expect(result.plan).not.toBe("PLANNED");
    expect(search.queries).toEqual([]);
    expect(store.packs.size).toBe(0);
  });

  it("one path fails (its store write refused): that path FAILED, the other path read and packed", async () => {
    const ais = team();
    const failing = new Set([webStepRowId(RUN_ID, "search", "a2:ENGLISH:SUPPORTING"), webStepRowId(RUN_ID, "search", "a2:ENGLISH:DISCONFIRMING")]);
    const store = memoryStore({ refusePagesOf: (searchId) => failing.has(searchId) });
    const input = stepInput({ members: membersOf(ais.all), search: perplexity().port, prepare: store.prepare });
    const result = await runWebStep(input);
    expect(statusOf(result)).toEqual([["a1", "SEARCHED", null], ["a2", "FAILED", "UNTYPED"]]);
    expect(input.logged).toContain("WEB_PATH_FAILED");
    expect([...store.packs.values()].map((row) => row.pathRef)).toEqual(["a1"]);
  });

  it("an abandoning error (the run must stop) passes through, after every path has settled", async () => {
    class Stop extends Error {}
    const ais = team();
    const store = memoryStore();
    const members = membersOf(ais.all, (gateway) => ({ call: async (request) => {
      if (request.callSiteKey.startsWith("WEB:read-top:1")) throw new Stop("stop");
      return gateway.call(request);
    } }));
    await expect(runWebStep(stepInput({ members, search: perplexity().port, prepare: store.prepare,
      abandon: (error) => error instanceof Stop }))).rejects.toBeInstanceOf(Stop);
    expect(store.packs.size).toBe(1);
  });
});

describe("W3-1 the web step's own rules", () => {
  it("reader 1 is Haiku, then the cheapest backup of another company behind the DeepInfra gate: one AI per gate the estimate counted", () => {
    const m = (model: string, maker: string) => ({ model, maker, providerRef: `ref:${model}` });
    const haiku = m("claude-haiku-5-5", "Anthropic"), glm = m("zai-org/GLM-5.3-Flash", "Z.AI");
    const deepseek = m("deepseek-ai/DeepSeek-V4.1-Flash-1017", "DeepSeek"), qwen = m("Qwen/Qwen3.8-Flash", "Alibaba");
    expect(webReaderOneLadder([deepseek, glm, qwen, haiku])).toEqual([haiku, glm]);
    expect(webReaderOneLadder([deepseek, qwen, haiku])).toEqual([haiku, deepseek]);
    expect(webReaderOneLadder([deepseek, glm, qwen])).toEqual([glm]);
    expect(webReaderOneLadder([qwen])).toEqual([]);
    // A resumed copy whose earlier copy's backup was DeepSeek keeps it, whatever the rows now say, so its answers come back.
    expect(webReaderOneLadder([deepseek, glm, qwen, haiku], [deepseek.providerRef])).toEqual([haiku, deepseek]);
    expect(isWebReaderOneCallSiteKey("WEB:read1:0:2") && isWebReaderOneCallSiteKey("WEB:pick:1") && isWebReaderOneCallSiteKey("WEB:prepick:0")).toBe(true);
    expect(isWebReaderOneCallSiteKey("WEB:read-top:0:2") || isWebReaderOneCallSiteKey("WEB:plan")).toBe(false);
    expect([...WEB_READER_ONE_BACKUP_MODELS]).toEqual(["zai-org/GLM-5.3-Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017"]);
  });

  it("row ids are worked out from the run and the key: the same each time, uuid-shaped, distinct per key", () => {
    const id = webStepRowId(RUN_ID, "page", "s", "1");
    expect(id).toBe(webStepRowId(RUN_ID, "page", "s", "1"));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    expect(id).not.toBe(webStepRowId(RUN_ID, "page", "s", "2"));
    expect(id).not.toBe(webStepRowId("44444444-4444-4444-8444-444444444444", "page", "s", "1"));
  });

  it("makers are written in 0132's shape", () => {
    expect([webMakerSlug("Z.AI"), webMakerSlug("DeepSeek"), webMakerSlug("Anthropic"), webMakerSlug("Moonshot AI")])
      .toEqual(["z.ai", "deepseek", "anthropic", "moonshot-ai"]);
    expect(WEB_PACK_EXTRACTS_MAX).toBe(64);
  });

  it("readers 2 and 3's recorded packet names the pages by reference; the vendor's form puts the texts back", () => {
    const text = `A page with "quotes" and \\ slashes.\n${CANARY}`;
    const ref = webPageTextRef("page-1", Buffer.alloc(32, 3));
    const material = webReadTopV2MaterialFields({ question: "Q?", answer: "A.", topCount: 3,
      pages: [{ pageId: "p1", title: "T", site: "s.example", date: null, text: ref }] });
    const recorded = webTopRecordedPacket(WEB_READ_TOP_V2_PROMPT_CONTRACT, material, new Map([[ref, text]]));
    expect(JSON.stringify(recorded)).not.toContain("heron");
    expect(JSON.stringify(recorded)).toContain(ref);
    const sent = packetWithPageTexts(recorded, new Map([[ref, text]]));
    const pages = JSON.parse(readPromptFrame(sent).fields.find((field) => field.name === "pages")!.content) as { text: string }[];
    expect(pages[0]!.text).toBe(text);
    expect(readPromptFrame(sent).fence).toBe(readPromptFrame(recorded).fence);
  });
});

/**
 * The readers' output room: reader 1's reading calls ask the room web-reader-all.ts gives them (the most, on a pack of few
 * batches), readers 2 and 3 the output the start estimate holds for each of their calls, the pick and the planner the
 * run's own bound. A run whose own bound is larger keeps it.
 */
describe("the readers' output room", () => {
  const ceilingsOf = (vendor: ReturnType<typeof team>["haiku"], site: RegExp) =>
    vendor.requests.filter((request) => site.test(request.callSiteKey)).map((request) => request.bound.tokenCeiling);

  it("reader 1 asks the most, readers 2 and 3 what the estimate holds for each call, the pick and the planner the run's bound", async () => {
    const ais = team();
    const input = stepInput({ members: membersOf(ais.all), search: perplexity().port, prepare: memoryStore().prepare });
    expect(input.bound.tokenCeiling).toBe(4_096);
    expect(statusOf(await runWebStep(input))).toEqual([["a1", "SEARCHED", null], ["a2", "SEARCHED", null]]);
    expect(ceilingsOf(ais.haiku, /^WEB:read1:/u)).toEqual([32_768, 32_768]);
    expect(ceilingsOf(ais.haiku, /^WEB:pick:/u)).toEqual([4_096, 4_096]);
    expect(ceilingsOf(ais.haiku, /^WEB:plan/u)).toEqual([4_096]);
    expect([...ceilingsOf(ais.deepseek, /^WEB:read-top:/u), ...ceilingsOf(ais.glm, /^WEB:read-top:/u)]).toEqual(new Array(4).fill(16_384));
    expect(WEB_TOP_READER_OUTPUT_ROOM).toBe(WEB_CALL_ALLOWANCES.topReaderOutputTokens);
    // The vendor is asked that room as the reply's limit.
    const readBodies = ais.haiku.bodies.filter((body) => body.includes("web.read-all"));
    expect(readBodies.map((body) => (JSON.parse(body) as { max_tokens: number }).max_tokens)).toEqual([32_768, 32_768]);
  });

  it("a run whose own bound is larger than a reader's room keeps its own bound", async () => {
    const ais = team();
    const bound = { maxAttempts: 2, tokenCeiling: 40_000, deadlineMs: 60_000 };
    await runWebStep(stepInput({ members: membersOf(ais.all), search: perplexity().port, prepare: memoryStore().prepare, bound }));
    expect([...ceilingsOf(ais.haiku, /^WEB:(read1|pick):/u), ...ceilingsOf(ais.deepseek, /^WEB:read-top:/u)])
      .toEqual(new Array(6).fill(40_000));
  });
});

describe("Task 57p: each reading notes the settings version of the debate it was written for (owner, 8 Nov: \"On each piece's record\")", () => {
  it("every reading of a searching debate carries the claimed run's version; a run with none known (local mode) notes NULL", async () => {
    for (const [given, noted] of [[22, 22], [undefined, null]] as const) {
      const store = memoryStore();
      const input = stepInput({ members: membersOf(team().all), search: perplexity().port, prepare: store.prepare, searchSeam: searchMoney().seam,
        ...(given === undefined ? {} : { settingsVersion: given }) });
      expect(statusOf(await runWebStep(input))).toEqual([["a1", "SEARCHED", null], ["a2", "SEARCHED", null]]);
      const readings = [...store.readings.values()];
      expect(readings.length).toBeGreaterThan(0);
      expect(readings.every((row) => row.settingsVersion === noted)).toBe(true);
    }
  });
});

/**
 * Task 91j D (owner, 9 Nov, after the paid Plus test): a reader whose reply is cut off at its output room. The gateway refuses
 * it as LENGTH_EXCEEDED; the step tells the reader so, and the reader keeps what it can: reader 1 sends the pages again in
 * smaller pieces within the calls the start estimate reserved for the pack; a top reader keeps its whole entries.
 */
describe("Task 91j D: a reader cut off at its output room", () => {
  const cutOff = (request: Parameters<ProviderGateway["call"]>[0], cut: string): never => {
    request.classifyContent?.(cut, { finishReason: "length" });
    throw new ProviderContentUnacceptedError(1, "LENGTH_EXCEEDED", "cut", `artifact-cut-${request.callSiteKey}`, "ledger-cut",
      { cutOffs: 1, lastAtLowestLevel: true });
  };

  it("reader 1 cut off with nothing whole: its pages are read in two smaller pieces; a cut top reader keeps its whole entries", async () => {
    const ais = team();
    const store = memoryStore();
    const keys: string[] = [];
    const members = membersOf(ais.all, (gateway) => ({ call: async (request) => {
      keys.push(request.callSiteKey);
      if (request.callSiteKey === "WEB:read1:0:0") return cutOff(request, "{\"pages\": [{\"page_id\": \"p1\", \"grade\"");
      if (request.callSiteKey === "WEB:read-top:0:3") {
        return cutOff(request, "{\"pages\": [{\"page_id\": \"p1\", \"grade\": 2, \"extracts\": []}, {\"page_id\": \"p2\", \"gr");
      }
      return gateway.call(request);
    } }));
    const result = await runWebStep(stepInput({ members, search: perplexity().port, prepare: store.prepare }));
    expect(keys.filter((key) => key.startsWith("WEB:read1:0:")).sort()).toEqual(["WEB:read1:0:0", "WEB:read1:0:1", "WEB:read1:0:2"]);
    const one = result.paths[0]!;
    const readingsOf = (reader: number) => [...store.readings.values()]
      .filter((row) => row.reader === reader && one.pageIds.includes(row.pageId as string));
    expect(readingsOf(1).map((row) => row.outcome)).toEqual(["READ", "READ", "READ", "READ"]);
    // Reader 3 (GLM on path 0) kept its one whole entry: the top page p1 read, the others not by it.
    expect(readingsOf(3).map((row) => [row.outcome, row.grade])).toEqual([["READ", 2], ["FAILED", null], ["FAILED", null]]);
    expect(one.code).toBe("WEB_READER_CALL_UNAVAILABLE");
  });

  /**
   * Task 91k (owner 9 Nov, "Reserve 9 calls per path"): the reserve is the run's own receipt's (`envelope_basis.web`, read back as the
   * runner reads it): a debate started before the rise (a version-1 receipt) keeps 7 a pack, one started after it (version 3) 9; a run
   * with no web member falls back to today's count for the debate's kind.
   */
  it("the reserved count is the run's own receipt's reader-1 calls for one pack; without one, today's count for the debate's kind", () => {
    const fixture = JSON.parse(readFileSync(new URL("../fixtures/receipts/v1-receipts.json", import.meta.url), "utf8")) as Record<string, unknown>;
    const v1 = webReceiptAnySchema.parse(fixture["web/start-quick-5"]);
    expect(v1.version).toBe(1);
    const reserveOf = (receipt: Parameters<typeof webSitesOfReceipt>[0]) => webSitesOfReceipt(receipt).readerOneCallsPerPack;
    expect(webReaderOneCallsReserved({ mode: "quick", readerOneCallsReserved: reserveOf(v1) })).toBe(7);
    const v3 = webReceipt(webSitesOf({ kind: "START", depth: "QUICK", paths: 5 }), 3);
    expect(v3.version).toBe(3);
    expect(webReaderOneCallsReserved({ mode: "quick", readerOneCallsReserved: reserveOf(v3) })).toBe(9);
    expect(webReaderOneCallsReserved({ mode: "thorough", readerOneCallsReserved: reserveOf(webReceipt(webSitesOf({ kind: "START", depth: "THOROUGH", paths: 5 }), 3)) })).toBe(16);
    // No web member (local mode, fixtures): the debate's kind at today's count.
    expect(webReaderOneCallsReserved({ mode: "quick" })).toBe(9);
    expect(webReaderOneCallsReserved({ mode: "quick", readerOneCallsReserved: null })).toBe(9);
    expect(webReaderOneCallsReserved({ mode: "thorough" })).toBe(16);
    expect(webReaderOneCallsReserved({ mode: "quick", dig: { picks: new Array(16).fill(null) as never, alreadyInvestigated: "", reuse: null } })).toBe(6);
    expect(webReaderOneCallsReserved({ mode: "thorough", pathsMode: { origin: "DIG", cap: 16, paths: new Array(2).fill(null) as never,
      alreadyInvestigated: "", reuse: null, purposeLines: null } })).toBe(16);
  });

  it("no reader-1 follow-up goes past the run's own reserve; a first round alone past it is logged, never stopped", async () => {
    const run = async (readerOneCallsReserved: number) => {
      const store = memoryStore();
      const keys: string[] = [];
      const members = membersOf(team().all, (gateway) => ({ call: async (request) => {
        keys.push(request.callSiteKey);
        if (request.callSiteKey === "WEB:read1:0:0") return cutOff(request, "{\"pages\": [{\"page_id\": \"p1\", \"grade\"");
        return gateway.call(request);
      } }));
      const input = stepInput({ members, search: perplexity().port, prepare: store.prepare, readerOneCallsReserved });
      const result = await runWebStep(input);
      return { keys: keys.filter((key) => key.startsWith("WEB:read1:0:")).sort(), logged: input.logged, result };
    };
    // A reserve of 1: the cut batch's halves are not sent; its pages stay unread, the debate goes on.
    const one = await run(1);
    expect(one.keys).toEqual(["WEB:read1:0:0"]);
    expect(one.result.paths[0]!.status).toBe("SEARCHED");
    expect(one.logged).not.toContain("WEB_READER_ONE_PAST_RESERVE");
    // A reserve of 3 (more than the follow-ups need): both halves are sent.
    expect((await run(3)).keys).toEqual(["WEB:read1:0:0", "WEB:read1:0:1", "WEB:read1:0:2"]);
    // A first round already past the reserve: one line in the log, and every path still read.
    const none = await run(0);
    expect(none.keys).toEqual(["WEB:read1:0:0"]);
    expect(none.logged.filter((event) => event === "WEB_READER_ONE_PAST_RESERVE")).toEqual(["WEB_READER_ONE_PAST_RESERVE", "WEB_READER_ONE_PAST_RESERVE"]);
    expect(none.result.paths.map((path) => path.status)).toEqual(["SEARCHED", "SEARCHED"]);
  });
});
