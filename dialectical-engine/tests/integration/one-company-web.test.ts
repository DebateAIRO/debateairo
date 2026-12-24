// The web part of a path debate admitted on the AIs of one company (its receipt's `one_company` member) is done by that company's AIs
// only: its cheapest model plans the searches and reads as reader 1 (the reading, the pick), its other model, where the panel holds one,
// is the backup of both, and readers 2 and 3 are never asked. On real PostgreSQL, the REAL runner composed as main.ts composes it on
// the preview with the web step switched on (Plus), scripted gates and the scripted search (tests/support/paths-run-harness.ts), one
// encrypted owner:
//  (a) one model: it plans, reads and picks; no other model is asked anything; only reader-1 readings are on record; the sources it
//      serves say fewer readers than planned; the path shows the "checking each point" step, each point checked by that model;
//  (b) two models of the company, the first unreachable as reader: the other reads;
//  (c) every other company's AI unreachable (the usual planner and web backups among them): the web part still searches and reads;
//  (d) a debate of several companies with the web on: today's planner, reader 1 and readers 2 and 3;
//  (e) a one-company dig of that debate: the pages the debate read are reused, never read again, their readings carried over; a new
//      top page the dig reads itself has reader 1 alone; no AI of another company is asked;
//  (f) intent first (joined 21 Dec): a one-company debate that asked for a thing plans and reads with the result's own contracts on the
//      company's model; readers 2 and 3 are still never asked; its answer is written and checked by the company;
//  (g) the end game, stage 2: a debate of several companies that asked for a thing: every page reader is sent what was asked for, and
//      nothing else new; (h) the same debate on Free searches nothing and reads no page;
//  and the two production reads of the receipt "Add to researched" keys on (the API's, on the person's own request pool; the runner
//  sweep's default, on the runner's login), on the stored receipts.
// Integration suites are skipped by the CI gate: run this file by hand, alone. Every question and page is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  PostgresDigPicksRepository, PostgresInvestigationRepository, PostgresStartPathsStore, PostgresWebResearchedRepository, configureContentEncryption,
  contentCipherFor, createPool, migrate,
  type Pool, type StoredStartPathSet
} from "@debateai/db";
import type { PurposeLines } from "@debateai/contract";
import { WEB_DIG_PLANNER_RESULT_CONTRACT_ID, WEB_READ_ALL_EXAMPLE_CONTRACT_ID, WEB_READ_TOP_EXAMPLE_CONTRACT_ID } from "@debateai/judgement";
import { ServeRepository } from "@debateai/serve";
import { readRunReceiptOneCompany } from "../../apps/api/src/web-researched.js";
import { cheapestFirst } from "../../apps/runner/src/cheapest-first.js";
import { sweepWebResearched } from "../../apps/runner/src/web-researched.js";
import type { WebStepMember } from "../../apps/runner/src/web-step.js";
import { DEEPSEEK, GLM, HAIKU, MIMO, QWEN, previewDebateHarness } from "../support/preview-debate-harness.js";
import { admittedPathsRun, materialOf, runPathsDebate, type PathsDebateOptions, type PathsDebateRun } from "../support/paths-run-harness.js";
import type { GateOverride, GateRecord, GateRequest } from "../support/preview-gate-stubs.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
let logins: RlsLogins | undefined;
/** The API's pool inside the person's own request, as main.ts's routes read; the API's own login; the runner's login. */
let personal: Pool;
let api: Pool;
let runner: Pool;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  logins = await provisionRlsLogins(database);
  const token = await seedLiveSession(database.pool, owner.userId);
  personal = asRequestOf(createPool(logins.url("DATABASE_URL"), { crossAccount: createPool(logins.url("DATABASE_URL")) }), token);
  api = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  configureContentEncryption(api, contentCipherFor(database.pool)!);
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
  configureContentEncryption(runner, contentCipherFor(database.pool)!);
}, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); });
afterAll(async () => {
  await personal?.end().catch(() => undefined);
  await api?.end().catch(() => undefined);
  await runner?.end().catch(() => undefined);
  await logins?.end();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
  await database?.stop();
});

