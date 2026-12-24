// tests/integration/live-line-http.test.ts
// The line an open page keeps, on real PostgreSQL through the API's own routes on a real socket, on the logins main.ts gives them: what
// each change says and to whom, the token that closes the gap between a page's read and its line, sleep, two API processes, the end of a
// sign-in, the limits, what a look costs, and the way through the website's proxy. Data is made up.
import { randomUUID } from "node:crypto";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApi, PostgresAskApplication } from "@debateai/api";
import { WorkItemRepository } from "@debateai/battery";
import { RunRepository, migrate, outsideRequestScope, type Pool } from "@debateai/db";
import { ADMISSION_POLICY_REGISTER_ROW, admissionPolicyFromValue } from "@debateai/register";
import { SynthesisCheckRepository } from "@debateai/serve";
import { AdmissionLimiter } from "../../apps/api/src/admission.js";
import { LiveLineEngine, type LiveLineTiming, type LivePeer, type LiveWatch } from "../../apps/api/src/live/engine.js";
import { LIVE_LINE_LIMITS, LiveLineSlots, type LiveLineLimits } from "../../apps/api/src/live/limits.js";
import { PostgresLiveMarksRepository, PostgresLiveSessionReader } from "../../apps/api/src/live/marks.js";
import { liveTokenKeyFrom } from "../../apps/api/src/live/token.js";
import { PublicDebateUnavailableError } from "../../apps/api/src/publications.js";
import { createSynthesisAnswerAccess } from "../../apps/api/src/synthesis-check/hold.js";
import { fixtureDiscoveredPanel } from "../support/discoveredPanel.js";
import { TEST_APP_ORIGIN, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";
import { openLiveLine } from "../support/live-line-reader.js";
import { TEST_RELEASE_KEY } from "../support/releaseKey.js";
import { httpIdentityFor, provisionRlsLogins, seedSessionAccount, type ApiTestPools, type RlsLogins, type RlsTestAccount } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const TOKEN = "x-debateai-live";
const KEY = liveTokenKeyFrom(Buffer.alloc(32, 5));
const QUICK: Partial<LiveLineTiming> = { lookMs: 60, heartbeatMs: 300, sessionMs: 300, sessionGraceMs: 5_000 };
const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;

let database: TestDatabase;
let logins: RlsLogins;
let pools: ApiTestPools;
let ana: RlsTestAccount;
let ion: RlsTestAccount;
let closing: (() => Promise<unknown>)[] = [];

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  logins = await provisionRlsLogins(database);
  pools = logins.apiPools();
  ana = await seedSessionAccount(database.pool, "ana");
  ion = await seedSessionAccount(database.pool, "ion");
}, 300_000);
afterEach(async () => { for (const close of closing.splice(0).reverse()) await close(); });
afterAll(async () => { await logins?.end(); await database?.stop(); });

// Fixtures: a debate and its public page, written by the superuser as the product writes them.
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
async function run(owner: RlsTestAccount): Promise<string> {
  const runId = await new RunRepository(database.pool).startRun({
    questionLine: "Should the harbour get a second pier?", principal: { kind: "legacy", legacyAskerId: `asker:live-line:${randomUUID()}` },
    sessionId: `session:live-line:${randomUUID()}`, callerScope: "ASKER", asOf: new Date("2026-10-11T00:00:00.000Z"), askerRiskTier: "casual",
    effectiveRiskTier: "casual", tierSource: "ASKER", tierProvenanceRef: "asker:live-line", compositionBudgetTier: "low", depthParams: { depth: 1 },
    discoveredPanel: fixtureDiscoveredPanel(1), strangerSampleRate: 1, envelopeBasis: { source: "test-layer" }, registerVersion: 1,
    batteryVersion: "live-line-test-layer", batteryRows: [] });
  await database.pool.query("SELECT core.append_run_ownership_event($1,$2)", [runId, owner.ownerRef]);
  return runId;
}
const finish = (runId: string) => persistTerminalRun({ pool: database.pool, runId, fixtureKey: randomUUID(), factBundle: FACTS });
const visibility = (runId: string, ref: string, state: "PUBLISHED" | "PRIVATE"): readonly [string, readonly unknown[]] => [
  `INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
    VALUES ($1,$2,$3,$4,$5,2,$6,now(),ledger.allocate_sequence())`,
  [randomUUID(), runId, ref, state, randomUUID(), state === "PUBLISHED" ? "PUBLIC_INDEXED_V1" : "COPIES_MAY_PERSIST_V1"]];
async function publish(runId: string): Promise<string> {
  const ref = randomUUID();
  await seeded([["INSERT INTO core.publication_ref_tombstone (ref,ref_kind,created_at) VALUES ($1,'publication_ref',now())", [ref]],
    ["INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,$3::jsonb,now())",
      [ref, runId, JSON.stringify({ v: 1, keyId: `publication-snapshot:${ref}:v1`, nonce: "AAAA", tag: "AAAA", ct: "YQ==" })]],
    visibility(runId, ref, "PUBLISHED")]);
  return ref;
}
const unpublish = (runId: string, ref: string) => seeded([visibility(runId, ref, "PRIVATE")]);
async function review(ref: string, action: "HIDE" | "REPUBLISH"): Promise<void> {
  const eventId = randomUUID();
  const revision = (await database.pool.query<{ n: number }>("SELECT COALESCE(max(revision),0)::int + 1 AS n FROM identity.public_review_event WHERE publication_ref=$1", [ref])).rows[0]!.n;
  await seeded([[`INSERT INTO identity.public_review_event (event_id,publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,$2,$3,$4,NULL,NULL,$5,$6,$7)`, [eventId, ref, revision, action, randomUUID(), randomUUID(), "0".repeat(64)]],
    ...(action === "HIDE" ? [[`INSERT INTO identity.moderation_ground (event_id, publication_ref, grounds, source, interim) VALUES ($1,$2,ARRAY['REVIEW_HOLD'],'OWN_INITIATIVE',true)`, [eventId, ref]] as const] : [])]);
}
/** A name on the page changes, which is the smallest thing a public page can show differently. */
const rename = (who: RlsTestAccount) => seeded([[`UPDATE identity."user" SET pseudonym=$2 WHERE user_id=$1`, [who.userId, `name-${randomUUID()}`]]]);
async function saveQuestion(owner: RlsTestAccount): Promise<void> {
  const id = randomUUID();
  const sealed = JSON.stringify({ v: 1, keyId: `saved-question:${id}:v1`, nonce: "AAAA", ct: "YQ==", tag: "AAAA" });
  await database.pool.query("INSERT INTO identity.saved_question(saved_question_id,owner_ref,revision,title_ciphertext,content_ciphertext) VALUES ($1,$2,1,$3::jsonb,$3::jsonb)", [id, owner.ownerRef, sealed]);
}
async function upvote(ref: string, voter: RlsTestAccount): Promise<void> {
  await seeded([["INSERT INTO identity.public_debate_upvote(publication_ref,owner_ref) VALUES ($1,$2)", [ref, voter.ownerRef]]]);
}

