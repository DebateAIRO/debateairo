import { randomUUID } from "node:crypto";
import { computeWindows, microsToDecimal, REPLACED_BY_NEW_PURCHASE } from "@debateai/billing-core";
import type { AcceptanceRepository, BillingRepository, EntitlementRepository } from "@debateai/db";
import type { BillingPolicy } from "@debateai/register";
import { enqueueEmail, type BillingAttachmentKind } from "./email-job.js";
import { blocksNewPurchase, LIVE_SUBSCRIPTION_STATUSES } from "./quote.js";
import { subscriptionEvent } from "./rows.js";
import { APPLIED, type ChargeSettlement, type SettlementPrepared, type SettlementResult } from "./settlement.js";

/** INITIAL: the checkout's first payment activates the plan; the month is anchored at the payment (spec §1.2). */
export function createInitialSettlement(deps: Readonly<{
  repository: Pick<BillingRepository,
    "appendSubscriptionEvent" | "subscriptionsForOwner" | "subscriptionEvents" | "enqueue" | "ownerErasurePending">;
  entitlements: Pick<EntitlementRepository, "append">;
  /**
   * The NETOPIA environment this API pays in: another live plan of this payment system refunds the payment, while a
   * live plan of another payment system is replaced by the new one.
   */
  paymentEnvironment: "sandbox" | "live";
  /**
   * L3a's widened `latest` (D7 #14, ruling Q-3): the Terms acceptance M1 attaches (spec §2.5.10: "the Terms of the
   * accepted version"), by the hash under which L2 archived that text.
   */
  acceptances: Pick<AcceptanceRepository, "latest">;
  policy: BillingPolicy;
  /** R-7: `BillingConnectors.publicAppUrl`. */
  publicAppUrl: string;
}>): ChargeSettlement {
  return Object.freeze<ChargeSettlement>({
    /**
     * Spec §2.5.10 / A26b / D7 #14 / Q-3: the Terms the person ACCEPTED, read before the VERIFY_PAYMENT transaction
     * opens: L3a's `latest` has no transaction-client form, and a pool read under the owner lock would wait for a
     * second connection while the transaction holds one. Acceptance rows only grow, so reading them first changes
     * nothing but which instant "latest" means.
     */
    async prepare(charge): Promise<SettlementPrepared> {
      const accepted = await deps.acceptances.latest(charge.ownerRef, "TERMS");
      return Object.freeze({
        acceptedTerms: Object.freeze(accepted === null ? {} : {
          version: accepted.documentVersion, sha256: accepted.documentSha256, locale: accepted.locale
        })
      });
    },
    async succeeded(context): Promise<SettlementResult> {
      const { subscription, payment, client, now, quote } = context;
      if (payment === null || quote === null) throw new TypeError("BILLING_INITIAL_WITHOUT_TRANSACTION_OR_QUOTE");
      // P15: the one choke point for a payment that arrives during an erasure's grace (a checkout opened before it
      // was scheduled, while the hook failed): nothing is activated and the money goes back in full (RefundDesk).
      if (await deps.repository.ownerErasurePending(context.ownerRef, client)) {
        return Object.freeze({ kind: "REFUND", reason: "SUBSCRIPTION_ENDED" });
      }
      const reactivating = subscription.status === "ENDED" && subscription.endedCause === "ABANDONED";
      if (subscription.status !== "CREATED" && !reactivating) return Object.freeze({ kind: "REFUND", reason: "SUBSCRIPTION_ENDED" });
      // One live plan per owner, on a first activation and a late one alike. Read on this transaction's client, after
      // the owner lock: any competing verify for this owner committed before it released the lock, and under READ
      // COMMITTED this read sees those commits as the pool would, without waiting for a second connection.
      const others = (await deps.repository.subscriptionsForOwner(context.ownerRef, client))
        .filter((other) => other.subscriptionId !== subscription.subscriptionId);
      if (others.some((other) => blocksNewPurchase(other, deps.paymentEnvironment))) {
        return Object.freeze({ kind: "REFUND", reason: "ALREADY_SUBSCRIBED" });
      }
      // A live plan of another payment system can never be renewed, upgraded or changed here, so the new plan replaces
      // it from this payment on: it ends in this transaction. Nothing was paid for it in this system, so no refund,
      // invoice, credit note or mail follows, and it writes no entitlement row: the new plan's row below, effective
      // now, is the one in force, and no later pass acts on an ended plan.
      for (const other of others.filter((candidate) => LIVE_SUBSCRIPTION_STATUSES.has(candidate.status))) {
        await deps.repository.appendSubscriptionEvent(client, subscriptionEvent(other, "ENDED", now, {
          cause: "CANCEL", reason: REPLACED_BY_NEW_PURCHASE, replaced_by: subscription.subscriptionId
        }));
      }
      // A re-activation supersedes any newer checkout still open, so a later payment for it is refused as well.
      for (const other of others.filter((candidate) => candidate.status === "CREATED")) {
        await deps.repository.appendSubscriptionEvent(client, subscriptionEvent(other, "ENDED", now, { cause: "ABANDONED", reason: "SUPERSEDED" }));
      }
      // The month is anchored at the payment: NETOPIA's `occurredAt` (§2.4.3), else now.
      const anchor = payment.occurredAt ?? now;
      const periodEnd = computeWindows(anchor, anchor).month.end;
      await deps.repository.appendSubscriptionEvent(client, {
        eventId: randomUUID(), subscriptionId: subscription.subscriptionId, ownerRef: context.ownerRef, kind: "ACTIVATED",
        at: now, planId: quote.planId, periodAnchorAt: anchor,
        // N10: its card is the token adopted at this decision (spec §2.15.2).
        cardTokenId: payment.cardTokenId,
        data: {
          charge_id: context.charge.chargeId, announced_total_micros: context.charge.totalMicros,
          // Terms §12: this subscriber's recurring net price. Every renewal charges it plus a fresh tax (P11a), never
          // whatever billingPlans says later; only the owner's price-change command, with its notice, moves it.
          recurring_net_micros: quote.netMicros, reactivated: reactivating
        }
      });
      await deps.entitlements.append(client, {
        ownerRef: context.ownerRef, planId: quote.planId, periodAnchorAt: anchor, cause: "SUBSCRIBED",
        effectiveAt: now, subscriptionId: subscription.subscriptionId, paidThrough: periodEnd, monthCreditOverrideMicros: null
      });
      const page = (path: string) => new URL(path, deps.publicAppUrl).toString();
      // Spec §2.5.6: the withdrawal right (and its form) exists for a tax country in `withdrawalCountries`: since the
      // owner's decision of 10 November 2026, every country the site serves.
      const withdrawal = deps.policy.withdrawalCountries.includes(quote.taxCountry);
      // Spec §2.5.10 / A26b / D7 #14 / Q-3: the Terms the person ACCEPTED, named by that acceptance's version, hash
      // and locale (read by `prepare`); P17's resolver attaches the text L2 archived under that hash
      // (apps/ui/legal/archive/<locale>/<sha256>.md) at send time, so an older accepted version is still the one
      // attached. No TERMS row means empty fields and M1 carries the link only; in production that cannot reach here:
      // the billing gate refuses any account with no Terms record, or one below the floor (P8a, L4), so only a test
      // that skips the gate sees it.
      const terms: Readonly<Record<string, string>> = context.prepared?.acceptedTerms ?? {};
      const attachments: Array<Readonly<{ kind: BillingAttachmentKind; fields: Readonly<Record<string, string>> }>> = [
        { kind: "ACCEPTED_TERMS", fields: terms },
        ...(withdrawal ? [{ kind: "WITHDRAWAL_FORM" as const, fields: {} }] : [])
      ];
      // S01-C13 (D-74, B6): M1 is in the checkout's language, which the CREATED event recorded; a later checkout moves
      // the billing profile, so the profile is not read here. A subscription created before that key existed has none
      // and keeps the profile's language (D-06's rule for pre-deploy rows).
      const created = (await deps.repository.subscriptionEvents(subscription.subscriptionId, client))
        .find((event) => event.kind === "CREATED");
      const checkoutLocale = created?.data.locale;
      await enqueueEmail(deps.repository, client, {
        template: "M1", recipient: { kind: "CUSTOMER", customerId: context.customerId }, dedupeRef: subscription.subscriptionId,
        ...(typeof checkoutLocale === "string" ? { locale: checkoutLocale } : {}),
        params: {
          plan: quote.planId, totalAmount: microsToDecimal(context.charge.totalMicros), currency: context.charge.currency,
          renewDate: periodEnd.toISOString(),
          // The Terms online today; the accepted text itself is the attachment, from the archive (Q-3).
          cancelPageUrl: page("/cancel"), termsUrl: page("/terms"),
          // Where a new debate starts: the mail's button takes the buyer back to what they paid for.
          startUrl: page("/new"),
          ...(withdrawal ? { withdrawalDays: String(deps.policy.withdrawalDays) } : {})
        },
        attachments,
        notBefore: now
      });
      return APPLIED;
    },
    /** A declined first payment changes nothing: the CREATED checkout stays, and the person may try again. */
    async failed(): Promise<void> {
      return;
    }
  });
}
