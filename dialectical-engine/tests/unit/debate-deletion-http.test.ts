// tests/unit/debate-deletion-http.test.ts
// A person's Delete over HTTP (0295): what each press answers, how far it is, that the debate is found by no route from the press on and
// stands in no list, a kept question's Delete with its Undo, and the site's own pass over what is due.
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import {
  debateDeletionPass, withoutLeavingDebates, type DebateDeletionApplication, type DebateDeletionPressed
} from "../../apps/api/src/debate-deletion.js";
import { createSavedQuestionService, type SavedQuestionDeletions } from "../../apps/api/src/saved-questions/service.js";
import { MemorySavedQuestionKeyStore, generateDek } from "../../packages/crypto/src/index.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders, type TestHttpIdentity } from "../support/httpSession.js";
import { FakeSavedQuestionStore, MemoryUserDekStore, newStartStepKey, savedDocOf, savedScopeOf, savedSigner } from "../support/saved-questions.js";

const ANA = testHttpIdentity("debate-deletion-ana");
const GONE = "11111111-1111-4111-8111-111111111111", STAYS = "22222222-2222-4222-8222-222222222222";
const GONE_ANSWER = "33333333-3333-4333-8333-333333333333", STAYS_ANSWER = "44444444-4444-4444-8444-444444444444";
const GRANT = "g".repeat(43);

const deletions = (over: Partial<DebateDeletionApplication> = {}): DebateDeletionApplication => ({
  press: async () => "CLEANED", read: async () => null, isLeaving: async (runId) => runId === GONE, isAnswerLeaving: async (id) => id === GONE_ANSWER,
  leavingRuns: async () => [GONE], ...over });
/** Every method that is called is written down; the reads answer a debate, its answer and a list of both. */
function fakeApplication() {
  const called: string[] = [];
  const row = (run_ref: string) => ({ run_ref });
  const known: Readonly<Record<string, (...args: never[]) => unknown>> = {
    resolveRunRef: async (runId: string) => runId, readRun: async (runId: string) => row(runId), readRunAnswer: async (runId: string) => row(runId),
    readAnswer: async (answerId: string) => row(answerId === GONE_ANSWER ? GONE : STAYS), eventMark: async () => ({ mark: "1", finished: false }),
    readAnswerIndex: async () => ({ items: [row(GONE), row(STAYS)], open_runs: [row(GONE)], limit: 50, offset: 0, total: 3 })
  };
  const application = new Proxy({}, { get: (_target, name) => typeof name !== "string" || name === "then" ? undefined : known[name] === undefined
    ? async () => { called.push(name); return null; } : (...args: never[]) => { called.push(name); return known[name]!(...args); } }) as unknown as AskApplication;
  return { application, called };
}
function harness(over: Partial<DebateDeletionApplication> = {}, more: Readonly<Record<string, unknown>> = {}) {
  const { application, called } = fakeApplication();
  const api = buildApi({ application, sessions: testSessionApplication([ANA]), allowedOrigin: TEST_APP_ORIGIN, debateDeletion: deletions(over), ...more } as never);
  const send = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown, who: TestHttpIdentity | null = ANA) => api.inject({ method, url,
    headers: who === null ? {} : testSessionHeaders(who, method !== "GET"), ...(payload === undefined ? {} : { payload: payload as never }) });
  return { api, send, called };
}
afterEach(() => { vi.restoreAllMocks(); });

