// tests/unit/preview-gate-state-port.test.ts
// The app's port to a gate's `/state` and `/reopen` (the Owner's Gates tab), against the gate doubles over real Unix sockets:
// the state is read strictly and kept byte for byte where a re-open names it; a re-open sends exactly the halt it means and
// reads back the gate's new state; the gate's REOPEN_* code comes back as a typed refusal; every other failure (no answer in
// time, the opaque stop, a shape that is not the gate's) is PREVIEW_GATE_UNREACHABLE; and nothing is sent twice. Made-up data.
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createPreviewGateStateRpcPort, parsePreviewGateState, PREVIEW_GATE_UNREACHABLE, PreviewGateReopenRefusal } from "@debateai/providers";
import { startPreviewGateStubs, stubGateState, type GateProvider, type PreviewGateStubs } from "../support/preview-gate-stubs.js";

const SCOPE = "made-up-scope";
const HALTED_AT = "2026-12-06T09:14:03.123456+00:00";
const halted = (provider: string, changes: Readonly<Record<string, unknown>> = {}) => stubGateState(provider, {
  state: "halted", reason: "provider_unreachable", halted_at: HALTED_AT, window_open: false,
  counts: { ...(stubGateState(provider).counts as object), today_posts: 12, unsent_streak: 5 },
  halts: [{ reason: "provider_unreachable", at: HALTED_AT }, { reason: "operator_stop", at: "2026-12-01T07:00:00+00:00", entry_id: "made-up-entry" }], halts_total: 7,
  halt_entry: { model: "made-up/model", http_status: 503 },
  reopen: { offered: true, allowed_now: true, refusal: null, used_today: 1, day_limit: 3 }, ...changes
});

let open: PreviewGateStubs | null = null;
afterEach(async () => { await open?.close(); open = null; });
async function stubs(input: Omit<Parameters<typeof startPreviewGateStubs>[0], "storyDefaultShape"> = {}): Promise<PreviewGateStubs> {
  open = await startPreviewGateStubs({ storyDefaultShape: "made-up-shape", ...input });
  return open;
}
const port = (gates: PreviewGateStubs, provider: GateProvider, timeouts: Readonly<{ stateMs?: number; reopenMs?: number }> = {}) =>
  createPreviewGateStateRpcPort({ budget_socket: gates.sockets[provider], scope_id: SCOPE }, timeouts);

/** A gate on a real socket that answers each `/state` by what it was asked. */
async function askedGate(answer: (body: Readonly<Record<string, unknown>>) => Readonly<{ status: number; body: unknown }>) {
  const folder = await mkdtemp(join(tmpdir(), "pgs-"));
  const asked: unknown[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      asked.push(body);
      const said = answer(body);
      response.writeHead(said.status, { "content-type": "application/json" });
      response.end(JSON.stringify(said.body));
    });
  });
  const socket = join(folder, "g.sock");
  await new Promise<void>((done) => server.listen(socket, done));
  return { asked, state: () => createPreviewGateStateRpcPort({ budget_socket: socket, scope_id: SCOPE }, {}, { details: true }).state(),
    close: async () => { await new Promise<void>((done) => server.close(() => done())); await rm(folder, { recursive: true, force: true }); } };
}

