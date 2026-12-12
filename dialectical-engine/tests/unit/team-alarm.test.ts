// The team alarm line: one journal line of its own kind, with codes, ids, counts and positions only. Everything is made up.
import { afterEach, describe, expect, it, vi } from "vitest";
import { TEAM_ALARM_KIND, setTeamAlarmSink, teamAlarm, teamAlarmLine } from "@debateai/kernel";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("teamAlarmLine", () => {
  it("keeps codes, ids, call-site keys, model names, whole numbers and yes or no", () => {
    const line = teamAlarmLine("PASSAGE_TEXT_KEPT_ON_RECORD", {
      runId: "11111111-1111-4111-8111-111111111111", callSiteKey: "STORY:CHECKER:1", textsLeftIn: 1, model: "zai-org/GLM-5.3-Flash",
      repair: false, none: null
    });
    expect(line).toEqual({ kind: TEAM_ALARM_KIND, alarm: "PASSAGE_TEXT_KEPT_ON_RECORD", runId: "11111111-1111-4111-8111-111111111111",
      callSiteKey: "STORY:CHECKER:1", textsLeftIn: 1, model: "zai-org/GLM-5.3-Flash", repair: false, none: null });
    // A cross-exchange's call-site key names its two roots with an arrow.
    expect(teamAlarmLine("X_Y", { callSiteKey: "JUDGE:cross-root:0->1" }).callSiteKey).toBe("JUDGE:cross-root:0->1");
  });

  it("never writes words: a value with a space, a line break or a quotation mark, or a broken number, is UNSHOWN", () => {
    const line = teamAlarmLine("X_Y", { text: "The pier opened in May.", quote: "a\"b", line: "a\nb", ratio: 0.5, endless: Number.POSITIVE_INFINITY,
      long: "a".repeat(201) });
    expect(line).toMatchObject({ text: "UNSHOWN", quote: "UNSHOWN", line: "UNSHOWN", ratio: "UNSHOWN", endless: "UNSHOWN", long: "UNSHOWN" });
    expect(teamAlarmLine("not a code").alarm).toBe("UNSHOWN");
    expect(teamAlarmLine("A", { kind: "OTHER", "bad name": 1 })).toEqual({ kind: TEAM_ALARM_KIND, alarm: "A" });
  });

  it("teamAlarm writes the line once to the journal as JSON, and never throws", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    teamAlarm("START_MENU_RULES_BROKEN", { runId: "r-1", issues: 2 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(warn.mock.calls[0]![0]))).toEqual({ kind: TEAM_ALARM_KIND, alarm: "START_MENU_RULES_BROKEN", runId: "r-1", issues: 2 });
    warn.mockImplementation(() => { throw new Error("journal gone"); });
    expect(() => teamAlarm("A")).not.toThrow();
  });
});

describe("the team alarm's sink", () => {
  afterEach(() => { setTeamAlarmSink(null); });

  it("hands the line, as the journal got it, to the installed sink after the journal; a sink that throws never ends the work", () => {
    const order: string[] = [];
    vi.spyOn(console, "warn").mockImplementation(() => { order.push("journal"); });
    const lines: unknown[] = [];
    setTeamAlarmSink((line) => { order.push("sink"); lines.push(line); });
    teamAlarm("PASSAGE_TEXT_KEPT_ON_RECORD", { runId: "r-1", text: "The pier opened in May." });
    expect(order).toEqual(["journal", "sink"]);
    expect(lines).toEqual([{ kind: TEAM_ALARM_KIND, alarm: "PASSAGE_TEXT_KEPT_ON_RECORD", runId: "r-1", text: "UNSHOWN" }]);
    setTeamAlarmSink(() => { throw new Error("queue gone"); });
    expect(() => teamAlarm("A")).not.toThrow();
    setTeamAlarmSink(null);
    teamAlarm("B");
    expect(lines).toHaveLength(1);
  });

  it("still hands the line to the sink when the journal fails", () => {
    vi.spyOn(console, "warn").mockImplementation(() => { throw new Error("journal gone"); });
    const lines: unknown[] = [];
    setTeamAlarmSink((line) => { lines.push(line); });
    expect(() => teamAlarm("A", { issues: 1 })).not.toThrow();
    expect(lines).toEqual([{ kind: TEAM_ALARM_KIND, alarm: "A", issues: 1 }]);
  });

  it("no source writes a team alarm line by hand: every one goes through teamAlarm, so it is kept as a row too", async () => {
    const { readdir, readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const root = new URL("../../", import.meta.url).pathname;
    const sources = async (directory: string): Promise<string[]> => {
      const out: string[] = [];
      for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
        if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) continue;
        const path = join(directory, entry.name);
        if (entry.isDirectory()) out.push(...await sources(path));
        else if (/\.(?:ts|tsx|mts)$/u.test(entry.name) && !/\.(?:test|spec)\.[cm]?tsx?$/u.test(entry.name)) out.push(path);
      }
      return out;
    };
    const files = [...await sources(join(root, "apps")), ...await sources(join(root, "packages"))];
    const writers: string[] = [];
    for (const file of files) {
      const text = await readFile(file, "utf8");
      if (/["'`]DEBATEAI_TEAM_ALARM["'`]/u.test(text) && !file.endsWith("packages/kernel/src/team-alarm.ts")) writers.push(file.slice(root.length));
    }
    expect(writers).toEqual([]);
  });
});
