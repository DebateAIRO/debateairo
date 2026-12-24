/**
 * What a debate was expected to take, on the wire (packages/contract, apps/api/src/index.ts GET /v1/runs/{id} and GET /v1/asks/room):
 * the run read carries what its owner was shown before Start (`quota_expected`, the shares 0243 stored); while it runs, what its own work
 * used so far (`quota_so_far_basis_points`); once finished, what its own work took (`quota_own_work_basis_points`) beside the whole share
 * (`quota_share_basis_points`, which may hold a report). A room read's typical share carries the expected figure's low members and its
 * basis. Never an amount. Every question, run and share is made up.
 */
import { describe, expect, it } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { RunProjectionSchema, RunQuotaExpectedSchema, TypicalShareSchema, type RunProjection, type RunQuotaExpected } from "@debateai/contract";
import { expectedShareOf, typicalShareBody } from "../../apps/api/src/ask-room.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const IDENTITY = testHttpIdentity("run-quota-expected");
const RUN_ID = "55555555-5555-4555-8555-555555555243";
const BASE: RunProjection = Object.freeze({ run_ref: RUN_ID, question_line: "Should the library open on Sundays?", state: "RUNNING",
  terminal_reason: null, hold_until: null });
const SHOWN: RunQuotaExpected = Object.freeze({ basis: "FIRST", month_permille: 22, month_low_permille: 17, month_high_permille: 40 });

function harness(run: RunProjection, input: Readonly<{ expected?: RunQuotaExpected | null; share?: number | null; ownWork?: number | null }>) {
  const asked: string[] = [];
  const application = { readRun: async () => run, readRunQuotaUsed: async () => null } as unknown as AskApplication;
  const api = buildApi({
    application, sessions: testSessionApplication([IDENTITY]), allowedOrigin: TEST_APP_ORIGIN,
    ...(input.share === undefined ? {} : { runQuotaShare: async (ownerRef: string) => { asked.push(`share:${ownerRef}`); return input.share; } }),
    ...(input.ownWork === undefined ? {} : { runQuotaOwnWork: async (ownerRef: string) => { asked.push(`own:${ownerRef}`); return input.ownWork; } }),
    ...(input.expected === undefined ? {} : { runQuotaExpected: async (ownerRef: string) => { asked.push(`expected:${ownerRef}`); return input.expected; } })
  } as never);
  const read = async () => {
    const response = await api.inject({ method: "GET", url: `/v1/runs/${RUN_ID}`, headers: testSessionHeaders(IDENTITY) });
    expect(response.statusCode).toBe(200);
    return response.json() as Record<string, unknown>;
  };
  return { api, asked, read };
}

const OWNER = IDENTITY.authenticated.ownerRef;

