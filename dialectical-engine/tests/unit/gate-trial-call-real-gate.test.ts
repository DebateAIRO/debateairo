/**
 * A spending gate that shut because its company could not be reached opens itself again, end to end: the REAL gate program's own server
 * (tests/support/served_gate_worker.py) on a real socket, the app's own ports, and a stand-in company that is down, slow, answers errors, or
 * is back. The waits between trials are shortened in the worker; the rhythm itself is preview_budget_authority_trial_call_test.py's.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPreviewBudgetRpcPort, createPreviewGateStateRpcPort, PreviewGateUnavailable, PreviewGateUnsent, previewTurnedAwayOf,
  PreviewUnbilledRefusal, PreviewVendorRefusedUnbilled,
  type PreviewGateSettings, type PreviewGateState } from "@debateai/providers";
import { ordinaryCall, SERVED_GATE_SCOPE, servedGate, standInCompany, type ServedGate } from "../support/served-gate.js";

let company: Awaited<ReturnType<typeof standInCompany>>;
let gate: ServedGate;
let calls = 0;
const config = () => ({ budget_socket: gate.socket, scope_id: SERVED_GATE_SCOPE });
const state = (): Promise<PreviewGateState> => createPreviewGateStateRpcPort(config(), {}, { details: true }).state();
const call = () => createPreviewBudgetRpcPort(config() as unknown as PreviewGateSettings).execute(ordinaryCall(`op-${String(calls += 1)}`));
const refused = (): Promise<unknown> => call().then(() => { throw new Error("answered"); }, (error: unknown) => error);

/** Reads the state until it says so, for at most `ms`; the last reading either way. */
async function until(says: (now: PreviewGateState) => boolean, ms = 15_000): Promise<PreviewGateState> {
  const end = Date.now() + ms;
  for (;;) {
    const now = await state();
    if (says(now) || Date.now() > end) return now;
    await new Promise((done) => setTimeout(done, 100));
  }
}
/** Four calls that never arrive; the gate's own is the fifth. */
async function shut(): Promise<void> {
  for (let at = 0; at < 4; at += 1) expect(await refused()).toBeInstanceOf(PreviewGateUnsent);
  expect((await until((now) => now.state === "halted")).reason).toBe("provider_unreachable");
}

beforeEach(async () => { company = await standInCompany(); gate = servedGate(company.port); await gate.start(); }, 60_000);
afterEach(async () => { await gate.close(); await company.stop(); }, 60_000);

describe("callers that all read the same count and send together while the company is out of reach", () => {
  it("never shut the gate: 2, 5 and 20 of them, round after round; what is held back reads as a busy gate", async () => {
    await gate.close();
    gate = servedGate(company.port, 3_600);
    await gate.start();
    const plain = createPreviewGateStateRpcPort(config());
    for (const callers of [2, 5, 20, 20, 5, 2]) {
      const counts = await Promise.all(Array.from({ length: callers }, async () => (await plain.state()).counts.unsent_streak));
      expect(new Set(counts).size).toBe(1);
      for (const error of await Promise.all(Array.from({ length: callers }, refused))) {
        expect(error).toBeInstanceOf(PreviewUnbilledRefusal);
        expect(error instanceof PreviewGateUnsent ? undefined : previewTurnedAwayOf(error)).toBeOneOf([undefined, "company_not_reached", "all_places_taken"]);
      }
      await new Promise((done) => setTimeout(done, 1_100)); // The gate answers its state from a reading up to a second old.
    }
    const held = await refused();
    expect(held).toMatchObject({ code: "PROVIDER_CALL_FAILED" });
    expect([held instanceof PreviewVendorRefusedUnbilled, previewTurnedAwayOf(held)]).toEqual([false, "company_not_reached"]);
    expect(await state()).toMatchObject({ state: "active", haltsTotal: 0, counts: { unsent_streak: 4 }, trials: { holdingBack: true, today: 0 } });
  }, 120_000);
});

