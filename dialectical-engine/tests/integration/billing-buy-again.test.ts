import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decimalToMicros, foldSubscription } from "@debateai/billing-core";
import { startBillingHarness, type BillingHarness } from "../support/billingHarness.js";
import { testBillingPolicy } from "../support/billingFixtures.js";
import { seedNetopiaSubscription } from "../support/billingSubscriptionFixtures.js";
import { readSubscriptionView } from "../../apps/api/src/billing/subscription-view.js";
import { subscriptionEvent } from "../../apps/api/src/billing/rows.js";

/*
 * A person whose only plan is one of another payment system (on the live site: a plan bought on NETOPIA's sandbox
 * before the switch to live payments) can buy a new plan. That plan can never be renewed, upgraded, un-cancelled or
 * re-carded where it is no longer served, so the new plan replaces it from the moment the new plan's first payment is
 * made. The harness pays in NETOPIA's sandbox, so here the other system's plan is one of NETOPIA's live environment.
 */

let h: BillingHarness;
beforeAll(async () => { h = await startBillingHarness(); }, 120_000);
afterAll(async () => { await h?.stop(); });

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** A paid PLUS plan of the other payment system, five days into its month, with its first entitlement row. */
const otherSystemPlan = (ownerRef: string) => seedNetopiaSubscription(h.database.pool, {
  ownerRef, planId: "PLUS", activatedAt: new Date(h.clock.now.getTime() - 5 * DAY), taxCountry: "RO",
  paymentEnvironment: "live", recordsKey: h.recordsKey
});
const eventsOf = (subscriptionId: string) => h.repository.subscriptionEvents(subscriptionId);
const stateOf = async (subscriptionId: string) => foldSubscription(await eventsOf(subscriptionId));
const view = (ownerRef: string) => readSubscriptionView({
  billing: h.repository, policy: testBillingPolicy, paymentEnvironment: "sandbox"
}, ownerRef, h.clock.now);
const inForce = (ownerRef: string) => h.entitlements.current(ownerRef, h.clock.now);
/** Every outbox job that names this plan or its first charge: a refund, an invoice, a credit note or a mail. */
const jobsFor = async (plan: Readonly<{ subscriptionId: string; initialChargeId: string }>) =>
  [...await h.outboxRows(plan.subscriptionId), ...await h.outboxRows(plan.initialChargeId)];