describe("a gate's own trial calls and the calls it turned away", () => {
  const trials = { holding_back: false, waiting: true, next_at: "2026-12-06T09:16:03+00:00", asked: 1, last_at: HALTED_AT, last_result: "not_reached", today: 1,
    reopened: [{ at: "2026-12-05T09:16:03+00:00", halted_at: "2026-12-05T09:14:03+00:00" }] };
  const turned = { since: "2026-12-06T00:00:01+00:00", reasons: [{ why: "gate_shut", count: 3, last_at: HALTED_AT }, { why: "a_newer_word", count: 1, last_at: HALTED_AT }] };
  const limit = { today: 12, since: "2026-12-06T07:42:07+00:00", last_at: HALTED_AT, why: "DAY_BUDGET", without_running: true };
  const none = { today: 0, since: null, last_at: null, why: null, without_running: null };
  const rest = { limit_refusals: limit, ended_share: 9730 };

  it("are asked for, read strictly, and a word this release does not know is left out", async () => {
    const gate = await askedGate(() => ({ status: 200, body: { ...halted("anthropic"), trials, turned_away: turned, ...rest } }));
    try {
      const state = await gate.state();
      expect(gate.asked).toEqual([{ scope_id: SCOPE, details: true }]);
      expect(state.trials).toEqual({ holdingBack: false, waiting: true, nextAt: trials.next_at, asked: 1, lastAt: HALTED_AT, lastResult: "not_reached", today: 1,
        reopened: [{ at: "2026-12-05T09:16:03+00:00", haltedAt: "2026-12-05T09:14:03+00:00" }] });
      expect(state.turnedAway).toEqual({ since: turned.since, reasons: [{ why: "gate_shut", count: 3, lastAt: HALTED_AT }] });
      expect(state.limitRefusals).toEqual({ today: 12, since: limit.since, lastAt: HALTED_AT, why: "DAY_BUDGET", withoutRunning: true });
      expect(state.endedShare).toBe(9730);
    } finally { await gate.close(); }
    for (const broken of [{ trials: { ...trials, amount_usd: "1" }, turned_away: turned }, { trials: { ...trials, waiting: false }, turned_away: turned },
      { trials: { ...trials, last_result: "else" }, turned_away: turned }, { trials, turned_away: null }, { trials },
      ...[{ ...limit, why: "ELSE" }, { ...limit, today: 0 }, { ...limit, why: null }, { ...none, today: 1 }, { ...limit, amount_usd: "1" }, null]
        .map((limit_refusals) => ({ trials, turned_away: turned, limit_refusals })),
      ...[-1, 10_001, 0.5, "9730", null].map((ended_share) => ({ trials, turned_away: turned, ended_share }))]) {
      expect(parsePreviewGateState({ ...halted("anthropic"), ...rest, ...broken }, true)).toBeUndefined();
    }
    expect(parsePreviewGateState({ ...halted("anthropic"), trials, turned_away: turned, limit_refusals: none, ended_share: 0 }, true)?.limitRefusals)
      .toEqual({ today: 0, since: null, lastAt: null, why: null, withoutRunning: null });
    // Not asked for: a reader of the plain answer takes none of them, which is why the gate sends them only to a request that asks.
    for (const one of [{ trials }, { turned_away: turned }, { limit_refusals: limit }, { ended_share: 1 }]) {
      expect(parsePreviewGateState({ ...halted("anthropic"), ...one })).toBeUndefined();
    }
  });

  it("a gate that clears its counts by itself says so in three members more, all or none", () => {
    const read = (changes: Readonly<Record<string, unknown>>) =>
      parsePreviewGateState({ ...halted("anthropic"), trials: { ...trials, ...changes }, turned_away: turned, ...rest }, true)?.trials;
    const more = { clears_from: 1, last_failed_at: HALTED_AT, last_answered_at: null };
    expect(read(more)).toMatchObject({ clearsFrom: 1, lastFailedAt: HALTED_AT, lastAnsweredAt: null });
    expect(read({ ...more, waiting: false })).toMatchObject({ waiting: false, nextAt: trials.next_at });
    expect(Object.keys(read({})!)).not.toContain("clearsFrom");
    for (const broken of [{ clears_from: 1 }, { ...more, clears_from: 0 }, { ...more, last_failed_at: "yesterday" }, { last_answered_at: null },
      { ...more, next_at: null }, { ...more, amount_usd: "1" }]) expect(read(broken)).toBeUndefined();
  });

  it("are absent from a gate that does not know the question: it is asked once more the old way", async () => {
    const gate = await askedGate((body) => "details" in body ? { status: 409, body: { error: "PREVIEW_TEST_AUTHORITY_STOPPED" } }
      : { status: 200, body: halted("anthropic") });
    try {
      const state = await gate.state();
      expect(state.state).toBe("halted");
      expect(["trials", "turnedAway", "limitRefusals", "endedShare"].filter((name) => name in state)).toEqual([]);
      expect(gate.asked).toEqual([{ scope_id: SCOPE, details: true }, { scope_id: SCOPE }]);
    } finally { await gate.close(); }
  });

  it("are not asked again after any other failure", async () => {
    const gate = await askedGate(() => ({ status: 200, body: { nothing: true } }));
    try {
      await expect(gate.state()).rejects.toMatchObject({ code: PREVIEW_GATE_UNREACHABLE });
      expect(gate.asked).toHaveLength(1);
    } finally { await gate.close(); }
  });
});

