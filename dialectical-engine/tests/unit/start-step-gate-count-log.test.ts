/** The line in the log when a gate comes to the count at which it gets no call any more, and when it leaves it (start-step/gate-count-log.ts). */
import { describe, expect, it, vi } from "vitest";
import { GATE_COUNT_LIMIT, createGateCountLog, type GateCountLine } from "../../apps/api/src/start-step/gate-count-log.js";
import { createPersonGates } from "../../apps/api/src/start-step/person-gates.js";

const AT = "2026-12-24T09:00:00.000Z";
function watched() {
  const lines: GateCountLine[] = [];
  const log = createGateCountLog((line) => { lines.push(line); }, () => new Date(AT));
  const gate = (provider: string) => {
    const now = { provider, state: "active", count: 0 };
    return { now, port: { places: async () => 10, state: vi.fn(async () => ({ provider: now.provider, state: now.state, windowOpen: true,
      counts: { unsent_streak: now.count, in_flight: 0 } }) as never) } };
  };
  return { lines, log, gate };
}

describe("a gate at the count at which it gets no call any more", () => {
  it("that count is the one at which the guard lets nothing through", async () => {
    const { log, gate } = watched();
    const one = gate("anthropic");
    one.now.count = GATE_COUNT_LIMIT;
    const call = vi.fn(async () => "sent");
    await expect(createPersonGates(log.over({ anthropic: one.port })).send("anthropic", call)).rejects.toThrow();
    expect([GATE_COUNT_LIMIT, call.mock.calls.length]).toEqual([4, 0]);
  });

  it("one line when it is first seen there and one when it has left, however often and by whichever road it is read", async () => {
    const { lines, log, gate } = watched();
    const [one, other] = [gate("anthropic"), gate("deepinfra")];
    const roads = [log.over({ anthropic: one.port, deepinfra: other.port }), log.over({ anthropic: one.port })];
    const read = async (): Promise<void> => { for (const road of roads) { await road.anthropic!.state(); await road.deepinfra?.state(); } };
    for (const count of [0, 3, 4, 4, 4, 0, 0, 4]) { one.now.count = count; await read(); }
    const line = (outcome: string, count: number) => ({ event: "api.gate_count", outcome, gate: "anthropic", state: "active", count, at: AT });
    expect(lines).toEqual([line("AT_ITS_LIMIT", 4), line("LEFT_ITS_LIMIT", 0), line("AT_ITS_LIMIT", 4)]);
  });

  it("a gate that stopped has left it, which the line says; another gate's answer and a reading that failed say nothing", async () => {
    const { lines, log, gate } = watched();
    const one = gate("anthropic");
    const { state } = log.over({ anthropic: one.port }).anthropic!;
    one.now.count = 4;
    await state();
    one.port.state.mockRejectedValueOnce(new Error("no answer"));
    await expect(state()).rejects.toThrow("no answer");
    Object.assign(one.now, { provider: "deepinfra", count: 0 });
    await state();
    expect(lines).toHaveLength(1);
    Object.assign(one.now, { provider: "anthropic", state: "halted", count: 5 });
    await state();
    expect(lines.slice(1)).toEqual([{ event: "api.gate_count", outcome: "LEFT_ITS_LIMIT", gate: "anthropic", state: "halted", count: 5, at: AT }]);
  });

  it("hands every reading on as it is, with everything else the port has", async () => {
    const { log, gate } = watched();
    const one = gate("anthropic");
    const over = log.over({ anthropic: one.port }).anthropic!;
    expect(await over.state()).toMatchObject({ provider: "anthropic", counts: { unsent_streak: 0 } });
    expect(await over.places()).toBe(10);
  });
});
