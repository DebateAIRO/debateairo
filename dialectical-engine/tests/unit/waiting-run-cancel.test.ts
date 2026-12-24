import { describe, expect, it, vi } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { ContractHttpError, RunCancelledSchema, RunNotCancelledSchema, createContractClient, type RunProjection } from "@debateai/contract";
import { ADMISSION_POLICY_REGISTER_ROW, admissionPolicyFromValue } from "@debateai/register";
import { cancelWaiting } from "../../apps/ui/lib/v4/cancelWaiting.js";
import { digFailureMessage, ownFailureSentence, takenBackKey } from "../../apps/ui/lib/v4/failedRun.js";
import { takenBack } from "../../apps/ui/lib/v4/takenBack.js";
import { readPublicDigProgress } from "../../apps/ui/lib/v4/publicDig.js";
import en from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import ro from "../../apps/ui/messages/ro/v4.json" with { type: "json" };
import { AdmissionLimiter } from "../../apps/api/src/admission.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

/**
 * POST /v1/runs/{id}/cancel: a person takes back a debate or a dig that waits for its turn. The database decides it against a start of the
 * same moment (tests/integration/waiting-run-cancel-0293.test.ts); here, what the API says of each outcome and what the pages make of it.
 */

const OWNER = testHttpIdentity("waiting-cancel-owner");
const OTHER = testHttpIdentity("waiting-cancel-other");
const RUN = "44444444-4444-4444-8444-444444444444";
const TAKEN_BACK = "RUN_SETUP_FAILED:CANCELLED_BY_PERSON";
type Outcome = Readonly<{ outcome: "CANCELLED" | "STARTED" | "CLOSED" | "NOT_FOUND"; questionKept: boolean }>;

function apiWith(answer: Outcome | null, admission?: AdmissionLimiter) {
  // As the database: another account's run is not found.
  const cancel = vi.fn(async (ownerRef: string, runId: string): Promise<Outcome> =>
    ownerRef === OWNER.authenticated.ownerRef && runId === RUN ? answer! : { outcome: "NOT_FOUND", questionKept: false });
  const api = buildApi({ application: {} as unknown as AskApplication, sessions: testSessionApplication([OWNER, OTHER]), allowedOrigin: TEST_APP_ORIGIN,
    ...(answer === null ? {} : { waitingRunCancel: { cancel } }), ...(admission === undefined ? {} : { admission }) });
  const press = (identity: typeof OWNER | null = OWNER, runId = RUN, payload: unknown = {}) => api.inject({ method: "POST", url: `/v1/runs/${runId}/cancel`,
    ...(identity === null ? {} : { headers: testSessionHeaders(identity, true) }), payload: payload as never });
  return { api, cancel, press };
}

