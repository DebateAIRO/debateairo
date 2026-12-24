// tests/integration/waiting-alarms-0298.test.ts
// Migration 0298 on real PostgreSQL, through the product's own repository on the API's system login. A line that waits is told at ten minutes
// and at one hour, once each, once a day after that and once when it is over; two senders at once; emails that fail; the real waiting line's
// reasons; what no column can hold; and nothing that waits is changed. The clock is the test's own, always in the past.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PostgresWorkAlarmRepository, RunRepository, migrate, type Pool, type WorkAlarmLevel } from "@debateai/db";
import { WORK_ALARM_TIMES, WorkAlarms, waitingLineSources, workAlarmSource, type WaitingWork, type WorkAlarmSource } from "../../apps/api/src/work-alarms.js";
import { fixtureDiscoveredPanel } from "../support/discoveredPanel.js";
import { endProvisionedRlsLogins, inAccountRequest, loginApiPools, provisionRlsLogins, type ApiTestPools } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase, pools: ApiTestPools, rows: PostgresWorkAlarmRepository;
const KIND = "DEBATES_WAITING";
/** 14:00 five days ago: every test's line starts here. */
const START = new Date(Math.floor((Date.now() - 5 * 86_400_000) / 3_600_000) * 3_600_000);
const at = (minutes: number): Date => new Date(START.getTime() + minutes * 60_000);

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  pools = await loginApiPools(database);
  rows = new PostgresWorkAlarmRepository(pools.system);
}, 300_000);
afterAll(async () => { await endProvisionedRlsLogins(database); await database.stop(); });
beforeEach(async () => { await database.pool.query("DELETE FROM core.work_alarm"); });

const look = (minute: number, items: number, since: number, kind: string = KIND, runId: string | null = null, repository = rows) =>
  repository.look({ kind, at: at(minute), items, oldestSince: items === 0 ? null : at(since), runId, times: WORK_ALARM_TIMES });
/** One look a minute from `from` to `to`; what was raised, and when. */
async function minutes(from: number, to: number, waiting: (minute: number) => readonly [items: number, since: number], mails: boolean, sent = true): Promise<[number, string][]> {
  const said: [number, string][] = [];
  for (let minute = from; minute <= to; minute += 1) {
    const [items, since] = waiting(minute);
    const seen = await look(minute, items, since);
    if (seen.raised !== null) said.push([minute, `raised ${seen.raised}`]);
    if (seen.closed) said.push([minute, "over"]);
    if (!mails) continue;
    const claim = await rows.claim(KIND, at(minute));
    if (claim === null) continue;
    said.push([minute, `email ${claim.level}`]);
    await rows.settle(claim.claimId, at(minute), sent);
  }
  return said;
}
const notices = async () => (await database.pool.query<{ level: string; round: number; tries: number; sent: boolean; dropped: string | null }>(
  "SELECT level, round, tries, sent_at IS NOT NULL AS sent, dropped FROM core.work_alarm_notice ORDER BY raised_at, level")).rows;
const spells = async () => (await database.pool.query<{ open: boolean; items_most: number }>("SELECT closed_at IS NULL AS open, items_most FROM core.work_alarm WHERE opened_at IS NOT NULL ORDER BY opened_at")).rows;

