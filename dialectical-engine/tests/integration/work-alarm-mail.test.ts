// tests/integration/work-alarm-mail.test.ts
// The alarm (0295) and the team's emails (0282) as one: the alarm decides when, the emails' own code writes, sends and notes them. On real
// PostgreSQL, two processes a minute, no AI asked and no mail program started.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PostgresRightNowRepository, PostgresWorkAlarmRepository, migrate } from "@debateai/db";
import type { TemplatedMail } from "../../apps/api/src/mail-channel.js";
import { rightNowLineUpOf } from "../../apps/api/src/right-now-writer.js";
import { alarmMailForAis, alarmMailForSite } from "../../apps/api/src/work-alarm-mail.js";
import { WorkAlarms, waitingLineSources } from "../../apps/api/src/work-alarms.js";
import { ROSTER, afternoonGates } from "../support/rightNowAfternoon.js";
import { endProvisionedRlsLogins, loginApiPools, type ApiTestPools } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const TO = "team-mailbox@example.test";
let database: TestDatabase, pools: ApiTestPools;
beforeAll(async () => { database = await startTestDatabase(); await migrate(database.pool); pools = await loginApiPools(database); }, 300_000);
afterAll(async () => { await endProvisionedRlsLogins(database); await database.stop(); });
beforeEach(async () => { await database.pool.query("DELETE FROM core.work_alarm"); await database.pool.query("DELETE FROM core.right_now_mail"); });

const START = new Date(Math.floor((Date.now() - 86_400_000) / 3_600_000) * 3_600_000);
const at = (minute: number): Date => new Date(START.getTime() + minute * 60_000);

/** From `from` to `to`, two processes look each minute at three debates and a dig that wait from minute 0 to `until`. */
async function run(from: number, to: number, until: number, options: Readonly<{ reason?: string; noteFails?: boolean; refuses?: (minute: number) => boolean }> = {}) {
  const sent: [number, string][] = [], log: string[] = [], bodies: string[] = [];
  let minute = from;
  const rows = new PostgresRightNowRepository(pools.system);
  const channel = { sendTemplated: async (one: TemplatedMail) => {
    if (options.refuses?.(minute) === true) throw new Error("no mail program");
    expect(one.to).toBe(TO);
    const params = one.params as Record<string, string>;
    sent.push([minute, params.subject!]); bodies.push(params.body!);
  } };
  const mail = alarmMailForAis({
    repository: { read: (now, since) => rows.read(now, since), noteMail: async (kind, now) => { if (options.noteFails === true) throw new Error("gone"); return rows.noteMail(kind, now); } },
    channel,
    to: TO, publicAppUrl: "https://dezbatere.ro", lineUp: rightNowLineUpOf(afternoonGates(() => at(minute)), { free: ROSTER, premium: ROSTER }),
    resetsAt: () => at(24 * 60), notNoted: () => { log.push(`${String(minute)} not noted`); }
  });
  const alarms = [0, 1].map(() => new WorkAlarms({ repository: new PostgresWorkAlarmRepository(pools.system), diagnosticOf: () => "CODE", clock: () => at(minute), raise: () => undefined,
    log: (line) => { log.push(`${String(minute)} ${(JSON.parse(line) as { event: string }).event}`); },
    sources: [...waitingLineSources({ mailForAis: mail, mailForSite: alarmMailForSite({ channel, to: TO, publicAppUrl: "https://dezbatere.ro" }),
      readLine: async () => minute < until ? [{ reason: options.reason ?? "AIS", debates: 3, digs: 1, people: 2, peopleInAll: 2, oldestSince: at(0), runId: null }] : [] })] }));
  for (; minute <= to; minute += 1) await Promise.all(alarms.map((one) => one.pass()));
  return { sent, log, bodies };
}

describe("the alarm and the team's emails are one", () => {
  it("sends the ten-minute, the one-hour and the all-clear email once each, with the counts of the look, and the page's list has them", async () => {
    const { sent, log, bodies } = await run(8, 90, 75);
    expect(log).toEqual([]);
    expect(sent.map(([minute]) => minute)).toEqual([10, 60, 84]);
    expect(sent[2]![1]).toBe("All clear: nothing is waiting for AIs any more");
    expect(sent[0]![1]).toContain("4");
    expect(bodies[0]).toContain("10 minutes");
    expect((await database.pool.query("SELECT kind, sent_at FROM core.right_now_mail ORDER BY sent_at")).rows).toEqual([
      { kind: "TEN_MINUTES", sent_at: at(10) }, { kind: "ONE_HOUR", sent_at: at(60) }, { kind: "ALL_CLEAR", sent_at: at(84) }]);
  });

  it("sends none twice when the page's list could not take it", async () => {
    const { sent, log } = await run(8, 40, 75, { noteFails: true });
    expect(sent.map(([minute]) => minute)).toEqual([10]);
    expect(log).toEqual(["10 not noted"]);
  });

  it("sends the site's own holds under their own words, once each, says once that it is over with the true figures, and leaves them off the list about AIs", async () => {
    const { sent, log, bodies } = await run(8, 90, 75, { reason: "SITE" });
    expect(log).toEqual([]);
    expect(sent).toEqual([[10, "4 waiting: held by our own site"], [60, "4 waiting: held by our own site"], [84, "All clear: nothing is held by our own site any more"]]);
    expect(bodies[0]).toContain("because its limit for the day is reached or all its places are taken");
    expect(bodies[1]).toContain("one hour");
    expect(bodies[2]).toMatch(/The line lasted one hour and 14 minutes, from [^.]*:00 to [^.]*:14\. At most 4 waited at once\./u);
    expect((await database.pool.query("SELECT 1 FROM core.right_now_mail")).rows).toEqual([]);
  });

  it("sends no all clear for the site's own holds when no alarm email had gone out", async () => {
    expect((await run(8, 90, 75, { reason: "SITE", refuses: () => true })).sent).toEqual([]);
    expect((await run(200, 230, 9, { reason: "SITE" })).sent).toEqual([]);
  });

  it("tries a refused one again", async () => {
    const { sent, log } = await run(8, 40, 75, { refuses: (minute) => minute < 12 });
    expect(sent.map(([minute]) => minute)).toEqual([16]);
    expect(log).toEqual(["10 api.work_alarm.mail_failed", "11 api.work_alarm.mail_failed"]);
  });
});
