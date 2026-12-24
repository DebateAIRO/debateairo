// tests/integration/web-dig-database.test.ts
// W4-7 (Perplexity plan 2026-10-30; W4-2's dig web step and reuse, on real PostgreSQL). A first debate's web step stores
// its pages; a dig of it joins the investigation (0133) with its picks kept (0135, the API's login); the runner's own call
// (runRunnerWebStep on the runner's login, the real readers, store and key) runs the dig's web step: the dig planner, one
// search per pick, the readers, ONE pack. Pinned: the dig's searches, pages, picks, extracts and pack are stored under its
// first path; every dig path's legs read that pack (the packs reader takes the step's outcomes); a page the first debate
// read is reused, no reader paid again; once the investigation's texts are wiped, a second dig's search fetches the page
// again for its 0.1 cent, no reader paid; a dig claimed again (after a lost claim, and once more after it finished) sends
// byte-identical prompts, answered by the replay book, and its legs read the same bytes. Scripted vendors behind the real
// gateway and a scripted Perplexity behind the real adapter (tests/support/web-step-world.ts); every page is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  configureContentEncryption, contentCipherFor, createPool, PostgresDigPicksRepository, PATH_SUGGESTIONS_CARRIER, PostgresDigPicksRunnerRepository, PostgresPathSuggestionsRepository, decryptContentForRun, withRunContentLease, PostgresInvestigationRepository,
  PostgresPassageRetentionRepository, WEB_EVIDENCE_CARRIERS, WEB_REPLY_TEXT_CARRIER, WEB_SHOWN_QUOTE_CARRIER, migrate, webReplyTextIdOf, type Pool
} from "@debateai/db";
import { cutQuoteAtWordEdge } from "@debateai/contract";
import { pathSuggestionsOfSet, serveWebEvidence } from "@debateai/serve";
import { pathSuggestionsSetIdOf, postgresPathSuggestionsStore } from "../../apps/runner/src/dig-suggestions-step.js";
import { WEB_DIG_PLANNER_V4_CONTRACT_ID, framedJudgePromptForTest, type JudgeLeg } from "@debateai/judgement";
import { LENGTH_GUIDANCE_START, type LengthGuide } from "@debateai/kernel";
import {
  PERPLEXITY_SEARCH_CHARGE_MICROS, createPerplexitySearchPort, readPromptFrame, type PromptPacket, type ProviderCallRequest,
  type ProviderGateway
} from "@debateai/providers";
import { selectPathPages } from "../../packages/evidence/src/host-filter.js";
import { createReplayBook, recordedCalls, replayingGateway } from "../../apps/runner/src/run-replay.js";
import { legWithWebSources, readDebateWebPacks, type DebateWebPacks } from "../../apps/runner/src/web-packs.js";
import {
  postgresWebPlanStatusRecorder, postgresWebStepPorts, runRunnerWebStep, type WebStepPath, type WebStepResult, type WebStepRunnerSettings
} from "../../apps/runner/src/web-step.js";
import { provisionRlsLogins, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import {
  createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner
} from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { PATHS, QUERIES, QUESTION, membersOf, perplexity, recorded, searchMoney, team, type Team } from "../support/web-step-world.js";

let database: TestDatabase;
let logins: RlsLogins | undefined;
let api: Pool;
let runner: Pool;
let owner: StoryEncryptedOwner;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  logins = await provisionRlsLogins(database);
  api = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  configureContentEncryption(api, contentCipherFor(database.pool)!);
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
  configureContentEncryption(runner, contentCipherFor(database.pool)!);
}, 300_000);

afterAll(async () => {
  await Promise.all([api?.end(), runner?.end()]);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;
const GUIDE: LengthGuide = { words: 120, languageCode: "en", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord };
const DIG_QUESTION = "Would winter ridership fill a second ferry pier?";
const PICKS = Object.freeze(["Does winter ridership fall?", "I think tourists keep the ferries full all year."]);
const Q1 = "winter ferry ridership harbour statistics";
const Q2 = "tourist ferry passengers all year survey";
const DIG_PLAN = (packet: PromptPacket): string => JSON.stringify({ country: null, needs_search: true, reason: null, pace: "normal",
  searches: ((query: string) => [{ side: "for", local: false, query }, { side: "against", local: false, query: `${query} doubts` }])(
    readPromptFrame(packet).fields.find((entry) => entry.name === "chosen")?.content === PICKS[1] ? Q2 : Q1) });
/** The dig's own paths (its map's answers): the pack is kept under b1, and b2 reads it too. */
const DIG_PATHS: readonly WebStepPath[] = Object.freeze([
  Object.freeze({ pathRef: "b1", answer: "Yes: winter crossings stay steady.", forPoints: [], againstPoints: [] }),
  Object.freeze({ pathRef: "b2", answer: "No: the ferries are empty in winter.", forPoints: [], againstPoints: [] })
]);
/** The address the first debate's search for QUERIES.a1for found first (web-step-world's Perplexity). */
const READ_BEFORE_URL = `https://${QUERIES.a1for.replace(/[^a-z]+/gu, "-")}-1.example/page`;
const digPageText = (query: string, rank: number): string =>
  `The ${query} page ${String(rank)} counts ${String(rank * 3)} thousand winter riders.\nIt was found by the dig. Line ${String(rank)}.`;

/** Perplexity for a dig: as many results as asked, each its own site; Q1's first result is the page the first debate read. */
function digPerplexity() {
  const queries: string[] = [];
  const fetchStub = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { query: string; max_results: number };
    queries.push(body.query);
    const slug = body.query.replace(/[^a-z]+/gu, "-");
    const results = Array.from({ length: body.max_results }, (_, at) => ({ title: `${body.query} ${String(at + 1)}`,
      url: body.query === Q1 && at === 0 ? READ_BEFORE_URL : `https://${slug}-${String(at + 1)}.example/page`,
      snippet: digPageText(body.query, at + 1), date: "2026-03-01", last_updated: null }));
    return new Response(JSON.stringify({ id: `search-${String(queries.length)}`, results }), { status: 200 });
  }) as typeof fetch;
  const port = createPerplexitySearchPort({ fetch: fetchStub, selectPages: (pages) => selectPathPages(pages, new Set()), timeLimitMs: 50 });
  return { port, queries };
}

