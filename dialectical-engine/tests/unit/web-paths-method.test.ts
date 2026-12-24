// tests/unit/web-paths-method.test.ts
// V4 start step, Task 48 (spec 2026-11-03 §4.3, as amended 4 Nov, read-d3): web search per path. On a path debate each chosen
// path has its own planner (the dig planner, web.plan-dig.v4, word for word), all at once, at WEB:plan:<n>; each path
// searches under its own path_ref b<n> and keeps its own pack; every leg reads every path's pack, each labelled by its path's
// title. The planner reads the question with the person's stored lines it does not already say, the answers counted as said
// (the page writes them into the line as sentences), so none reaches it twice. Scripted vendors behind the real gateway;
// made-up figures and pages.
import { describe, expect, it } from "vitest";
import { questionWithPurposeLines, type PurposeLines } from "@debateai/contract";
import {
  WEB_DIG_PLANNER_RESULT_CONTRACT_ID, WEB_DIG_PLANNER_RESULT_PROMPT_CONTRACT, WEB_DIG_PLANNER_V4_CONTRACT_ID, WEB_DIG_PLANNER_V4_PROMPT_CONTRACT,
  WEB_PICK_V2_CONTRACT_ID, WEB_READ_ALL_EXAMPLE_CONTRACT_ID, WEB_READ_ALL_RESULT_CONTRACT_ID, WEB_READ_ALL_RESULT_PROMPT_CONTRACT, WEB_READ_ALL_V3_CONTRACT_ID,
  WEB_READ_TOP_EXAMPLE_CONTRACT_ID, WEB_READ_TOP_RESULT_CONTRACT_ID, WEB_READ_TOP_RESULT_PROMPT_CONTRACT, WEB_READ_TOP_V2_CONTRACT_ID, framedJudgePromptForTest, type JudgeLeg
} from "@debateai/judgement";
import { LENGTH_GUIDANCE_START, type LengthGuide } from "@debateai/kernel";
import { createPerplexitySearchPort, readPromptFrame, type PerplexitySearchPort, type PromptPacket, type ProviderGateway } from "@debateai/providers";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import { addressKey, selectPathPages } from "../../packages/evidence/src/host-filter.js";
import { questionWithPurposeLines as apiQuestionWithPurposeLines } from "../../apps/api/src/purpose-lines.js";
import { pathChosenText, type WebPathsPlannerPath } from "../../apps/runner/src/web-planner.js";
import { debateWebPacks, legWithWebSources, pathsPackShares, webSourcesText, type WebPack } from "../../apps/runner/src/web-packs.js";
import type { WebReuseSource } from "../../apps/runner/src/web-reuse.js";
import { callCreditsOf, createReplayBook, recordedCalls, replayingGateway, type RecordedAttempt } from "../../apps/runner/src/run-replay.js";
import { runWebStep, webStepRowId, type WebStepPathsMode, type WebStepPorts } from "../../apps/runner/src/web-step.js";
import { CANARY, RUN_ID, membersOf, memoryStore, openedValue, recorded, stepInput, team, type Team } from "../support/web-step-world.js";

const Q = "Should Cluj build a second tram line?";
/** The line as the v2 page sends it: the person's words, a blank line, then each answer as a sentence. */
const LINE = `${Q}\n\nIn the north.`;
const LINES: PurposeLines = { place: "Cluj, Romania", answers: [{ question: "Which region?", answer: "The north" }] };
const TITLES = ["Costs", "Riders", "Traffic", "Air", "Jobs", "Land", "Time"] as const;

const pathOf = (no: number): WebPathsPlannerPath => {
  const title = TITLES[no - 1]!;
  return { pathNo: no, pathRef: `b${String(no)}`,
    chosen: pathChosenText({ question: `What does the ${title.toLowerCase()} angle show about the tram?`, viewpoints: [{ title }, { title: null }] }) };
};
const pathsOf = (count: number): readonly WebPathsPlannerPath[] => Array.from({ length: count }, (_, at) => pathOf(at + 1));
const modeOf = (count: number, overrides: Partial<WebStepPathsMode> = {}): WebStepPathsMode =>
  ({ origin: "START", cap: 4 * count, paths: pathsOf(count), alreadyInvestigated: "", reuse: null, purposeLines: LINES, ...overrides });

const frameOf = (body: string) => readPromptFrame({ messages: (JSON.parse(body) as { messages: PromptPacket["messages"] }).messages });
const fieldOf = (body: string, name: string): string | undefined => frameOf(body).fields.find((entry) => entry.name === name)?.content;
const plannersOf = (bodies: readonly string[]) => bodies.filter((body) => frameOf(body).contractId === WEB_DIG_PLANNER_V4_CONTRACT_ID);
const chosenIn = (packet: PromptPacket): string => readPromptFrame(packet).fields.find((entry) => entry.name === "chosen")?.content ?? "";
/** The path's title, the chosen words' second line. */
const titleIn = (packet: PromptPacket): string => chosenIn(packet).split("\n")[1] ?? "";

type Search = Readonly<{ side?: "for" | "against"; local?: boolean; query: string }>;
const reply = (searches: readonly Search[], country: string | null = null) => JSON.stringify({ country, needs_search: true, reason: null, pace: "normal",
  searches: searches.map((search) => ({ side: search.side ?? "for", local: search.local ?? false, query: search.query })) });
const pair = (query: string, local = false) => [{ side: "for" as const, local, query }, { side: "against" as const, local, query: `${query} doubts` }];
const noSearch = (reason: string) => JSON.stringify({ country: null, needs_search: false, reason, pace: null, searches: [] });
const englishPlans = (packet: PromptPacket) => reply(pair(`${titleIn(packet).toLowerCase()} tram report`));
const fourPlans = (country: string | null) => (packet: PromptPacket) => {
  const word = titleIn(packet).toLowerCase();
  return reply([...pair(`${word} tram report`), ...pair(`${word} tramvai raport`, true)], country);
};

