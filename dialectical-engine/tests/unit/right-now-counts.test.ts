import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RightNowPageSchema, type GateName } from "@debateai/contract";
import type { RightNowCallsRow, RightNowCounts, RightNowFacts, RightNowMeasured, RightNowPreviousGate } from "@debateai/db";
import type { PreviewGateRemaining, PreviewGateState } from "@debateai/providers";
import { apiOperationalErrorDiagnostic as diagnosticOf } from "../../apps/api/src/index.js";
import { MailDeliveryError } from "../../apps/api/src/mail-channel.js";
import { limitForecastOf, rightNowChangesOf, rightNowPageOf } from "../../apps/api/src/right-now.js";
import { RightNowWriter, checkWhyOf, gateOfEveryRef, gateRowsOf, gateStatusOf, rightNowGateReadsOf, rightNowLineUpOf, usedShareOf, type RightNowGateReads,
  type RightNowRefusal, type RightNowWriterOptions } from "../../apps/api/src/right-now-writer.js";
import { AFTERNOON_GATES, FULL, MODEL_OF, NEXT_MIDNIGHT, ROSTER, SEARCH, SLOW, WELL, afternoonFacts, afternoonGates, at } from "../support/rightNowAfternoon.js";

const NOW = at("14:10");
const lineUp = rightNowLineUpOf(afternoonGates(() => NOW), { free: ROSTER, premium: ROSTER });
const state = (more: Record<string, unknown> = {}): PreviewGateState => ({ provider: WELL, state: "active", reason: null, windowOpen: true, today: "2026-12-16", enabledModels: [MODEL_OF[WELL]!],
  counts: { today_posts: 0, max_paid_posts_per_day: 1000, today_unbilled_releases: 0, in_flight: 0 }, reopen: { allowedNow: false }, ...more }) as unknown as PreviewGateState;
const remaining = (more: Partial<PreviewGateRemaining> = {}): PreviewGateRemaining => ({ state: "active", windowOpen: true, remainingNanoUsd: 500n, remainingCalls: 900, largestReservationNanoUsd: 10n,
  enabledModels: [], dailyPotNanoUsd: 1000n, ...more }) as PreviewGateRemaining;
const calls = (minutesAgo: number, answered: number, timed_out = 0, refused = 0, failed = 0): RightNowCallsRow =>
  ({ minute: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(), gate: WELL, answered, timed_out, refused, failed });
const previous = (more: Partial<RightNowPreviousGate> = {}): RightNowPreviousGate => ({ gate: WELL, day: "2026-12-16", status: "ANSWERING", status_since: at("10:00").toISOString(), seen_at: at("14:09").toISOString(),
  at_limit: false, tight_minutes: 0, calls_today: 0, usual_seconds: 14, models: [], ...more });
const status = (more: Partial<Parameters<typeof gateStatusOf>[0]> = {}) =>
  gateStatusOf({ gate: WELL, minute: NOW.getTime(), answer: { state: state(), remaining: remaining() }, atLimit: false, previous: previous(), calls: [], check: undefined, ...more });

describe("the gate behind an AI's reference", () => {
  it("is named for every AI this site asks; one it never asks has none, so our own refusal is not shown as its company's failure", () => {
    const gates = gateOfEveryRef();
    expect([gates["preview:deepseek-v4-1-flash-1017"], gates["preview:claude-haiku-5-5"], gates["preview:gpt-6-luna-openai"]]).toEqual(["deepinfra", "anthropic", "openai"]);
    for (const ref of ["preview:qwen-3-8-flash", "preview:gpt-6-luna-nanogpt"]) expect(Object.hasOwn(gates, ref), ref).toBe(false);
  });
});

describe("the share of a gate's day", () => {
  const open = { full: false, short: false, settledShort: false };
  const running = (in_flight: number) => state({ counts: { today_posts: 0, max_paid_posts_per_day: 1000, today_unbilled_releases: 0, in_flight } });
  it("is the larger of the budget's and the calls' share, cut to a hundredth of a percent, and full only where nothing is left", () => {
    expect(usedShareOf(state(), remaining())).toEqual({ held: 5000, settled: 5000, ...open, settledNanoUsd: 500n });
    expect(usedShareOf(state(), remaining({ remainingCalls: 199 }))).toMatchObject({ held: 8010, settled: 8010, ...open });
    expect(usedShareOf(state(), remaining({ remainingCalls: 0 }))).toMatchObject({ held: 10_000, settled: 10_000, full: true });
    expect(usedShareOf(state(), remaining({ remainingNanoUsd: 0n }))).toMatchObject({ held: 10_000, settled: 10_000, full: true });
    // What is left is less than the largest call may hold: that one is refused, a smaller one still answered.
    expect(usedShareOf(state(), remaining({ remainingNanoUsd: 9n }))).toMatchObject({ held: 9910, settled: 9910, full: false, short: true, settledShort: true });
    expect(usedShareOf(state(), remaining({ remainingNanoUsd: 10n }))).toMatchObject(open);
    expect(usedShareOf(state(), remaining({ remainingNanoUsd: 2000n, remainingCalls: 1000 }))).toMatchObject({ held: 0, settled: 0, ...open });
  });
  it("of the web search, whose calls all hold the same, is full as soon as one does not fit", () => {
    expect(usedShareOf(state({ provider: SEARCH }), remaining({ remainingNanoUsd: 9n }))).toMatchObject({ held: 10_000, settled: 10_000, full: true });
  });
  it("is settled only without the calls still running, each at the most a call may hold", () => {
    expect(usedShareOf(running(3), remaining({ remainingNanoUsd: 150n }))).toMatchObject({ held: 8500, settled: 8200 });
    expect(usedShareOf(running(3), remaining({ remainingNanoUsd: 150n, largestFinalWriterReservationNanoUsd: 100n } as never))).toMatchObject({ held: 8500, settled: 5500 });
    // A call that still runs may yet be given back whole.
    expect(usedShareOf(running(3), remaining({ remainingNanoUsd: 990n, remainingCalls: 100 }))).toMatchObject({ held: 9000, settled: 8970 });
  });
  it("is never full by what is still running: not by money, not by the number of calls, not of the web search", () => {
    for (const nothing of [{ remainingNanoUsd: 0n }, { remainingCalls: 0 }]) {
      expect(usedShareOf(running(1), remaining(nothing))).toMatchObject({ held: 9999, full: false, short: true });
    }
    expect(usedShareOf({ ...running(1), provider: SEARCH } as never, remaining({ remainingNanoUsd: 9n }))).toMatchObject({ full: false, short: true });
  });
  it("keeps the most that was known of the ended calls, and never more than what the gate counts", () => {
    expect(usedShareOf(running(3), remaining({ remainingNanoUsd: 150n }), 840n)).toMatchObject({ settled: 8400, settledNanoUsd: 840n });
    expect(usedShareOf(running(3), remaining({ remainingNanoUsd: 150n }), 700n)).toMatchObject({ settled: 8200, settledNanoUsd: 820n });
    expect(usedShareOf(running(3), remaining({ remainingNanoUsd: 150n }), 900n)).toMatchObject({ settled: 8500, settledNanoUsd: 850n });
    // A raised limit makes the same amount a smaller share.
    expect(usedShareOf(running(3), remaining({ remainingNanoUsd: 1150n, dailyPotNanoUsd: 2000n }), 840n)).toMatchObject({ settled: 4200 });
  });
});