const settingsOf = (search: WebStepRunnerSettings["search"], money = searchMoney()): WebStepRunnerSettings => Object.freeze({
  switchedOn: true, search, searchSubject: {} as never, searchSeamOf: () => money.seam(), readRunPlan: async () => "PLUS" as const });

/** The runner's one call, on the runner's login: its readers, store, key and decision recorder are the real ones. */
function runnerStep(input: Readonly<{ runId: string; question: string; paths: readonly WebStepPath[]; members: ReturnType<typeof membersOf>;
  settings: WebStepRunnerSettings; abandon?: (error: unknown) => boolean }>): Promise<WebStepResult> {
  return runRunnerWebStep({
    pool: runner, settings: input.settings, lane: null, runId: input.runId, subjectItemId: `work-${input.runId}`, mode: "quick",
    question: input.question, questionLanguage: null, placeCountry: null, asOf: new Date("2026-10-31T09:00:00Z"),
    siteLanguage: { code: "en", name: "English" }, paths: input.paths, members: input.members, contractHash: "seal-engine",
    bound: { maxAttempts: 2, tokenCeiling: 4_096, deadlineMs: 60_000 },
    ...(input.abandon === undefined ? {} : { abandon: input.abandon })
  });
}

/** A first debate whose web step read its pages (reader 1 READ each), then settled. */
async function firstDebate(): Promise<string> {
  const parent = await createEncryptedStoryRun(database.pool, owner, QUESTION);
  const result = await runnerStep({ runId: parent, question: QUESTION, paths: PATHS, members: membersOf(team().all),
    settings: settingsOf(perplexity().port) });
  expect(result.paths.map((path) => path.status)).toEqual(["SEARCHED", "SEARCHED"]);
  await persistTerminalRun({ pool: database.pool, runId: parent, fixtureKey: randomUUID(), factBundle: FACTS });
  return parent;
}

/** A dig of the parent, joined at start with its two picks kept (the asks route's two steps, on the API's login). */
async function digOf(parent: string): Promise<Readonly<{ dig: string; investigationId: string }>> {
  const dig = await createEncryptedStoryRun(database.pool, owner, DIG_QUESTION);
  const position = randomUUID();
  const joined = await new PostgresInvestigationRepository(api).join({ ownerRef: owner.ownerRef, parentRunId: parent, childRunId: dig,
    places: [`path:${position}`], mode: "quick" });
  expect(joined).toMatchObject({ outcome: "JOINED", digLevel: 1 });
  expect(await new PostgresDigPicksRepository(api).record({ ownerRef: owner.ownerRef, runId: dig, parentRunId: parent, positionRef: position,
    picks: [{ kind: "NEEDS_MORE_WEB", suggestionId: "sg-1", place: `path:${position}`, author: "AI_SUGGESTION", text: PICKS[0]! },
      { kind: "OWN_VIEW", suggestionId: null, place: `path:${position}`, author: "PERSON_OWN_VIEW", text: PICKS[1]! }] })).toBe("RECORDED");
  return { dig, investigationId: joined.investigationId! };
}

/* ----------------------------------------------------------------- what the store and the prompts hold */

const contractOf = (body: string): string => readPromptFrame({ messages: (JSON.parse(body) as { messages: PromptPacket["messages"] }).messages }).contractId;
const fieldOf = (body: string, name: string): string => readPromptFrame({ messages: (JSON.parse(body) as { messages: PromptPacket["messages"] }).messages })
  .fields.find((field) => field.name === name)?.content ?? "[]";
const readAllPageIds = (ais: Team): string[] => ais.haiku.bodies.filter((body) => contractOf(body).startsWith("web.read-all"))
  .flatMap((body) => (JSON.parse(fieldOf(body, "pages")) as { page_id: string }[]).map((page) => page.page_id));
const sentBodies = (ais: Team): number => ais.all.reduce((sum, vendor) => sum + vendor.bodies.length, 0);