describe("a new purchase beside a live plan of another payment system", () => {
  it("is quoted and checked out, and its payment ends the old plan, activates the new one and refunds nothing", async () => {
    const ownerRef = randomUUID();
    const old = await otherSystemPlan(ownerRef);
    expect(await view(ownerRef)).toMatchObject({ plan_id: "PLUS", status: "ACTIVE", can_buy_new: true, renews_on: null });
    const bought = await h.activate({ ownerRef, planId: "PRO" });
    // The new plan is active; its payment is kept.
    expect(await stateOf(bought.subscriptionId)).toMatchObject({ status: "ACTIVE", planId: "PRO", paymentEnvironment: "sandbox" });
    expect(await h.eventKinds(bought.chargeId)).not.toContain("REFUND_REQUESTED");
    // The old plan ended in the same transaction, with an existing cause and the precise reason beside it.
    const oldEvents = await eventsOf(old.subscriptionId);
    expect(oldEvents.map((event) => event.kind)).toEqual(["CREATED", "ACTIVATED", "ENDED"]);
    expect(oldEvents.at(-1)).toMatchObject({
      data: { cause: "CANCEL", reason: "REPLACED_BY_NEW_PURCHASE", replaced_by: bought.subscriptionId }
    });
    const activated = (await eventsOf(bought.subscriptionId)).find((event) => event.kind === "ACTIVATED")!;
    expect(oldEvents.at(-1)!.at.getTime()).toBe(activated.at.getTime());
    expect(await stateOf(old.subscriptionId)).toMatchObject({ status: "ENDED", endedCause: "CANCEL" });
    // Nothing real was paid for the old plan in this system: no refund, invoice, credit note or mail for it.
    expect(await jobsFor(old)).toEqual([]);
    // The new plan's welcome mail goes out as for any first purchase.
    expect((await h.outboxRows(bought.subscriptionId)).map((job) => job.payload.template)).toContain("M1");
    // The entitlement is the new plan's alone: the old plan's end wrote no row of its own.
    expect(await h.entitlementRows(ownerRef)).toEqual([
      { planId: "PLUS", cause: "SUBSCRIBED", paidThrough: old.periodEnd },
      expect.objectContaining({ planId: "PRO", cause: "SUBSCRIBED" })
    ]);
    expect(await inForce(ownerRef)).toMatchObject({ planId: "PRO", cause: "SUBSCRIBED" });
    expect(await view(ownerRef)).toMatchObject({ plan_id: "PRO", status: "ACTIVE", can_buy_new: false });
  });

  it("keeps the person on the new plan after the old plan's period end: the period-end sweep and the renewal find nothing to do", async () => {
    const ownerRef = randomUUID();
    const old = await otherSystemPlan(ownerRef);
    // The worst case: the old plan had a cancel pending, which the period-end sweep would end with a Free row.
    const written = await stateOf(old.subscriptionId);
    await h.repository.withTransaction((client) => h.repository.appendSubscriptionEvent(client,
      subscriptionEvent(written, "CANCEL_REQUESTED", h.clock.now, { source: "SETTINGS" })));
    const bought = await h.activate({ ownerRef, planId: "PLUS" });
    const oldEvents = await eventsOf(old.subscriptionId);
    const rows = await h.entitlementRows(ownerRef);
    const start = h.clock.now;
    try {
      h.clock.now = new Date(old.periodEnd.getTime() + HOUR);
      await h.maintenance.runOnce();
      await h.renewal.runOnce();
      expect(await eventsOf(old.subscriptionId)).toEqual(oldEvents);
      expect(await h.entitlementRows(ownerRef)).toEqual(rows);
      expect(await inForce(ownerRef)).toMatchObject({ planId: "PLUS", cause: "SUBSCRIBED" });
      expect((await inForce(ownerRef)).paidThrough!.getTime()).toBeGreaterThan(h.clock.now.getTime());
      expect(await stateOf(bought.subscriptionId)).toMatchObject({ status: "ACTIVE" });
      expect(await jobsFor(old)).toEqual([]);
    } finally {
      h.clock.now = start;
    }
  });

  it("keeps the new plan when the sweep ended the old one first: its Free row is followed by the new plan's", async () => {
    const ownerRef = randomUUID();
    const old = await otherSystemPlan(ownerRef);
    const written = await stateOf(old.subscriptionId);
    await h.repository.withTransaction((client) => h.repository.appendSubscriptionEvent(client,
      subscriptionEvent(written, "CANCEL_REQUESTED", h.clock.now, { source: "SETTINGS" })));
    const start = h.clock.now;
    try {
      // The old plan's month is over and the sweep ends it as for any cancel; the person is on Free.
      h.clock.now = new Date(old.periodEnd.getTime() + HOUR);
      await h.maintenance.runOnce();
      expect(await stateOf(old.subscriptionId)).toMatchObject({ status: "ENDED", endedCause: "CANCEL" });
      expect(await inForce(ownerRef)).toMatchObject({ planId: "FREE" });
      // Then the new plan is bought: nothing is left to replace, and it is the plan in force.
      h.clock.advance(HOUR);
      const bought = await h.activate({ ownerRef, planId: "PRO" });
      expect((await eventsOf(old.subscriptionId)).filter((event) => event.kind === "ENDED")).toHaveLength(1);
      expect(await inForce(ownerRef)).toMatchObject({ planId: "PRO", cause: "SUBSCRIBED" });
      h.clock.advance(HOUR);
      await h.maintenance.runOnce();
      expect(await inForce(ownerRef)).toMatchObject({ planId: "PRO" });
      expect(await stateOf(bought.subscriptionId)).toMatchObject({ status: "ACTIVE" });
    } finally {
      h.clock.now = start;
    }
  });

  it("replaces a plan of another system that is behind on payment or paused by a dispute", async () => {
    for (const kind of ["PAST_DUE", "SUSPENDED"] as const) {
      const ownerRef = randomUUID();
      const old = await otherSystemPlan(ownerRef);
      const written = await stateOf(old.subscriptionId);
      await h.repository.withTransaction((client) => h.repository.appendSubscriptionEvent(client,
        subscriptionEvent(written, kind, h.clock.now, {})));
      expect(await view(ownerRef), kind).toMatchObject({ status: kind, can_buy_new: true });
      const bought = await h.activate({ ownerRef });
      expect(await stateOf(old.subscriptionId), kind).toMatchObject({ status: "ENDED", endedCause: "CANCEL" });
      expect(await stateOf(bought.subscriptionId), kind).toMatchObject({ status: "ACTIVE" });
      expect(await inForce(ownerRef), kind).toMatchObject({ planId: "PLUS", cause: "SUBSCRIBED" });
      expect(await jobsFor(old), kind).toEqual([]);
    }
  });

  it("finds its own open checkout beside the old plan: the page is reused, then waited on, and Settings shows the old plan", async () => {
    const ownerRef = randomUUID();
    const userId = randomUUID();
    const old = await otherSystemPlan(ownerRef);
    const first = await h.buy({ ownerRef, userId });
    expect(first.reused).toBe(false);
    // While the new plan is unpaid, the old one is still the person's plan.
    expect((await h.repository.subscriptionForOwner(ownerRef))?.subscriptionId).toBe(old.subscriptionId);
    expect(await view(ownerRef)).toMatchObject({ plan_id: "PLUS", status: "ACTIVE", can_buy_new: true });
    // The same purchase again within 15 minutes: the same page, no second charge.
    h.clock.advance(5 * 60_000);
    const again = await h.buy({ ownerRef, userId });
    expect(again).toMatchObject({ reused: true, chargeId: first.chargeId, subscriptionId: first.subscriptionId });
    // Paid at NETOPIA, not yet decided here: the next try waits on that payment instead of paying twice.
    const charge = (await h.repository.charge(first.chargeId))!;
    h.payments.pay(first.chargeId, { amountMicros: charge.totalMicros, cardCountry: "RO" });
    await expect(h.buy({ ownerRef, userId })).rejects.toMatchObject({ status: 409, code: "CHECKOUT_PENDING", chargeRef: first.chargeId });
    expect((await h.repository.chargesForSubscription(first.subscriptionId)).map((row) => row.kind)).toEqual(["INITIAL"]);
    expect(await stateOf(old.subscriptionId)).toMatchObject({ status: "ACTIVE" });
  });

  it("leaves the old plan exactly as it was when the new checkout is abandoned", async () => {
    const ownerRef = randomUUID();
    const old = await otherSystemPlan(ownerRef);
    const oldEvents = await eventsOf(old.subscriptionId);
    const rows = await h.entitlementRows(ownerRef);
    const plan = await inForce(ownerRef);
    const bought = await h.buy({ ownerRef });
    const start = h.clock.now;
    try {
      // Nobody paid: a day later the sweep abandons the checkout.
      h.clock.now = new Date(start.getTime() + 25 * HOUR);
      await h.maintenance.runOnce();
      expect(await stateOf(bought.subscriptionId)).toMatchObject({ status: "ENDED", endedCause: "ABANDONED" });
      expect(await eventsOf(old.subscriptionId)).toEqual(oldEvents);
      expect(await h.entitlementRows(ownerRef)).toEqual(rows);
      expect(await inForce(ownerRef)).toEqual(plan);
      expect((await h.repository.subscriptionForOwner(ownerRef))?.subscriptionId).toBe(old.subscriptionId);
      expect(await jobsFor(old)).toEqual([]);
    } finally {
      h.clock.now = start;
    }
  });
});