/** Perplexity behind the real adapter: what each search asked for, and two made-up pages for it. */
function perplexity() {
  const asked: { query: string; results: number }[] = [];
  const fetchStub = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { query: string; max_results: number };
    asked.push({ query: body.query, results: body.max_results });
    const slug = body.query.toLowerCase().replace(/[^a-z]+/gu, "-");
    const results = [1, 2].map((rank) => ({ title: `${body.query} ${String(rank)}`, url: `https://${slug}-${String(rank)}.example/page`,
      snippet: `The ${body.query} page counts ${String(rank * 7)} thousand riders.\n${CANARY}`, date: "2026-03-01", last_updated: null }));
    return new Response(JSON.stringify({ id: "s", results }), { status: 200 });
  }) as typeof fetch;
  return { asked, port: createPerplexitySearchPort({ fetch: fetchStub, selectPages: (pages) => selectPathPages(pages, new Set()), timeLimitMs: 50 }) };
}

describe("Task 48: one planner per path, the approved dig planner, all at once", () => {
  it("five paths: five web.plan-dig.v4 calls at WEB:plan:1..5, each reading the question with the place once and the answer once", async () => {
    const ais = team({ haiku: { planner: englishPlans } });
    const search = perplexity();
    const result = await runWebStep(stepInput({ members: membersOf(ais.all), search: search.port, prepare: memoryStore().prepare,
      question: LINE, pathsMode: modeOf(5) }));
    const planners = plannersOf(ais.haiku.bodies);
    expect(planners).toHaveLength(5);
    for (const body of planners) {
      expect(fieldOf(body, "question")).toBe(`${Q}\n\nIn the north.\n\nCluj, Romania`);
      expect(fieldOf(body, "country")).toBeUndefined();
      expect(fieldOf(body, "already_investigated")).toBe("");
    }
    expect(planners.map((body) => fieldOf(body, "chosen")).sort()).toEqual(pathsOf(5).map((path) => path.chosen).sort());
    expect(ais.haiku.requests.filter((request) => request.callSiteKey.startsWith("WEB:plan")).map((request) => request.callSiteKey).sort())
      .toEqual(["WEB:plan:1", "WEB:plan:2", "WEB:plan:3", "WEB:plan:4", "WEB:plan:5"]);
    expect(result.plan).toBe("PLANNED");
    expect(result.paths.map((path) => [path.pathRef, path.status])).toEqual(["b1", "b2", "b3", "b4", "b5"].map((ref) => [ref, "SEARCHED"]));
    expect(search.asked).toHaveLength(10);
  });

  it("the question text is the question check's: without the option the answer is added again (today's bytes); the API's name is the same function", () => {
    expect(questionWithPurposeLines(LINE, LINES)).toBe(`${LINE}\n\nCluj, Romania\nWhich region? The north.`);
    expect(questionWithPurposeLines(LINE, LINES, { answersSaid: true })).toBe(`${LINE}\n\nCluj, Romania`);
    expect(questionWithPurposeLines(Q, null)).toBe(Q);
    expect(questionWithPurposeLines(Q, undefined)).toBe(Q);
    expect(apiQuestionWithPurposeLines).toBe(questionWithPurposeLines);
  });

  it("no stored lines: the planner reads the question alone; a line the question already says is not repeated", async () => {
    const bare = team({ haiku: { planner: englishPlans } });
    await runWebStep(stepInput({ members: membersOf(bare.all), search: perplexity().port, prepare: memoryStore().prepare,
      question: Q, pathsMode: modeOf(2, { purposeLines: null }) }));
    expect(plannersOf(bare.haiku.bodies).map((body) => fieldOf(body, "question"))).toEqual([Q, Q]);
    const said = `${Q}\n\nIn Cluj, Romania, in the north.`;
    const once = team({ haiku: { planner: englishPlans } });
    await runWebStep(stepInput({ members: membersOf(once.all), search: perplexity().port, prepare: memoryStore().prepare,
      question: said, pathsMode: modeOf(2, { purposeLines: { place: "Cluj, Romania", time: "By 2030" } }) }));
    expect(plannersOf(once.haiku.bodies).map((body) => fieldOf(body, "question"))).toEqual([`${said}\n\nBy 2030`, `${said}\n\nBy 2030`]);
  });

  it("a dig without pathsMode is unchanged: its planners read the run's line byte for byte, under dig-pick-<n>", async () => {
    const picks = [{ pickNo: 1, text: "Riders in the north." }, { pickNo: 2, text: "The tram's running cost." }];
    const ais = team({ haiku: { planner: (packet) => reply(pair(`${chosenIn(packet).split(" ")[1]!.toLowerCase()} tram study`)) } });
    const store = memoryStore();
    const result = await runWebStep(stepInput({ members: membersOf(ais.all), search: perplexity().port, prepare: store.prepare,
      question: LINE, dig: { picks, alreadyInvestigated: "[]", reuse: null } }));
    expect(plannersOf(ais.haiku.bodies).map((body) => fieldOf(body, "question"))).toEqual([LINE, LINE]);
    expect(ais.haiku.requests.filter((request) => request.callSiteKey.startsWith("WEB:plan")).map((request) => request.callSiteKey).sort())
      .toEqual(["WEB:plan:1", "WEB:plan:2"]);
    expect([...new Set([...store.searches.values()].map((row) => row.pathRef))].sort()).toEqual(["dig-pick-1", "dig-pick-2"]);
    expect(result.dig).toBeDefined();
  });
});

describe("Task 48: the country (spec §4.3, ruling of 30 Oct)", () => {
  it("with the step-2 code RO, every path's planner is told RO and a path planning a local pair keeps it", async () => {
    const ais = team({ haiku: { planner: fourPlans("HU") } });
    const store = memoryStore();
    await runWebStep(stepInput({ members: membersOf(ais.all), search: perplexity().port, prepare: store.prepare,
      question: LINE, placeCountry: "RO", pathsMode: modeOf(3) }));
    const planners = plannersOf(ais.haiku.bodies);
    expect(planners).toHaveLength(3);
    for (const body of planners) expect(fieldOf(body, "country")).toBe("RO");
    const local = [...store.searches.values()].filter((row) => row.languageKind === "local");
    expect(local.map((row) => [row.pathRef, row.country]).sort()).toEqual(
      ["b1", "b1", "b2", "b2", "b3", "b3"].map((ref) => [ref, "RO"]));
  });

  it("with no code, no country field; a planner naming RO keeps RO after code's salvage", async () => {
    const ais = team({ haiku: { planner: fourPlans("RO") } });
    const store = memoryStore();
    await runWebStep(stepInput({ members: membersOf(ais.all), search: perplexity().port, prepare: store.prepare,
      question: LINE, placeCountry: null, pathsMode: modeOf(2) }));
    for (const body of plannersOf(ais.haiku.bodies)) expect(fieldOf(body, "country")).toBeUndefined();
    const local = [...store.searches.values()].filter((row) => row.languageKind === "local");
    expect(local.map((row) => [row.pathRef, row.country, row.language]).sort()).toEqual(
      [["b1", "RO", "ro"], ["b1", "RO", "ro"], ["b2", "RO", "ro"], ["b2", "RO", "ro"]]);
  });
});