const DS = "preview:deepseek-v4-1-flash-1017";
const DS_OLDER = "preview:deepseek-v4-1-flash";
const DS_OLDER_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash";
const WITH_OLDER_DEEPSEEK = Object.freeze({ deepinfra: [GLM, DEEPSEEK, DS_OLDER_MODEL, MIMO, QWEN], anthropic: [HAIKU] });
const WEB_KINDS = new Set(["WEB_PLAN", "WEB_DIG_PLAN", "WEB_READ_ALL", "WEB_PICK", "WEB_PREPICK", "WEB_READ_TOP"]);
const q = (pool: Pool, sql: string, id: string) => pool.query(sql, [id]).then((result) => result.rows);
const webRequests = (requests: readonly GateRecord[]) => requests.filter((request) => WEB_KINDS.has(request.kind));
const options = (label: string, extra: Partial<PathsDebateOptions> = {}): PathsDebateOptions =>
  ({ label, owner: owner!, question: `preview-one-company-web-${label}`, web: { webPlan: "PLUS", planSearch: true }, ...extra });

/** The step-2 lines of a person who asked to be given a thing. */
const WISH = "A full panettone recipe with amounts, steps and times.";
const RESULT_LINES = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake", result: true, brief: WISH }] }) as PurposeLines;
/** A page reader's boxes, in their order, and the wish it was sent. */
const sentToReader = (request: GateRequest) => {
  const { contractId, fields } = materialOf(request);
  return { contractId, boxes: fields.map((field) => field.name), wanted: fields.find((field) => field.name === "wanted")?.content };
};

/** Every source the served answer carries (an object with an extract id and a quote), wherever it sits. */
function sourcesIn(value: unknown, found: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(value)) { for (const entry of value) sourcesIn(entry, found); return found; }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    if (typeof record.extract_id === "string" && typeof record.quote === "string") found.push(record);
    for (const entry of Object.values(record)) sourcesIn(entry, found);
  }
  return found;
}

/** What the web part left on record: each path's decision, the readings by reader and company, and each quote's finders. */
async function webRecordOf(runId: string) {
  return {
    planned: (await q(database.pool, "SELECT path_ref, status FROM identity.web_plan_path WHERE run_id=$1 ORDER BY path_ref", runId))
      .map((row) => [row.path_ref, row.status]),
    readings: (await q(database.pool, `SELECT reading.reader, reading.maker, reading.outcome FROM identity.web_reading AS reading
      JOIN identity.web_page AS page ON page.page_id = reading.page_id JOIN identity.web_search AS search ON search.search_id = page.search_id
      WHERE search.run_id=$1`, runId)).map((row) => ({ reader: Number(row.reader), maker: String(row.maker), outcome: String(row.outcome) })),
    foundBy: (await q(database.pool, `SELECT extract.found_by FROM identity.web_extract AS extract JOIN identity.web_page AS page ON page.page_id = extract.page_id
      JOIN identity.web_search AS search ON search.search_id = page.search_id WHERE search.run_id=$1`, runId)).map((row) => row.found_by as number[])
  };
}

/** The debate of several companies with the web on, argued once for (d) and (e). */
let severalMade: Promise<PathsDebateRun> | null = null;
const severalCompanies = () => severalMade ??= runPathsDebate(harness, database.pool, options("several"));

/** A dig's two picks, made up: one path each. */
const DIG_PICKS = Object.freeze(["Do winter crossings fall by half?", "Do the night ferries run empty?"]);
/** The words only the dig searches: pages no earlier debate read. */
const DIG_ONLY_QUERY = "winter crossings counted by the dig";
/** The dig's set as Start seals it for picks [[1], [2]], its paths titled as the debate's first two. */
function digSet(runId: string): StoredStartPathSet {
  const path = (no: 1 | 2) => Object.freeze({ pathId: `b${String(no)}` as "b1" | "b2", pathNo: no, author: "AI_SUGGESTION" as const, title: `T${String(no)}`,
    question: DIG_PICKS[no - 1]!, viewpoints: Object.freeze([Object.freeze({ viewpointId: null, pickNo: no, title: null, question: DIG_PICKS[no - 1]!, own: false })]),
    ownWords: Object.freeze([]) });
  return Object.freeze({ runId, source: "DIG_PICKS", width: 2, chosenBy: "PERSON", carryOnToReport: false, menu: null, paths: Object.freeze([path(1), path(2)]) });
}
/**
 * The dig's web part: each planner searches the debate's own words for its path b1 (pages the debate read) and words of its own; the
 * pick puts the dig's own pages first, so one of them is a top page.
 */