describe("how a company stands", () => {
  it("what the gate says comes first", () => {
    const good = [calls(1, 50)];
    expect(status({ answer: null, calls: good }).status).toBe("GATE_SILENT");
    expect(status({ answer: { state: state(), remaining: null }, calls: good }).status).toBe("GATE_SILENT");
    expect(status({ answer: { state: state({ state: "halted" }), remaining: null }, calls: good }).status).toBe("GATE_STOPPED");
    expect(status({ answer: { state: state({ windowOpen: false }), remaining: remaining() }, calls: good }).status).toBe("GATE_CLOSED");
    expect(status({ answer: { state: state({ state: "initialized" }), remaining: null }, calls: good }).status).toBe("GATE_CLOSED");
    expect(status({ atLimit: true, calls: good }).status).toBe("AT_LIMIT");
  });
  it("stops answering below half of the last five minutes' calls, named by the most frequent failure", () => {
    expect(status({ calls: [calls(1, 5, 5)] }).status).toBe("ANSWERING");
    expect(status({ calls: [calls(1, 4, 5)] }).status).toBe("TOO_SLOW");
    expect(status({ calls: [calls(1, 1, 1, 5)] }).status).toBe("BUSY");
    expect(status({ calls: [calls(1, 1, 1, 1, 5)] }).status).toBe("FAILING");
    // Four calls are too few to tell, in five minutes and in fifteen.
    expect(status({ calls: [calls(1, 0, 4)] }).status).toBe("NO_CALLS");
    // The last five minutes had too few; the last fifteen tell.
    expect(status({ calls: [calls(1, 0, 4), calls(9, 0, 4)] }).status).toBe("TOO_SLOW");
    // What is older than five minutes does not speak against five that had enough.
    expect(status({ calls: [calls(1, 5), calls(9, 0, 50)] }).status).toBe("ANSWERING");
  });
  it("answers again only from 70% on, so it does not flicker around one line", () => {
    const slow = previous({ status: "TOO_SLOW" });
    expect(status({ previous: slow, calls: [calls(1, 6, 4)] }).status).toBe("TOO_SLOW");
    expect(status({ previous: slow, calls: [calls(1, 7, 3)] }).status).toBe("ANSWERING");
  });
  it("without calls, a check of the last fifteen minutes decides, and a known trouble stands for half an hour", () => {
    const check = (clock: string, answered: boolean, code: string | null = null) => ({ at: at(clock).toISOString(), answered, code });
    expect(status({ check: check("14:09", true) }).status).toBe("ANSWERING");
    expect(status({ check: check("14:09", false, "PROVIDER_PROBE_TIMED_OUT") }).status).toBe("TOO_SLOW");
    expect(status({ check: check("14:09", false, "PROVIDER_PROBE_HTTP_429") }).status).toBe("BUSY");
    expect(status({ check: check("14:09", false, "PROVIDER_PROBE_NOT_ANSWERED") }).status).toBe("FAILING");
    // A gate that did not take the check says nothing about the company.
    expect(status({ check: check("14:09", false, "PROVIDER_PROBE_GATE_UNAVAILABLE") }).status).toBe("NO_CALLS");
    expect(status({ check: check("13:54", true) }).status).toBe("NO_CALLS");
    expect(status({ previous: previous({ status: "TOO_SLOW", seen_at: at("13:41").toISOString() }) })).toEqual({ status: "TOO_SLOW", seenAt: at("13:41").getTime() });
    expect(status({ previous: previous({ status: "TOO_SLOW", seen_at: at("13:40").toISOString() }) }).status).toBe("NO_CALLS");
    expect(status().status).toBe("NO_CALLS");
  });
  it("calls and checks from before a gate had room again say nothing about the company now", () => {
    expect(status({ previous: previous({ status: "AT_LIMIT" }), calls: [calls(1, 0, 0, 0, 20)] }).status).toBe("NO_CALLS");
    const again = previous({ status: "NO_CALLS", status_since: at("14:08").toISOString() });
    expect(status({ previous: again, calls: [calls(3, 0, 0, 0, 20)] }).status).toBe("NO_CALLS");
    expect(status({ previous: again, calls: [calls(3, 0, 0, 0, 20), calls(1, 6)] }).status).toBe("ANSWERING");
  });
  it("reads a check's code", () => {
    expect(["PROVIDER_PROBE_TIMED_OUT", "PROVIDER_PROBE_HTTP_529", "PROVIDER_PROBE_UNBILLED_REFUSAL", "PROVIDER_PROBE_GATE_REFUSED", "PROVIDER_PROBE_HTTP_500", null].map(checkWhyOf))
      .toEqual(["TOO_SLOW", "BUSY", "BUSY", "GATE", "FAILED", "FAILED"]);
  });
});

const measured = (more: Partial<RightNowMeasured> = {}): RightNowMeasured => ({ waiting: [], running: 0, calls: [], complete_from: at("14:00").toISOString(), seconds: [], checks: [], previous: null, ...more });
/** The gate's row at 14:10 with `used` of 1,000 used, a largest call of `largest`, `running` calls and what the call record says. */
const rowsOf = (used: number, before: RightNowPreviousGate | undefined, { today = "2026-12-16", running = 0, posts = 0, largest = 5n, minute = NOW, settled, refusals, ...more }: { today?: string; running?: number; posts?: number; largest?: bigint; minute?: Date; settled?: Map<string, Readonly<{ day: string; nanoUsd: bigint }>>; refusals?: Map<string, RightNowRefusal> } & Partial<RightNowMeasured> = {}) => gateRowsOf({ minute, gates: [WELL], usual: new Map(), ...(settled === undefined ? {} : { settled }), ...(refusals === undefined ? {} : { refusals }),
  answers: new Map([[WELL, { state: state({ today, counts: { today_posts: posts, max_paid_posts_per_day: 1000, today_unbilled_releases: 0, in_flight: running } }), remaining: remaining({ remainingNanoUsd: BigInt(1000 - used), largestReservationNanoUsd: largest }) }]]),
  measured: measured({ ...more, previous: before === undefined ? null : { minute: new Date(minute.getTime() - 60_000).toISOString(), release_key: "r", release_since: null, gates: [before] } }) })[0]!;