describe("a line that waits too long", () => {
  it("is told at ten minutes and at one hour, once each, and once when it has been empty for ten minutes", async () => {
    // One debate from 14:00, a second from 14:20, both gone at 15:15.
    const said = await minutes(0, 100, (minute) => minute >= 75 ? [0, 0] : [minute >= 20 ? 2 : 1, 0], true);
    expect(said).toEqual([[10, "raised TEN_MINUTES"], [10, "email TEN_MINUTES"], [60, "raised ONE_HOUR"], [60, "email ONE_HOUR"], [84, "raised ALL_CLEAR"], [84, "over"], [84, "email ALL_CLEAR"]]);
    expect(await spells()).toEqual([{ open: false, items_most: 2 }]);
  });

  it("says nothing of a line that never waits ten minutes, whatever its length", async () => {
    // Always five waiting, each for nine minutes at most.
    expect(await minutes(0, 90, (minute) => [5, Math.max(0, minute - 9)], true)).toEqual([]);
    expect(await spells()).toEqual([]);
  });

  it("hands the all clear the whole line: from its first one to the last look that found one, and the most at once, also before the alarm", async () => {
    // Two for three minutes, gone at 14:03 and forgotten. From 14:05 eight wait; at 14:10 five of them start; the rest go at 14:40.
    const said = await minutes(0, 48, (minute) => minute < 3 ? [2, 0] : minute < 5 || minute >= 40 ? [0, 0] : minute < 10 ? [8, 5] : [3, 6], true);
    expect(said).toEqual([[16, "raised TEN_MINUTES"], [16, "email TEN_MINUTES"]]);
    await look(49, 0, 0);
    expect(await rows.claim(KIND, at(49))).toEqual({ claimId: expect.any(String), level: "ALL_CLEAR", line: { from: at(5), to: at(39), most: 8 } });
    expect(await rows.claim(KIND, at(50))).toBeNull();
  });

  it("forgets a line nobody looked at for a while before anything had waited long enough", async () => {
    await look(5, 9, 0);
    // The site was away from 14:05 to 14:40; the one waiting now began at 14:28.
    expect((await look(40, 1, 28)).raised).toBe("TEN_MINUTES");
    expect((await rows.claim(KIND, at(40)))!.line).toEqual({ from: at(28), to: at(40), most: 1 });
    expect((await database.pool.query("SELECT 1 FROM core.work_alarm")).rows).toHaveLength(1);
  });

  it("is one spell while it empties for less than ten minutes, and a new one after that", async () => {
    // Empty from 14:20 to 14:25; a debate from 14:25 to 14:50; empty; another from 15:10.
    const said = await minutes(0, 85, (minute) => minute < 20 ? [1, 0] : minute < 25 ? [0, 0] : minute < 50 ? [1, 25] : minute < 70 ? [0, 0] : [1, 70], true);
    expect(said).toEqual([[10, "raised TEN_MINUTES"], [10, "email TEN_MINUTES"], [59, "raised ALL_CLEAR"], [59, "over"], [59, "email ALL_CLEAR"], [80, "raised TEN_MINUTES"], [80, "email TEN_MINUTES"]]);
    expect(await spells()).toHaveLength(2);
  });

  it("is told again once a day while something has waited an hour, and not while only younger ones wait", async () => {
    await minutes(0, 60, () => [1, 0], true);
    const day = 24 * 60;
    const raised = async (minute: number, since: number) => (await look(minute, 3, since)).raised;
    expect(await raised(59 + day, 0)).toBeNull();
    expect(await raised(60 + day, 0)).toBe("DAILY");
    expect(await raised(61 + day, 0)).toBeNull();
    // The old one is gone at the next day's mark; the line itself never emptied.
    expect(await raised(55 + 2 * day, 0)).toBeNull();
    expect(await raised(60 + 2 * day, 60 + 2 * day - 20)).toBeNull();
    expect(await raised(61 + 2 * day, 0)).toBe("DAILY");
    expect((await notices()).map(({ level, round }) => [level, round])).toEqual([["TEN_MINUTES", 0], ["ONE_HOUR", 0], ["DAILY", 1], ["DAILY", 2]]);
  });

  it("found an hour late is told once, as one hour", async () => {
    expect(await minutes(75, 80, () => [1, 0], true)).toEqual([[75, "raised ONE_HOUR"], [75, "email ONE_HOUR"]]);
  });

  it("after a time nobody looked, a line that began later is a new spell and the old one gets no all clear", async () => {
    await minutes(0, 15, () => [1, 0], true);
    // The site was away from 14:15; the one waiting now began at 15:00.
    expect(await minutes(70, 71, () => [1, 60], true)).toEqual([[70, "raised TEN_MINUTES"], [70, "over"], [70, "email TEN_MINUTES"]]);
    expect(await spells()).toEqual([{ open: false, items_most: 1 }, { open: true, items_most: 1 }]);
    expect((await notices()).map(({ level }) => level)).toEqual(["TEN_MINUTES", "TEN_MINUTES"]);
  });

  it("keeps each kind's spells apart", async () => {
    expect((await look(10, 1, 0, "PUBLISH_WAITING")).raised).toBe("TEN_MINUTES");
    expect((await look(12, 1, 2, "DELETE_NOT_FINISHED")).raised).toBe("TEN_MINUTES");
    expect(await rows.claim("PUBLISH_WAITING", at(12))).toMatchObject({ level: "TEN_MINUTES" });
    expect(await rows.claim(KIND, at(12))).toBeNull();
    expect(await rows.claim("DELETE_NOT_FINISHED", at(12))).toMatchObject({ level: "TEN_MINUTES" });
  });

  it("keeps a closed spell and its emails 90 days, and then the next look removes them, also when nothing waits", async () => {
    await minutes(0, 12, () => [1, 0], true);
    await minutes(13, 30, () => [0, 0], true);
    await database.pool.query("UPDATE core.work_alarm SET closed_at = $1::timestamptz, looked_at = $1::timestamptz", [new Date(at(41).getTime() - 90 * 86_400_000)]);
    await look(40, 0, 0);
    expect(await spells()).toHaveLength(1);
    // One minute later it is 90 days: another kind's look, and nothing waits.
    await look(41, 0, 0, "PUBLISH_WAITING");
    expect(await spells()).toEqual([]);
    expect(await notices()).toEqual([]);
  });
});

