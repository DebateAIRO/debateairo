// The web part of a path debate admitted on the AIs of one company (its receipt's `one_company` member) is done by that company's AIs
// only: its cheapest model plans the searches and reads as reader 1 (the reading, the pick), its other model, where the panel holds one,
// is the backup of both, and readers 2 and 3 are never asked. On real PostgreSQL, the REAL runner composed as main.ts composes it on
// the preview with the web step switched on (Plus), scripted gates and the scripted search (tests/support/paths-run-harness.ts), one
// encrypted owner:
//  (a) one model: it plans, reads and picks; no other model is asked anything; only reader-1 readings are on record; the sources it
//      serves say fewer readers than planned; the path never shows the "checking each point" step;
//  (b) two models of the company, the first unreachable as reader: the other reads;
//  (c) every other company's AI unreachable (the usual planner and web backups among them): the web part still searches and reads;
//  (d) a debate of several companies with the web on: today's planner, reader 1 and readers 2 and 3.
// Integration suites are skipped by the CI gate: run this file by hand, alone. Every question and page is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { migrate, type Pool } from "@debateai/db";
import { ServeRepository } from "@debateai/serve";
import { cheapestFirst } from "../../apps/runner/src/cheapest-first.js";
import { DEEPSEEK, GLM, HAIKU, MIMO, QWEN, previewDebateHarness } from "../support/preview-debate-harness.js";
import { runPathsDebate, type PathsDebateOptions } from "../support/paths-run-harness.js";
import type { GateRecord } from "../support/preview-gate-stubs.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
}, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); });
afterAll(async () => {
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

describe("one company's web part", () => {
  it("(a) one model plans, reads and picks; nobody else is asked; one reader on record; fewer readers served; no checking step", async () => {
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
    // The path shows finding sources, then arguing, and never "checking each point": no point is checked in a one-company debate.
    const steps = await q(database.pool, "SELECT path_id, step FROM core.path_step WHERE run_id=$1 ORDER BY recorded_at", runId);
    expect(steps.filter((row) => row.step === "CHECKING")).toEqual([]);
    expect(steps.some((row) => row.step === "ARGUING")).toBe(true);
    expect(await q(database.pool, "SELECT mark FROM core.path_point_mark WHERE run_id=$1 AND mark IN ('CHECKING','CHECKED')", runId)).toEqual([]);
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
    const run = await runPathsDebate(harness, database.pool, options("several"));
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
