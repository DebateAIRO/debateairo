import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { TypedDomainError } from "@debateai/kernel";
import {
  microsToDecimal, monthCreditInForce, upgradeMonthCreditOverrideMicros, upgradeProrationMicros, type PlansInForcePort,
  type PriceCurrency, type SubscriptionEvent, type SubscriptionState
} from "@debateai/billing-core";
import type { BillingUpgradeQuoteResponse, BillingUpgradeResponse } from "@debateai/contract";
import type { BillingRepository, ChargeRow, EntitlementRepository, QuoteRow } from "@debateai/db";
import { netopiaLanguageOf } from "@debateai/payments-netopia";
import { planById, planNetPrice, type BillingPlans, type PlanId } from "@debateai/register";
import { reuseWindowMs, type ConsentPair } from "./checkout.js";
import {
  assertCurrentAgreement, bestPaymentId, closeUnpaidHostedCharge, hostedStartDeps, paidOrAlmost, readPaymentStatus,
  recordCardAgreement, servedByNetopia, startHostedCharge, stillPayable
} from "./hosted-payment.js";
import { clientIdOf, netopiaNotifyUrl, payerFromProfile, paymentReturnUrl } from "./netopia-payer.js";
import { planName } from "./order-text.js";
import { decidePaymentPlace, decidePaymentRegion, placeRefusal, regionRefusal } from "./place.js";
import { openPaymentUrl, sealBillingProfile, sealQuoteLocation } from "./records.js";
import { BillingRefusal } from "./refusal.js";
import { queueVerifyNow } from "./renewal.js";
import { recurringNetOf, renewalLeadMs, renewalPendingUntil } from "./renewal-rules.js";
import { chargeEvent, newChargeId } from "./rows.js";
import { APPLIED, type ChargeSettlement, type SettlementContext, type SettlementResult } from "./settlement.js";
import { quoteTax, storedTaxContext, type StoredTaxContext } from "./stored-tax-context.js";
import { revokeCancelLocked } from "./subscription-actions.js";
import { appendChecked, lockedSubscription, refuse, type LockedSubscription, type NextEvent } from "./subscription-core.js";
import type { SubscriptionRouteDeps } from "./subscription-deps.js";

/** How long a REQUESTED upgrade with no page yet counts as a start on its way (the call's own time bound). */
const START_IN_FLIGHT_MS = 60_000;


/**
 * An UPGRADE charge belongs to the period it was quoted in: its key runs from the quote's creation to that period's
 * end. It applies only while that period is still the subscription's current one.
 */
export function chargeInCurrentPeriod(
  charge: Pick<ChargeRow, "periodStart" | "periodEnd">, state: SubscriptionState
): boolean {
  return state.currentPeriodStart !== null && state.currentPeriodEnd !== null
    && charge.periodEnd.getTime() === state.currentPeriodEnd.getTime()
    && charge.periodStart.getTime() >= state.currentPeriodStart.getTime();
}

/**
 * The renewal of this period is due, postponed or already charging: inside `renewalLeadMs()` of the period end, a
 * postponed renewal running, or a RENEWAL charge for the next period already there (which needs no two clocks to
 * agree). An upgrade now could race the renewal charge, so it waits for the new period.
 */
function renewalUnderWay(
  state: SubscriptionState, charges: ReadonlyArray<Pick<ChargeRow, "kind" | "periodStart">>, now: Date
): boolean {
  if (state.currentPeriodEnd === null || state.renewalPostponedUntil !== null) return true;
  const end = state.currentPeriodEnd.getTime();
  return now.getTime() >= end - renewalLeadMs()
    || charges.some((charge) => charge.kind === "RENEWAL" && charge.periodStart.getTime() === end);
}

/**
 * The payment gate every card action shares with checkout: re-acceptance (spec §2.3.2), then P8b's country
 * decision on the caller's address and the declared country stored at checkout, then the payment region of the
 * stored address (spec 2026-10-20 §8; never "fix your postcode" to an existing subscriber). Returns the address's
 * country (location evidence for the new quote).
 */
export async function gateCardAction(
  deps: Pick<SubscriptionRouteDeps, "legal" | "geo" | "countryPolicy" | "audit">,
  ownerRef: string, ip: string, context: StoredTaxContext
): Promise<string> {
  if (await deps.legal.requiresReacceptance(ownerRef)) refuse(403, "LEGAL_REACCEPTANCE_REQUIRED");
  const declaredCountry = context.location.country;
  const place = decidePaymentPlace({ geo: deps.geo, policy: deps.countryPolicy, ip, declaredCountry });
  if (place.kind === "REFUSE") throw placeRefusal(place, deps.audit);
  const region = decidePaymentRegion({ policy: deps.countryPolicy, location: context.quoteLocation, postcodeMustFit: false });
  if (region.kind === "REFUSE") throw regionRefusal(region, declaredCountry, deps.audit);
  return place.ipCountry;
}

/**
 * The id of the monthly quote kept beside an UPGRADE quote: always the same id for the same upgrade quote, so the
 * start and the settlement find the row with no column pointing at it. A version 8 UUID (the kind reserved for ids an
 * application computes itself) from a hash of the upgrade quote's id.
 */
