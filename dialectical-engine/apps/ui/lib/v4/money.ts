import {
  RUN_CONTINUE_NO_ROOM,
  RUN_NOT_CONTINUABLE,
  RUN_PAUSED_UNTIL_RESET,
  type ContractClient,
  type MonthPause,
  type RunProjection,
  type RunQuotaExpected,
  type StartStepRoom,
  type TypicalShare,
  type UsageBorrow
} from "@debateai/contract";
import { contractClient } from "../contractClient.js";
import { throughSignIn } from "../signInAgain.js";
import { readAskRoom, type AskRoom, type AskRoomQuery } from "../billing/room.js";
import { dateLocale, formatDate, formatNumber } from "../i18n/translate.js";
import { CLOCK_24H } from "./clock.js";
import { sharedUsageRead } from "./usageRead.js";

/*
 * The money rule (owner, 31 Oct 2026; dig model revision, "The money rule"), as the V4 pages say it. Users see shares
 * of their quota, never prices: every line here is a percentage of a window or a reset time, read from the API's own
 * words (contract W2-7), never worked out on the page.
 *  - before a dig: its share of today (`dig_share_percent`, the approved line "v4.dig.quotaShare");
 *  - before a new question: its share of today (`start_share_percent`);
 *  - new questions and digs wait for the day, week or month reset (`new_starts: BLOCKED_UNTIL_RESET`); running work goes on;
 *  - running work that went past the day or week borrowed from the next one (`borrowed`), and the page says so;
 *  - at the month wall a running debate pauses (`month_pause`) and the person presses Continue once the month resets.
 * Nothing is kept in the browser.
 */

/** One line to show: its catalogue key and the values its placeholders take. */
export type MoneyLine = Readonly<{ key: string; values: Readonly<Record<string, string | number>> }>;

const PERSON_SCOPES = ["PERSON_DAY", "PERSON_WEEK", "PERSON_MONTH"] as const;
type PersonScope = (typeof PERSON_SCOPES)[number];

function personScope(scope: string | null | undefined): PersonScope | null {
  return (PERSON_SCOPES as readonly string[]).includes(scope ?? "") ? (scope as PersonScope) : null;
}

/** journey-f15: the one 24-hour clock form of every V4 page (lib/v4/clock.ts). */
export { CLOCK_24H };

/**
 * A reset as people read it (journey-f15, owner's screen review 3 Nov): the clock time for a day's reset ("08:00", never
 * "02:00 AM"), the weekday and the clock time for a week's ("Monday 09:00", public-d3), and the day for a month's
 * ("December 1": a month resets as it starts, so its lines say "on"). A month pause is written the same way (journey-f22,
 * "Paused until 1 December"; the wave-2 checks, 4 Nov).
 */
export function resetText(iso: string, scope: PersonScope | "MONTH_PAUSE", locale: string): string {
  return scope === "PERSON_DAY"
    ? formatDate(locale, iso, CLOCK_24H)
    : scope === "MONTH_PAUSE"
      ? formatDate(locale, iso, { day: "numeric", month: "long" })
      : scope === "PERSON_WEEK"
        ? formatDate(locale, iso, { weekday: "long", ...CLOCK_24H })
        : formatDate(locale, iso, { day: "numeric", month: "long" });
}

/** The values of a reset line: `{time}` for a day's or a week's reset, `{date}` for a month's (journey-f15). */
function resetValues(iso: string, scope: PersonScope, locale: string): MoneyLine["values"] {
  const text = resetText(iso, scope, locale);
  return scope === "PERSON_MONTH" ? { date: text } : { time: text };
}

/**
 * The quota window a share is of (read-f19, public-f14, map-f33). The room read may name it in an optional `share_scope`
 * (not in the contract yet; the stand-in shows it on its draft view): the window that will actually stop this person, so a
 * share reads "of this week" when the week is the limit that applies. Without it the page says what the server measures
 * today (apps/api ask-room.ts moneyRuleMembers): Free's share is of its month (its only window), every other plan's of today.
 */
export const SHARE_SCOPE_FIELD = "share_scope";
export type SharePeriod = PersonScope;