function digWeb(request: GateRequest): GateOverride | null {
  if (request.kind === "WEB_DIG_PLAN") {
    return { content: JSON.stringify({ country: null, needs_search: true, reason: null, pace: "normal",
      searches: [{ side: "for", local: false, query: "ferry pier queues path 1" }, { side: "against", local: false, query: DIG_ONLY_QUERY }] }) };
  }
  if (request.kind === "WEB_PICK") {
    const fields = materialOf(request).fields;
    const pages = JSON.parse(fields.find((field) => field.name === "pages")?.content ?? "[]") as Record<string, unknown>[];
    const own = (page: Record<string, unknown>) => JSON.stringify(page).includes(DIG_ONLY_QUERY) ? 0 : 1;
    const ordered = [...pages].sort((left, right) => own(left) - own(right));
    return { content: JSON.stringify({ top: ordered.map((page) => String(page.page_id)).slice(0, Number(fields.find((field) => field.name === "top_count")?.content ?? "3")) }) };
  }
  return null;
}

describe("one company's web part", () => {
  it("(a) one model plans, reads and picks; nobody else is asked; one reader on record; fewer readers served; each point checked by it", async () => {
    const run = await runPathsDebate(harness, database.pool, options("one-model", { oneCompany: true, panelRefs: [DS] }));
    const runId = run.debate.runId;
    const web = webRequests(run.gates.requests);
    expect(web.some((request) => request.kind === "WEB_DIG_PLAN" || request.kind === "WEB_PLAN")).toBe(true);
    expect(web.some((request) => request.kind === "WEB_READ_ALL" && request.answer === "OK")).toBe(true);
    expect(new Set(web.map((request) => request.model))).toEqual(new Set([DEEPSEEK]));
    expect(web.filter((request) => request.kind === "WEB_READ_TOP")).toEqual([]);
    // No AI of another company was asked anything, in the web part or anywhere else.
    expect(run.gates.requests.filter((request) => request.kind !== "PROBE" && request.model !== DEEPSEEK)).toEqual([]);
    const record = await webRecordOf(runId);
    expect(record.planned.every(([, status]) => status === "PLANNED")).toBe(true);
    expect(record.readings.length).toBeGreaterThan(0);
    expect(new Set(record.readings.map((reading) => reading.reader))).toEqual(new Set([1]));
    expect(new Set(record.readings.map((reading) => reading.maker.toLowerCase()))).toEqual(new Set(["deepseek"]));
    for (const foundBy of record.foundBy) expect(foundBy).toEqual([1]);
    // The top pages the company picked were read by reader 1 alone: the answer's sources then say fewer readers read them than the 3 a
    // top page plans (packages/serve web-sources.ts, `PLANNED_READERS`). The scripted points cite no code, so none is served here.
    const tops = await q(database.pool, `SELECT pick.page_id::text AS page_id, count(reading.reader)::int AS readers FROM identity.web_pick AS pick
      LEFT JOIN identity.web_reading AS reading ON reading.page_id = pick.page_id AND reading.outcome = 'READ' WHERE pick.run_id=$1 GROUP BY pick.page_id`, runId);
    expect(tops.length).toBeGreaterThan(0);
    for (const top of tops) expect(top.readers, String(top.page_id)).toBe(1);
    const answer = await new ServeRepository(database.pool).readAnswerProjection(run.result.answerId, { ownerRef: owner!.ownerRef, legacyAskerId: null });
    for (const source of sourcesIn(answer)) expect(source.fewer_readers, String(source.extract_id)).toBe(true);
    // The path shows finding sources, then arguing, then "checking each point": the company's own AI checks each point once.
    const steps = await q(database.pool, "SELECT path_id, step FROM core.path_step WHERE run_id=$1 ORDER BY recorded_at", runId);
    const pathsAt = (step: string) => steps.filter((row) => row.step === step).map((row) => String(row.path_id)).sort();
    expect(pathsAt("ARGUING").length).toBeGreaterThan(0);
    expect(pathsAt("CHECKING")).toEqual(pathsAt("ARGUING"));
    for (const pathId of pathsAt("CHECKING")) {
      const inOrder = steps.filter((row) => row.path_id === pathId).map((row) => String(row.step));
      expect(inOrder.indexOf("CHECKING"), pathId).toBeGreaterThan(inOrder.indexOf("ARGUING"));
    }
    const marks = await q(database.pool, "SELECT node_id::text AS id, mark FROM core.path_point_mark WHERE run_id=$1 ORDER BY node_id", runId);
    const pointsMarked = (mark: string) => marks.filter((row) => row.mark === mark).map((row) => row.id);
    expect(pointsMarked("PUT_FORWARD").length).toBeGreaterThan(0);
    expect(pointsMarked("CHECKED")).toEqual(pointsMarked("PUT_FORWARD"));

    // "Add to researched": the API's read of the receipt, on the person's own request pool, says one company (the press is the closed 404).
    expect(await readRunReceiptOneCompany(personal, runId)).toBe(true);
    // A choice kept anyway (as before this release): the runner's sweep, with its own read of the receipt (nothing injected), settles it
    // FAILED; no AI is asked and nothing is searched.
    const [other] = await q(database.pool, `SELECT page.page_id::text AS page_id FROM identity.web_page AS page
      JOIN identity.web_search AS search ON search.search_id = page.search_id
      WHERE search.run_id=$1 AND page.page_id NOT IN (SELECT pick.page_id FROM identity.web_pick AS pick WHERE pick.run_id=$1) LIMIT 1`, runId);
    expect(other).toBeDefined();
    expect(await new PostgresWebResearchedRepository(api).record(owner!.ownerRef, runId, String(other!.page_id))).toBe("RECORDED");
    const asked: string[] = [];
    // Every reader the sweep could seat, as main.ts configures them: reader 1 and readers 2 and 3 of other companies.
    const trap = (model: string, maker: string): WebStepMember => Object.freeze({ providerRef: `ref-trap-${maker}`, maker, model,
      provider: { call: async (request) => { asked.push(request.callSiteKey); throw new Error("test: no AI is asked for a one-company debate"); } } });
    const traps = [trap("claude-haiku-5-5", "Anthropic"), trap("deepseek-ai/DeepSeek-V4.1-Flash-1017", "DeepSeek"), trap("zai-org/GLM-5.3-Flash", "Z.AI")];
    const swept: unknown[] = [];
    expect(await sweepWebResearched(Object.freeze({ pool: runner, members: traps, search: null, searchSeamOf: null, log: (event: string, detail: unknown) => { swept.push([event, detail]); } })), JSON.stringify(swept))
      .toMatchObject({ listed: 1, settled: 1 });
    expect(asked).toEqual([]);
    expect((await q(database.pool, "SELECT outcome FROM identity.web_researched WHERE run_id=$1", runId)).map((row) => row.outcome)).toEqual(["FAILED"]);
    expect(await q(database.pool, "SELECT reading_id FROM identity.web_reading WHERE page_id=$1::uuid AND reader > 1", String(other!.page_id))).toEqual([]);
  }, 900_000);

  it("(b) two models of the company, the first unreachable as reader: its other model reads, still nobody of another company", async () => {
    const [first, second] = cheapestFirst([DEEPSEEK, DS_OLDER_MODEL], (model) => model);
    const run = await runPathsDebate(harness, database.pool, options("two-models", { oneCompany: true, panelRefs: [DS, DS_OLDER],
      enabledModels: WITH_OLDER_DEEPSEEK,
      before: (request) => request.kind === "WEB_READ_ALL" && request.model === first ? { gateRefuses: "PROVIDER_NOT_REACHED" } : null }));
    const web = webRequests(run.gates.requests);
    expect(web.filter((request) => request.kind === "WEB_READ_ALL" && request.model === first).every((request) => request.answer !== "OK")).toBe(true);
    expect(web.some((request) => request.kind === "WEB_READ_ALL" && request.model === second && request.answer === "OK")).toBe(true);
    expect(new Set(web.map((request) => request.model))).toEqual(new Set([first, second]));
    expect(run.gates.requests.filter((request) => request.kind !== "PROBE" && request.model !== DEEPSEEK && request.model !== DS_OLDER_MODEL)).toEqual([]);
    const record = await webRecordOf(run.debate.runId);
    expect(record.readings.length).toBeGreaterThan(0);
    expect(new Set(record.readings.map((reading) => reading.reader))).toEqual(new Set([1]));
    expect(record.readings.some((reading) => reading.outcome === "READ")).toBe(true);
  }, 900_000);

  it("(c) every other company's AI unreachable, the usual planner and web backups among them: the web part still searches and reads", async () => {
    const run = await runPathsDebate(harness, database.pool, options("others-down", { oneCompany: true, panelRefs: [DS],
      before: (request) => request.kind !== "PROBE" && request.model !== DEEPSEEK ? { gateRefuses: "PROVIDER_NOT_REACHED" } : null }));
    const record = await webRecordOf(run.debate.runId);
    expect(record.planned.length).toBeGreaterThan(0);
    expect(record.planned.every(([, status]) => status === "PLANNED")).toBe(true);
    expect(record.readings.some((reading) => reading.outcome === "READ")).toBe(true);
    expect(run.gates.requests.filter((request) => request.kind !== "PROBE" && request.model !== DEEPSEEK)).toEqual([]);
  }, 900_000);
});