export function monthlyQuoteIdOf(upgradeQuoteId: string): string {
  const bytes = createHash("sha256").update(`upgrade-monthly-quote:${upgradeQuoteId}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * The monthly quote kept beside an UPGRADE quote: the higher plan's full month as it was priced and shown with the
 * upgrade (net, tax, total). Null when the upgrade quote has none (it was written before these rows existed). A row
 * that is there but is not this upgrade's monthly quote (another plan, currency or total) is a writer's bug.
 */
export async function monthlyQuoteOf(
  billing: Pick<BillingRepository, "quote">, upgradeQuote: QuoteRow, client: PoolClient
): Promise<QuoteRow | null> {
  const monthly = await billing.quote(monthlyQuoteIdOf(upgradeQuote.quoteId), upgradeQuote.ownerRef, client);
  if (monthly === null) return null;
  if (monthly.kind !== "RENEWAL" || monthly.planId !== upgradeQuote.planId || monthly.currency !== upgradeQuote.currency
    || monthly.totalMicros !== upgradeQuote.recurringTotalMicros) {
    throw new TypedDomainError("BILLING_UPGRADE_MONTHLY_QUOTE_INVALID", "The monthly quote beside an upgrade quote does not match it");
  }
  return monthly;
}

/**
 * Whether paying an upgrade quoted at `quotedAt` also undoes the cancel now pending: only a cancel requested before
 * the quote was made, which the quote's answer told the person the payment would undo (`undoes_cancel`). A cancel
 * requested after the quote stands, so a person always gets what the sentence they saw said. The quote answers by the
 * same rule under the owner lock (a cancel written meanwhile is either seen there or dated after the quote), so the
 * quote and the settlement read the same events the same way and nothing more is stored with the quote.
 */
export function cancelUndoneBy(
  locked: Readonly<{
    state: Pick<SubscriptionState, "cancelRequested">; events: ReadonlyArray<Pick<SubscriptionEvent, "kind" | "at">>;
  }>,
  quotedAt: Date
): boolean {
  if (!locked.state.cancelRequested) return false;
  const requested = [...locked.events].reverse().find((event) => event.kind === "CANCEL_REQUESTED");
  return requested !== undefined && requested.at.getTime() < quotedAt.getTime();
}

/**
 * Terms §12: the net this subscription pays now (the latest ACTIVATED / UPGRADED, or the downgrade a renewal
 * applied), P11a's `recurringNetOf`. Never the register's current price, which only reaches new checkouts.
 */
function ownNetMicros(events: Parameters<typeof recurringNetOf>[0]): number {
  const current = recurringNetOf(events).currentMicros;
  if (current === null) {
    throw new TypedDomainError("BILLING_RECURRING_PRICE_MISSING", "The subscription's history records no recurring net");
  }
  return current;
}

/**
 * The UPGRADE quote: (new net − old net) × remaining seconds ÷ period seconds in whole cents, taxed at the stored
 * location — the old net being the subscriber's own (`ownNetMicros`: what they pay, never the plan's price today), the
 * new one the higher plan's price today; and the new plan's full monthly price with tax, the total the next renewals
 * charge, kept on the same quote row (`recurring_total_micros`) for the UPGRADED event. The monthly quote itself (that
 * price's net, tax and total) is written beside it as a row of its own (`monthlyQuoteIdOf`), in the same transaction:
 * the settlement records its net as the price the plan renews at, so a person who was shown one monthly price is never
 * renewed at another, even when the plan prices change between this quote and the payment.
 *
 * A plan whose cancel is pending can be upgraded too, and paying undoes the cancel (`cancelUndoneBy`); the answer's
 * `undoes_cancel` says so before the person pays, read under the owner lock in the transaction that stores the quote.
 */
export async function quoteUpgrade(deps: SubscriptionRouteDeps, input: Readonly<{
  ownerRef: string; planId: "PRO" | "MAX"; ip: string; now: Date;
}>): Promise<BillingUpgradeQuoteResponse> {
  const state = await deps.billing.subscriptionForOwner(input.ownerRef);
  if (state === null || state.status !== "ACTIVE" || state.currentPeriodStart === null || state.currentPeriodEnd === null) {
    refuse(409, "NOT_SUBSCRIBED");
  }
  // P15: an account being erased takes no new money (the person stays signed in for the 7-day grace).
  if (await deps.billing.ownerErasurePending(input.ownerRef)) refuse(409, "ACCOUNT_ERASURE_PENDING");
  const current = planById(deps.plans, state.planId);
  const target = planById(deps.plans, input.planId);
  // Spec 2026-10-05 §2.16.3: every price of this subscription is in its own currency, for good.
  const targetNetMicros = planNetPrice(target, state.currency);
  if (targetNetMicros <= planNetPrice(current, state.currency)) refuse(422, "UPGRADE_NOT_HIGHER");
  if (renewalUnderWay(state, await deps.billing.chargesForSubscription(state.subscriptionId), input.now)) {
    refuse(409, "UPGRADE_NOT_AVAILABLE_NOW");
  }
  const oldNetMicros = ownNetMicros(await deps.billing.subscriptionEvents(state.subscriptionId));
  // A plan bought dearer than the higher plan costs today has nothing to prorate upwards.
  if (targetNetMicros <= oldNetMicros) refuse(422, "UPGRADE_NOT_HIGHER");
  const context = await storedTaxContext({ billing: deps.billing, recordsKey: deps.recordsKey }, state);
  const ipCountry = await gateCardAction(deps, input.ownerRef, input.ip, context);
  const netMicros = upgradeProrationMicros({
    oldNetMicros, newNetMicros: targetNetMicros,
    periodStart: state.currentPeriodStart, periodEnd: state.currentPeriodEnd, now: input.now
  });
  // Rounded to whole cents, a difference too small for the time left prices at zero: the same answer as the lead.
  if (netMicros <= 0) refuse(409, "UPGRADE_NOT_AVAILABLE_NOW");
  const prorated = await quoteTax(deps.tax, deps.policy, context, netMicros, input.now);
  const recurring = await quoteTax(deps.tax, deps.policy, context, targetNetMicros, input.now);
  const quoteId = randomUUID();
  const sealed = sealQuoteLocation(deps.recordsKey, quoteId, { ...context.quoteLocation, ip: input.ip, ipCountry });
  const expiresAt = new Date(input.now.getTime() + deps.policy.quoteTtlSeconds * 1_000);
  const row: QuoteRow = Object.freeze({
    quoteId, ownerRef: input.ownerRef, planId: input.planId, kind: "UPGRADE",
    netMicros: prorated.netMicros, taxMicros: prorated.taxMicros, totalMicros: prorated.totalMicros,
    taxCountry: prorated.taxCountry, taxRegion: prorated.taxRegion, taxRateBasisPoints: prorated.taxRateBasisPoints,
    taxStatus: prorated.status, taxName: prorated.taxName, quadernoRef: prorated.reference,
    createdAt: input.now, expiresAt, locationCiphertext: sealed.ciphertext, keyId: sealed.keyId,
    recurringTotalMicros: recurring.totalMicros, currency: state.currency
  });
  const monthlyId = monthlyQuoteIdOf(quoteId);
  const monthlySealed = sealQuoteLocation(deps.recordsKey, monthlyId, { ...context.quoteLocation, ip: input.ip, ipCountry });
  const monthly: QuoteRow = Object.freeze({
    quoteId: monthlyId, ownerRef: input.ownerRef, planId: input.planId, kind: "RENEWAL",
    netMicros: recurring.netMicros, taxMicros: recurring.taxMicros, totalMicros: recurring.totalMicros,
    taxCountry: recurring.taxCountry, taxRegion: recurring.taxRegion, taxRateBasisPoints: recurring.taxRateBasisPoints,
    taxStatus: recurring.status, taxName: recurring.taxName, quadernoRef: recurring.reference,
    createdAt: input.now, expiresAt, locationCiphertext: monthlySealed.ciphertext, keyId: monthlySealed.keyId,
    recurringTotalMicros: null, currency: state.currency
  });
  const undoesCancel = await deps.billing.withTransaction(async (client) => {
    const locked = await lockedSubscription(deps, client, input.ownerRef);
    await deps.billing.insertQuote(client, row);
    await deps.billing.insertQuote(client, monthly);
    return locked !== null && locked.state.subscriptionId === state.subscriptionId && cancelUndoneBy(locked, input.now);
  });
  return Object.freeze({
    quote_ref: quoteId, plan_id: input.planId,
    net: microsToDecimal(prorated.netMicros), tax: microsToDecimal(prorated.taxMicros),
    total: microsToDecimal(prorated.totalMicros), currency: row.currency, tax_name: prorated.taxName,
    tax_rate_basis_points: prorated.taxRateBasisPoints, tax_country: prorated.taxCountry,
    recurring_total: microsToDecimal(recurring.totalMicros),
    renews_on: state.currentPeriodEnd.toISOString(), expires_at: expiresAt.toISOString(),
    undoes_cancel: undoesCancel
  });
}

/** Spec §2.10's one open upgrade, as the read before the lock found it. */
type OpenUpgrade =
  | Readonly<{ kind: "NONE" }>
  | Readonly<{ kind: "PENDING"; chargeId: string }>
  | Readonly<{ kind: "REUSE"; chargeId: string; redirectUrl: string }>;

type Prepared =
  | Readonly<{ kind: "EXISTING"; chargeId: string; redirectUrl: string | null }>
  | Readonly<{ kind: "NEW"; chargeId: string; totalMicros: number; currency: PriceCurrency }>;

export type UpgradeInput = Readonly<{
  ownerRef: string; userId: string; planId: "PRO" | "MAX"; quoteRef: string; ip: string; userAgent: string;
  /** The interface locale the agreement was shown in; also NETOPIA's page language and the order line's. */
  locale: string;
  /** Spec §2.18: the renewal sentence's manifest pair the page showed with the new plan's monthly total. */
  agreement: ConsentPair;
}>;

/**
 * Spec §2.10 (ruling C-1): the gates, the one open upgrade (`openUpgrade`), then under P7's subscription lease and the
 * owner lock (every write on the lease's own connection) the UPGRADE charge, the quote's one use, REQUESTED, the
 * agreement and the profile; the lease is released before NETOPIA is called (the start moves no money).
 */
export async function startUpgrade(deps: SubscriptionRouteDeps, input: UpgradeInput): Promise<BillingUpgradeResponse> {
  const now = deps.clock();
  if (await deps.legal.requiresReacceptance(input.ownerRef)) refuse(403, "LEGAL_REACCEPTANCE_REQUIRED");
  assertCurrentAgreement(deps, input.locale, input.agreement);
  // P15 first: an account being erased takes no new money, whatever system its plan is in.
  if (await deps.billing.ownerErasurePending(input.ownerRef)) refuse(409, "ACCOUNT_ERASURE_PENDING");
  const before = await deps.billing.subscriptionForOwner(input.ownerRef);
  const environment = deps.paymentEnvironment;
  if (before === null || before.status !== "ACTIVE" || !servedByNetopia(deps, before)) {
    refuse(409, "NOT_SUBSCRIBED");
  }
  const stored = await storedTaxContext({ billing: deps.billing, recordsKey: deps.recordsKey }, before);
  // The card actions' payment gate again, as the checkout's start decides the country again: a quote priced before the
  // owner closed the country (a new country policy version) opens no payment page after it, nor reuses one.
  await gateCardAction(deps, input.ownerRef, input.ip, stored);
  const open = await openUpgrade(deps, before, input.quoteRef, now);
  if (open.kind === "PENDING") throw new BillingRefusal(409, "UPGRADE_PENDING", open.chargeId);
  if (open.kind === "REUSE") return Object.freeze({ redirect_url: open.redirectUrl, charge_ref: open.chargeId });
  const email = await deps.accountEmail.read(input.userId);
  // Spec §2.5.3: NETOPIA's payer (names, phone, street, city) from the newest profile, the account's current email.
  const payer = payerFromProfile(stored.profile, email);
  if (payer === null || stored.profile === null) refuse(422, "BILLING_ADDRESS_REQUIRED");
  const profile = stored.profile;
  const leased = await deps.jobs.withSubscriptionLease(before.subscriptionId, (leaseClient) =>
    deps.billing.withTransactionOn(leaseClient, (client) => prepareUpgrade(deps, client, input, {
      subscriptionId: before.subscriptionId, environment, customerId: stored.customerId,
      profile: { ...profile, email, paymentIp: input.ip }, now
    })));
  if (leased.kind === "BUSY") refuse(409, "UPGRADE_IN_PROGRESS");
  const prepared = leased.value;
  if (prepared.kind === "EXISTING") {
    // A second tab spent this quote while this request was being checked: its page, or wait for its start.
    if (prepared.redirectUrl === null) throw new BillingRefusal(409, "UPGRADE_PENDING", prepared.chargeId);
    return Object.freeze({ redirect_url: prepared.redirectUrl, charge_ref: prepared.chargeId });
  }
  deps.audit("billing.upgrade.requested", { plan_id: input.planId });
  const redirectUrl = await startHostedCharge(hostedStartDeps(deps, environment), {
    operation: "upgrade", now,
    start: {
      orderId: prepared.chargeId, amountMicros: prepared.totalMicros, currency: prepared.currency,
      description: deps.orderText("ORDER_PLAN", input.locale, { plan: planName(input.planId) }), payer,
      clientId: clientIdOf(stored.customerId),
      returnUrl: paymentReturnUrl(deps.publicAppUrl, "/checkout/return", prepared.chargeId),
      notifyUrl: netopiaNotifyUrl(deps.publicAppUrl), language: netopiaLanguageOf(input.locale)
    }
  });
  return Object.freeze({ redirect_url: redirectUrl, charge_ref: prepared.chargeId });
}

/**
 * Spec §2.10's one open upgrade, before any lock, newest first, from our rows and one logged status read each: paid or
 * almost, unreadable, or a start in flight → PENDING (PAID also queues VERIFY_PAYMENT); the same quote within its
 * lifetime on a payable page opened less than `reuseWindowMs()` ago → REUSE (NETOPIA's page lasts 20 minutes, N-25);
 * anything else is closed FAILED(NO_TRANSACTION) (SR-23: reuse is for the same quote only; the settlement still decides
 * a late payment), and the same quote is then refused 409 QUOTE_EXPIRED. A declined upgrade blocks nothing.
 */
async function openUpgrade(
  deps: SubscriptionRouteDeps, state: SubscriptionState, quoteRef: string, now: Date
): Promise<OpenUpgrade> {
  const upgrades = (await deps.billing.chargesForSubscription(state.subscriptionId)).filter((row) => row.kind === "UPGRADE");
  for (const row of [...upgrades].reverse()) {
    const charge = await deps.billing.charge(row.chargeId);
    if (charge === null || charge.events.some((event) => event.kind === "SUCCEEDED")) continue;
    const sameQuote = charge.quoteId === quoteRef;
    const declined = charge.events.some((event) => event.kind === "FAILED" && event.errorCode === "PAYMENT_DECLINED");
    const failed = charge.events.some((event) => event.kind === "FAILED");
    if (failed && !(declined && sameQuote)) continue;
    const hosted = await deps.billing.withTransaction((client) => deps.billing.hostedPaymentForCharge(client, charge.chargeId));
    if (hosted === null) {
      const inFlight = charge.events.every((event) => event.kind === "REQUESTED")
        && now.getTime() - charge.createdAt.getTime() < START_IN_FLIGHT_MS;
      if (inFlight) return Object.freeze({ kind: "PENDING" as const, chargeId: charge.chargeId });
      await closeUnpaidHostedCharge(deps, { chargeId: charge.chargeId, ownerRef: state.ownerRef, now });
      continue;
    }
    const read = await readPaymentStatus(deps, {
      chargeId: charge.chargeId, providerPaymentId: bestPaymentId(charge.events, hosted), operation: "upgrade", now
    });
    const answer = read.answer;
    if (answer === "UNREADABLE") return Object.freeze({ kind: "PENDING" as const, chargeId: charge.chargeId });
    if (answer !== "NO_SUCH_ORDER" && paidOrAlmost(answer)) {
      if (answer.state === "PAID" || answer.state === "AUTHORIZED") {
        await deps.billing.withTransaction((client) => queueVerifyNow({ repository: deps.billing, jobs: deps.jobs }, client, charge.chargeId, now));
        deps.kick();
      }
      return Object.freeze({ kind: "PENDING" as const, chargeId: charge.chargeId });
    }
    const quote = charge.quoteId === null ? null : await deps.billing.quote(charge.quoteId, state.ownerRef);
    const live = quote !== null && now.getTime() < quote.expiresAt.getTime();
    const young = now.getTime() - hosted.startedAt.getTime() < reuseWindowMs();
    if (sameQuote && live && young && answer !== "NO_SUCH_ORDER" && stillPayable(answer)) {
      return Object.freeze({
        kind: "REUSE" as const, chargeId: charge.chargeId,
        redirectUrl: openPaymentUrl(deps.recordsKey, charge.chargeId, hosted.redirectCiphertext)
      });
    }
    if (!failed) await closeUnpaidHostedCharge(deps, { chargeId: charge.chargeId, ownerRef: state.ownerRef, now });
  }
  return Object.freeze({ kind: "NONE" as const });
}

/**
 * Under the owner lock, every read through `client`: the checks again (the read before the lock is only a glimpse),
 * then the charge row, the quote's one use, REQUESTED, the card-saving agreement and the profile with the payment
 * address (spec §2.5.3: `paymentIp` is the address of the person's latest payment made in person).
 */
async function prepareUpgrade(
  deps: SubscriptionRouteDeps, client: PoolClient, input: UpgradeInput,
  context: Readonly<{
    subscriptionId: string; environment: "sandbox" | "live"; customerId: string;
    profile: Parameters<typeof sealBillingProfile>[2]; now: Date;
  }>
): Promise<Prepared> {
  const { now } = context;
  const locked = await lockedSubscription(deps, client, input.ownerRef);
  const quote = await deps.billing.quote(input.quoteRef, input.ownerRef, client);
  if (quote === null || quote.kind !== "UPGRADE" || quote.planId !== input.planId) refuse(409, "QUOTE_EXPIRED");
  if (locked === null || locked.state.subscriptionId !== context.subscriptionId) refuse(409, "NOT_SUBSCRIBED");
  // P15: an erasure scheduled after the quote refuses the upgrade itself, under the owner lock.
  if (await deps.billing.ownerErasurePending(input.ownerRef, client)) refuse(409, "ACCOUNT_ERASURE_PENDING");
  const { state } = locked;
  const charges = await deps.billing.chargesForSubscription(state.subscriptionId, client);
  const earlier = charges.find((charge) => charge.quoteId === quote.quoteId);
  if (earlier !== undefined) {
    const read = await deps.billing.charge(earlier.chargeId, client);
    // A quote whose upgrade closed or was decided buys nothing more: a new quote is needed.
    if (read === null || read.events.some((event) => event.kind === "SUCCEEDED" || event.kind === "FAILED")) {
      refuse(409, "QUOTE_EXPIRED");
    }
    const hosted = await deps.billing.hostedPaymentForCharge(client, earlier.chargeId);
    return Object.freeze({
      kind: "EXISTING" as const, chargeId: earlier.chargeId,
      redirectUrl: hosted === null ? null : openPaymentUrl(deps.recordsKey, earlier.chargeId, hosted.redirectCiphertext)
    });
  }
  if (quote.expiresAt.getTime() <= now.getTime()) refuse(409, "QUOTE_EXPIRED");
  if (state.status !== "ACTIVE" || state.currentPeriodStart === null || state.currentPeriodEnd === null
    || !servedByNetopia(deps, state)) {
    refuse(409, "NOT_SUBSCRIBED");
  }
  // Spec 2026-10-05 §2.16.3: the quote is priced in the subscription's currency; another one is the writer's bug.
  if (quote.currency !== state.currency) {
    throw new TypedDomainError("BILLING_CURRENCY_MISMATCH", "The upgrade quote and the subscription name different currencies");
  }
  // A quote with no monthly quote beside it does not say which monthly price the person was shown, so the price to
  // renew at could only be guessed from today's plans: a new quote is needed (it costs the person nothing).
  if (await monthlyQuoteOf(deps.billing, quote, client) === null) refuse(409, "QUOTE_EXPIRED");
  // A renewal since the quote moved the period: the prorated price no longer holds.
  if (quote.createdAt.getTime() < state.currentPeriodStart.getTime()) refuse(409, "QUOTE_EXPIRED");
  // Another upgrade applied since the quote changed the plan it was priced from: its price no longer holds.
  if (locked.events.some((event) => event.kind === "UPGRADED" && event.at.getTime() >= quote.createdAt.getTime())) {
    refuse(409, "QUOTE_EXPIRED");
  }
  if (planNetPrice(planById(deps.plans, input.planId), state.currency)
    <= planNetPrice(planById(deps.plans, state.planId), state.currency)) {
    refuse(422, "UPGRADE_NOT_HIGHER");
  }
  if (renewalUnderWay(state, charges, now)) refuse(409, "UPGRADE_NOT_AVAILABLE_NOW");
  // One open upgrade at a time: the read before the lock closed or answered every earlier one; one opened since waits.
  for (const open of charges.filter((charge) => charge.kind === "UPGRADE")) {
    const read = await deps.billing.charge(open.chargeId, client);
    if (read !== null && !read.events.some((event) => event.kind === "SUCCEEDED" || event.kind === "FAILED")) {
      refuse(409, "UPGRADE_IN_PROGRESS");
    }
  }
  // Each quote is its own charge key (period_start = the quote's creation), so declined upgrades never use up a
  // period. Only quotes made in the same millisecond share a key; they count up within 0086's attempts 1..4.
  const sameKey = charges.filter((charge) => charge.kind === "UPGRADE"
    && charge.periodStart.getTime() === quote.createdAt.getTime());
  if (sameKey.length >= 4) refuse(409, "QUOTE_EXPIRED");
  const chargeId = newChargeId();
  const charge: ChargeRow = Object.freeze({
    chargeId, ownerRef: state.ownerRef, subscriptionId: state.subscriptionId, kind: "UPGRADE",
    attempt: sameKey.length + 1, periodStart: quote.createdAt, periodEnd: state.currentPeriodEnd,
    quoteId: quote.quoteId, netMicros: quote.netMicros, taxMicros: quote.taxMicros, totalMicros: quote.totalMicros,
    // Spec 2026-10-05 §2.16.4: the charge is in its quote's currency, the subscription's.
    currency: quote.currency, createdAt: now, paymentProvider: "netopia", paymentEnvironment: context.environment
  });
  await deps.billing.insertCharge(client, charge);
  // A3(a), after the charge row it names: a second use of this quote rolls the whole attempt back.
  if (await deps.billing.useQuote(client, { quoteId: quote.quoteId, usedAt: now, chargeId }) === "ALREADY_USED") {
    refuse(409, "QUOTE_EXPIRED");
  }
  await deps.billing.appendChargeEvent(client, chargeEvent(chargeId, "REQUESTED", now, {
    providerPaymentId: null, amountMicros: quote.totalMicros, errorCode: null
  }));
  await recordCardAgreement(deps, client, {
    ownerRef: input.ownerRef, locale: input.locale, agreement: input.agreement, surface: "UPGRADE", ip: input.ip,
    userAgent: input.userAgent, at: now
  });
  const sealed = sealBillingProfile(deps.recordsKey, context.customerId, context.profile);
  await deps.billing.appendProfile(client, {
    customerId: context.customerId, at: now, locale: context.profile.locale, profileCiphertext: sealed.ciphertext,
    keyId: sealed.keyId
  });
  return Object.freeze({ kind: "NEW" as const, chargeId, totalMicros: quote.totalMicros, currency: charge.currency });
}

export type UpgradeSucceededWrites = Readonly<{
  subscriptionEvent: NextEvent;
  entitlement: Readonly<{
    planId: PlanId; periodAnchorAt: Date; cause: "UPGRADED"; paidThrough: Date | null;
    monthCreditOverrideMicros: number | null;
  }>;
}>;

const laterOf = (left: Date | null, right: Date | null): Date | null =>
  left === null ? right : right === null ? left : left.getTime() >= right.getTime() ? left : right;

/**
 * What the UPGRADE settlement writes, inside P9b's one transaction (A3f), when an UPGRADE charge of the CURRENT
 * period is paid: UPGRADED with the new plan and A7's announced total, and an entitlement with the SAME anchor,
 * `paid_through` = the period end, a later postponed renewal, or — paid after the period end, while the renewal waits
 * for it — R2 Q-1's pending window (`upgradedPaidThrough`, A8a), and A6's prorated month credit, measured at
 * the instant the price was prorated (the quote's creation). Terms §12: UPGRADED also records `recurringNetMicros`
 * as `recurring_net_micros`, the price P11a renews at from then on. The caller passes the net of the monthly quote
 * the person was shown with the upgrade, never the plan's price in this process: the plan prices can change between
 * the quote and the payment, and the person is renewed at the price they saw, as after a first purchase. A payment
 * verified after a renewal moved the period is refunded in full by the settlement and writes nothing; reaching this
 * function with one is an error. N12: on NETOPIA, UPGRADED also carries the upgrade's saved card (`cardTokenId`, spec
 * §2.15.2). `creditPlans`: the plans the site served from the period's start to the quote; both plans' credits are the
 * ones this month has (`monthCreditInForce`), so the stored credit is counted in the same numbers as the month's
 * limits. Absent: `plans` alone.
 */
export function upgradeSucceededWrites(input: Readonly<{
  state: SubscriptionState; charge: ChargeRow; quote: QuoteRow; plans: BillingPlans;
  currentMonthCreditOverrideMicros: number | null; now: Date;
  /** The net the plan renews at from now on: the monthly quote's, shown to the person with the upgrade. */
  recurringNetMicros: number;
  creditPlans?: ReadonlyArray<BillingPlans>;
  /** N12: the token N10 chose at the decision (null: the payment saved no usable card). */
  cardTokenId?: string | null;
}>): UpgradeSucceededWrites {
  const { state, charge, quote, plans } = input;
  if (state.periodAnchorAt === null || state.currentPeriodStart === null || state.currentPeriodEnd === null
    || quote.recurringTotalMicros === null || !chargeInCurrentPeriod(charge, state)) {
    throw new TypedDomainError(
      "BILLING_SUBSCRIPTION_EVENTS_INVALID", "An upgrade applies only in the period it was quoted in, with an announced total"
    );
  }
  const creditPlans = input.creditPlans ?? [plans];
  const oldPlanCreditMicros = monthCreditInForce(creditPlans, state.planId);
  const monthCreditOverrideMicros = upgradeMonthCreditOverrideMicros({
    currentMonthCreditMicros: input.currentMonthCreditOverrideMicros ?? oldPlanCreditMicros,
    oldPlanCreditMicros,
    newPlanCreditMicros: monthCreditInForce(creditPlans, quote.planId),
    periodStart: state.currentPeriodStart, periodEnd: state.currentPeriodEnd, at: quote.createdAt
  });
  return Object.freeze({
    subscriptionEvent: Object.freeze({
      kind: "UPGRADED", at: input.now, planId: quote.planId,
      ...(input.cardTokenId === undefined ? {} : { cardTokenId: input.cardTokenId }),
      data: Object.freeze({
        announced_total_micros: quote.recurringTotalMicros, quote_ref: quote.quoteId,
        recurring_net_micros: input.recurringNetMicros
      })
    }),
    entitlement: Object.freeze({
      planId: quote.planId, periodAnchorAt: state.periodAnchorAt, cause: "UPGRADED",
      paidThrough: upgradedPaidThrough(state, input.now), monthCreditOverrideMicros
    })
  });
}

/**
 * The `paid_through` of the UPGRADED row: the period end, or a later postponed renewal; and once the period end is
 * behind (the renewal waited for this upgrade, kept by a RENEWAL_PENDING row while it waits), the end of that 72-hour
 * window too, so the row just written never cuts the hold short and drops a subscriber who has just paid more to Free.
 * A cancel still pending (one requested after the quote, which the payment does not undo) ends the access at the
 * period end as before; a cancel the payment undid is no longer in `state`.
 */
function upgradedPaidThrough(state: SubscriptionState, now: Date): Date | null {
  const planned = laterOf(state.currentPeriodEnd, state.renewalPostponedUntil);
  const end = state.currentPeriodEnd;
  if (end === null || state.cancelRequested || now.getTime() < end.getTime()) return planned;
  return laterOf(planned, renewalPendingUntil(state, end));
}

const PAYMENT_GOES_BACK: SettlementResult = Object.freeze({ kind: "REFUND" as const, reason: "SUBSCRIPTION_ENDED" as const });
const CLOSED_GOES_BACK: SettlementResult = Object.freeze({ kind: "REFUND" as const, reason: "UPGRADE_CLOSED" as const });

/**
 * The UPGRADE charge kind's settlement on P9b's `VerifyPaymentHandler`. A payment that can no longer buy the upgrade
 * — the subscription is no longer ACTIVE, it is already on this plan or above, a renewal has closed the period the
 * upgrade was priced for (RENEWED moved it), or the next period's RENEWAL charge already exists (priced and charged
 * at the old plan, before RENEWED: the same signal `renewalUnderWay` refuses a new upgrade on) — changes nothing and
 * goes back in full through P9b's `RefundDesk` (reason `SUBSCRIPTION_ENDED`, which leaves an ACTIVE subscription as
 * it is). A declined upgrade changes nothing (spec §2.5.6). Every read runs on the settlement's own connection.
 * N12 (spec §2.10): a late payment for an upgrade we CLOSED (FAILED other than a decline) buys only what it was priced
 * for (the same period, no plan change since its quote), else it goes back as `UPGRADE_CLOSED`; on NETOPIA, UPGRADED
 * carries N10's adopted card. Any upgrade quoted before another one was applied (an UPGRADED at or after its quote's
 * creation) goes back in full, closed or not (`UPGRADE_CLOSED` when we closed it, `SUBSCRIPTION_ENDED` otherwise): it
 * was priced from a plan the subscription no longer has, so two upgrades never both apply.
 * The price the plan renews at is the net of the monthly quote kept beside the upgrade quote (`monthlyQuoteOf`),
 * whatever the plans of this process say. Only an upgrade quote written before those rows existed has none; its
 * payment is already made, so it keeps the earlier rule, the plan's price in this process.
 * A cancel requested before the quote was made is undone in the same transaction (`cancelUndoneBy`), through the
 * Settings undo's own rules (`revokeCancelLocked`), so the plan renews every month at the new price, as the quote's
 * answer said. Where those rules refuse the undo (the period has ended), the payment buys nothing and goes back in full.
 */
export function createUpgradeSettlement(deps: Readonly<{
  repository: Pick<BillingRepository,
    "appendSubscriptionEvent" | "chargesForSubscription" | "charge" | "periodCreditOverride" | "ownerErasurePending"
    | "quote">;
  entitlements: Pick<EntitlementRepository, "append">;
  plans: BillingPlans;
  plansInForce?: PlansInForcePort;
  /** The NETOPIA environment this API serves: the undo of a cancel takes only a plan of this payment system. */
  paymentEnvironment: "sandbox" | "live";
}>): ChargeSettlement {
  return Object.freeze({
    async succeeded(context: SettlementContext): Promise<SettlementResult> {
      const { subscription, quote, charge, client, now } = context;
      if (quote === null || quote.kind !== "UPGRADE") {
        throw new TypedDomainError("BILLING_QUOTE_MISSING", "An upgrade charge without its UPGRADE quote");
      }
      // P15: an upgrade paid during an erasure's grace (or after the age gate froze the account) buys nothing and
      // goes back in full.
      if (await deps.repository.ownerErasurePending(context.ownerRef, client)) return PAYMENT_GOES_BACK;
      const read = await deps.repository.charge(charge.chargeId, client);
      const closed = read?.events.some((event) => event.kind === "FAILED" && event.errorCode !== "PAYMENT_DECLINED") ?? false;
      const goesBack = closed ? CLOSED_GOES_BACK : PAYMENT_GOES_BACK;
      // The plan it was priced from changed since its quote (another upgrade was applied): it buys nothing.
      if (context.events.some((event) => event.kind === "UPGRADED" && event.at.getTime() >= quote.createdAt.getTime())) {
        return goesBack;
      }
      if (subscription.status !== "ACTIVE" || subscription.currentPeriodStart === null
        || planNetPrice(planById(deps.plans, quote.planId), subscription.currency)
          <= planNetPrice(planById(deps.plans, subscription.planId), subscription.currency)
        || !chargeInCurrentPeriod(charge, subscription)) {
        return goesBack;
      }
      const charges = await deps.repository.chargesForSubscription(subscription.subscriptionId, client);
      if (charges.some((row) => row.kind === "RENEWAL" && row.periodStart.getTime() === charge.periodEnd.getTime())) {
        return goesBack;
      }
      let locked: LockedSubscription = Object.freeze({ state: subscription, events: context.events });
      if (cancelUndoneBy(locked, quote.createdAt)) {
        const revoked = await revokeCancelLocked({
          billing: deps.repository, paymentEnvironment: deps.paymentEnvironment
        }, client, locked, now);
        if (revoked.outcome !== "REVOKED") return goesBack;
        locked = revoked.locked;
      }
      const currentOverride = await deps.repository.periodCreditOverride({
        subscriptionId: subscription.subscriptionId, planId: subscription.planId,
        since: subscription.currentPeriodStart, until: now
      }, client);
      const monthly = await monthlyQuoteOf(deps.repository, quote, client);
      const creditPlans = deps.plansInForce === undefined ? undefined
        : await deps.plansInForce.between(subscription.currentPeriodStart, quote.createdAt);
      const writes = upgradeSucceededWrites({
        state: locked.state, charge, quote, plans: deps.plans, currentMonthCreditOverrideMicros: currentOverride, now,
        recurringNetMicros: monthly?.netMicros ?? planNetPrice(planById(deps.plans, quote.planId), subscription.currency),
        ...(creditPlans === undefined ? {} : { creditPlans }),
        ...(context.payment === null ? {} : { cardTokenId: context.payment.cardTokenId })
      });
      await appendChecked(deps.repository, client, locked, writes.subscriptionEvent);
      await deps.entitlements.append(client, {
        ownerRef: context.ownerRef, ...writes.entitlement, effectiveAt: now, subscriptionId: subscription.subscriptionId
      });
      return APPLIED;
    },
    async failed(): Promise<void> {
      return;
    }
  });
}