describe("Task 48: each path its own decision, its own searches and its own pack", () => {
  it("one path answering NO_SEARCH_PLANNED leaves the other paths' searches and packs untouched", async () => {
    const all = memoryStore();
    await runWebStep(stepInput({ members: membersOf(team({ haiku: { planner: englishPlans } }).all), search: perplexity().port,
      prepare: all.prepare, question: LINE, pathsMode: modeOf(5) }));
    const planner = (packet: PromptPacket) => titleIn(packet) === "Traffic" ? noSearch("Traffic here turns on what the town values.") : englishPlans(packet);
    const store = memoryStore();
    const input = stepInput({ members: membersOf(team({ haiku: { planner } }).all), search: perplexity().port, prepare: store.prepare,
      question: LINE, pathsMode: modeOf(5) });
    const result = await runWebStep(input);
    expect(result.paths.map((path) => [path.pathRef, path.status])).toEqual([["b1", "SEARCHED"], ["b2", "SEARCHED"], ["b3", "NO_SEARCH_PLANNED"],
      ["b4", "SEARCHED"], ["b5", "SEARCHED"]]);
    expect(input.planStatuses[0]!.map((entry) => [entry.pathId, entry.status, entry.reason])).toEqual([["b1", "PLANNED", null], ["b2", "PLANNED", null],
      ["b3", "NO_SEARCH_PLANNED", "Traffic here turns on what the town values."], ["b4", "PLANNED", null], ["b5", "PLANNED", null]]);
    const others = (rows: ReadonlyMap<string, Record<string, unknown>>) => [...rows.entries()].filter(([, row]) => row.pathRef !== "b3")
      .map(([id, row]) => [id, row.pathRef]).sort();
    expect(others(store.searches)).toEqual(others(all.searches));
    expect(others(store.packs)).toEqual(others(all.packs));
    expect([...store.packs.values()].map((row) => row.pathRef).sort()).toEqual(["b1", "b2", "b4", "b5"]);
    expect([...store.searches.values()].some((row) => row.pathRef === "b3")).toBe(false);
  });

  it("a path whose planners all fail, or whose searches the cap cut whole, is FAILED with its own code; the others go on", async () => {
    const planner = (packet: PromptPacket) => titleIn(packet) === "Riders" ? "{{ not a reply" : englishPlans(packet);
    const input = stepInput({ members: membersOf(team({ haiku: { planner }, qwen: { planner } }).all), search: perplexity().port,
      prepare: memoryStore().prepare, question: LINE, pathsMode: modeOf(3) });
    const result = await runWebStep(input);
    expect(result.paths.map((path) => [path.pathRef, path.status, path.code])).toEqual([["b1", "SEARCHED", null],
      ["b2", "FAILED", "WEB_PLANNER_REPLY_REFUSED"], ["b3", "SEARCHED", null]]);
    expect(input.planStatuses[0]!.map((entry) => [entry.pathId, entry.status, entry.searchesToSend])).toEqual([["b1", "PLANNED", 2],
      ["b2", "FAILED", 0], ["b3", "PLANNED", 2]]);
    const capped = stepInput({ members: membersOf(team({ haiku: { planner: englishPlans } }).all), search: perplexity().port,
      prepare: memoryStore().prepare, question: LINE, pathsMode: modeOf(2, { cap: 2 }) });
    const over = await runWebStep(capped);
    expect(over.paths.map((path) => [path.pathRef, path.status, path.code])).toEqual([["b1", "SEARCHED", null], ["b2", "FAILED", "WEB_PLAN_OVER_CAP"]]);
    expect(capped.planStatuses[0]!.map((entry) => [entry.pathId, entry.status, entry.searchesToSend])).toEqual([["b1", "PLANNED", 2], ["b2", "PLANNED", 0]]);
  });

  it("Free never searches (NOT_ON_PLAN for every path), the setting off says SWITCHED_OFF: no planner, nothing opened", async () => {
    for (const [overrides, status] of [[{ planId: "FREE" as const }, "NOT_ON_PLAN"], [{ webSwitchedOn: false }, "SWITCHED_OFF"]] as const) {
      const ais = team({ haiku: { planner: englishPlans } });
      const search = perplexity();
      const store = memoryStore();
      const input = stepInput({ members: membersOf(ais.all), search: search.port, prepare: store.prepare, question: LINE,
        pathsMode: modeOf(3), ...overrides });
      const result = await runWebStep(input);
      expect(ais.haiku.bodies).toEqual([]);
      expect(search.asked).toEqual([]);
      expect(store.prepared()).toBe(0);
      expect(result.paths.map((path) => [path.pathRef, path.status])).toEqual(["b1", "b2", "b3"].map((ref) => [ref, status]));
      expect(input.planStatuses[0]!.map((entry) => [entry.pathId, entry.status])).toEqual(["b1", "b2", "b3"].map((ref) => [ref, status]));
    }
  });

  it("seven paths keep all 28 searches under a cap of 4 per path; the cap given is the one kept", async () => {
    const seven = perplexity();
    await runWebStep(stepInput({ members: membersOf(team({ haiku: { planner: fourPlans("RO") } }).all), search: seven.port,
      prepare: memoryStore().prepare, question: LINE, pathsMode: modeOf(7) }));
    expect(seven.asked).toHaveLength(28);
    expect(new Set(seven.asked.map((entry) => entry.query)).size).toBe(28);
    // Under Quick look's first-debate cap of 20 the last paths would lose their local pairs first.
    const twenty = perplexity();
    const store = memoryStore();
    await runWebStep(stepInput({ members: membersOf(team({ haiku: { planner: fourPlans("RO") } }).all), search: twenty.port,
      prepare: store.prepare, question: LINE, pathsMode: modeOf(7, { cap: 20 }) }));
    expect(twenty.asked).toHaveLength(20);
    const localOf = (ref: string) => [...store.searches.values()].filter((row) => row.pathRef === ref && row.languageKind === "local").length;
    expect(["b1", "b2", "b3", "b4", "b5", "b6", "b7"].map(localOf)).toEqual([2, 2, 2, 0, 0, 0, 0]);
  });

  it("each path is its own group under b<n>, serving itself: START asks 10 results a search; DIG 5, reusing the investigation's pages", async () => {
    const url = "https://riders-tram-report-1.example/page";
    const asked: string[] = [];
    const reuse: WebReuseSource = { find: async (addresses) => { asked.push(...addresses);
      return new Map(addresses.filter((key) => key === addressKey(url)).map((key) => [key, {
        sourceRunId: "44444444-4444-4444-8444-444444444444", sourcePageId: "55555555-5555-4555-8555-555555555555", text: "The earlier page text.", grade: 3 as const,
        line: "It counts riders.", note: null, lineLanguage: "en", readerOneMaker: "anthropic", topReadings: [], extracts: [] }])); } };
    const start = perplexity();
    const store = memoryStore();
    // A first debate has no investigation: a reuse source handed to START is never asked.
    const result = await runWebStep(stepInput({ members: membersOf(team({ haiku: { planner: englishPlans } }).all), search: start.port,
      prepare: store.prepare, question: LINE, pathsMode: modeOf(3, { reuse }) }));
    expect(asked).toEqual([]);
    expect(start.asked.every((entry) => entry.results === 10)).toBe(true);
    expect([...store.searches.values()].map((row) => row.pathRef).sort()).toEqual(["b1", "b1", "b2", "b2", "b3", "b3"]);
    expect(result.paths.map((path) => path.packId)).toEqual(["b1", "b2", "b3"].map((ref) => webStepRowId(RUN_ID, "pack", ref)));
    expect([...store.packs.values()].map((row) => row.pathRef).sort()).toEqual(["b1", "b2", "b3"]);
    expect(result.paths.every((path) => path.digPacks === undefined)).toBe(true);
    expect(result.dig).toBeUndefined();

    const dig = perplexity();
    const ais = team({ haiku: { planner: englishPlans } });
    const digResult = await runWebStep(stepInput({ members: membersOf(ais.all), search: dig.port, prepare: memoryStore().prepare,
      question: LINE, pathsMode: modeOf(3, { origin: "DIG", alreadyInvestigated: "[]", reuse }) }));
    expect(dig.asked.every((entry) => entry.results === 5)).toBe(true);
    expect(asked).toContain(addressKey(url));
    // Reader 1 reads each path's 4 pages against its own words, but not the page the investigation already read (Riders is b2).
    const readerOne = ais.haiku.bodies.filter((body) => frameOf(body).contractId.startsWith("web.read-all"));
    const pagesFor = (no: number) => readerOne.filter((body) => fieldOf(body, "answer") === pathOf(no).chosen)
      .flatMap((body) => JSON.parse(fieldOf(body, "pages")!) as unknown[]).length;
    expect([1, 2, 3].map(pagesFor)).toEqual([4, 3, 4]);
    expect(plannersOf(ais.haiku.bodies).map((body) => fieldOf(body, "already_investigated"))).toEqual(["[]", "[]", "[]"]);
    expect(digResult.paths.map((path) => [path.pathRef, path.status])).toEqual(["b1", "b2", "b3"].map((ref) => [ref, "SEARCHED"]));
  });
});

