// tests/unit/web-step-replay.test.ts
// W3-1 (Perplexity plan 2026-10-30): a run killed after reader 1 and claimed again. The second copy finds its stored
// searches and pages, searches nothing again, sends byte-identical prompts (the replay book's fingerprint, fence and
// canary masked), so the planner, reader 1 and the pick are answered from the record and paid once; readers 2 and 3,
// never sent before the kill, are sent now with the page texts rebuilt from the store (the real sent form of W3-0), and
// still no call record holds a page text. Made-up pages, scripted vendors behind the real gateway.
import { describe, expect, it } from "vitest";
import type { WebSearchCostSeam } from "@debateai/budget";
import type { WebSealed } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { readPromptFrame, type PerplexitySearchPort, type PromptPacket, type ProviderCallRequest, type ProviderGateway } from "@debateai/providers";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import { createReplayBook, recordedCalls, replayingGateway, type RecordedAttempt } from "../../apps/runner/src/run-replay.js";
import { runWebStep, type WebStepPathsMode } from "../../apps/runner/src/web-step.js";
import {
  CANARY, membersOf, memoryStore, openedValue, perplexity, recorded, retainedWorld, searchMoney, stepInput, team, type Behaviour, type Vendor
} from "../support/web-step-world.js";

class Killed extends Error {}
const killedAtReadersTwoAndThree = (gateway: ProviderGateway): ProviderGateway => ({ call: async (request) => {
  if (request.callSiteKey.startsWith("WEB:read-top:")) throw new Killed("the claim was lost");
  return gateway.call(request);
} });

describe("W3-1 a run killed after reader 1 and claimed again", () => {
  it("pays no search and no reader twice, and sends byte-identical prompts", async () => {
    const store = memoryStore();
    const first = team();
    const firstSearch = perplexity();
    const firstMoney = searchMoney();
    await expect(runWebStep(stepInput({ members: membersOf(first.all, killedAtReadersTwoAndThree), search: firstSearch.port,
      prepare: store.prepare, searchSeam: firstMoney.seam, abandon: (error) => error instanceof Killed }))).rejects.toBeInstanceOf(Killed);
    expect(firstSearch.queries).toHaveLength(4);
    expect(firstMoney.charged).toHaveLength(4);
    expect(first.deepseek.bodies.length + first.glm.bodies.length).toBe(0);
    const firstHaikuCalls = first.haiku.bodies.length;
    expect(firstHaikuCalls).toBeGreaterThan(1);
    expect(store.pages.size).toBe(8);
    expect(store.packs.size).toBe(0);

    // Claimed again: the same store, the earlier copy's call records as the replay book, fresh vendors.
    const book = createReplayBook({ calls: recordedCalls(recorded(first.all)), earlierNodes: [] });
    const again = team();
    const againSearch = perplexity();
    const againMoney = searchMoney();
    const asked: ProviderCallRequest[] = [];
    const replayed = (gateway: ProviderGateway): ProviderGateway => {
      const inner = replayingGateway(book, gateway);
      return { call: async (request) => { asked.push(request); return inner.call(request); } };
    };
    const result = await runWebStep(stepInput({ members: membersOf(again.all, replayed),
      search: againSearch.port, prepare: store.prepare, searchSeam: againMoney.seam }));

    expect(result.paths.map((path) => [path.status, path.code])).toEqual([["SEARCHED", null], ["SEARCHED", null]]);
    // Nothing searched or charged again; the planner, reader 1 and the pick replayed: Haiku's vendor never called.
    expect({ searches: againSearch.queries.length, charged: againMoney.charged.length, admitted: againMoney.admitted() })
      .toEqual({ searches: 0, charged: 0, admitted: 0 });
    expect(again.haiku.bodies).toHaveLength(0);
    expect(again.qwen.bodies).toHaveLength(0);
    // Byte-identical: every Haiku request of the second copy has the fingerprint of the first copy's.
    const fingerprints = (requests: readonly ProviderCallRequest[]) => requests.map((request) =>
      `${request.callSiteKey}|${canonicalPromptFingerprint(request.packet.messages)}`).sort();
    const againHaiku = asked.filter((request) => request.providerRef === "ref-haiku");
    expect(againHaiku.length).toBe(first.haiku.requests.length);
    expect(fingerprints(againHaiku)).toEqual(fingerprints(first.haiku.requests));
    // Readers 2 and 3 are sent now, each once per path, the texts rebuilt from the store; their records hold none.
    expect(again.deepseek.bodies.length + again.glm.bodies.length).toBe(4);
    for (const body of [...again.deepseek.bodies, ...again.glm.bodies]) expect(body).toContain(CANARY);
    for (const entry of again.all) expect(entry.record()).not.toContain(CANARY);
    // The second copy wrote the same rows (ALREADY) and finished the packs.
    expect(store.searches.size).toBe(4);
    expect(store.pages.size).toBe(8);
    expect(store.packs.size).toBe(2);
    expect(result.paths.map((path) => path.extractLabels)).toEqual([["S1-1", "S1-2", "S1-3"], ["S2-1", "S2-2", "S2-3"]]);
  });

  it("a third copy after everything was done replays every call: no vendor is called at all", async () => {
    const store = memoryStore();
    const first = team();
    await runWebStep(stepInput({ members: membersOf(first.all), search: perplexity().port, prepare: store.prepare }));
    const book = createReplayBook({ calls: recordedCalls(recorded(first.all)), earlierNodes: [] });
    const again = team();
    const search = perplexity();
    const result = await runWebStep(stepInput({ members: membersOf(again.all, (gateway) => replayingGateway(book, gateway)),
      search: search.port, prepare: store.prepare }));
    expect(result.paths.map((path) => path.status)).toEqual(["SEARCHED", "SEARCHED"]);
    expect(again.all.reduce((sum, entry) => sum + entry.bodies.length, 0)).toBe(0);
    expect(search.queries).toHaveLength(0);
  });
});