/** Each stored row's path, per table (the superuser reads the tables; no request role does). */
async function pathsKept(runId: string): Promise<Readonly<{ searches: string[]; pages: string[]; extracts: string[]; picks: string[];
  packs: string[] }>> {
  const of = async (sql: string) => (await database.pool.query<{ path_ref: string }>(sql, [runId])).rows.map((row) => row.path_ref);
  return {
    searches: await of("SELECT path_ref FROM identity.web_search WHERE run_id = $1 ORDER BY search_id"),
    pages: await of(`SELECT search.path_ref FROM identity.web_page AS page JOIN identity.web_search AS search ON search.search_id = page.search_id
      WHERE page.run_id = $1 ORDER BY page.page_id`),
    extracts: await of("SELECT path_ref FROM identity.web_extract WHERE run_id = $1 ORDER BY label"),
    picks: await of("SELECT DISTINCT path_ref FROM identity.web_pick WHERE run_id = $1"),
    packs: await of("SELECT path_ref FROM identity.web_pack WHERE run_id = $1")
  };
}

/** The legs of each dig path, as the arguing calls frame them: contract and material, field by field. */
function legsOf(packs: DebateWebPacks | null): Record<string, string> {
  const legs: readonly Readonly<{ name: string; leg: JudgeLeg; rival?: string }>[] = [
    { name: "case", leg: { kind: "assigned-root", assignedAnswer: "Yes.", mapPoints: JSON.stringify({ for: [], against: [] }),
      engine: { pointsRaised: "[]", assumptions: "[]" } } },
    { name: "defender", leg: { kind: "support", positionUnderDebate: "Winter crossings stay steady." } },
    { name: "critic", leg: { kind: "attack", positionUnderDebate: "Winter crossings stay steady." } },
    { name: "cross", leg: { kind: "cross-root", ownPosition: "Yes.", otherMakersPosition: "No." }, rival: "b1" }
  ];
  return Object.fromEntries(DIG_PATHS.flatMap((path) => legs.map(({ name, leg, rival }) => {
    const frame = readPromptFrame(framedJudgePromptForTest(legWithWebSources(leg, packs, { own: path.pathRef, rival: rival ?? null }),
      DIG_QUESTION, "English", "resolved", null, GUIDE).packet);
    return [`${path.pathRef}:${name}`, JSON.stringify({ contractId: frame.contractId, fields: frame.fields })];
  })));
}
const sourcesIn = (frame: string): string | undefined =>
  (JSON.parse(frame) as { fields: { name: string; content: string }[] }).fields.find((field) => field.name === "sources")?.content;

/** R22: a reader's reply is on record by name; the book reads it back from its own store, as readReplayBook does. */
async function withStoredReplies(runId: string, attempts: ReturnType<typeof recorded>): Promise<ReturnType<typeof recorded>> {
  const named = attempts.flatMap((attempt) => { const id = attempt.artifact === null ? null : webReplyTextIdOf(attempt.artifact.rawText); return id === null ? [] : [id]; });
  const stored = (await new PostgresPassageRetentionRepository(runner).readReplyTexts(runId, named)) ?? [];
  const ports = await postgresWebStepPorts(runner, runId);
  try {
    const texts = new Map(stored.map((reply) => [reply.artifact_id, ports.cipher.open(WEB_REPLY_TEXT_CARRIER, reply.artifact_id, reply.content) as string]));
    return attempts.map((attempt) => { const id = attempt.artifact === null ? null : webReplyTextIdOf(attempt.artifact.rawText);
      return id === null ? attempt : { ...attempt, artifact: { ...attempt.artifact!, rawText: texts.get(id)! } }; });
  } finally {
    await ports.close();
  }
}

/* ----------------------------------------------------------------- a complete example (the end game, stage 2, Task 28) */

const RECIPE_ROWS = ["| Strong flour | 500 g |", "| Butter | 180 g |", "| Sugar | 120 g |", "| Egg yolks | 160 g |", "| Salt | 8 g |", "| Fresh yeast | 12 g |", "| First rise | 12 hours |"];
const COPY = RECIPE_ROWS.map((row) => row.replaceAll("|", " ").trim()).join("\n");
const RECIPE = RECIPE_ROWS.join("\n").slice(2, -2);
const SITES = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"] as const;
const recipePages = (withRecipe: readonly string[]) => ({ fetch: (async (_url: unknown, init?: RequestInit) => {
  const { query } = JSON.parse(String(init?.body)) as { query: string };
  const sites = query.endsWith("doubts") ? SITES.slice(4) : SITES.slice(0, 4);
  return new Response(JSON.stringify({ id: "s", results: sites.map((site) => ({ title: `Page ${site}`, url: `https://${site}.example/page`, date: "2026-03-01", last_updated: null,
    snippet: `Panettone, says ${site}.\n${withRecipe.includes(site) ? `${RECIPE_ROWS.join("\n")}\n` : ""}Serve it cold.` })) }), { status: 200 });
}) as typeof fetch });
const examplesIn = (text: string): readonly string[] => text.includes("| Butter |") ? [COPY] : [];
class Stopped extends Error {}