describe("a gate's row of a minute", () => {
  const check = (clock: string, code = "PROVIDER_PROBE_GATE_REFUSED") => ({ checks: [{ gate: WELL, at: at(clock).toISOString(), answered: false, code }] });
  const answered = { calls: [calls(1, 20)] }, atIt = previous({ status: "AT_LIMIT", at_limit: true });
  it("is at its limit where the calls that ended leave nothing, and has room again when something is left or a new day began", () => {
    expect(rowsOf(1000, previous(), answered)).toMatchObject({ status: "AT_LIMIT", used_share: 10_000, held_share: 10_000, at_limit: true, near_limit: false });
    expect(rowsOf(940, atIt)).toMatchObject({ status: "NO_CALLS", used_share: 9400, at_limit: false, status_since: NOW.toISOString() });
    expect(rowsOf(997, atIt).at_limit).toBe(false);
  });
  it("a failed call never makes it at its limit, however fast it failed and however little room there is", () => {
    // A day nearly used up, and twenty calls that failed: the company fails, and the gate is nearly at its limit.
    expect(rowsOf(997, previous({ tight_minutes: 3 }), { calls: [calls(1, 0, 0, 0, 20)] })).toMatchObject({ status: "FAILING", used_share: 9970, at_limit: false, near_limit: true });
    // Large calls running and a quarter of the day used: nearly at its limit after three such minutes, with a quarter used.
    expect(rowsOf(970, previous({ tight_minutes: 2 }), { running: 18, largest: 40n, calls: [calls(1, 8, 0, 0, 1)] })).toMatchObject({ status: "ANSWERING", used_share: 2500, held_share: 9700, at_limit: false, near_limit: true });
    expect(rowsOf(1000, previous({ tight_minutes: 2 }), { running: 18, largest: 40n })).toMatchObject({ used_share: 2800, held_share: 9999, at_limit: false, near_limit: true });
  });
  /** The gate's refusal of a check, seen for the third minute without a call since. */
  const seen = (clock: string) => ({ refusals: new Map([[WELL, { at: at(clock).toISOString(), calls: 0, since: at("14:08").getTime() }]]) });
  it("is at its limit too once the gate refused a check for it, while the ended calls leave no room for its largest call", () => {
    expect(rowsOf(997, previous(), { ...answered, ...check("14:00"), ...seen("14:00") })).toMatchObject({ status: "AT_LIMIT", used_share: 10_000, at_limit: true, near_limit: false });
    // Another cause, an older refusal, yesterday's one, room for every call, or room taken only by a running call: no limit.
    expect(rowsOf(997, previous(), { ...answered, ...check("14:00", "PROVIDER_PROBE_HTTP_500"), ...seen("14:00") }).at_limit).toBe(false);
    expect(rowsOf(997, previous(), { ...answered, ...check("13:50"), ...seen("13:50") }).at_limit).toBe(false);
    expect(rowsOf(997, previous({ at_limit: true }), { minute: at("00:01"), checks: [{ gate: WELL, at: new Date(at("00:00").getTime() - 60_000).toISOString(), answered: false, code: "PROVIDER_PROBE_GATE_REFUSED" }] }).at_limit).toBe(false);
    expect(rowsOf(900, previous(), { ...answered, ...check("14:00"), ...seen("14:00") })).toMatchObject({ status: "ANSWERING", at_limit: false, near_limit: false });
    expect(rowsOf(997, previous(), { ...answered, ...check("14:00"), ...seen("14:00"), running: 1 }).at_limit).toBe(false);
    // It stays so while nothing changes, and no longer once the gate took a call or a newer check says something else.
    expect(rowsOf(997, atIt, check("13:00")).at_limit).toBe(true);
    expect(rowsOf(997, { ...atIt, calls_today: 40 }, { ...check("14:00"), posts: 41 }).at_limit).toBe(false);
    expect(rowsOf(997, { ...atIt, calls_today: 40 }, { ...check("14:00"), posts: 40 }).at_limit).toBe(true);
    expect(rowsOf(997, atIt, { checks: [{ gate: WELL, at: at("14:05").toISOString(), answered: true, code: null }] }).at_limit).toBe(false);
  });
  describe("whose gate refused a check, minute by minute", () => {
    /** The minutes from 14:08 at 99.7% of the day used: how many calls the gate had taken by each, and the check it refused last. `restarted` forgets what the program knew before each of those minutes. */
    const minutesOfIt = (taken: readonly number[], refusedAt: (index: number) => string = () => "14:07", restarted: readonly number[] = []) => {
      const refusals = new Map<string, RightNowRefusal>();
      let before = previous();
      return taken.map((posts, index) => {
        if (restarted.includes(index)) refusals.clear();
        const row = rowsOf(997, before, { minute: new Date(at("14:08").getTime() + index * 60_000), posts, refusals, ...check(refusedAt(index)) });
        before = previous({ status: row.status, status_since: row.status_since, at_limit: row.at_limit, calls_today: row.calls_today, tight_minutes: row.tight_minutes });
        return row.at_limit ? "at" : row.near_limit ? "nearly" : "room";
      });
    };
    const twenty = (calls: (index: number) => number) => Array.from({ length: 20 }, (_, index) => calls(index));
    it("is at its limit from the third minute without a call, and no more once it took one, however quiet it is after", () => {
      expect(minutesOfIt([40, 40, 40, 40, 41, 41, 41, 41, 41, 41])).toEqual(["nearly", "nearly", "at", "at", ...Array<string>(6).fill("nearly")]);
    });
    it("does not come and go while the gate takes a call every other minute, whichever minute is the quiet one and however often a check is refused", () => {
      for (const taken of [twenty((index) => 40 + Math.floor(index / 2)), twenty((index) => 40 + Math.ceil(index / 2))])
        for (const refusedAt of [() => "14:07", (index: number) => `14:${String(7 + index - index % 5).padStart(2, "0")}`]) expect(minutesOfIt(taken, refusedAt)).toEqual(Array(20).fill("nearly"));
    });
    it("a refusal after a taken call counts anew, by its own three minutes", () => {
      expect(minutesOfIt([40, 41, 41, 41, 41, 41, 41], (index) => index < 3 ? "14:07" : "14:11")).toEqual(["nearly", "nearly", "nearly", "nearly", "nearly", "at", "at"]);
    });
    it("stays at its limit through a newer refusal and a restart, unless a call was taken in that very minute", () => {
      expect(minutesOfIt([40, 40, 40, 40, 40], (index) => index < 3 ? "14:07" : "14:11", [4])).toEqual(["nearly", "nearly", "at", "at", "at"]);
      expect(minutesOfIt([40, 40, 40, 41, 41, 41, 41], (index) => index < 3 ? "14:07" : "14:11")).toEqual(["nearly", "nearly", "at", ...Array<string>(4).fill("nearly")]);
      expect(minutesOfIt([40, 40, 40, 41, 41, 41], () => "14:07", [3])).toEqual(["nearly", "nearly", "at", "nearly", "nearly", "nearly"]);
    });
    it("measures the fifteen minutes from the newest refused check, not from the first one", () => {
      // Checks are refused from 14:00 on while running calls hold the room; at 14:20 those calls have ended and used it up.
      const at20 = (refusedAt: (index: number) => string) => {
        const refusals = new Map<string, RightNowRefusal>(), clockOf = (index: number) => `14:${String(index).padStart(2, "0")}`;
        return Array.from({ length: 21 }, (_, index) => rowsOf(index < 20 ? 900 : 997, previous(), { minute: at(clockOf(index)), posts: 40, refusals, ...check(refusedAt(index)) }).at_limit);
      };
      const until20 = Array<boolean>(20).fill(false);
      expect(at20((index) => `14:${String(index).padStart(2, "0")}`)).toEqual([...until20, true]);
      expect(at20((index) => `14:${String(Math.min(index, 4)).padStart(2, "0")}`)).toEqual([...until20, false]);
    });
    it.each([1, 2, 3, 5])("is at its limit from the third minute and stays so while a Start is refused every %i minutes", (every) => {
      expect(minutesOfIt(twenty(() => 40), (index) => `14:${String(7 + index - index % every).padStart(2, "0")}`)).toEqual(["nearly", "nearly", ...Array<string>(18).fill("at")]);
    });
    it("a check refused every minute does not hide it after a restart, before it was said and after", () => {
      expect(minutesOfIt(twenty(() => 40), (index) => `14:${String(7 + index).padStart(2, "0")}`, [1, 10])).toEqual(["nearly", "nearly", "nearly", ...Array<string>(17).fill("at")]);
    });
    it("a call the gate took and took back ends it once, and only a newer refusal can begin it again", () => {
      expect(minutesOfIt([40, 40, 40, 41, 40, 41, 40, 40, 40])).toEqual(["nearly", "nearly", "at", ...Array<string>(6).fill("nearly")]);
      expect(minutesOfIt([40, 40, 40, 41, 40, 40, 40, 40], (index) => index < 5 ? "14:07" : "14:12")).toEqual(["nearly", "nearly", "at", "nearly", "nearly", "nearly", "nearly", "at"]);
    });
    it("a call that ran when the refusal was first seen and was taken back does not cover the next one taken", () => {
      expect(minutesOfIt([41, 40, 40, 41, 41])).toEqual(["nearly", "nearly", "at", "nearly", "nearly"]);
    });
    it("a refusal of the day before does not shorten the three minutes of a new day", () => {
      const refusals = new Map<string, RightNowRefusal>([[WELL, { at: at("14:07").toISOString().replace("-16T", "-15T"), calls: 40, since: at("14:07").getTime() - 86_400_000 }]]);
      expect(rowsOf(997, previous(), { minute: at("14:08"), posts: 40, refusals, ...check("14:07") }).at_limit).toBe(false);
    });
    it("begins only within fifteen minutes of the refused check", () => {
      expect(minutesOfIt([40, 40, 40], () => "13:54")).toEqual(["nearly", "nearly", "nearly"]);
      expect(minutesOfIt([40, 40, 40], () => "13:55")).toEqual(["nearly", "nearly", "at"]);
    });
  });
  it("is nearly at its limit once its largest call has not fitted for three counted minutes in a row, and at once where the ended calls alone leave no room", () => {
    const minutes = (used: number, running: number, before: Partial<RightNowPreviousGate>, more = {}) => { const row = rowsOf(used, previous(before), { running, ...answered, ...more }); return [row.tight_minutes, row.near_limit]; };
    expect([minutes(995, 0, {}), minutes(996, 0, {}), minutes(996, 1, {})]).toEqual([[0, false], [3, true], [1, false]]);
    expect([1, 2, 3].map((tight_minutes) => minutes(996, 1, { tight_minutes }))).toEqual([[2, false], [3, true], [3, true]]);
    expect(minutes(900, 1, { tight_minutes: 3 })).toEqual([0, false]);
    // One very large call that does not fit is no reason to say so with half the day left.
    expect(minutes(500, 0, { tight_minutes: 3 }, { largest: 600n })).toEqual([0, false]);
    // A minute nobody counted in between, or another day, begins again.
    expect(minutes(996, 1, { tight_minutes: 2, day: "2026-12-15" })).toEqual([1, false]);
    const gap = gateRowsOf({ minute: NOW, gates: [WELL], usual: new Map(), measured: measured({ previous: { minute: at("14:08").toISOString(), release_key: "r", release_since: null, gates: [previous({ tight_minutes: 2 })] } }),
      answers: new Map([[WELL, { state: state({ counts: { today_posts: 0, max_paid_posts_per_day: 1000, today_unbilled_releases: 0, in_flight: 1 } }), remaining: remaining({ remainingNanoUsd: 4n }) }]]) })[0]!;
    expect(gap.tight_minutes).toBe(1);
  });
  it("remembers what the ended calls used from minute to minute of a day, and starts again with the next", () => {
    const settled = new Map<string, Readonly<{ day: string; nanoUsd: bigint }>>(), used = (amount: number, running: number, more = {}) => rowsOf(amount, previous(), { running, largest: 20n, settled, ...more }).used_share;
    expect([used(810, 0), used(840, 5), used(950, 5)]).toEqual([8100, 8100, 8500]);
    settled.set(WELL, { day: "2026-12-15", nanoUsd: 990n });
    expect(used(900, 5)).toBe(8000);
  });
  it("has no share in the first minute of a day, or while the gate is still, or already, in another day", () => {
    const none = { used_share: null, held_share: null, at_limit: false, near_limit: false, tight_minutes: 0 };
    expect(rowsOf(990, undefined, { minute: at("00:00") })).toMatchObject({ ...none, day: "2026-12-16" });
    expect(rowsOf(990, undefined, { minute: at("00:00"), today: "2026-12-15" })).toMatchObject({ ...none, day: "2026-12-16" });
    expect(rowsOf(990, undefined, { minute: at("00:01") })).toMatchObject({ used_share: 9900, day: "2026-12-16" });
    expect(rowsOf(990, undefined, { minute: at("00:01"), today: "2026-12-15" })).toMatchObject({ ...none, day: "2026-12-16" });
    expect(rowsOf(990, undefined, { today: "2026-12-17" })).toMatchObject(none);
  });
  it("keeps since when; a status with no minute before it has none, because nobody saw it begin", () => {
    expect(rowsOf(1000, previous()).status_since).toBe(NOW.toISOString());
    expect(rowsOf(1000, previous({ status: "AT_LIMIT", at_limit: true, status_since: at("13:42").toISOString() })).status_since).toBe(at("13:42").toISOString());
    expect(rowsOf(1000, undefined).status_since).toBeNull();
  });
  it("an AI's name the table would refuse is left out, never the minute", () => {
    const odd = gateRowsOf({ minute: NOW, gates: [WELL], usual: new Map(), measured: measured(),
      answers: new Map([[WELL, { state: state({ enabledModels: [MODEL_OF[WELL]!, "a name, with (signs)", "x".repeat(61)] }), remaining: remaining() }]]) })[0]!;
    expect(odd.models).toEqual([MODEL_OF[WELL]]);
  });
  it("holds no amount: only shares, counts, codes and moments", () => {
    const row = rowsOf(937, previous());
    expect(row.used_share).toBe(9370);
    expect(JSON.stringify(row)).not.toMatch(/nano|usd|pot|cost|price|\b63\b/iu);
  });
});