describe("the press", () => {
  it.each<[DebateDeletionPressed, number, unknown]>([
    ["CLEANED", 200, { status: "CLEANED" }], ["PENDING", 202, { status: "PENDING" }], ["NOT_FOUND", 404, { error: "NOT_FOUND" }],
    ["PUBLISHED", 409, { error: "DEBATE_MUST_BE_PRIVATE" }], ["LEGACY_RESIDUAL", 409, { error: "LEGACY_CONTENT_RETAINED" }],
    ["NOT_KEPT", 503, { error: "DELETE_NOT_KEPT" }]
  ])("%s answers %i", async (outcome, status, body) => {
    const press = vi.fn(async () => outcome);
    const { send } = harness({ press });
    const response = await send("DELETE", `/v1/debates/${STAYS}`, { step_up_grant: GRANT });
    expect([response.statusCode, response.json()]).toEqual([status, expect.objectContaining(body as object)]);
    expect(press).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ runId: STAYS, grantToken: GRANT }));
  });
  it("a dig alone keeps its refusals", async () => {
    for (const outcome of ["DIG_NOT_DELETABLE", "DIG_RULE_UNREAD"] as const) {
      const { send } = harness({ press: async () => outcome });
      expect((await send("DELETE", `/v1/debates/${STAYS}`, { step_up_grant: GRANT })).statusCode, outcome).toBeGreaterThanOrEqual(409);
    }
  });
});

describe("how far it is", () => {
  it("said to its owner, and the same nothing for a debate nobody asked to delete", async () => {
    const asked_at = "2026-12-23T10:00:00.000Z";
    const { send } = harness({ read: async ({ runId }) => runId === GONE ? { state: "MARKED", asked_at } : null });
    const said = await send("GET", `/v1/debates/${GONE}/deletion`);
    expect([said.statusCode, said.json(), said.headers["cache-control"]]).toEqual([200, { state: "MARKED", asked_at }, "no-store"]);
    expect((await send("GET", `/v1/debates/${STAYS}/deletion`)).statusCode).toBe(404);
    expect((await send("GET", "/v1/debates/not-an-id/deletion")).statusCode).toBe(404);
    expect((await send("GET", `/v1/debates/${GONE}/deletion`, undefined, null)).statusCode).toBe(401);
  });
});