describe("POST /v1/runs/{id}/cancel", () => {
  it.each([true, false])("taken back: 200 and whether the question is kept (%s); a second press the same", async (questionKept) => {
    const { api, press } = apiWith({ outcome: "CANCELLED", questionKept });
    for (const response of [await press(), await press()]) {
      expect(response.statusCode).toBe(200);
      expect(RunCancelledSchema.parse(response.json())).toEqual({ state: "CANCELLED", question_kept: questionKept });
    }
    await api.close();
  });

  it.each(["STARTED", "CLOSED"] as const)("%s: 409 with which of the two, nothing else", async (outcome) => {
    const { api, press } = apiWith({ outcome, questionKept: false });
    const response = await press();
    expect(response.statusCode).toBe(409);
    expect(RunNotCancelledSchema.parse(response.json())).toEqual({ error: "RUN_NOT_WAITING", message: "RUN_NOT_WAITING", state: outcome });
    await api.close();
  });

  it("another account's run, a missing one, no id at all, and a server without the line: the closed 404", async () => {
    const { api, press } = apiWith({ outcome: "CANCELLED", questionKept: true });
    for (const response of [await press(OTHER), await press(OWNER, "55555555-5555-4555-8555-555555555555"), await press(OWNER, "nothing")]) {
      expect([response.statusCode, response.json()]).toEqual([404, { error: "RUN_NOT_FOUND" }]);
    }
    await api.close();
    const without = apiWith(null);
    expect((await without.press()).statusCode).toBe(404);
    await without.api.close();
  });

  it("nobody signed in, or something in the body: refused, and the database is not asked", async () => {
    const { api, press, cancel } = apiWith({ outcome: "CANCELLED", questionKept: true });
    expect((await press(null)).statusCode).toBe(401);
    expect((await press(OWNER, RUN, { force: true })).statusCode).toBe(400);
    expect(cancel).not.toHaveBeenCalled();
    await api.close();
  });

  it("one person's presses are one at a time in the database: the same run's share the answer, another run's waits; another person's does not wait", async () => {
    const [first, second] = [RUN, "55555555-5555-4555-8555-555555555555"];
    const inside: string[] = [];
    let most = 0;
    const release: Array<() => void> = [];
    const cancel = vi.fn((ownerRef: string, runId: string) => new Promise<Outcome>((resolve, reject) => {
      inside.push(ownerRef);
      most = Math.max(most, inside.filter((one) => one === OWNER.authenticated.ownerRef).length);
      release.push(() => {
        inside.splice(inside.indexOf(ownerRef), 1);
        if (runId === first && ownerRef === OWNER.authenticated.ownerRef) reject(new Error("LOST")); else resolve({ outcome: "CANCELLED", questionKept: false });
      });
    }));
    const api = buildApi({ application: {} as unknown as AskApplication, sessions: testSessionApplication([OWNER, OTHER]), allowedOrigin: TEST_APP_ORIGIN, waitingRunCancel: { cancel } });
    const press = (identity: typeof OWNER, runId: string) => api.inject({ method: "POST", url: `/v1/runs/${runId}/cancel`, headers: testSessionHeaders(identity, true), payload: {} }).then((sent) => sent.statusCode);
    const mine = Array.from({ length: 25 }, (_, at) => press(OWNER, at % 2 === 0 ? first : second));
    const hers = press(OTHER, second);
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(2));
    await new Promise((done) => setTimeout(done, 50));
    expect(cancel.mock.calls).toEqual(expect.arrayContaining([[OWNER.authenticated.ownerRef, first], [OTHER.authenticated.ownerRef, second]]));
    expect(cancel).toHaveBeenCalledTimes(2);
    for (const go of release.splice(0)) go();
    expect(await hers).toBe(200);
    // The first one's failure is its own presses' alone: the next in turn goes on.
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(3));
    for (const go of release.splice(0)) go();
    const codes = await Promise.all(mine);
    expect(codes.filter((code) => code === 200)).toHaveLength(12);
    expect(codes.filter((code) => code === 500)).toHaveLength(13);
    expect(most).toBe(1);
    // Nothing is remembered: a later press asks the database again.
    const later = press(OWNER, second);
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(4));
    for (const go of release.splice(0)) go();
    expect(await later).toBe(200);
    await api.close();
  });

  it("more presses in a minute than anyone makes: 429 for that person alone, and the database is not asked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const policy = admissionPolicyFromValue(ADMISSION_POLICY_REGISTER_ROW.value, ADMISSION_POLICY_REGISTER_ROW.sourceRef);
    const { limit } = policy.publicVotes;
    const { api, press, cancel } = apiWith({ outcome: "CANCELLED", questionKept: true }, new AdmissionLimiter(policy));
    const codes: number[] = [];
    for (let at = 0; at <= limit; at += 1) codes.push((await press()).statusCode);
    expect([codes.filter((code) => code === 200).length, codes.at(-1)]).toEqual([limit, 429]);
    expect(cancel).toHaveBeenCalledTimes(limit);
    expect((await press(OTHER)).statusCode).toBe(404);
    await api.close();
  });

  it("through the typed client: both answers as data, a 404 as the error it is", async () => {
    for (const [outcome, expected] of [[{ outcome: "CANCELLED", questionKept: true }, { kind: "CANCELLED", questionKept: true }],
      [{ outcome: "STARTED", questionKept: false }, { kind: "NOT_WAITING" }], [{ outcome: "NOT_FOUND", questionKept: false }, { kind: "FAILED" }]] as const) {
      const { api, press } = apiWith(outcome);
      const client = createContractClient(TEST_APP_ORIGIN, (async (_url: unknown, init: RequestInit) => {
        const response = await press(OWNER, RUN, JSON.parse(String(init.body)));
        return new Response(response.body, { status: response.statusCode, headers: { "content-type": "application/json" } });
      }) as unknown as typeof fetch);
      expect(await cancelWaiting(RUN, client)).toEqual(expected);
      if (outcome.outcome === "NOT_FOUND") await expect(client.cancelRun(RUN)).rejects.toBeInstanceOf(ContractHttpError);
      await api.close();
    }
  });
});