describe("the email", () => {
  it("without anybody to send it, the alarm is stored and no all clear is owed", async () => {
    expect(await minutes(0, 100, (minute) => minute >= 75 ? [0, 0] : [1, 0], false)).toEqual([[10, "raised TEN_MINUTES"], [60, "raised ONE_HOUR"], [84, "over"]]);
    expect(await notices()).toEqual([{ level: "TEN_MINUTES", round: 0, tries: 0, sent: false, dropped: "LATER_LEVEL" }, { level: "ONE_HOUR", round: 0, tries: 0, sent: false, dropped: "OVER" }]);
  });

  it("that fails is tried again after 1, 5, 15 and 45 minutes, five times in all, and gives way to the next level", async () => {
    const failing = await minutes(0, 75, () => [1, 0], true, false);
    // Raised at 14:10, tried at 14:10, 14:11, 14:16, 14:31; the fifth would be 15:16, but the hour's own email takes its place at 15:00.
    expect(failing.filter(([, what]) => what.startsWith("email"))).toEqual([[10, "email TEN_MINUTES"], [11, "email TEN_MINUTES"], [16, "email TEN_MINUTES"], [31, "email TEN_MINUTES"],
      [60, "email ONE_HOUR"], [61, "email ONE_HOUR"], [66, "email ONE_HOUR"]]);
    // 15:21, 16:06, and then no more.
    expect((await minutes(76, 180, () => [1, 0], true, false)).filter(([, what]) => what.startsWith("email"))).toEqual([[81, "email ONE_HOUR"], [126, "email ONE_HOUR"]]);
    // None went out, so none says that it is over.
    expect(await minutes(181, 200, () => [0, 0], true)).toEqual([[190, "over"]]);
  });

  it("is not sent once nothing waits, nor while its spell stands empty", async () => {
    await look(10, 1, 0);
    await look(11, 0, 0);
    expect(await rows.claim(KIND, at(11))).toBeNull();
    await look(12, 1, 11);
    expect(await rows.claim(KIND, at(12))).toMatchObject({ level: "TEN_MINUTES" });
  });

  it("whose sender stopped in between is never sent again, and an unknown claim settles nothing", async () => {
    await look(10, 1, 0);
    const claim = (await rows.claim(KIND, at(10)))!;
    for (const minute of [11, 30, 59]) { await look(minute, 1, 0); expect(await rows.claim(KIND, at(minute))).toBeNull(); }
    await rows.settle(randomUUID(), at(59), true);
    expect((await notices())[0]).toMatchObject({ sent: false, tries: 1 });
    await rows.settle(claim.claimId, at(59), true);
    await rows.settle(claim.claimId, at(60), false);
    expect((await notices())[0]).toMatchObject({ sent: true, tries: 1 });
  });

  it("an all clear that could not be sent goes no more once something waits again", async () => {
    await minutes(0, 12, () => [1, 0], true);
    expect(await minutes(13, 22, () => [0, 0], true, false)).toEqual([[22, "raised ALL_CLEAR"], [22, "over"], [22, "email ALL_CLEAR"]]);
    await look(23, 1, 23);
    expect(await rows.claim(KIND, at(30))).toBeNull();
    expect((await notices()).at(-1)).toMatchObject({ level: "ALL_CLEAR", sent: false, dropped: "OVER" });
  });
});

