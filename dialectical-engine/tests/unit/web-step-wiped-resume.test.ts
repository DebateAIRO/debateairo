// tests/unit/web-step-wiped-resume.test.ts
// A debate continued after our passage sweep took its web reading (a debate that failed before 0253's hold, or after its 30 days): the
// copy that continues fetches the gone page texts again from the searches that found them, makes again the reader calls whose saved
// replies are gone, and ends with the same pages read; every search and call made again only for that is the site's, and nothing new
// is shown to the person. A page that no longer comes back, or whose text changed, never fails the debate. And the store's room for a
// quote, a reading and a pack: what is past it is cut before writing, never the whole pack. Made-up pages, scripted vendors behind the
// real gateway, the scripted Perplexity behind the real adapter.
import { describe, expect, it } from "vitest";
import type { WebSearchCostSeam } from "@debateai/budget";
import type { WebSealed } from "@debateai/db";
import type { PerplexitySearchPort, ProviderGateway } from "@debateai/providers";
import { callCreditsOf, createReplayBook, recordedCalls, replayingGateway, type RecordedAttempt } from "../../apps/runner/src/run-replay.js";
import { WEB_STORED_ROW_ROOM, runWebStep, sealedWithinRoom, webStoredRowBytes, type WebStepPorts } from "../../apps/runner/src/web-step.js";
import { CANARY, CIPHER, QUERIES, membersOf, memoryStore, openedValue, perplexity, recorded, stepInput, team } from "../support/web-step-world.js";

const READER = /^WEB:(?:read1|pick|read-top):/u;
type Store = ReturnType<typeof memoryStore>;
type Logged = Array<Readonly<{ event: string; detail: Readonly<Record<string, unknown>> }>>;

/** 0139's wipe, on the in-memory store: the picked pages' texts, every extract and every pack (the other pages keep their texts). */
function sweep(store: Store): ReadonlySet<string> {
  const picked = new Set([...store.picks.values()].flat());
  for (const pageId of picked) store.texts.delete(pageId);
  store.extracts.clear();
  store.packs.clear();
  return picked;
}
/** The earlier copy's record as the replay book reads it after the sweep: every reader's answer named a saved reply that is gone. */
function recordAfterSweep(attempts: readonly RecordedAttempt[]): RecordedAttempt[] {
  return attempts.map((attempt) => ({ ...attempt, attemptId: attempt.ledgerEntryRef, charged: true,
    ...(READER.test(attempt.callSiteKey) && attempt.outcome === "OK" ? { artifact: null, replyWiped: true } : {}) }));
}
/** The search seam as the money sees it: each charge, with the attempt id it was written with. */
function searchCharges() {
  const charges: Array<Readonly<{ outcome: string; attemptId: string | null }>> = [];
  const seam = (): WebSearchCostSeam => ({
    assertSearchAllowed: async () => undefined,
    recordSearch: async ({ outcome, attemptId }) => { charges.push({ outcome, attemptId: attemptId ?? null }); },
    releaseInFlight: () => undefined
  });
  return { seam, charges };
}
const pathView = (result: Awaited<ReturnType<typeof runWebStep>>) =>
  result.paths.map((path) => ({ status: path.status, pageIds: path.pageIds, top: path.top, labels: path.extractLabels, pack: path.packId }));

/** A first copy that read everything, then the sweep; and a second copy over the same store, with the record after the sweep. */
async function continuedAfterSweep(options: Readonly<{ search?: (base: PerplexitySearchPort) => PerplexitySearchPort }> = {}) {
  const store = memoryStore();
  const first = team();
  const firstResult = await runWebStep(stepInput({ members: membersOf(first.all), search: perplexity().port, prepare: store.prepare }));
  const firstPages = store.pages.size;
  const picked = sweep(store);
  const earlier = recordAfterSweep(recorded(first.all));
  const book = createReplayBook({ calls: recordedCalls(earlier), earlierNodes: [], credits: callCreditsOf(earlier),
    heldAttemptIds: earlier.map((attempt) => attempt.attemptId!) });
  const again = team();
  const base = perplexity();
  const money = searchCharges();
  const waivedSearches: string[] = [];
  const madeAgain: string[] = [];
  const earlierWaived: string[] = [];
  const logged: Logged = [];
  const replayed = (gateway: ProviderGateway): ProviderGateway => replayingGateway(book, gateway, () => undefined, false,
    async (_runId, ids) => { earlierWaived.push(...ids); }, async (_runId, _subject, callSiteKey) => { madeAgain.push(callSiteKey); });
  const result = await runWebStep(stepInput({ members: membersOf(again.all, replayed), search: options.search?.(base.port) ?? base.port,
    prepare: store.prepare, searchSeam: money.seam, waiveSiteSearches: async (ids) => { waivedSearches.push(...ids); },
    log: (event, detail) => { logged.push({ event, detail }); } }));
  return { store, firstResult, firstPages, picked, again, base, money, waivedSearches, madeAgain, earlierWaived, logged, result };
}