describe("the pace", () => {
  const pace = (used: number, before: number, clock = "13:10", more: Record<string, unknown> = {}) =>
    limitForecastOf({ usedShare: used, atLimit: false, hourAgo: { at: at(clock).toISOString(), used_share: before }, asOf: NOW.getTime(), resetsAt: NEXT_MIDNIGHT.getTime(), ...more });
  it("tells no pace from a share that fell, as after a raised limit, and lasts the day where it stood still", () => {
    expect([pace(4000, 8000), pace(4000, 4000)]).toEqual([{ kind: "UNKNOWN", at: null }, { kind: "LASTS_THE_DAY", at: null }]);
  });
  it("goes on in a straight line, to the nearest five minutes", () => {
    expect(pace(8000, 7000)).toEqual({ kind: "RUNS_OUT", at: at("16:10").toISOString() });
    expect(pace(8000, 7000, "13:40")).toEqual({ kind: "RUNS_OUT", at: at("15:10").toISOString() });
    expect(pace(5000, 4900)).toEqual({ kind: "LASTS_THE_DAY", at: null });
    expect(pace(5000, 5000)).toEqual({ kind: "LASTS_THE_DAY", at: null });
  });
  it("says nothing from less than ten minutes, or without a share, and nothing to come at the limit", () => {
    expect(pace(8000, 7000, "14:01").kind).toBe("UNKNOWN");
    expect(pace(8000, 7000, "14:00").kind).toBe("RUNS_OUT");
    expect(pace(8000, 7000, "13:10", { hourAgo: null }).kind).toBe("UNKNOWN");
    expect(pace(8000, 7000, "13:10", { usedShare: null }).kind).toBe("UNKNOWN");
    expect(pace(10_000, 7000, "13:10", { atLimit: true })).toEqual({ kind: "USED_UP", at: null });
  });
});