describe("a gate that counts failures and stays open", () => {
  it("asks its company itself, keeps the count while it is away, and clears it once it answers; also over a restart", async () => {
    await gate.close();
    gate = servedGate(company.port, 3_600, undefined, undefined, 0.5);
    await gate.start();
    expect(await state()).toMatchObject({ trials: { clearsFrom: 1, nextAt: null, lastFailedAt: null, lastAnsweredAt: null } });
    for (let at = 0; at < 2; at += 1) expect(await refused()).toBeInstanceOf(PreviewGateUnsent);
    const away = await until((now) => now.trials?.lastResult === "not_reached");
    expect(away).toMatchObject({ state: "active", counts: { unsent_streak: 2 }, trials: { waiting: false, holdingBack: false, nextAt: expect.any(String), lastFailedAt: expect.any(String), lastAnsweredAt: null } });
    await gate.crash();
    await gate.start();
    const plain = await createPreviewGateStateRpcPort(config()).state();
    expect([plain.state, plain.counts.unsent_streak, "trials" in plain]).toEqual(["active", 2, false]);
    expect((await state()).trials!.lastFailedAt).toBe(away.trials!.lastFailedAt);
    await company.is("back");
    const clear = await until((now) => now.counts.unsent_streak === 0);
    expect(clear).toMatchObject({ state: "active", haltsTotal: 0, counts: { today_posts: 0, unsent_streak: 0 }, trials: { nextAt: null, lastFailedAt: null, lastAnsweredAt: expect.any(String) } });
    const asked = company.received.length;
    await new Promise((done) => setTimeout(done, 1_500));
    expect(company.received).toHaveLength(asked); // Nothing is counted any more, so nothing is asked.
  }, 60_000);
});

describe("a gate whose day's limit is reached", () => {
  it("says since when it refuses and how much ended calls used, to a reader that asks; the plain reader reads it as before", async () => {
    await gate.close();
    gate = servedGate(company.port, undefined, undefined, 2);
    await gate.start();
    await company.is("back");
    await call();
    expect(await until((now) => now.endedShare === 5_000)).toMatchObject({ endedShare: 5_000, limitRefusals: { today: 0, since: null, why: null } });
    await call();
    const error = await refused();
    expect([(error as { code?: string }).code, previewTurnedAwayOf(error)]).toEqual(["DAILY_COST_ENVELOPE_REACHED", "day_calls_used"]);
    const now = await until((one) => one.endedShare === 10_000);
    expect(now.limitRefusals).toEqual({ today: 1, since: now.limitRefusals!.lastAt, lastAt: expect.any(String), why: "DAY_CALLS", withoutRunning: true });
    const plain = await createPreviewGateStateRpcPort(config()).state();
    expect([plain.state, "limitRefusals" in plain, "endedShare" in plain]).toEqual(["active", false, false]);
  }, 60_000);
});

describe("a gate whose company could not be reached", () => {
  it("tries by itself, stays shut through a slow company and one that answers errors, and opens when it answers", async () => {
    await shut();
    const turned = await refused();
    expect(turned).toBeInstanceOf(PreviewGateUnavailable);
    expect(previewTurnedAwayOf(turned)).toBe("gate_shut");
    const down = await until((now) => now.trials?.lastResult === "not_reached");
    expect(down).toMatchObject({ state: "halted", reason: "provider_unreachable", trials: { waiting: true, lastResult: "not_reached" } });
    expect(down.turnedAway?.reasons).toMatchObject([{ why: "gate_shut", count: 1 }]);
    await company.is("slow");
    expect(await until((now) => now.trials?.lastResult === "charge_unknown")).toMatchObject({ state: "halted", trials: { waiting: true, lastResult: "charge_unknown" } });
    await company.is("broken");
    const before = company.received.length;
    await until(() => company.received.length > before);
    expect((await state()).state).toBe("halted");
    await company.is("back");
    const open = await until((now) => now.state === "active");
    expect(open).toMatchObject({ state: "active", reason: null, trials: { holdingBack: false, waiting: false, nextAt: null, reopened: [{ haltedAt: down.haltedAt }] },
      reopen: { usedToday: 0 } });
    expect(open.haltsTotal).toBe(1);
    // The trials are in no count the page reads, and every one carried the fixed text alone.
    expect(open.counts).toMatchObject({ today_posts: 0, today_booked_max: 0, today_refused_or_lost: 0, unsent_streak: 0, in_flight: 0 });
    expect(new Set(company.received.flatMap((one) => one.messages.map((message) => message.content)))).toEqual(new Set(["Reply exactly: OK"]));
    expect((await call()).status).toBe(200);
  }, 90_000);

  it("outlives a crash with its trial out: one trial at a time, and it still opens itself", async () => {
    await shut();
    await company.is("slow");
    await until(() => company.received.length > 0);
    expect(company.received.length).toBe(1);
    await gate.crash();
    await gate.start();
    const back = await state();
    expect(back).toMatchObject({ state: "halted", trials: { asked: expect.any(Number) } });
    expect(back.counts.today_refused_or_lost).toBe(0);
    await company.is("back");
    expect((await until((now) => now.state === "active")).state).toBe("active");
  }, 90_000);

  it("answers a reader that asks nothing new exactly as before", async () => {
    await shut();
    const plain = await createPreviewGateStateRpcPort(config()).state();
    expect(plain.state).toBe("halted");
    expect(plain).not.toHaveProperty("trials");
    expect(plain).not.toHaveProperty("turnedAway");
  }, 60_000);
});
