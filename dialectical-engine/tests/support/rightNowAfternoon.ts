import type { GateName } from "@debateai/contract";
import type { RightNowCallsRow, RightNowFacts, RightNowReadGate, RightNowWaitingRow } from "@debateai/db";
import { PREVIEW_MODEL_ROWS, PREVIEW_PROVIDER_REF_MODELS } from "@debateai/providers";
import type { RightNowGateReads } from "../../apps/api/src/right-now-writer.js";

/**
 * One made-up afternoon, minute by minute, which the counts of each minute, the team's page and the alarm emails are checked against. One
 * company passes 80% of its day at 12:55 and is at its limit at 13:42; a second answers too slowly from 13:56; a third and the web search
 * answer all day; from 13:58 debates wait, six of them at 14:10 and fourteen at 14:58. Every number a test expects is written in that
 * test, not computed from here. All of it is invented.
 *
 * Times are Bucharest's, in minutes after midnight, on a past winter day (UTC+2).
 */
export const DAY = "2026-12-16";
const MIDNIGHT = Date.parse("2026-12-15T22:00:00.000Z");
export const NEXT_MIDNIGHT = new Date(MIDNIGHT + 24 * 3_600_000);
/** "14:10" as an instant of the day. */
export const at = (clock: string): Date => new Date(MIDNIGHT + minutesOf(clock) * 60_000);
export const minutesOf = (clock: string): number => { const [hours, minutes] = clock.split(":").map(Number); return hours! * 60 + minutes!; };
const minuteOf = (moment: Date): number => (moment.getTime() - MIDNIGHT) / 60_000;

export const FULL: GateName = "deepinfra", SLOW: GateName = "anthropic", WELL: GateName = "openai", SEARCH: GateName = "perplexity";
export const AFTERNOON_GATES: readonly GateName[] = [FULL, SLOW, SEARCH, WELL];
/** One reviewed AI of each company. */
export const REF_OF: Readonly<Record<string, string>> = Object.fromEntries([FULL, SLOW, WELL].map((gate) => {
  const models = PREVIEW_MODEL_ROWS.filter((row) => row.provider === gate).map((row) => row.model);
  return [gate, Object.keys(PREVIEW_PROVIDER_REF_MODELS).find((ref) => models.includes(PREVIEW_PROVIDER_REF_MODELS[ref]!))!];
}));
export const MODEL_OF: Readonly<Record<string, string>> = Object.fromEntries([FULL, SLOW, WELL].map((gate) => [gate, PREVIEW_PROVIDER_REF_MODELS[REF_OF[gate]!]!]));
export const ROSTER = [MODEL_OF[FULL]!, MODEL_OF[SLOW]!, MODEL_OF[WELL]!];
export const OLD_RELEASE = "release-before", NEW_RELEASE = "release-now";
export const releaseAt = (moment: Date): string => minuteOf(moment) < minutesOf("09:12") ? OLD_RELEASE : NEW_RELEASE;

export type Outcome = "OK" | "TIMED_OUT" | "REFUSED" | "FAILED";
/** A call: the gate, the second after midnight it ended, how it ended and how many seconds it took. */
export type Call = Readonly<{ gate: GateName; endedAt: number; outcome: Outcome; seconds: number }>;

/** `count` moments spread over the minutes from `first`, `minutes` of them. */
const spread = (first: number, minutes: number, count: number): number[] =>
  Array.from({ length: count }, (_, index) => Math.floor(first * 60 + (index + 0.5) * minutes * 60 / count));

