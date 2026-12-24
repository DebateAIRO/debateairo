/**
 * When a running debate is usually ready (UX review finding 24, design C at the foot of every page; packages/budget readyByOf,
 * apps/api/src/run-ready-by.ts, GET /v1/runs/{id} `ready_by`): its first AI call plus the high minutes of its kind's measured figure
 * (0270), sent to its owner while it runs. Measured, never guessed: no call yet, a kind with too few finished, a debate of an older shape,
 * or a read that fails, and nothing is said. Every question, run and time is made up.
 */
import { describe, expect, it } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { RunProjectionSchema, type RunProjection } from "@debateai/contract";
import { readyByOf, type ExpectedReadyEstimator, type ExpectedRunKind, type OwnRunReadyKind } from "@debateai/budget";
import { runReadyByOf } from "../../apps/api/src/run-ready-by.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const IDENTITY = testHttpIdentity("run-ready-by");
const OWNER = IDENTITY.authenticated.ownerRef;
const RUN_ID = "55555555-5555-4555-8555-555555550274";
const BASE: RunProjection = Object.freeze({ run_ref: RUN_ID, question_line: "Should the library open on Sundays?", state: "RUNNING",
  terminal_reason: null, hold_until: null });
const FIRST_CALL = new Date("2026-12-14T12:31:00.000Z");
const KIND: OwnRunReadyKind = Object.freeze({ planTier: "premium", panel: "plus", depth: "1", depthMode: "adaptive", scrutiny: "deep",
  answerLength: "detailed", web: true, dig: false, paths: "3", firstCallAt: FIRST_CALL });

/** An estimator that answers 4 to 7 minutes for the kind it is asked about, and records each kind. */
function estimator(figure: Readonly<{ lowMinutes: number; highMinutes: number }> | null = { lowMinutes: 4, highMinutes: 7 }) {
  const asked: ExpectedRunKind[] = [];
  const ready: ExpectedReadyEstimator = {
    readyMinutes: async (kind) => {
      asked.push(kind);
      return figure === null ? null : { ...figure, measuredRuns: 9 };
    }
  };
  return { ready, asked };
}

describe("when a running debate is usually ready (readyByOf)", () => {
  it("is its first AI call plus the high minutes of its kind's figure, the kind exactly as 0270 groups the finished runs", async () => {
    const e = estimator();
    expect((await readyByOf(KIND, e.ready))?.toISOString()).toBe("2026-12-14T12:38:00.000Z");
    expect(e.asked).toEqual([{ planTier: "premium", panel: "plus", depth: 1, depthMode: "adaptive", scrutiny: "deep", answerLength: "detailed",
      web: true, origin: "START", paths: 3 }]);
    const dig = estimator();
    await readyByOf({ ...KIND, dig: true, paths: 1, depth: 2 }, dig.ready);
    expect(dig.asked[0]).toMatchObject({ origin: "DIG", paths: 1, depth: 2 });
  });

  it("says nothing before the first call, while too few of its kind finished, or for a debate of an older shape", async () => {
    expect(await readyByOf({ ...KIND, firstCallAt: null }, estimator().ready)).toBeNull();
    expect(await readyByOf(KIND, estimator(null).ready)).toBeNull();
    for (const older of [{ panel: null }, { depthMode: null }, { paths: null }, { paths: "9" }, { depth: "deep" }, { planTier: "gold" },
      { dig: null }, { scrutiny: "" }] as const) {
      const e = estimator();
      expect(await readyByOf({ ...KIND, ...older }, e.ready), JSON.stringify(older)).toBeNull();
      expect(e.asked).toEqual([]);
    }
  });

  it("the run read's port: the owner's own debate, null for anyone else's", async () => {
    const reads: string[] = [];
    const port = runReadyByOf({ readOwnRunReadyKind: async (ownerRef, runId) => {
      reads.push(`${ownerRef}/${runId}`);
      return ownerRef === OWNER ? KIND : null;
    } }, estimator().ready);
    expect(await port(OWNER, RUN_ID)).toBe("2026-12-14T12:38:00.000Z");
    expect(await port("someone-else", RUN_ID)).toBeNull();
    expect(reads).toEqual([`${OWNER}/${RUN_ID}`, `someone-else/${RUN_ID}`]);
  });
});