/** A pool whose statements are counted. */
function counted(pool: Pool): Readonly<{ pool: Pick<Pool, "query">; count: { statements: number } }> {
  const count = { statements: 0 };
  return { count, pool: { query: ((...args: Parameters<Pool["query"]>) => { count.statements += 1; return pool.query(...args); }) as Pool["query"] } };
}
/** What the test may take away from a running process; `log` set: the engine writes its own journal. */
type ProcessState = { draining?: boolean; marksDown?: boolean; signInsDown?: boolean; readsDown?: boolean; page?: PageAnswer; log?: true };
/** What the public page's read says instead, while its mark still says that the page is shown. */
type PageAnswer = "GONE" | "HELD" | "UNREADABLE" | "UNREADABLE_AND_HELD" | "FAILS";
const away = (): Promise<never> => Promise.reject(Object.assign(new Error("away"), { code: "ECONNREFUSED" }));
function enginePorts(limits: Partial<LiveLineLimits> = {}, timing: Partial<LiveLineTiming> = {}, state: ProcessState = {}) {
  const marks = counted(pools.system);
  const signIns = counted(pools.authorizationSystem);
  const repository = new PostgresLiveMarksRepository(marks.pool);
  const sessions = new PostgresLiveSessionReader(signIns.pool);
  const engine = new LiveLineEngine({ key: KEY, timing: { ...QUICK, ...timing }, draining: () => state.draining === true, ...(state.log ? {} : { log: () => undefined }),
    source: { publicMarks: (refs) => state.marksDown ? away() : repository.publicMarks(refs), ownMarks: (refs) => state.marksDown ? away() : repository.ownMarks(refs),
      debateMarks: (pairs) => state.marksDown ? away() : repository.debateMarks(pairs), sessions: (hashes) => state.signInsDown ? away() : sessions.read(hashes) } });
  const slots = new LiveLineSlots({ ...LIVE_LINE_LIMITS, openingsPerAddress: 1_000, looksPerAddress: 1_000, ...limits });
  return { engine, slots, marks: marks.count, signIns: signIns.count,
    ports: { engine, slots, readSession: async (hash: string) => state.signInsDown ? away() : (await sessions.read([hash])).get(hash) ?? null } };
}
/** One API process: its own engine, its own limits, the shared database. */
async function startApi(options: Readonly<{ limits?: Partial<LiveLineLimits>; timing?: Partial<LiveLineTiming>; state?: ProcessState; without?: true }> = {}) {
  const live = enginePorts(options.limits, options.timing, options.state);
  const application = new PostgresAskApplication(pools.runtime, {} as never, { releaseKey: TEST_RELEASE_KEY, registerVersion: 1 } as never, undefined,
    pools.contentProvision, { server: pools.serverAskAdmission, legacy: pools.legacyAskAdmission });
  const readRun = application.readRun.bind(application);
  application.readRun = (...args) => options.state?.readsDown ? away() : readRun(...args);
  const api = buildApi({
    application, synthesisAnswerAccess: createSynthesisAnswerAccess({ repository: new SynthesisCheckRepository(pools.runtime), deadlineMs: 3_600_000 }),
    sessions: testSessionApplication([ana, ion].map(httpIdentityFor)), allowedOrigin: TEST_APP_ORIGIN, releaseKey: TEST_RELEASE_KEY,
    admission: new AdmissionLimiter(admissionPolicyFromValue(ADMISSION_POLICY_REGISTER_ROW.value, ADMISSION_POLICY_REGISTER_ROW.sourceRef)),
    publications: {
      readPublicDebate: async (ref: string) => {
        const says = options.state?.page;
        if (says === undefined) return pageRead(ref);
        if (says === "FAILS") throw new Error("made up");
        if (says.startsWith("UNREADABLE")) throw new PublicDebateUnavailableError();
        return null;
      },
      isUnderReview: async (ref: string) => options.state?.page === undefined ? await pageState(ref) === "HELD" : options.state.page.endsWith("HELD")
    } as never,
    ...(options.without ? {} : { liveLine: live.ports })
  });
  const base = await api.listen({ port: 0, host: "127.0.0.1" });
  closing.push(() => api.close());
  return { ...live, api, base };
}
const pageState = async (ref: string): Promise<string | null> => (await pools.system.query<{ state: string }>(
  "SELECT state FROM identity.read_live_public_marks(ARRAY[$1]::uuid[])", [ref])).rows[0]?.state ?? null;
/** The page's read, as short as the contract allows; `during` runs once, in the middle of it. */
let during: (() => Promise<void>) | null = null;
async function pageRead(ref: string) {
  if (await pageState(ref) !== "SHOWN") return null;
  const at = new Date("2026-10-11T00:00:00.000Z").toISOString();
  const change = during;
  during = null;
  if (change !== null) await outsideRequestScope(change);
  return { public_ref: ref, author_pseudonym: "name", published_at: at, question: "Should the harbour get a second pier?",
    answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: [{ text: "The first answer." }], badges: [],
      residual_objections: [], reversal_point: "none", as_of: at, nodes: [], edges: [], tree_included: true } };
}

const open = (base: string, path: string, headers: Readonly<Record<string, string>> = {}) => openLiveLine(closing, base, path, headers);
const as = (who: RlsTestAccount, more: Readonly<Record<string, string>> = {}): Record<string, string> => ({ ...testSessionHeaders(httpIdentityFor(who)), ...more });
const line = (ref: string): string => `/v1/public/debates/${ref}/live`;
/** Long enough for several looks: what has not been said by then is not said. */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 400));

