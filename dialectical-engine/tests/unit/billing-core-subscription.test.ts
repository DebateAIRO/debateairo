import { describe, expect, it } from "vitest";
import {
  entitlementPlanOf,
  foldSubscription,
  SUBSCRIPTION_EVENT_KINDS,
  type SubscriptionEvent,
  type SubscriptionEventKind
} from "@debateai/billing-core";

const SUBSCRIPTION = "5f0a4e6c-0b3a-4c55-9b1e-7d2f00000001";
const OWNER = "5f0a4e6c-0b3a-4c55-9b1e-7d2f00000002";
const anchor = new Date("2026-01-31T10:00:00.000Z");
let sequence = 0;

function event(
  kind: SubscriptionEventKind,
  overrides: Partial<Omit<SubscriptionEvent, "kind">> = {}
): SubscriptionEvent {
  sequence += 1;
  return {
    eventId: `00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
    subscriptionId: SUBSCRIPTION,
    ownerRef: OWNER,
    kind,
    at: new Date(anchor.getTime() + sequence * 1_000),
    planId: "PLUS",
    periodAnchorAt: null,
    cardTokenId: null,
    data: {},
    ...overrides
  };
}

const created = (): SubscriptionEvent => event("CREATED", { data: { payment_provider: "netopia", payment_environment: "sandbox" } });
/** An old row (spec 2026-10-05 §2.5.5): a CREATED of the previous card processor's era, read as its provider. */
const oldCreated = (): SubscriptionEvent => event("CREATED", { data: { xmoney_environment: "stage" } });
const activated = (): SubscriptionEvent => event("ACTIVATED", {
  at: anchor, periodAnchorAt: anchor, data: { announced_total_micros: 24_200_000 }
});
const ended = (cause: string): SubscriptionEvent => event("ENDED", { data: { cause } });
const fold = (...events: SubscriptionEvent[]) => foldSubscription(events);
const illegal = expect.objectContaining({ code: "BILLING_SUBSCRIPTION_EVENTS_INVALID" });

describe("P2 — subscription fold: the legal paths", () => {
  it("CREATED → ACTIVATED gives the first anchored month and the announced total", () => {
    const createdOnly = fold(created());
    expect(createdOnly.status).toBe("CREATED");
    expect(entitlementPlanOf(createdOnly)).toBe("FREE");
    const state = fold(created(), activated());
    expect(state).toMatchObject({
      status: "ACTIVE", planId: "PLUS",
      announcedTotalMicros: 24_200_000, activatedAt: anchor, cancelRequested: false, retryIndex: 0,
      paymentProvider: "netopia", paymentEnvironment: "sandbox", cardTokenId: null
    });
    expect(state.currentPeriodStart?.toISOString()).toBe("2026-01-31T10:00:00.000Z");
    expect(state.currentPeriodEnd?.toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(entitlementPlanOf(state)).toBe("PLUS");
  });

  it("RENEWED advances one anchored month; RENEWAL_POSTPONED does not move the period", () => {
    const postponed = fold(created(), activated(), event("RENEWAL_POSTPONED", { data: { until: "2026-03-10T10:00:00.000Z" } }));
    expect(postponed.currentPeriodEnd?.toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(postponed.renewalPostponedUntil?.toISOString()).toBe("2026-03-10T10:00:00.000Z");
    const renewed = fold(created(), activated(), event("RENEWAL_POSTPONED", { data: { until: "2026-03-10T10:00:00.000Z" } }), event("RENEWED"));
    expect(renewed.currentPeriodStart?.toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(renewed.currentPeriodEnd?.toISOString()).toBe("2026-03-31T10:00:00.000Z");
    expect(renewed.renewalPostponedUntil).toBeNull();
  });

  it("takes the new period from RENEWED's data when P11 wrote it (R-23)", () => {
    const state = fold(created(), activated(), event("RENEWED", {
      data: { charge_id: "c".repeat(32), period_start: "2026-02-28T10:00:00.000Z", period_end: "2026-03-31T10:00:00.000Z" }
    }), event("RENEWED", {
      data: { charge_id: "d".repeat(32), period_start: "2026-03-31T10:00:00.000Z", period_end: "2026-04-30T10:00:00.000Z" }
    }));
    expect(state.currentPeriodStart?.toISOString()).toBe("2026-03-31T10:00:00.000Z");
    expect(state.currentPeriodEnd?.toISOString()).toBe("2026-04-30T10:00:00.000Z");
  });

  it("RENEWAL_NOTICE_SENT records the new announced total and when it was sent (A7)", () => {
    const state = fold(created(), activated(), event("RENEWAL_NOTICE_SENT", {
      data: { announced_total_micros: 24_400_000, sent_at: "2026-02-17T09:00:00.000Z" }
    }));
    expect(state.announcedTotalMicros).toBe(24_400_000);
    expect(state.lastNoticeAt?.toISOString()).toBe("2026-02-17T09:00:00.000Z");
  });

  it("PAST_DUE keeps the paid plan, counts retries, and RECOVERED advances the period", () => {
    const failing = event("PAST_DUE");
    const pastDue = fold(created(), activated(), failing, event("PAST_DUE"), event("PAST_DUE"));
    expect(pastDue).toMatchObject({ status: "PAST_DUE", retryIndex: 2, pastDueSince: failing.at });
    expect(entitlementPlanOf(pastDue)).toBe("PLUS");
    const recovered = fold(created(), activated(), event("PAST_DUE"), event("PAST_DUE"), event("RECOVERED"));
    expect(recovered).toMatchObject({ status: "ACTIVE", retryIndex: 0, pastDueSince: null });
    expect(recovered.currentPeriodStart?.toISOString()).toBe("2026-02-28T10:00:00.000Z");
  });

  it("the last failed retry ends in Free", () => {
    const state = fold(created(), activated(), event("PAST_DUE"), ended("DUNNING"));
    expect(state).toMatchObject({ status: "ENDED", endedCause: "DUNNING" });
    expect(entitlementPlanOf(state)).toBe("FREE");
  });

  it("UPGRADED changes the plan and keeps the anchor", () => {
    const state = fold(created(), activated(), event("UPGRADED", { planId: "PRO", data: { announced_total_micros: 60_500_000 } }));
    expect(state).toMatchObject({ planId: "PRO", announcedTotalMicros: 60_500_000 });
    expect(state.currentPeriodStart?.toISOString()).toBe("2026-01-31T10:00:00.000Z");
    expect(entitlementPlanOf(state)).toBe("PRO");
  });

  it("DOWNGRADE_SCHEDULED waits; at the renewal DOWNGRADED switches the plan and RENEWED moves the period", () => {
    const upgrade = () => event("UPGRADED", { planId: "MAX", data: { announced_total_micros: 242_000_000, quote_ref: "q" } });
    const schedule = () => event("DOWNGRADE_SCHEDULED", { planId: "PRO", data: { announced_total_micros: 60_500_000 } });
    const scheduled = fold(created(), activated(), upgrade(), schedule());
    expect(scheduled).toMatchObject({ planId: "MAX", scheduledDowngradePlanId: "PRO", announcedTotalMicros: 60_500_000 });
    const switched = fold(created(), activated(), upgrade(), schedule(),
      event("DOWNGRADED", { planId: "PRO", data: { charge_id: "e".repeat(32) } }));
    expect(switched).toMatchObject({ planId: "PRO", scheduledDowngradePlanId: null, status: "ACTIVE" });
    expect(switched.currentPeriodEnd?.toISOString()).toBe("2026-02-28T10:00:00.000Z");
    const renewed = fold(created(), activated(), upgrade(), schedule(),
      event("DOWNGRADED", { planId: "PRO", data: { charge_id: "e".repeat(32) } }),
      event("RENEWED", { planId: "PRO", data: { charge_id: "e".repeat(32), period_start: "2026-02-28T10:00:00.000Z", period_end: "2026-03-31T10:00:00.000Z" } }));
    expect(renewed).toMatchObject({ planId: "PRO", scheduledDowngradePlanId: null });
    expect(renewed.currentPeriodStart?.toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(renewed.currentPeriodEnd?.toISOString()).toBe("2026-03-31T10:00:00.000Z");
    expect(entitlementPlanOf(renewed)).toBe("PRO");
  });

  it("a downgrade can land on a recovered retry: DOWNGRADED then RECOVERED out of PAST_DUE", () => {
    const state = fold(created(), activated(),
      event("UPGRADED", { planId: "PRO", data: { announced_total_micros: 60_500_000 } }),
      event("DOWNGRADE_SCHEDULED", { planId: "PLUS", data: { announced_total_micros: 24_200_000 } }),
      event("PAST_DUE", { planId: "PRO", data: { attempt: 1 } }),
      event("DOWNGRADED", { planId: "PLUS" }),
      event("RECOVERED", { planId: "PLUS", data: { period_start: "2026-02-28T10:00:00.000Z", period_end: "2026-03-31T10:00:00.000Z" } }));
    expect(state).toMatchObject({ status: "ACTIVE", planId: "PLUS", scheduledDowngradePlanId: null, retryIndex: 0, pastDueSince: null });
    expect(state.currentPeriodEnd?.toISOString()).toBe("2026-03-31T10:00:00.000Z");
  });

  it("a PAST_DUE plan recovers at the scheduled lower plan in ONE event, moving the period once (D6a P11a's write)", () => {
    const state = fold(created(), activated(),
      event("UPGRADED", { planId: "PRO", data: { announced_total_micros: 60_500_000 } }),
      event("DOWNGRADE_SCHEDULED", { planId: "PLUS", data: { announced_total_micros: 24_200_000 } }),
      event("PAST_DUE", { planId: "PRO", data: { attempt: 1 } }),
      event("RECOVERED", { planId: "PLUS", data: { period_start: "2026-02-28T10:00:00.000Z", period_end: "2026-03-31T10:00:00.000Z" } }));
    expect(state).toMatchObject({ status: "ACTIVE", planId: "PLUS", scheduledDowngradePlanId: null, retryIndex: 0, pastDueSince: null });
    expect(state.currentPeriodStart?.toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(state.currentPeriodEnd?.toISOString()).toBe("2026-03-31T10:00:00.000Z");
    expect(entitlementPlanOf(state)).toBe("PLUS");
  });

  it("never dates a period by when its event was written: renewals retried for 72 h (RULINGS-R2 Q-1)", () => {
    const periodEnd = new Date("2026-02-28T10:00:00.000Z");
    // NETOPIA or the tax service was down at the period end; the renewal went through 71 hours later.
    const renewed = fold(created(), activated(), event("RENEWED", { at: new Date(periodEnd.getTime() + 71 * 3_600_000) }));
    expect(renewed.currentPeriodStart?.toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(renewed.currentPeriodEnd?.toISOString()).toBe("2026-03-31T10:00:00.000Z");
    // No outcome after 72 hours: dunning starts from that moment, and the period still does not move.
    const dunningFrom = new Date(periodEnd.getTime() + 72 * 3_600_000);
    const pastDue = fold(created(), activated(), event("PAST_DUE", { at: dunningFrom }));
    expect(pastDue).toMatchObject({ status: "PAST_DUE", pastDueSince: dunningFrom, retryIndex: 0 });
    expect(pastDue.currentPeriodEnd?.toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(entitlementPlanOf(pastDue)).toBe("PLUS");
    const recovered = fold(created(), activated(), event("PAST_DUE", { at: dunningFrom }),
      event("RECOVERED", { at: new Date(dunningFrom.getTime() + 3 * 86_400_000) }));
    expect(recovered.currentPeriodStart?.toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(recovered.currentPeriodEnd?.toISOString()).toBe("2026-03-31T10:00:00.000Z");
  });

  it("a live plan paid with a card from a blocked country ends as CANCEL without a request (P9b)", () => {
    const state = fold(created(), activated(), event("ENDED", { data: { cause: "CANCEL", reason: "CARD_COUNTRY_BLOCKED" } }));
    expect(state).toMatchObject({ status: "ENDED", endedCause: "CANCEL" });
    expect(entitlementPlanOf(state)).toBe("FREE");
  });

  it("a live plan of another payment system ends as CANCEL without a request when a new purchase replaces it", () => {
    const replaced = () => event("ENDED", { data: { cause: "CANCEL", reason: "REPLACED_BY_NEW_PURCHASE", replaced_by: "new-plan" } });
    // ACTIVE, PAST_DUE and SUSPENDED (whose dispute belongs to the other system): none of them needs a cancel request.
    for (const before of [[], [event("PAST_DUE")], [event("SUSPENDED")], [event("CANCEL_REQUESTED")]]) {
      const state = fold(created(), activated(), ...before, replaced());
      expect(state).toMatchObject({ status: "ENDED", endedCause: "CANCEL" });
      expect(entitlementPlanOf(state)).toBe("FREE");
    }
    // Nothing follows it, and a checkout that never paid is abandoned, never replaced.
    expect(() => fold(created(), activated(), replaced(), event("RESUMED"))).toThrow(illegal);
    expect(() => fold(created(), replaced())).toThrow(illegal);
  });

  it("notices land on ACTIVE and PAST_DUE alike", () => {
    const state = fold(created(), activated(), event("PAST_DUE"), event("RENEWAL_NOTICE_SENT", {
      data: { announced_total_micros: 24_400_000 }
    }));
    expect(state).toMatchObject({ status: "PAST_DUE", announcedTotalMicros: 24_400_000 });
    expect(state.lastNoticeAt).not.toBeNull();
  });

  it("cancel keeps the plan until ENDED(CANCEL); a revoke clears the request", () => {
    const requested = fold(created(), activated(), event("CANCEL_REQUESTED"));
    expect(requested).toMatchObject({ status: "ACTIVE", cancelRequested: true });
    expect(entitlementPlanOf(requested)).toBe("PLUS");
    expect(fold(created(), activated(), event("CANCEL_REQUESTED"), event("CANCEL_REVOKED")).cancelRequested).toBe(false);
    const cancelled = fold(created(), activated(), event("CANCEL_REQUESTED"), ended("CANCEL"));
    expect(cancelled).toMatchObject({ status: "ENDED", endedCause: "CANCEL" });
    expect(entitlementPlanOf(cancelled)).toBe("FREE");
  });

  it("withdrawal, a dispute and erasure each leave the paid plan", () => {
    expect(entitlementPlanOf(fold(created(), activated(), event("WITHDRAWN")))).toBe("FREE");
    const suspended = fold(created(), activated(), event("SUSPENDED"));
    expect(suspended.status).toBe("SUSPENDED");
    expect(entitlementPlanOf(suspended)).toBe("FREE");
    expect(fold(created(), activated(), event("SUSPENDED"), event("RESUMED")).status).toBe("ACTIVE");
    expect(fold(created(), activated(), event("SUSPENDED"), ended("DISPUTE"))).toMatchObject({ status: "ENDED", endedCause: "DISPUTE" });
    expect(fold(created(), activated(), event("ERASURE_STOPPED"))).toMatchObject({ status: "ENDED", endedCause: "ERASURE" });
    expect(fold(created(), event("ERASURE_STOPPED"))).toMatchObject({ status: "ENDED", endedCause: "ERASURE" });
  });

  it("an ABANDONED start re-activates on a late payment (A8c)", () => {
    const abandoned = fold(created(), ended("ABANDONED"));
    expect(abandoned).toMatchObject({ status: "ENDED", endedCause: "ABANDONED" });
    const late = fold(created(), ended("ABANDONED"), activated());
    expect(late).toMatchObject({ status: "ACTIVE", endedCause: null });
  });

  it("keeps the payment system the subscription was created in, for life (an old row reads as its old provider)", () => {
    expect(fold(created(), activated(), event("RENEWED")))
      .toMatchObject({ paymentProvider: "netopia", paymentEnvironment: "sandbox" });
    const live = fold(event("CREATED", { data: { xmoney_environment: "live" } }), activated(), event("RENEWED"));
    expect(live).toMatchObject({ paymentProvider: "xmoney", paymentEnvironment: "live" });
  });

  it("leaves PAST_DUE by every exit D6a/D6b write, and SUSPENDED by erasure (spec §2.8: every transition)", () => {
    const pastDue = () => [created(), activated(), event("PAST_DUE")] as const;
    expect(fold(...pastDue(), event("CANCEL_REQUESTED"))).toMatchObject({ status: "PAST_DUE", cancelRequested: true });
    expect(fold(...pastDue(), event("CANCEL_REQUESTED"), ended("CANCEL"))).toMatchObject({ status: "ENDED", endedCause: "CANCEL" });
    expect(fold(...pastDue(), event("WITHDRAWN")).status).toBe("WITHDRAWN");
    expect(fold(...pastDue(), event("SUSPENDED")).status).toBe("SUSPENDED");
    expect(fold(...pastDue(), event("ERASURE_STOPPED"))).toMatchObject({ status: "ENDED", endedCause: "ERASURE" });
    expect(fold(...pastDue(), event("ENDED", { data: { cause: "CANCEL", reason: "CARD_COUNTRY_BLOCKED" } })))
      .toMatchObject({ status: "ENDED", endedCause: "CANCEL" });
    expect(fold(created(), activated(), event("SUSPENDED"), event("ERASURE_STOPPED")))
      .toMatchObject({ status: "ENDED", endedCause: "ERASURE" });
  });

  it("W7 (P2-I10): a deletion scheduled while SUSPENDED stops the renewal too, and a resumed plan keeps that stop", () => {
    const stopped = fold(created(), activated(), event("SUSPENDED"), event("CANCEL_REQUESTED", { data: { source: "ACCOUNT_ERASURE" } }));
    expect(stopped).toMatchObject({ status: "SUSPENDED", cancelRequested: true });
    // Won after the deletion was cancelled: the plan resumes, runs to its period end, and is not renewed.
    const resumed = fold(created(), activated(), event("SUSPENDED"), event("CANCEL_REQUESTED"), event("RESUMED"));
    expect(resumed).toMatchObject({ status: "ACTIVE", cancelRequested: true });
    expect(fold(created(), activated(), event("SUSPENDED"), event("CANCEL_REQUESTED"), ended("DISPUTE")))
      .toMatchObject({ status: "ENDED", endedCause: "DISPUTE" });
    // The erasure's commit still ends it.
    expect(fold(created(), activated(), event("SUSPENDED"), event("CANCEL_REQUESTED"), event("ERASURE_STOPPED")))
      .toMatchObject({ status: "ENDED", endedCause: "ERASURE" });
  });
});

describe("P2 — subscription fold: illegal histories are refused", () => {
  it.each([
    ["nothing at all", () => fold()],
    ["a first event that is not CREATED", () => fold(activated())],
    ["CREATED twice", () => fold(created(), created())],
    ["a renewal before activation", () => fold(created(), event("RENEWED"))],
    ["RENEWED that changes the plan", () => fold(created(), activated(), event("RENEWED", { planId: "PRO" }))],
    ["DOWNGRADED with nothing scheduled", () => fold(created(), activated(), event("DOWNGRADED", { planId: "PLUS" }))],
    ["an ACTIVE renewal at the scheduled plan without DOWNGRADED first", () => fold(created(), activated(),
      event("UPGRADED", { planId: "PRO", data: { announced_total_micros: 60_500_000 } }),
      event("DOWNGRADE_SCHEDULED", { planId: "PLUS", data: { announced_total_micros: 24_200_000 } }),
      event("RENEWED", { planId: "PLUS" }))],
    ["RECOVERED at a plan neither current nor scheduled", () => fold(created(), activated(), event("PAST_DUE"),
      event("RECOVERED", { planId: "PRO" }))],
    ["a renewal that does not continue the period", () => fold(created(), activated(), event("RENEWED", {
      data: { period_start: "2026-03-01T10:00:00.000Z", period_end: "2026-03-31T10:00:00.000Z" }
    }))],
    ["a renewal period that ends when it starts", () => fold(created(), activated(), event("RENEWED", {
      data: { period_start: "2026-02-28T10:00:00.000Z", period_end: "2026-02-28T10:00:00.000Z" }
    }))],
    ["ENDED(CANCEL) without a request", () => fold(created(), activated(), ended("CANCEL"))],
    ["ENDED(CANCEL) for any other reason without a request", () => fold(created(), activated(), event("ENDED", {
      data: { cause: "CANCEL", reason: "SOMETHING_ELSE" }
    }))],
    ["a postponement while PAST_DUE", () => fold(created(), activated(), event("PAST_DUE"), event("RENEWAL_POSTPONED", {
      data: { until: "2026-03-10T10:00:00.000Z" }
    }))],
    ["RESUMED without a suspension", () => fold(created(), activated(), event("RESUMED"))],
    ["ENDED(DUNNING) while paid up", () => fold(created(), activated(), ended("DUNNING"))],
    ["ENDED(ERASURE) instead of ERASURE_STOPPED", () => fold(created(), activated(), ended("ERASURE"))],
    ["an unknown cause", () => fold(created(), activated(), ended("BORED"))],
    ["anything after WITHDRAWN", () => fold(created(), activated(), event("WITHDRAWN"), event("RESUMED"))],
    ["re-activation after a real end", () => fold(created(), activated(), event("CANCEL_REQUESTED"), ended("CANCEL"), activated())],
    ["an ACTIVATED without the announced total", () => fold(created(), event("ACTIVATED", { periodAnchorAt: anchor }))],
    ["an event for another subscription", () => fold(created(), activated(), event("RENEWED", { subscriptionId: "5f0a4e6c-0b3a-4c55-9b1e-7d2f00000009" }))],
    ["a revoke with no cancel pending", () => fold(created(), activated(), event("CANCEL_REVOKED"))],
    ["a postponement without a date", () => fold(created(), activated(), event("RENEWAL_POSTPONED"))],
    ["UPGRADED while PAST_DUE", () => fold(created(), activated(), event("PAST_DUE"), event("UPGRADED", {
      planId: "PRO", data: { announced_total_micros: 60_500_000 }
    }))],
    ["DOWNGRADE_SCHEDULED while PAST_DUE", () => fold(created(), activated(),
      event("UPGRADED", { planId: "PRO", data: { announced_total_micros: 60_500_000 } }), event("PAST_DUE"),
      event("DOWNGRADE_SCHEDULED", { planId: "PLUS", data: { announced_total_micros: 24_200_000 } }))],
    ["RENEWED while SUSPENDED", () => fold(created(), activated(), event("SUSPENDED"), event("RENEWED"))],
    ["a CREATED that names no payment system", () => fold(event("CREATED"))],
    ["an old CREATED that names an unknown environment", () => fold(event("CREATED", { data: { xmoney_environment: "sandbox" } }))]
  ])("%s", (_label, run) => {
    expect(run).toThrow(illegal);
  });
});

describe("N7 — NETOPIA subscriptions (spec 2026-10-05 §2.5.5, §2.15.2)", () => {
  const TOKEN_A = ["0b4e2a9c", "6f1d", "4c3e", "9a7b", "2d5f8e1c0a01"].join("-");
  const TOKEN_B = ["0b4e2a9c", "6f1d", "4c3e", "9a7b", "2d5f8e1c0a02"].join("-");
  const TOKEN_C = ["0b4e2a9c", "6f1d", "4c3e", "9a7b", "2d5f8e1c0a03"].join("-");
  const TOKEN_D = ["0b4e2a9c", "6f1d", "4c3e", "9a7b", "2d5f8e1c0a04"].join("-");
  const netopiaCreated = (environment: "sandbox" | "live" = "sandbox"): SubscriptionEvent =>
    event("CREATED", { data: { payment_provider: "netopia", payment_environment: environment } });
  const netopiaActivated = (cardTokenId: string | null = null): SubscriptionEvent => event("ACTIVATED", {
    at: anchor, periodAnchorAt: anchor, cardTokenId, data: { announced_total_micros: 24_200_000 }
  });
  const cardChange = { charge_id: "f".repeat(32), retry_now: false } as const;

  it("takes the provider and the environment from CREATED, and reads an old row as its old provider", () => {
    expect(fold(netopiaCreated("live"))).toMatchObject({ paymentProvider: "netopia", paymentEnvironment: "live", cardTokenId: null });
    expect(fold(netopiaCreated())).toMatchObject({ paymentProvider: "netopia", paymentEnvironment: "sandbox" });
    expect(fold(oldCreated())).toMatchObject({ paymentProvider: "xmoney", paymentEnvironment: "stage", cardTokenId: null });
    expect(SUBSCRIPTION_EVENT_KINDS).toContain("CARD_SAVED");
  });

  it("starts a NETOPIA plan without a card, or with the card its first payment saved", () => {
    expect(fold(netopiaCreated(), netopiaActivated())).toMatchObject({
      status: "ACTIVE", cardTokenId: null, currentPeriodEnd: new Date("2026-02-28T10:00:00.000Z")
    });
    expect(fold(netopiaCreated(), netopiaActivated(TOKEN_A))).toMatchObject({ status: "ACTIVE", cardTokenId: TOKEN_A });
  });

  it("keeps the newest adopting event's card: RENEWED, UPGRADED, CARD_CHANGED and CARD_SAVED", () => {
    const start = (): SubscriptionEvent[] => [netopiaCreated(), netopiaActivated(TOKEN_A)];
    expect(fold(...start(), event("RENEWED", { cardTokenId: TOKEN_B })).cardTokenId).toBe(TOKEN_B);
    // An adopting event without a card keeps the current one.
    expect(fold(...start(), event("RENEWED")).cardTokenId).toBe(TOKEN_A);
    expect(fold(...start(), event("UPGRADED", {
      planId: "PRO", cardTokenId: TOKEN_C, data: { announced_total_micros: 60_500_000 }
    })).cardTokenId).toBe(TOKEN_C);
    expect(fold(...start(), event("CARD_CHANGED", { cardTokenId: TOKEN_D, data: cardChange })))
      .toMatchObject({ cardTokenId: TOKEN_D, status: "ACTIVE" });
    expect(fold(...start(), event("PAST_DUE"), event("CARD_CHANGED", { cardTokenId: TOKEN_D, data: { ...cardChange, retry_now: true } })))
      .toMatchObject({ cardTokenId: TOKEN_D, status: "PAST_DUE" });
  });

  it("CARD_SAVED changes the card and nothing else, while ACTIVE, PAST_DUE or SUSPENDED", () => {
    const active = fold(netopiaCreated(), netopiaActivated());
    const saved = fold(netopiaCreated(), netopiaActivated(), event("CARD_SAVED", { cardTokenId: TOKEN_B }));
    expect(saved).toEqual({ ...active, cardTokenId: TOKEN_B });
    expect(fold(netopiaCreated(), netopiaActivated(), event("PAST_DUE"), event("CARD_SAVED", { cardTokenId: TOKEN_B })))
      .toMatchObject({ status: "PAST_DUE", cardTokenId: TOKEN_B });
    expect(fold(netopiaCreated(), netopiaActivated(), event("SUSPENDED"), event("CARD_SAVED", { cardTokenId: TOKEN_B })))
      .toMatchObject({ status: "SUSPENDED", cardTokenId: TOKEN_B });
  });

  it.each([
    ["a CARD_SAVED without a card", () => fold(netopiaCreated(), netopiaActivated(), event("CARD_SAVED"))],
    ["a CARD_SAVED before the plan starts", () => fold(netopiaCreated(), event("CARD_SAVED", { cardTokenId: TOKEN_A }))],
    ["a CARD_SAVED after the plan ended", () => fold(netopiaCreated(), netopiaActivated(), event("CANCEL_REQUESTED"),
      ended("CANCEL"), event("CARD_SAVED", { cardTokenId: TOKEN_A }))],
    ["a CARD_SAVED that changes the plan", () => fold(netopiaCreated(), netopiaActivated(),
      event("CARD_SAVED", { planId: "PRO", cardTokenId: TOKEN_A }))],
    ["a NETOPIA CARD_CHANGED without the new card", () => fold(netopiaCreated(), netopiaActivated(),
      event("CARD_CHANGED", { data: cardChange }))],
    ["a card on an event that cannot adopt one", () => fold(netopiaCreated(), netopiaActivated(),
      event("PAST_DUE", { cardTokenId: TOKEN_A }))],
    ["a card on CREATED", () => fold(event("CREATED", {
      cardTokenId: TOKEN_A, data: { payment_provider: "netopia", payment_environment: "sandbox" }
    }))],
    ["a card on an old row's plan", () => fold(oldCreated(), activated(), event("CARD_SAVED", { cardTokenId: TOKEN_A }))],
    ["a NETOPIA CREATED naming the old provider's stage", () => fold(event("CREATED", {
      data: { payment_provider: "netopia", payment_environment: "stage" }
    }))],
    ["a CREATED naming the old provider by the new keys", () => fold(event("CREATED", {
      data: { payment_provider: "xmoney", payment_environment: "stage" }
    }))]
  ])("%s", (_label, run) => {
    expect(run).toThrow(illegal);
  });
});