describe("a debate continued after our sweep took its web reading", () => {
  it("fetches the gone texts again, makes the gone readers' calls again, ends with the same pages read, and all of it is the site's", async () => {
    const run = await continuedAfterSweep();
    expect(run.picked.size).toBeGreaterThan(0);
    // The same web reading: the same pages, the same top pages, the same quotes' labels, and the packs written again.
    expect(pathView(run.result)).toEqual(pathView(run.firstResult));
    expect(run.result.paths.map((path) => path.status)).toEqual(["SEARCHED", "SEARCHED"]);
    expect(run.store.packs.size).toBe(2);
    expect(run.store.pages.size).toBe(run.firstPages);
    // Only the searches that had found a picked page are sent again, each once, with their own words; no page is added from them.
    const searchesOfPicked = new Set([...run.store.pages.values()].filter((row) => run.picked.has(row.pageId as string)).map((row) => row.searchId));
    expect(run.base.queries).toHaveLength(searchesOfPicked.size);
    expect(run.base.queries.every((query) => (Object.values(QUERIES) as readonly string[]).includes(query))).toBe(true);
    // Every one of their charges carries its own attempt id, and every one is the site's.
    expect(run.money.charges.map((charge) => charge.outcome)).toEqual(run.base.queries.map(() => "SUCCEEDED"));
    expect([...run.waivedSearches].sort()).toEqual(run.money.charges.map((charge) => charge.attemptId).sort());
    // Each reader call made again was made again only because of the sweep: this copy's attempts at it are the site's, and none of the
    // earlier answers' charges is given back (they stay the person's one purchase).
    const askedAgain = run.again.all.flatMap((vendor) => vendor.requests.map((request) => request.callSiteKey)).filter((key) => READER.test(key));
    expect(askedAgain.length).toBeGreaterThan(0);
    expect(new Set(run.madeAgain)).toEqual(new Set(askedAgain));
    expect(run.earlierWaived).toEqual([]);
    // The planner is answered from the record; the texts fetched again reached the readers (the pick reads no text) and no call record.
    expect(run.again.all.flatMap((vendor) => vendor.requests.map((request) => request.callSiteKey))).not.toContain("WEB:plan");
    const readings = run.again.haiku.requests.flatMap((request, at) => request.callSiteKey.startsWith("WEB:read1:") ? [run.again.haiku.bodies[at]!] : []);
    expect(readings.length).toBeGreaterThan(0);
    for (const body of readings) expect(body).toContain(CANARY);
    for (const body of [...run.again.deepseek.bodies, ...run.again.glm.bodies]) expect(body).toContain(CANARY);
    for (const vendor of run.again.all) expect(vendor.record()).not.toContain(CANARY);
    // One line per path with counts and ids only.
    const lines = run.logged.filter((line) => line.event === "WEB_RESUME_TEXTS_FETCHED");
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line.detail).toMatchObject({ fetched: line.detail.gone, changed: 0 });
    expect(JSON.stringify(lines)).not.toContain(CANARY);
  });

  it("says nothing new to the person: the step's answer has the same members as before, on every path", async () => {
    const run = await continuedAfterSweep();
    expect(Object.keys(run.result).sort()).toEqual(Object.keys(run.firstResult).sort());
    for (const [at, path] of run.result.paths.entries()) expect(Object.keys(path).sort()).toEqual(Object.keys(run.firstResult.paths[at]!).sort());
    // The searches sent again are not counted as searches the path sent (the page shows no new number).
    expect(run.result.paths.map((path) => path.searchesSent)).toEqual([0, 0]);
  });

  it("a page the web no longer gives back is left out and the debate goes on with what can be read, its id logged", async () => {
    const run = await continuedAfterSweep({ search: (base) => ({ search: async (request) => {
      const answer = await base.search(request);
      return request.query === QUERIES.a1for && answer.outcome === "FOUND"
        ? { ...answer, pages: answer.pages.filter((page) => !page.url.endsWith("-1.example/page")) } : answer;
    } }) });
    expect(run.result.paths.map((path) => path.status)).toEqual(["SEARCHED", "SEARCHED"]);
    const line = run.logged.find((entry) => entry.event === "WEB_RESUME_TEXTS_FETCHED" && Array.isArray(entry.detail.missingPageIds));
    expect(line).toBeDefined();
    const missing = line!.detail.missingPageIds as string[];
    expect(missing).toHaveLength(1);
    expect(run.result.paths[0]!.pageIds).not.toContain(missing[0]);
    expect(run.firstResult.paths[0]!.pageIds).toContain(missing[0]);
    expect(run.result.paths[0]!.packId).not.toBeNull();
  });

  it("a page whose text changed since is read as it is now: its reference names the new text, held in memory only, and the debate goes on", async () => {
    const run = await continuedAfterSweep({ search: (base) => ({ search: async (request) => {
      const answer = await base.search(request);
      return request.query === QUERIES.a2for && answer.outcome === "FOUND"
        ? { ...answer, pages: answer.pages.map((page) => ({ ...page, text: `${page.text} Updated since.`, textChars: page.textChars + 14 })) } : answer;
    } }) });
    expect(run.result.paths.map((path) => path.status)).toEqual(["SEARCHED", "SEARCHED"]);
    expect(run.logged.some((entry) => entry.event === "WEB_RESUME_TEXTS_FETCHED" && (entry.detail.changed as number) > 0)).toBe(true);
    expect([...run.again.haiku.bodies, ...run.again.deepseek.bodies, ...run.again.glm.bodies].some((body) => body.includes("Updated since."))).toBe(true);
    // Not stored: the store's texts are only the ones it kept.
    for (const pageId of run.picked) expect(run.store.texts.has(pageId)).toBe(false);
  });
});