describe("a debate of several companies keeps today's web seats", () => {
  it("(d) Haiku plans and reads as reader 1, readers 2 and 3 of other companies read the top pages, and the path shows checking", async () => {
    const run = await severalCompanies();
    expect(await readRunReceiptOneCompany(personal, run.debate.runId)).toBe(false);
    const web = webRequests(run.gates.requests);
    const plans = web.filter((request) => request.kind === "WEB_DIG_PLAN" || request.kind === "WEB_PLAN");
    expect(plans.length).toBeGreaterThan(0);
    expect(new Set(plans.map((request) => request.model))).toEqual(new Set([HAIKU]));
    expect(new Set(web.filter((request) => request.kind === "WEB_READ_ALL" || request.kind === "WEB_PICK").map((request) => request.model))).toEqual(new Set([HAIKU]));
    const top = web.filter((request) => request.kind === "WEB_READ_TOP");
    expect(top.length).toBeGreaterThan(0);
    for (const request of top) expect([DEEPSEEK, GLM]).toContain(request.model);
    const record = await webRecordOf(run.debate.runId);
    expect(new Set(record.readings.map((reading) => reading.reader))).toEqual(new Set([1, 2, 3]));
    const steps = await q(database.pool, "SELECT step FROM core.path_step WHERE run_id=$1 AND step='CHECKING'", run.debate.runId);
    expect(steps.length).toBeGreaterThan(0);
  }, 900_000);
});

