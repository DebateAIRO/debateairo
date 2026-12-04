import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BillingPersonAllowanceSource, computeWindows, type EntitlementPort } from "@debateai/billing-core";
import { cancelForOwner } from "../../apps/api/src/billing/subscription-actions.js";
import { testBillingPlans } from "../support/billingFixtures.js";
import { startBillingHarness, type BillingHarness } from "../support/billingHarness.js";
import { subscriptionDeps } from "../support/billingSubscriptionFixtures.js";

/**
 * A MONTH NOBODY PAID FOR GIVES NO QUOTA. While a plan is only kept (a failed renewal
 * being retried, a renewal waiting out an outage, a renewal waiting for its notice), the person may use what was left
 * of the month they paid for, and nothing more: their month is the paid one, made longer, never a new one with the
 * plan's whole quota. The new month's quota starts when the renewal is paid.
 */
let h: BillingHarness;
beforeAll(async () => { h = await startBillingHarness(); });
afterAll(async () => { await h?.stop(); });
beforeEach(() => { h.tax.rateOverride.clear(); h.tax.unavailableCountries.clear(); });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PLUS = testBillingPlans.plans.find((plan) => plan.planId === "PLUS")!;
const FREE = testBillingPlans.plans.find((plan) => plan.planId === "FREE")!;

const windowsThrough = (entitlements: EntitlementPort, ownerRef: string, now: Date) =>
  new BillingPersonAllowanceSource({ entitlements, plans: testBillingPlans, closeBasisPoints: 9_000 }).read(ownerRef, now);
const monthOf = async (ownerRef: string, entitlements: EntitlementPort = h.entitlements, now: Date = h.clock.now) => {
  const month = (await windowsThrough(entitlements, ownerRef, now)).find((window) => window.scope === "PERSON_MONTH")!;
  return { from: month.periodStart, to: month.resetsAt, limitMicros: month.limitMicros };
};
const lastRow = async (ownerRef: string) => (await h.entitlementRows(ownerRef)).at(-1)!;

/** A paid plan, and the month it paid for: from its anchor to its period end. */
async function paidMonth() {
  const paid = await h.activate();
  const from = (await h.entitlements.current(paid.ownerRef, h.clock.now)).periodAnchorAt;
  const to = await h.periodEndOf(paid.subscriptionId);
  expect(await monthOf(paid.ownerRef)).toEqual({ from, to, limitMicros: PLUS.monthlyCreditMicros });
  return { paid, from, to };
}