describe("a resumed path whose other pages' texts went after 30 idle days (0133's sweep), its quotes and pack still kept", () => {
  it("fetches those texts again at the site's cost, every reader call replays from the record, and the path ends as it was", async () => {
    const store = memoryStore();
    const first = team();
    const firstResult = await runWebStep(stepInput({ members: membersOf(first.all), search: perplexity().port, prepare: store.prepare }));
    const picked = new Set([...store.picks.values()].flat());
    const others = [...store.texts.keys()].filter((pageId) => !picked.has(pageId));
    expect(others.length).toBeGreaterThan(0);
    for (const pageId of others) store.texts.delete(pageId);
    const book = createReplayBook({ calls: recordedCalls(recorded(first.all)), earlierNodes: [] });
    const again = team();
    const base = perplexity();
    const money = searchCharges();
    const waived: string[] = [];
    const result = await runWebStep(stepInput({ members: membersOf(again.all, (gateway) => replayingGateway(book, gateway)), search: base.port,
      prepare: store.prepare, searchSeam: money.seam, waiveSiteSearches: async (ids) => { waived.push(...ids); } }));
    expect(pathView(result)).toEqual(pathView(firstResult));
    expect(again.all.reduce((sum, vendor) => sum + vendor.bodies.length, 0)).toBe(0);
    const searchesOfOthers = new Set([...store.pages.values()].filter((row) => others.includes(row.pageId as string)).map((row) => row.searchId));
    expect(base.queries).toHaveLength(searchesOfOthers.size);
    expect([...waived].sort()).toEqual(money.charges.map((charge) => charge.attemptId).sort());
  });
});

