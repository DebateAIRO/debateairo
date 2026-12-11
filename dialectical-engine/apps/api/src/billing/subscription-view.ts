import { TypedDomainError } from "@debateai/kernel";
import {
  consumerCalendarDay, microsToDecimal, withdrawalDeadline, type SubscriptionState, type WithdrawalDeadline
} from "@debateai/billing-core";
import type { BillingInvoicesResponse, BillingSubscriptionResponse } from "@debateai/contract";
import type { BillingRepository } from "@debateai/db";
import type { BillingPolicy, PlanId } from "@debateai/register";
import { isThisPaymentSystem } from "./outbox.js";
import { blocksNewPurchase } from "./quote.js";
import { renewalLeadMs } from "./renewal-rules.js";
import type { SubscriptionRouteDeps } from "./subscription-deps.js";

export type SubscriptionView = NonNullable<BillingSubscriptionResponse["subscription"]>;
type PaidPlanId = SubscriptionView["plan_id"];

/** A subscription is always on a paid plan (0085 CHECKs plan_id IN PLUS/PRO/MAX); Free is never subscribed. */
export function paidPlanOf(planId: PlanId): PaidPlanId {
  if (planId === "FREE") {
    throw new TypedDomainError("BILLING_SUBSCRIPTION_EVENTS_INVALID", "A subscription event names the Free plan");
  }
  return planId;
}

/** The tax country of the first paid charge, where the withdrawal right is decided (spec §2.5.6). */
export async function initialTaxCountry(
  billing: Pick<BillingRepository, "chargesForSubscription" | "quote">, state: SubscriptionState
): Promise<string | null> {
  const charges = await billing.chargesForSubscription(state.subscriptionId);
  const initial = charges.find((charge) => charge.kind === "INITIAL");
  if (initial === undefined || initial.quoteId === null) return null;
  return (await billing.quote(initial.quoteId, state.ownerRef))?.taxCountry ?? null;
}

type WindowInput = Readonly<{
  state: SubscriptionState; taxCountry: string | null; policy: BillingPolicy; now: Date;
  /**
   * P2-I4 (D5 5h), N8's connectors.paymentEnvironment: the NETOPIA environment this API talks to; a plan of another
   * payment system is never offered a withdrawal, an upgrade or a card change (spec §2.5.4).
   */
  paymentEnvironment: "sandbox" | "live";
}>;

/** Spec §2.5.4: the plan belongs to the payment system this API serves (provider and environment together). */
function served(input: WindowInput): boolean {
  return isThisPaymentSystem(input.state, input.paymentEnvironment);
}

/**
 * The withdrawal deadline while the right is still open (ACTIVE, or SUSPENDED by a payment dispute, a withdrawal
 * country, before it closes, and the plan paid in a payment system this API serves: its refund could not be sent to
 * another one); else null. The right lasts the whole period, so a plan paused by a dispute keeps its
 * window and Settings shows the e-mail route; `recordWithdrawal` itself still takes only an ACTIVE plan.
 */
function openWithdrawal(input: WindowInput): WithdrawalDeadline | null {
  const { state, taxCountry, policy, now } = input;
  if ((state.status !== "ACTIVE" && state.status !== "SUSPENDED") || state.activatedAt === null || taxCountry === null) {
    return null;
  }
  if (!served(input)) return null;
  if (!policy.withdrawalCountries.includes(taxCountry)) return null;
  const deadline = withdrawalDeadline({ activatedAt: state.activatedAt, taxCountry, withdrawalDays: policy.withdrawalDays });
  return now.getTime() < deadline.closesAt.getTime() ? deadline : null;
}

/**
 * The instant the withdrawal right ends, or null when there is none: only while ACTIVE or SUSPENDED, for a tax
 * country in `withdrawalCountries` (every country the site serves), before `withdrawalDeadline`'s close (14 calendar
 * days; a last day on a Saturday, a Sunday or a Romanian public holiday moves to the next working day).
 */
export function withdrawalOpenUntil(input: WindowInput): Date | null {
  return openWithdrawal(input)?.closesAt ?? null;
}

/** The last day of that window in the consumer's calendar, for the "you can withdraw until {date}" line. */
export function withdrawalLastDay(input: WindowInput): string | null {
  return openWithdrawal(input)?.lastDay ?? null;
}

const iso = (value: Date | null): string | null => value === null ? null : value.toISOString();

/**
 * An upgrade is offered only while it can be charged at a prorated price: ACTIVE, below Max, no postponed renewal
 * running, outside the renewal's lead (the quote refuses it there with UPGRADE_NOT_AVAILABLE_NOW), and a NETOPIA plan of
 * the environment this API serves (the upgrade route refuses any other plan NOT_SUBSCRIBED). A plan whose cancel is
 * pending is offered it too: paying undoes the cancel, and these conditions already hold everything the undo of a
 * cancel asks (ACTIVE, this payment system, before the period end).
 */
