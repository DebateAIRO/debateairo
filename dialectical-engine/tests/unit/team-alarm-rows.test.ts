// tests/unit/team-alarm-rows.test.ts
// The team alarm rows' writer (0256), on a fake pool: the sink returns at once and never writes on the caller's turn; one write at a time
// drains the queue in the background, the line's alarm, run and facts as the journal line had them; a full queue, a line over 2 KiB and a
// write the database refuses each drop the row and are counted, and the counts go to the journal at most once a minute; a stopped writer
// takes nothing more. The Team page's read is held to its shape. Data are made up.
import { describe, expect, it } from "vitest";
import { createTeamAlarmRowWriter, teamAlarmRowOf, teamAlarmsPageOf } from "@debateai/db";
import { teamAlarmLine } from "@debateai/kernel";

const RUN = "b2000000-0000-4000-8000-000000000002";

function pool(answer: (values: readonly unknown[]) => Promise<void> = async () => undefined) {
  const writes: unknown[][] = [];
  return {
    writes,
    pool: { query: async (_sql: string, values: unknown[]) => { writes.push(values); await answer(values); return { rows: [{ outcome: "LISTED" }] }; } } as never
  };
}

describe("the team alarm rows' writer", () => {
  it("returns at once, then writes each line in the background in order: its alarm, its run, its facts and the process", async () => {
    const fake = pool();
    const writer = createTeamAlarmRowWriter({ pool: fake.pool, source: "RUNNER" });
    writer.sink(teamAlarmLine("END_STEP_CEILING_REFUSED", { code: "STORY_COST_ENVELOPE_REACHED", runId: RUN.toUpperCase(), spentMicros: 1200 }));
    writer.sink(teamAlarmLine("PROVIDER_MODEL_NAME_DIFFERS", { runId: null, vendorModel: "glm-5.3", text: "The pier opened in May." }));
    // Nothing on the caller's turn.
    expect(fake.writes).toEqual([]);
    await writer.drained();
    expect(fake.writes).toEqual([
      ["END_STEP_CEILING_REFUSED", RUN, JSON.stringify({ code: "STORY_COST_ENVELOPE_REACHED", runId: RUN.toUpperCase(), spentMicros: 1200 }), "RUNNER"],
      ["PROVIDER_MODEL_NAME_DIFFERS", null, JSON.stringify({ runId: null, vendorModel: "glm-5.3", text: "UNSHOWN" }), "RUNNER"]]);
    expect(writer.dropped()).toEqual({ full: 0, tooLarge: 0, database: 0 });
  });

  it("drops and counts a row past a full queue, a line over 2 KiB and a refused write, and reports the counts at most once a minute", async () => {
    const fake = pool();
    const logged: unknown[] = [];
    let now = 0;
    const writer = createTeamAlarmRowWriter({ pool: fake.pool, source: "API", limit: 2, log: (line) => { logged.push(line); }, now: () => now });
    // The write starts after the caller's turn, so the queue holds two and the next two are dropped.
    for (let at = 0; at < 4; at += 1) writer.sink(teamAlarmLine("A", { issues: at }));
    writer.sink(teamAlarmLine("B", Object.fromEntries(Array.from({ length: 12 }, (_, at) => [`fact${String(at)}`, "x".repeat(200)]))));
    expect(writer.dropped()).toEqual({ full: 2, tooLarge: 1, database: 0 });
    await writer.drained();
    expect(fake.writes.map((write) => write[2])).toEqual([JSON.stringify({ issues: 0 }), JSON.stringify({ issues: 1 })]);
    expect(logged).toEqual([{ kind: "DEBATEAI_TEAM_ALARM_ROWS", event: "DROPPED", source: "API", full: 2, tooLarge: 1, database: 0 }]);
    expect(writer.dropped()).toEqual({ full: 0, tooLarge: 0, database: 0 });

    const failing = pool(async () => { throw Object.assign(new Error("relation does not exist"), { code: "42883" }); });
    const logs: unknown[] = [];
    const refused = createTeamAlarmRowWriter({ pool: failing.pool, source: "RUNNER", log: (line) => { logs.push(line); }, now: () => now });
    refused.sink(teamAlarmLine("A"));
    await refused.drained();
    expect(logs).toEqual([{ kind: "DEBATEAI_TEAM_ALARM_ROWS", event: "DROPPED", source: "RUNNER", full: 0, tooLarge: 0, database: 1 }]);
    refused.sink(teamAlarmLine("A"));
    await refused.drained();
    // Within the minute: counted, not yet written to the journal; a minute on, it is.
    expect(logs).toHaveLength(1);
    expect(refused.dropped()).toEqual({ full: 0, tooLarge: 0, database: 1 });
    now += 60_000;
    refused.sink(teamAlarmLine("A"));
    await refused.drained();
    expect(logs[1]).toEqual({ kind: "DEBATEAI_TEAM_ALARM_ROWS", event: "DROPPED", source: "RUNNER", full: 0, tooLarge: 0, database: 2 });
  });

  it("a stopped writer takes nothing more and reports what it dropped; a line with no alarm name makes no row", async () => {
    const fake = pool();
    const logged: unknown[] = [];
    const writer = createTeamAlarmRowWriter({ pool: fake.pool, source: "API", limit: 0, log: (line) => { logged.push(line); } });
    writer.sink(teamAlarmLine("A"));
    writer.stop();
    writer.sink(teamAlarmLine("B"));
    await writer.drained();
    expect(fake.writes).toEqual([]);
    expect(logged).toEqual([{ kind: "DEBATEAI_TEAM_ALARM_ROWS", event: "DROPPED", source: "API", full: 1, tooLarge: 0, database: 0 }]);
    expect(teamAlarmRowOf({ kind: "DEBATEAI_TEAM_ALARM", alarm: "not a code" })).toBeNull();
    expect(teamAlarmRowOf(teamAlarmLine("A", { runId: "not-an-id" }))).toEqual({ alarm: "A", runId: null, facts: { runId: "not-an-id" } });
  });

  it("holds the Team page's read to its shape", () => {
    const page = { money: true, alarms: [{ at: "2026-12-12T03:00:00Z", alarm: "A", run_id: RUN, source: "API", facts: { code: "X", n: 1 } }],
      counted: [{ day: "2026-12-12", alarm: "A", count: 3 }] };
    expect(teamAlarmsPageOf(page)).toEqual({ money: true, alarms: [{ at: "2026-12-12T03:00:00.000Z", alarm: "A", runId: RUN, source: "API", facts: { code: "X", n: 1 } }],
      counted: [{ day: "2026-12-12", alarm: "A", count: 3 }] });
    for (const broken of [null, { ...page, money: "yes" }, { ...page, alarms: [{ ...page.alarms[0], source: "ELSEWHERE" }] },
      { ...page, alarms: [{ ...page.alarms[0], facts: { n: 0.5 } }] }, { ...page, counted: [{ day: "today", alarm: "A", count: 1 }] }]) {
      expect(() => teamAlarmsPageOf(broken), JSON.stringify(broken)).toThrow("TEAM_ALARMS_ANSWER_INVALID");
    }
  });
});