describe("two releases that look at the same minute", () => {
  it("raise one level and send one email between them, at ten minutes, one hour and the all clear", async () => {
    const mails: string[] = [], alarms: string[] = [];
    let minute = 0, items = 1;
    const source: WorkAlarmSource<WaitingWork> = { kind: KIND, waiting: async () => ({ items, oldestSince: items === 0 ? null : at(0), runId: null }),
      mail: async (level: WorkAlarmLevel) => { mails.push(`${String(minute)} ${level}`); } };
    // Two processes: each its own connections.
    const second = (await provisionRlsLogins(database)).loginPool("API_SYSTEM_DATABASE_URL");
    const processes = [pools.system, second].map((pool: Pool) => new WorkAlarms({ repository: new PostgresWorkAlarmRepository(pool), sources: [workAlarmSource(source)],
      diagnosticOf: (error) => String(error), clock: () => at(minute), raise: (alarm, facts) => { alarms.push(`${String(minute)} ${alarm} ${String(facts?.level ?? "")}`); }, log: (line) => { throw new Error(line); } }));
    for (minute = 9; minute <= 72; minute += 1) {
      items = minute < 62 ? 1 : 0;
      await Promise.all(processes.flatMap((one) => [one.pass(), one.pass()]));
    }
    expect(mails).toEqual(["10 TEN_MINUTES", "60 ONE_HOUR", "71 ALL_CLEAR"]);
    expect(alarms).toEqual(["10 WORK_WAITS_TOO_LONG TEN_MINUTES", "60 WORK_WAITS_TOO_LONG ONE_HOUR", "71 WORK_WAITS_NO_LONGER "]);
  });

  it("an older look than one already written opens, closes and changes nothing", async () => {
    await look(20, 2, 0);
    expect(await look(15, 0, 0)).toEqual({ raised: null, closed: false });
    expect((await database.pool.query("SELECT items_now, looked_at FROM core.work_alarm")).rows).toEqual([{ items_now: 2, looked_at: at(20) }]);
    await look(31, 0, 0);
    expect(await look(30, 1, 0)).toEqual({ raised: null, closed: false });
    expect(await spells()).toHaveLength(1);
  });
});

