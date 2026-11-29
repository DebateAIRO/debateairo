// How the panel scores the arguments: one optional row (panelScoringPolicy), absent = PER_ARGUMENT, today's panel. PER_PATH asks
// one call per scoring model per path (packages/judgement panel-path-prompts.ts, drafts); the runner's check-version refuses it
// until those prompts are sealed and asked. The row is the debate's (it follows the debate's settings version).
import { describe, expect, it } from "vitest";
import {
  PANEL_SCORING_MODES, PANEL_SCORING_POLICY_MEMBERS, PANEL_SCORING_POLICY_ROW_KEY, panelScoringPolicyFromValue, panelScoringPolicyRow,
  readPanelScoringPolicy, settingsRowKind
} from "@debateai/register";
import { PANEL_SCORING_PER_PATH_NOT_READY, panelScoringRefusals } from "../../apps/runner/src/settings-check.js";

describe("the panelScoringPolicy row", () => {
  it("names one of two modes; anything else is loud", () => {
    expect(PANEL_SCORING_POLICY_ROW_KEY).toBe("panelScoringPolicy");
    expect(PANEL_SCORING_MODES).toEqual(["PER_ARGUMENT", "PER_PATH"]);
    expect(PANEL_SCORING_POLICY_MEMBERS).toEqual(["kind", "mode"]);
    expect(panelScoringPolicyFromValue({ kind: "PANEL_SCORING_POLICY", mode: "PER_PATH" })).toEqual({ state: "SET", mode: "PER_PATH" });
    expect(panelScoringPolicyFromValue({ kind: "PANEL_SCORING_POLICY", mode: "PER_ARGUMENT" })).toEqual({ state: "SET", mode: "PER_ARGUMENT" });
    for (const bad of [{ kind: "PANEL_SCORING_POLICY", mode: "PER_NODE" }, { kind: "PANEL_SCORING_POLICY" },
      { kind: "OTHER", mode: "PER_PATH" }, { kind: "PANEL_SCORING_POLICY", mode: "PER_PATH", extra: 1 }, null]) {
      expect(() => panelScoringPolicyFromValue(bad)).toThrow("PANEL_SCORING_POLICY_INVALID");
    }
  });

  it("reads PER_ARGUMENT where a version has no row (every sealed version so far), and the row where it has one", async () => {
    const pool = (rows: unknown[]) => ({ query: async () => ({ rows }) }) as never;
    expect(await readPanelScoringPolicy(pool([]), 3)).toEqual({ state: "ABSENT", mode: "PER_ARGUMENT" });
    expect(await readPanelScoringPolicy(pool([{ value_json: { kind: "PANEL_SCORING_POLICY", mode: "PER_PATH" } }]), 3))
      .toEqual({ state: "SET", mode: "PER_PATH" });
  });

  it("is sealed as canonical JSON by a publisher, and follows the debate's version", () => {
    const row = panelScoringPolicyRow("PER_ARGUMENT", "owner decision");
    expect(row.rowKey).toBe("panelScoringPolicy");
    expect(JSON.parse(row.valueJsonText)).toEqual({ kind: "PANEL_SCORING_POLICY", mode: "PER_ARGUMENT" });
    expect(() => panelScoringPolicyRow("PER_NODE" as never, "x")).toThrow("PANEL_SCORING_POLICY_INVALID");
    expect(() => panelScoringPolicyRow("PER_PATH", " ")).toThrow("PANEL_SCORING_POLICY_INVALID");
    expect(settingsRowKind("panelScoringPolicy")).toBe("DEBATE");
  });

  it("check-version refuses PER_PATH until its prompts are sealed and asked; PER_ARGUMENT and no row pass", () => {
    expect(panelScoringRefusals({ state: "SET", mode: "PER_PATH" })).toEqual([PANEL_SCORING_PER_PATH_NOT_READY]);
    expect(panelScoringRefusals({ state: "SET", mode: "PER_ARGUMENT" })).toEqual([]);
    expect(panelScoringRefusals({ state: "ABSENT", mode: "PER_ARGUMENT" })).toEqual([]);
  });
});
