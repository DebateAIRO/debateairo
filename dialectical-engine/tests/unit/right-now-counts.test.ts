import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RightNowPageSchema, type GateName } from "@debateai/contract";
import type { RightNowCallsRow, RightNowCounts, RightNowFacts, RightNowMeasured, RightNowPreviousGate } from "@debateai/db";
import type { PreviewGateRemaining, PreviewGateState } from "@debateai/providers";
import { MailDeliveryError } from "../../apps/api/src/mail-channel.js";
import { limitForecastOf, rightNowChangesOf, rightNowPageOf } from "../../apps/api/src/right-now.js";
import { RightNowWriter, checkWhyOf, gateOfEveryRef, gateRowsOf, gateStatusOf, rightNowGateReadsOf, rightNowLineUpOf, usedShareOf, type RightNowGateReads,
  type RightNowWriterOptions } from "../../apps/api/src/right-now-writer.js";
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
  used_share: 5000, at_limit: false, early_minutes: 0, usual_seconds: 14, models: [], ...more });
const status = (more: Partial<Parameters<typeof gateStatusOf>[0]> = {}) =>
  gateStatusOf({ gate: WELL, minute: NOW.getTime(), answer: { state: state(), remaining: remaining() }, atLimit: false, previous: previous(), calls: [], check: undefined, ...more });