describe("whether debates can start", () => {
  const facts = afternoonFacts("14:10");
  const withStatus = (statuses: Partial<Record<GateName, string>>): RightNowFacts => ({ ...facts, gates: facts.gates.map((gate) => ({ ...gate, status: statuses[gate.gate as GateName] ?? "ANSWERING" })) });
  const verdict = (statuses: Partial<Record<GateName, string>>, plans = lineUp) => rightNowPageOf(withStatus(statuses), plans, NOW, NEXT_MIDNIGHT).verdict;
  it("with one maker left a person may start with it; with none nobody can; only just when one more failure would stop a plan, and the web search seats nobody", () => {
    expect(verdict({}).state).toBe("CAN_START");
    expect(verdict({ [SEARCH]: "GATE_STOPPED" }).state).toBe("CAN_START");
    expect(verdict({ [FULL]: "AT_LIMIT" }).state).toBe("ONLY_JUST");
    expect(verdict({ [FULL]: "AT_LIMIT", [SLOW]: "TOO_SLOW" }).state).toBe("ONE_COMPANY");
    expect(verdict({ [FULL]: "AT_LIMIT", [SLOW]: "TOO_SLOW", [WELL]: "GATE_SILENT" }).state).toBe("CANNOT_START");
    expect(verdict({ [FULL]: "NO_CALLS", [SLOW]: "TOO_SLOW" }).state).toBe("ONLY_JUST");
  });
  it("is said per plan, by the plan's own AIs", () => {
    const own = { ...lineUp, plans: [{ plan: "free", models: [MODEL_OF[FULL]!, MODEL_OF[SLOW]!] }, { plan: "premium", models: ROSTER }] } as const;
    const said = verdict({ [FULL]: "AT_LIMIT" }, own);
    expect([said.state, said.plans.map((plan) => [plan.can_start, plan.can_start_with_one])]).toEqual(["ONLY_JUST", [[false, true], [true, false]]]);
    const neither = verdict({ [FULL]: "AT_LIMIT", [SLOW]: "TOO_SLOW" }, own);
    expect([neither.state, neither.plans.map((plan) => [plan.can_start, plan.can_start_with_one])]).toEqual(["ONE_COMPANY", [[false, false], [false, true]]]);
    // Two companies answer, each for another plan: no plan has two, and each can start with its own.
    const apart = { ...lineUp, plans: [{ plan: "free", models: [MODEL_OF[FULL]!] }, { plan: "premium", models: [MODEL_OF[WELL]!] }] } as const;
    expect(verdict({ [SLOW]: "TOO_SLOW" }, apart).state).toBe("ONE_COMPANY");
  });
  it("an AI its gate no longer serves does not count as answering", () => {
    const answering = withStatus({});
    const gone = { ...answering, gates: answering.gates.map((gate) => gate.gate === SLOW ? { ...gate, models: [] } : gate) };
    expect(rightNowPageOf(gone, lineUp, NOW, NEXT_MIDNIGHT).verdict.state).toBe("ONLY_JUST");
  });
  it("is unknown from counts older than three minutes, and before the first count", () => {
    const later = (minutes: number) => rightNowPageOf(facts, lineUp, new Date(NOW.getTime() + minutes * 60_000), NEXT_MIDNIGHT);
    expect([later(3).stale, later(3).verdict.state]).toEqual([false, "ONE_COMPANY"]);
    expect([later(3.1).stale, later(3.1).verdict.state]).toEqual([true, "UNKNOWN"]);
    const none: RightNowFacts = { as_of: null, day: facts.day, day_start: facts.day_start, minute: null, waiting: [], line: [], line_changes: [], gates: [], gate_changes: [], calls: [], mails: [] };
    expect(rightNowPageOf(none, lineUp, NOW, NEXT_MIDNIGHT)).toMatchObject({ as_of: null, stale: true, running: null, companies: [], changes: [], actions: [], verdict: { state: "UNKNOWN" }, waiting: { trend: "EMPTY" } });
  });
});

describe("a gate that is kept but not used", () => {
  const facts = afternoonFacts("12:00"), now = at("12:00");
  const OLD: GateName = "nanogpt", kept: typeof lineUp = { ...lineUp, gates: [...lineUp.gates, OLD] };
  const withOld = (status: string, more: Partial<RightNowFacts> = {}): RightNowFacts => ({ ...facts, gates: [...facts.gates, { ...facts.gates[1]!, gate: OLD, status, models: [], days_at_limit: 3 }], ...more });
  const page = (value: RightNowFacts, plans = kept) => rightNowPageOf(value, plans, now, NEXT_MIDNIGHT);
  const old = (value: ReturnType<typeof page>) => value.companies.find((company) => company.company === OLD)!.status;
  it("is not in use, whatever it says, and is no fault: not among those that do not answer, nothing to do, no change to tell, last in the list", () => {
    const called = [...facts.calls, { minute: at("11:59").toISOString(), gate: OLD, answered: 0, timed_out: 9, refused: 0, failed: 0, gate_said: null }];
    const changed = [...facts.gate_changes, { minute: at("09:05").toISOString(), gate: OLD, status: "ANSWERING", stop_reason: null, first: true }, { minute: at("11:00").toISOString(), gate: OLD, status: "GATE_SILENT", stop_reason: null, first: false }];
    for (const status of ["GATE_SILENT", "GATE_CLOSED", "GATE_STOPPED", "AT_LIMIT", "FAILING", "NO_CALLS", "ANSWERING"]) {
      const said = page(withOld(status, { calls: called, gate_changes: changed }));
      expect([old(said), said.verdict.state, said.verdict.companies_answering.includes(OLD), said.verdict.companies_not_answering, said.gates_stopped], status).toEqual(["NOT_IN_USE", "CAN_START", false, [], 0]);
      expect([said.actions, said.changes].map((list) => list.filter((one) => one.company === OLD)), status).toEqual([[], []]);
      expect([said.companies.at(-1)!.company, said.companies.map((company) => company.in_use)]).toEqual([OLD, [true, true, true, true, false]]);
    }
  });
  it("is in use, and a fault when it is silent, as soon as one plan has one AI behind it; the web search always is", () => {
    const used = { ...kept, plans: [{ plan: "free", models: ROSTER }, { plan: "premium", models: [...ROSTER, "its-model"] }], modelOf: (model: string) => model === "its-model" ? { ...lineUp.modelOf(ROSTER[0]!)!, gate: OLD } : lineUp.modelOf(model) } as typeof lineUp;
    const said = page(withOld("GATE_SILENT"), used);
    expect([old(said), said.verdict.companies_not_answering, said.companies.every((company) => company.in_use)]).toEqual(["GATE_SILENT", [OLD], true]);
    const search = { ...facts, gates: facts.gates.map((gate) => gate.gate === SEARCH ? { ...gate, status: "GATE_SILENT" } : gate) };
    expect(page(search).companies.find((company) => company.company === SEARCH)).toMatchObject({ in_use: true, status: "GATE_SILENT" });
  });
});

