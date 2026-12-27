// tests/integration/dig-started-at-delete.test.ts
// A dig started on one device while its debate is deleted on another, on real PostgreSQL, over HTTP, through the whole of Start: the leaving
// door, the question check, the room's decision (or the way without a room), the run and its key, its first job, its place under the debate.
// Wherever the Delete falls, one of two things happens: the dig does not start and the page is told the debate is not there, or the dig
// goes with its debate. Nothing of it stays whole, waits for work or is charged. People and debates are made up; no AI is asked anything.
import { randomBytes, randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApi, type RunCreationSettings } from "@debateai/api";
import { hashToken } from "@debateai/crypto";
import {
  configureContentEncryption, contentCipherFor, PostgresDigModelRepository, PostgresDigPicksRepository, PostgresInvestigationReportRepository, PostgresInvestigationRepository, PostgresOwnDeletionsRepository,
  runIsLeaving
} from "@debateai/db";
import { PostgresDebateDeletionApplication } from "../../apps/api/src/debate-deletion.js";
import { failedRunContinueStoreOf } from "../../apps/api/src/run-continue.js";
import { DeletionWorld, OLD_RELEASE, SOURCE, type Person } from "../support/debate-deletion-world.js";
import { TEST_APP_ORIGIN, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";
import { waitingLineApi } from "../support/waitingLineApi.js";

const DUG = "Should the harbour keep its winter ferry?";
const ASKED = "Would a smaller boat pay for itself in winter?";
const FAR = new Date("2034-05-01T10:00:00.000Z");
/** Start through the room the site decides in, and the way without one. */
const WAYS = ["with the room", "without a room"] as const;
type Way = typeof WAYS[number];

let world: DeletionWorld;
let laptop: Person;
let phone: Person;

/** The same person on another device: another sign-in of the same account. */
async function alsoSignedIn(who: Person): Promise<Person> {
  const sessionId = randomUUID(), rawSessionToken = randomBytes(32).toString("base64url"), rawCsrfToken = randomBytes(32).toString("base64url");
  await world.database.pool.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,
      idle_expires_at,absolute_expires_at,last_mfa_at)
    VALUES ($1,$2,$3,$4,'{}'::jsonb,now(),now(),now()+interval '1 hour',now()+interval '2 hours',now())`,
  [sessionId, who.userId, hashToken("session", rawSessionToken), hashToken("csrf", rawCsrfToken)]);
  const { authenticated } = who.identity;
  return Object.freeze({ ...who, sessionId, identity: Object.freeze({ rawSessionToken, rawCsrfToken, authenticated: Object.freeze({ ...authenticated,
    session: Object.freeze({ ...authenticated.session, session_id: sessionId }), tokenHash: hashToken("session", rawSessionToken),
    csrfTokenHash: hashToken("csrf", rawCsrfToken) }) }) });
}

beforeAll(async () => {
  world = await DeletionWorld.start(import.meta.url);
  for (const pool of new Set(Object.values(world.pools))) if (contentCipherFor(pool) === undefined) configureContentEncryption(pool, contentCipherFor(world.database.pool)!);
  await world.database.pool.query("SELECT core.record_release_event($1,'STAGED','test',NULL)", [OLD_RELEASE]);
  await world.database.pool.query("SELECT core.record_release_switch($1,NULL,now(),'test',NULL)", [OLD_RELEASE]);
  laptop = await world.person("ana");
  phone = await alsoSignedIn(laptop);
}, 600_000);
afterAll(async () => { await world?.stop(); });
afterEach(() => { vi.restoreAllMocks(); });

/** The site as far as Start and Delete need it, on its own logins. `atCheck`: what happens while the question check is in the air. */
function site(way: Way, over: Readonly<{ atCheck?: () => Promise<void>; dispatch?: () => Promise<void>; extra?: Partial<RunCreationSettings> }> = {}) {
  const { runtime } = world.pools;
  const month = [Object.freeze({ scope: "PERSON_MONTH" as const, limitMicros: 1_000_000_000, periodStart: new Date(FAR.getTime() - 86_400_000),
    resetsAt: new Date(FAR.getTime() + 86_400_000), closeBasisPoints: 9_500, finishBasisPoints: 11_500 })];
  const dispatched: string[] = [], failures: string[] = [];
  const application = waitingLineApi(world.pools, { release: OLD_RELEASE, now: () => FAR, month: () => month }, {
    dispatched, extra: { ...(way === "with the room" ? {} : { room: undefined, waitingLine: undefined }), ...over.extra } as Partial<RunCreationSettings> });
  const http = buildApi({
    application, allowedOrigin: TEST_APP_ORIGIN,
    sessions: { ...testSessionApplication([laptop.identity, phone.identity]), readSensitiveDataConsent: async () => "given" as const },
    questionCheck: { check: async () => { await over.atCheck?.(); return { outcome: "PASS" as const }; } } as never,
    digModel: new PostgresDigModelRepository(runtime) as never, digPicks: new PostgresDigPicksRepository(runtime), investigations: new PostgresInvestigationRepository(runtime),
    investigationReports: { reports: new PostgresInvestigationReportRepository(runtime), investigations: new PostgresInvestigationRepository(runtime),
      owns: async () => true, openRootContent: async () => null, readReportEndGames: async () => new Map(), readAdviceLine: async () => null },
    failedRunContinue: { store: failedRunContinueStoreOf(new PostgresDigModelRepository(runtime)) },
    debateDeletion: new PostgresDebateDeletionApplication(world.coordinator(), new PostgresOwnDeletionsRepository(runtime), runtime, (line) => { world.journal.push(line); })
  });
  http.addHook("onError", async (_request, _reply, error) => { failures.push(`${error.name}: ${error.message}`); });
  /** Start of a dig of `parent`, or, for null, of a debate of its own. */
  const startDig = (parent: string | null) => http.inject({ method: "POST", url: "/v1/asks", headers: testSessionHeaders(laptop.identity, true), payload: {
    question_line: ASKED, risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker-declaration:dig-at-delete", composition_budget_tier: "low",
    depth_params: { depth: 1 }, decision_scope: "dig at delete", as_of: "2026-12-12T00:00:00.000Z", steering_presets: [], plan_tier: "free", steering_annotations: [],
    ...(parent === null ? {} : { parent: { parent_run_id: parent, places: ["w"], mode: "quick", picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "w", text: "The boat is half empty." }] } }) } });
  const remove = async (runId: string) => http.inject({ method: "DELETE", url: `/v1/debates/${runId}`, headers: testSessionHeaders(phone.identity, true),
    payload: { step_up_grant: (await world.confirmation(phone, runId)).raw } });
  const read = (runId: string) => http.inject({ method: "GET", url: `/v1/runs/${runId}`, headers: testSessionHeaders(laptop.identity) });
  const press = (url: string, payload: object = {}) => http.inject({ method: "POST", url, headers: testSessionHeaders(laptop.identity, true), payload });
  return { application, http, startDig, remove, read, press, dispatched, failures };
}

const one = async <T>(sql: string, values: readonly unknown[] = []): Promise<T> => (await world.database.pool.query<{ value: T }>(sql, [...values])).rows[0]!.value;
/** Every debate and dig ever made as Ana's, the erased ones too. */
const digsMade = () => one<string[]>("SELECT COALESCE(array_agg(DISTINCT run_id::text), '{}') AS value FROM core.run_ownership_event WHERE owner_ref=$1", [laptop.ownerRef]);
const newSince = async (before: readonly string[]) => (await digsMade()).filter((run) => !before.includes(run));
/** Another device: its request is no part of the one it is pressed beside. */
const elsewhere = AsyncLocalStorage.snapshot();
const later = async <T>(ms: number, act: () => Promise<T>): Promise<T> => { await new Promise((resolve) => { setTimeout(resolve, ms); }); return act(); };
/** `act` and `remove` together at many small distances, the first by `-apart` ms later or the second by `apart`. */
const APART = [-60, -30, -10, 0, 5, 10, 20, 30, 45, 60, 80, 110, 150, 200] as const;
const together = <A, B>(apart: number, act: () => Promise<A>, remove: () => Promise<B>): Promise<[A, B]> =>
  Promise.all([later(Math.max(0, -apart), act), later(Math.max(0, apart), remove)]);
/** A finished debate of Ana's. */
async function debate(): Promise<string> {
  const run = await world.debate(DUG, laptop);
  await world.job(run, "DONE");
  return run;
}
/** The site's own passes, until the request is over, and its one later look. */
async function passes(runId: string): Promise<void> {
  await vi.waitFor(async () => {
    await world.makeDue(runId);
    await world.coordinator().sweep(() => SOURCE);
    expect(await one<boolean>("SELECT finished_at IS NOT NULL AS value FROM debate_deletion.request WHERE run_id=$1", [runId])).toBe(true);
  }, { timeout: 20_000, interval: 50 });
  await world.makeDue(runId);
  await world.coordinator().sweep(() => SOURCE);
}
/** What is left of the digs made since: none that can be read, worked on or charged. */
async function nothingStays(root: string, before: readonly string[]): Promise<readonly string[]> {
  expect(await world.stateOf(root)).toBe("ERASED");
  const made = await newSince(before);
  for (const dig of made) {
    expect(await world.stateOf(dig), "the dig").toBe("ERASED");
    expect(await one<number>("SELECT count(*)::int AS value FROM core.work_item WHERE run_id=$1 AND state IN ('READY','CLAIMED')", [dig])).toBe(0);
  }
  return made;
}

/** What is dug: her debate itself, or a dig of it, whose own debate is then the one deleted. */
const DUG_AT = ["her own debate", "a dig of her own debate"] as const;
async function dugAt(at: typeof DUG_AT[number], way: Way): Promise<Readonly<{ root: string; dug: string }>> {
  const root = await debate();
  if (at === "her own debate") return { root, dug: root };
  const first = await site(way).startDig(root);
  expect(first.statusCode, first.body).toBe(202);
  return { root, dug: first.json<{ run_ref: string }>().run_ref };
}

/** The debate's page-memory lock, as the Delete takes it. */
const THE_DEBATE = "SELECT pg_advisory_xact_lock(hashtextextended('identity:page-memory:' || $1, 0))";
/** Its investigation's row, which goes with the debate. */
const ITS_INVESTIGATION = "SELECT 1 FROM identity.investigation WHERE root_run_id=$1::uuid FOR UPDATE";

/**
 * The locks of a Delete of `root` in its own order, the account and then `asks`, and as long as it waits for the second. It asks for the
 * second when somebody already waits for the account, so the database, which ends such a crossing by cutting one of the two, cuts the other one.
 */
async function deleteThatCrosses(root: string, asks: string = THE_DEBATE) {
  const deleting = await world.database.pool.connect();
  const holder = (await deleting.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
  const takesTheAccount = async (): Promise<void> => {
    await deleting.query("BEGIN");
    await deleting.query("SET LOCAL lock_timeout='2s'");
    await deleting.query(`SELECT 1 FROM identity."user" WHERE user_id=$1 FOR UPDATE`, [laptop.userId]);
  };
  const asksForTheDebate = async (): Promise<string> => {
    try {
      await vi.waitFor(async () => {
        expect(await one<boolean>("SELECT EXISTS (SELECT 1 FROM pg_locks AS wanted WHERE NOT wanted.granted AND $1::int = ANY(pg_blocking_pids(wanted.pid))) AS value", [holder])).toBe(true);
      }, { timeout: 900, interval: 20 });
      await deleting.query(asks, [root]);
      return "TOOK_IT";
    } catch (error) { return String((error as { code?: string }).code); }
    finally { await deleting.query("ROLLBACK"); }
  };
  return { takesTheAccount, asksForTheDebate, ends: () => { deleting.release(); } };
}

describe.each(WAYS)("Start, %s", (way) => {
 describe.each(DUG_AT)("a dig of %s", (at) => {
  it("the debate is deleted while the question check is in the air: the dig does not start, and the page is told the debate is not there", async () => {
    const { root, dug } = await dugAt(at, way), before = await digsMade();
    let removed: number | null = null;
    const it = site(way, { atCheck: async () => { removed = (await elsewhere(() => it.remove(root))).statusCode; } });
    const started = await it.startDig(dug);
    expect([200, 202]).toContain(removed);
    await passes(root);
    expect(await nothingStays(root, before)).toEqual([]);
    expect([started.statusCode, started.json()]).toEqual([404, { error: "RUN_NOT_FOUND" }]);
    expect(it.dispatched).toEqual([]);
  }, 120_000);

  it("a debate still being worked on is asked to go while the question check is in the air: it cannot be taken away yet, and the dig does not start", async () => {
    const { root, dug } = await dugAt(at, way), before = await digsMade();
    const free = await world.holdContent(dug);
    try {
      const it = site(way, { atCheck: async () => { expect((await elsewhere(() => it.remove(root))).statusCode).toBeLessThan(300); } });
      const started = await it.startDig(dug);
      expect(await world.stateOf(dug)).toBe("LEAVING");
      expect([started.statusCode, started.json(), await newSince(before)]).toEqual([404, { error: "RUN_NOT_FOUND" }, []]);
    } finally { await free(); }
    await passes(root);
    expect(await nothingStays(root, before)).toEqual([]);
  }, 120_000);

  it("the debate is deleted right after the door let the dig in: the same, and never an error of ours", async () => {
    const { root, dug } = await dugAt(at, way), before = await digsMade();
    const it = site(way);
    vi.spyOn(it.application, "readStoredAsk").mockImplementationOnce(async (runId) => {
      await elsewhere(() => it.remove(root));
      throw new Error(`NOTHING_LEFT_OF:${runId}`);
    });
    const started = await it.startDig(dug);
    expect([started.statusCode, started.json()]).toEqual([404, { error: "RUN_NOT_FOUND" }]);
    await passes(root);
    expect(await nothingStays(root, before)).toEqual([]);
  }, 120_000);

  it("the Delete is pressed while the dig's run is being made: the dig goes with its debate", async () => {
    const { root, dug } = await dugAt(at, way), before = await digsMade();
    const it = site(way);
    const store = world.keys.store.bind(world.keys);
    let removal: ReturnType<typeof it.remove> | undefined;
    vi.spyOn(world.keys, "store").mockImplementationOnce(async (...given) => {
      removal = elsewhere(() => it.remove(root));
      await new Promise((resolve) => { setTimeout(resolve, 400); });
      return store(...given);
    });
    const started = await it.startDig(dug);
    expect([200, 202]).toContain((await removal!).statusCode);
    await passes(root);
    const made = await nothingStays(root, before);
    expect(started.statusCode === 202 ? made.length : started.statusCode).toBe(started.statusCode === 202 ? 1 : 404);
  }, 120_000);

 });

  it("Start and Delete pressed together, at many small distances: the dig goes with its debate, or does not start", async () => {
    const seen: number[] = [];
    for (const apart of APART) {
      const root = await debate(), before = await digsMade();
      const it = site(way);
      const [started, removed] = await together(apart, () => it.startDig(root), () => it.remove(root));
      expect([200, 202], `${String(apart)} ms`).toContain(removed.statusCode);
      await passes(root);
      const made = await nothingStays(root, before);
      // Not started: nothing was made, or what was made is gone with the debate (`nothingStays`) before Start was through with it.
      expect(started.statusCode === 202 ? made.length : started.statusCode === 404 && made.length <= 1, `${String(apart)} ms: ${started.body} ${it.failures.join()}`)
        .toBe(started.statusCode === 202 ? 1 : true);
      seen.push(started.statusCode);
    }
    // Both ends came up, so the distances reach both sides of the moment.
    expect(new Set(seen)).toEqual(new Set([202, 404]));
  }, 180_000);

  it("the Delete has the account in hand when the dig is given its place, and each waits for the other: the dig still gets its place", async () => {
    const root = await debate(), it = site(way);
    const join = PostgresInvestigationRepository.prototype.join;
    const { takesTheAccount, asksForTheDebate, ends } = await deleteThatCrosses(root);
    let gaveUp: Promise<string> | undefined;
    vi.spyOn(PostgresInvestigationRepository.prototype, "join").mockImplementationOnce(async function (this: PostgresInvestigationRepository, input) {
      await elsewhere(takesTheAccount);
      gaveUp = elsewhere(asksForTheDebate);
      return join.call(this, input);
    });
    try {
      const started = await it.startDig(root);
      expect(started.statusCode, `${started.body} ${it.failures.join()}`).toBe(202);
      expect(["40P01", "55P03"], "the Delete's wait for the debate").toContain(await gaveUp);
      const dig = started.json<{ run_ref: string }>().run_ref;
      expect(await one<string>("SELECT parent_run_id::text AS value FROM identity.dig_link WHERE child_run_id=$1", [dig])).toBe(root);
      expect((await it.remove(root)).statusCode).toBeLessThan(300);
      await passes(root);
      expect(await world.stateOf(dig)).toBe("ERASED");
    } finally { await gaveUp; ends(); }
  }, 120_000);

  describe("the connection that holds the debate breaks when the dig is written and has no place yet", () => {
    const join = PostgresInvestigationRepository.prototype.join;
    const holds = (root: string) => `locktype='advisory' AND ((classid::bigint << 32) | objid::bigint) = hashtextextended('identity:page-memory:${root}', 0)`;
    /** Breaks the connection that holds `root` at the next `times` tries to give a dig its place. */
    const breaksAtItsPlace = (root: string, times: number, before: () => Promise<void> = async () => undefined) => {
      const tries = vi.spyOn(PostgresInvestigationRepository.prototype, "join");
      for (let time = 0; time < times; time += 1) tries.mockImplementationOnce(async function (this: PostgresInvestigationRepository, input) {
        if (time > 0) throw new Error("CONNECTION_GONE_AGAIN");
        await elsewhere(async () => {
          await before();
          expect((await world.database.pool.query(`SELECT pg_terminate_backend(pid) FROM pg_locks WHERE granted AND ${holds(root)}`)).rowCount).toBe(1);
          await new Promise((resolve) => { setTimeout(resolve, 50); });
        });
        return join.call(this, input);
      });
      return tries;
    };

    it("its place is asked for once more: the dig starts, and goes with its debate", async () => {
      const root = await debate(), before = await digsMade(), it = site(way);
      breaksAtItsPlace(root, 1);
      const started = await it.startDig(root);
      expect(started.statusCode, `${started.body} ${it.failures.join()}`).toBe(202);
      const dig = started.json<{ run_ref: string }>().run_ref;
      expect(await newSince(before)).toEqual([dig]);
      expect(await one<string>("SELECT parent_run_id::text AS value FROM identity.dig_link WHERE child_run_id=$1", [dig])).toBe(root);
      expect(await world.jobs(dig)).toEqual(["READY"]);
      expect((await it.remove(root)).statusCode).toBeLessThan(300);
      await passes(root);
      expect(await nothingStays(root, before)).toEqual([dig]);
    }, 120_000);

    it("a Delete that waited for the debate comes first and is still under way: the dig goes with it", async () => {
      for (let round = 0; round < 5; round += 1) {
        const root = await debate(), before = await digsMade(), it = site(way);
        world.stuckKeys.add(root);
        let removal: ReturnType<typeof it.remove> | undefined;
        breaksAtItsPlace(root, 1, async () => {
          removal = it.remove(root);
          if (way === "with the room") return;
          await vi.waitFor(async () => {
            expect(await one<boolean>(`SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted AND ${holds(root)}) AS value`)).toBe(true);
          }, { timeout: 1_500, interval: 10 });
        });
        const started = await it.startDig(root);
        expect([202, 404], `${started.body} ${it.failures.join()}`).toContain(started.statusCode);
        expect((await removal!).statusCode).toBeLessThan(300);
        world.stuckKeys.delete(root);
        await passes(root);
        expect(await nothingStays(root, before)).toHaveLength(1);
      }
    }, 120_000);

    it("the second try fails too: it is not asked a third time, and the start is told as failed", async () => {
      const root = await debate(), it = site(way);
      const tries = breaksAtItsPlace(root, 2);
      const started = await it.startDig(root);
      expect([started.statusCode, tries.mock.calls.length]).toEqual([500, 2]);
      expect((await it.remove(root)).statusCode).toBeLessThan(300);
      await passes(root);
    }, 120_000);
  });

  it("a dig whose start failed on our side goes with its debate too", async () => {
    const root = await debate(), before = await digsMade();
    const it = site(way);
    const repository = vi.spyOn((await import("@debateai/serve")).ServeRepository.prototype, "recordMemoryQuestion").mockRejectedValueOnce(new Error("DATABASE_AWAY"));
    const started = await it.startDig(root);
    expect(repository).toHaveBeenCalled();
    expect(started.statusCode).toBeGreaterThanOrEqual(500);
    expect(await newSince(before)).toHaveLength(1);
    expect((await it.remove(root)).statusCode).toBeLessThan(300);
    await passes(root);
    expect(await nothingStays(root, before)).toHaveLength(1);
  }, 120_000);

  it("a dig started and not deleted runs under its debate, with what it was made of", async () => {
    const root = await debate();
    const it = site(way);
    const started = await it.startDig(root);
    expect(started.statusCode, started.body).toBe(202);
    const dig = started.json<{ run_ref: string }>().run_ref;
    expect(await one<string>("SELECT parent_run_id::text AS value FROM identity.dig_link WHERE child_run_id=$1", [dig])).toBe(root);
    expect(await one<string>("SELECT parent_run_id::text AS value FROM identity.investigation_member WHERE run_id=$1", [dig])).toBe(root);
    expect(await one<number>("SELECT count(*)::int AS value FROM identity.dig_pick WHERE run_id=$1", [dig])).toBe(1);
    expect([await world.stateOf(dig), await runIsLeaving(world.pools.runtime, dig), await world.jobs(dig)]).toEqual(["LIVE", false, ["READY"]]);
    // Not left running: the next tests need her places.
    expect((await it.remove(root)).statusCode).toBeLessThan(300);
    await passes(root);
  }, 120_000);
});

describe("what else can be pressed in the moment of a Delete", () => {
  it("Write my report: the report goes with the debate, or is not begun", async () => {
    const reports = "SELECT count(*)::int AS value FROM identity.investigation AS kept WHERE kept.root_run_id=$1";
    for (const apart of APART) {
      const root = await debate(), it = site("with the room");
      const [asked, removed] = await together(apart, () => it.press(`/v1/runs/${root}/report`), () => it.remove(root));
      expect([202, 404], `${String(apart)} ms: ${asked.body} ${it.failures.join()}`).toContain(asked.statusCode);
      expect([200, 202]).toContain(removed.statusCode);
      await passes(root);
      expect([await world.stateOf(root), await one<number>(reports, [root])], `${String(apart)} ms`).toEqual(["ERASED", 0]);
    }
  }, 180_000);

  it.each([["opens", "open", THE_DEBATE], ["closes", "close", ITS_INVESTIGATION]] as const)(
    "Write my report, when the Delete has the account in hand as the report %s its investigation and each waits for the other: the report is begun, never an error of ours", async (_what, step, asks) => {
      const root = await debate(), it = site("with the room");
      const { takesTheAccount, asksForTheDebate, ends } = await deleteThatCrosses(root, asks);
      const asked = PostgresInvestigationRepository.prototype[step] as (this: PostgresInvestigationRepository, ownerRef: string, id: string) => Promise<never>;
      let gaveUp: Promise<string> | undefined;
      vi.spyOn(PostgresInvestigationRepository.prototype, step).mockImplementationOnce(async function (this: PostgresInvestigationRepository, ownerRef: string, id: string) {
        await elsewhere(takesTheAccount);
        gaveUp = elsewhere(asksForTheDebate);
        return asked.call(this, ownerRef, id);
      });
      try {
        const begun = await it.press(`/v1/runs/${root}/report`);
        expect(begun.statusCode, `${begun.body} ${it.failures.join()}`).toBe(202);
        expect(["TOOK_IT", "40P01"], "the Delete's wait").toContain(await gaveUp);
        expect((await it.remove(root)).statusCode).toBeLessThan(300);
        await passes(root);
        expect(await world.stateOf(root)).toBe("ERASED");
      } finally { await gaveUp; ends(); }
    }, 60_000);

  it("Continue: nothing of the debate is taken up again", async () => {
    for (const apart of APART) {
      const root = await world.debate(DUG, laptop), it = site("with the room");
      await world.job(root, "FAILED", "PROVIDER_UNAVAILABLE");
      const [asked, removed] = await together(apart, () => it.press(`/v1/runs/${root}/continue`), () => it.remove(root));
      expect([200, 404, 409], `${String(apart)} ms: ${asked.body} ${it.failures.join()}`).toContain(asked.statusCode);
      expect([200, 202]).toContain(removed.statusCode);
      await passes(root);
      expect(await world.stateOf(root)).toBe("ERASED");
      expect((await world.jobs(root)).filter((state) => state === "READY" || state === "CLAIMED"), `${String(apart)} ms`).toEqual([]);
    }
  }, 180_000);

  it("a second debate from the same question is one of its own: it starts, and the Delete does not touch it", async () => {
    for (const apart of [-10, 0, 20, 60]) {
      const root = await debate(), it = site("with the room");
      const [started, removed] = await together(apart, () => it.startDig(null), () => it.remove(root));
      expect([started.statusCode, [200, 202].includes(removed.statusCode)], started.body).toEqual([202, true]);
      await passes(root);
      const second = started.json<{ run_ref: string }>().run_ref;
      expect([await world.stateOf(root), await world.stateOf(second), await world.jobs(second)]).toEqual(["ERASED", "LIVE", ["READY"]]);
      expect((await it.remove(second)).statusCode).toBeLessThan(300);
      await passes(second);
    }
  }, 120_000);
});