export function afternoonCalls(): Call[] {
  const calls: Call[] = [];
  const add = (gate: GateName, moments: readonly number[], outcome: (index: number) => Outcome, seconds: number): void =>
    moments.forEach((endedAt, index) => { calls.push({ gate, endedAt, outcome: outcome(index), seconds }); });
  const ok = (): Outcome => "OK";
  const start = minutesOf("13:10");
  // A quiet morning: enough calls to say that every company answers.
  for (let minute = minutesOf("09:00"); minute < start; minute += 5) for (const [gate, seconds] of [[FULL, 18], [SLOW, 21], [WELL, 14], [SEARCH, 1]] as const) add(gate, spread(minute, 5, 6), ok, seconds);
  // Five-minute bars from 13:10.
  const full = [24, 26, 25, 28, 27, 29], well = [15, 16, 15, 17, 16, 18, 17, 22, 24, 26, 25, 27], search = [9, 8, 10, 9, 11, 10, 9, 8, 6, 4, 3, 3];
  full.forEach((count, bar) => add(FULL, spread(start + bar * 5, 5, count), ok, 18));
  add(FULL, spread(start + 10, 5, 1), () => "TIMED_OUT", 90);
  add(FULL, spread(minutesOf("13:40"), 2, 11), ok, 18);
  for (const [minute, minutes, count] of [["13:42", 3, 14], ["13:45", 5, 9], ["13:50", 5, 8], ["13:55", 5, 6]] as const) add(FULL, spread(minutesOf(minute), minutes, count), () => "FAILED", 1);
  well.forEach((count, bar) => add(WELL, spread(start + bar * 5, 5, count), ok, 14));
  add(WELL, spread(start + 15, 5, 1), () => "TIMED_OUT", 90);
  search.forEach((count, bar) => add(SEARCH, spread(start + bar * 5, 5, count), ok, 1));
  // The slow company: answered and not answered by the minute, so that the minute it stops answering is a known one.
  const slow: readonly (readonly [clock: string, minutes: number, yes: number, no: number, seconds: number])[] = [
    ["13:10", 5, 18, 0, 21], ["13:15", 5, 20, 1, 21], ["13:20", 5, 19, 0, 21], ["13:25", 5, 21, 0, 21], ["13:30", 5, 20, 1, 21], ["13:35", 5, 22, 0, 21],
    ["13:40", 5, 21, 1, 21], ["13:45", 5, 19, 3, 21],
    ["13:50", 1, 10, 0, 96], ["13:51", 1, 2, 1, 96], ["13:52", 1, 1, 2, 96], ["13:53", 1, 1, 2, 96], ["13:54", 1, 0, 2, 96],
    ["13:55", 1, 0, 3, 96], ["13:56", 1, 2, 2, 96], ["13:57", 1, 2, 3, 96], ["13:58", 1, 2, 3, 96], ["13:59", 1, 2, 2, 96],
    ["14:00", 5, 6, 13, 96], ["14:05", 5, 5, 11, 96],
    ["14:10", 35, 14, 56, 104], ["14:45", 10, 3, 17, 104], ["14:55", 4, 2, 6, 104]
  ];
  let missed = 0;
  for (const [clock, minutes, yes, no, seconds] of slow) {
    add(SLOW, spread(minutesOf(clock), minutes, yes), ok, seconds);
    // Of every three it did not answer, one it turned away because it was busy.
    add(SLOW, spread(minutesOf(clock), minutes, no), () => missed++ % 3 === 2 ? "REFUSED" : "TIMED_OUT", seconds);
  }
  // The hour after.
  add(FULL, spread(minutesOf("14:10"), 35, 10), () => "FAILED", 1);
  add(FULL, spread(minutesOf("14:45"), 10, 4), () => "FAILED", 1);
  add(WELL, spread(minutesOf("14:10"), 35, 80), ok, 14);
  add(WELL, spread(minutesOf("14:45"), 10, 22), ok, 14);
  add(WELL, spread(minutesOf("14:55"), 4, 8), ok, 14);
  add(SEARCH, spread(minutesOf("14:10"), 49, 30), ok, 1);
  return calls.sort((a, b) => a.endedAt - b.endedAt);
}

/** The share of the day used, in hundredths of a percent, on straight lines between a few known moments. */
const SHARES: Readonly<Partial<Record<GateName, readonly (readonly [string, number])[]>>> = {
  [FULL]: [["09:00", 1200], ["11:55", 5600], ["12:55", 8000], ["13:41", 9860], ["13:42", 10_000], ["24:00", 10_000]],
  [SLOW]: [["09:00", 4000], ["13:10", 6000], ["14:10", 6120], ["24:00", 7000]],
  [WELL]: [["09:00", 3000], ["13:10", 5168], ["14:10", 5827], ["14:58", 6430], ["24:00", 7500]],
  [SEARCH]: [["09:00", 1000], ["13:10", 2200], ["14:10", 2350], ["24:00", 3500]]
};
export function shareAt(gate: GateName, moment: Date): number {
  const minute = minuteOf(moment), line = SHARES[gate]!;
  const next = Math.max(1, line.findIndex(([clock]) => minutesOf(clock) >= minute));
  const [from, low] = line[next - 1]!, [to, high] = line[next]!;
  return Math.round(low + (high - low) * (minute - minutesOf(from)) / (minutesOf(to) - minutesOf(from)));
}