describe("the account's list", () => {
  const row = (run_ref: string, state: string, terminal_reason: string | null) => ({ run_ref, question_line: "Would a night ferry pay?", state, terminal_reason, created_at_sequence: 1 });
  it("leaves out what the person took back, and nothing else that did not finish; the total is as it was", async () => {
    const rows = [row(RUN, "FAILED", TAKEN_BACK), row("55555555-5555-4555-8555-555555555555", "FAILED", "RUN_SETUP_FAILED:PLAN_CHANGED"), row("66666666-6666-4666-8666-666666666666", "WAITING", null)];
    const api = buildApi({ application: { readAnswerIndex: async () => ({ items: [], open_runs: rows, limit: 20, offset: 0, total: 3 }) } as unknown as AskApplication,
    sessions: testSessionApplication([OWNER]), allowedOrigin: TEST_APP_ORIGIN });
    const response = await api.inject({ method: "GET", url: "/v1/answers?limit=20&offset=0", headers: testSessionHeaders(OWNER, false) });
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json<{ open_runs: Array<{ run_ref: string }>; total: number }>();
    expect(body.open_runs.map((each) => each.run_ref)).toEqual([rows[1]!.run_ref, rows[2]!.run_ref]);
    expect(body.total).toBe(3);
    await api.close();
  });
});

describe("what the pages say of it", () => {
  it("the approved sentences, in English and Romanian", () => {
    const words = (catalog: Record<string, string>) => ["v4.wait.cancel", takenBackKey(false, true), takenBackKey(false), takenBackKey(true)].map((key) => catalog[key]);
    expect(words(en)).toEqual(["Cancel", "Cancelled. Your question is kept under \"Not started yet\".", "Cancelled. Your debate did not start.", "Cancelled. Your dig did not start."]);
    expect(words(ro)).toEqual(["Anulați", "Anulat. Întrebarea este păstrată la „Încă nepornite”.", "Anulat. Dezbaterea dumneavoastră nu a pornit.", "Anulat. Aprofundarea dumneavoastră nu a pornit."]);
  });

  it("no answer to the press: its own line, never the one about stopping a publication", () => {
    for (const catalog of [en, ro] as Record<string, string>[]) {
      expect(catalog["v4.wait.cancelFailed"]).toBe(catalog["v4.debate.loadFailedBody"]);
      expect(catalog["v4.wait.cancelFailed"]).not.toBe(catalog["v4.makePublic.stopFailed"]);
    }
  });

  it("never a failure's sentence, wherever a reason is said", () => {
    expect([takenBack(TAKEN_BACK), takenBack("RUN_SETUP_FAILED:PLAN_CHANGED"), takenBack(null)]).toEqual([true, false, false]);
    expect(digFailureMessage(TAKEN_BACK, en)).toBe(en["v4.undo.cancelled"]);
    expect(digFailureMessage(TAKEN_BACK, en, true, true)).toBe(en["v4.undo.cancelled"]);
    expect(ownFailureSentence(TAKEN_BACK, en)).toBe(en["v4.start.undo.done"]);
    expect(ownFailureSentence("RUN_SETUP_FAILED:PLAN_CHANGED", en)).toBeNull();
  });

  it("the public page's card of the dig says it was taken back, and any other stop as before", async () => {
    const reads = (terminal_reason: string) => ({ readRun: async () => ({ state: "FAILED", terminal_reason }) as unknown as RunProjection, readRunAnswer: async () => { throw new Error("unused"); } });
    expect(await readPublicDigProgress(RUN, "Before.", reads(TAKEN_BACK) as never)).toEqual({ kind: "TAKEN_BACK" });
    expect(await readPublicDigProgress(RUN, "Before.", reads("RUN_SETUP_FAILED:DISPATCH") as never)).toEqual({ kind: "FAILED" });
  });
});