export function sharePeriodOf(room: AskRoom | null): SharePeriod {
  const named = room === null ? null : (room as AskRoom & Readonly<Record<string, unknown>>)[SHARE_SCOPE_FIELD];
  const scope = personScope(typeof named === "string" ? named : null);
  if (scope !== null) return scope;
  return room?.plan_id === "FREE" ? "PERSON_MONTH" : "PERSON_DAY";
}

/**
 * Before a dig: "This dig uses about {percent}% of today. …" (approved), when the room read for the dig says a share.
 * V4 start step, Task 79b (owner answer Q19 of 4 Nov: "a dig's share follows a combine"): with `paths`, the number of paths a path
 * debate's dig will look into, and the read's share for each path count (`dig_share_by_paths`, entry i - 1 for i paths, the
 * server's own figures), that count's share (a count outside them reads the nearest entry, as `startPathsShare` does); otherwise, an
 * R22 dig's read included, today's single `dig_share_percent`, as before.
 */
export function digShareLine(room: AskRoom | null, paths?: number): MoneyLine | null {
  const byPaths = room?.dig_share_by_paths;
  const percent = paths === undefined || byPaths === undefined || byPaths.length === 0 || !Number.isFinite(paths)
    ? digUpToPercent(room) ?? undefined
    : typicalWholePercent(digTypicalShare(room, paths), true) ?? byPaths[Math.min(byPaths.length, Math.max(1, Math.trunc(paths))) - 1];
  return percent === undefined || percent <= 0 ? null : Object.freeze({ key: "v4.dig.quotaShare", values: { percent } });
}

/**
 * Before a new question: its share, when the room read says one: "… of today", or of the window it is measured against
 * (read-f19, public-f14: "… of this month" on Free, "… of this week" when the server names the week).
 * V4 start step, Task 69 (choose-f14: one share line, the same unit on step 1 and step 2): with the plan's own Free mark
 * (`freePlan`, the page's planIsFree, read-f3) the unit is step 2's, decided by that mark alone: "… of this month" on Free,
 * "… of today" otherwise. Without it (today's callers) the room read's window stands, as above.
 */
export function startShareLine(room: AskRoom | null, freePlan?: boolean): MoneyLine | null {
  const percent = startOwnPercent(room) ?? undefined;
  if (percent === undefined || percent <= 0) return null;
  const period: SharePeriod = freePlan === undefined ? sharePeriodOf(room) : freePlan ? "PERSON_MONTH" : "PERSON_DAY";
  return Object.freeze({ key: period === "PERSON_DAY" ? "v4.room.startShare" : `v4.room.startShare.${period}`, values: { percent } });
}

/**
 * A typical share as the whole percent the page's numbers beside the line show (the meter, a "+4%" mark, a button's "up to
 * 6%"), so they agree with the line: of today on a plan with a day, else of the month; `high` picks the figure the runs rarely
 * go past, for the words "up to". At least 1; null without a share to say.
 */
export function typicalWholePercent(share: TypicalShare | null | undefined, high: boolean): number | null {
  if (share === null || share === undefined) return null;
  const ofDay = share.day_permille !== undefined && share.day_high_permille !== undefined;
  const permille = ofDay ? (high ? share.day_high_permille! : share.day_permille!) : (high ? share.month_high_permille : share.month_permille);
  return permille > 0 ? Math.max(1, Math.round(permille / 10)) : null;
}

/** A read's own typical share for a dig or a new question; null on a read that carries none (team funding, an older server). */
function ownTypicalShare(room: AskRoom | null, kind: "dig" | "start"): TypicalShare | null {
  if (room === null || "funding" in room) return null;
  return (kind === "dig" ? room.dig_typical_share : room.start_typical_share) ?? null;
}

/**
 * A share in tenths of a percent as the typical line writes it: one decimal below 10% ("0.6"), whole from 10% ("12"), in the
 * page's own number form ("0,6" in Romanian).
 */