/** One copy of a path debate's step on the runner's login, with a thing asked for; `stopAt`: the write at which it loses its claim. */
async function exampleStep(input: Readonly<{ runId: string; withRecipe: readonly string[]; role?: "FIRST" | "DIG"; noTop?: boolean; stopAt?: "recordPicks" | "recordPack" }>) {
  const none = { topGrade: () => 0 };
  const ais = team({ haiku: { examples: examplesIn, planner: JSON.stringify({ country: null, needs_search: true, reason: null, pace: "normal",
    searches: [{ side: "for", local: false, query: "panettone" }, { side: "against", local: false, query: "panettone doubts" }] }) },
    deepseek: { examples: examplesIn, ...(input.noTop === true ? none : {}) }, ...(input.noTop === true ? { glm: none } : {}) });
  const role = input.role ?? "FIRST";
  const step = runRunnerWebStep({
    pool: runner, settings: settingsOf(createPerplexitySearchPort({ ...recipePages(input.withRecipe), selectPages: (pages) => selectPathPages(pages, new Set()), timeLimitMs: 50 })),
    lane: null, runId: input.runId, subjectItemId: `work-${input.runId}`, mode: "thorough", question: "How do I bake a panettone?", questionLanguage: null, placeCountry: null,
    asOf: new Date("2026-10-31T09:00:00Z"), siteLanguage: { code: "en", name: "English" }, paths: [], members: membersOf(ais.all), contractHash: "seal-engine",
    bound: { maxAttempts: 2, tokenCeiling: 4_096, deadlineMs: 60_000 }, abandon: (error) => error instanceof Stopped,
    pathsMode: { origin: role === "DIG" ? "DIG" : "START", cap: 4, alreadyInvestigated: "", reuse: null, purposeLines: null, result: true, role, wanted: "A complete recipe with its amounts.",
      paths: [{ pathNo: 1, pathRef: "b1", chosen: "Which dough?" }] },
    ...(input.stopAt === undefined ? {} : { stepPorts: { recordPlanPathStatuses: postgresWebPlanStatusRecorder(runner), prepare: async () => {
      const ports = await postgresWebStepPorts(runner, input.runId);
      return { ...ports, store: new Proxy(ports.store, { get: (store, key) => {
        if (key === input.stopAt) return async () => { throw new Stopped("the claim was lost"); };
        const value: unknown = Reflect.get(store, key, store);
        return typeof value === "function" ? value.bind(store) as unknown : value;
      } }) };
    } } })
  });
  const read = (): readonly string[] => ais.all.flatMap((vendor) => vendor.requests.map((request) => request.callSiteKey)).filter((key) => key.startsWith("WEB:read"));
  if (input.stopAt !== undefined) { await expect(step).rejects.toBeInstanceOf(Stopped); return { result: null, read: read() }; }
  return { result: await step, read: read() };
}
type KeptPack = Readonly<{ pages: { page_id: string; site: string; example_lost?: true }[]; extracts: { label: string; page_id: string; quote: string; example?: true }[] }>;
/** What the debate holds, opened under its own key. */
async function keptOf(runId: string) {
  const ports = await postgresWebStepPorts(runner, runId);
  try {
    const web = (await ports.store.read(runId))!;
    const siteOf = new Map(web.pages.map((page) => [page.page_id, (ports.cipher.open(WEB_EVIDENCE_CARRIERS.page, page.page_id, page.content!) as { site: string }).site.replace(".example", "")]));
    const shown = (await ports.retention!.readShownQuotes!(runId))!.map((quote) => ({ pageId: quote.page_id, pathRef: quote.path_ref, label: quote.label,
      quote: ports.cipher.open(WEB_SHOWN_QUOTE_CARRIER, quote.extract_id, quote.content) }));
    const pack = web.packs[0] === undefined ? null : ports.cipher.open(WEB_EVIDENCE_CARRIERS.pack, web.packs[0].pack_id, web.packs[0].content!) as KeptPack;
    const served = serveWebEvidence({ plan: null, evidence: {
      searches: web.searches.map((search) => ({ searchId: search.search_id, pathRef: search.path_ref, outcome: search.outcome })),
      pages: web.pages.map((page) => ({ pageId: page.page_id, searchId: page.search_id, rank: page.rank, readDepth: page.read_depth,
        about: ports.cipher.open(WEB_EVIDENCE_CARRIERS.page, page.page_id, page.content!) })),
      readings: web.readings.map((reading) => ({ pageId: reading.page_id, reader: reading.reader, outcome: reading.outcome,
        line: reading.reader === 1 && reading.content !== null ? ports.cipher.open(WEB_EVIDENCE_CARRIERS.reading, reading.reading_id, reading.content) : null })),
      extracts: shown, picks: web.picks.map((pick) => ({ pathRef: pick.path_ref, rank: pick.rank, pageId: pick.page_id })), researched: [] } })!;
    return { picks: web.picks.map((pick) => siteOf.get(pick.page_id)!), pack, packs: web.packs.length, packSites: pack?.pages.map((page) => siteOf.get(page.page_id)!) ?? null,
      lost: pack?.pages.filter((page) => page.example_lost).map((page) => siteOf.get(page.page_id)!) ?? null, shown, siteOf, served, extracts: web.extracts.length };
  } finally {
    await ports.close();
  }
}
let wipes = 900_000;
/** The passage sweep's own wipe, once nothing runs on the debate (its one work item ended). */
async function wipePassages(runId: string) {
  const client = await database.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = 'replica'");
    await client.query(`INSERT INTO core.work_item (run_id,battery_row_id,node_set,command_key,state,terminal_reason,created_at_seq)
      VALUES ($1,'fixture','[]'::jsonb,$2,'FAILED','RUNNER_EXECUTION_FAILED',$3)`, [runId, `fixture:${runId}`, wipes += 1]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; } finally {
    client.release();
  }
  return new PostgresPassageRetentionRepository(database.pool).wipe(runId, "NOTHING_RUNS");
}
const newDebate = () => createEncryptedStoryRun(database.pool, owner, "How do I bake a panettone?");
const TOP5 = SITES.slice(0, 5);