/* ----------------------------------------------------------------- the end game, stage 2, Task 23b: the web reading is over */

/** Two paths, each planning a search for and one against, named by its own words. */
const PATHS = [{ pathNo: 1, pathRef: "b1", chosen: "Queues" }, { pathNo: 2, pathRef: "b2", chosen: "Buses" }] as const;
const modeOf = (over: Partial<WebStepPathsMode> = {}): WebStepPathsMode => ({ origin: "START", cap: 8, alreadyInvestigated: "", reuse: null,
  purposeLines: null, paths: PATHS, ...over });
const chosenIn = (packet: PromptPacket): string => readPromptFrame(packet).fields.find((field) => field.name === "chosen")!.content.toLowerCase();
const plans = (packet: PromptPacket): string => JSON.stringify({ country: null, needs_search: true, reason: null, pace: "normal",
  searches: [{ side: "for", local: false, query: `${chosenIn(packet)} report` }, { side: "against", local: false, query: `${chosenIn(packet)} doubts` }] });
/** The same, but path 2's planner is answered by nobody. */
const plansPathOneOnly = (packet: PromptPacket): string => chosenIn(packet).includes("buses") ? "{{ not a reply at all" : plans(packet);
const everyPlanner = (planner: NonNullable<Behaviour["planner"]>, over: Behaviour = {}) => ({ haiku: { planner, ...over }, deepseek: { planner, ...over }, glm: { planner, ...over }, qwen: { planner, ...over } });

/** The money of the searches: the first `refused` are refused before they are sent; every other charge by its attempt, and those the site took over. */
function money(refused = 0) {
  let left = refused;
  const charges: string[] = [];
  const site: string[] = [];
  const seam = (): WebSearchCostSeam => ({
    assertSearchAllowed: async () => { if (left > 0) { left -= 1; throw new TypedDomainError("RUN_COST_ENVELOPE_ROOM_KEPT", "test: no room for this search now"); } return undefined; },
    recordSearch: async ({ attemptId }) => { charges.push(attemptId ?? "PERSON"); },
    releaseInFlight: () => undefined
  });
  return { searchSeam: seam, waiveSiteSearches: async (ids: readonly string[]) => { site.push(...ids); },
    onThePerson: () => charges.filter((attemptId) => !site.includes(attemptId)).length, onTheSite: () => site.length };
}
type World = ReturnType<typeof retainedWorld>;
type Copy = Readonly<{ world: World; mode?: Partial<WebStepPathsMode>; ais?: Partial<Record<"haiku" | "deepseek" | "glm" | "qwen", Behaviour>>; earlier?: readonly RecordedAttempt[];
  refused?: number; search?: (base: PerplexitySearchPort) => PerplexitySearchPort; over?: Partial<Parameters<typeof stepInput>[0]> }>;
