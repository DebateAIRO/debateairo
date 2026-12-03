import { describe, expect, it } from "vitest";
import {
  BillingPersonAllowanceSource, computePaidWindows, computeWindows, PLAN_KEPT_CAUSES, type EntitlementWindowBasis
} from "@debateai/billing-core";
import { ENTITLEMENT_CAUSES } from "@debateai/db";
import { BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, planById } from "@debateai/register";

/**
 * A MONTH NOBODY PAID FOR GIVES NO QUOTA. A plan that is only kept past the month it paid for (a failed renewal being
 * retried, a renewal waiting out an outage or its notice) stays in that paid month, made longer: what was used since
 * the month started still counts, so only what was left of it can be used. The renewal's payment starts the new month
 * at the renewal date.
 *
 * The plan below is anchored on 15 January 10:00; the month 15 February to 15 March was paid, 15 March to 15 April
 * was not.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const at = (iso: string) => new Date(iso);
const span = (window: { start: Date; end: Date }) => [window.start.toISOString(), window.end.toISOString()];
const anchor = at("2026-01-15T10:00:00.000Z");
const PAID_FROM = "2026-02-15T10:00:00.000Z";
const PAID_TO = "2026-03-15T10:00:00.000Z";
const NEXT_TO = "2026-04-15T10:00:00.000Z";
const after = (from: string | Date, ms: number) => new Date(new Date(from).getTime() + ms);
const kept = (paidThrough: Date) => ({ paidThrough, onlyKept: true });

describe("computePaidWindows: the month a paid plan is measured against", () => {
  it("is the calendar month while that month is paid, and for Free", () => {
    const now = at("2026-03-01T12:00:00.000Z");
    expect(computePaidWindows(anchor, now, { paidThrough: at(PAID_TO), onlyKept: false })).toEqual(computeWindows(anchor, now));
    expect(computePaidWindows(anchor, now, { paidThrough: null, onlyKept: false })).toEqual(computeWindows(anchor, now));
    // Paid for the month now running, on its first day and on its last instant.
    for (const instant of [at(PAID_TO), after(NEXT_TO, -1)]) {
      expect(computePaidWindows(anchor, instant, { paidThrough: at(NEXT_TO), onlyKept: false })).toEqual(computeWindows(anchor, instant));
    }
  });

  it("keeps the paid month running through the retry days, until the kept plan ends", () => {
    // The renewal failed a minute after the paid month ended; the plan is kept for eight more days.
    const until = after(PAID_TO, MINUTE + 8 * DAY);
    for (const now of [after(PAID_TO, MINUTE), after(PAID_TO, 5 * DAY), after(until, -1)]) {
      expect(span(computePaidWindows(anchor, now, kept(until)).month)).toEqual([PAID_FROM, until.toISOString()]);
    }
  });

  it("goes on counting the days and the weeks from the paid month's start, and cuts the last ones where the kept plan ends", () => {
    const until = after(PAID_TO, MINUTE + 8 * DAY);
    // Three days into the retries is day 31 and week 5 of the month that started on 15 February.
    const windows = computePaidWindows(anchor, after(PAID_TO, 3 * DAY + HOUR), kept(until));
    expect(span(windows.day)).toEqual(["2026-03-18T10:00:00.000Z", "2026-03-19T10:00:00.000Z"]);
    expect(span(windows.week)).toEqual(["2026-03-15T10:00:00.000Z", "2026-03-22T10:00:00.000Z"]);
    const last = computePaidWindows(anchor, after(until, -MINUTE / 2), kept(until));
    expect(last.day.end).toEqual(until);
    expect(last.week.end).toEqual(until);
    expect(last.month.end).toEqual(until);
  });

  it("changes nothing in the minutes before the paid month ends, when the row that keeps the plan is already written", () => {
    for (const until of [after(PAID_TO, 72 * HOUR), after(PAID_TO, 8 * DAY)]) {
      const now = after(PAID_TO, -4 * MINUTE);
      expect(computePaidWindows(anchor, now, kept(until))).toEqual(computeWindows(anchor, now));
    }
  });

  it("never turns a long wait into a paid month: a kept plan stays in the paid month whatever its end", () => {
    // Kept past the end of the unpaid month (a notice wait followed by retries, say).
    const until = after(NEXT_TO, 3 * DAY);
    for (const now of [after(PAID_TO, MINUTE), after(PAID_TO, 20 * DAY)]) {
      expect(span(computePaidWindows(anchor, now, kept(until)).month)).toEqual([PAID_FROM, until.toISOString()]);
    }
  });

  it("treats any paid row that ends inside the month the same: an upgrade paid while its renewal waits", () => {
    const until = after(PAID_TO, 72 * HOUR);
    const now = after(PAID_TO, 2 * HOUR);
    expect(span(computePaidWindows(anchor, now, { paidThrough: until, onlyKept: false }).month)).toEqual([PAID_FROM, until.toISOString()]);
  });

  it("follows the anchor's day through short months", () => {
    // Anchored on the 31st: the paid month is 28 February to 31 March.
    const late = at("2026-01-31T09:00:00.000Z");
    const until = at("2026-04-08T09:01:00.000Z");
    expect(span(computePaidWindows(late, at("2026-04-02T00:00:00.000Z"), kept(until)).month))
      .toEqual(["2026-02-28T09:00:00.000Z", until.toISOString()]);
  });

  it("falls back on the calendar month when there is no month before, and at the kept plan's last instant", () => {
    const first = at("2026-01-20T00:00:00.000Z");
    expect(computePaidWindows(anchor, first, { paidThrough: at("2026-01-25T00:00:00.000Z"), onlyKept: false }))
      .toEqual(computeWindows(anchor, first));
    // Read exactly at its end, the month still closes after `now`.
    const until = after(PAID_TO, 8 * DAY);
    const last = computePaidWindows(anchor, until, kept(until)).month;
    expect(span(last)).toEqual([PAID_FROM, NEXT_TO]);
  });

  it("refuses an instant before the anchor and a date that is not one, as computeWindows does", () => {
    expect(() => computePaidWindows(anchor, at("2026-01-01T00:00:00.000Z"), kept(at(PAID_TO))))
      .toThrowError(expect.objectContaining({ code: "BILLING_WINDOW_BEFORE_ANCHOR" }));
    expect(() => computePaidWindows(anchor, at("2026-03-01T00:00:00.000Z"), kept(new Date(Number.NaN))))
      .toThrowError(expect.objectContaining({ code: "BILLING_WINDOW_INPUT_INVALID" }));
  });

  it("names exactly the three causes the database lets extend a paid plan", () => {
    expect([...PLAN_KEPT_CAUSES].sort()).toEqual(["PAST_DUE_GRACE", "RENEWAL_PENDING", "RENEWAL_POSTPONED"]);
    for (const cause of PLAN_KEPT_CAUSES) expect(ENTITLEMENT_CAUSES).toContain(cause);
  });
});

describe("BillingPersonAllowanceSource: a kept plan's limits", () => {
  const plans = billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.sourceRef);
  const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const until = after(PAID_TO, MINUTE + 8 * DAY);
  const read = (entitlement: EntitlementWindowBasis, now: Date) =>
    new BillingPersonAllowanceSource({ entitlements: { current: async () => entitlement }, plans, closeBasisPoints: 9_500 }).read(OWNER, now);
  const basis = { planId: "PLUS" as const, periodAnchorAt: anchor, monthCreditOverrideMicros: null };

  it("gives the retry days the paid month's own windows and the plan's own limits", async () => {
    const now = after(PAID_TO, 2 * DAY);
    const windows = await read({ ...basis, cause: "PAST_DUE_GRACE", paidThrough: until }, now);
    const plus = planById(plans, "PLUS");
    expect(windows.map((window) => [window.scope, window.periodStart.toISOString(), window.resetsAt.toISOString()])).toEqual([
      ["PERSON_DAY", "2026-03-17T10:00:00.000Z", "2026-03-18T10:00:00.000Z"],
      ["PERSON_WEEK", "2026-03-15T10:00:00.000Z", "2026-03-22T10:00:00.000Z"],
      ["PERSON_MONTH", PAID_FROM, until.toISOString()]
    ]);
    expect(windows.at(-1)!.limitMicros).toBe(plus.monthlyCreditMicros);
    // The same row once the renewal is paid: the new month, from the renewal date.
    const renewed = await read({ ...basis, cause: "RENEWED", paidThrough: at(NEXT_TO) }, now);
    expect(renewed.at(-1)).toMatchObject({ periodStart: at(PAID_TO), resetsAt: at(NEXT_TO), limitMicros: plus.monthlyCreditMicros });
  });

  it("keeps the month credit stored for the paid month (an upgrade's prorated credit) as the limit", async () => {
    const windows = await read({ ...basis, monthCreditOverrideMicros: 1_100_000, cause: "PAST_DUE_GRACE", paidThrough: until }, after(PAID_TO, DAY));
    expect(windows.map((window) => window.limitMicros)).toEqual([726_000, 1_100_000, 1_100_000]);
  });

  it("reads a basis that states neither a cause nor an end as before", async () => {
    const now = after(PAID_TO, DAY);
    expect((await read(basis, now)).at(-1)).toMatchObject({ periodStart: at(PAID_TO), resetsAt: at(NEXT_TO) });
  });

  it("measures a kept month against the plans served since the paid month started", async () => {
    const asked: Array<[string, string]> = [];
    const now = after(PAID_TO, DAY);
    const source = new BillingPersonAllowanceSource({
      entitlements: { current: async () => ({ ...basis, cause: "RENEWAL_PENDING", paidThrough: after(PAID_TO, 72 * HOUR) }) },
      plans, closeBasisPoints: 9_500,
      plansInForce: { between: async (from, to) => { asked.push([from.toISOString(), to.toISOString()]); return [plans]; } }
    });
    await source.read(OWNER, now);
    expect(asked).toEqual([[PAID_FROM, now.toISOString()]]);
  });
});
