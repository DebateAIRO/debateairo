import { describe, expect, it } from "vitest";
import type { Pool, PoolClient } from "pg";
import {
  BATTERY_EXECUTION_CONTRACTS, RUN_SET_ASIDE_CAUSES, WorkItemRepository, createInitialBatteryRows, resolveActivationState, runSetAsideReason,
  setAsideOfCause
} from "@debateai/battery";

import { TEST_RELEASE_KEY } from "../support/releaseKey.js";

const RUN = "00000000-0000-4000-8000-0000000000a1";
const ITEM = "00000000-0000-4000-8000-0000000000b2";

describe("P18 / DR-115 — run-creation battery evidence", () => {
  it("materialises row-specific inputs and a real Q61 settlement-watch handle", () => {
    const rows = createInitialBatteryRows({ settlementWatchHandle: "settlement-watch:test-layer" });
    expect(rows).toHaveLength(71);
    expect(rows.every((row) => row.predicateRef.includes("10-row-contracts.md §6"))).toBe(true);
    expect(rows.find((row) => row.batteryRowId === "Q1")?.predicateInputs).toEqual({
      kind: "PRESENT",
      values: { run_opened: true }
    });
    expect(rows.find((row) => row.batteryRowId === "Q2")?.predicateInputs).toEqual({
      kind: "ABSENT",
      reason: "NOT_AVAILABLE_AT_RUN_CREATION",
      expectedInputs: ["Q1_route"]
    });
    expect(rows.find((row) => row.batteryRowId === "Q14")?.predicateInputs).toEqual({
      kind: "ABSENT",
      reason: "PREDICATE_UNWRITTEN",
      expectedInputs: []
    });
    expect(rows.find((row) => row.batteryRowId === "Q61")?.skipEvidence).toEqual({
      kind: "PRESENT",
      evidenceType: "SETTLEMENT_WATCH_HANDLE",
      handle: "settlement-watch:test-layer"
    });
  });

  it("rejects an absent or blank settlement-watch handle loudly", () => {
    expect(() => createInitialBatteryRows({ settlementWatchHandle: "" })).toThrow("SETTLEMENT_WATCH_HANDLE_REQUIRED");
  });

  it("FX-S22-05 completes the 13-row zero-call and AC-83 activation proof", () => {
    const machine = BATTERY_EXECUTION_CONTRACTS.filter((row) => row.executionKind === "MACHINE");
    expect(machine).toHaveLength(13);
    expect(machine.every((row) => row.modelCallsAllowed === 0)).toBe(true);
    expect(resolveActivationState({ batteryRowId: "Q15", predicate: "FALSE", cacheHit: true })).toBe("ACTIVE");
    for (const batteryRowId of ["Q14", "Q40", "R6"] as const) {
      expect(resolveActivationState({ batteryRowId, predicate: "FALSE", cacheHit: false })).toBe("POLICY_BLOCKED");
    }
  });
});