describe("a public debate, for a visitor", () => {
  it("says PAGE when the page reads differently, with a token and nothing about the change; an upvote says nothing", async () => {
    const runId = await run(ana);
    const ref = await publish(runId);
    const { base } = await startApi();
    const reader = await open(base, line(ref));
    expect(reader.response.status).toBe(200);
    expect(reader.response.headers.get("content-type")).toBe("text/event-stream");
    expect(reader.response.headers.get("cache-control")).toBe("no-store");
    expect(reader.response.headers.get("x-debateai-release")).toBe(TEST_RELEASE_KEY);
    expect(reader.response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(reader.response.headers.get("set-cookie")).toBeNull();
    // The first bytes come at once, before anything happens: the page then knows that its line works.
    await reader.until((text) => text.startsWith(`: open\n\nid: ${reader.response.headers.get(TOKEN)!}\n\n`));
    await upvote(ref, ion);
    await quiet();
    expect(reader.events()).toEqual([]);
    await rename(ana);
    await reader.until((text) => text.includes("event: PAGE"));
    await reader.until((text) => text.includes(": keep-alive\n\n"));
    // Everything the line ever said, but for its tokens: no id, word, name or number of the debate.
    expect(reader.text().replace(/^id: p[\w-]{22}\.c[\w-]{22}$/gmu, "id: T").replaceAll(": keep-alive\n\n", "")).toBe(': open\n\nid: T\n\nevent: PAGE\nid: T\ndata: {"spread_ms":0}\n\n');
  });

  it("is one short answer for every page that is not there: made up, never public, private again; the page's own 410 under review", async () => {
    const [hidden, gone, never] = [await run(ana), await run(ana), await run(ana)];
    const [heldRef, goneRef] = [await publish(hidden), await publish(gone)];
    await review(heldRef, "HIDE");
    await unpublish(gone, goneRef);
    const { base, marks, slots } = await startApi();
    const answers = await Promise.all([randomUUID(), never, goneRef, "not-an-id"].map(async (id) => {
      const [response, once] = await Promise.all([fetch(`${base}${line(id)}`), fetch(`${base}${line(id)}?once=1`)]);
      return [response.status, await response.text(), response.headers.get(TOKEN), once.status, await once.text(), once.headers.get(TOKEN)];
    }));
    for (const answer of answers) expect(answer).toEqual([404, '{"error":"DEBATE_NOT_FOUND"}', null, 404, '{"error":"DEBATE_NOT_FOUND"}', null]);
    const held = await fetch(`${base}${line(heldRef)}`);
    expect([held.status, await held.json(), held.headers.get(TOKEN), held.headers.get("cache-control")]).toEqual([410, { error: "DEBATE_UNDER_REVIEW" }, null, "no-store"]);
    // Nobody who was refused holds a place, and with no line open nobody asks the database again.
    expect(slots.held()).toEqual({ visitors: 0, signedIn: 0, names: 0 });
    const before = marks.statements;
    await quiet();
    expect(marks.statements).toBe(before);
  });

  it("hidden for review, shown again, made private: PAGE each time, and the line ends once the page is not public", async () => {
    const runId = await run(ana);
    const ref = await publish(runId);
    const { base, slots } = await startApi();
    const reader = await open(base, line(ref));
    const said = async (n: number) => reader.until(() => reader.events().length === n);
    await said(0);
    await review(ref, "HIDE");
    await said(1);
    await review(ref, "REPUBLISH");
    await said(2);
    await unpublish(runId, ref);
    await reader.until((_text, ended) => ended);
    expect(reader.events()).toEqual(["PAGE", "PAGE", "PAGE"]);
    await vi.waitFor(() => expect(slots.held().names).toBe(0));
  });

  it("says CARDS when a card is taken or free again, and not PAGE; a reader who comes back after it is told", async () => {
    const [runId, holder] = [await run(ana), randomUUID()];
    const ref = await publish(runId);
    const { base } = await startApi();
    const reader = await open(base, line(ref));
    await reader.until((text) => text.includes("id: "));
    const before = reader.response.headers.get(TOKEN)!;
    await seeded([["INSERT INTO identity.public_card_hold (run_id,card_no,owner_ref,publication_ref,position_ref) VALUES ($1,1,$2,$3,'added:w')", [holder, ion.ownerRef, ref]]]);
    await reader.until(() => reader.events().length === 1);
    const late = await open(base, line(ref), { "last-event-id": before });
    await late.until(() => late.events().length === 1);
    await seeded([["DELETE FROM identity.public_card_hold WHERE run_id=$1", [holder]]]);
    await reader.until(() => reader.events().length === 2);
    await quiet();
    expect([reader.events(), late.events()]).toEqual([["CARDS", "CARDS"], ["CARDS", "CARDS"]]);
    expect(reader.text()).not.toContain("added:w");
  });

  it("misses nothing between the page's read and the line: the read names what it saw, taken before it", async () => {
    const ref = await publish(await run(ana));
    const { base } = await startApi();
    const read = async () => { const response = await fetch(`${base}/v1/public/debates/${ref}`); return { status: response.status, token: response.headers.get(TOKEN), body: await response.json() as object }; };
    const first = await read();
    expect(first.status).toBe(200);
    expect(first.token).toMatch(/^p[\w-]{22}\.c[\w-]{22}$/u);
    expect(JSON.stringify(first.body)).not.toContain(first.token);
    const calm = await open(base, line(ref), { "last-event-id": first.token! });
    await quiet();
    expect(calm.events()).toEqual([]);
    // Between the read and the opening.
    await rename(ana);
    const late = await open(base, line(ref), { "last-event-id": first.token! });
    await late.until(() => late.events().length === 1);
    // In the middle of the read: its token is from before the read, so the change is still told.
    during = () => rename(ana);
    const torn = await read();
    const told = await open(base, line(ref), { "last-event-id": torn.token! });
    await told.until(() => told.events().length === 1);
    // A read of a page that is not public names nothing, and a token that this API did not write is no token.
    expect((await fetch(`${base}/v1/public/debates/${randomUUID()}`)).headers.get(TOKEN)).toBeNull();
    const madeUp = await open(base, line(ref), { "last-event-id": "0f7a-not-ours" });
    await madeUp.until((text) => text.includes("id: "));
    expect(madeUp.events()).toEqual([]);
  });

  it("after sleep, told on returning what moved meanwhile, by any process that holds the same secret", async () => {
    const ref = await publish(await run(ana));
    const [first, second] = [await startApi(), await startApi()];
    const before = await open(first.base, line(ref));
    await before.until((text) => text.includes("id: "));
    const known = before.token();
    before.leave();
    const untouched = await open(second.base, line(ref), { "last-event-id": known });
    await quiet();
    expect(untouched.events()).toEqual([]);
    await rename(ana);
    const back = await open(second.base, line(ref), { "last-event-id": known });
    await back.until(() => back.events().length === 1);
    expect([back.events(), back.response.headers.get(TOKEN), back.token() === known]).toEqual([["PAGE"], known, false]);
  });

  it("two API processes each tell their own readers", async () => {
    const ref = await publish(await run(ana));
    const readers = await Promise.all((await Promise.all([startApi(), startApi()])).map(({ base }) => open(base, line(ref))));
    for (const reader of readers) await reader.until((text) => text.includes("id: "));
    await rename(ana);
    for (const reader of readers) await reader.until(() => reader.events().length === 1);
    expect(readers[0]!.token()).toBe(readers[1]!.token());
  });

  it("another site's page opens none, and an API without the lines says so as a failure of its own, never as a page that is gone", async () => {
    const ref = await publish(await run(ana));
    const { base } = await startApi();
    for (const [path, headers] of [[line(ref), {}], ["/v1/live", as(ana)]] as const) {
      const foreign = await fetch(`${base}${path}`, { headers: { ...headers, origin: "https://elsewhere.test" } });
      expect([foreign.status, await foreign.json()]).toEqual([403, { error: "CSRF_VALIDATION_FAILED" }]);
    }
    expect((await open(base, line(ref), { origin: TEST_APP_ORIGIN })).response.status).toBe(200);
    const old = await startApi({ without: true });
    for (const [path, headers] of [[line(ref), {}], ["/v1/live", as(ana)]] as const) expect((await fetch(`${old.base}${path}`, { headers })).status).toBe(503);
    const read = await fetch(`${old.base}/v1/public/debates/${ref}`);
    expect([read.status, read.headers.get(TOKEN)]).toEqual([200, null]);
  });
});

describe("an answer that is not the page or the line", () => {
  it("carries no token, whatever its status: on the page's own read, on both lines and at a slow look", async () => {
    const [ref, heldRef, mine, theirs] = [await publish(await run(ana)), await publish(await run(ana)), await run(ana), await run(ion)];
    await review(heldRef, "HIDE");
    const state: ProcessState = {};
    const { base } = await startApi({ state });
    const own = as(ana);
    const answer = async (from: string, path: string, headers: Readonly<Record<string, string>> = {}) => {
      const response = await fetch(`${from}${path}`, { headers });
      const said = [response.status, response.headers.get(TOKEN), /[dpl][\w-]{22}/u.test(JSON.stringify([...response.headers]))];
      if (response.status === 200) await response.body?.cancel(); else expect(await response.text()).not.toContain('"token"');
      return said;
    };
    const both = async (from: string, status: number, paths: readonly (readonly [string, Readonly<Record<string, string>>])[]) => {
      for (const [path, headers] of paths) for (const at of [path, `${path}${path.includes("?") ? "&" : "?"}once=1`]) expect(await answer(from, at, headers), at).toEqual([status, null, false]);
    };
    const page = `/v1/public/debates/${ref}`;
    expect((await answer(base, page))[1]).toMatch(/^p/u);
    // The page's own read, when its mark was read as shown a moment before.
    for (const [says, status] of [["GONE", 404], ["HELD", 410], ["UNREADABLE", 503], ["UNREADABLE_AND_HELD", 410], ["FAILS", 500]] as const) {
      state.page = says;
      expect(await answer(base, page), says).toEqual([status, null, false]);
    }
    delete state.page;
    expect(await answer(base, `/v1/public/debates/${heldRef}`)).toEqual([410, null, false]);
    expect(await answer(base, `/v1/public/debates/${randomUUID()}`)).toEqual([404, null, false]);
    await both(base, 401, [["/v1/live", {}], [`/v1/live?run=${mine}`, {}], [`/v1/live?publication=${ref}`, { cookie: `__Host-debateai-session=${ana.revokedToken}` }]]);
    await both(base, 403, [[line(ref), { origin: "https://elsewhere.test" }], [`/v1/live?run=${mine}`, { ...own, origin: "https://elsewhere.test" }]]);
    await both(base, 404, [[line(randomUUID()), {}], [`/v1/live?run=${theirs}`, own], [`/v1/live?run=${randomUUID()}`, own], [`/v1/live?publication=${randomUUID()}`, own]]);
    await both(base, 410, [[line(heldRef), {}], [`/v1/live?publication=${heldRef}`, own]]);
    const every = [[line(ref), {}], ["/v1/live", own], [`/v1/live?publication=${ref}`, own], [`/v1/live?run=${mine}`, own]] as const;
    state.marksDown = true;
    await both(base, 503, every);
    state.marksDown = false;
    // The debate's marks are there and only its read's decision, or only the sign-in, cannot be had.
    state.readsDown = true;
    await both(base, 503, every.slice(3));
    state.readsDown = false;
    state.signInsDown = true;
    await both(base, 503, every.slice(1));
    state.signInsDown = false;
    state.draining = true;
    await both(base, 503, every);
    await both((await startApi({ without: true })).base, 503, every);
    await both((await startApi({ limits: { visitors: 0, signedIn: 0, looksPerAddress: 0 } })).base, 429, every);
  });
});

/** The database login of every statement while `work` runs, by the statement's text: the product's own rows only. */
async function loginsOf(work: () => Promise<unknown>): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const seen = new Map<string, Set<string>>();
  const spy = vi.spyOn(pg.Client.prototype, "query");
  const query = spy.getMockImplementation();
  expect(query).toBeUndefined();
  try {
    await work();
    spy.mock.calls.forEach(([asked], at) => {
      const text = typeof asked === "string" ? asked : (asked as { text?: string } | null)?.text ?? "";
      if (!/\b(?:core|serve|identity|ledger)\./u.test(text)) return;
      seen.set(text, (seen.get(text) ?? new Set()).add((spy.mock.contexts[at] as unknown as { user?: string }).user ?? ""));
    });
  } finally { spy.mockRestore(); }
  return seen;
}