describe("Task 28: a complete example through the runner's web step, on real PostgreSQL", () => {
  it("six pages, and eight: the pack holds the top five and each page of an example, the picks are the five, the wipe takes what it always took", async () => {
    for (const [withRecipe, role] of [[["p7"], "FIRST"], [["p6", "p7", "p8"], "DIG"]] as const) {
      const runId = await newDebate();
      const { result } = await exampleStep({ runId, withRecipe, role });
      expect(result!.paths[0]).toMatchObject({ status: "SEARCHED", packId: expect.any(String) });
      const kept = await keptOf(runId);
      expect([kept.picks, kept.packSites]).toEqual([TOP5, [...TOP5, ...withRecipe]]);
      const examples = kept.pack!.extracts.filter((extract) => extract.example);
      expect(examples.map((extract) => [kept.siteOf.get(extract.page_id), extract.quote])).toEqual(withRecipe.map((site) => [site, RECIPE]));
      for (const example of examples) expect(kept.shown.find((quote) => quote.label === example.label)!.quote).toEqual({ quote: cutQuoteAtWordEdge(RECIPE), example: true });
      // Served once, as a source with its address, and not a second time among the pages "also found".
      for (const example of examples) expect(kept.served.sources.get(example.label)).toMatchObject({ link: `https://${kept.siteOf.get(example.page_id)!}.example/page` });
      expect(kept.served.web.paths[0]!.other_pages.map((page) => kept.siteOf.get(page.page_ref))).toEqual(SITES.slice(5).filter((site) => !(withRecipe as readonly string[]).includes(site)));

      expect(await wipePassages(runId)).toMatchObject({ outcome: "WIPED", extracts: kept.extracts, packs: 1 });
      const after = await keptOf(runId);
      expect([after.picks, after.pack, after.extracts, after.shown]).toEqual([kept.picks, null, 0, kept.shown]);

      // Claimed again after the wipe: the examples are found whole again from their pages' texts, under their labels.
      const again = await exampleStep({ runId, withRecipe, role });
      expect(new Set(again.read)).toEqual(new Set(["WEB:read-top:0:2", "WEB:read-top:0:3"]));
      expect((await keptOf(runId)).pack).toEqual(kept.pack);
    }
  });

  it("stopped once its quotes were stored, before the picks or before the pack: the later copy asks nobody and ends as an unbroken one", async () => {
    const whole = await newDebate();
    await exampleStep({ runId: whole, withRecipe: ["p7"] });
    const unbroken = await keptOf(whole);
    for (const stopAt of ["recordPicks", "recordPack"] as const) {
      const runId = await newDebate();
      await exampleStep({ runId, withRecipe: ["p7"], stopAt });
      expect((await keptOf(runId)).pack, stopAt).toBeNull();
      expect((await exampleStep({ runId, withRecipe: [] })).read, stopAt).toEqual([]);
      const kept = await keptOf(runId);
      expect([kept.picks, kept.packSites, kept.lost, kept.packs], stopAt).toEqual([TOP5, [...TOP5, "p7"], [], 1]);
      const words = (of: typeof kept) => of.pack!.extracts.map((extract) => [extract.label, of.siteOf.get(extract.page_id), extract.quote, extract.example]);
      expect(words(kept), stopAt).toEqual(words(unbroken));
    }
  });

  it("a path without a top page keeps its example's page in a pack and no pick, also when it stopped before that pack, and after a wipe", async () => {
    const runId = await newDebate();
    await exampleStep({ runId, withRecipe: ["p7"], noTop: true, stopAt: "recordPack" });
    const { result, read } = await exampleStep({ runId, withRecipe: ["p7"], noTop: true });
    const kept = await keptOf(runId);
    expect([read, result!.paths[0]!.top, kept.picks, kept.packSites]).toEqual([[], [], [], ["p7"]]);
    expect(kept.pack!.extracts).toEqual([expect.objectContaining({ label: "S1-1", quote: RECIPE, example: true })]);
    expect(await wipePassages(runId)).toMatchObject({ outcome: "WIPED", extracts: 1, packs: 1 });
    await exampleStep({ runId, withRecipe: ["p7"], noTop: true });
    const again = await keptOf(runId);
    expect([again.pack, again.picks]).toEqual([kept.pack, []]);
  });
});