describe("the run read's expected figure (contract)", () => {
  it("rides any run but a failed one; what was used so far rides a run that still runs, what its own work took a finished one", () => {
    expect(RunProjectionSchema.safeParse({ ...BASE, quota_expected: SHOWN, quota_so_far_basis_points: 120 }).success).toBe(true);
    expect(RunProjectionSchema.safeParse({ ...BASE, state: "SETTLED", quota_expected: SHOWN, quota_share_basis_points: 260,
      quota_own_work_basis_points: 210 }).success).toBe(true);
    expect(RunProjectionSchema.safeParse({ ...BASE, state: "SETTLED", quota_so_far_basis_points: 210 }).success).toBe(false);
    expect(RunProjectionSchema.safeParse({ ...BASE, quota_own_work_basis_points: 210 }).success).toBe(false);
    expect(RunProjectionSchema.safeParse({ ...BASE, state: "FAILED", terminal_reason: "X", quota_expected: SHOWN }).success).toBe(false);
    expect(RunProjectionSchema.safeParse({ ...BASE, state: "FAILED", terminal_reason: "X", quota_so_far_basis_points: 1 }).success).toBe(false);
    expect(Object.keys(RunProjectionSchema.shape).slice(-6))
      .toEqual(["quota_share_basis_points", "quota_expected", "quota_so_far_basis_points", "quota_own_work_basis_points", "ready_by", "waits_for_ais"]);
  });

  it("is shares and a basis only: low <= typical <= high, tenths of a percent from 0 to 1000, nothing else", () => {
    expect(RunQuotaExpectedSchema.safeParse(SHOWN).success).toBe(true);
    for (const wrong of [{ ...SHOWN, month_low_permille: 23 }, { ...SHOWN, month_high_permille: 21 }, { ...SHOWN, basis: "GUESS" },
      { ...SHOWN, month_permille: 1001, month_high_permille: 1001 }, { ...SHOWN, typical_micros: 22_000 }, { ...SHOWN, month_permille: 2.5 }]) {
      expect(RunQuotaExpectedSchema.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
    }
  });
});

describe("GET /v1/runs/{id}: what was expected and what was used", () => {
  it("while it runs: what was shown, and what its own work used so far, for its owner", async () => {
    const h = harness(BASE, { expected: SHOWN, share: 150, ownWork: 120 });
    expect(await h.read()).toEqual({ ...BASE, quota_expected: SHOWN, quota_so_far_basis_points: 120 });
    expect(h.asked).toEqual([`expected:${OWNER}`, `own:${OWNER}`]);
    await h.api.close();
  });

  it("finished: the whole share, what was shown, and what its own work took beside them", async () => {
    // A carried-on report is charged on the debate's run: the whole share holds it, the own-work share does not.
    const h = harness({ ...BASE, state: "SETTLED" }, { expected: SHOWN, share: 260, ownWork: 210 });
    expect(await h.read()).toEqual({ ...BASE, state: "SETTLED", quota_share_basis_points: 260, quota_expected: SHOWN, quota_own_work_basis_points: 210 });
    await h.api.close();
  });

  it("a debate asked before the figure was stored, or shown nothing (another owner, an internal grant): today's read, no more reads", async () => {
    const running = harness(BASE, { expected: null, share: 120, ownWork: 100 });
    expect(await running.read()).toEqual(BASE);
    expect(running.asked).toEqual([`expected:${OWNER}`]);
    await running.api.close();
    const finished = harness({ ...BASE, state: "SETTLED" }, { expected: null, share: 210, ownWork: 200 });
    expect(await finished.read()).toEqual({ ...BASE, state: "SETTLED", quota_share_basis_points: 210 });
    expect(finished.asked).toEqual([`expected:${OWNER}`, `share:${OWNER}`]);
    await finished.api.close();
    const nothingYet = harness(BASE, { expected: SHOWN, share: null, ownWork: null });
    expect(await nothingYet.read()).toEqual({ ...BASE, quota_expected: SHOWN });
    await nothingYet.api.close();
  });

  it("a failed debate keeps its own sentences: no expected figure", async () => {
    const failed: RunProjection = { ...BASE, state: "FAILED", terminal_reason: "RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM" };
    const h = harness(failed, { expected: SHOWN, share: 120, ownWork: 100 });
    expect(await h.read()).toEqual(failed);
    expect(h.asked).toEqual([]);
    await h.api.close();
  });

  it("a read that fails says nothing more", async () => {
    const application = { readRun: async () => BASE } as unknown as AskApplication;
    const api = buildApi({ application, sessions: testSessionApplication([IDENTITY]), allowedOrigin: TEST_APP_ORIGIN,
      runQuotaExpected: async () => { throw new Error("DATABASE_DOWN"); }, runQuotaShare: async () => 120, runQuotaOwnWork: async () => 100 } as never);
    const response = await api.inject({ method: "GET", url: `/v1/runs/${RUN_ID}`, headers: testSessionHeaders(IDENTITY) });
    expect(response.json()).toEqual(BASE);
    await api.close();
  });
});

describe("a room read's typical share on the wire", () => {
  it("an expected figure's share carries its low members and its basis, and parses as the contract's", () => {
    const share = expectedShareOf({ typicalMicros: 66_000, lowMicros: 33_000, highMicros: 132_000, basis: "FIRST", measuredRuns: 0 },
      { monthMicros: 10_000_000, dayMicros: 1_000_000 });
    const body = typicalShareBody(share);
    expect(body).toEqual({ month_permille: 7, month_high_permille: 13, day_permille: 66, day_high_permille: 132, month_low_permille: 3,
      day_low_permille: 33, basis: "FIRST" });
    expect(TypicalShareSchema.safeParse(body).success).toBe(true);
    // Today's typical share (no low, no basis) is today's body.
    expect(typicalShareBody({ monthPermille: 5, monthHighPermille: 8 })).toEqual({ month_permille: 5, month_high_permille: 8 });
    expect(TypicalShareSchema.safeParse({ month_permille: 5, month_high_permille: 8, month_low_permille: 6 }).success).toBe(false);
    expect(TypicalShareSchema.safeParse({ month_permille: 5, month_high_permille: 8, day_low_permille: 1 }).success).toBe(false);
  });
});