/** Who joined the line for AIs, when: the minute, the kind and which person. */
const JOINED = [["13:58", "debate", 1], ["14:01", "dig", 2], ["14:03", "debate", 3], ["14:05", "dig", 2], ["14:07", "debate", 4], ["14:09", "debate", 5], ["14:12", "debate", 6],
  ["14:18", "dig", 3], ["14:25", "debate", 7], ["14:33", "debate", 8], ["14:38", "dig", 2], ["14:43", "debate", 9], ["14:48", "dig", 5], ["14:55", "debate", 1]] as const;
/** The moment the line is empty again: a co-founder raised the limit at 15:04. */
export const RAISED = "15:04", EMPTY = "15:06";
export function waitingForAisAt(moment: Date): Omit<RightNowWaitingRow, "reason"> {
  const minute = minuteOf(moment);
  const here = minute >= minutesOf(EMPTY) ? [] : JOINED.filter(([clock]) => minutesOf(clock) <= minute);
  return { debates: here.filter(([, kind]) => kind === "debate").length, digs: here.filter(([, kind]) => kind === "dig").length,
    people: new Set(here.map(([, , person]) => person)).size, oldest_seconds: here.length === 0 ? null : (minute - minutesOf(here[0]![0])) * 60 };
}

/** What each gate says at a moment, as the gate's own program would, and how often it was asked. */
export function afternoonGates(clock: () => Date, asked: Record<string, number> = {}): RightNowGateReads {
  const POT = 1_000_000n, CALLS = 100_000;
  const gateOf = (gate: GateName) => {
    const share = (): number => gate === FULL && minuteOf(clock()) >= minutesOf(RAISED) ? 7000 : shareAt(gate, clock());
    const count = (path: string): void => { asked[`${gate} ${path}`] = (asked[`${gate} ${path}`] ?? 0) + 1; };
    return {
      async state() {
        count("/state");
        return { provider: gate, state: "active", reason: null, haltedAt: null, activatedAt: null, openUntilUtc: null, windowOpen: true, today: DAY,
          enabledModels: gate === SEARCH ? ["sonar"] : [MODEL_OF[gate]!],
          counts: { today_posts: 40, max_paid_posts_per_day: CALLS, today_unbilled_releases: 0, in_flight: 0 },
          halts: [], haltsTotal: 0, haltEntry: null, reopen: { offered: true, allowedNow: false, refusal: "REOPEN_NOT_HALTED", usedToday: 0, dayLimit: 3 }, reopens: [], serverCommand: "" } as never;
      },
      async remaining() {
        count("/remaining");
        return { state: "active", windowOpen: true, remainingNanoUsd: POT * BigInt(10_000 - share()) / 10_000n, remainingCalls: CALLS - 40, largestReservationNanoUsd: 100n,
          enabledModels: [], dailyPotNanoUsd: POT } as never;
      }
    };
  };
  return Object.fromEntries(AFTERNOON_GATES.map((gate) => [gate, gateOf(gate)]));
}