export function sharePermilleText(permille: number, locale: string): string {
  const percent = permille / 10;
  return percent < 10
    ? formatNumber(dateLocale(locale), percent, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    : formatNumber(dateLocale(locale), Math.round(percent), { maximumFractionDigits: 0 });
}

/**
 * Whom a sentence before Start speaks of: a new question ("debate"), a dig of the person's own debate ("dig", which adds "You can still
 * finish your report."), or a dig of someone else's public debate ("publicDig": a dig's words, without the report's line).
 */
export type ShareSentenceKind = "debate" | "dig" | "publicDig";

/**
 * Before a new question or a dig. Measured from five or more finished debates of its kind (MEASURED, or a server that names no basis):
 * what such runs usually take of this month, and of today on a plan with a day, and the most they rarely go past, of the month:
 * "Usually about 1.2% of this month (5.4% of today), rarely more than 2.0%." (Free: the month alone; a public dig's line as a new
 * question's). A first estimate for its kind (FIRST): the range of the month it will use, "This debate will use between 0.8% and 2.4% of
 * your month. It is a first estimate for this kind of debate." ("This dig …" for a dig). A dig of the person's own debate keeps "You can
 * still finish your report." Null without a share to say.
 */
export function typicalShareLine(share: TypicalShare | null | undefined, kind: ShareSentenceKind, locale: string): MoneyLine | null {
  if (share === null || share === undefined) return null;
  if (share.basis === "FIRST") {
    if (!(share.month_high_permille > 0)) return null;
    const low = sharePermilleText(Math.min(share.month_low_permille ?? share.month_permille, share.month_permille), locale);
    const high = sharePermilleText(Math.max(share.month_high_permille, share.month_permille), locale);
    return Object.freeze({
      key: kind === "dig" ? "v4.share.first.dig" : kind === "publicDig" ? "v4.share.first.publicDig" : "v4.share.first.debate",
      values: { low, high }
    });
  }
  if (!(share.month_permille > 0)) return null;
  const dig = kind === "dig";
  const month = sharePermilleText(share.month_permille, locale);
  const high = sharePermilleText(Math.max(share.month_high_permille, share.month_permille), locale);
  if (share.day_permille === undefined || !(share.day_permille > 0)) {
    return Object.freeze({ key: dig ? "v4.share.typical.digMonth" : "v4.share.typical.month", values: { month, high } });
  }
  return Object.freeze({
    key: dig ? "v4.share.typical.digDay" : "v4.share.typical.day",
    values: { month, day: sharePermilleText(share.day_permille, locale), high }
  });
}

/**
 * The typical share of a new question of `paths` paths: the room read's start step's own for that count (`typical_share_by_paths`,
 * entry i - 1 for i paths; a count outside them reads the nearest entry, as `startPathsShare` does), else the read's own
 * (`start_typical_share`). Null when the server sent neither: the page then shows today's line.
 */
export function startTypicalShare(room: AskRoom | null, paths: number | null): TypicalShare | null {
  const byPaths = room?.start_step?.typical_share_by_paths;
  if (byPaths !== undefined && byPaths.length > 0 && paths !== null && Number.isFinite(paths)) {
    return byPaths[Math.min(byPaths.length, Math.max(1, Math.trunc(paths))) - 1] ?? null;
  }
  return room === null || "funding" in room ? null : room.start_typical_share ?? null;
}

/** A dig's typical share for `paths` paths (`dig_typical_share_by_paths`, as `startTypicalShare` reads), else the read's own. */
export function digTypicalShare(room: AskRoom | null, paths?: number): TypicalShare | null {
  if (room === null || "funding" in room) return null;
  const byPaths = room.dig_typical_share_by_paths;
  if (byPaths !== undefined && byPaths.length > 0 && paths !== undefined && Number.isFinite(paths)) {
    return byPaths[Math.min(byPaths.length, Math.max(1, Math.trunc(paths))) - 1] ?? null;
  }
  return room.dig_typical_share ?? null;
}

/**
 * V4 start step, Task 69 (journey-f8, read-d5, the owner's 2-second request): how long a share change shows its grey
 * "+4%" / "−2%" after the number rolls to its new value. The one place this time lives (the bar, the rows, a dig's tray).
 */
export const SHARE_DELTA_SHOW_MS = 2_000;

/**
 * Task 69: the share of today (Free: of its month) a debate of `paths` paths takes, from the room read's start step
 * (`share_by_paths`, entry i - 1 for i paths, the server's own figures). A count outside 1..widest reads the nearest entry.
 * Null without the start step or its shares (an internal grant, billing off): the page then shows no share.
 */
export function startPathsShare(step: StartStepRoom | null, paths: number): number | null {
  if (!Number.isFinite(paths)) return null;
  // The typical share of that count, when the read carries one per count: the same figure the line beside it says.
  const typical = step?.typical_share_by_paths;
  const fromTypical = typical === undefined || typical.length === 0 ? null
    : typicalWholePercent(typical[Math.min(typical.length, Math.max(1, Math.trunc(paths))) - 1], false);
  if (fromTypical !== null) return fromTypical;
  const shares = step?.share_by_paths;
  if (shares === undefined || shares.length === 0) return null;
  return shares[Math.min(shares.length, Math.max(1, Math.trunc(paths))) - 1] ?? null;
}

/** A new question's own share as a whole percent: the read's typical one when it carries one, else `start_share_percent`. Null without. */
export function startOwnPercent(room: AskRoom | null): number | null {
  const percent = typicalWholePercent(ownTypicalShare(room, "start"), false) ?? room?.start_share_percent;
  return percent === undefined || percent <= 0 ? null : percent;
}

/** A dig's own "up to" share as a whole percent: the read's typical high one when it carries one, else `dig_share_percent`. Null without. */
export function digUpToPercent(room: AskRoom | null): number | null {
  const percent = typicalWholePercent(ownTypicalShare(room, "dig"), true) ?? room?.dig_share_percent;
  return percent === undefined || percent <= 0 ? null : percent;
}

/**
 * Task 69 (choose-f14, journey-f8): step 2's one share line, "about 18% of today", on Free "about 16% of this month". The
 * period is named once, here; never a price and never what would be left (r2-2). Null without a share or at 0.
 */
export function startPathsShareLine(percent: number | null, freePlan: boolean): MoneyLine | null {
  if (percent === null || !(percent > 0)) return null;
  return Object.freeze({ key: freePlan ? "v4.start.share.month" : "v4.start.share.day", values: { percent } });
}

/** Task 69 (journey-f8): a share change as its grey mark, "+4%" or "−2%" (the real minus sign); null when nothing changed. */
export function shareDeltaLine(delta: number): MoneyLine | null {
  if (!Number.isFinite(delta) || delta === 0) return null;
  return Object.freeze({ key: delta > 0 ? "v4.start.shareUp" : "v4.start.shareDown", values: { percent: Math.abs(delta) } });
}

/**
 * Task 69 (choose-f7, owner answer Q7): the true share after a change of path count (`from` → `to`, each read as
 * `startPathsShare` reads it) and the change, for the shares beside combine ("Combining frees 1 path (about 15%, −3%)") and
 * look wider ("Look wider: 7 paths (about 24%, +6%)"). Null without the start step or its shares.
 */
export function startShareChange(step: StartStepRoom | null, from: number, to: number): Readonly<{ percent: number; delta: number }> | null {
  const before = startPathsShare(step, from);
  const after = startPathsShare(step, to);
  return before === null || after === null ? null : Object.freeze({ percent: after, delta: after - before });
}

/** New starts wait for the reset of a full day, week or month: the line with the reset time; null otherwise. */
export function startsWaitLine(room: AskRoom | null, locale: string): MoneyLine | null {
  if (room === null || room.new_starts !== "BLOCKED_UNTIL_RESET" || room.resets_at === null) return null;
  const scope = personScope(room.scope);
  if (scope === null) return null;
  return Object.freeze({ key: `v4.money.startsWait.${scope}`, values: resetValues(room.resets_at, scope, locale) });
}

/** A person window that holds new questions and digs until its reset. */
export type LimitWindow = Readonly<{ scope: PersonScope; at: string; free: boolean }>;

/**
 * public-f24 (owner's screen review, 3 Nov): the person window that holds new questions and digs until its reset, whichever
 * server switch is in force. Under the money rule the room read says so itself (`new_starts`); an older server answers a
 * FULL person window with its reset (and would queue the question for it). Never a team's window under the older switch
 * (its own sentences), nor a wait for the person's own running debates (no reset to name). Null while new starts can go.
 */
export function limitWindowOf(room: AskRoom | null): LimitWindow | null {
  if (room === null || room.resets_at === null) return null;
  const scope = personScope(room.scope);
  if (scope === null) return null;
  const held = room.new_starts === "BLOCKED_UNTIL_RESET"
    || (room.room === "FULL" && !("funding" in room) && room.waits_for !== "OWN_DEBATES");
  return held ? Object.freeze({ scope, at: room.resets_at, free: room.plan_id === "FREE" }) : null;
}

/**
 * public-f24: the V4 pages' one set of limit messages. A held person window reads the same V4 line under either server
 * switch ("You've used what today allows. New questions and digs can start after 08:00. …"), never the older "your
 * debate will start by itself at {time}. Or upgrade…" sentences (nothing starts by itself, journey-f15). Null when no
 * person window holds new starts: the page's other room notices (nearly full, a waiting question) stay as they are.
 */
export function limitLine(room: AskRoom | null, locale: string): MoneyLine | null {
  const held = limitWindowOf(room);
  return held === null ? null : Object.freeze({ key: `v4.money.startsWait.${held.scope}`, values: resetValues(held.at, held.scope, locale) });
}

/**
 * V4 start step, Task 56c (item public-f25; owner answer Q20 B: only a debate's very first report uses the kept reserve): a further
 * report on a public debate (after a visitor's report, or a second one) uses the quota and waits for the reset like digs, "and their
 * button says when they can run": "This report can start after 08:00." (a day's or a week's reset), "… on 1 December." (a month's).
 * Only when the page is sure: the debate is public (`isPublic`), the server said this press would not be its first report
 * (`firstReportLeft` false, the owner's investigation read, Task 56b; true or not said: the first report goes ahead), and a person
 * window holds new starts. The words say when, never what is left and never a price. Null otherwise.
 */
export function reportWaitLine(input: Readonly<{ room: AskRoom | null; isPublic: boolean; firstReportLeft: boolean | null; locale: string }>): MoneyLine | null {
  if (!input.isPublic || input.firstReportLeft !== false) return null;
  const held = limitWindowOf(input.room);
  return held === null ? null : Object.freeze({ key: `v4.report.waits.${held.scope}`, values: resetValues(held.at, held.scope, input.locale) });
}

/**
 * Task 56c: while this debate's report waits for the reset, the month line's last sentence ("You can still write your report.") is
 * untrue here, so the month line goes without it, with the same date; a day's and a week's line say nothing of the report.
 */
export function limitLineWhileReportWaits(line: MoneyLine, reportWaits: boolean): MoneyLine {
  return reportWaits && line.key === "v4.money.startsWait.PERSON_MONTH"
    ? Object.freeze({ key: "v4.money.startsWait.PERSON_MONTH_NO_REPORT", values: line.values })
    : line;
}

/**
 * dig-f5: a dig's own share, from its own check with the server (the room read for that dig). The page's main read is for
 * the dig it would send now; this reads another kind (a whole path or one open question while picks wait). Null when it
 * cannot be read or names no share. It costs no AI call and no quota.
 */
export async function readDigShare(query: AskRoomQuery, client: Pick<ContractClient, "getAskRoom"> = contractClient): Promise<number | null> {
  return digUpToPercent(await readDigRoom(query, client));
}

/**
 * dig-f11 / map-f9: the dig's room read again (the same question as the page's own read), after something used quota, so
 * a dig button greys as soon as new digs wait for a reset, not after a refused press. Null when it cannot be read.
 */
export function readDigRoom(query: AskRoomQuery, client: Pick<ContractClient, "getAskRoom"> = contractClient): Promise<AskRoom | null> {
  return readAskRoom(client, query);
}

/**
 * The ask page's step 1 (ask-f18, ask-d4 C): when new questions wait for a reset, the ONE line above the question box,
 * naming the window that binds — "You've used today's quota. New questions start after 08:00." (a clock time), or this
 * week's or this month's quota (Free counts by the month) "… start on 1 December." (a date). null otherwise. public-f24:
 * the same held window as every other V4 limit line, whichever server switch is in force. The box keeps the person's
 * words; holding Next and "Just answer it" until then is the step-1 buttons' own rule.
 */
export function usedUpLine(room: AskRoom | null, locale: string): MoneyLine | null {
  const held = limitWindowOf(room);
  if (held === null) return null;
  const values: MoneyLine["values"] = held.scope === "PERSON_DAY"
    ? { time: resetText(held.at, held.scope, locale) }
    : { date: formatDate(locale, held.at, { day: "numeric", month: "long" }) };
  return Object.freeze({ key: `v4.ask.usedUp.${held.scope}`, values });
}

/** The usage area's borrow notices: what running work used of tomorrow's or next week's allowance, day first. */
export function borrowLines(borrowed: readonly UsageBorrow[] | undefined): readonly MoneyLine[] {
  const order: Readonly<Record<UsageBorrow["scope"], number>> = { PERSON_DAY: 0, PERSON_WEEK: 1 };
  const byScope = new Map<UsageBorrow["scope"], number>();
  for (const borrow of borrowed ?? []) {
    // Several runs may have borrowed from the same window: the notice says the window's whole share once (at most 100).
    byScope.set(borrow.scope, Math.min(100, (byScope.get(borrow.scope) ?? 0) + borrow.percent));
  }
  return Object.freeze([...byScope.entries()]
    .sort(([a], [b]) => order[a] - order[b])
    .map(([scope, percent]) => Object.freeze({ key: `v4.money.borrowed.${scope}`, values: { percent } })));
}

/** The borrow notices of the person's usage read; none when it cannot be read (billing off, a local site, a failure). */
export async function readBorrowed(client: Pick<ContractClient, "getBillingUsage"> = contractClient): Promise<readonly UsageBorrow[]> {
  try {
    // The same read as the header's circle at the same quota moment (lib/v4/usageRead.ts).
    const usage = await sharedUsageRead(client);
    return "borrowed" in usage && usage.borrowed !== undefined ? usage.borrowed : [];
  } catch {
    return [];
  }
}

/** The month pause of a running debate, or null. */
export function monthPauseOf(run: RunProjection): MonthPause | null {
  return run.month_pause ?? null;
}

export type ContinueOutcome =
  | Readonly<{ kind: "CONTINUING" }>
  /** Pressed before the month reset: nothing changed; the page says from when it can continue. */
  | Readonly<{ kind: "TOO_EARLY"; until: string }>
  | Readonly<{ kind: "FAILED" }>;

/**
 * Continue on a month-paused debate: POST /v1/runs/{id}/continue, through the typed client (R22 W3-8: the route is
 * registered; the client sends the CSRF header as its other writes do). Pressed before the month reset the API refuses
 * with its reset (`until`), answered as data. True resume: finished work is never paid for again. Never throws.
 */
export async function continueRun(runId: string, client: Pick<ContractClient, "continueRun"> = contractClient): Promise<ContinueOutcome> {
  const outcome = await sendContinue(runId, client);
  // Task 57g: a failed debate's own two refusals never answer a month-paused one; if they did, they would read as before (FAILED).
  return outcome.kind === "NOT_CONTINUABLE" || outcome.kind === "NO_ROOM" ? { kind: "FAILED" } : outcome;
}

/**
 * V4 start step, Task 57g (the owner's 7 Nov answers: "continue where it broke, and not charge the customer again"): the same Continue on
 * the person's own FAILED debate, "Continue where it stopped". Besides the month pause's answers, the API refuses a failed debate it cannot
 * continue (NOT_CONTINUABLE: the page reads the debate again and the button goes) and one with no room left for the rest (NO_ROOM: the
 * usual quota words). Nothing changed either way. Anything else it cannot use (an upload switching, 503 RUN_CONTINUE_TRY_AGAIN; a lost
 * connection) is FAILED: the person may press again. Never throws.
 */
export type StoppedContinueOutcome = ContinueOutcome | Readonly<{ kind: "NOT_CONTINUABLE" }> | Readonly<{ kind: "NO_ROOM" }>;

export function continueStopped(runId: string, client: Pick<ContractClient, "continueRun"> = contractClient): Promise<StoppedContinueOutcome> {
  return sendContinue(runId, client);
}

/** POST /v1/runs/{id}/continue once, through the typed client (its 409 bodies come back as data); every answer named. Never throws. */
async function sendContinue(runId: string, client: Pick<ContractClient, "continueRun">): Promise<StoppedContinueOutcome> {
  try {
    const answer = await throughSignIn(async () => client.continueRun(runId), { again: { call: "continueRun", args: [runId] } });
    if ("state" in answer && answer.state === "CONTINUING") return { kind: "CONTINUING" };
    if ("error" in answer && answer.error === RUN_PAUSED_UNTIL_RESET) return { kind: "TOO_EARLY", until: answer.until };
    if ("error" in answer && answer.error === RUN_NOT_CONTINUABLE) return { kind: "NOT_CONTINUABLE" };
    if ("error" in answer && answer.error === RUN_CONTINUE_NO_ROOM) return { kind: "NO_ROOM" };
    return { kind: "FAILED" };
  } catch {
    return { kind: "FAILED" };
  }
}

/**
 * A finished debate's or dig's share of its owner's month (`quota_share_basis_points` of its run read: 320 is 3.2%), as one
 * line with one decimal; a share under 0.1% says "less than 0.1%". Nothing when the read carries no share. Never an amount.
 */
export function runShareLine(basisPoints: number | null | undefined, dig: boolean, locale: string): MoneyLine | null {
  if (!isBasisPoints(basisPoints)) return null;
  if (basisPoints < 10) return { key: dig ? "v4.share.digUsedTiny" : "v4.share.debateUsedTiny", values: {} };
  return { key: dig ? "v4.share.digUsed" : "v4.share.debateUsed", values: { percent: basisPointsText(basisPoints, locale) } };
}

/**
 * Before the person sends a version of their dig for the check again: what the press is expected to take of their month (the dig check's
 * read: 320 basis points is 3.2%), in the finished line's form, one decimal, "less than 0.1%" below it. Null when the server cannot say,
 * so the page says that it cannot. Never an amount.
 */
export function digCheckShareLine(basisPoints: number | null | undefined, locale: string): MoneyLine | null {
  if (!isBasisPoints(basisPoints)) return null;
  if (basisPoints < 10) return { key: "v4.digCheck.shareTiny", values: {} };
  return { key: "v4.digCheck.share", values: { percent: basisPointsText(basisPoints, locale) } };
}

function isBasisPoints(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Basis points as the finished line writes a share: one decimal ("3.2"; 320 basis points), in the page's own number form. */
function basisPointsText(basisPoints: number, locale: string): string {
  return formatNumber(dateLocale(locale), Math.round(basisPoints / 10) / 10, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** Whether a stored expected figure has anything to say: a measured one its typical share, a first estimate its high one. */
function expectedSays(expected: RunQuotaExpected | null | undefined): expected is RunQuotaExpected {
  if (expected === null || expected === undefined) return false;
  return expected.basis === "FIRST" ? expected.month_high_permille > 0 : expected.month_permille > 0;
}

/** The expected figure's own values, as the sentence before Start said them: "about {expected}", or "between {low} and {high}". */
function expectedValues(expected: RunQuotaExpected, locale: string): Readonly<Record<string, string>> {
  if (expected.basis !== "FIRST") return { expected: sharePermilleText(expected.month_permille, locale) };
  return {
    low: sharePermilleText(Math.min(expected.month_low_permille, expected.month_permille), locale),
    high: sharePermilleText(Math.max(expected.month_high_permille, expected.month_permille), locale)
  };
}

/** A share in tenths of a percent as `sharePermilleText` prints it, in tenths: exact below 10%, the whole percent from 10%. */
function printedTenths(permille: number): number {
  return permille < 100 ? permille : Math.round(permille / 10) * 10;
}

/** The live line while a debate or dig runs, and how full its small bar is (0 to 1, of the expected high figure). */
export type LiveShare = Readonly<{ line: MoneyLine; fill: number; over: boolean }>;

/**
 * While a debate or dig runs, what its own work has used so far (`quota_so_far_basis_points`, read afresh) beside what it was expected to
 * take (`quota_expected`, the figure stored at Start and shown before it): "Used so far: 1.2% of your month, of about 3.0% expected." (a
 * first estimate: "of between 2.0% and 4.5% expected."). Once its use passes the expected high figure the line stays truthful: "Used so
 * far: 5.1% of your month. This debate is taking more than the about 3.0% we expected." Null without both (a team-funded person, a debate
 * asked before the figure was stored, a read that carries no use yet): the page then shows nothing new.
 */
export function liveShareLine(soFarBasisPoints: number | null | undefined, expected: RunQuotaExpected | null | undefined, dig: boolean,
  locale: string): LiveShare | null {
  if (!isBasisPoints(soFarBasisPoints) || !expectedSays(expected)) return null;
  const first = expected.basis === "FIRST";
  const highPermille = Math.max(expected.month_high_permille, expected.month_permille);
  const highBasisPoints = highPermille * 10;
  const tiny = soFarBasisPoints < 10;
  // Past the expected high figure as the line prints both (the use in tenths, the high in tenths below 10% and whole from 10%), so the
  // line never says 3.0% is more than 3.0%, nor 12.0% more than 12%.
  const over = !tiny && Math.round(soFarBasisPoints / 10) > printedTenths(highPermille);
  const values = { ...expectedValues(expected, locale), ...(tiny ? {} : { used: basisPointsText(soFarBasisPoints, locale) }) };
  const key = over
    ? (first ? (dig ? "v4.share.live.overBetweenDig" : "v4.share.live.overBetween") : (dig ? "v4.share.live.overAboutDig" : "v4.share.live.overAbout"))
    : tiny ? (first ? "v4.share.live.betweenTiny" : "v4.share.live.aboutTiny")
      : (first ? "v4.share.live.between" : "v4.share.live.about");
  const fill = highBasisPoints <= 0 ? 1 : Math.min(1, soFarBasisPoints / highBasisPoints);
  return Object.freeze({ line: Object.freeze({ key, values }), fill, over });
}

/**
 * How often the live line takes a new figure from the run read the page already makes while a debate runs (no read of its own): a calm
 * pace, and the header's quota circle reads again at the same moments, when the figure moved.
 */
export const LIVE_SHARE_EVERY_MS = 30_000;

/** What a finished debate's or dig's run read says of its share: the whole, its own work's, and what it was expected to take. */
export type RunShareRead = Readonly<{
  basisPoints: number | null;
  ownWorkBasisPoints: number | null;
  expected: RunQuotaExpected | null;
}>;

/**
 * After a debate or dig: what it used of its owner's month. With the figure stored at Start (`quota_expected`) and its own work's share
 * (`quota_own_work_basis_points`, the scope the figure predicts): "This debate used 2.9% of your month's quota. We expected about 3.0%."
 * (a first estimate: "We expected between 2.0% and 4.5%."). A debate that also wrote its report says what the report added, so the two
 * figures add up to the whole and never contradict it: "The report used a further 1.1%." (only when it added something). Without the
 * stored figure (a debate asked before it was stored, a team-funded person): today's one line of the whole. A failed debate never reaches
 * here (its run read carries no share; its own sentences stay). Empty: nothing to say.
 */
export function runShareLines(read: RunShareRead | null, dig: boolean, locale: string): readonly MoneyLine[] {
  if (read === null) return [];
  if (!expectedSays(read.expected) || !isBasisPoints(read.ownWorkBasisPoints)) {
    const whole = runShareLine(read.basisPoints, dig, locale);
    return whole === null ? [] : [whole];
  }
  const own = runShareLine(read.ownWorkBasisPoints, dig, locale)!;
  const expected = Object.freeze({ key: read.expected.basis === "FIRST" ? "v4.share.expectedBetween" : "v4.share.expectedAbout",
    values: expectedValues(read.expected, locale) });
  const added = isBasisPoints(read.basisPoints) ? read.basisPoints - read.ownWorkBasisPoints : 0;
  if (dig || added <= 0) return [own, expected];
  const report = added < 10 ? Object.freeze({ key: "v4.share.reportAddedTiny", values: {} })
    : Object.freeze({ key: "v4.share.reportAdded", values: { percent: basisPointsText(added, locale) } });
  return [own, expected, report];
}

/** How long the page waits before asking again for a share the run read did not carry yet (its last charges still settling). */
export const RUN_SHARE_RETRY_MS = 20_000;
/** How many times it asks in all; then the line simply does not show. */
export const RUN_SHARE_READS_MAX = 6;

/**
 * The run read's share, asked once the answer is served; while the run is not finished yet (its story or closing still being
 * charged) it is asked again later, up to RUN_SHARE_READS_MAX reads. Beside the whole share, its own work's and the figure it was
 * expected at (`runShareLines`). `null` members: nothing to show of them. Never throws.
 */
export async function readRunShare(runId: string, client: Pick<ContractClient, "readRun"> = contractClient):
  Promise<RunShareRead & Readonly<{ final: boolean }>> {
  try {
    const run = await Promise.resolve().then(() => client.readRun(runId));
    return { basisPoints: run.quota_share_basis_points ?? null, ownWorkBasisPoints: run.quota_own_work_basis_points ?? null,
      expected: run.quota_expected ?? null, final: run.state === "SETTLED" || run.state === "FAILED" };
  } catch {
    return { basisPoints: null, ownWorkBasisPoints: null, expected: null, final: false };
  }
}