function upgradeOffered(input: WindowInput): boolean {
  const { state, now } = input;
  return state.status === "ACTIVE" && state.planId !== "MAX" && state.renewalPostponedUntil === null
    && served(input)
    && state.currentPeriodEnd !== null && now.getTime() < state.currentPeriodEnd.getTime() - renewalLeadMs();
}

/**
 * A card change is offered while ACTIVE or PAST_DUE, for a plan of a payment system this API serves (spec §2.5.4).
 * N13's route takes NETOPIA plans only (P2-W3 (a), C-15: offer an action only where its route accepts it), as the
 * upgrade does (N12's ruling).
 */
function cardChangeOffered(input: WindowInput): boolean {
  const { state } = input;
  return (state.status === "ACTIVE" || state.status === "PAST_DUE") && served(input);
}

/**
 * C-15: an undo of a pending cancel is offered only where the revoke route (`revokeCancelForOwner`) accepts it: ACTIVE,
 * the plan paid in a payment system this API serves (spec §2.5.4; D5 5h: another one's cancel stands, NOT_SUBSCRIBED),
 * a cancel pending, and before the period end. A SUSPENDED plan's undo is refused while paused (P2-W10); a PAST_DUE
 * plan's cancel ends it at once, so it never carries one.
 */
function revokeCancelOffered(input: WindowInput): boolean {
  const { state, now } = input;
  return state.status === "ACTIVE" && state.cancelRequested
    && served(input)
    && (state.currentPeriodEnd === null || now.getTime() < state.currentPeriodEnd.getTime());
}

export function subscriptionView(input: WindowInput): SubscriptionView {
  const { state } = input;
  // Only a plan of this payment system is ever charged again here, and only while no cancel is pending: a plan of
  // another system is never renewed nor retried, so no renewal date or total is promised for it.
  const chargeable = served(input) && !state.cancelRequested;
  const renewsOn = state.status === "ACTIVE" && chargeable
    ? state.renewalPostponedUntil ?? state.currentPeriodEnd
    : null;
  // The card page names the total its agreement charges again (spec §2.18): a renewing ACTIVE plan's, and a PAST_DUE
  // plan's whose renewal is still retried (a PAST_DUE cancel ends it at once). The fold holds one after ACTIVATED.
  const chargedAgain = renewsOn !== null || (state.status === "PAST_DUE" && chargeable);
  const withdrawal = openWithdrawal(input);
  return Object.freeze({
    plan_id: paidPlanOf(state.planId),
    status: state.status,
    cancel_requested: state.cancelRequested,
    current_period_end: iso(state.currentPeriodEnd),
    renews_on: iso(renewsOn),
    renewal_total: !chargedAgain || state.announcedTotalMicros === null
      ? null : microsToDecimal(state.announcedTotalMicros),
    currency: state.currency,
    scheduled_downgrade_plan_id: state.scheduledDowngradePlanId === null ? null : paidPlanOf(state.scheduledDowngradePlanId),
    withdrawal_open_until: iso(withdrawal?.closesAt ?? null),
    withdrawal_last_day: withdrawal?.lastDay ?? null,
    // The withdrawal statement names the contract by its plan and the day it started, in the buyer's calendar.
    started_on: state.activatedAt === null || input.taxCountry === null
      ? null : consumerCalendarDay(state.activatedAt, input.taxCountry),
    can_upgrade: upgradeOffered(input),
    can_change_card: cardChangeOffered(input),
    can_revoke_cancel: revokeCancelOffered(input),
    // The quote and the checkout's own rule: only a live plan of this payment system stops a new purchase. A live plan
    // of another one does not, and Settings then says the new plan replaces it from the moment it is paid.
    can_buy_new: !blocksNewPurchase(state, input.paymentEnvironment)
  });
}

export async function readSubscriptionView(
  deps: Pick<SubscriptionRouteDeps, "billing" | "policy" | "paymentEnvironment">, ownerRef: string, now: Date
): Promise<SubscriptionView | null> {
  const state = await deps.billing.subscriptionForOwner(ownerRef);
  if (state === null) return null;
  return subscriptionView({
    state, taxCountry: await initialTaxCountry(deps.billing, state), policy: deps.policy, now,
    paymentEnvironment: deps.paymentEnvironment
  });
}

export async function listInvoices(
  deps: Pick<SubscriptionRouteDeps, "billing">, ownerRef: string
): Promise<BillingInvoicesResponse> {
  const rows = await deps.billing.invoicesForOwner(ownerRef);
  return Object.freeze({
    invoices: [...rows].sort((left, right) => right.at.getTime() - left.at.getTime()).map((row) => Object.freeze({
      number: row.series === null ? row.number : `${row.series}-${row.number}`,
      issued_on: row.at.toISOString().slice(0, 10),
      total: microsToDecimal(row.totalMicros),
      currency: row.currency,
      kind: row.kind,
      url: row.url
    }))
  });
}