describe("a signed-in account", () => {
  it("has the line's opening and slow look read its own debate on the login the debate's own read has, so the database holds both to its rows", async () => {
    const mine = await run(ana);
    const { base } = await startApi({ timing: { lookMs: 60_000 } });
    const read = await loginsOf(async () => { expect((await fetch(`${base}/v1/runs/${mine}`, { headers: as(ana) })).status).toBe(200); });
    const request = new Set([...read.values()].flatMap((users) => [...users]));
    expect(read.size).toBeGreaterThan(2);
    for (const path of [`/v1/live?run=${mine}`, `/v1/live?run=${mine}&once=1`]) {
      const opening = await loginsOf(async () => { const reader = await open(base, path, as(ana)); expect(reader.response.status).toBe(200); reader.leave(); });
      // Every statement of the read is there, each on the login it has there and on no other.
      for (const [text, users] of read) expect([text, [...opening.get(text) ?? []]]).toEqual([text, [...users]]);
      // The marks alone are read across accounts.
      for (const [text, users] of opening) if ([...users].some((user) => !request.has(user))) expect(text).toMatch(/identity\.read_live_/u);
    }
  });

  it("hears of its own list and of the debate on screen, and nobody else's changes", async () => {
    const [mine, theirs] = [await run(ana), await run(ion)];
    const { base } = await startApi();
    const [list, debate, other] = [await open(base, "/v1/live", as(ana)), await open(base, `/v1/live?run=${mine}`, as(ana)), await open(base, "/v1/live", as(ion))];
    for (const reader of [list, debate, other]) await reader.until((text) => text.includes("id: "));
    await finish(mine);
    await list.until(() => list.events().includes("LIST"));
    await debate.until(() => debate.events().includes("DEBATE") && debate.events().includes("LIST"));
    await quiet();
    expect(other.events()).toEqual([]);
    const [listSaid, debateSaid] = [list.events().length, debate.events().length];
    await saveQuestion(ana);
    await list.until(() => list.events().length > listSaid);
    await debate.until(() => debate.events().length > debateSaid);
    expect(debate.events().slice(debateSaid)).toEqual(["LIST"]);
    await finish(theirs);
    await other.until(() => other.events().includes("LIST"));
    await quiet();
    expect([list.events().length, debate.events().length]).toEqual([listSaid + 1, debateSaid + 1]);
    expect(new Set(list.events())).toEqual(new Set(["LIST"]));
    // Neither line carries an id: of the debate, the account or the session.
    for (const id of [mine, ana.ownerRef, ana.userId, ana.sessionId]) expect(list.text() + debate.text()).not.toContain(id);
  });

  it("someone else's debate, a made-up one and two debates at once are all the same nothing", async () => {
    const theirs = await run(ion);
    const { base, slots } = await startApi();
    for (const id of [theirs, randomUUID(), "x"]) {
      for (const once of ["", "&once=1"]) {
        const response = await fetch(`${base}/v1/live?run=${id}${once}`, { headers: as(ana) });
        expect([response.status, await response.text()]).toEqual([404, '{"error":"RUN_NOT_FOUND"}']);
      }
    }
    const ref = await publish(theirs);
    expect((await fetch(`${base}/v1/live?run=${theirs}&publication=${ref}`, { headers: as(ana) })).status).toBe(404);
    expect((await fetch(`${base}/v1/live?publication=${theirs}`, { headers: as(ana) })).status).toBe(404);
    // A public debate is anyone's to watch.
    expect((await open(base, `/v1/live?publication=${ref}`, as(ana))).response.status).toBe(200);
    expect(slots.held().signedIn).toBe(1);
  });

  it("on its own debate made public: DEBATE says so, then PAGE for what the public page shows", async () => {
    const mine = await run(ana);
    await finish(mine);
    const { base } = await startApi();
    const reader = await open(base, `/v1/live?run=${mine}`, as(ana));
    await reader.until((text) => text.includes("id: "));
    const ref = await publish(mine);
    await reader.until(() => reader.events().includes("DEBATE"));
    await quiet();
    expect(reader.events()).not.toContain("PAGE");
    await review(ref, "HIDE");
    await review(ref, "REPUBLISH");
    await quiet();
    const said = reader.events().length;
    await rename(ana);
    await reader.until(() => reader.events().length > said);
    expect(reader.events().slice(said)).toEqual(["PAGE"]);
  });

  it("is served its own debate exactly while the debate's own read serves it: at the opening, at a slow look and while the line is open", async () => {
    const { base, slots } = await startApi();
    const answers = async (runId: string, who: RlsTestAccount) => {
      const read = await fetch(`${base}/v1/runs/${runId}`, { headers: as(who) });
      const once = await fetch(`${base}/v1/live?run=${runId}&once=1`, { headers: as(who) });
      const line_ = await open(base, `/v1/live?run=${runId}`, as(who));
      line_.leave();
      const body = await once.json();
      expect([once.status, line_.response.status]).toEqual(read.status === 200 ? [200, 200] : [404, 404]);
      if (read.status !== 200) expect(body).toEqual({ error: "RUN_NOT_FOUND" });
      return read.status;
    };
    // What may happen to a debate, and whether its read still answers then. This one's text is not sealed, so its read answers until its rows
    // are gone; a sealed one, whose read stops with its key, is deleted in tests/integration/private-copy-routes-e2e.test.ts.
    const ends: ReadonlyArray<readonly [string, boolean, (runId: string) => Promise<unknown>]> = [
      ["being deleted", true, (runId) => seeded([["INSERT INTO serve.private_run_key_cleanup_intent(request_ref,user_id,run_id,requested_at,cleanup_publication_refs) VALUES ($1,$2,$3,now(),'{}')",
        [randomUUID(), ana.userId, runId]]])],
      ["erased", true, (runId) => seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [runId]]])],
      ["removed by the end check", false, (runId) => seeded([["INSERT INTO serve.synthesis_check_removal_request (request_id,result_id,run_id) VALUES ($1,$2,$3)", [randomUUID(), randomUUID(), runId]]])],
      ["handed to another account", false, (runId) => database.pool.query("SELECT core.append_run_ownership_event($1,$2)", [runId, ion.ownerRef])]
    ];
    for (const [what, served, end] of ends) {
      const mine = await run(ana);
      expect(await answers(mine, ana), what).toBe(200);
      expect(await answers(mine, ion), what).toBe(404);
      const reader = await open(base, `/v1/live?run=${mine}`, as(ana));
      await reader.until((text) => text.includes("id: "));
      await end(mine);
      await reader.until(() => reader.events().includes("DEBATE"));
      expect(await answers(mine, ana), what).toBe(served ? 200 : 404);
      await quiet();
      expect([what, reader.ended(), reader.events().filter((event) => event !== "LIST")]).toEqual([what, !served, ["DEBATE"]]);
      reader.leave();
    }
    // Its answer held while it is checked at the end: the read serves the debate and says so, and the line stays.
    const held = await run(ana);
    const reader = await open(base, `/v1/live?run=${held}`, as(ana));
    await reader.until((text) => text.includes("id: "));
    const settled = await finish(held);
    await seeded([["INSERT INTO serve.synthesis_check_request(request_id,run_id,answer_id,answer_version) VALUES ($1,$2,$3,1)", [randomUUID(), held, settled.answerId]]]);
    await reader.until(() => reader.events().includes("DEBATE"));
    expect((await (await fetch(`${base}/v1/runs/${held}`, { headers: as(ana) })).json() as { synthesis_check?: string }).synthesis_check).toBe("CHECKING");
    expect(await answers(held, ana)).toBe(200);
    await quiet();
    expect(reader.ended()).toBe(false);
    reader.leave();
    await vi.waitFor(() => expect(slots.held().names).toBe(0));
  });

  it("a debate replaced by a newer run is watched under the newer one, and a line on the older one ends", async () => {
    const { base } = await startApi();
    const [old, newer] = [await run(ana), await run(ana)];
    const reader = await open(base, `/v1/live?run=${old}`, as(ana));
    await reader.until((text) => text.includes("id: "));
    await seeded([["INSERT INTO core.run_supersession(old_run_id,new_run_id,reason) VALUES ($1,$2,'READMITTED')", [old, newer]]]);
    await reader.until((_text, ended) => ended);
    expect(reader.events()).toContain("DEBATE");
    const back = await open(base, `/v1/live?run=${old}`, as(ana));
    await back.until((text) => text.includes("id: "));
    const said = back.events().length;
    await finish(newer);
    await back.until(() => back.events().slice(said).includes("DEBATE"));
    expect(back.ended()).toBe(false);
  });

  it("when the database is away a returning page is asked to come back shortly, never told that its sign-in or its debate is gone", async () => {
    const state: ProcessState = {};
    const { base } = await startApi({ state });
    const mine = await run(ana);
    const answer = async () => { const response = await fetch(`${base}/v1/live?run=${mine}`, { headers: as(ana) });
      return [response.status, response.headers.get("retry-after"), await response.json()]; };
    const SHORTLY = [503, "5", { error: "LIVE_LINE_UNAVAILABLE", message: "LIVE_LINE_UNAVAILABLE" }];
    for (const part of ["signInsDown", "marksDown", "readsDown"] as const) {
      state[part] = true;
      expect(await answer(), part).toEqual(SHORTLY);
      state[part] = false;
    }
    expect((await open(base, `/v1/live?run=${mine}`, as(ana))).response.status).toBe(200);
  });

  it("needs a good sign-in, is never a use of it, and ends soon after it is over", async () => {
    const { base, slots } = await startApi();
    const wrong: readonly Record<string, string>[] = [{}, { cookie: "__Host-debateai-session=x" }, { cookie: `__Host-debateai-session=${ana.revokedToken}` },
      { cookie: `__Host-debateai-session=${ana.expiredToken}` }];
    for (const headers of wrong) for (const path of ["/v1/live", "/v1/live?once=1", `/v1/live?run=${ana.runId}`]) {
      const response = await fetch(`${base}${path}`, { headers });
      expect([response.status, await response.json()]).toEqual([401, { error: "SESSION_REQUIRED" }]);
    }
    const eva = await seedSessionAccount(database.pool, "eva");
    const row = async () => (await database.pool.query("SELECT last_seen_at,idle_expires_at,absolute_expires_at FROM identity.session WHERE session_id=$1", [eva.sessionId])).rows[0];
    const before = await row();
    const reader = await open(base, "/v1/live", as(eva));
    expect(reader.response.headers.get("set-cookie")).toBeNull();
    const once = await fetch(`${base}/v1/live?once=1`, { headers: as(eva) });
    expect([once.status, once.headers.get("set-cookie")]).toEqual([200, null]);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(reader.ended()).toBe(false);
    expect(await row()).toEqual(before);
    await database.pool.query("UPDATE identity.session SET revoked_at=clock_timestamp() WHERE session_id=$1", [eva.sessionId]);
    await reader.until((_text, ended) => ended);
    expect(reader.events()).toEqual([]);
    expect((await fetch(`${base}/v1/live`, { headers: as(eva) })).status).toBe(401);
    await vi.waitFor(() => expect(slots.held().names).toBe(0));
  });
});