describe("the run read's `ready_by` (contract)", () => {
  it("rides a debate that still runs, never one that ended, and only what a waiting one waits for comes after it", () => {
    expect(RunProjectionSchema.safeParse({ ...BASE, ready_by: "2026-12-14T12:38:00.000Z" }).success).toBe(true);
    expect(RunProjectionSchema.safeParse({ ...BASE, state: "HOLDING", hold_until: "2026-12-14T12:35:00.000Z", ready_by: "2026-12-14T12:38:00.000Z" })
      .success).toBe(true);
    expect(RunProjectionSchema.safeParse({ ...BASE, state: "SETTLED", ready_by: "2026-12-14T12:38:00.000Z" }).success).toBe(false);
    expect(RunProjectionSchema.safeParse({ ...BASE, state: "FAILED", terminal_reason: "X", ready_by: "2026-12-14T12:38:00.000Z" }).success).toBe(false);
    expect(RunProjectionSchema.safeParse({ ...BASE, ready_by: "14:38" }).success).toBe(false);
    expect(Object.keys(RunProjectionSchema.shape).slice(-2)).toEqual(["ready_by", "waits_for_ais"]);
  });
});

describe("GET /v1/runs/{id}: when it is usually ready", () => {
  function harness(run: RunProjection, readyBy: ((ownerRef: string, runId: string) => Promise<string | null>) | undefined) {
    const asked: string[] = [];
    const application = { readRun: async () => run, readRunQuotaUsed: async () => null } as unknown as AskApplication;
    const api = buildApi({ application, sessions: testSessionApplication([IDENTITY]), allowedOrigin: TEST_APP_ORIGIN,
      ...(readyBy === undefined ? {} : { runReadyBy: async (ownerRef: string, runId: string) => { asked.push(ownerRef); return readyBy(ownerRef, runId); } })
    } as never);
    const read = async () => {
      const response = await api.inject({ method: "GET", url: `/v1/runs/${RUN_ID}`, headers: testSessionHeaders(IDENTITY) });
      expect(response.statusCode, response.body).toBe(200);
      return response.json() as Record<string, unknown>;
    };
    return { api, asked, read };
  }

  it("while it runs, its owner reads when it is usually ready", async () => {
    for (const run of [{ ...BASE, state: "CLAIMED" }, BASE, { ...BASE, state: "HOLDING", hold_until: "2026-12-14T12:35:00.000Z" }] as RunProjection[]) {
      const h = harness(run, async () => "2026-12-14T12:38:00.000Z");
      expect(await h.read()).toEqual({ ...run, ready_by: "2026-12-14T12:38:00.000Z" });
      expect(h.asked).toEqual([OWNER]);
      await h.api.close();
    }
  });

  it("nothing while it waits, once it ended, when it cannot be said, or when the read fails", async () => {
    for (const run of [{ ...BASE, state: "QUEUED" }, { ...BASE, state: "SETTLED" }] as RunProjection[]) {
      const h = harness(run, async () => "2026-12-14T12:38:00.000Z");
      expect(await h.read()).toEqual(run);
      expect(h.asked).toEqual([]);
      await h.api.close();
    }
    const none = harness(BASE, async () => null);
    expect(await none.read()).toEqual(BASE);
    await none.api.close();
    const failing = harness(BASE, async () => { throw new Error("DATABASE_DOWN"); });
    expect(await failing.read()).toEqual(BASE);
    await failing.api.close();
    const unwired = harness(BASE, undefined);
    expect(await unwired.read()).toEqual(BASE);
    await unwired.api.close();
  });
});
