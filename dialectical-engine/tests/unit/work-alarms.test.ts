import { describe, expect, it } from "vitest";
import type { WaitingLineCount, WorkAlarmLevel, WorkAlarmLook, WorkAlarmSeen } from "@debateai/db";
import { teamAlarmLine } from "@debateai/kernel";
import { MailDeliveryError } from "../../apps/api/src/mail-channel.js";
import {
  WORK_ALARM_TIMES, WorkAlarms, waitingLineSources, workAlarmSource, type AnyWorkAlarmSource, type WaitingDebates, type WaitingWork
} from "../../apps/api/src/work-alarms.js";

/*
 * The loop that asks what waits and hands the team's emails to the mail program, with a stand-in for the database's decisions (which have
 * their own test on PostgreSQL, tests/integration/waiting-alarms-0298.test.ts).
 */
const NOW = new Date("2026-10-22T14:10:00.000Z");
const RUN = "0a0a0a0a-1111-4222-8333-444444444444";
const ago = (minutes: number): Date => new Date(NOW.getTime() - minutes * 60_000);
const LINE = { from: ago(75), to: ago(10), most: 4 };
const waits = (items: number, minutes = 10): WaitingWork => ({ items, oldestSince: items === 0 ? null : ago(minutes), runId: items === 0 ? null : RUN });

function setUp(sources: readonly AnyWorkAlarmSource[], database: Readonly<{ seen?: WorkAlarmSeen; claims?: readonly WorkAlarmLevel[]; settleFails?: boolean; lookFails?: string }> = {}) {
  const looks: WorkAlarmLook[] = [], settled: [string, boolean][] = [], raised: unknown[] = [], log: Record<string, unknown>[] = [], claimed: string[] = [];
  const claims = [...database.claims ?? []];
  const alarms = new WorkAlarms({
    repository: {
      look: async (input) => { looks.push(input); if (database.lookFails === input.kind) throw new Error("secret words"); return database.seen ?? { raised: null, closed: false }; },
      claim: async (kind) => { claimed.push(kind); const level = claims.shift(); return level === undefined ? null : { claimId: `claim-${String(claims.length)}`, level, line: LINE }; },
      settle: async (claimId, _at, sent) => { if (database.settleFails === true) throw new Error("gone"); settled.push([claimId, sent]); }
    },
    sources, diagnosticOf: () => "CODE", clock: () => NOW, raise: (alarm, facts) => { raised.push([alarm, facts]); }, log: (line) => { log.push(JSON.parse(line) as Record<string, unknown>); }
  });
  return { alarms, looks, settled, raised, log, claimed };
}

describe("the look at work that waits too long", () => {
  it("tells ten minutes, one hour, each day, and ten quiet minutes before it is over", () => {
    expect(WORK_ALARM_TIMES).toEqual({ firstMinutes: 10, loudMinutes: 60, againMinutes: 1440, quietMinutes: 10 });
  });

  it("writes one team alarm for the level the database raised, with the kind, the count, since when and the debate only", async () => {
    const run = setUp([workAlarmSource({ kind: "DEBATES_WAITING", waiting: async () => waits(3, 12) })], { seen: { raised: "TEN_MINUTES", closed: false } });
    await run.alarms.pass();
    expect(run.looks).toEqual([{ kind: "DEBATES_WAITING", at: NOW, ...waits(3, 12), times: WORK_ALARM_TIMES }]);
    expect(run.raised).toEqual([["WORK_WAITS_TOO_LONG", { code: "DEBATES_WAITING", level: "TEN_MINUTES", items: 3, oldestMinutes: 12, since: ago(12).toISOString(), runId: RUN }]]);
    // The alarm line shows every one of them: nothing in it reads as a text it would hide.
    const [alarm, facts] = run.raised[0] as [string, Parameters<typeof teamAlarmLine>[1]];
    expect(Object.values(teamAlarmLine(alarm, facts))).not.toContain("UNSHOWN");
    // No email to send with: the alarm stands, and no email is claimed that nobody would send.
    expect(run.claimed).toEqual([]);
  });

  it("says nothing while the database raises nothing, and says once that it is over", async () => {
    const quiet = setUp([workAlarmSource({ kind: "PUBLISH_WAITING", waiting: async () => waits(1, 3) })]);
    await quiet.alarms.pass();
    expect(quiet.raised).toEqual([]);
    const over = setUp([workAlarmSource({ kind: "PUBLISH_WAITING", waiting: async () => waits(0) })], { seen: { raised: "ALL_CLEAR", closed: true } });
    await over.alarms.pass();
    expect(over.raised).toEqual([["WORK_WAITS_NO_LONGER", { code: "PUBLISH_WAITING" }]]);
  });

  it("sends the claimed level with this look's own counts, and notes how it ended", async () => {
    const mails: unknown[] = [];
    const source = workAlarmSource({ kind: "DEBATES_WAITING", waiting: async () => waits(2, 61), mail: async (level, waiting, now, line) => { mails.push([level, waiting, now, line]); } });
    const run = setUp([source], { claims: ["ONE_HOUR"] });
    await run.alarms.pass();
    expect(mails).toEqual([["ONE_HOUR", waits(2, 61), NOW, LINE]]);
    expect(run.settled).toEqual([["claim-0", true]]);
    await run.alarms.pass();
    expect(mails).toHaveLength(1);
  });

  it("notes a refused email as failed, one the mail program did not answer for as sent, and never writes an error's own words", async () => {
    const failing = (error: Error) => setUp([workAlarmSource({ kind: "DEBATES_WAITING", waiting: async () => waits(1), mail: async () => { throw error; } })], { claims: ["TEN_MINUTES"] });
    const refused = failing(new Error("mailbox team@example.test refused"));
    await refused.alarms.pass();
    expect(refused.settled).toEqual([["claim-0", false]]);
    expect(refused.log).toEqual([{ event: "api.work_alarm.mail_failed", kind: "DEBATES_WAITING", diagnostic: "CODE" }]);
    const slow = failing(new MailDeliveryError("SENDMAIL_TIMEOUT"));
    await slow.alarms.pass();
    expect(slow.settled).toEqual([["claim-0", true]]);
  });

  it("an email that went out and could not be noted is only said in the journal", async () => {
    const run = setUp([workAlarmSource({ kind: "DEBATES_WAITING", waiting: async () => waits(1), mail: async () => undefined })], { claims: ["TEN_MINUTES"], settleFails: true });
    await run.alarms.pass();
    expect(run.log).toEqual([{ event: "api.work_alarm.mail_record_failed", kind: "DEBATES_WAITING", diagnostic: "CODE" }]);
  });

  it("a source that cannot count is never taken for an empty line, and holds back no other source", async () => {
    const run = setUp([
      workAlarmSource({ kind: "DEBATES_WAITING", waiting: async () => { throw new Error("no answer"); } }),
      workAlarmSource({ kind: "DELETE_NOT_FINISHED", waiting: async () => waits(1) }),
      workAlarmSource({ kind: "PUBLISH_WAITING", waiting: async () => waits(1) })
    ], { lookFails: "DELETE_NOT_FINISHED" });
    await run.alarms.pass();
    expect(run.looks.map((look) => look.kind)).toEqual(["DELETE_NOT_FINISHED", "PUBLISH_WAITING"]);
    expect(run.log).toEqual([{ event: "api.work_alarm.look_failed", kind: "DEBATES_WAITING", diagnostic: "CODE" }, { event: "api.work_alarm.look_failed", kind: "DELETE_NOT_FINISHED", diagnostic: "CODE" }]);
  });
});