describe("a one-company dig of a debate of several companies", () => {
  it("(e) reuses the debate's read pages, never reading them again, their readings carried over; a new top page has reader 1 alone", async () => {
    const parent = await severalCompanies();
    const parentId = parent.debate.runId;
    const parentPages = await q(database.pool, `SELECT reading.reader, reading.maker FROM identity.web_reading AS reading
      JOIN identity.web_page AS page ON page.page_id = reading.page_id WHERE page.run_id=$1`, parentId);
    expect(new Set(parentPages.map((row) => Number(row.reader)))).toEqual(new Set([1, 2, 3]));
    // The dig: its receipt says one company (DeepSeek alone); its two picks under the debate's path b1, each a path of its own.
    const digOptions = options("dig-one", { oneCompany: true, panelRefs: [DS], source: "DIG_PICKS", paths: 2, sealSet: false, before: digWeb });
    const { debate } = await admittedPathsRun(harness, database.pool, digOptions);
    expect(await new PostgresStartPathsStore(database.pool).recordStartPaths(digSet(debate.runId))).toBe("RECORDED");
    expect(await new PostgresInvestigationRepository(database.pool).join({ ownerRef: owner!.ownerRef, parentRunId: parentId,
      childRunId: debate.runId, places: ["path:b1"], mode: "quick" })).toMatchObject({ outcome: "JOINED", digLevel: 1 });
    expect(await new PostgresDigPicksRepository(database.pool).record({ ownerRef: owner!.ownerRef, runId: debate.runId, parentRunId: parentId,
      positionRef: "b1", picks: DIG_PICKS.map((text, at) => ({ kind: "NEEDS_MORE_WEB" as const, suggestionId: `sg-${String(at + 1)}`,
        place: "path:b1", author: "AI_SUGGESTION" as const, text })) })).toBe("RECORDED");
    const dig: PathsDebateRun = await runPathsDebate(harness, database.pool, { ...digOptions, debate });
    const digId = dig.debate.runId;
    // No AI of another company is asked anything, in the dig's web part or anywhere else in it.
    expect(dig.gates.requests.filter((request) => request.kind !== "PROBE" && request.model !== DEEPSEEK)).toEqual([]);
    expect(webRequests(dig.gates.requests).filter((request) => request.kind === "WEB_READ_TOP")).toEqual([]);
    // Each of the dig's pages, with its readings: a reused page carries the debate's readings, under the companies that wrote them.
    const readings = await q(database.pool, `SELECT page.page_id::text AS page_id, reading.reader, reading.maker FROM identity.web_page AS page
      JOIN identity.web_reading AS reading ON reading.page_id = page.page_id WHERE page.run_id=$1`, digId);
    const byPage = new Map<string, { reader: number; maker: string }[]>();
    for (const row of readings) byPage.set(String(row.page_id), [...(byPage.get(String(row.page_id)) ?? []), { reader: Number(row.reader), maker: String(row.maker).toLowerCase() }]);
    const reused = [...byPage].filter(([, list]) => list.some((reading) => reading.maker !== "deepseek")).map(([pageId]) => pageId);
    expect(reused.length).toBeGreaterThan(0);
    expect(reused.some((pageId) => byPage.get(pageId)!.some((reading) => reading.reader > 1))).toBe(true);
    // Not read again: no reading call of the dig was sent a reused page.
    const sentToRead = webRequests(dig.gates.requests).filter((request) => request.kind === "WEB_READ_ALL").flatMap((request) =>
      (JSON.parse(materialOf(request).fields.find((field) => field.name === "pages")?.content ?? "[]") as { page_id: string }[]).map((page) => page.page_id));
    expect(sentToRead.length).toBeGreaterThan(0);
    expect(sentToRead.filter((pageId) => reused.includes(pageId.toLowerCase()) || reused.includes(pageId))).toEqual([]);
    // A new top page, read by the dig itself: reader 1 alone, the company's own model.
    const tops = (await q(database.pool, "SELECT page_id::text AS page_id FROM identity.web_pick WHERE run_id=$1", digId)).map((row) => String(row.page_id));
    const newTops = tops.filter((pageId) => !reused.includes(pageId));
    expect(newTops.length).toBeGreaterThan(0);
    for (const pageId of newTops) expect(byPage.get(pageId), pageId).toEqual([{ reader: 1, maker: "deepseek" }]);
  }, 1_800_000);
});