describe("the store's room for a quote, a reading and a pack (0132's CHECKs)", () => {
  it("sealedWithinRoom keeps the most items from the first that fit, seals once when all fit, and is null when not even none fit", () => {
    const sealedOf = (size: number): WebSealed => ({ envelope: { pad: "x".repeat(size) } as never, attestation: Buffer.alloc(32) });
    const made: number[] = [];
    const make = (kept: readonly number[]) => { made.push(kept.length); return sealedOf(1_000 * kept.length); };
    const items = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(sealedWithinRoom(items, 100_000, make)?.kept).toBe(10);
    expect(made).toEqual([10]);
    const fitted = sealedWithinRoom(items, 5_000, make)!;
    expect(fitted.kept).toBe(4);
    expect(webStoredRowBytes(fitted.sealed)).toBeLessThanOrEqual(5_000);
    expect(webStoredRowBytes(sealedOf(1_000 * 5))).toBeGreaterThan(5_000);
    expect(sealedWithinRoom(items, 100, make)).toBeNull();
    expect(WEB_STORED_ROW_ROOM).toEqual({ extract: 65_536, reading: 65_536, pack: 262_144 });
  });

  it("a pack past its room keeps the quotes that fit, in order, writes only those, and logs how many it left out", async () => {
    const store = memoryStore();
    // The run's key in this test makes a pack's row grow by 100 KB per quote it carries, so three quotes are past 256 KiB.
    const padded = (carrier: string, primaryKey: string, value: unknown): WebSealed => {
      const sealed = CIPHER.seal(carrier, primaryKey, value);
      if (carrier !== "identity.web_pack") return sealed;
      const quotes = (value as { extracts: unknown[] }).extracts.length;
      return { ...sealed, envelope: { ...sealed.envelope, pad: "x".repeat(100_000 * quotes) } as never };
    };
    const prepare = async (): Promise<WebStepPorts> => {
      const ports = await store.prepare();
      return { ...ports, cipher: { ...ports.cipher, seal: padded as WebStepPorts["cipher"]["seal"] } };
    };
    const logged: Logged = [];
    const result = await runWebStep(stepInput({ members: membersOf(team().all), search: perplexity().port, prepare,
      log: (event, detail) => { logged.push({ event, detail }); } }));
    expect(result.paths.map((path) => path.status)).toEqual(["SEARCHED", "SEARCHED"]);
    expect(result.paths.map((path) => path.extractLabels)).toEqual([["S1-1", "S1-2"], ["S2-1", "S2-2"]]);
    for (const row of store.packs.values()) {
      expect(row.extractLabels).toHaveLength(2);
      expect((openedValue(row.pack as WebSealed) as { extracts: unknown[] }).extracts).toHaveLength(2);
    }
    expect([...store.extracts.values()].map((row) => row.label).sort()).toEqual(["S1-1", "S1-2", "S2-1", "S2-2"]);
    expect(logged.filter((line) => line.event === "WEB_STORED_ROOM_CUT").map((line) => line.detail))
      .toEqual([0, 1].map((path) => ({ runId: expect.any(String), path, quotes: 0, packQuotes: 1, packLeads: 0, readingLeads: 0 })));
  });

  it("a quote past its own row's room is left out and the labels run on over the ones kept", async () => {
    const store = memoryStore();
    let padNext = true;
    // The first quote sealed for path 1 is past 64 KiB; every other row is as usual.
    const padded = (carrier: string, primaryKey: string, value: unknown): WebSealed => {
      const sealed = CIPHER.seal(carrier, primaryKey, value);
      if (carrier !== "identity.web_extract" || !padNext) return sealed;
      padNext = false;
      return { ...sealed, envelope: { ...sealed.envelope, pad: "x".repeat(70_000) } as never };
    };
    const prepare = async (): Promise<WebStepPorts> => {
      const ports = await store.prepare();
      return { ...ports, cipher: { ...ports.cipher, seal: padded as WebStepPorts["cipher"]["seal"] } };
    };
    const logged: Logged = [];
    const result = await runWebStep(stepInput({ members: membersOf(team().all), search: perplexity().port, prepare,
      log: (event, detail) => { logged.push({ event, detail }); } }));
    expect(result.paths.map((path) => path.status)).toEqual(["SEARCHED", "SEARCHED"]);
    const cutLines = logged.filter((line) => line.event === "WEB_STORED_ROOM_CUT").map((line) => line.detail);
    expect(cutLines).toEqual([expect.objectContaining({ quotes: 1, packQuotes: 0 })]);
    const cutPath = cutLines[0]!.path as number;
    expect(result.paths[cutPath]!.extractLabels).toEqual([`S${String(cutPath + 1)}-1`, `S${String(cutPath + 1)}-2`]);
    expect(result.paths[1 - cutPath]!.extractLabels).toHaveLength(3);
  });
});
