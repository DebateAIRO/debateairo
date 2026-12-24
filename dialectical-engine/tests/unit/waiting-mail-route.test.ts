/**
 * "Email me when it has finished" on a debate that waits for AIs, on the wire (apps/api/src/index.ts): the run read says that the email waits only
 * to a page that reads the wait, and POST /v1/runs/{id}/finished-mail takes the tick by the database's own look at the debate, falling back to
 * the one that keeps failing. Everything here is made up.
 */
import { describe, expect, it } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import type { RunProjection } from "@debateai/contract";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const IDENTITY = testHttpIdentity("waiting-mail-route");
const OWNER = IDENTITY.authenticated.ownerRef;
const RUN_ID = "55555555-5555-4555-8555-555555550300";
const WAITS: RunProjection = Object.freeze({ run_ref: RUN_ID, question_line: "Should the library open on Sundays?", state: "WAITING", terminal_reason: null,
  hold_until: null, waits_until: "2026-11-04T10:01:00.000Z", waits_for_ais: "BUSY" });

function harness(run: RunProjection, input: Readonly<{ ticked?: boolean | Error; waiting?: "ON" | "OFF" | "NOT_WAITING" | "NOT_OWNED" }> = {}) {
  const calls: string[] = [];
  const application = { readRun: async () => run, readRunQuotaUsed: async () => null, readRunOwnership: async () => ({ ownerRef: OWNER, legacyAskerId: null }) } as unknown as AskApplication;
  const api = buildApi({ application, sessions: testSessionApplication([IDENTITY]), allowedOrigin: TEST_APP_ORIGIN,
    failedRunContinue: { store: { readContinue: async () => null } },
    finishedMail: {
      read: async () => { calls.push("read"); if (input.ticked instanceof Error) throw input.ticked; return input.ticked === true; },
      wish: async ({ on }: { on: boolean }) => { calls.push(`wish:${on}`); return on ? "NOT_FAILED" : "OFF"; },
      wishWaiting: async ({ ownerRef, runId, on }: { ownerRef: string; runId: string; on: boolean }) => {
        calls.push(`waiting:${ownerRef === OWNER}:${runId === RUN_ID}:${on}`); return input.waiting ?? "NOT_WAITING";
      }
    } } as never);
  const read = async (query = "") => {
    const response = await api.inject({ method: "GET", url: `/v1/runs/${RUN_ID}${query}`, headers: testSessionHeaders(IDENTITY) });
    expect(response.statusCode).toBe(200);
    return response.json() as Record<string, unknown>;
  };
  const tick = (on: boolean) => api.inject({ method: "POST", url: `/v1/runs/${RUN_ID}/finished-mail`,
    headers: { ...testSessionHeaders(IDENTITY, true), "content-type": "application/json" }, payload: { on } });
  return { api, calls, read, tick };
}

describe("the read of a debate that waits for AIs", () => {
  it("says that the email waits, to a page that reads the wait; one from before it gets neither", async () => {
    const h = harness(WAITS, { ticked: true });
    expect(await h.read("?reads_ais_wait=1")).toEqual({ ...WAITS, finished_mail: true });
    const { waits_for_ais: _wait, ...before } = WAITS;
    expect(await h.read()).toEqual(before);
    await h.api.close();
  });

  it("not ticked, or it could not be read: today's answer", async () => {
    for (const ticked of [false, new Error("DATABASE_DOWN")]) {
      const h = harness(WAITS, { ticked });
      expect(await h.read("?reads_ais_wait=1")).toEqual(WAITS);
      await h.api.close();
    }
  });
});

describe("the tick", () => {
  it("is saved while it waits, on and off, and the failed debate's own tick is not asked", async () => {
    for (const [on, waiting] of [[true, "ON"], [false, "OFF"]] as const) {
      const h = harness(WAITS, { waiting });
      const response = await h.tick(on);
      expect([response.statusCode, response.json()]).toEqual([200, { on }]);
      expect(h.calls).toEqual([`waiting:true:true:${on}`]);
      await h.api.close();
    }
  });

  it("is refused where it neither waits nor keeps failing, and is the closed 404 for a debate that is not theirs", async () => {
    const over = harness(WAITS, { waiting: "NOT_WAITING" });
    const refused = await over.tick(true);
    expect([refused.statusCode, refused.json().error]).toEqual([409, "FINISHED_MAIL_NOT_OFFERED"]);
    expect(over.calls).toEqual(["waiting:true:true:true"]);
    await over.api.close();
    const strangers = harness(WAITS, { waiting: "NOT_OWNED" });
    expect((await strangers.tick(true)).statusCode).toBe(404);
    await strangers.api.close();
  });
});