describe("the real waiting line", () => {
  async function waitingRun(since: Date, reason: string | null, person: string, dig = false): Promise<string> {
    const runId = await new RunRepository(database.pool).startRun({
      questionLine: "Should the harbour get a second pier?", principal: { kind: "legacy", legacyAskerId: `asker:alarms:${person}` }, sessionId: `session:alarms:${randomUUID()}`, callerScope: "ASKER",
      asOf: new Date("2026-10-11T00:00:00.000Z"), askerRiskTier: "casual", effectiveRiskTier: "casual", tierSource: "ASKER", tierProvenanceRef: "asker:alarms", compositionBudgetTier: "low",
      depthParams: { depth: 1 }, discoveredPanel: fixtureDiscoveredPanel(1), strangerSampleRate: 1, envelopeBasis: { source: "test-layer" }, registerVersion: 1, batteryVersion: "alarms-test-layer", batteryRows: [] });
    if (dig) await markDig(runId);
    await database.pool.query("INSERT INTO core.run_wait(run_id, waiting_since) VALUES ($1,$2)", [runId, since]);
    if (reason !== null) await because(runId, reason);
    return runId;
  }
  /** The dig's mark alone, past its keys: only that the run has one matters here. */
  async function markDig(runId: string): Promise<void> {
    const seed = await database.pool.connect();
    try {
      await seed.query("BEGIN");
      await seed.query("SET LOCAL session_replication_role = 'replica'");
      await seed.query("INSERT INTO identity.dig_run(run_id, owner_ref) VALUES ($1,gen_random_uuid())", [runId]);
      await seed.query("COMMIT");
    } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
  }
  const because = (runId: string, reason: string, when = new Date()) => database.pool.query(
    "INSERT INTO core.run_wait_reason(reason_id, run_id, evaluated_at, waits_for, person_recheck_at) VALUES (gen_random_uuid(),$1,$3,$2,CASE WHEN $2='PERSON' THEN now() + interval '1 day' END)", [runId, reason, when]);
  /** Every table of the line and its work, whole. */
  const everything = async () => JSON.stringify(await Promise.all(["core.run", "core.run_wait", "core.run_wait_start", "core.run_wait_reason", "core.work_item", "ledger.model_spend_hold", "ledger.model_spend", "ledger.ledger_entry"]
    .map(async (table) => (await database.pool.query(`SELECT to_jsonb(whole) AS line FROM ${table} AS whole ORDER BY to_jsonb(whole)::text`)).rows)));

  it("counts a run that first waited ten hours for its person's quota from when the site began to hold it, not from when it entered the line", async () => {
    const run = await waitingRun(at(-600), "PERSON", "leo");
    expect(await rows.waitingLine(at(5))).toEqual([]);
    await because(run, "SITE", at(6));
    expect(await rows.waitingLine(at(5))).toEqual([]);
    await because(run, "SITE_BUSY", at(9));
    expect(await rows.waitingLine(at(12))).toEqual([{ reason: "SITE_BUSY", debates: 1, digs: 0, people: 1, peopleInAll: 1, oldestSince: at(6), runId: run }]);
    // Its person's quota is full again, and then the site holds it once more.
    await because(run, "PERSON", at(20));
    expect(await rows.waitingLine(at(21))).toEqual([]);
    await because(run, "SITE", at(25));
    expect((await rows.waitingLine(at(30)))[0]).toMatchObject({ reason: "SITE", oldestSince: at(25) });
    await database.pool.query("INSERT INTO core.run_wait_start(run_id, started_at) VALUES ($1,$2)", [run, at(31)]);
  });

  it("counts every reason but the person's own quota, by reason, changes nothing, and tells the team of the site's own holds", async () => {
    const oldest = await waitingRun(at(0), "SITE_BUSY", "ana");
    await waitingRun(at(3), "SITE_BUSY", "ana");
    const dig = await waitingRun(at(1), "SITE", "ion", true);
    const unsaid = await waitingRun(at(4), null, "mia");
    const switching = await waitingRun(at(5), "SWITCHING", "mia");
    // Her own quota: never an alarm, however long; and what it was before does not count any more.
    const hers = await waitingRun(at(-600), "SITE", "eva");
    await because(hers, "PERSON");
    const started = await waitingRun(at(-300), "SITE", "eva");
    await database.pool.query("INSERT INTO core.run_wait_start(run_id, started_at) VALUES ($1,$2)", [started, at(-200)]);

    const before = await everything();
    // Mia waits for two of the site's reasons: three people wait in all, not four.
    expect(await rows.waitingLine(at(30))).toEqual([
      { reason: "NONE", debates: 1, digs: 0, people: 1, peopleInAll: 3, oldestSince: at(4), runId: unsaid },
      { reason: "SITE", debates: 0, digs: 1, people: 1, peopleInAll: 3, oldestSince: at(1), runId: dig },
      { reason: "SITE_BUSY", debates: 2, digs: 0, people: 1, peopleInAll: 3, oldestSince: at(0), runId: oldest },
      { reason: "SWITCHING", debates: 1, digs: 0, people: 1, peopleInAll: 3, oldestSince: at(5), runId: switching }
    ]);
    // Before it began to wait, a debate is not counted.
    expect((await rows.waitingLine(at(2))).map(({ reason, debates, digs }) => [reason, debates, digs])).toEqual([["SITE", 0, 1], ["SITE_BUSY", 1, 0]]);

    const [, site] = waitingLineSources({ readLine: (now) => rows.waitingLine(now) });
    expect((await site!.look(at(30))).waiting).toMatchObject({ items: 5, debates: 4, digs: 1, people: 3 });

    const raised: unknown[] = [];
    let minute = 12;
    const alarms = new WorkAlarms({ repository: rows, sources: [...waitingLineSources({ readLine: (now) => rows.waitingLine(now) })],
    diagnosticOf: (error) => String(error), clock: () => at(minute), raise: (_alarm, facts) => { raised.push(facts); }, log: (line) => { throw new Error(line); } });
    await alarms.pass();
    minute = 16;
    await alarms.pass();
    expect(raised).toEqual([
      { code: "DEBATES_HELD_BY_SITE", level: "TEN_MINUTES", items: 5, oldestMinutes: 12, since: at(0).toISOString(), runId: oldest }
    ]);
    expect(await everything()).toBe(before);
  });

  it("counts what waits for busy AIs as the line itself does, from when it began to, and once", async () => {
    // Three weeks in line for its person's quota; then its turn comes, and the AIs are away. Another waits for the site beside it.
    const debate = await waitingRun(at(-3 * 7 * 24 * 60), "PERSON", "ana");
    await waitingRun(at(2), "SITE", "ion");
    const [line, later] = [await rows.waitingLine(at(7)), await rows.waitingLine(at(9))];
    expect(line).not.toEqual([]);
    const real = (await database.pool.query<{ here: boolean }>("SELECT to_regprocedure('core.count_ais_wait(timestamptz)') IS NOT NULL AS here")).rows[0]!.here;
    if (real) await pools.system.query("SELECT core.record_run_ais_wait($1,'BUSY',$2)", [debate, at(0)]);
    else await database.pool.query(`CREATE FUNCTION core.run_waits_for_ais(p_run_id uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT CASE WHEN p_run_id = '${debate}'::uuid THEN 'BUSY' END $$;
      CREATE FUNCTION core.count_ais_wait(p_at timestamptz) RETURNS TABLE (debates integer, digs integer, people integer, oldest_seconds integer) LANGUAGE sql STABLE AS
        $$ SELECT 1, 0, 1, floor(extract(epoch FROM p_at - '${at(0).toISOString()}'::timestamptz))::integer WHERE p_at >= '${at(0).toISOString()}'::timestamptz $$;
      CREATE VIEW core.run_in_line_v WITH (security_invoker = true) AS SELECT * FROM core.run_waiting_v`);
    try {
      const ais = { reason: "AIS", debates: 1, digs: 0, people: 1, peopleInAll: 1, oldestSince: at(0), runId: null };
      expect(await rows.waitingLine(at(7))).toEqual([ais, ...line]);
      const raised: unknown[] = [];
      let minute = 5;
      const alarms = new WorkAlarms({ repository: rows, sources: [...waitingLineSources({ readLine: (now) => rows.waitingLine(now) })],
        diagnosticOf: (error) => String(error), clock: () => at(minute), raise: (_alarm, facts) => { raised.push([minute, facts?.code, facts?.level, facts?.items]); }, log: (line) => { throw new Error(line); } });
      for (; minute <= 61; minute += 1) await alarms.pass();
      expect(raised.filter((one) => (one as unknown[])[1] === "DEBATES_WAITING")).toEqual([[10, "DEBATES_WAITING", "TEN_MINUTES", 1], [60, "DEBATES_WAITING", "ONE_HOUR", 1]]);
      // Whatever the line's own reason says beside it, a debate that waits for AIs is not counted a second time as the site's.
      await because(debate, "SITE", at(8));
      expect(await rows.waitingLine(at(9))).toEqual([ais, ...later]);
      if (real) {
        // A debate that had started and is back in line is the site's too, once it waits for AIs no more.
        const back = await waitingRun(at(-300), "SITE", "eva");
        await database.pool.query("INSERT INTO core.run_wait_start(run_id, started_at) VALUES ($1,$2)", [back, at(-200)]);
        expect(await rows.waitingLine(at(9))).toEqual([ais, ...later]);
        await database.pool.query("INSERT INTO core.run_line_return(run_id, work_item_id, returned_at) VALUES ($1,gen_random_uuid(),$2)", [back, at(1)]);
        await because(back, "PERSON", at(1));
        await because(back, "SWITCHING", at(3));
        expect((await rows.waitingLine(at(9))).find(({ reason }) => reason === "SWITCHING")).toMatchObject({ debates: (later.find(({ reason }) => reason === "SWITCHING")?.debates ?? 0) + 1, oldestSince: at(3) });
      }
    } finally {
      if (!real) await database.pool.query("DROP VIEW core.run_in_line_v; DROP FUNCTION core.count_ais_wait(timestamptz); DROP FUNCTION core.run_waits_for_ais(uuid)");
    }
  });
});