describe("what a hint would bring", () => {
  const facts = afternoonFacts("14:10");
  const brings = (statuses: Partial<Record<GateName, string>>, plans = lineUp, more: Partial<RightNowFacts["gates"][number]> = {}, now = NOW) => Object.fromEntries(rightNowPageOf({ ...facts, gates: facts.gates.map((gate) => ({ ...gate, status: statuses[gate.gate as GateName] ?? "ANSWERING", ...(statuses[gate.gate as GateName] === undefined ? {} : more) })) }, plans, now, NEXT_MIDNIGHT)
    .actions.map((action) => [`${action.when} ${action.company}`, action.brings]));
  const both = ["free", "premium"];
  it("is the server's own verdict with that one company answering again", () => {
    expect(brings({ [FULL]: "AT_LIMIT", [SLOW]: "TOO_SLOW" })).toEqual({ [`NOW ${FULL}`]: { kind: "ENOUGH", state: "ONLY_JUST", plans: both }, [`MAY_FIX_ITSELF ${SLOW}`]: { kind: "ENOUGH", state: "ONLY_JUST", plans: both }, [`NEXT_TIME ${FULL}`]: null });
    expect(brings({ [FULL]: "AT_LIMIT" })[`NOW ${FULL}`]).toEqual({ kind: "ONE_MORE", state: "CAN_START", plans: [] });
    expect(brings({ [FULL]: "AT_LIMIT", [SLOW]: "TOO_SLOW", [WELL]: "GATE_STOPPED" })[`NOW ${WELL}`]).toEqual({ kind: "ONE_TOO_FEW", state: "ONE_COMPANY", plans: [] });
    expect(brings({ [SEARCH]: "GATE_STOPPED" })[`NOW ${SEARCH}`]).toEqual({ kind: "SEARCH", state: "CAN_START", plans: [] });
  });
  it("names the plans that would start, and counts makers, not companies", () => {
    const own = { ...lineUp, plans: [{ plan: "free", models: [MODEL_OF[FULL]!, MODEL_OF[SLOW]!] }, { plan: "premium", models: ROSTER }] } as const;
    expect(brings({ [FULL]: "AT_LIMIT" }, own)[`NOW ${FULL}`]).toEqual({ kind: "ENOUGH", state: "ONLY_JUST", plans: ["free"] });
    const oneMaker = { ...lineUp, modelOf: (model: string) => ({ ...lineUp.modelOf(model)!, maker: model === MODEL_OF[SLOW] ? "another maker" : "one maker" }) };
    expect(brings({ [FULL]: "AT_LIMIT", [SLOW]: "TOO_SLOW" }, oneMaker)).toMatchObject({ [`NOW ${FULL}`]: { kind: "ONE_TOO_FEW", state: "ONE_COMPANY" }, [`MAY_FIX_ITSELF ${SLOW}`]: { kind: "ENOUGH" } });
  });
  it("of a gate that never said what it serves is taken from the plans, and is not known from old counts", () => {
    expect(brings({ [FULL]: "GATE_SILENT", [SLOW]: "TOO_SLOW" }, lineUp, { models: [] })[`NOW ${FULL}`]).toMatchObject({ kind: "ENOUGH", state: "ONLY_JUST" });
    expect(Object.values(brings({ [FULL]: "AT_LIMIT" }, lineUp, {}, at("14:20")))).toEqual([null, null]);
  });
});

describe("how a limit is told", () => {
  const facts = afternoonFacts("14:10");
  const limitOf = (more: Partial<RightNowFacts["gates"][number]>) => rightNowPageOf({ ...facts, gates: facts.gates.map((gate) => gate.gate === FULL ? { ...gate, ...more } : gate) }, lineUp, NOW, NEXT_MIDNIGHT)
    .companies.find((company) => company.company === FULL)!.limit;
  it("says what is used for sure, apart from what the running calls may still take", () => {
    expect(limitOf({})).toMatchObject({ used_percent: 100, with_running_percent: 100, at_limit: true, nearly: false });
    expect(limitOf({ status: "ANSWERING", at_limit: false, near_limit: true, used_share: 2599, held_share: 9799 })).toMatchObject({ used_percent: 25, with_running_percent: 97, at_limit: false, nearly: true });
    expect(limitOf({ status: "GATE_SILENT", at_limit: false, used_share: null, held_share: null })).toMatchObject({ used_percent: null, with_running_percent: null });
  });
});

describe("a line-up like the live one: one plan's AIs all behind one company", () => {
  // Free: two makers behind one gate. Paid: the same two, a third there, and one of another company.
  const shared = "a second maker's", free = [MODEL_OF[FULL]!, shared], paid = [...free, MODEL_OF[SLOW]!];
  const shaped = { ...lineUp, plans: [{ plan: "free", models: free }, { plan: "premium", models: paid }], modelOf: (model: string) => model === shared ? { maker: "a second maker", gate: FULL } : lineUp.modelOf(model) } as typeof lineUp;
  const facts = afternoonFacts("12:00"), verdict = (statuses: Partial<Record<GateName, string>>) => rightNowPageOf({ ...facts, gates: facts.gates.map((gate) => ({ ...gate, status: statuses[gate.gate as GateName] ?? "ANSWERING",
    models: gate.gate === FULL ? free : gate.models })) }, shaped, at("12:00"), NEXT_MIDNIGHT).verdict;
  const plans = (value: ReturnType<typeof verdict>) => value.plans.map((plan) => [plan.plan, plan.can_start, plan.can_start_with_one, plan.makers_answering.length]);
  it("tells each plan as it is when that company fails: Free debates cannot start, paid ones wait or start with one company", () => {
    const said = verdict({ [FULL]: "FAILING" });
    expect([said.state, plans(said)]).toEqual(["ONE_COMPANY", [["free", false, false, 0], ["premium", false, true, 1]]]);
  });
  it("both start while that company answers, whatever the other does", () => {
    const said = verdict({ [SLOW]: "FAILING" });
    expect(plans(said)).toEqual([["free", true, false, 2], ["premium", true, false, 2]]);
  });
});

describe("what changed", () => {
  const facts = afternoonFacts("14:10");
  const changes = (steps: readonly (readonly [clock: string, gate: GateName, status: string, first?: boolean])[]) => rightNowChangesOf({ ...facts, line_changes: [], mails: [], gates: [],
    gate_changes: steps.map(([clock, gate, to, first = false]) => ({ minute: at(clock).toISOString(), gate, status: to, stop_reason: to === "GATE_STOPPED" ? "provider_unreachable" : null, first })) }, AFTERNOON_GATES, at("00:00").getTime())
    .map((change) => [change.at.slice(11, 16), change.kind, change.reason]);
  it("tells a trouble once, through its other names and through quiet minutes, and its end once", () => {
    expect(changes([["10:00", SLOW, "ANSWERING", true], ["10:10", SLOW, "TOO_SLOW"], ["10:12", SLOW, "BUSY"], ["10:40", SLOW, "NO_CALLS"], ["10:50", SLOW, "ANSWERING"], ["10:55", SLOW, "NO_CALLS"], ["10:58", SLOW, "ANSWERING"]])).toEqual([
      ["08:10", "STOPPED_ANSWERING", "TOO_SLOW"], ["08:50", "ANSWERING_AGAIN", null]]);
  });
  it("tells a stop, its reopening, a limit and its end", () => {
    expect(changes([["10:00", SLOW, "ANSWERING", true], ["10:10", SLOW, "GATE_STOPPED"], ["10:20", SLOW, "NO_CALLS"], ["10:30", SLOW, "AT_LIMIT"], ["10:40", SLOW, "ANSWERING"]])).toEqual([
      ["08:10", "GATE_STOPPED", "provider_unreachable"], ["08:20", "GATE_REOPENED", null], ["08:30", "LIMIT_REACHED", null], ["08:40", "LIMIT_ROOM_AGAIN", null]]);
  });
  it("a gate that jumped straight to its limit has no 80% of its own", () => {
    const jumped = { ...facts, gates: facts.gates.map((gate) => gate.gate === FULL ? { ...gate, passed_80_at: gate.reached_at } : gate) };
    expect(rightNowChangesOf(jumped, AFTERNOON_GATES, at("00:00").getTime()).map((change) => change.kind)).not.toContain("LIMIT_80");
  });
});