describe("Task 48: every leg reads every path's pack, labelled by its path's title", () => {
  const packOf = (no: number): WebPack => ({ pathRef: `b${String(no)}`,
    pages: [{ pageId: `p${String(no)}`, rank: 1, title: `Page ${String(no)}`, site: `s${String(no)}.example.org`, date: null, readDepth: "whole" }],
    extracts: [{ label: `S${String(no)}-1`, pageId: `p${String(no)}`, quote: `Made-up quote ${String(no)}.` }] });
  const sharesOf = () => pathsPackShares([{ pathRef: "b1", label: "T1" }, { pathRef: "b2", label: "T2" }]);
  type Section = Readonly<{ for: string; chosen: string; extracts: readonly Readonly<{ id: string }>[] }>;

  it("pathsPackShares: each path reads every path's pack, in the paths' order, under its label", () => {
    const reads = [{ keptUnder: "b1", chosen: "T1" }, { keptUnder: "b2", chosen: "T2" }];
    expect(sharesOf()).toEqual([{ pathRef: "b1", reads }, { pathRef: "b2", reads }]);
    const packs = debateWebPacks([packOf(1), packOf(2)], sharesOf())!;
    for (const own of ["b1", "b2"]) {
      const sections = JSON.parse(webSourcesText(packs, [{ pathRef: own, for: "position_under_debate" }])!) as readonly Section[];
      expect(sections.map((section) => section.chosen)).toEqual(["T1", "T2"]);
      expect(sections.map((section) => section.extracts[0]!.id)).toEqual(["S1-1", "S2-1"]);
    }
  });

  it("a path's root leg reads them all under path_question, in its sources variant; with no packs it is the same leg", () => {
    const root: JudgeLeg = { kind: "path-root", pathTitle: "Riders", pathQuestion: "Who would ride the second line?",
      viewpoints: "Riders: who would ride it?", pointsRaised: "", readingLevel: null };
    const packs = debateWebPacks([packOf(1), packOf(2)], sharesOf())!;
    const leg = legWithWebSources(root, packs, { own: "b2" });
    expect(leg).not.toBe(root);
    const sections = JSON.parse((leg as { sources: string }).sources) as readonly Section[];
    expect(sections.map((section) => [section.for, section.chosen])).toEqual([["path_question", "T1"], ["path_question", "T2"]]);
    const guide: LengthGuide = { words: 120, languageCode: "en", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord };
    const frame = readPromptFrame(framedJudgePromptForTest(leg, Q, "English", "resolved", null, guide).packet);
    expect(frame.contractId).toBe("judge.path-root.resolved.sources.v2");
    expect(frame.fields.find((field) => field.name === "sources")?.content).toBe((leg as { sources: string }).sources);
    expect(legWithWebSources(root, null, { own: "b1" })).toBe(root);
  });

  it("pathChosenText: the path's question, then each viewpoint's title once, at most 2,000 characters", () => {
    expect(pathChosenText({ question: "Who would ride it?", viewpoints: [{ title: "Riders" }, { title: null }, { title: "Riders" }, { title: "Costs" }] }))
      .toBe("Who would ride it?\nRiders\nCosts");
    expect(pathChosenText({ question: "Who would ride it?", viewpoints: [] })).toBe("Who would ride it?");
    // The cut never splits the tram's two code units: it ends on the last whole character, then "…".
    const long = pathChosenText({ question: `${"a".repeat(1_998)}\u{1F68B}`, viewpoints: [{ title: "Riders" }] });
    expect(long).toBe(`${"a".repeat(1_998)}…`);
    expect(pathChosenText({ question: "b".repeat(2_500), viewpoints: [] })).toHaveLength(2_000);
  });
});