describe("the slow look", () => {
  it("answers the token as it is now, and no line: the same as the line's, and another after a change", async () => {
    const ref = await publish(await run(ana));
    const { base, slots } = await startApi();
    const look = async (path: string, headers = {}) => { const response = await fetch(`${base}${path}`, { headers });
      const body = await response.json() as { token: string }; expect(response.headers.get(TOKEN)).toBe(body.token); expect(response.headers.get("cache-control")).toBe("no-store"); return body; };
    const visitor = await look(`${line(ref)}?once=1`);
    expect(Object.keys(visitor)).toEqual(["token"]);
    const reader = await open(base, line(ref));
    expect(reader.response.headers.get(TOKEN)).toBe(visitor.token);
    const member = await look(`/v1/live?publication=${ref}&once=1`, as(ion));
    expect(member.token.split(".").slice(0, 2).join(".")).toBe(visitor.token);
    expect(slots.held()).toMatchObject({ visitors: 1, signedIn: 0 });
    await rename(ana);
    expect((await look(`${line(ref)}?once=1`)).token).not.toBe(visitor.token);
  });
});

describe("the limits", () => {
  const refused = async (response: Response) => [response.status, Number(response.headers.get("retry-after")) > 0, await response.json()];
  const REFUSED = [429, true, { error: "LIVE_LINES_LIMITED", message: "LIVE_LINES_LIMITED" }];

  it("over a place's limit: 429 with a time to wait, before anything is read; a reader who leaves frees the place", async () => {
    const [a, b] = [await publish(await run(ana)), await publish(await run(ana))];
    const { base, marks } = await startApi({ limits: { perAddress: 2, retryAfterSeconds: 900 }, timing: { lookMs: 60_000 } });
    const first = await open(base, line(a));
    expect([first.response.status, (await open(base, line(b))).response.status]).toEqual([200, 200]);
    const before = marks.statements;
    const third = await fetch(`${base}${line(a)}`);
    expect(third.headers.get("retry-after")).toBe("900");
    expect(await refused(third)).toEqual(REFUSED);
    expect(marks.statements).toBe(before);
    // The slow look is what is left to it, and it still works.
    expect((await fetch(`${base}${line(a)}?once=1`)).status).toBe(200);
    first.leave();
    await vi.waitFor(async () => expect((await open(base, line(a))).response.status).toBe(200), { timeout: 5_000 });
  });

  it("a session, an account, one debate, the visitors and the debates in all; members keep their places when the visitors' are full", async () => {
    const [a, b] = [await publish(await run(ana)), await publish(await run(ana))];
    const status = async (base: string, path: string, headers = {}) => (await open(base, path, headers)).response.status;
    const bySession = await startApi({ limits: { perSession: 1 } });
    expect([await status(bySession.base, "/v1/live", as(ana)), await status(bySession.base, "/v1/live", as(ana)), await status(bySession.base, "/v1/live", as(ion))]).toEqual([200, 429, 200]);
    const byAccount = await startApi({ limits: { perAccount: 1 } });
    expect([await status(byAccount.base, "/v1/live", as(ana)), await status(byAccount.base, "/v1/live", as(ana))]).toEqual([200, 429]);
    const byDebate = await startApi({ limits: { perDebate: 1 } });
    expect([await status(byDebate.base, line(a)), await status(byDebate.base, line(a)), await status(byDebate.base, line(b))]).toEqual([200, 429, 200]);
    const byDebates = await startApi({ limits: { debates: 1 } });
    expect([await status(byDebates.base, line(a)), await status(byDebates.base, line(b)), await status(byDebates.base, line(a))]).toEqual([200, 429, 200]);
    const noVisitors = await startApi({ limits: { visitors: 0 } });
    expect([await status(noVisitors.base, line(a)), await status(noVisitors.base, `/v1/live?publication=${a}`, as(ana))]).toEqual([429, 200]);
  });

  it("visitors who fill every place, the debates and an address's openings and looks take nothing from a signed-in person there", async () => {
    const [a, b, c] = [await publish(await run(ana)), await publish(await run(ana)), await publish(await run(ana))];
    const mine = await run(ana);
    const { base } = await startApi({ limits: { visitors: 2, perAddress: 2, perDebate: 1, debates: 2, openingsPerAddress: 3, looksPerAddress: 1 } });
    const status = async (path: string, headers = {}) => (await open(base, path, headers)).response.status;
    expect([await status(line(a)), await status(line(b)), await status(line(c)), await status(`${line(c)}?once=1`), await status(`${line(c)}?once=1`)]).toEqual([200, 200, 429, 200, 429]);
    // The same address: the debate a visitor holds, and her own, which no visitor watches.
    expect([await status(`/v1/live?publication=${a}`, as(ana)), await status(`/v1/live?run=${mine}`, as(ana)), await status("/v1/live?once=1", as(ana))]).toEqual([200, 200, 200]);
  });

  it("the journal says which limit or which read, and nothing that joins a person with a debate: no address, account, sign-in, debate or token", async () => {
    const said: string[] = [];
    const spies = (["error", "warn", "log", "info"] as const).map((name) => vi.spyOn(console, name).mockImplementation((...args: unknown[]) => { said.push(args.map(String).join(" ")); }));
    const [ref, mine] = [await publish(await run(ana)), await run(ana)];
    const tokens: string[] = [];
    try {
      const paths = [[line(ref), {}], [`/v1/live?publication=${ref}`, as(ana)], [`/v1/live?run=${mine}`, as(ana)], ["/v1/live", as(ion)]] as const;
      const each = { visitors: ["VISITORS"], signedIn: ["SIGNED_IN"], perAddress: ["ADDRESS", "ADDRESS"], perSession: ["SESSION"], perAccount: ["ACCOUNT"], perDebate: ["DEBATE", "DEBATE"],
        debates: ["DEBATES", "DEBATES"], openingsPerAddress: ["OPENINGS", "OPENINGS"] } as const;
      for (const limit of Object.keys(each) as (keyof typeof each)[]) {
        const { base } = await startApi({ limits: { [limit]: 0 }, state: { log: true } });
        for (const [path, headers] of paths) { const reader = await open(base, path, headers); tokens.push(reader.response.headers.get(TOKEN) ?? ""); }
      }
      const looks = await startApi({ limits: { looksPerAddress: 0 } });
      for (const [path, headers] of paths) await fetch(`${looks.base}${path}${path.includes("?") ? "&" : "?"}once=1`, { headers });
      // And while each of the three reads is away, at an opening and under an open line.
      for (const part of ["signInsDown", "marksDown", "readsDown"] as const) {
        const state: ProcessState = { log: true };
        const { base } = await startApi({ state });
        const readers = [];
        for (const [path, headers] of paths) { const reader = await open(base, path, headers); readers.push(reader); tokens.push(reader.response.headers.get(TOKEN) ?? ""); }
        state[part] = true;
        await seeded([["INSERT INTO core.run_wait_reason(reason_id,run_id,evaluated_at,waits_for,recorded_at) VALUES ($1,$2,now(),$3,clock_timestamp())", [randomUUID(), mine, part === "readsDown" ? "SITE" : "SITE_BUSY"]]]);
        for (const [path, headers] of paths) await open(base, path, headers);
        await quiet();
      }
    } finally { for (const spy of spies) spy.mockRestore(); }
    const rows = said.filter((text) => text.includes("live_line")).map((text) => JSON.parse(text) as Record<string, unknown>);
    const refusals = rows.filter((row) => row.event === "api.live_line.refused");
    expect(new Set(refusals.map((row) => row.reason))).toEqual(new Set(["VISITORS", "SIGNED_IN", "ADDRESS", "SESSION", "ACCOUNT", "DEBATE", "DEBATES", "OPENINGS", "LOOKS"]));
    for (const row of refusals) expect(row).toEqual({ event: "api.live_line.refused", route: expect.stringMatching(/^GET \/v1\/(?:public\/debates\/\{id\}\/live|live)$/u), reason: expect.any(String), windowMs: 300_000 });
    const failures = rows.filter((row) => row.event === "api.live_lines.look_failed");
    expect(new Set(failures.map((row) => row.what))).toEqual(new Set(["LOOK", "SESSIONS", "DEBATE"]));
    for (const row of failures) expect(row).toEqual({ event: "api.live_lines.look_failed", what: expect.any(String), code: "ECONNREFUSED" });
    for (const row of rows.filter((one) => !refusals.includes(one) && !failures.includes(one))) expect(row).toEqual({ event: "api.live_lines.open", visitors: expect.any(Number), signedIn: expect.any(Number) });
    const everything = said.join("\n");
    const parts = tokens.flatMap((token) => token.split(".")).filter((part) => part !== "");
    expect(parts.length).toBeGreaterThan(5);
    for (const secret of [ref, mine, ana.ownerRef, ana.userId, ana.sessionId, ana.token, ana.tokenHash, ion.ownerRef, ion.userId, ion.sessionId, ion.token, "127.0.0.1", "::1", ...parts])
      expect(everything).not.toContain(secret);
  });

  it("openings and slow looks have their own budgets, apart from the page's reads", async () => {
    const ref = await publish(await run(ana));
    const { base } = await startApi({ limits: { openingsPerAddress: 2, looksPerAddress: 1 } });
    for (let n = 0; n < 2; n += 1) (await open(base, line(ref))).leave();
    const over = await fetch(`${base}${line(ref)}`);
    expect(Number(over.headers.get("retry-after"))).toBeLessThanOrEqual(300);
    expect(await refused(over)).toEqual(REFUSED);
    expect((await fetch(`${base}${line(ref)}?once=1`)).status).toBe(200);
    expect(await refused(await fetch(`${base}${line(ref)}?once=1`))).toEqual(REFUSED);
    expect((await fetch(`${base}/v1/public/debates/${ref}`)).status).toBe(200);
  });
});