describe("the page's shape", () => {
  it("is closed: a page with one more key, or a person's or a debate's id, is refused", () => {
    const page = rightNowPageOf(afternoonFacts("14:10"), lineUp, NOW, NEXT_MIDNIGHT);
    expect(RightNowPageSchema.safeParse(page).success).toBe(true);
    for (const more of [{ run_id: "x" }, { person: "x" }, { spent: 1 }]) expect(RightNowPageSchema.safeParse({ ...page, ...more }).success).toBe(false);
    expect(RightNowPageSchema.safeParse({ ...page, companies: [{ ...page.companies[0], spent: 1 }] }).success).toBe(false);
  });
  it("offers to reopen a stopped gate only where the gate would open", () => {
    const facts = afternoonFacts("14:10");
    const stopped = (may_reopen: boolean) => rightNowPageOf({ ...facts, gates: facts.gates.map((gate) => gate.gate === SLOW ? { ...gate, status: "GATE_STOPPED", stop_reason: "provider_unreachable", may_reopen } : gate) }, lineUp, NOW, NEXT_MIDNIGHT);
    expect(stopped(true).actions.find((action) => action.company === SLOW)).toMatchObject({ when: "NOW", kind: "REOPEN_GATE", reason: "provider_unreachable" });
    expect(stopped(false).actions.find((action) => action.company === SLOW)).toMatchObject({ kind: "LOOK_AT_THE_STOP" });
    expect(stopped(true).gates_stopped).toBe(1);
  });
});

/** The database's side of the writer, kept in memory: one row a minute, and what each pass asked for. */
function memoryRepository() {
  const written: { minute: string; counts: RightNowCounts }[] = [], since: string[] = [], other: string[] = [];
  const repository: RightNowWriterOptions["repository"] = {
    async measure(_minute, _gates, _search, from) { since.push(from.toISOString()); return measured({ complete_from: from.toISOString() }); },
    async usual() { other.push("usual"); return []; },
    async record(minute, counts) { if (written.some((row) => row.minute === minute.toISOString())) return false; written.push({ minute: minute.toISOString(), counts }); return true; },
    async retire() { other.push("retire"); return 0; },
    async claimEarlyMail() { other.push("claim"); return false; }, async settleEarlyMail() { return true; }, async read() { throw new Error("not read"); }
  };
  return { written, since, other, repository };
}

