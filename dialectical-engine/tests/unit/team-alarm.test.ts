// The team alarm line: one journal line of its own kind, with codes, ids, counts and positions only. Everything is made up.
import { afterEach, describe, expect, it, vi } from "vitest";
import { TEAM_ALARM_KIND, teamAlarm, teamAlarmLine } from "@debateai/kernel";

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