describe("a gate's state", () => {
  it("is read from /state with exactly the scope, and kept as the gate wrote it", async () => {
    const gates = await stubs({ gateStates: { anthropic: halted("anthropic") } });
    const state = await port(gates, "anthropic").state();
    expect(gates.gateRequests).toEqual([{ provider: "anthropic", path: "/state", body: { scope_id: SCOPE } }]);
    expect(state).toMatchObject({ provider: "anthropic", state: "halted", reason: "provider_unreachable", haltedAt: HALTED_AT, windowOpen: false,
      haltsTotal: 7, reopen: { offered: true, allowedNow: true, refusal: null, usedToday: 1, dayLimit: 3 } });
    expect(state.counts.today_posts).toBe(12);
    expect(state.counts.unsent_streak).toBe(5);
    // A past halt may name its call or not; a fact of the halt's call the gate leaves out is null.
    expect(state.halts).toEqual([{ reason: "provider_unreachable", at: HALTED_AT, entryId: null },
      { reason: "operator_stop", at: "2026-12-01T07:00:00+00:00", entryId: "made-up-entry" }]);
    expect(state.haltEntry).toEqual({ model: "made-up/model", entryState: null, entryReason: null, httpStatus: 503, invalidReason: null, elapsedSeconds: null, reservedAt: null });
  });

  it("refuses any answer that is not the gate's shape", () => {
    const good = halted("nanogpt");
    expect(parsePreviewGateState(good)).toBeDefined();
    // An empty entry id names no entry; it never spoils the answer.
    expect(parsePreviewGateState({ ...good, halts: [{ reason: "operator_stop", at: HALTED_AT, entry_id: "" }], halts_total: 1 })?.halts)
      .toEqual([{ reason: "operator_stop", at: HALTED_AT, entryId: null }]);
    const broken: Readonly<Record<string, unknown>>[] = [
      { ...good, extra: 1 },
      Object.fromEntries(Object.entries(good).filter(([key]) => key !== "server_command")),
      { ...good, state: "stopped" },
      { ...good, reason: null },
      { ...good, halted_at: "yesterday" },
      { ...good, counts: { ...(good.counts as object), amount_usd: 1 } },
      { ...good, counts: { ...(good.counts as object), today_posts: -1 } },
      { ...good, reopen: { ...(good.reopen as object), refusal: "REOPEN_SOMETHING_ELSE", allowed_now: false } },
      { ...good, reopen: { ...(good.reopen as object), refusal: "REOPEN_NOT_HALTED" } },
      { ...good, halt_entry: { model: "made-up/model", amount_usd: "0.1" } },
      { ...good, halts: [{ reason: "Provider Down", at: HALTED_AT }] },
      { ...good, halts: [{ reason: "operator_stop", at: HALTED_AT, entry_id: 7 }] },
      { ...good, halts_total: 1 },
      { ...good, enabled_models: ["a", "a"] }
    ];
    for (const answer of broken) expect(parsePreviewGateState(answer), JSON.stringify(answer).slice(0, 120)).toBeUndefined();
  });

  it("a gate that does not answer in time, answers the opaque stop, or another shape, is unreachable", async () => {
    const gates = await stubs({ silentGates: ["deepinfra"], gateStates: { anthropic: { error: "PREVIEW_TEST_AUTHORITY_STOPPED" } } });
    const started = Date.now();
    await expect(port(gates, "deepinfra", { stateMs: 200 }).state()).rejects.toMatchObject({ code: PREVIEW_GATE_UNREACHABLE });
    expect(Date.now() - started).toBeLessThan(5_000);
    await expect(port(gates, "anthropic").state()).rejects.toMatchObject({ code: PREVIEW_GATE_UNREACHABLE });
    await expect(createPreviewGateStateRpcPort({ budget_socket: "/nonexistent/made-up.sock", scope_id: SCOPE }).state())
      .rejects.toMatchObject({ code: PREVIEW_GATE_UNREACHABLE });
  });
});

describe("a re-open", () => {
  it("sends exactly the halt it means, once, and answers the gate's new state", async () => {
    const gates = await stubs({ gateStates: { anthropic: halted("anthropic") } });
    const state = await port(gates, "anthropic").reopen({ haltedAt: HALTED_AT, reason: "provider_unreachable" });
    expect(gates.gateRequests).toEqual([{ provider: "anthropic", path: "/reopen", body: { scope_id: SCOPE, halted_at: HALTED_AT, reason: "provider_unreachable" } }]);
    expect(state).toMatchObject({ state: "active", reason: null, reopen: { usedToday: 2, allowedNow: false, refusal: "REOPEN_NOT_HALTED" } });
    expect(state.reopens[0]).toEqual({ at: expect.any(String), reason: "provider_unreachable" });
  });

  it("brings the gate's REOPEN_* code back as a typed refusal, and a halt the page did not see is refused by the gate", async () => {
    const gates = await stubs({ gateStates: { anthropic: halted("anthropic") }, reopenRefusals: { deepinfra: "REOPEN_DAY_LIMIT_REACHED" } });
    const refused = await port(gates, "deepinfra").reopen({ haltedAt: HALTED_AT, reason: "provider_unreachable" }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(PreviewGateReopenRefusal);
    expect(refused).toMatchObject({ refusal: "REOPEN_DAY_LIMIT_REACHED", code: "REOPEN_DAY_LIMIT_REACHED" });
    await expect(port(gates, "anthropic").reopen({ haltedAt: "2026-12-06T09:00:00+00:00", reason: "provider_unreachable" }))
      .rejects.toMatchObject({ refusal: "REOPEN_HALT_CHANGED" });
  });

  it("a refusal the gate does not name, or no answer, is unreachable and is never sent again", async () => {
    const gates = await stubs({ silentGates: ["anthropic"], reopenRefusals: { deepinfra: "PREVIEW_TEST_AUTHORITY_STOPPED" } });
    await expect(port(gates, "deepinfra").reopen({ haltedAt: HALTED_AT, reason: "operator_stop" })).rejects.toMatchObject({ code: PREVIEW_GATE_UNREACHABLE });
    const silent = await port(gates, "anthropic", { reopenMs: 200 }).reopen({ haltedAt: HALTED_AT, reason: "operator_stop" }).catch((error: unknown) => error);
    expect(silent).not.toBeInstanceOf(PreviewGateReopenRefusal);
    expect(silent).toMatchObject({ code: PREVIEW_GATE_UNREACHABLE });
    expect(gates.gateRequests.filter((request) => request.path === "/reopen").map((request) => request.provider)).toEqual(["deepinfra", "anthropic"]);
  });
});