describe("from the press on", () => {
  it("no route of the debate, of its answer or of a dig on it reads, charges or starts anything", async () => {
    const cancel = vi.fn(async () => ({ outcome: "CANCELLED" as const, questionKept: true }));
    const { send, called } = harness({}, { waitingRunCancel: { cancel } });
    const asked: readonly (readonly ["GET" | "POST", string, string, unknown?])[] = [
      ["GET", `/v1/runs/${GONE}`, "RUN_NOT_FOUND"], ["GET", `/v1/runs/${GONE}/events`, "RUN_NOT_FOUND"], ["GET", `/v1/runs/${GONE}/answer`, "ANSWER_NOT_SERVED"],
      ["POST", `/v1/runs/${GONE}/continue`, "RUN_NOT_FOUND", {}], ["POST", `/v1/runs/${GONE}/report`, "RUN_NOT_FOUND", {}],
      ["POST", `/v1/runs/${GONE}/cancel`, "RUN_NOT_FOUND", {}],
      ["POST", `/v1/runs/${GONE}/dig-check`, "RUN_NOT_FOUND", {}], ["GET", `/v1/runs/${GONE}/investigation`, "RUN_NOT_FOUND"],
      ["GET", `/v1/answers/${GONE_ANSWER}`, "ANSWER_NOT_FOUND"], ["GET", `/v1/answers/${GONE_ANSWER}/inspection`, "INSPECTION_NOT_FOUND"],
      ["GET", `/v1/answers/${GONE_ANSWER}/story`, "STORY_NOT_FOUND"], ["GET", `/v1/answers/${GONE_ANSWER}/map`, "MAP_VIEW_NOT_FOUND"],
      ["POST", `/v1/answers/${GONE_ANSWER}/investigations/gap`, "INVESTIGATION_GAP_NOT_FOUND", {}],
      ["POST", "/v1/asks", "RUN_NOT_FOUND", { parent: { parent_run_id: GONE } }], ["POST", "/v1/asks/dig-brief", "RUN_NOT_FOUND", { parent_run_id: GONE }],
      ["POST", "/v1/asks/paths/combine", "RUN_NOT_FOUND", { context: { kind: "DIG", parent_run_id: GONE } }]
    ];
    for (const [method, url, error, payload] of asked) {
      const response = await send(method, url, payload);
      expect([response.statusCode, response.json<{ error: string }>().error], url).toEqual([404, error]);
    }
    expect(called.filter((name) => name !== "resolveRunRef")).toEqual([]);
    // Cancel would give the question of a deleted debate back; another waiting debate's is asked.
    expect(cancel).not.toHaveBeenCalled();
    expect((await send("POST", `/v1/runs/${STAYS}/cancel`, {})).statusCode).toBe(200);
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("Make public says to its owner that the debate was deleted", async () => {
    // The route itself: `granted` is whether the confirmation is this person's for this debate.
    const publish = async (read: DebateDeletionApplication["read"], granted = false) => {
      const publications = { preflightGrant: async () => granted, auditPreflightDenial: async () => undefined };
      const synthesisAnswerAccess = { ownerOf: async () => ANA.authenticated.ownerRef, stateOf: async () => "REMOVED", removalNoticeExists: async () => true };
      const response = await harness({ read }, { publications, synthesisAnswerAccess }).send("POST", `/v1/runs/${GONE}/publish`, { step_up_grant: GRANT, warning_acknowledged: true });
      return [response.statusCode, response.json<{ error: string }>().error];
    };
    expect(await publish(async () => ({ state: "MARKED", asked_at: "2026-12-23T10:00:00.000Z" }))).toEqual([409, "DEBATE_DELETED"]);
    // Somebody else's debate is one that is not there.
    expect(await publish(async () => null)).toEqual([404, "RUN_NOT_FOUND"]);
    // One our own check deleted, which its owner never asked to delete, still says that.
    expect(await publish(async () => null, true)).toEqual([410, "DEBATE_REMOVED_BY_CHECK"]);
  });
  it("another debate's routes go on to their handlers", async () => {
    const { send, called } = harness();
    await send("GET", `/v1/runs/${STAYS}`);
    expect(called.length).toBeGreaterThan(0);
  });
  it("a route's own reads and the person's list have it no more, and the rest of the application is as it was", async () => {
    const { application, called } = fakeApplication();
    const seen = withoutLeavingDebates(application, deletions());
    const session = {} as never, ownership = { ownerRef: ANA.authenticated.ownerRef } as never;
    expect(await seen.readRun(GONE, session, ownership)).toBeNull();
    expect(await seen.readRunAnswer(GONE, session, ownership)).toBeNull();
    expect(await seen.readAnswer(GONE_ANSWER, session, undefined, ownership)).toBeNull();
    expect(await seen.eventMark!(GONE, session, ownership)).toBeNull();
    expect([await seen.readRun(STAYS, session, ownership), await seen.readAnswer(STAYS_ANSWER, session, undefined, ownership)]).toEqual([{ run_ref: STAYS }, { run_ref: STAYS }]);
    const list = await seen.readAnswerIndex(session, 50, 0, ownership);
    expect([list.items, list.open_runs]).toEqual([[{ run_ref: STAYS }], []]);
    await seen.readDeployment(session);
    expect(called).toContain("readDeployment");
  });
});

describe("a question kept for later", () => {
  const KEY = newStartStepKey();
  const person = { ownerRef: ANA.authenticated.ownerRef, userId: ANA.authenticated.userId };
  async function kept() {
    const leaving = new Set<string>();
    const store = new FakeSavedQuestionStore();
    const users = new MemoryUserDekStore();
    await users.store(person.userId, generateDek());
    const port: SavedQuestionDeletions = { ask: vi.fn(async (_owner: string, id: string) => { leaving.add(id); return "ASKED" as const; }),
      keep: async (_owner, id) => leaving.delete(id) ? "KEPT" : "GONE", leaving: async () => [...leaving] };
    const service = createSavedQuestionService({ store, keys: new MemorySavedQuestionKeyStore(users), key: KEY, report: () => undefined, deletions: port });
    const gate = { consentGiven: async () => true, teamAdmits: true, bindingOf: async () => ({ ownerScope: savedScopeOf(person), planKey: "premium" }) } as never;
    const { id, revision } = await service.create(person, { doc: savedDocOf(savedSigner(KEY, person)) }, gate);
    return { service, store, gate, id, revision, port };
  }
  it("Delete keeps the ask and hides the question; nothing is destroyed yet, Undo brings it back whole", async () => {
    const { service, store, gate, id, revision, port } = await kept();
    await service.removeSoon(person, id);
    expect(port.ask).toHaveBeenCalledExactlyOnceWith(person.ownerRef, id, 7_000);
    expect(store.rows.has(id)).toBe(true);
    expect((await service.list(person, gate)).questions).toEqual([]);
    expect(await service.read(person, id, gate)).toBeNull();
    await expect(service.save(person, id, { doc: savedDocOf(savedSigner(KEY, person)), revision }, gate)).rejects.toMatchObject({ code: "SAVED_QUESTION_GONE" });
    expect(await service.keep(person, id)).toBe(true);
    expect((await service.list(person, gate)).questions).toHaveLength(1);
    expect(await service.read(person, id, gate)).toMatchObject({ id });
    await service.remove(person, id);
    expect(store.rows.has(id)).toBe(false);
  });
  it("over HTTP: 204 for both, 404 for an Undo that came too late", async () => {
    const removeSoon = vi.fn(async () => undefined), keep = vi.fn(async (_caller: unknown, id: string) => id === STAYS);
    const { send } = harness({}, { savedQuestions: { removeSoon, keep } });
    expect((await send("DELETE", `/v1/account/saved-questions/${STAYS}`)).statusCode).toBe(204);
    expect(removeSoon).toHaveBeenCalledExactlyOnceWith(person, STAYS);
    expect((await send("POST", `/v1/account/saved-questions/${STAYS}/keep`, {})).statusCode).toBe(204);
    expect((await send("POST", `/v1/account/saved-questions/${GONE}/keep`, {})).statusCode).toBe(404);
  });
});

describe("the site's own pass", () => {
  it("does each part on its own, removes the kept questions of accounts that are still there, and says once in ten minutes that one is late", async () => {
    const lines: string[] = [], removed: unknown[] = [];
    const retire = vi.fn(async () => { throw new Error("busy"); });
    let now = 0;
    const pass = debateDeletionPass({
      coordinator: { sweep: vi.fn(async () => { throw new Error("down"); }) },
      passes: { takeQuestions: async () => [{ savedQuestionId: "a", ownerRef: "left" }, { savedQuestionId: "b", ownerRef: "bad" }, { savedQuestionId: "c", ownerRef: "ana" }], overdue: async () => 2, retire },
      accountOf: async (owner) => owner === "left" ? null : `user-${owner}`,
      removeQuestion: async (caller, id) => { if (caller.ownerRef === "bad") throw new Error("key store"); removed.push([caller, id]); },
      source: () => ({ ip: null, userAgent: null, requestId: null }) as never, log: (line) => { lines.push(line); }, clock: () => now
    });
    await pass();
    expect(removed).toEqual([[{ ownerRef: "ana", userId: "user-ana" }, "c"]]);
    expect(lines).toEqual(["[DEBATE_DELETION_PENDING]", "[SAVED_QUESTION_DELETION_PENDING]", "[DEBATE_DELETION_NOTES_PENDING]", "[DEBATE_DELETION_NOT_FINISHED] count=2"]);
    expect(retire.mock.calls).toEqual([[500]]);
    now = 30_000;
    await pass();
    expect(retire).toHaveBeenCalledTimes(1);
    now = 120_000;
    await pass();
    now = 700_000;
    await pass();
    expect(lines.filter((line) => line.includes("NOT_FINISHED"))).toHaveLength(2);
    expect(retire).toHaveBeenCalledTimes(3);
  });
});