describe("a plan that is only kept counts against the month that was paid", () => {
  it("failed renewal: the retry days are the paid month made longer, for the API and for the runner's view", async () => {
    // The runner's view reads at the database's own clock, so this plan's month ends about half a day ago for real.
    const real = new Date(Date.now() - 12 * HOUR);
    h.clock.now = new Date(Date.UTC(real.getUTCFullYear(), real.getUTCMonth() - 1, Math.min(real.getUTCDate(), 28),
      real.getUTCHours(), real.getUTCMinutes(), real.getUTCSeconds()));
    const { paid, from, to } = await paidMonth();
    h.clock.now = new Date(to.getTime() + MINUTE);
    h.payments.failNextCharge(paid.subscriptionId, "DECLINED", "20");
    await h.renewal.runOnce();
    const grace = await lastRow(paid.ownerRef);
    expect(grace).toMatchObject({ planId: "PLUS", cause: "PAST_DUE_GRACE" });

    const held = { from, to: grace.paidThrough, limitMicros: PLUS.monthlyCreditMicros };
    expect(await monthOf(paid.ownerRef)).toEqual(held);
    h.clock.now = new Date(to.getTime() + 5 * DAY);
    expect(await monthOf(paid.ownerRef)).toEqual(held);
    expect(await monthOf(paid.ownerRef, h.entitlements.readOnlyPort(), new Date())).toEqual(held);

    // The days and weeks go on counting from the paid month's start, and end with the kept plan.
    const windows = await windowsThrough(h.entitlements, paid.ownerRef, h.clock.now);
    const day = windows.find((window) => window.scope === "PERSON_DAY")!;
    expect((day.periodStart.getTime() - from.getTime()) % DAY).toBe(0);
    expect(day.periodStart.getTime()).toBeLessThanOrEqual(h.clock.now.getTime());
    expect(day.resetsAt.getTime()).toBeGreaterThan(h.clock.now.getTime());
    expect(windows.every((window) => window.resetsAt.getTime() <= grace.paidThrough!.getTime())).toBe(true);
  });

  it("the retry that is paid starts the new month at the renewal date, with the plan's whole quota", async () => {
    const { paid, to } = await paidMonth();
    h.clock.now = new Date(to.getTime() + MINUTE);
    const failedAt = h.clock.now;
    h.payments.failNextCharge(paid.subscriptionId, "DECLINED", "20");
    await h.renewal.runOnce();
    h.clock.now = new Date(failedAt.getTime() + DAY + MINUTE);
    await h.maintenance.runOnce();
    await h.worker.drain(5);
    expect(await lastRow(paid.ownerRef)).toMatchObject({ cause: "RENEWED" });
    const next = computeWindows(to, to).month;
    expect(await monthOf(paid.ownerRef)).toEqual({ from: next.start, to: next.end, limitMicros: PLUS.monthlyCreditMicros });
  });

  it("the end of the retries is Free, from that day", async () => {
    const { paid, to } = await paidMonth();
    h.clock.now = new Date(to.getTime() + MINUTE);
    const failedAt = h.clock.now;
    for (const day of [0, 1, 3, 7]) {
      h.clock.now = new Date(failedAt.getTime() + day * DAY + (day === 0 ? 0 : MINUTE));
      h.payments.failNextCharge(paid.subscriptionId, "DECLINED", "20");
      await (day === 0 ? h.renewal.runOnce() : h.maintenance.runOnce());
    }
    expect(await lastRow(paid.ownerRef)).toMatchObject({ planId: "FREE", cause: "ENDED_DUNNING" });
    expect(await monthOf(paid.ownerRef)).toMatchObject({ from: h.clock.now, limitMicros: FREE.monthlyCreditMicros });
  });

  it("a cancel during the retry days is Free, from that moment", async () => {
    const { paid, to } = await paidMonth();
    h.clock.now = new Date(to.getTime() + MINUTE);
    h.payments.failNextCharge(paid.subscriptionId, "DECLINED", "20");
    await h.renewal.runOnce();
    h.clock.now = new Date(to.getTime() + 2 * DAY);
    await cancelForOwner(subscriptionDeps(h.database.pool, { recordsKey: h.recordsKey, tax: h.tax, clock: h.clock.read }), paid.ownerRef);
    expect(await lastRow(paid.ownerRef)).toMatchObject({ planId: "FREE", cause: "ENDED_CANCEL" });
    expect(await monthOf(paid.ownerRef)).toMatchObject({ from: h.clock.now, limitMicros: FREE.monthlyCreditMicros });
  });

  it("the month credit stored for the paid month (after an upgrade) stays the limit through the retry days", async () => {
    const { paid, from, to } = await paidMonth();
    // What an upgrade in the paid month stores: that month's credit, lower than the plan's whole one.
    const stored = 1_100_000;
    h.clock.now = new Date(from.getTime() + 10 * DAY);
    await h.repository.withTransaction((client) => h.entitlements.append(client, {
      ownerRef: paid.ownerRef, planId: "PLUS", periodAnchorAt: from, cause: "UPGRADED", effectiveAt: h.clock.now,
      subscriptionId: paid.subscriptionId, paidThrough: to, monthCreditOverrideMicros: stored
    }));
    expect(await monthOf(paid.ownerRef)).toEqual({ from, to, limitMicros: stored });
    h.clock.now = new Date(to.getTime() + MINUTE);
    h.payments.failNextCharge(paid.subscriptionId, "DECLINED", "20");
    await h.renewal.runOnce();
    const grace = await lastRow(paid.ownerRef);
    expect(grace).toMatchObject({ cause: "PAST_DUE_GRACE" });
    expect(await monthOf(paid.ownerRef)).toEqual({ from, to: grace.paidThrough, limitMicros: stored });
  });

  it("a renewal waiting out an outage: the 72 hours are the paid month made longer", async () => {
    h.geo.country = "DE";
    const paid = await h.activate({ country: "DE", cardCountry: "DE" });
    h.geo.country = "RO";
    const from = (await h.entitlements.current(paid.ownerRef, h.clock.now)).periodAnchorAt;
    const to = await h.periodEndOf(paid.subscriptionId);
    h.tax.unavailableCountries.add("DE");
    // Inside the lead, minutes before the paid month ends: the row that keeps the plan changes nothing yet.
    h.clock.now = new Date(to.getTime() - 2 * MINUTE);
    await h.renewal.renew(paid.subscriptionId).catch(() => undefined);
    const pending = await lastRow(paid.ownerRef);
    expect(pending).toMatchObject({ planId: "PLUS", cause: "RENEWAL_PENDING" });
    expect(await monthOf(paid.ownerRef)).toEqual({ from, to, limitMicros: PLUS.monthlyCreditMicros });
    h.clock.now = new Date(to.getTime() + 2 * DAY);
    expect(await monthOf(paid.ownerRef)).toEqual({ from, to: pending.paidThrough, limitMicros: PLUS.monthlyCreditMicros });
  });

  it("a renewal waiting for its notice: the wait is the paid month made longer", async () => {
    const { paid, from, to } = await paidMonth();
    h.tax.rateOverride.set("RO", 2_000);
    h.clock.now = new Date(to.getTime() - 2 * MINUTE);
    expect(await h.renewal.renew(paid.subscriptionId)).toBe("postponed");
    const postponed = await lastRow(paid.ownerRef);
    expect(postponed).toMatchObject({ planId: "PLUS", cause: "RENEWAL_POSTPONED" });
    expect(postponed.paidThrough!.getTime()).toBeGreaterThan(to.getTime() + DAY);
    h.clock.now = new Date(to.getTime() + DAY);
    expect(await monthOf(paid.ownerRef)).toEqual({ from, to: postponed.paidThrough, limitMicros: PLUS.monthlyCreditMicros });
  });
});