describe("a one-company debate that asked for a thing, with the web on", () => {
  it("(f) its web part asks the result's contracts of the company's model only, no reader 2 or 3; the answer asked for is written and checked by it", async () => {
    const run = await runPathsDebate(harness, database.pool, options("result", { oneCompany: true, panelRefs: [DS], endGameAttackers: 0,
      purposeLines: RESULT_LINES }));
    // Every call of the debate, web part and answer included, went to the company's one model.
    expect(run.gates.requests.filter((request) => request.kind !== "PROBE" && request.model !== DEEPSEEK)).toEqual([]);
    const web = webRequests(run.gates.requests);
    const planners = web.filter((request) => request.kind === "WEB_DIG_PLAN");
    expect(planners.length).toBeGreaterThan(0);
    for (const planner of planners) expect(materialOf(planner).contractId).toBe(WEB_DIG_PLANNER_RESULT_CONTRACT_ID);
    const readers = web.filter((request) => request.kind === "WEB_READ_ALL" && request.answer === "OK");
    expect(readers.length).toBeGreaterThan(0);
    for (const reader of readers) {
      expect(sentToReader(reader)).toEqual({ contractId: WEB_READ_ALL_EXAMPLE_CONTRACT_ID, boxes: ["question", "wanted", "answer", "pages", "site_language"], wanted: WISH });
    }
    expect(web.filter((request) => request.kind === "WEB_READ_TOP")).toEqual([]);
    // The answer asked for: written and checked by the company's model on the main answer's keys, told of the pages; no attacker on this receipt.
    const written = run.gates.requests.filter((request) => request.kind === "END_GAME_WRITE");
    expect(written.map((request) => request.model)).toEqual([DEEPSEEK]);
    expect(materialOf(written[0]!).fields.map((entry) => entry.name)).toContain("pages");
    expect(run.gates.requests.filter((request) => request.kind === "END_GAME_ATTACK")).toEqual([]);
    const answered = run.calls.filter((call) => /^(COMPOSER|POST_COMPOSE_R9|ENDGAME|RESULT):/u.test(call.call_site_key));
    expect(answered.length).toBeGreaterThanOrEqual(2);
    expect(answered.every((call) => call.actor_ref === DS && /^(COMPOSER|POST_COMPOSE_R9):/u.test(call.call_site_key))).toBe(true);
  }, 900_000);
});

