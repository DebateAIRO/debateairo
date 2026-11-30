import { describe, expect, it } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { RunCallsSchema, type RunCalls, type RunProjection } from "@debateai/contract";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

/**
 * GET /v1/runs/{id}/calls: the owner's count of a debate's AI calls. It answers only after the owner's own read of the run,
 * so another account's debate, an unknown one and a malformed id are the one closed 404, and the count is never read for
 * them. The count itself is tests/unit/run-calls.test.ts; its SQL is tests/integration/run-calls-database.test.ts.
 */
const OWNER = testHttpIdentity("run-calls-owner");
const RUN = "11111111-1111-4111-8111-111111111111";
const OTHER = "33333333-3333-4333-8333-333333333333";
const CALLS: RunCalls = {
  run_ref: RUN,
  paths: [{ path_id: "b1", counts: [{ kind: "WEB", calls: 7, retries: 0 }, { kind: "ARGUING", calls: 5, retries: 1 }] }],
  whole: [{ kind: "STORY", calls: 3, retries: 0 }]
};

function application(reads: string[], withCalls = true): AskApplication {
  const run = (runId: string): RunProjection => ({
    run_ref: runId, question_line: "Should buses be free?", state: "SETTLED", terminal_reason: null, hold_until: null
  }) as RunProjection;
  return {
    withContentLease: async (_runId, use) => use(),
    submit: async () => ({ run_ref: "run:test", status: "QUEUED" }),
    readAnswer: async () => null,
    readRunAnswer: async () => null,
    readRun: async (runId) => (runId === RUN ? run(runId) : null),
    readAnswerIndex: async (_session, limit, offset) => ({ items: [], open_runs: [], limit, offset, total: 0 }),
    readInspection: async () => null,
    readLedgerDigest: async () => null,
    readNode: async () => null,
    recordInvestigation: async () => null,
    unlinkMemoryLink: async () => null,
    readDeployment: async () => ({
      register: { register_version: 1, rows: [] }, scorecards: [], model_ledger: [],
      fleet: { state: "UNAVAILABLE", reason: "NO_TYPED_FLEET_SOURCE" }
    }),
    events: async function* () {},
    ...(withCalls ? { readRunCalls: async (runId: string) => { reads.push(runId); return runId === RUN ? CALLS : null; } } : {})
  };
}

const api = (reads: string[], withCalls = true) => buildApi({
  application: application(reads, withCalls), sessions: testSessionApplication([OWNER]), allowedOrigin: TEST_APP_ORIGIN
});
const read = (url: string) => ({ method: "GET" as const, url, headers: testSessionHeaders(OWNER) });

describe("GET /v1/runs/{id}/calls", () => {
  it("gives the owner the debate's counts", async () => {
    const reads: string[] = [];
    const reply = await api(reads).inject(read(`/v1/runs/${RUN}/calls`));
    expect(reply.statusCode).toBe(200);
    expect(RunCallsSchema.parse(reply.json())).toEqual(CALLS);
    expect(reads).toEqual([RUN]);
  });

  it("is the one closed not-found for a debate that is not the reader's, a malformed id, or no count to read", async () => {
    const reads: string[] = [];
    for (const url of [`/v1/runs/${OTHER}/calls`, "/v1/runs/not-a-run/calls"]) {
      const reply = await api(reads).inject(read(url));
      expect(reply.statusCode, url).toBe(404);
      expect(reply.json(), url).toEqual({ error: "RUN_NOT_FOUND" });
    }
    expect(reads).toEqual([]);
    expect((await api(reads, false).inject(read(`/v1/runs/${RUN}/calls`))).statusCode).toBe(404);
  });

  it("asks for a signed-in reader", async () => {
    const reply = await api([]).inject({ method: "GET", url: `/v1/runs/${RUN}/calls` });
    expect([401, 403]).toContain(reply.statusCode);
  });
});