describe("what a look costs", () => {
  /** `n` open lines, each with a watch of its own making, straight on the engine: the sockets are not what is counted. */
  async function lines(n: number, watchOf: (index: number) => LiveWatch, hashOf: (index: number) => string | null = () => null) {
    const live = enginePorts({}, { lookMs: 200, sessionMs: 60_000 });
    closing.push(async () => { live.engine.close(); });
    const told = new Array<number>(n).fill(0);
    await Promise.all(Array.from({ length: n }, async (_, index) => {
      const watch = watchOf(index);
      const view = await live.engine.look(watch);
      const peer: LivePeer = { write: (text) => { if (text.includes("event:")) told[index]! += 1; }, end: () => undefined, destroy: () => undefined, waitingBytes: () => 0 };
      live.engine.attach({ watch, view, presented: undefined, peer, sessionTokenHash: hashOf(index) });
    }));
    const openings = live.marks.statements;
    live.marks.statements = 0;
    const began = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const looks = live.marks.statements;
    return { openings, looks, most: Math.ceil((Date.now() - began) / 200) + 1, told, live };
  }

  it("one debate with 500 readers, 200 debates with one reader each, 200 accounts: one statement a look, however many there are", async () => {
    const shared = await publish(await run(ana));
    const crowd = await lines(500, () => ({ ownerRef: null, publicationRef: shared }));
    expect(crowd.openings).toBeLessThanOrEqual(3);
    expect(crowd.looks).toBeGreaterThan(0);
    expect(crowd.looks).toBeLessThanOrEqual(crowd.most);
    await rename(ana);
    await vi.waitFor(() => expect(crowd.told.every((n) => n === 1)).toBe(true), { timeout: 5_000 });

    const refs: string[] = [];
    for (let n = 0; n < 200; n += 1) refs.push(await publish(await run(ion)));
    const spread = await lines(200, (index) => ({ ownerRef: null, publicationRef: refs[index]! }));
    expect(spread.openings).toBeLessThanOrEqual(3);
    expect(spread.looks).toBeLessThanOrEqual(spread.most);
    await review(refs[7]!, "HIDE");
    await vi.waitFor(() => expect(spread.told[7]).toBe(1), { timeout: 5_000 });
    expect(spread.told.reduce((sum, n) => sum + n, 0)).toBe(1);

    const accounts = Array.from({ length: 200 }, () => randomUUID());
    const members = await lines(200, (index) => ({ ownerRef: accounts[index]! }), (index) => `sha256:${String(index)}`);
    expect(members.openings).toBeLessThanOrEqual(3);
    expect(members.looks).toBeLessThanOrEqual(members.most);
    expect(members.live.signIns.statements).toBe(0);
  }, 180_000);

  it("a member's own debate that is public costs three statements a look, and that is the most any mix can cost", async () => {
    const mine = await run(ana);
    const ref = await publish(mine);
    const mixed = await lines(60, (index) => [{ ownerRef: ana.ownerRef, runId: mine, askedId: mine, served: async () => mine }, { ownerRef: ion.ownerRef, publicationRef: ref }, { ownerRef: null, publicationRef: ref }][index % 3] as LiveWatch);
    expect(mixed.looks).toBeLessThanOrEqual(3 * mixed.most);
    expect(mixed.looks).toBeGreaterThan(mixed.most);
  });
});