/** One copy of a path debate's web step: what it asked anew (a call read back from an earlier copy's record is none), sent, was charged for and wrote. */
async function copyOf({ world, mode = {}, ais = everyPlanner(plans), earlier = [], refused = 0, search = (base) => base, over = {} }: Copy) {
  const vendors = team(ais);
  const engine = perplexity();
  const paid = money(refused);
  const book = createReplayBook({ calls: recordedCalls(earlier), earlierNodes: [] });
  const logged: string[] = [];
  world.store.writes.length = 0;
  const result = await runWebStep(stepInput({ members: membersOf(vendors.all, (gateway) => replayingGateway(book, gateway)), search: search(engine.port), prepare: world.prepare,
    pathsMode: modeOf(mode), searchSeam: paid.searchSeam, waiveSiteSearches: paid.waiveSiteSearches, log: (event) => { logged.push(event); }, ...over }));
  const sites = vendors.all.flatMap((vendor: Vendor) => vendor.requests.map((request) => request.callSiteKey));
  return { result, vendors, logged, searches: engine.queries, person: paid.onThePerson(), site: paid.onTheSite(),
    planners: sites.filter((site) => site.startsWith("WEB:plan")), readers: sites.filter((site) => !site.startsWith("WEB:plan")),
    record: [...earlier, ...recorded(vendors.all)], writes: [...world.store.writes] };
}
/** Every stored pack as it stands, by its path. */
const packsIn = (world: World) => Object.fromEntries([...world.store.packs.values()].map((row) => [row.pathRef as string, openedValue(row.pack as WebSealed)]));
const packIds = (copy: Awaited<ReturnType<typeof copyOf>>) => copy.result.paths.map((path) => path.packId);
const ARGUED = { argued: true } as const;

