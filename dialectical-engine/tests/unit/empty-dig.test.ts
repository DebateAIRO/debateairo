// tests/unit/empty-dig.test.ts: a dig in which its person received nothing gives back what it took (apps/runner/src/empty-dig.ts), on
// made-up facts: what counts as nothing, that a fact not known gives nothing back, and what one pass looks at.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_DIG_SWEEP_DEFAULTS, digKeyOf, giveBackEmptyDig, startEmptyDigSweep, sweepEmptyDigs, type EmptyDigPorts
} from "../../apps/runner/src/empty-dig.js";

const RUN = "00000000-0000-4000-8000-00000000000a";
const NOW = new Date("2026-12-24T12:00:00.000Z");

function facts(over: Partial<EmptyDigPorts> = {}) {
  const waived: (readonly [string, readonly string[]])[] = [];
  const logged: [string, Record<string, unknown>][] = [];
  const ports: EmptyDigPorts = {
    list: async () => [{ runId: RUN, lastAt: "2026-12-24T11:00:00.000000Z" }], isDig: async () => true, ended: async () => true,
    pathStates: async () => ["FAILED", "FAILED"], textStands: async () => false, chargedAttempts: async () => ["a1", "a2", "a2"],
    waive: async (runId, ids) => { waived.push([runId, ids]); return ids.length; }, log: (event, detail) => { logged.push([event, detail]); }, ...over };
  return { ports, waived, logged };
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("one dig", () => {
  it("ended, every stored path FAILED, no text and no main answer of it: every charged attempt goes back, each once", async () => {
    const { ports, waived } = facts();
    expect(await giveBackEmptyDig(ports, RUN)).toBe("GIVEN_BACK");
    expect(waived).toEqual([[RUN, ["a1", "a2"]]]);
  });

  it("more than a thousand attempts go back in batches the database takes", async () => {
    const { ports, waived } = facts({ chargedAttempts: async () => Array.from({ length: 2_001 }, (_, at) => `a${String(at)}`) });
    expect(await giveBackEmptyDig(ports, RUN)).toBe("GIVEN_BACK");
    expect(waived.map(([, ids]) => ids.length)).toEqual([1_000, 1_000, 1]);
  });

  it.each<readonly [string, Partial<EmptyDigPorts>, string]>([
    ["no dig", { isDig: async () => false }, "NOT_ENDED"], ["not ended", { ended: async () => false }, "NOT_ENDED"],
    ["one path answered", { pathStates: async () => ["FAILED", "READY_WITH_RESERVATION"] }, "RECEIVED"],
    ["no path stored", { pathStates: async () => [] }, "RECEIVED"], ["a text of it stands", { textStands: async () => true }, "RECEIVED"]
  ])("%s: nothing is given back", async (_name, over, outcome) => {
    const { ports, waived } = facts(over);
    expect(await giveBackEmptyDig(ports, RUN)).toBe(outcome);
    expect(waived).toEqual([]);
  });

  it("a read that fails, or a text nobody can tell of, gives nothing back at that pass, and says so with a code", async () => {
    const lost = async (): Promise<never> => { throw Object.assign(new Error("private words"), { code: "57P01" }); };
    for (const name of ["isDig", "ended", "pathStates", "textStands", "chargedAttempts"] as const) {
      const { ports, waived, logged } = facts({ [name]: lost });
      expect(await giveBackEmptyDig(ports, RUN), name).toBe("FAILED");
      expect([waived, logged], name).toEqual([[], [["EMPTY_DIG_UNREAD", { runId: RUN, code: "57P01" }]]]);
    }
    const { ports, waived, logged } = facts({ textStands: async () => null });
    expect(await giveBackEmptyDig(ports, RUN)).toBe("FAILED");
    expect([waived, logged]).toEqual([[], [["EMPTY_DIG_UNREAD", { runId: RUN, code: "TEXT_NOT_KNOWN" }]]]);
  });

  it("a give-back that cannot be written is a team alarm with ids and codes only", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { ports } = facts({ waive: async () => { throw Object.assign(new Error("private words"), { code: "40001" }); } });
    expect(await giveBackEmptyDig(ports, RUN)).toBe("FAILED");
    const lines = warned.mock.calls.map(([line]) => String(line));
    expect(lines.map((line) => JSON.parse(line) as object)).toEqual([expect.objectContaining({ alarm: "CALL_WAIVER_NOT_WRITTEN", code: "40001", runId: RUN, attempts: 2 })]);
    expect(lines.join("")).not.toContain("private words");
  });
});

describe("a pass", () => {
  it("asks for digs argued in the last three days, quiet for twenty minutes, two hundred at most; a list it cannot read gives nothing back", async () => {
    const list = vi.fn<EmptyDigPorts["list"]>(async () => []);
    const { ports, logged } = facts({ list });
    expect(await sweepEmptyDigs({ ...ports, now: () => NOW })).toBe(0);
    expect(list.mock.calls).toEqual([[new Date("2026-12-21T12:00:00.000Z"), new Date("2026-12-24T11:40:00.000Z"), 200, []]]);
    expect(EMPTY_DIG_SWEEP_DEFAULTS.everyMs).toBe(5 * 60_000);
    list.mockRejectedValueOnce(new Error("lost"));
    expect(await sweepEmptyDigs({ ...ports, now: () => NOW })).toBe(0);
    expect(logged).toEqual([["EMPTY_DIG_SWEEP_UNREAD", { code: "UNTYPED" }]]);
  });

  it("remembers a dig it decided by its last call, not one that has not ended or could not be read; a dig past the three days is forgotten", async () => {
    const at = (name: string) => ({ runId: name, lastAt: "2026-12-24T11:00:00.000000Z" });
    const looked = new Map<string, number>([["old@2026-12-20T00:00:00.000000Z", Date.parse("2026-12-20T00:00:00Z")]]);
    const list = vi.fn<EmptyDigPorts["list"]>(async () => ["empty", "answered", "running", "unread"].map(at));
    const { ports, waived } = facts({ list, ended: async (run) => run !== "running", textStands: async (run) => run === "unread" ? null : run === "answered" });
    expect(await sweepEmptyDigs({ ...ports, now: () => NOW }, looked)).toBe(1);
    expect(waived.map(([run]) => run)).toEqual(["empty"]);
    expect([...looked.keys()]).toEqual([digKeyOf(at("empty")), digKeyOf(at("answered"))]);
    await sweepEmptyDigs({ ...ports, now: () => NOW }, looked);
    expect(list.mock.calls[1]![3]).toEqual([digKeyOf(at("empty")), digKeyOf(at("answered"))]);
  });

  it("each dig is mapped to its settings as in the other sweeps; one that cannot be is looked at all the same", async () => {
    const mapRun = vi.fn(async () => { throw new Error("unmapped"); });
    const { ports, waived } = facts();
    expect(await sweepEmptyDigs({ ...ports, mapRun, now: () => NOW })).toBe(1);
    expect(mapRun).toHaveBeenCalledWith(RUN);
    expect(waived).toHaveLength(1);
  });

  it("one pass at a time, at the start and every five minutes; none while this release retires, and none once stopped", async () => {
    vi.useFakeTimers();
    let paused = false;
    const list = vi.fn<EmptyDigPorts["list"]>(async () => []);
    const sweep = startEmptyDigSweep({ ...facts({ list }).ports, paused: () => paused });
    await sweep.idle();
    expect(list).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(list).toHaveBeenCalledTimes(2);
    paused = true;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(list).toHaveBeenCalledTimes(2);
    paused = false;
    sweep.stop();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(list).toHaveBeenCalledTimes(2);
  });
});