describe("on the way to the browser", () => {
  it("through the website's own proxy and a plain one, the first bytes, the signs of life and the events come as they are written", async () => {
    const ref = await publish(await run(ana));
    const { base } = await startApi();
    vi.stubEnv("DIALECTICAL_API_BASE", base);
    closing.push(async () => { vi.unstubAllEnvs(); });
    const website = await import("../../apps/ui/app/api/[...path]/route.js");
    const leaving = new AbortController();
    const answer = await website.GET(new Request(`https://app.debateai.test/api${line(ref)}`, { headers: { accept: "text/event-stream" }, signal: leaving.signal }),
      { params: Promise.resolve({ path: ["v1", "public", "debates", ref, "live"] }) });
    expect([answer.status, answer.headers.get("content-type"), answer.headers.get("cache-control")]).toEqual([200, "text/event-stream", "no-store"]);
    expect(answer.headers.get(TOKEN)).toMatch(/^p[\w-]{22}\.c[\w-]{22}$/u);
    const reader = answer.body!.getReader();
    let website_text = "";
    const more = async () => { website_text += new TextDecoder().decode((await reader.read()).value); };
    await more();
    expect(website_text).toContain(": open");
    // A plain proxy, which passes on what it gets, as the server's front does for this kind of answer.
    const front: Server = createServer((incoming, outgoing) => {
      const upstream = httpRequest(`${base}${incoming.url!}`, { headers: incoming.headers }, (response) => { outgoing.writeHead(response.statusCode!, response.headers); response.pipe(outgoing); });
      outgoing.on("close", () => upstream.destroy());
      upstream.on("error", () => outgoing.destroy());
      upstream.end();
    });
    await new Promise<void>((resolve) => front.listen(0, "127.0.0.1", resolve));
    closing.push(() => new Promise((resolve) => { front.closeAllConnections(); front.close(resolve); }));
    const plain = await open(`http://127.0.0.1:${(front.address() as AddressInfo).port}`, line(ref));
    await plain.until((text) => text.includes(": keep-alive"));
    await rename(ana);
    await plain.until(() => plain.events().length === 1);
    while (!website_text.includes("event: PAGE")) await more();
    leaving.abort();
    await reader.cancel().catch(() => undefined);
  });

  it("ends cleanly when the process gives its traffic up or closes, and frees every place", async () => {
    const ref = await publish(await run(ana));
    const state = { draining: false };
    const drained = await startApi({ state });
    const reader = await open(drained.base, line(ref));
    await reader.until((text) => text.includes("id: "));
    state.draining = true;
    await reader.until((_text, ended) => ended);
    expect(reader.events()).toEqual([]);
    expect((await fetch(`${drained.base}${line(ref)}`)).status).toBe(503);
    const other = await startApi();
    const last = await open(other.base, line(ref));
    await last.until((text) => text.includes("id: "));
    const began = Date.now();
    await other.api.close();
    expect(Date.now() - began).toBeLessThan(5_000);
    await last.until((_text, ended) => ended);
    await vi.waitFor(() => expect(other.slots.held().names).toBe(0));
  });
});

describe("a change written by anyone", () => {
  it("a worker's own rows, written past this API, are told the same", async () => {
    const mine = await run(ana);
    const { base } = await startApi();
    const reader = await open(base, `/v1/live?run=${mine}`, as(ana));
    await reader.until((text) => text.includes("id: "));
    const workItemId = await new WorkItemRepository(logins.loginPool("RUNNER_DATABASE_URL")).enqueue({ runId: mine, batteryRowId: "Q1", nodeSet: [], commandKey: `live-line:${mine}` });
    await reader.until(() => reader.events().includes("DEBATE") && reader.events().includes("LIST"));
    const said = reader.events().length;
    // A worker that keeps its claim alive changes nothing that a page shows.
    await database.pool.query("UPDATE core.work_item SET state='CLAIMED', claimed_by='worker:old', claim_deadline=clock_timestamp() + interval '1 hour' WHERE work_item_id=$1", [workItemId]);
    await reader.until(() => reader.events().length > said);
    const claimed = reader.events().length;
    await database.pool.query("UPDATE core.work_item SET claim_deadline=clock_timestamp() + interval '2 hours' WHERE work_item_id=$1", [workItemId]);
    await quiet();
    expect(reader.events().length).toBe(claimed);
  });
});