describe("the waiting line's two sources", () => {
  const row = (reason: string, minutes: number, debates: number, digs: number, runId: string): WaitingLineCount => ({ reason, debates, digs, people: 1, peopleInAll: reason === "AIS" ? 1 : 3, oldestSince: ago(minutes), runId });
  const lookAt = async (sources: readonly AnyWorkAlarmSource[]) => Object.fromEntries(await Promise.all(sources.map(async (source) => [source.kind, (await source.look(NOW)).waiting] as const)));

  it("puts busy AIs in one and everything the site itself holds back in the other, each with its own oldest and each person once", async () => {
    const seen = await lookAt(waitingLineSources({ readLine: async () => [row("AIS", 14, 1, 2, "ais"), row("NONE", 2, 1, 0, "none"), row("SITE", 33, 1, 0, "site"), row("SITE_BUSY", 21, 2, 1, "busy"), row("SWITCHING", 1, 0, 1, "switch")] }));
    expect(seen).toEqual({
      DEBATES_WAITING: { items: 3, debates: 1, digs: 2, people: 1, oldestSince: ago(14), runId: "ais", usual: false },
      DEBATES_HELD_BY_SITE: { items: 6, debates: 4, digs: 2, people: 3, oldestSince: ago(33), runId: "site", usual: false }
    });
  });

  it("an empty line is nothing in both", async () => {
    const nothing = { items: 0, debates: 0, digs: 0, people: 0, oldestSince: null, runId: null, usual: true };
    expect(await lookAt(waitingLineSources({ readLine: async () => [] })))
      .toEqual({ DEBATES_WAITING: nothing, DEBATES_HELD_BY_SITE: nothing });
  });

  it("says of the site's own holds whether its usual reasons are all there is", async () => {
    const usual = async (...rows: WaitingLineCount[]) => (await lookAt(waitingLineSources({ readLine: async () => rows }))).DEBATES_HELD_BY_SITE;
    expect(await usual(row("SITE", 33, 1, 0, "a"), row("SITE_BUSY", 21, 2, 1, "b"), row("AIS", 50, 1, 0, "c"))).toMatchObject({ items: 4, usual: true });
    for (const reason of ["SWITCHING", "NONE", "OTHER"]) expect(await usual(row("SITE", 33, 1, 0, "a"), row(reason, 1, 1, 0, "b")), reason).toMatchObject({ items: 2, usual: false });
  });

  it("each email goes to its own source only", async () => {
    const mails: [string, WorkAlarmLevel, WaitingDebates][] = [];
    const [ais, site] = waitingLineSources({ readLine: async () => [row("AIS", 11, 1, 0, "ais")], mailForAis: async (level, waiting) => { mails.push(["AIS", level, waiting]); } });
    await (await ais!.look(NOW)).mail!("TEN_MINUTES", LINE);
    expect(mails).toEqual([["AIS", "TEN_MINUTES", expect.objectContaining({ items: 1, debates: 1 })]]);
    expect((await site!.look(NOW)).mail).toBeNull();
  });

  it("asks both for the all clear too, with the line it is about", async () => {
    const mails: unknown[] = [];
    const mail = (who: string) => async (level: WorkAlarmLevel, waiting: WaitingDebates, _now: Date, line: unknown) => { mails.push([who, level, waiting.items, line]); };
    for (const source of waitingLineSources({ readLine: async () => [], mailForAis: mail("AIS"), mailForSite: mail("SITE") })) await (await source.look(NOW)).mail!("ALL_CLEAR", LINE);
    expect(mails).toEqual([["AIS", "ALL_CLEAR", 0, LINE], ["SITE", "ALL_CLEAR", 0, LINE]]);
  });
});