describe("a debate of several companies that asked for a thing", () => {
  it("(g) with the web on, readers 1, 2 and 3 are each sent what was asked for, and nothing else new; the planner is the result's own", async () => {
    const run = await runPathsDebate(harness, database.pool, options("several-result", { endGameAttackers: 0, purposeLines: RESULT_LINES }));
    const web = webRequests(run.gates.requests).filter((request) => request.answer === "OK");
    const of = (kind: string) => web.filter((request) => request.kind === kind);
    for (const kind of ["WEB_DIG_PLAN", "WEB_READ_ALL", "WEB_READ_TOP"]) expect(of(kind).length, kind).toBeGreaterThan(0);
    for (const planner of of("WEB_DIG_PLAN")) expect(sentToReader(planner)).toMatchObject({ contractId: WEB_DIG_PLANNER_RESULT_CONTRACT_ID, wanted: undefined });
    for (const reader of of("WEB_READ_ALL")) {
      expect(sentToReader(reader)).toEqual({ contractId: WEB_READ_ALL_EXAMPLE_CONTRACT_ID, boxes: ["question", "wanted", "answer", "pages", "site_language"], wanted: WISH });
    }
    for (const reader of of("WEB_READ_TOP")) {
      expect(sentToReader(reader)).toEqual({ contractId: WEB_READ_TOP_EXAMPLE_CONTRACT_ID, boxes: ["question", "wanted", "answer", "pages"], wanted: WISH });
    }
    const record = await webRecordOf(run.debate.runId);
    expect(new Set(record.readings.filter((reading) => reading.outcome === "READ").map((reading) => reading.reader))).toEqual(new Set([1, 2, 3]));
  }, 900_000);

  it("(h) on Free the same debate searches nothing and no AI is sent a page", async () => {
    const run = await runPathsDebate(harness, database.pool, options("free-result", { plan: "free", endGameAttackers: 0, purposeLines: RESULT_LINES,
      web: { webPlan: "FREE", planSearch: true } }));
    expect(webRequests(run.gates.requests)).toEqual([]);
    expect(run.queries).toEqual([]);
    expect(run.gates.requests.some((request) => request.kind === "END_GAME_WRITE")).toBe(true);
    expect((await webRecordOf(run.debate.runId)).readings).toEqual([]);
  }, 900_000);
});