describe("a live plan of this payment system still stops a new purchase", () => {
  it("refuses the quote and the checkout ALREADY_SUBSCRIBED", async () => {
    const ownerRef = randomUUID();
    await h.activate({ ownerRef });
    expect(await view(ownerRef)).toMatchObject({ can_buy_new: false });
    await expect(h.buy({ ownerRef })).rejects.toMatchObject({ status: 409, code: "ALREADY_SUBSCRIBED" });
    // With both kinds of plan, this system's still refuses.
    const both = randomUUID();
    await otherSystemPlan(both);
    await h.activate({ ownerRef: both });
    await expect(h.buy({ ownerRef: both })).rejects.toMatchObject({ status: 409, code: "ALREADY_SUBSCRIBED" });
  });

  it("refunds a first payment that lands beside one ALREADY_SUBSCRIBED, and then ends no other plan", async () => {
    const ownerRef = randomUUID();
    const old = await otherSystemPlan(ownerRef);
    // The checkout opened while the only live plan was the other system's; a plan of this system started meanwhile.
    const bought = await h.buy({ ownerRef });
    const ours = await seedNetopiaSubscription(h.database.pool, {
      ownerRef, planId: "PLUS", activatedAt: h.clock.now, taxCountry: "RO", paymentEnvironment: "sandbox",
      recordsKey: h.recordsKey
    });
    const charge = (await h.repository.charge(bought.chargeId))!;
    h.payments.pay(bought.chargeId, { amountMicros: decimalToMicros(bought.totalDecimal), cardCountry: "RO" });
    await h.settle(bought.chargeId);
    const refunded = (await h.repository.charge(bought.chargeId))!.events.find((event) => event.kind === "REFUND_REQUESTED");
    expect(refunded).toMatchObject({ errorCode: "ALREADY_SUBSCRIBED", amountMicros: charge.totalMicros });
    expect(await stateOf(bought.subscriptionId)).toMatchObject({ status: "ENDED", endedCause: "ABANDONED" });
    // Neither live plan was touched.
    expect(await stateOf(old.subscriptionId)).toMatchObject({ status: "ACTIVE" });
    expect(await stateOf(ours.subscriptionId)).toMatchObject({ status: "ACTIVE" });
  });
});