describe("what the step keeps, and who may touch it", () => {
  it("has a column for a kind, counts, moments and a debate's id, and for nothing else", async () => {
    const columns = (await database.pool.query<{ name: string; type: string }>(`SELECT table_name || '.' || column_name AS name, data_type AS type FROM information_schema.columns
      WHERE table_schema = 'core' AND table_name LIKE 'work\\_alarm%' ORDER BY table_name, ordinal_position`)).rows;
    expect(Object.fromEntries(columns.map(({ name, type }) => [name, type]))).toEqual(Object.fromEntries([
      ...["spell_id uuid", "kind text", "opened_at time", "waiting_since time", "run_id uuid", "looked_at time", "items_now integer", "oldest_since time", "last_waiting_at time", "items_most integer", "closed_at time"].map((column) => `work_alarm.${column}`),
      ...["spell_id uuid", "level text", "round integer", "raised_at time", "items integer", "oldest_since time", "tries integer", "claim_id uuid", "claimed_at time", "sent_at time", "failed_at time", "dropped text"].map((column) => `work_alarm_notice.${column}`)
    ].map((column) => { const [name, type] = column.split(" ") as [string, string]; return [name, type === "time" ? "timestamp with time zone" : type]; })));
    // The one text a caller names is a code: no sentence, address or name fits.
    for (const kind of ["Ana asked about the pier", "ana@example.test", "debates_waiting", ""]) await expect(look(10, 1, 0, kind)).rejects.toMatchObject({ code: "23514" });
  });

  it("refuses a look without sense", async () => {
    const refused = { code: "22023" };
    await expect(look(10, -1, 0)).rejects.toMatchObject(refused);
    await expect(look(10, 1, 11)).rejects.toMatchObject(refused);
    await expect(rows.look({ kind: KIND, at: at(10), items: 1, oldestSince: null, runId: null, times: WORK_ALARM_TIMES })).rejects.toMatchObject(refused);
    await expect(rows.look({ kind: KIND, at: at(10), items: 0, oldestSince: at(0), runId: null, times: WORK_ALARM_TIMES })).rejects.toMatchObject(refused);
    await expect(rows.look({ kind: KIND, at: new Date(Date.now() + 3_600_000), items: 0, oldestSince: null, runId: null, times: WORK_ALARM_TIMES })).rejects.toMatchObject(refused);
    await expect(rows.look({ kind: KIND, at: at(10), items: 0, oldestSince: null, runId: null, times: { ...WORK_ALARM_TIMES, loudMinutes: 10 } })).rejects.toMatchObject(refused);
  });

  it("answers the API's system login only: not its request login, and no login reads a table", async () => {
    await expect(inAccountRequest(null, () => new PostgresWorkAlarmRepository(pools.runtime).waitingLine(at(10)))).rejects.toMatchObject({ code: "42501" });
    const roles = (await database.pool.query<{ role: string; look: boolean; claim: boolean; settle: boolean; line: boolean; tables: boolean }>(`SELECT role,
        has_function_privilege(role,'core.work_alarm_look(text,timestamptz,integer,timestamptz,uuid,interval,interval,interval,interval)','EXECUTE') AS look,
        has_function_privilege(role,'core.claim_work_alarm_notice(text,timestamptz)','EXECUTE') AS claim,
        has_function_privilege(role,'core.settle_work_alarm_notice(uuid,timestamptz,boolean)','EXECUTE') AS settle,
        has_function_privilege(role,'core.read_waiting_line_counts(timestamptz)','EXECUTE') AS line,
        has_table_privilege(role,'core.work_alarm','SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege(role,'core.work_alarm_notice','SELECT,INSERT,UPDATE,DELETE') AS tables
      FROM unnest(ARRAY['debateai_runtime','debateai_billing_runtime','debateai_authorization_runtime','debateai_erasure_runtime','debateai_replay','debateai_data_export_worker','debateai_rls_all_accounts']) AS role`)).rows;
    for (const { role, tables, ...may } of roles) {
      expect([role, ...Object.values(may)]).toEqual([role, ...Array<boolean>(4).fill(role === "debateai_rls_all_accounts")]);
      expect(tables, role).toBe(false);
    }
  });

  it("can be applied twice", async () => {
    await look(10, 1, 0);
    const sql = await readFile(new URL("../../migrations/0298_waiting_alarms.sql", import.meta.url), "utf8");
    await database.pool.query(`BEGIN;\n${sql}\nCOMMIT;`);
    await migrate(database.pool);
    expect(await spells()).toHaveLength(1);
  });
});