describe("W4-7 a dig's web step and its reuse, on real PostgreSQL", () => {
  it("one pack per chosen path, each read by every dig path; a read page reused; claimed again, the same prompts", async () => {
    const parent = await firstDebate();
    const { dig } = await digOf(parent);

    // The first copy loses its claim once readers 2 and 3 are asked: the searches, pages and reader 1 are kept.
    class Killed extends Error {}
    const first = team({ haiku: { planner: DIG_PLAN } });
    const killed = (gateway: ProviderGateway): ProviderGateway => ({ call: async (request) => {
      if (request.callSiteKey.startsWith("WEB:read-top:")) throw new Killed("the claim was lost");
      return gateway.call(request);
    } });
    const firstSearch = digPerplexity();
    await expect(runnerStep({ runId: dig, question: DIG_QUESTION, paths: DIG_PATHS, members: membersOf(first.all, killed),
      settings: settingsOf(firstSearch.port), abandon: (error) => error instanceof Killed })).rejects.toBeInstanceOf(Killed);
    expect(contractOf(first.haiku.bodies[0]!)).toBe(WEB_DIG_PLANNER_V4_CONTRACT_ID);
    expect(first.haiku.bodies.filter((body) => contractOf(body) === WEB_DIG_PLANNER_V4_CONTRACT_ID).map((body) => fieldOf(body, "chosen")).sort())
      .toEqual([...PICKS].sort());
    expect([...firstSearch.queries].sort()).toEqual([Q1, `${Q1} doubts`, Q2, `${Q2} doubts`].sort());

    // The copy that claims it again: every call the first made is answered by the replay book, so its prompts are the
    // same bytes (the book answers only a byte-identical prompt); only readers 2 and 3 are paid now. No search again.
    const replaying = (book: ReturnType<typeof createReplayBook>, asked: ProviderCallRequest[]) => (gateway: ProviderGateway): ProviderGateway => {
      const inner = replayingGateway(book, gateway);
      return { call: async (request) => { asked.push(request); return inner.call(request); } };
    };
    const second = team({ haiku: { planner: DIG_PLAN } });
    const secondAsked: ProviderCallRequest[] = [];
    const secondSearch = digPerplexity();
    const money = searchMoney();
    const result = await runnerStep({ runId: dig, question: DIG_QUESTION, paths: DIG_PATHS, settings: settingsOf(secondSearch.port, money),
      members: membersOf(second.all, replaying(createReplayBook({ calls: recordedCalls(await withStoredReplies(dig, recorded(first.all))), earlierNodes: [] }), secondAsked)) });
    expect(secondSearch.queries).toEqual([]);
    expect(money.charged).toEqual([]);
    expect(second.haiku.bodies).toHaveLength(0);
    // Every call but reader 1's choice of pages: the copy reads back the pages the first copy chose and stored, never choosing again.
    expect(secondAsked.filter((request) => request.providerRef === "ref-haiku"))
      .toHaveLength(first.haiku.requests.filter((request) => !request.callSiteKey.startsWith("WEB:prepick:")).length);
    expect(second.deepseek.bodies.length + second.glm.bodies.length).toBe(4);

    // Stored under each chosen path's own ref: its searches, pages, extracts, top pages and its pack.
    const kept = await pathsKept(dig);
    expect([...kept.searches].sort()).toEqual(["dig-pick-1", "dig-pick-1", "dig-pick-2", "dig-pick-2"]);
    // A Quick look dig stores and reads the 5 new pages reader 1 chose for each chosen path (the reused one besides): 6 and 5.
    expect(kept.pages).toHaveLength(11);
    expect(new Set([...kept.pages, ...kept.extracts, ...kept.picks, ...kept.packs])).toEqual(new Set(["dig-pick-1", "dig-pick-2"]));
    expect([...kept.packs].sort()).toEqual(["dig-pick-1", "dig-pick-2"]);
    expect(new Set((await database.pool.query("SELECT side FROM identity.web_search WHERE run_id = $1", [dig])).rows.map((row) => row.side))).toEqual(new Set(["dig"]));
    // Every dig path's outcome names both packs, in pick order.
    expect(result.paths.map((path) => [path.pathRef, path.status])).toEqual([["b1", "SEARCHED"], ["b2", "SEARCHED"]]);
    expect(result.paths[1]!.digPacks).toEqual(result.paths[0]!.digPacks);
    expect(result.paths[0]!.digPacks!.map((pack) => pack.chosen)).toEqual([...PICKS]);

    // The page the first debate read is reused: reader 1 was sent the 5 new pages it chose per chosen path only, and its reading
    // carries where it was read.
    expect(result.dig!.reusedPageIds).toHaveLength(1);
    expect(result.dig!.refetchedPageIds).toEqual([]);
    const reusedId = result.dig!.reusedPageIds[0]!;
    expect(readAllPageIds(first)).toHaveLength(10);
    expect(readAllPageIds(first)).not.toContain(reusedId);
    const ports = await postgresWebStepPorts(runner, dig);
    try {
      const evidence = (await ports.store.read(dig))!;
      const reading = evidence.readings.find((entry) => entry.page_id === reusedId && entry.reader === 1)!;
      expect(reading.outcome).toBe("READ");
      const opened = ports.cipher.open(WEB_EVIDENCE_CARRIERS.reading, reading.reading_id, reading.content!) as { reused: { run_id: string } };
      expect(opened.reused.run_id).toBe(parent);
    } finally {
      await ports.close();
    }

    // Every dig path's legs read every pick's pack, the same bytes for b2 as for b1.
    const packs = await readDebateWebPacks({ pool: runner, runId: dig, paths: result.paths });
    const legs = legsOf(packs);
    for (const name of ["case", "defender", "critic"]) {
      expect(sourcesIn(legs[`b1:${name}`]!)).toBeDefined();
      expect(sourcesIn(legs[`b2:${name}`]!)).toBe(sourcesIn(legs[`b1:${name}`]!));
    }
    expect((JSON.parse(sourcesIn(legs["b2:case"]!)!) as { extracts: { id: string }[] }[]).flatMap((entry) => entry.extracts.map((extract) => extract.id)))
      .toEqual(result.paths[0]!.extractLabels);
    expect(JSON.parse(sourcesIn(legs["b2:case"]!)!).map((entry: { chosen: string }) => entry.chosen)).toEqual([...PICKS]);
    expect(JSON.parse(sourcesIn(legs["b2:cross"]!)!).map((entry: { for: string }) => entry.for)).toEqual(["own_position, other_makers_position", "own_position, other_makers_position"]);
    expect((await readDebateWebPacks({ pool: runner, runId: dig }))!.digPacksOf("b2")).toEqual([]);

    // Claimed once more after it finished: nothing is sent, searched or charged, and the legs read the same bytes.
    const third = team({ haiku: { planner: DIG_PLAN } });
    const thirdAsked: ProviderCallRequest[] = [];
    const thirdSearch = digPerplexity();
    const thirdMoney = searchMoney();
    const again = await runnerStep({ runId: dig, question: DIG_QUESTION, paths: DIG_PATHS, settings: settingsOf(thirdSearch.port, thirdMoney),
      members: membersOf(third.all, replaying(createReplayBook({ calls: recordedCalls(await withStoredReplies(dig, recorded([...first.all, ...second.all]))), earlierNodes: [] }),
        thirdAsked)) });
    expect({ sent: sentBodies(third), searched: thirdSearch.queries.length, charged: thirdMoney.charged.length }).toEqual({ sent: 0, searched: 0, charged: 0 });
    expect(thirdAsked.length).toBeGreaterThan(0);
    expect(again.paths).toEqual(result.paths);
    expect(legsOf(await readDebateWebPacks({ pool: runner, runId: dig, paths: again.paths }))).toEqual(legs);
    expect([...(await pathsKept(dig)).packs].sort()).toEqual(["dig-pick-1", "dig-pick-2"]);
  });

  it("R22 decision 9: a dig below level 1 plans from its parent dig's own AI text and the first debate's notes, never a passage", async () => {
    const PASSAGE = "A whole passage copied from the page, which no later step may read.";
    const parent = await firstDebate();
    const { dig } = await digOf(parent);
    const position = randomUUID();
    expect(await new PostgresDigPicksRunnerRepository(runner).recordInput(dig, randomUUID(), { v: 2, dig_paths: [{ positionRef: position,
      statement: "Winter crossings stay steady.", points: [{ id: randomUUID(), text: "Winter riders held up last year.", onId: null, side: "for", trust: null, disputed: true }],
      extracts: [{ pointId: position, label: "S1-1", site: "example.org", title: null, quote: PASSAGE }] }] })).toBe("RECORDED");
    // The dig below it joins after its parent stored its paths.
    const below = await createEncryptedStoryRun(database.pool, owner, DIG_QUESTION);
    const joined = await new PostgresInvestigationRepository(api).join({ ownerRef: owner.ownerRef, parentRunId: dig, childRunId: below,
      places: [`path:${position}`], mode: "quick" });
    expect(joined).toMatchObject({ outcome: "JOINED", digLevel: 2 });
    expect(await new PostgresDigPicksRepository(api).record({ ownerRef: owner.ownerRef, runId: below, parentRunId: dig, positionRef: position,
      picks: [{ kind: "OWN_VIEW", suggestionId: null, place: `path:${position}`, author: "PERSON_OWN_VIEW", text: PICKS[1]! }] })).toBe("RECORDED");

    const ais = team({ haiku: { planner: JSON.stringify({ country: null, needs_search: false, reason: "Nothing new.", pace: null, searches: [] }) } });
    const result = await runnerStep({ runId: below, question: DIG_QUESTION, paths: DIG_PATHS, members: membersOf(ais.all), settings: settingsOf(digPerplexity().port) });
    expect(result.paths.map((path) => path.status)).toEqual(["NO_SEARCH_PLANNED", "NO_SEARCH_PLANNED"]);
    const known = fieldOf(ais.haiku.bodies[0]!, "already_investigated");
    expect(known).toContain("Winter crossings stay steady.");
    expect(known).toContain("Winter riders held up last year.");
    expect(known).toContain("It counts ferry riders.");
    expect(known).toContain(QUERIES.a1for);
    expect(known).not.toContain(PASSAGE);
    // The page text and its extracts of the first debate are not there either.
    expect(known).not.toContain("thousand riders");
    // The same digest on a re-claim, also once a later dig has joined and settled.
    const late = await createEncryptedStoryRun(database.pool, owner, DIG_QUESTION);
    await new PostgresInvestigationRepository(api).join({ ownerRef: owner.ownerRef, parentRunId: dig, childRunId: late, places: [`path:${position}`], mode: "quick" });
    const again = team({ haiku: { planner: JSON.stringify({ country: null, needs_search: false, reason: "Nothing new.", pace: null, searches: [] }) } });
    await runnerStep({ runId: below, question: DIG_QUESTION, paths: DIG_PATHS, members: membersOf(again.all), settings: settingsOf(digPerplexity().port) });
    expect(fieldOf(again.haiku.bodies[0]!, "already_investigated")).toBe(known);
  });

  it("W4-3 and Q-D8 (0141): a set kept under the dig that paid, on its parent's path, opens under that dig's key on the runner's store", async () => {
    const parent = await firstDebate();
    const { dig } = await digOf(parent);
    const store = postgresPathSuggestionsStore(runner);
    const position = randomUUID();
    const set = pathSuggestionsSetIdOf(dig, parent, position, 0);
    const content = { suggestions: [{ suggestion_id: "s-1", kind: "HELPS_MAIN_QUESTION", side: "FOR", text: "Is rent capped?", places: [`path:${position}`] }] };
    const record = () => store.record({ setId: set, runId: dig, debateRunId: parent, positionRef: position, content: content as never });
    expect(await record()).toBe("RECORDED");
    expect(await record()).toBe("ALREADY");
    expect([...await store.positionsOf(parent)]).toEqual([position]);
    const [row] = (await new PostgresPathSuggestionsRepository(runner).readOfRun(parent))!;
    expect(row!.run_id.toLowerCase()).toBe(dig.toLowerCase());
    const opened = await withRunContentLease(runner, [dig], () => decryptContentForRun<unknown>(runner, dig, PATH_SUGGESTIONS_CARRIER, set, row!.content, null));
    expect(pathSuggestionsOfSet(opened).map((entry) => entry.text)).toEqual(["Is rent capped?"]);
  });

  it("once the investigation's texts are wiped, a dig's own search fetches the page again for its 0.1 cent: no reader paid", async () => {
    const parent = await firstDebate();
    const { dig, investigationId } = await digOf(parent);
    const wiped = (await database.pool.query<{ wiped: number }>("SELECT identity.wipe_investigation_page_text($1) AS wiped", [investigationId])).rows[0]!;
    expect(wiped.wiped).toBeGreaterThan(0);

    const ais = team({ haiku: { planner: DIG_PLAN } });
    const money = searchMoney();
    const result = await runnerStep({ runId: dig, question: DIG_QUESTION, paths: DIG_PATHS, members: membersOf(ais.all),
      settings: settingsOf(digPerplexity().port, money) });
    expect(result.paths.map((path) => path.status)).toEqual(["SEARCHED", "SEARCHED"]);
    expect(result.dig!.refetchedPageIds).toHaveLength(1);
    const pageId = result.dig!.refetchedPageIds[0]!;
    expect(result.dig!.reusedPageIds).toEqual([pageId]);
    // Reader 1 is not paid for it again (5 new pages per chosen path); the fetch again is the search itself: one charge per answered search.
    expect(readAllPageIds(ais)).toHaveLength(10);
    expect(readAllPageIds(ais)).not.toContain(pageId);
    expect(money.charged).toEqual(["SUCCEEDED", "SUCCEEDED", "SUCCEEDED", "SUCCEEDED"]);
    expect((await database.pool.query("SELECT charge_micros FROM identity.web_search WHERE run_id = $1", [dig])).rows
      .map((row) => Number(row.charge_micros))).toEqual([PERPLEXITY_SEARCH_CHARGE_MICROS, PERPLEXITY_SEARCH_CHARGE_MICROS, PERPLEXITY_SEARCH_CHARGE_MICROS, PERPLEXITY_SEARCH_CHARGE_MICROS]);
    expect(PERPLEXITY_SEARCH_CHARGE_MICROS).toBe(1_000);
    // The dig keeps the text its own search brought back, sealed under its key.
    const ports = await postgresWebStepPorts(runner, dig);
    try {
      const [kept] = await ports.store.readPageTexts(dig, [pageId]);
      expect(ports.cipher.open(WEB_EVIDENCE_CARRIERS.pageText, pageId, kept!.envelope)).toBe(digPageText(Q1, 1));
    } finally {
      await ports.close();
    }
    // Each chosen path keeps its own pack.
    expect([...(await pathsKept(dig)).packs].sort()).toEqual(["dig-pick-1", "dig-pick-2"]);
    const packs = await readDebateWebPacks({ pool: runner, runId: dig, paths: result.paths });
    expect(packs!.packOf("b2")).toBe(packs!.packOf("b1"));
  });
});