describe("intent first, part 2, Task 3: a result debate's paths ask the result planner and readers (wordings F and G)", () => {
  const TODAY_IDS = [WEB_DIG_PLANNER_V4_CONTRACT_ID, WEB_READ_ALL_V3_CONTRACT_ID, WEB_PICK_V2_CONTRACT_ID, WEB_READ_TOP_V2_CONTRACT_ID];
  const RESULT_IDS = [WEB_DIG_PLANNER_RESULT_CONTRACT_ID, WEB_READ_ALL_RESULT_CONTRACT_ID, WEB_PICK_V2_CONTRACT_ID, WEB_READ_TOP_RESULT_CONTRACT_ID];
  /** Every body any AI was sent, in a fixed order (the calls go out together). */
  const bodiesOf = (ais: Team): readonly string[] => ais.all.flatMap((vendor) => vendor.bodies).sort();
  /** A body with its frame's fence and canary masked (each framing draws fresh ones), so two runs' bodies compare as bytes. */
  const canonical = (bodies: readonly string[]): readonly string[] => bodies.map((body) => {
    const { messages, ...rest } = JSON.parse(body) as { messages: PromptPacket["messages"] };
    return JSON.stringify({ ...rest, messages: canonicalPromptFingerprint(messages) });
  }).sort();
  const idsOf = (bodies: readonly string[]): ReadonlySet<string> => new Set(bodies.map((body) => frameOf(body).contractId));
  const run = async (overrides: Partial<WebStepPathsMode>) => {
    const ais = team({ haiku: { planner: englishPlans } });
    const result = await runWebStep(stepInput({ members: membersOf(ais.all), search: perplexity().port, prepare: memoryStore().prepare,
      question: LINE, pathsMode: modeOf(3, overrides) }));
    return { ais, result, bodies: bodiesOf(ais) };
  };

  it("result: true: every planner asks web.plan-dig.result.v1, reader 1 web.read-all.result.v1, readers 2 and 3 web.read-top.result.v1", async () => {
    const { result, bodies } = await run({ result: true });
    expect(result.paths.map((path) => [path.pathRef, path.status])).toEqual(["b1", "b2", "b3"].map((ref) => [ref, "SEARCHED"]));
    expect(idsOf(bodies)).toEqual(new Set(RESULT_IDS));
    for (const id of [WEB_DIG_PLANNER_V4_CONTRACT_ID, WEB_READ_ALL_V3_CONTRACT_ID, WEB_READ_TOP_V2_CONTRACT_ID]) expect(idsOf(bodies).has(id)).toBe(false);
    const count = (id: string) => bodies.filter((body) => frameOf(body).contractId === id).length;
    expect(count(WEB_DIG_PLANNER_RESULT_CONTRACT_ID)).toBe(3);
    expect(count(WEB_READ_ALL_RESULT_CONTRACT_ID)).toBeGreaterThanOrEqual(3);
    expect(count(WEB_READ_TOP_RESULT_CONTRACT_ID)).toBeGreaterThanOrEqual(3);
    // Each is sent its sealed words; the material is today's (the planner reads the question and the path's words as before).
    const sent = (id: string) => bodies.filter((body) => frameOf(body).contractId === id).map((body) => JSON.stringify(JSON.parse(body)));
    for (const [id, contract] of [[WEB_DIG_PLANNER_RESULT_CONTRACT_ID, WEB_DIG_PLANNER_RESULT_PROMPT_CONTRACT],
      [WEB_READ_ALL_RESULT_CONTRACT_ID, WEB_READ_ALL_RESULT_PROMPT_CONTRACT], [WEB_READ_TOP_RESULT_CONTRACT_ID, WEB_READ_TOP_RESULT_PROMPT_CONTRACT]] as const) {
      for (const body of sent(id)) expect(body).toContain(JSON.stringify(contract.instruction).slice(1, -1));
    }
    for (const body of bodies.filter((body) => frameOf(body).contractId === WEB_DIG_PLANNER_RESULT_CONTRACT_ID)) {
      expect(fieldOf(body, "question")).toBe(`${Q}\n\nIn the north.\n\nCluj, Romania`);
    }
  });

  it("absent or false: today's four ids, and the same bytes either way", async () => {
    const absent = await run({});
    const off = await run({ result: false });
    expect(idsOf(absent.bodies)).toEqual(new Set(TODAY_IDS));
    expect(canonical(off.bodies)).toEqual(canonical(absent.bodies));
    for (const body of absent.bodies.filter((entry) => frameOf(entry).contractId === WEB_DIG_PLANNER_V4_CONTRACT_ID)) {
      expect(JSON.stringify(JSON.parse(body))).toContain(JSON.stringify(WEB_DIG_PLANNER_V4_PROMPT_CONTRACT.instruction).slice(1, -1));
    }
  });

  it("a dig's path step (origin DIG) keeps today's planner and readers, even with the flag set (plan decision 1)", async () => {
    const dig = await run({ origin: "DIG", result: true });
    const today = await run({ origin: "DIG" });
    expect(idsOf(dig.bodies)).toEqual(new Set(TODAY_IDS));
    expect(canonical(dig.bodies)).toEqual(canonical(today.bodies));
  });

  /*
   * A resumed result step (the reading carried after the passage sweep, as tests/unit/web-step-carried-reading.test.ts): a quote longer
   * than the 120 characters a page shows sends readers 2 and 3 back to the top pages, and that recovery read asks the result reader.
   */
  const READER = /^WEB:(?:read1|pick|read-top):/u;
  const longOpenings = (base: PerplexitySearchPort): PerplexitySearchPort => ({ search: async (request) => {
    const answer = await base.search(request);
    if (answer.outcome !== "FOUND") return answer;
    return { ...answer, pages: answer.pages.map((page) => ({ ...page, text: `The harbour authority's survey of ${page.title ?? ""} counted every rider on every crossing over a whole year and found the queues grew each winter morning. ${page.text}` })) };
  } });
  /** The in-memory store with 0139's saved replies and shown quotes, and the sweep that takes the texts, extracts, packs and replies. */
  const retainedWorld = () => {
    const store = memoryStore();
    const shown = new Map<string, Readonly<{ row: Record<string, unknown>; quote: string }>>();
    const retention: NonNullable<WebStepPorts["retention"]> = {
      recordReplyText: async () => "RECORDED",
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
    const sweep = () => {
      for (const pageId of new Set([...store.picks.values()].flat())) store.texts.delete(pageId);
      store.extracts.clear();
      store.packs.clear();
    };
    return { shown, sweep, prepare: async (): Promise<WebStepPorts> => ({ ...(await store.prepare()), retention }) };
  };
  const resumedAfterSweep = async (mode: Partial<WebStepPathsMode>) => {
    const world = retainedWorld();
    const first = team({ haiku: { planner: englishPlans } });
    await runWebStep(stepInput({ members: membersOf(first.all), search: longOpenings(perplexity().port), prepare: world.prepare,
      question: LINE, pathsMode: modeOf(2, mode) }));
    const cut = [...world.shown.values()].filter((entry) => entry.quote.endsWith("…")).length;
    world.sweep();
    const earlier: RecordedAttempt[] = recorded(first.all).map((attempt) => ({ ...attempt, attemptId: attempt.ledgerEntryRef, charged: true,
      ...(READER.test(attempt.callSiteKey) && attempt.outcome === "OK" ? { artifact: null, replyWiped: true } : {}) }));
    const book = createReplayBook({ calls: recordedCalls(earlier), earlierNodes: [], credits: callCreditsOf(earlier),
      heldAttemptIds: earlier.map((attempt) => attempt.attemptId!) });
    const madeAgain: string[] = [];
    const replayed = (gateway: ProviderGateway): ProviderGateway => replayingGateway(book, gateway, () => undefined, false, async () => undefined,
      async (_runId, _subject, callSiteKey) => { madeAgain.push(callSiteKey); });
    const again = team({ haiku: { planner: englishPlans }, deepseek: { topExtracts: (text) => [text.slice(0, text.indexOf(".") + 1)] } });
    await runWebStep(stepInput({ members: membersOf(again.all, replayed), search: longOpenings(perplexity().port), prepare: world.prepare,
      question: LINE, pathsMode: modeOf(2, mode) }));
    return { cut, madeAgain, sent: bodiesOf(again) };
  };

  it("a resumed result step reads a cut quote again with web.read-top.result.v1; the same resume without the flag asks web.read-top.v2", async () => {
    const resumed = await resumedAfterSweep({ result: true });
    expect(resumed.cut).toBeGreaterThan(0);
    // The recovery read is made again (site-paid), by readers 2 and 3 only: reader 1 and the pick are carried, never asked again.
    expect(resumed.madeAgain.filter((key) => key.startsWith("WEB:read-top:")).length).toBeGreaterThan(0);
    expect(resumed.madeAgain.filter((key) => READER.test(key) && !key.startsWith("WEB:read-top:"))).toEqual([]);
    const readTop = resumed.sent.filter((body) => frameOf(body).contractId.startsWith("web.read-top"));
    expect(readTop.length).toBeGreaterThan(0);
    expect(new Set(readTop.map((body) => frameOf(body).contractId))).toEqual(new Set([WEB_READ_TOP_RESULT_CONTRACT_ID]));
    for (const body of readTop) expect(JSON.stringify(JSON.parse(body))).toContain(JSON.stringify(WEB_READ_TOP_RESULT_PROMPT_CONTRACT.instruction).slice(1, -1));
    // Today's resume, the same in every other way: today's reader.
    const today = await resumedAfterSweep({ result: false });
    expect(today.cut).toBe(resumed.cut);
    const todayTop = today.sent.filter((body) => frameOf(body).contractId.startsWith("web.read-top"));
    expect(todayTop.length).toBe(readTop.length);
    expect(new Set(todayTop.map((body) => frameOf(body).contractId))).toEqual(new Set([WEB_READ_TOP_V2_CONTRACT_ID]));
  });

  /** The end game, stage 2, Task 27: the page readers follow the run's role in the person's answer; the planner stays with the first debate. */
  describe("the end game, stage 2, Task 27: a run with a role in the person's answer asks its page readers for complete examples", () => {
    const WANTED = "A plan of the second line: every stop, its cost and its opening date.";
    const FIRST: Partial<WebStepPathsMode> = { result: true, role: "FIRST", wanted: WANTED };
    const DIG: Partial<WebStepPathsMode> = { origin: "DIG", role: "DIG", wanted: WANTED };
    const EXAMPLE_READERS = [WEB_READ_ALL_EXAMPLE_CONTRACT_ID, WEB_READ_TOP_EXAMPLE_CONTRACT_ID];
    const isReader = (body: string) => frameOf(body).contractId.startsWith("web.read-");
    const readersOf = (bodies: readonly string[]) => bodies.filter(isReader);
    const othersOf = (bodies: readonly string[]) => bodies.filter((body) => !isReader(body));
    const boxesOf = (body: string) => frameOf(body).fields.map((field) => field.name);
    /** What each reader was sent, without the wish: which reader, and every other box in its order. */
    const material = (bodies: readonly string[]) => readersOf(bodies).map((body) => JSON.stringify([frameOf(body).contractId.split(".")[1],
      frameOf(body).fields.filter((field) => field.name !== "wanted")])).sort();

    /** The one rule the public texts state: the question, the wish, the answer examined and the pages; for reader 1 also the site's language. */
    const expectOnlyTheWishIsNew = (bodies: readonly string[]) => {
      const readers = readersOf(bodies);
      const asked = (id: string) => readers.filter((body) => frameOf(body).contractId === id);
      expect(asked(WEB_READ_ALL_EXAMPLE_CONTRACT_ID).length).toBeGreaterThanOrEqual(3);
      expect(asked(WEB_READ_TOP_EXAMPLE_CONTRACT_ID).length).toBeGreaterThanOrEqual(3);
      for (const body of asked(WEB_READ_ALL_EXAMPLE_CONTRACT_ID)) expect(boxesOf(body)).toEqual(["question", "wanted", "answer", "pages", "site_language"]);
      for (const body of asked(WEB_READ_TOP_EXAMPLE_CONTRACT_ID)) expect(boxesOf(body)).toEqual(["question", "wanted", "answer", "pages"]);
      for (const body of readers) {
        expect([fieldOf(body, "question"), fieldOf(body, "wanted")]).toEqual([LINE, WANTED]);
        const own = pathsOf(3).filter((path) => path.chosen === fieldOf(body, "answer"));
        expect(own).toHaveLength(1);
        const sent = frameOf(body).fields.map((field) => field.content).join("\n");
        expect(sent.split(WANTED)).toHaveLength(2);
        // Neither the person's other answers nor the other paths' words.
        for (const line of ["Which region?", "Cluj, Romania", ...pathsOf(3).filter((path) => path.pathRef !== own[0]!.pathRef).map((path) => path.chosen.split("\n")[0]!)]) {
          expect(sent).not.toContain(line);
        }
      }
      for (const body of othersOf(bodies)) expect(body).not.toContain(WANTED);
    };

    it("a first debate that asks for a thing: its readers are sent the wish and nothing else new; its planner and its pick are as they were", async () => {
      const { result, bodies } = await run(FIRST);
      expect(result.paths.map((path) => path.status)).toEqual(["SEARCHED", "SEARCHED", "SEARCHED"]);
      expect(idsOf(bodies)).toEqual(new Set([WEB_DIG_PLANNER_RESULT_CONTRACT_ID, WEB_PICK_V2_CONTRACT_ID, ...EXAMPLE_READERS]));
      expectOnlyTheWishIsNew(bodies);
      const before = await run({ result: true });
      expect(material(bodies)).toEqual(material(before.bodies));
      expect(canonical(othersOf(bodies))).toEqual(canonical(othersOf(before.bodies)));
    });

    it("a dig with the mark: the same readers, and today's planner, byte for byte", async () => {
      const { bodies } = await run(DIG);
      expect(idsOf(bodies)).toEqual(new Set([WEB_DIG_PLANNER_V4_CONTRACT_ID, WEB_PICK_V2_CONTRACT_ID, ...EXAMPLE_READERS]));
      expectOnlyTheWishIsNew(bodies);
      const before = await run({ origin: "DIG" });
      expect(material(bodies)).toEqual(material(before.bodies));
      expect(canonical(othersOf(bodies))).toEqual(canonical(othersOf(before.bodies)));
      // The first debate's flag moves nothing on a dig.
      expect(canonical((await run({ ...DIG, result: true })).bodies)).toEqual(canonical(bodies));
    });

    it("no wish, a blank one, or no role: today's bytes, and no box for it", async () => {
      const cases: readonly (readonly [Partial<WebStepPathsMode>, readonly Partial<WebStepPathsMode>[]])[] = [
        [{ result: true }, [{ role: "FIRST", wanted: "" }, { role: "FIRST", wanted: " \n\t" }, { role: "FIRST" }, { wanted: WANTED }]],
        [{ origin: "DIG" }, [{ role: "DIG", wanted: "" }, { role: "DIG", wanted: " " }, { role: "DIG" }, { wanted: WANTED }]],
        [{}, [{ wanted: WANTED }]]
      ];
      for (const [today, changes] of cases) {
        const before = await run(today);
        for (const body of readersOf(before.bodies)) expect(boxesOf(body)).not.toContain("wanted");
        for (const change of changes) expect(canonical((await run({ ...today, ...change })).bodies), JSON.stringify(change)).toEqual(canonical(before.bodies));
      }
    });

    it("the wish reaches a page reader as one line: line breaks and runs of spaces become one space, and nothing else changes", async () => {
      const wishOf = async (mode: Partial<WebStepPathsMode>) => {
        const wishes = new Set(readersOf((await run(mode)).bodies).map((body) => fieldOf(body, "wanted")));
        expect(wishes.size).toBe(1);
        return [...wishes][0];
      };
      // A wish posted with line breaks, and a corrected page's question of several lines.
      expect(await wishOf({ ...FIRST, wanted: "A plan of the second line:\r\n\r\n - every stop,\n - its   cost.\u2028And its date." }))
        .toBe("A plan of the second line: - every stop, - its cost. And its date.");
      expect(await wishOf({ ...DIG, wanted: `${LINE}\nAnd  the cost?` })).toBe(`${Q} In the north. And the cost?`);
      // An ordinary line is sent as it is stored, its signs and its one hard space with it.
      for (const wanted of [WANTED, "Un plan, 1\u00A0500 m, cu „stații” — și cost\tpe an."]) expect(await wishOf({ ...FIRST, wanted })).toBe(wanted);
      const [one, lines] = [await run(FIRST), await run({ ...FIRST, wanted: WANTED.replaceAll(" ", "\n") })];
      expect(canonical(lines.bodies)).toEqual(canonical(one.bodies));
    });

    it("on Free, and with the web switched off, a run with a role reads no page: nobody is asked, nothing is searched, nothing is opened", async () => {
      for (const mode of [FIRST, DIG]) {
        for (const [overrides, status] of [[{ planId: "FREE" as const }, "NOT_ON_PLAN"], [{ webSwitchedOn: false }, "SWITCHED_OFF"]] as const) {
          const ais = team({ haiku: { planner: englishPlans } });
          const [search, store] = [perplexity(), memoryStore()];
          const result = await runWebStep(stepInput({ members: membersOf(ais.all), search: search.port, prepare: store.prepare, question: LINE,
            pathsMode: modeOf(3, mode), ...overrides }));
          expect([bodiesOf(ais), search.asked, store.prepared()]).toEqual([[], [], 0]);
          expect(result.paths.map((path) => path.status)).toEqual([status, status, status]);
        }
      }
    });

    it("a reader 1 that leaves the examples out of its form is counted in the log, each path once; an empty list is an answer", async () => {
      const loggedOf = async (mode: Partial<WebStepPathsMode>, examples: () => readonly string[] | null) => {
        const events: unknown[] = [];
        await runWebStep(stepInput({ members: membersOf(team({ haiku: { planner: englishPlans, examples } }).all), search: perplexity().port,
          prepare: memoryStore().prepare, question: LINE, pathsMode: modeOf(2, mode),
          log: (event, detail) => { if (event === "WEB_READER_ONE_EXAMPLES_MISSING") events.push(detail); } }));
        return events;
      };
      expect(await loggedOf(FIRST, () => null)).toEqual([{ runId: RUN_ID, path: 0, pages: 4 }, { runId: RUN_ID, path: 1, pages: 4 }]);
      expect(await loggedOf(FIRST, () => [])).toEqual([]);
      expect(await loggedOf({ result: true }, () => null)).toEqual([]);
    });

    /**
     * The debate's web step again in a later copy, on a store that kept nothing of the first: every call the first copy recorded is asked
     * for again. `seal`: the wording's hash each copy runs under (a new release has another).
     */
    const inTwoCopies = async (before: Partial<WebStepPathsMode>, after: Partial<WebStepPathsMode>, seal: Readonly<{ before: string; after: string }>) => {
      const first = team({ haiku: { planner: englishPlans } });
      await runWebStep(stepInput({ members: membersOf(first.all), search: perplexity().port, prepare: memoryStore().prepare,
        question: LINE, pathsMode: modeOf(2, before), contractHash: seal.before }));
      const earlier: RecordedAttempt[] = recorded(first.all).map((attempt) => ({ ...attempt, attemptId: attempt.ledgerEntryRef, charged: true,
        contractHash: seal.before }));
      const book = createReplayBook({ calls: recordedCalls(earlier), earlierNodes: [], credits: callCreditsOf(earlier),
        heldAttemptIds: earlier.map((attempt) => attempt.attemptId!) });
      const waived: string[] = [];
      const again = team({ haiku: { planner: englishPlans } });
      const store = memoryStore();
      const result = await runWebStep(stepInput({ members: membersOf(again.all, (gateway) => replayingGateway(book, gateway, () => undefined, false,
        async (_runId, attemptIds) => { waived.push(...attemptIds); })), search: perplexity().port, prepare: store.prepare,
        question: LINE, pathsMode: modeOf(2, after), contractHash: seal.after, openReplayStep: (members, contractHash) => { book.openStep(members, contractHash); } }));
      return { result, sent: bodiesOf(again), book, store, waived,
        topAttempts: earlier.filter((attempt) => attempt.callSiteKey.startsWith("WEB:read-top:")).map((attempt) => attempt.attemptId!) };
    };

    it("a later copy asks every call again in the same bytes: all are answered from the record; another wish would be another question", async () => {
      const same = { before: "seal-one", after: "seal-one" };
      for (const mode of [FIRST, DIG]) {
        const resumed = await inTwoCopies(mode, mode, same);
        expect(resumed.sent).toEqual([]);
        expect([resumed.book.pending, resumed.waived]).toEqual([0, []]);
        expect(resumed.result.paths.map((path) => path.status)).toEqual(["SEARCHED", "SEARCHED"]);
      }
      const other = await inTwoCopies(FIRST, { ...FIRST, wanted: "Something else." }, same);
      expect(idsOf(other.sent)).toEqual(new Set(EXAMPLE_READERS));
    });

    it("a first debate caught in its web step by the new release: what reader 1 said stands, and readers 2 and 3 are asked again at the site's cost", async () => {
      const caught = await inTwoCopies({ result: true }, FIRST, { before: "seal-stage-1", after: "seal-stage-2" });
      expect(idsOf(caught.sent)).toEqual(new Set([WEB_READ_TOP_EXAMPLE_CONTRACT_ID]));
      expect(caught.sent).toHaveLength(caught.topAttempts.length);
      for (const body of caught.sent) expect(fieldOf(body, "wanted")).toBe(WANTED);
      expect([...caught.waived].sort()).toEqual([...caught.topAttempts].sort());
      expect(caught.result.paths.map((path) => path.status)).toEqual(["SEARCHED", "SEARCHED"]);
      expect([...caught.store.packs.values()].map((row) => row.pathRef).sort()).toEqual(["b1", "b2"]);
    });

    it("a copy that reads a cut quote again asks for it as the first copy did: with the wish, and the form with examples", async () => {
      const resumed = await resumedAfterSweep(FIRST);
      expect(resumed.cut).toBeGreaterThan(0);
      const readTop = readersOf(resumed.sent);
      expect(readTop.length).toBeGreaterThan(0);
      expect(idsOf(readTop)).toEqual(new Set([WEB_READ_TOP_EXAMPLE_CONTRACT_ID]));
      for (const body of readTop) expect([boxesOf(body), fieldOf(body, "wanted")]).toEqual([["question", "wanted", "answer", "pages"], WANTED]);
      expect(resumed.madeAgain.filter((key) => READER.test(key) && !key.startsWith("WEB:read-top:"))).toEqual([]);
    });
  });
});