/** The afternoon's counts as the database would hand them over at `clock`, put together here without a database. */
export function afternoonFacts(clock: string, hoursBack = 26): RightNowFacts {
  const now = at(clock), minute = minutesOf(clock), from = Math.max(minutesOf("09:05"), minute - hoursBack * 60);
  const iso = (value: string): string => at(value).toISOString();
  const rows = new Map<string, RightNowCallsRow & { answered: number; timed_out: number; refused: number; failed: number }>();
  for (const call of afternoonCalls()) {
    const ended = Math.floor(call.endedAt / 60);
    if (ended < from || ended >= minute) continue;
    const key = `${ended} ${call.gate}`;
    const row = rows.get(key) ?? { minute: new Date(MIDNIGHT + ended * 60_000).toISOString(), gate: call.gate, answered: 0, timed_out: 0, refused: 0, failed: 0 };
    if (call.outcome === "OK") row.answered += 1; else if (call.outcome === "TIMED_OUT") row.timed_out += 1; else if (call.outcome === "REFUSED") row.refused += 1; else row.failed += 1;
    rows.set(key, row);
  }
  const reached = minute >= minutesOf("13:42"), slow = minute >= minutesOf("13:56");
  const gate = (name: GateName): RightNowReadGate => {
    const status = name === FULL && reached ? "AT_LIMIT" : name === SLOW && slow ? "TOO_SLOW" : "ANSWERING";
    const back = new Date(now.getTime() - 3_600_000);
    return { gate: name, day: DAY, status, status_since: status === "AT_LIMIT" ? iso("13:42") : status === "TOO_SLOW" ? iso("13:56") : null, seen_at: now.toISOString(),
      stop_reason: null, may_reopen: false, used_share: shareAt(name, now), at_limit: status === "AT_LIMIT", near_limit: false, early_minutes: shareAt(name, now) >= 8000 ? 3 : 0, calls_today: 40, calls_max: 100_000, calls_out: 0, unbilled_refusals: 0,
      models: name === SEARCH ? ["sonar"] : [MODEL_OF[name]!],
      usual_seconds: { [FULL]: 18, [SLOW]: 21, [WELL]: 14 }[name as string] ?? null,
      now_seconds: { [FULL]: reached ? null : 18, [SLOW]: slow ? minute >= minutesOf("14:25") ? 104 : 96 : 21, [WELL]: 14 }[name as string] ?? null,
      check_at: null, check_answered: null, check_why: null,
      passed_80_at: name === FULL && minute >= minutesOf("12:55") ? iso("12:55") : null, reached_at: name === FULL && reached ? iso("13:42") : null,
      days_at_limit: name === FULL ? 3 : 0, since_limit: status === "AT_LIMIT" ? { answered: 0, not_answered: 37 } : null, hour_ago: { at: back.toISOString(), used_share: shareAt(name, back) } };
  };
  const waiting = waitingForAisAt(now);
  const mails = [["EARLY", FULL, "12:55"], ["TEN_MINUTES", null, "14:08"], ["ONE_HOUR", null, "14:58"]] as const;
  return {
    as_of: now.toISOString(), day: DAY, day_start: new Date(MIDNIGHT).toISOString(),
    minute: { running: 9, places: 16, release_since: iso("09:12") },
    waiting: waiting.debates + waiting.digs === 0 ? [] : [{ reason: "AIS", ...waiting }],
    line: Array.from({ length: minute - from + 1 }, (_, index) => {
      const moment = new Date(MIDNIGHT + (from + index) * 60_000), { debates, digs } = waitingForAisAt(moment);
      return { minute: moment.toISOString(), waiting: debates + digs };
    }),
    line_changes: [
      { minute: iso("09:12"), before: iso("09:11"), waits: false, waits_changed: false, release_changed: true },
      ...(minute >= minutesOf("13:58") ? [{ minute: iso("13:58"), before: iso("13:57"), waits: true, waits_changed: true, release_changed: false }] : [])
    ],
    gates: AFTERNOON_GATES.map(gate),
    gate_changes: [
      ...AFTERNOON_GATES.map((name) => ({ minute: iso("09:05"), gate: name, status: "ANSWERING", stop_reason: null, first: true })),
      ...(reached ? [{ minute: iso("13:42"), gate: FULL, status: "AT_LIMIT", stop_reason: null, first: false }] : []),
      ...(slow ? [{ minute: iso("13:56"), gate: SLOW, status: "TOO_SLOW", stop_reason: null, first: false }] : [])
    ],
    calls: [...rows.values()].map((row) => ({ ...row, gate_said: row.gate === FULL && Date.parse(row.minute) >= at("13:41").getTime() ? "AT_LIMIT" as const : null })),
    mails: mails.filter(([, , sent]) => minutesOf(sent) < minute || (sent === "12:55" && minute === minutesOf(sent))).map(([kind, name, sent]) => ({ kind, gate: name, at: iso(sent) }))
  };
}