describe("Task 23b: a path debate that has begun to argue never reads the web again", () => {
  it("carries every path's stored pack as it stands: nobody is asked, nothing is sent, charged or written", async () => {
    const world = retainedWorld();
    const first = await copyOf({ world });
    const packs = packsIn(world);
    expect(Object.keys(packs)).toEqual(["b1", "b2"]);
    // Not even from the record: this copy holds none, and its AIs would plan, read and copy otherwise.
    const later = await copyOf({ world, mode: ARGUED, ais: everyPlanner(plansPathOneOnly, { topExtracts: () => [CANARY] }) });
    expect([later.planners, later.readers, later.searches, later.person, later.site, later.writes]).toEqual([[], [], [], 0, 0, []]);
    expect(packsIn(world)).toEqual(packs);
    expect(packIds(later)).toEqual(packIds(first));
    expect(later.result.paths.map((path) => [path.status, path.top, path.extractLabels, [...path.pageIds].sort()]))
      .toEqual(first.result.paths.map((path) => [path.status, path.top, path.extractLabels, [...path.pageIds].sort()]));
  });

  it("a search it had planned and never sent stays unsent, and a path without a plan gets none", async () => {
    const [unsent, unplanned] = [retainedWorld(), retainedWorld()];
    const one = await copyOf({ world: unsent, refused: 1 });
    expect([one.searches.length, one.person]).toEqual([3, 3]);
    const two = await copyOf({ world: unplanned, ais: everyPlanner(plansPathOneOnly) });
    expect(packIds(two)).toEqual([expect.any(String), null]);
    const [packsOne, packsTwo] = [packsIn(unsent), packsIn(unplanned)];
    const goOn = async (world: World, earlier: readonly RecordedAttempt[]) => {
      const later = await copyOf({ world, mode: ARGUED, earlier });
      return { planners: later.planners.length, readers: later.readers.length, searches: later.searches.length, person: later.person, packs: packsIn(world) };
    };
    const nothing = { planners: 0, readers: 0, searches: 0, person: 0 };
    expect.soft(await goOn(unsent, one.record)).toEqual({ ...nothing, packs: packsOne });
    expect.soft(await goOn(unplanned, two.record)).toEqual({ ...nothing, packs: packsTwo });
  });

  it("a path that kept no pack keeps none, whoever would read its pages now", async () => {
    // Readers 2 and 3 found nothing in the top pages of path 2: it argued without sources.
    const nothingOnBuses = { topGrade: (text: string) => text.includes("buses") ? 0 : 3 };
    const world = retainedWorld();
    const first = await copyOf({ world, ais: everyPlanner(plans, nothingOnBuses) });
    expect(packIds(first)).toEqual([expect.any(String), null]);
    const later = await copyOf({ world, mode: ARGUED, ais: everyPlanner(plans) });
    expect([later.planners, later.readers, later.searches, later.writes, packIds(later)]).toEqual([[], [], [], [], packIds(first)]);
    // Its pack was refused by the store after its quotes were written: it argued without one, and gets none halfway.
    const refusedPack = retainedWorld();
    await copyOf({ world: refusedPack });
    const packOfTwo = [...refusedPack.store.packs].find(([, row]) => row.pathRef === "b2")![0];
    refusedPack.store.packs.delete(packOfTwo);
    const after = await copyOf({ world: refusedPack, mode: ARGUED });
    expect([after.readers, after.searches, after.writes, packIds(after)[1], Object.keys(packsIn(refusedPack))]).toEqual([[], [], [], null, ["b1"]]);
  });

  /** A long first sentence on every page, so that a quote is longer than the 120 characters a page shows. */
  const long = (base: PerplexitySearchPort): PerplexitySearchPort => ({ search: async (request) => {
    const answer = await base.search(request);
    return answer.outcome !== "FOUND" ? answer : { ...answer, pages: answer.pages.map((page) => ({ ...page,
      text: `The harbour authority's survey of ${page.title ?? ""} counted every rider on every crossing over a whole year and found the queues grew each winter morning. ${page.text}` })) };
  } });

  it("after our sweep it goes on from the stored picks and quotes: short quotes ask nobody", async () => {
    const world = retainedWorld();
    await copyOf({ world });
    const packs = packsIn(world);
    world.sweep();
    const later = await copyOf({ world, mode: ARGUED });
    expect([later.planners, later.readers, later.searches, later.person, later.site]).toEqual([[], [], [], 0, 0]);
    expect(packsIn(world)).toEqual(packs);
  });

  it("after our sweep a quote it had cut is found whole again, so every round finds the sources it was asked with: no planner, no choice of pages, all of it the site's", async () => {
    const world = retainedWorld();
    await copyOf({ world, search: long });
    const packs = packsIn(world);
    world.sweep();
    const later = await copyOf({ world, mode: ARGUED, search: long });
    expect(packsIn(world)).toEqual(packs);
    expect([later.planners, later.readers.filter((site) => !site.startsWith("WEB:read-top:"))]).toEqual([[], []]);
    expect(later.readers.length).toBeGreaterThan(0);
    // The texts our sweep took come back only with the searches that found them, sent again in their own words from their own rows.
    expect([...later.searches].sort()).toEqual([...new Set([...world.store.searches.values()].map((row) => (openedValue(row.words as WebSealed) as { query: string }).query))].sort());
    expect([later.person, later.site]).toEqual([0, later.searches.length]);
  });

  it("Free opens nothing and searches nothing, argued or not; the web switched off keeps the packs a debate argues from", async () => {
    const world = retainedWorld();
    await copyOf({ world });
    const packs = packsIn(world);
    const opened = world.store.prepared();
    const free = await copyOf({ world, mode: ARGUED, over: { planId: "FREE" } });
    expect([free.result.plan, packIds(free), free.planners, free.searches, world.store.prepared()]).toEqual(["NOT_ON_PLAN", [null, null], [], [], opened]);
    const off = await copyOf({ world, mode: ARGUED, over: { webSwitchedOn: false } });
    expect([off.planners, off.searches, packIds(off).every((id) => id !== null)]).toEqual([[], [], true]);
    expect(packsIn(world)).toEqual(packs);
  });
});