describe("the share of a gate's day", () => {
  const open = { full: false, tight: false };
  it("is the larger of the budget's and the calls' share, cut to a hundredth of a percent, and full only where nothing is left", () => {
    expect(usedShareOf(state(), remaining())).toEqual({ share: 5000, settled: 5000, ...open });
    expect(usedShareOf(state(), remaining({ remainingCalls: 199 }))).toEqual({ share: 8010, settled: 8010, ...open });
    expect(usedShareOf(state(), remaining({ remainingCalls: 0 }))).toEqual({ share: 10_000, settled: 10_000, full: true, tight: false });
    expect(usedShareOf(state(), remaining({ remainingNanoUsd: 0n }))).toEqual({ share: 10_000, settled: 10_000, full: true, tight: false });
    // What is left is less than the largest call may hold: that one is refused, a smaller one still answered.
    expect(usedShareOf(state(), remaining({ remainingNanoUsd: 9n }))).toEqual({ share: 9910, settled: 9910, full: false, tight: true });
    expect(usedShareOf(state(), remaining({ remainingNanoUsd: 10n }))).toMatchObject(open);
    expect(usedShareOf(state(), remaining({ remainingNanoUsd: 2000n, remainingCalls: 1000 }))).toEqual({ share: 0, settled: 0, ...open });
  });
  it("of the web search, whose calls all hold the same, is full as soon as one does not fit", () => {
    expect(usedShareOf(state({ provider: SEARCH }), remaining({ remainingNanoUsd: 9n }))).toMatchObject({ share: 10_000, full: true, tight: false });
  });
  it("is settled only without the calls still running, each at the most a call may hold", () => {
    const running = state({ counts: { today_posts: 0, max_paid_posts_per_day: 1000, today_unbilled_releases: 0, in_flight: 3 } });
    expect(usedShareOf(running, remaining({ remainingNanoUsd: 150n }))).toMatchObject({ share: 8500, settled: 8200 });
    expect(usedShareOf(running, remaining({ remainingNanoUsd: 150n, largestFinalWriterReservationNanoUsd: 100n } as never))).toMatchObject({ share: 8500, settled: 5500 });
    // A call counts from its start, whatever it will cost.
    expect(usedShareOf(running, remaining({ remainingNanoUsd: 990n, remainingCalls: 100 }))).toMatchObject({ share: 9000, settled: 9000 });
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

const measured = (more: Partial<RightNowMeasured> = {}): RightNowMeasured => ({ waiting: [], running: 0, calls: [], complete_from: at("14:00").toISOString(), turned_away: [], seconds: [], checks: [], previous: null, ...more });
/** The gate's row at 14:10 with `used` of 1,000 used, a largest call of `largest`, `running` calls and what the call record says. */
const rowsOf = (used: number, before: RightNowPreviousGate | undefined, { today = "2026-12-16", running = 0, largest = 5n, minute = NOW, ...more }: { today?: string; running?: number; largest?: bigint; minute?: Date } & Partial<RightNowMeasured> = {}) => gateRowsOf({ minute, gates: [WELL], usual: new Map(),
  answers: new Map([[WELL, { state: state({ today, counts: { today_posts: 0, max_paid_posts_per_day: 1000, today_unbilled_releases: 0, in_flight: running } }), remaining: remaining({ remainingNanoUsd: BigInt(1000 - used), largestReservationNanoUsd: largest }) }]]),
  measured: measured({ ...more, previous: before === undefined ? null : { minute: new Date(minute.getTime() - 60_000).toISOString(), release_key: "r", release_since: null, gates: [before] } }) })[0]!;
describe("a gate's row of a minute", () => {
  it("a gate at its limit has room again only below 95% of the same day, and at once in a new day", () => {
    const full = previous({ status: "AT_LIMIT", at_limit: true, used_share: 10_000 });
    expect([rowsOf(960, full).status, rowsOf(960, full).used_share]).toEqual(["AT_LIMIT", 10_000]);
    expect(rowsOf(940, full)).toMatchObject({ status: "NO_CALLS", used_share: 9400, at_limit: false, status_since: NOW.toISOString() });
    expect(rowsOf(960, { ...full, day: "2026-12-15" }).at_limit).toBe(false);
  });
  it("is at its limit only once the gate refused; before that, with no room for its largest call, it is nearly there and still answers", () => {
    const before = previous({ used_share: 9900, early_minutes: 3 }), answered = { calls: [calls(1, 20)] };
    expect(rowsOf(997, before, answered)).toMatchObject({ status: "ANSWERING", used_share: 9970, at_limit: false, near_limit: true });
    expect(rowsOf(997, before, { ...answered, turned_away: [{ gate: WELL, at: NOW.toISOString() }] })).toMatchObject({ status: "AT_LIMIT", used_share: 10_000, at_limit: true, near_limit: false });
    expect(rowsOf(997, before, { ...answered, turned_away: [{ gate: SLOW, at: NOW.toISOString() }] }).at_limit).toBe(false);
    const check = (clock: string, code: string) => ({ checks: [{ gate: WELL, at: at(clock).toISOString(), answered: false, code }] });
    expect(rowsOf(997, before, { ...answered, ...check("14:00", "PROVIDER_PROBE_GATE_REFUSED") }).at_limit).toBe(true);
    expect(rowsOf(997, before, { ...answered, ...check("13:50", "PROVIDER_PROBE_GATE_REFUSED") }).at_limit).toBe(false);
    expect(rowsOf(997, before, { ...answered, ...check("14:00", "PROVIDER_PROBE_HTTP_500") }).at_limit).toBe(false);
    // A call that failed at once while there is room for every call is a failure, no limit.
    expect(rowsOf(900, before, { ...answered, turned_away: [{ gate: WELL, at: NOW.toISOString() }] })).toMatchObject({ status: "ANSWERING", at_limit: false, near_limit: false });
    // Once at its limit it stays so while its largest call does not fit.
    expect(rowsOf(940, { ...before, status: "AT_LIMIT", at_limit: true }, { ...answered, largest: 70n }).at_limit).toBe(true);
    // For one busy minute it is not even nearly there.
    expect(rowsOf(997, previous(), { ...answered, running: 100 })).toMatchObject({ at_limit: false, near_limit: false, early_minutes: 1 });
  });
  it("counts the minutes in a row past 80%, and does not wait for the third where the calls that ended are past it", () => {
    const minutes = (used: number, running: number, before: Partial<RightNowPreviousGate>, more = {}) => rowsOf(used, previous(before), { running, ...more }).early_minutes;
    expect([minutes(799, 0, {}), minutes(800, 0, {}), minutes(800, 1, {})]).toEqual([0, 3, 1]);
    expect([minutes(850, 20, { early_minutes: 1 }), minutes(850, 20, { early_minutes: 2 }), minutes(850, 20, { early_minutes: 3 })]).toEqual([2, 3, 3]);
    expect(minutes(700, 0, { early_minutes: 3 })).toBe(0);
    // A minute nobody counted in between, or another day, begins again.
    expect(minutes(850, 20, { early_minutes: 2, day: "2026-12-15" })).toBe(1);
    const gap = gateRowsOf({ minute: NOW, gates: [WELL], usual: new Map(), measured: measured({ previous: { minute: at("14:08").toISOString(), release_key: "r", release_since: null, gates: [previous({ early_minutes: 2 })] } }),
      answers: new Map([[WELL, { state: state({ counts: { today_posts: 0, max_paid_posts_per_day: 1000, today_unbilled_releases: 0, in_flight: 20 } }), remaining: remaining({ remainingNanoUsd: 150n }) }]]) })[0]!;
    expect(gap.early_minutes).toBe(1);
  });
  it("has no share in the first minute of a day, or while the gate is still, or already, in another day", () => {
    const none = { used_share: null, at_limit: false, near_limit: false, early_minutes: 0 };
    expect(rowsOf(990, undefined, { minute: at("00:00") })).toMatchObject({ ...none, day: "2026-12-16" });
    expect(rowsOf(990, undefined, { minute: at("00:00"), today: "2026-12-15" })).toMatchObject({ ...none, day: "2026-12-16" });
    expect(rowsOf(990, undefined, { minute: at("00:01") })).toMatchObject({ used_share: 9900, day: "2026-12-16" });
    expect(rowsOf(990, undefined, { minute: at("00:01"), today: "2026-12-15" })).toMatchObject({ ...none, day: "2026-12-16" });
    expect(rowsOf(990, undefined, { today: "2026-12-17" })).toMatchObject(none);
  });
  it("keeps since when; a status with no minute before it has none, because nobody saw it begin", () => {
    expect(rowsOf(999, previous()).status_since).toBe(NOW.toISOString());
    expect(rowsOf(999, previous({ status: "AT_LIMIT", at_limit: true, status_since: at("13:42").toISOString() })).status_since).toBe(at("13:42").toISOString());
    expect(rowsOf(999, undefined).status_since).toBeNull();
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
  it("turns every call away only where calls came since and none was answered", () => {
    expect(limitOf({})).toMatchObject({ at_limit: true, nearly: false, turns_all_away: true });
    expect(limitOf({ since_limit: { answered: 1, not_answered: 36 } }).turns_all_away).toBe(false);
    expect(limitOf({ since_limit: { answered: 0, not_answered: 0 } }).turns_all_away).toBe(false);
    expect(limitOf({ status: "ANSWERING", at_limit: false, near_limit: true, since_limit: null })).toMatchObject({ at_limit: false, nearly: true, turns_all_away: false });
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
    const writer = new RightNowWriter({ repository, gates, gateOfRef: gateOfEveryRef(), releaseKey: "r", places: 16, lineUp: rightNowLineUpOf(gates, { free: ROSTER, premium: ROSTER }), clock: () => now, askAgainMs: 0 });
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
    return { ...memory, writer: new RightNowWriter({ repository: memory.repository, gates, gateOfRef: gateOfEveryRef(), releaseKey: "r", places: 16, lineUp, clock, askAgainMs: 0, ...more }) };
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
        releaseKey: "r", places: 16, lineUp, clock: () => at("13:00"), askAgainMs: 0, mail: { channel: { sendTemplated: async (mail) => { mails.push(mail.params.subject!); if (mails.length === 1) throw new MailDeliveryError("SENDMAIL_EXIT_75"); } }, to: "team-mailbox@example.test", publicAppUrl: "https://dezbatere.ro" } });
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
    await new RightNowWriter({ repository: failing({}, order)(memory.repository), gates: nearlyFull(afternoonGates(() => at("13:00")), WELL, SLOW), gateOfRef: gateOfEveryRef(), releaseKey: "r", places: 16, lineUp: { ...lineUp, plans },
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
});