// The older grading is retired: a claimed run graded the older way is set aside with its own cause. The waiver's reasons are a
// closed list in the database, so the FAILED row names the cause and the waiver the reason the cause stands for.
describe("a set-aside with its own cause (RUN_SET_ASIDE_CAUSES)", () => {
  it("the rule: no cause is today's set-aside; ENGINE_ONE_RETIRED names the cause and keeps its waiver reason; a mismatch is refused", () => {
    expect(setAsideOfCause(undefined, "SETTINGS_VERSION_UNSUPPORTED"))
      .toEqual({ terminalReason: "RUN_SET_ASIDE:SETTINGS_VERSION_UNSUPPORTED", waiver: "SETTINGS_VERSION_UNSUPPORTED" });
    expect(setAsideOfCause(undefined, "BACKSTOP")).toEqual({ terminalReason: runSetAsideReason("BACKSTOP"), waiver: "BACKSTOP" });
    expect(RUN_SET_ASIDE_CAUSES).toEqual({ ENGINE_ONE_RETIRED: "SETTINGS_VERSION_UNSUPPORTED",
      ONE_COMPANY_NOT_SUPPORTED: "SETTINGS_VERSION_UNSUPPORTED", ONE_COMPANY_AT_PICKUP: "OWNER_STOPPED", COMPANY_NO_LONGER_ASKED: "OWNER_STOPPED" });
    // A path debate left with one company at its first pickup: its own cause, under the owner's stop (no update, no release, no version).
    expect(setAsideOfCause("ONE_COMPANY_AT_PICKUP", "OWNER_STOPPED"))
      .toEqual({ terminalReason: "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP", waiver: "OWNER_STOPPED" });
    expect(() => setAsideOfCause("ONE_COMPANY_AT_PICKUP", "SETTINGS_VERSION_UNSUPPORTED")).toThrow("SET_ASIDE_REASON_INVALID");
    // Too few companies that may still be asked: its own cause, the same waiver.
    expect(setAsideOfCause("COMPANY_NO_LONGER_ASKED", "OWNER_STOPPED")).toEqual({ terminalReason: "RUN_SET_ASIDE:COMPANY_NO_LONGER_ASKED", waiver: "OWNER_STOPPED" });
    // A one-company receipt this release cannot read: its own cause, the same waiver reason as a version this release cannot run.
    expect(setAsideOfCause("ONE_COMPANY_NOT_SUPPORTED", "SETTINGS_VERSION_UNSUPPORTED"))
      .toEqual({ terminalReason: "RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED", waiver: "SETTINGS_VERSION_UNSUPPORTED" });
    expect(() => setAsideOfCause("ONE_COMPANY_NOT_SUPPORTED", "BACKSTOP")).toThrow("SET_ASIDE_REASON_INVALID");
    expect(setAsideOfCause("ENGINE_ONE_RETIRED", "SETTINGS_VERSION_UNSUPPORTED"))
      .toEqual({ terminalReason: "RUN_SET_ASIDE:ENGINE_ONE_RETIRED", waiver: "SETTINGS_VERSION_UNSUPPORTED" });
    expect(() => setAsideOfCause("ENGINE_ONE_RETIRED", "BACKSTOP")).toThrow("SET_ASIDE_REASON_INVALID");
    expect(() => setAsideOfCause("NOT_A_CAUSE" as never, "SETTINGS_VERSION_UNSUPPORTED")).toThrow("SET_ASIDE_REASON_INVALID");
  });

  it("the write: the FAILED row and its failure row say the cause, the waiver says the reason, on the caller's transaction", async () => {
    const calls: { sql: string; values: readonly unknown[] }[] = [];
    const client = { query: async (sql: string, values: readonly unknown[] = []) => {
      calls.push({ sql, values });
      return { rowCount: 1, rows: [] };
    } } as unknown as PoolClient;
    const work = new WorkItemRepository({} as Pool, { releaseKey: TEST_RELEASE_KEY, workerId: "runner:door" });
    const written = await work.setAsideWorkItemOn(client, { runId: RUN, workItemId: ITEM, reason: "SETTINGS_VERSION_UNSUPPORTED",
      cause: "ENGINE_ONE_RETIRED", readyOnly: false });
    expect(written).toBe(true);
    const update = calls.find((call) => call.sql.includes("UPDATE core.work_item"))!;
    expect(update.values[2]).toBe("RUN_SET_ASIDE:ENGINE_ONE_RETIRED");
    const waiver = calls.find((call) => call.sql.includes("ledger.model_spend_waiver"))!;
    expect(waiver.values).toEqual([RUN, "SETTINGS_VERSION_UNSUPPORTED"]);
    const failure = calls.find((call) => call.sql.includes("core.run_failure") || call.values.includes("RUN_SET_ASIDE:ENGINE_ONE_RETIRED")
      && call !== update)!;
    expect(failure.values).toContain("RUN_SET_ASIDE:ENGINE_ONE_RETIRED");
    // Control: without a cause the row and the waiver carry the same word, as before.
    calls.length = 0;
    await work.setAsideWorkItemOn(client, { runId: RUN, workItemId: ITEM, reason: "SETTINGS_VERSION_UNSUPPORTED", readyOnly: false });
    expect(calls.find((call) => call.sql.includes("UPDATE core.work_item"))!.values[2]).toBe("RUN_SET_ASIDE:SETTINGS_VERSION_UNSUPPORTED");
    await expect(work.setAsideWorkItemOn(client, { runId: RUN, workItemId: ITEM, reason: "BACKSTOP", cause: "ENGINE_ONE_RETIRED",
      readyOnly: false })).rejects.toThrow("SET_ASIDE_REASON_INVALID");
  });
});