const servers: Server[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((server) => new Promise((done) => { server.close(done); server.closeAllConnections(); }))); });
describe("the writer never asks an AI", () => {
  it("a day of passes asks each gate's socket for /state and /remaining and for nothing else", async () => {
    const root = mkdtempSync(join(tmpdir(), "rn-")), asked = new Map<string, number>();
    const socketOf = async (gate: GateName): Promise<string> => {
      const path = join(root, `${gate}.sock`);
      const server = createServer((request, response) => {
        request.resume();
        const key = `${gate} ${request.method} ${request.url}`;
        asked.set(key, (asked.get(key) ?? 0) + 1);
        response.writeHead(503, { "content-type": "application/json" }).end('{"error":"NOT_NOW"}');
      });
      servers.push(server);
      await new Promise<void>((done) => { server.listen(path, done); });
      return path;
    };
    const gates = rightNowGateReadsOf({ scope_id: "scope", budget_socket: await socketOf("deepinfra"), anthropic_budget_socket: await socketOf("anthropic") } as never);
    expect(Object.keys(gates).sort()).toEqual(["anthropic", "deepinfra"]);
    // Nothing else can be reached through what the writer is handed.
    for (const reads of Object.values(gates)) expect(Object.keys(reads).sort()).toEqual(["remaining", "state"]);
    const { repository, written, other } = memoryRepository();
    let now = at("00:00");
    const writer = new RightNowWriter({ repository, gates, gateOfRef: gateOfEveryRef(), releaseKey: "r", places: 16, lineUp: rightNowLineUpOf(gates, { free: ROSTER, premium: ROSTER }), diagnosticOf, clock: () => now, askAgainMs: 0 });
    for (let minute = 0; minute < 1440; minute += 1) { now = new Date(at("00:00").getTime() + minute * 60_000); await writer.pass(); }
    expect(written).toHaveLength(1440);
    const paths = [...asked.keys()].sort();
    expect(paths).toEqual(["anthropic POST /remaining", "anthropic POST /state", "deepinfra POST /remaining", "deepinfra POST /state"]);
    // Every one of these gates refused, so each was asked twice a minute: twice two reads is the most a pass ever asks.
    for (const times of asked.values()) expect(times).toBe(2 * 1440);
    expect([other.filter((step) => step === "usual").length, other.filter((step) => step === "retire").length]).toEqual([144, 24]);
  }, 120_000);
  it("the real gate program answers a day of those reads without a byte of its record changing, one failure from its stop and after it", () => {
    const result = spawnSync("/usr/bin/python3", [resolve("tests/unit/right_now_counts_gate_reads_test.py"), "-v"], { encoding: "utf8", timeout: 120_000, env: { PATH: "/usr/bin:/bin", PYTHONDONTWRITEBYTECODE: "1" } });
    expect(result.status, `${String(result.error ?? "")} ${result.stderr.slice(-4000)}`).toBe(0);
    expect(result.stderr).toContain("Ran 2 tests");
    expect(result.stderr.trim().split("\n").at(-1)).toBe("OK");
  }, 130_000);
  it("no file of it names a call to an AI, a check of one, or a gate's re-open", () => {
    for (const file of ["right-now.ts", "right-now-writer.ts", "right-now-mail.ts", "staff/right-now.ts"]) {
      const source = readFileSync(resolve("apps/api/src", file), "utf8");
      expect(source, file).not.toMatch(/createPreviewBudgetRpcPort|probeProvider|runProbe|\.reopen\(|\/reopen|fetch\(|\.post\(|\.count\(/u);
    }
  });
});

describe("one pass", () => {
  const writerOf = (clock: () => Date, gates: RightNowGateReads = afternoonGates(clock), more: Partial<RightNowWriterOptions> = {}) => {
    const memory = memoryRepository();
    return { ...memory, writer: new RightNowWriter({ repository: memory.repository, gates, gateOfRef: gateOfEveryRef(), releaseKey: "r", places: 16, lineUp, diagnosticOf, clock, askAgainMs: 0, ...more }) };
  };
  it("writes the minute it is in once, and counts the last hour's calls again only after a pause", async () => {
    let now = new Date(at("14:10").getTime() + 7_000);
    const { writer, written, since } = writerOf(() => now);
    expect([await writer.pass(), await writer.pass()]).toEqual(["WRITTEN", "ALREADY"]);
    now = at("14:11"); await writer.pass();
    now = at("14:22"); await writer.pass();
    expect(written.map((row) => row.minute)).toEqual([at("14:10"), at("14:11"), at("14:22")].map((moment) => moment.toISOString()));
    expect(since).toEqual([at("13:05"), at("14:01"), at("13:17")].map((moment) => moment.toISOString()));
  });
  it("keeps what the ended calls of a gate used from one pass to the next", async () => {
    let now = at("14:10"), left = 200_000n, running = 0;
    const gates = afternoonGates(() => now), well = gates[WELL]!;
    const { writer, written } = writerOf(() => now, { ...gates, [WELL]: {
      state: async () => { const state = await well.state(); return { ...state, counts: { ...state.counts, in_flight: running } }; },
      remaining: async () => ({ ...await well.remaining(), remainingNanoUsd: left }) } });
    await writer.pass();
    now = at("14:11"); left = 150_000n; running = 1_000; await writer.pass();
    expect(written.map((row) => row.counts.gates.find((gate) => gate.gate === WELL)!).map((row) => [row.used_share, row.held_share])).toEqual([[8000, 8000], [8000, 8500]]);
  });
  it("asks a gate that did not answer once more before it calls it silent", async () => {
    let tries = 0;
    const gates = afternoonGates(() => NOW), flaky = { ...gates, [WELL]: { state: async () => { tries += 1; if (tries === 1) throw new Error("restarting"); return gates[WELL]!.state(); }, remaining: gates[WELL]!.remaining } };
    const { writer, written } = writerOf(() => NOW, flaky);
    await writer.pass();
    expect([tries, written[0]!.counts.gates.find((row) => row.gate === WELL)!.status]).toEqual([2, "NO_CALLS"]);
  });
  it("a socket that leads to another company's gate is a silent gate, never that company's numbers", async () => {
    const gates = afternoonGates(() => NOW);
    const { writer, written } = writerOf(() => NOW, { ...gates, [WELL]: gates[SLOW]! });
    await writer.pass();
    expect(written[0]!.counts.gates.find((row) => row.gate === WELL)).toMatchObject({ status: "GATE_SILENT", used_share: null, models: [] });
  });
  it("a minute whose gates or database fail is left to the next pass, not remembered as done", async () => {
    const { writer, repository, written } = writerOf(() => NOW);
    const measure = repository.measure;
    let fails = true;
    (repository as { measure: unknown }).measure = async (...input: Parameters<typeof measure>) => { if (fails) throw new Error("database away"); return measure(...input); };
    await expect(writer.pass()).rejects.toThrow("database away");
    fails = false;
    expect([await writer.pass(), written.length]).toEqual(["WRITTEN", 1]);
  });
  /** A repository whose steps fail as asked, and what the log then says. */
  const failing = (steps: Readonly<Partial<Record<"usual" | "retire" | "claimEarlyMail" | "settleEarlyMail", (gate: unknown) => Error | null>>>, order: string[]) => (repository: RightNowWriterOptions["repository"]): RightNowWriterOptions["repository"] => {
    const step = <T,>(name: keyof typeof steps, answer: T) => async (...input: readonly unknown[]): Promise<T> => { order.push(name === "claimEarlyMail" || name === "settleEarlyMail" ? `${name} ${String(input[0])}` : name); const error = steps[name]?.(input[0]) ?? null; if (error !== null) throw error; return answer; };
    return { ...repository, usual: step("usual", []) as never, retire: step("retire", 0), claimEarlyMail: step("claimEarlyMail", true), settleEarlyMail: step("settleEarlyMail", true), read: async () => afternoonFacts("13:00") };
  };
  const logged = () => { const lines: string[] = []; const spy = vi.spyOn(console, "error").mockImplementation((line: unknown) => { lines.push(String(line)); }); return { lines, done: () => spy.mockRestore() }; };
  const nearlyFull = (gates: RightNowGateReads, ...which: GateName[]): RightNowGateReads => ({ ...gates, ...Object.fromEntries(which.map((gate) => [gate, { state: gates[gate]!.state, remaining: async () => ({ ...await gates[gate]!.remaining(), remainingNanoUsd: 150_000n }) }])) });
  const secret = () => Object.assign(new Error("a sentence that must stay out of the log"), { code: "53300" });
  it("a side query that fails costs neither the minute nor the emails, and is logged by its code alone", async () => {
    const order: string[] = [], mails: string[] = [], log = logged();
    try {
      const memory = memoryRepository();
      const writer = new RightNowWriter({ repository: failing({ usual: secret, retire: secret, claimEarlyMail: (gate) => gate === FULL ? secret() : null }, order)(memory.repository), gates: nearlyFull(afternoonGates(() => at("13:00")), FULL, SLOW, WELL), gateOfRef: gateOfEveryRef(),
        releaseKey: "r", places: 16, lineUp, diagnosticOf, clock: () => at("13:00"), askAgainMs: 0, mail: { channel: { sendTemplated: async (mail) => { mails.push(mail.params.subject!); if (mails.length === 1) throw new MailDeliveryError("SENDMAIL_EXIT_75"); } }, to: "team-mailbox@example.test", publicAppUrl: "https://dezbatere.ro" } });
      expect([await writer.pass(), memory.written.length]).toEqual(["WRITTEN", 1]);
      // Every company's email apart, and all of them before the old counts are cleared away.
      expect(order).toEqual(["usual", `claimEarlyMail ${FULL}`, `claimEarlyMail ${SLOW}`, `settleEarlyMail ${SLOW}`, `claimEarlyMail ${WELL}`, `settleEarlyMail ${WELL}`, "retire"]);
      expect(mails).toHaveLength(2);
      expect(log.lines.map((line) => JSON.parse(line) as unknown)).toEqual([
        { event: "api.right_now.usual_seconds_failed", diagnostic: "DEPENDENCY_SQL_53_INSUFFICIENT_RESOURCES" }, { event: "api.right_now.early_mail_record_failed", diagnostic: "DEPENDENCY_SQL_53_INSUFFICIENT_RESOURCES" },
        { event: "api.right_now.early_mail_failed", diagnostic: "MAIL_DELIVERY_ERROR", mail: "SENDMAIL_EXIT_75" }, { event: "api.right_now.old_counts_failed", diagnostic: "DEPENDENCY_SQL_53_INSUFFICIENT_RESOURCES" }]);
    } finally { log.done(); }
  });
  it("sends no early email about a gate no plan uses", async () => {
    const order: string[] = [], memory = memoryRepository(), plans = [{ plan: "free", models: [MODEL_OF[SLOW]!] }, { plan: "premium", models: [MODEL_OF[SLOW]!] }] as const;
    await new RightNowWriter({ repository: failing({}, order)(memory.repository), gates: nearlyFull(afternoonGates(() => at("13:00")), WELL, SLOW), gateOfRef: gateOfEveryRef(), releaseKey: "r", places: 16, lineUp: { ...lineUp, plans }, diagnosticOf,
      clock: () => at("13:00"), askAgainMs: 0, mail: { channel: { sendTemplated: async () => undefined }, to: "team-mailbox@example.test", publicAppUrl: "https://dezbatere.ro" } }).pass();
    expect(order.filter((step) => step.startsWith("claim"))).toEqual([`claimEarlyMail ${SLOW}`]);
  });
  it("a minute that fails is logged by its code alone", async () => {
    const log = logged(), { writer, repository } = writerOf(() => NOW);
    try {
      (repository as { measure: unknown }).measure = async () => { throw secret(); };
      await expect(writer.pass()).rejects.toThrow();
      expect(log.lines.map((line) => JSON.parse(line) as unknown)).toEqual([{ event: "api.right_now.minute_failed", diagnostic: "DEPENDENCY_SQL_53_INSUFFICIENT_RESOURCES" }]);
    } finally { log.done(); }
  });
  it("without a mailbox, or in the wrong state, claims no early email", async () => {
    const gates = afternoonGates(() => at("13:00"));
    const bare = writerOf(() => at("13:00"), gates);
    await bare.writer.pass();
    expect(bare.other).not.toContain("claim");
    const mail = { channel: { sendTemplated: async () => { throw new Error("nothing may be sent"); } }, to: "team-mailbox@example.test", publicAppUrl: "https://dezbatere.ro" };
    const full = writerOf(() => at("13:50"), afternoonGates(() => at("13:50")), { mail });
    await full.writer.pass();
    expect(full.other).not.toContain("claim");
    const early = writerOf(() => at("13:00"), gates, { mail });
    await early.writer.pass();
    expect(early.other.filter((step) => step === "claim")).toHaveLength(1);
  });
  it("is told of every debate that waits for AIs by the line itself, one that started and is back in it too", () => {
    const main = readFileSync(resolve("apps/api/src/main.ts"), "utf8");
    const built = main.slice(main.indexOf("new RightNowWriter({"), main.indexOf("const triggerRightNow"));
    expect(built).toContain("waitingForAis: async (minute) =>");
    expect(built).toContain("new RunWaitRepository(pool).countWaitingForAis(minute)");
  });
});
