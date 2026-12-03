import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  computeWindows, foldSubscription, microsToDecimal, paymentErrorCode, type CardPayments,
  type PaymentReport, type PaymentState, type SavedCardCharge, type SubscriptionState, type TaxEngine, type TaxQuote
} from "@debateai/billing-core";
import type {
  BillingJobQueries, BillingRepository, CardTokenRow, ChargeEventRow, ChargeRow,
  DueRenewalCursor, EntitlementRepository, OutboxJob, QuoteRow
} from "@debateai/db";
import { exhaustive, TypedDomainError } from "@debateai/kernel";
import { answeredOrderReused, netopiaLanguageOf } from "@debateai/payments-netopia";
import type { BillingPlans, BillingPolicy, PlanId } from "@debateai/register";
import type { BillingRecipientReader } from "./account-email.js";
import { answerRejected, type BillingAudit } from "./audit.js";
import { storeReportedCard } from "./card-store.js";
import { enqueueEmail } from "./email-job.js";
import { netopiaNotifyUrl, payerFromProfile, paymentReturnUrl } from "./netopia-payer.js";
import { planName, type BillingOrderText } from "./order-text.js";
import { queuePaymentAlert } from "./payment-alert.js";
import { taxRefusalDetail } from "./quote.js";
import { openCardToken, openQuoteLocation, sealQuoteLocation, type QuoteLocation } from "./records.js";
import { hostCommand, paidAndRefundedInFull } from "./refunds.js";
import {
  CHARGE_RESUMED, NOT_SENT_CODES, OUR_SETUP_CODES, RESEND_STARTED, savedCardSendLeft
} from "./renewal-markers.js";
import {
  dunningProgress, recurringNetOf, renewalLeadMs, renewalNoticeDecision, renewalPendingUntil
} from "./renewal-rules.js";
import { chargeEvent, newChargeId, subscriptionEvent } from "./rows.js";
import type { ChargeSettlement } from "./settlement.js";
import { endGivenBackRenewal, paidMonthCreditOverride, writeDunningAttempt } from "./settlement-renewal.js";
import { quoteTaxAt, storedTaxContext } from "./stored-tax-context.js";

/** N11: what a NETOPIA renewal needs (N8's connectors). */
export type NetopiaRenewalDeps = Readonly<{
  /** N8's `connectors.payments` (the sandbox clock's wrapper included). */
  payments: Pick<CardPayments, "chargeSavedCard" | "status">;
  /** N8's `connectors.paymentEnvironment`: the NETOPIA environment whose subscriptions and charges this API renews. */
  paymentEnvironment: "sandbox" | "live";
  /** W8: the account's CURRENT address, the payer's email (spec §2.5.3); null once erased. */
  recipients: BillingRecipientReader;
  /** The order line NETOPIA shows and keeps (the 35-locale catalogue; `englishOrderText` in tests). */
  orderText: BillingOrderText;
}>;

export type RenewalDeps = Readonly<{
  repository: BillingRepository;
  jobs: Pick<BillingJobQueries,
    | "lockOwner" | "withSubscriptionLease" | "outboxJobExists" | "bringForward" | "openPaymentCharges"
    | "submittedPaymentRenewals">;
  /** `current`: whether this period's RENEWAL_PENDING is already in force (Q-1, `holdPending`). */
  entitlements: Pick<EntitlementRepository, "append" | "current">;
  tax: Pick<TaxEngine, "quote">;
  /** The RENEWAL settlement VERIFY_PAYMENT uses; a synchronous refusal goes through the same `failed`. */
  settlement: ChargeSettlement;
  policy: BillingPolicy;
  /**
   * The register's plans. A renewal never takes its price from here (Terms §12: `recurringNetOf`); they are kept for
   * the task that builds the owner's price-change command.
   */
  plans: BillingPlans;
  recordsKey: Buffer;
  /** R-7: PUBLIC_APP_URL. */
  publicAppUrl: string;
  audit: BillingAudit;
  clock: () => Date;
  kick: () => void;
  /** N11: the NETOPIA side: whose subscriptions and charges this pass renews (D5 5h), and how. */
  netopia: NetopiaRenewalDeps;
  /**
   * R-34, R3-2: whether this owner must never be charged again: an account erasure pending or finished, or an
   * account the age gate froze (0077's `age_frozen`). P15 supplies it (`billing.owner_erasure_pending`, which P15
   * widens to `age_frozen`); absent = no such lookup yet. The name stays P15's; the answer is only yes or no.
   */
  erasurePending?: (ownerRef: string) => Promise<boolean>;
}>;

/** The payment system a renewal pass serves (spec §2.5.4: provider and environment together). */
type RenewalSystem = Readonly<{ provider: "netopia"; environment: "sandbox" | "live" }>;
type ChargeWithEvents = ChargeRow & { events: ChargeEventRow[] };

export type PricedRenewal = Readonly<{ planId: PlanId; location: QuoteLocation; tax: TaxQuote }>;
/**
 * P2-M10: what a dunning retry may charge. `PRICED`: the failed attempt's own priced total (or, with no priced attempt,
 * a fresh total A7 needs no notice for). `CHANGED`: only a total the person was never told about is left, so nothing
 * is charged.
 */
export type RetryPrice = Readonly<{ kind: "PRICED"; priced: PricedRenewal }> | Readonly<{ kind: "CHANGED" }>;
/**
 * `invalid`: subscriptions whose history does not fold, left out by P1b's due list this tick (D5 5d). `dunning`:
 * renewals whose tax service stayed down past Q-1's window, dunned with no charge. `held`: sent renewals kept on
 * RENEWAL_PENDING while their check waits. `taxRefused`: renewals the tax service refused (never counted `failed`).
 */
export type RenewalReport = {
  charged: number; postponed: number; skipped: number; dunning: number; busy: number; recovered: number; held: number;
  failed: number; taxRefused: number; invalid: number;
};
/** A charge row written under the owner lock, with the subscription as that lock saw it. */
export type LockedCharge = Readonly<{ charge: ChargeRow; state: SubscriptionState }>;

/** One page of the due list and of the open charges; a tick pages until a short page, at most `MAX_PAGES` each. */
const PAGE = 50;
const MAX_PAGES = 20;
const DAY_MS = 86_400_000;

/**
 * Spec 2026-10-05 §2.5.5: a NETOPIA plan needs no payment handle — with no usable card it renews into a CARD_NOT_SAVED
 * attempt (§2.9.2), never into silence.
 */
function renewable(state: SubscriptionState, now: Date): boolean {
  return state.status === "ACTIVE" && !state.cancelRequested && state.currentPeriodEnd !== null
    && state.periodAnchorAt !== null
    && (state.renewalPostponedUntil === null || state.renewalPostponedUntil.getTime() <= now.getTime());
}

/**
 * Ruling C-8: the not-sent marker each package error that proves nothing was processed is recorded as. The call markers
 * and the not-sent codes themselves are renewal-markers.ts's (A2).
 */
const NETOPIA_NOT_SENT = Object.freeze({
  PAYMENT_PROVIDER_UNAVAILABLE: "CHARGE_NOT_SENT",
  PAYMENT_CREDENTIALS_REFUSED: "CHARGE_CREDENTIALS_REFUSED",
  PAYMENT_CONFIGURATION_REFUSED: "CHARGE_CONFIGURATION_REFUSED"
} as const);
/**
 * Ruling PR-27 (spec §2.9.3 step 4): NETOPIA answered `56` (the order exists) but neither its answer nor the package's
 * follow-up read gave the payment (`PAYMENT_OUTCOME_UNKNOWN:56`, read from the FULL error code). The SUBMIT_UNKNOWN then
 * carries this code, and the charge is never closed FAILED(NO_TRANSACTION) on a later NO_SUCH_ORDER.
 */
const ORDER_EXISTS = "CHARGE_ORDER_EXISTS";
const HOUR_MS = 3_600_000;
/** How far back the NETOPIA passes look for an open renewal (§2.14's horizon). */
const PAYMENT_LOOK_BACK_MS = 30 * DAY_MS;

/**
 * The owner's next steps for the O3 codes this file raises (English only, owner-facing, content-free). Each owner
 * command is README §14.8's host form on its own line (F8's rule, ruling PR-56). B1 part 2 (NETOPIA answers 2026-10-21,
 * Q22: at most 3 saved-card tries a day): a renewal refused for our own setup is held for the owner, so both refusals
 * end with the check command and then the resume command (`pnpm billing:renewal-resume`).
 */
export const OWNER_STEPS: Readonly<Record<
  "CHARGE_CONFIGURATION_REFUSED" | "CHARGE_CREDENTIALS_REFUSED" | "RENEWAL_OUTCOME_OPEN" | "ORDER_REUSED", string
>> = Object.freeze({
  CHARGE_CONFIGURATION_REFUSED: "NETOPIA refused a renewal because of our own setup (the merchant settings, recurring"
    + " payments not switched on for the account, or a code we do not know). Nothing was charged and the customer was"
    + " not emailed. NETOPIA allows only 3 tries a day on a saved card, so this renewal is not tried again by itself: it"
    + " waits for you. The person keeps the plan for 72 hours from the renewal date (for a payment retry, until the grace"
    + " period ends, 8 days after the first failed payment); after that the paid features pause"
    + " until the renewal goes through. Run the check command below as root on the server and fix the setting in"
    + " NETOPIA's admin (or ask NETOPIA about the code). Then run the second command: it sends every renewal held like"
    + " this once more.\n"
    + `  ${hostCommand("billing:check")}\n  ${hostCommand("billing:renewal-resume")}`,
  CHARGE_CREDENTIALS_REFUSED: "NETOPIA refused our API key. Nothing was charged and the customer was not emailed. This"
    + " renewal is not tried again by itself: it waits for you. The person keeps the plan for 72 hours from the renewal"
    + " date (for a payment retry, until the grace period ends, 8 days after the first failed payment); after that the"
    + " paid features pause until the renewal goes through. Replace the key with the guided setup"
    + " (deploy/vps/billing-setup.sh --replace netopia), restart the API and run the check command below as root on the"
    + " server. Then run the second command: it sends every renewal held like this once more.\n"
    + `  ${hostCommand("billing:check")}\n  ${hostCommand("billing:renewal-resume")}`,
  RENEWAL_OUTCOME_OPEN: "This renewal's outcome is still open at the end of its 72-hour window (24 hours for a"
    + " retry): NETOPIA holds the order, or its status could not be read. It is never closed by itself; it is read again"
    + " every hour and settles as soon as NETOPIA reports a final status. Paid access followed the window. Look the"
    + " order up in NETOPIA's admin by the reference above; if NETOPIA shows no payment and no order, tell whoever runs"
    + " the server.",
  ORDER_REUSED: "NETOPIA answered this renewal's first charge as an order it already knew (its error 56), which should"
    + " never happen for a new charge. The answer was recorded as this order's payment and the normal check decides it."
    + " Look the order up in NETOPIA's admin by the reference above and make sure the card was charged only once; tell"
    + " whoever runs the server."
});

/**
 * Whether a RENEWAL charge may have reached NETOPIA with no outcome recorded yet: what `recoverOpenCharge` probes on
 * its own orderID and resends after its quiet wait (spec §2.9.3). A charge settled (SUCCEEDED, FAILED) or linked to its
 * payment (SUBMITTED) is not open, nor one whose last call was proven never sent; a SUBMIT_UNKNOWN, or a call marker
 * with no outcome (a call in flight, or a process that died during it), is. P12e keeps a card change from changing the
 * card while this holds (defense in depth).
 */
export function rebillOutcomeOpen(events: ReadonlyArray<Pick<ChargeEventRow, "kind" | "errorCode">>): boolean {
  if (events.some((event) => event.kind === "SUCCEEDED" || event.kind === "FAILED" || event.kind === "SUBMITTED")) return false;
  const trail = events.filter((event) => event.kind === "REQUESTED" || event.kind === "SUBMIT_UNKNOWN");
  if (trail.some((event) => event.kind === "SUBMIT_UNKNOWN")) return true;
  const last = trail.at(-1);
  return last !== undefined && (last.errorCode === null || !NOT_SENT_CODES.has(last.errorCode));
}
/** Review Focus 5: a charge that never reached NETOPIA is tried again after 1 min, 5 min, 15 min, then hourly. */
function notSentBackoffMs(notSentSoFar: number): number {
  const steps = [60_000, 300_000, 900_000, 3_600_000];
  return steps[Math.min(Math.max(notSentSoFar, 1), steps.length) - 1]!;
}

/** A refusal's code, whatever raised it: P8b's `BillingRefusal` and a `TypedDomainError` (P4's tax errors) both carry one. */
export function codeOf(error: unknown): string | null {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : null;
}

/**
 * The content-free code a failure the tick counts carries on its report line: a declared code, a Node errno name or a
 * SQLSTATE passes; anything else (no code, or free text in `code`) becomes UNKNOWN, so no text reaches the line.
 */
export function failureCode(error: unknown): string {
  const code = codeOf(error);
  return code !== null && /^[A-Z0-9][A-Z0-9_]{2,63}$/.test(code) ? code : "UNKNOWN";
}

/** Spec §2.9.2 step 4 and §2.9.4: the FAILED codes a NETOPIA renewal can end with. */
export type RenewalFailureCode =
  | "PAYMENT_DECLINED" | "NO_TRANSACTION" | "CARD_NOT_SAVED" | "AUTHENTICATION_REQUIRED"
  | "PAYMENT_FAILED" | "PAYMENT_EXPIRED" | "VOIDED";

/**
 * The final unpaid states of a saved-card charge, from whatever reports them (the charge's answer, a probe, the pending
 * deadline's read). ACTION_REQUIRED is the bank asking for its check on a payment nobody is present to finish:
 * AUTHENTICATION_REQUIRED, never the bank's refusal. Every other state is decided by VERIFY_PAYMENT or waited on.
 */
export function renewalFailureOf(state: PaymentState): RenewalFailureCode | null {
  switch (state) {
    case "DECLINED":
      return "PAYMENT_DECLINED";
    case "ACTION_REQUIRED":
      return "AUTHENTICATION_REQUIRED";
    case "FAILED":
      return "PAYMENT_FAILED";
    case "EXPIRED":
      return "PAYMENT_EXPIRED";
    case "VOIDED":
      return "VOIDED";
    case "PENDING":
    case "AUTHORIZED":
    case "PAID":
    case "REFUNDED":
    case "CHARGEBACK_OPENED":
    case "CHARGEBACK_LOST":
    case "CHARGEBACK_REPRESENTED":
    case "UNCLEAR":
      return null;
    default:
      return exhaustive(state);
  }
}

/**
 * Spec §2.7.3 step 4 and §2.8: VERIFY_PAYMENT for a NETOPIA charge, in the caller's transaction: queued (ref = the charge
 * id) and, when a live one is already waiting on its not-final schedule, brought forward to now, so a fresh report is
 * decided at once. The reconciler (N16) and the hosted flows (N12, N13) use the same helper.
 */
export async function queueVerifyNow(
  deps: Readonly<{ repository: Pick<BillingRepository, "enqueue">; jobs: Pick<BillingJobQueries, "bringForward"> }>,
  client: PoolClient, chargeId: string, now: Date
): Promise<void> {
  await deps.repository.enqueue(client, { kind: "VERIFY_PAYMENT", ref: chargeId, notBefore: now, payload: { charge_id: chargeId } });
  await deps.jobs.bringForward(client, "VERIFY_PAYMENT", chargeId, now);
}

/** The hour `at` falls in, as the ref of a once-per-hour alert. */
function hourOf(at: Date): string {
  return at.toISOString().slice(0, 13);
}

/**
 * Spec §2.15.2 / §2.15.3: the subscription's saved card when a renewal can use it now: the token its newest adopting
 * event names, saved by a charge of the subscription's owner, not revoked, of NETOPIA in the subscription's own
 * environment, and not past the end of its expiry month (an unknown expiry is usable). Null otherwise; N17's look-ahead
 * asks the same at the renewal date. The owner check is V-18's residue: since 0126 the database refuses an event naming
 * another account's card, but one stored before 0126 may still name it, and a test-tool order's card has no charge.
 */
export async function usableSavedCard(
  repository: Pick<BillingRepository, "withTransaction" | "cardTokenById" | "charge">,
  state: Pick<SubscriptionState, "cardTokenId" | "paymentEnvironment" | "ownerRef">, at: Date
): Promise<CardTokenRow | null> {
  const tokenId = state.cardTokenId;
  if (tokenId === null) return null;
  const { row, source } = await repository.withTransaction(async (client) => {
    const token = await repository.cardTokenById(client, tokenId);
    const chargeId = token?.sourceChargeId ?? null;
    return { row: token, source: chargeId === null ? null : await repository.charge(chargeId, client) };
  });
  if (row === null || row.revokedAt !== null || row.paymentProvider !== "netopia") return null;
  if (source === null || source.ownerRef !== state.ownerRef) return null;
  if (row.paymentEnvironment !== state.paymentEnvironment) return null;
  if (row.expMonth !== null && row.expYear !== null && Date.UTC(row.expYear, row.expMonth, 1) <= at.getTime()) return null;
  return row;
}

/** Spec §2.5.5 and A2: our own scheduler charges the saved card of the managed order, once per period. */
export class RenewalService {
  /** Subscription periods whose tax refusal this process has already alarmed on (at most one line per period). */
  private readonly taxRefusalsSeen = new Set<string>();
  /**
   * C1: the subscription, attempt and UTC hour keys whose `billing.renewal.send_capped` line this process already wrote
   * (a capped charge is asked again every pass; one line an hour says it). Holds only the current hour's keys.
   */
  private readonly sendCapsSeen = new Set<string>();
  private sendCapsHour = "";

  constructor(private readonly deps: RenewalDeps) {}

  async runOnce(): Promise<RenewalReport> {
    const report: RenewalReport = {
      charged: 0, postponed: 0, skipped: 0, dunning: 0, busy: 0, recovered: 0, held: 0, failed: 0, taxRefused: 0, invalid: 0
    };
    const now = this.deps.clock();
    // The distinct codes of this tick's failures (`failureCode`), for its one report line.
    const codes = new Set<string>();
    // D5 5d: each pass has its own try, so a failure in one never stops the next. One due list per payment system.
    const passes: Array<() => Promise<void>> = this.systems().map((system) => () => this.renewDue(now, system, report, codes));
    passes.push(() => this.recoverPaymentCharges(now, report, codes));
    passes.push(() => this.decidePending(now, report, codes));
    for (const pass of passes) {
      try {
        await pass();
      } catch (error) {
        report.failed += 1;
        codes.add(failureCode(error));
      }
    }
    // One content-free line per tick with trouble: the counts and the failures' distinct codes, never an id. A failure
    // the tick counts here may name no charge or hold (a renewal that fails before either), so this line is its record.
    if (report.failed > 0 || report.taxRefused > 0) {
      this.deps.audit("billing.renewal.report", {
        failed: report.failed, taxRefused: report.taxRefused, codes: report.failed > 0 ? [...codes].sort().join(",") : ""
      });
    }
    return report;
  }

  /** The payment system this API renews: its NETOPIA environment. */
  private systems(): ReadonlyArray<RenewalSystem> {
    return [Object.freeze({ provider: "netopia" as const, environment: this.deps.netopia.paymentEnvironment })];
  }

  private netopiaDeps(): NetopiaRenewalDeps {
    return this.deps.netopia;
  }

  /** Every due subscription of one payment system, page by page (P1b's cursor), until a page is short. */
  private async renewDue(now: Date, system: RenewalSystem, report: RenewalReport, codes: Set<string>): Promise<void> {
    const invalid = new Set<string>();
    let after: DueRenewalCursor | null = null;
    try {
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const due = await this.deps.repository.dueRenewals(now, renewalLeadMs(), PAGE, {
          provider: system.provider, environment: system.environment, after,
          onInvalid: (subscriptionId) => { invalid.add(subscriptionId); }
        });
        for (const state of due) {
          if (!renewable(state, now)) {
            report.skipped += 1;
            continue;
          }
          try {
            const leased = await this.deps.jobs.withSubscriptionLease(state.subscriptionId, () => this.renew(state.subscriptionId));
            if (leased.kind === "BUSY") report.busy += 1;
            else report[leased.value] += 1;
          } catch (error) {
            // A tax refusal is its own alarm (`taxRefused`), never a failure of the tick.
            if (codeOf(error) === "TAX_SERVICE_REFUSED") report.taxRefused += 1;
            else {
              report.failed += 1;
              codes.add(failureCode(error));
            }
          }
        }
        const last = due.at(-1);
        if (due.length < PAGE || last === undefined || last.currentPeriodEnd === null) break;
        after = Object.freeze({ periodEnd: last.currentPeriodEnd, subscriptionId: last.subscriptionId });
      }
    } finally {
      // One content-free line per tick: the count and the code, never an id (P16's owner summary lists them).
      report.invalid = invalid.size;
      if (invalid.size > 0) {
        this.deps.audit("billing.renewal.history_invalid", { count: invalid.size, code: "BILLING_SUBSCRIPTION_EVENTS_INVALID" });
      }
    }
  }

  /**
   * R-34, R3-2: an owner the stop port names (a pending or finished erasure, or an account the age gate froze) is
   * never charged: no rebill, retry charge, dunning retry or resubmission. One content-free line says so, named for
   * the stop, never its cause (the port answers only yes or no, and a frozen account is no erasure).
   */
  async erasureBlocks(ownerRef: string): Promise<boolean> {
    if (this.deps.erasurePending === undefined || !(await this.deps.erasurePending(ownerRef))) return false;
    this.deps.audit("billing.renewal.owner_stopped", {});
    return true;
  }

  /**
   * B1 (NETOPIA answers 2026-10-21, Q22: at most 3 saved-card tries a day): whether one more saved-card call may go out
   * for this subscription now. Allowed while its RENEWAL charges of the last 30 days hold fewer than 2 counted sends
   * (`savedCardSendLeft`) since `max(now − 24 h, card.createdAt)`: a card's sends start when it was stored, so a new
   * card after a card change starts from zero. The sends are read per subscription from the charge events (a charge row
   * does not name its card; no migration), so only a send between a new token's storage and its adoption is
   * over-counted. No usable card: no NETOPIA call will be made (the CARD_NOT_SAVED path decides), so true. Each caller asks inside the subscription lease it already holds, right
   * before the call's marker is written, so the renewal tick's recovery and the maintenance retry never both see room
   * for one more send. False writes one content-free line (`attempt`, when the caller names it), at most once per
   * subscription, attempt and UTC hour in this process (C1).
   */
  async savedCardSendAllowed(state: SubscriptionState, now: Date, attempt?: number): Promise<boolean> {
    const card = await usableSavedCard(this.deps.repository, state, now);
    if (card === null) return true;
    const since = new Date(Math.max(now.getTime() - DAY_MS, card.createdAt.getTime()));
    const lookBack = now.getTime() - PAYMENT_LOOK_BACK_MS;
    const charges: ChargeWithEvents[] = [];
    for (const row of await this.deps.repository.chargesForSubscription(state.subscriptionId)) {
      if (row.kind !== "RENEWAL" || row.createdAt.getTime() < lookBack) continue;
      const charge = await this.deps.repository.charge(row.chargeId);
      if (charge !== null) charges.push(charge);
    }
    if (savedCardSendLeft(charges, since)) return true;
    const hour = now.toISOString().slice(0, 13);
    if (hour !== this.sendCapsHour) {
      this.sendCapsSeen.clear();
      this.sendCapsHour = hour;
    }
    const key = `${state.subscriptionId}:${attempt ?? ""}`;
    if (!this.sendCapsSeen.has(key)) {
      this.sendCapsSeen.add(key);
      this.deps.audit("billing.renewal.send_capped", attempt === undefined ? {} : { attempt });
    }
    return false;
  }

  /**
   * Runs under the subscription lease: the state is folded again here, never trusted from the due list. "dunning":
   * the tax service stayed down past Q-1's window, and the normal dunning started with no charge.
   */
  async renew(subscriptionId: string): Promise<"charged" | "postponed" | "skipped" | "dunning"> {
    const now = this.deps.clock();
    const state = foldSubscription(await this.deps.repository.subscriptionEvents(subscriptionId));
    if (!renewable(state, now) || await this.erasureBlocks(state.ownerRef)) return "skipped";
    const periodStart = state.currentPeriodEnd!;
    const charges = await this.deps.repository.chargesForSubscription(subscriptionId);
    if (charges.some((charge) => charge.kind === "RENEWAL" && charge.periodStart.getTime() === periodStart.getTime())) return "skipped";
    // P12c: an upgrade of this period still waiting for its payment settles first, so the renewal is priced at the
    // plan it settles to; the next 60-second pass tries again. The wait can outlast the period end (an unknown
    // upgrade settles after P14a's 30-minute adoption wait), so it is R2 Q-1's pending renewal: the plan is kept by
    // one RENEWAL_PENDING row, written now — inside the lead, before the period end — so paid access never lapses
    // between two passes. The next period still starts at `periodStart`. A day-old unsettled upgrade no longer holds
    // the renewal: if it is paid once this renewal's charge exists, or after RENEWED moved the period, the UPGRADE
    // settlement refunds it in full and writes nothing.
    if (await this.upgradeUnsettled(state, charges, now)) {
      await this.holdPending(state, periodStart, now, "UPGRADE_UNSETTLED");
      return "skipped";
    }
    const priced = await this.pricedOrPending(state, periodStart, now);
    if (priced === null) return "dunning";
    const decision = renewalNoticeDecision({
      freshTotalMicros: priced.tax.totalMicros, announcedTotalMicros: state.announcedTotalMicros,
      lastNoticeAt: state.lastNoticeAt, now, noticeBusinessDays: this.deps.policy.renewalNoticeBusinessDays
    });
    switch (decision.kind) {
      case "NOTICE":
        return (await this.postpone(state, decision.until, now, priced)) ? "postponed" : "skipped";
      case "WAIT":
        return (await this.postpone(state, decision.until, now, null)) ? "postponed" : "skipped";
      case "CHARGE":
        break;
      default:
        return exhaustive(decision);
    }
    // B1 (NETOPIA Q22), read under this lease right before the charge and its marker are written: a card that already
    // made its 2 sends in the last 24 hours is not charged now; the plan is kept (Q-1's hold) and a later tick tries again.
    if (!(await this.savedCardSendAllowed(state, now, 1))) {
      await this.holdPending(state, periodStart, now, "SAVED_CARD_DAILY_LIMIT");
      return "skipped";
    }
    const created = await this.createCharge(state, priced, periodStart, now);
    if (created === null) return "skipped";
    await this.submit(created.charge, created.state);
    return "charged";
  }

  /** An UPGRADE charge of the current period (P12c's key: it ends with the period) with no outcome yet. */
  private async upgradeUnsettled(state: SubscriptionState, charges: ReadonlyArray<ChargeRow>, now: Date): Promise<boolean> {
    for (const charge of charges) {
      if (charge.kind !== "UPGRADE" || charge.periodEnd.getTime() !== state.currentPeriodEnd?.getTime()) continue;
      if (now.getTime() - charge.createdAt.getTime() >= 86_400_000) continue;
      const read = await this.deps.repository.charge(charge.chargeId);
      if (read !== null && !read.events.some((event) => event.kind === "SUCCEEDED" || event.kind === "FAILED")) return true;
    }
    return false;
  }

  /**
   * The renewal's plan (a scheduled downgrade applies now) at the subscriber's OWN recurring net (Terms §12: never the
   * register's current price, `recurringNetOf`), with only the tax quoted afresh at the stored location (R-39). A
   * history with no recorded net is not charged at a guessed price: one audit line, and the error (retried next tick).
   */
  async freshQuote(state: SubscriptionState, now: Date): Promise<PricedRenewal> {
    const planId = state.scheduledDowngradePlanId ?? state.planId;
    const netMicros = recurringNetOf(await this.deps.repository.subscriptionEvents(state.subscriptionId)).nextRenewalMicros;
    if (netMicros === null) {
      this.deps.audit("billing.renewal.price_missing", {});
      throw new TypedDomainError("BILLING_RECURRING_PRICE_MISSING", "the subscription recorded no recurring net price");
    }
    const context = await storedTaxContext({ billing: this.deps.repository, recordsKey: this.deps.recordsKey }, state);
    // P4's error as it is: TAX_SERVICE_UNAVAILABLE (an outage) and TAX_SERVICE_REFUSED (permanent until fixed) differ.
    const tax = await quoteTaxAt(this.deps.tax, this.deps.policy, context, netMicros, now);
    return Object.freeze({ planId, location: context.quoteLocation, tax });
  }

  /**
   * P2-M10 (controller ruling, 2026-10-02): a dunning retry charges EXACTLY the priced total of the period's latest
   * failed attempt that had a charge, never a fresh quote: the retry's quote row is a copy of that attempt's (the same
   * plan, location, net, tax, rate and total), so a tax change during the dunning never changes what the card is
   * asked for, and the tax service is not called. That total cannot be reused when no attempt of the period was ever
   * priced (Q-1: the renewal and every retry so far found the tax service down) or when the plan to charge is no longer
   * the one that attempt priced. Then A7 decides on a fresh quote: one equal to the announced total is charged (the
   * person was told that amount), any other is `CHANGED` and is never charged; a changed amount waits for an A7 notice
   * (spec §2.5.5), which only a later period gives. A fresh quote's tax errors go back to the caller as they are (Q-1).
   */
  async retryPrice(state: SubscriptionState, periodStart: Date, attempt: number, now: Date): Promise<RetryPrice> {
    const planId = state.scheduledDowngradePlanId ?? state.planId;
    const failed = (await this.deps.repository.chargesForSubscription(state.subscriptionId))
      .filter((charge) => charge.kind === "RENEWAL" && charge.periodStart.getTime() === periodStart.getTime()
        && charge.attempt < attempt && charge.quoteId !== null)
      .sort((left, right) => right.attempt - left.attempt)[0];
    if (failed !== undefined) {
      const quote = await this.deps.repository.quote(failed.quoteId!, state.ownerRef);
      if (quote === null || quote.totalMicros !== failed.totalMicros) {
        throw new TypedDomainError("BILLING_RETRY_QUOTE_MISSING", "a failed renewal attempt without its own quote");
      }
      if (quote.planId === planId) {
        return Object.freeze({ kind: "PRICED", priced: Object.freeze({
          planId,
          location: openQuoteLocation(this.deps.recordsKey, quote.quoteId, quote.locationCiphertext),
          tax: Object.freeze({
            netMicros: quote.netMicros, taxMicros: quote.taxMicros, totalMicros: quote.totalMicros,
            taxRateBasisPoints: quote.taxRateBasisPoints, taxName: quote.taxName, taxCountry: quote.taxCountry,
            taxRegion: quote.taxRegion, status: quote.taxStatus, reference: quote.quadernoRef
          })
        }) });
      }
    }
    const fresh = await this.freshQuote(state, now);
    if (state.announcedTotalMicros !== null && fresh.tax.totalMicros === state.announcedTotalMicros) {
      return Object.freeze({ kind: "PRICED", priced: fresh });
    }
    return Object.freeze({ kind: "CHANGED" });
  }

  /**
   * The renewal's fresh quote; no charge is ever made without one. Q-1: a tax-service OUTAGE keeps the plan inside
   * the window (`holdPending`, no email) and goes back to the tick as the error, so the next tick quotes again; once
   * the window is over it starts the normal dunning with no charge (`failUnpricedAttempt`), and the answer is null.
   * A tax REFUSAL is an operator alarm (`taxRefused`), never dunning; the error goes back to the tick either way.
   */
  private async pricedOrPending(state: SubscriptionState, periodStart: Date, now: Date): Promise<PricedRenewal | null> {
    try {
      return await this.freshQuote(state, now);
    } catch (error) {
      const code = codeOf(error);
      if (code === "TAX_SERVICE_UNAVAILABLE") {
        if (now.getTime() < renewalPendingUntil(state, periodStart).getTime()) {
          await this.holdPending(state, periodStart, now, code);
        } else if (await this.failUnpricedAttempt(state, periodStart, 1, now, now, code)) {
          return null;
        }
      } else if (code === "TAX_SERVICE_REFUSED") {
        await this.taxRefused(state, periodStart, now, error);
      }
      throw error;
    }
  }

  /**
   * A tax refusal at renewal or at a dunning retry (P4: a revoked key, a refused request). One content-free operator
   * alarm per subscription period per process, with P4's detail; no charge, no dunning, no email. Paid access follows
   * the precedent of NETOPIA's refused key: an ACTIVE renewal gets the same RENEWAL_PENDING hold as an outage, labelled
   * with the real code (`holdPending` writes nothing for a PAST_DUE plan, whose grace already runs).
   */
  async taxRefused(state: SubscriptionState, periodStart: Date, now: Date, error: unknown): Promise<void> {
    const key = `${state.subscriptionId}:${periodStart.toISOString()}`;
    if (!this.taxRefusalsSeen.has(key)) {
      this.taxRefusalsSeen.add(key);
      this.deps.audit("billing.renewal.tax_refused", { code: "TAX_SERVICE_REFUSED", reason: taxRefusalDetail(error) });
    }
    await this.holdPending(state, periodStart, now, "TAX_SERVICE_REFUSED");
  }

  /**
   * Ruling Q-1: while an outage blocks the renewal of the period starting at `periodStart` (the tax service down,
   * NETOPIA unreachable or refusing our key, a charge whose outcome is still unknown), the plan stays: ONE
   * `RENEWAL_PENDING` entitlement event per period moves `paid_through` to `renewalPendingUntil` (72 hours past the
   * due instant), with no email. The row keeps the plan and pays for no month: past the period end the person stays in
   * the month that was paid (billing-core `computePaidWindows`). Written under the owner lock, and only while the
   * subscription, folded again inside it, is still ACTIVE on that period with no cancel pending (a cancel, a
   * withdrawal or an erasure in between is never overridden). Nothing is written once the window is over: A8a then
   * ends paid access at `paid_through`. Returns whether it wrote.
   */
  async holdPending(state: SubscriptionState, periodStart: Date, now: Date, code: string): Promise<boolean> {
    const until = renewalPendingUntil(state, periodStart);
    if (now.getTime() >= until.getTime()) return false;
    const inForce = await this.deps.entitlements.current(state.ownerRef, now);
    if (inForce.cause === "RENEWAL_PENDING" && inForce.paidThrough?.getTime() === until.getTime()) return false;
    const written = await this.deps.repository.withTransaction(async (client): Promise<boolean> => {
      await this.deps.jobs.lockOwner(client, state.ownerRef);
      const fresh = foldSubscription(await this.deps.repository.subscriptionEvents(state.subscriptionId, client));
      if (fresh.status !== "ACTIVE" || fresh.cancelRequested || fresh.periodAnchorAt === null
        || fresh.currentPeriodEnd?.getTime() !== periodStart.getTime()) return false;
      await this.deps.entitlements.append(client, {
        ownerRef: fresh.ownerRef, planId: fresh.planId, periodAnchorAt: fresh.periodAnchorAt, cause: "RENEWAL_PENDING",
        effectiveAt: now, subscriptionId: fresh.subscriptionId, paidThrough: until,
        monthCreditOverrideMicros: await paidMonthCreditOverride(this.deps.repository, client, fresh, now)
      });
      return true;
    });
    if (written) this.deps.audit("billing.renewal.pending", { code });
    return written;
  }

  /**
   * One attempt's rows, priced by `priced`: its own RENEWAL quote row (the fresh quote, sealed at the stored location)
   * and the charge row for `periodStart` with this attempt number. Nothing is written here.
   */
  private attemptRows(
    state: SubscriptionState, priced: PricedRenewal, periodStart: Date, attempt: number, now: Date
  ): Readonly<{ quote: QuoteRow; charge: ChargeRow }> {
    const quoteId = randomUUID();
    const sealed = sealQuoteLocation(this.deps.recordsKey, quoteId, priced.location);
    const quote: QuoteRow = Object.freeze({
      quoteId, ownerRef: state.ownerRef, planId: priced.planId, kind: "RENEWAL",
      netMicros: priced.tax.netMicros, taxMicros: priced.tax.taxMicros, totalMicros: priced.tax.totalMicros,
      taxCountry: priced.tax.taxCountry, taxRegion: priced.tax.taxRegion, taxRateBasisPoints: priced.tax.taxRateBasisPoints,
      taxStatus: priced.tax.status, taxName: priced.tax.taxName, quadernoRef: priced.tax.reference,
      expiresAt: new Date(now.getTime() + this.deps.policy.quoteTtlSeconds * 1_000), createdAt: now,
      locationCiphertext: sealed.ciphertext, keyId: sealed.keyId, recurringTotalMicros: null,
      // Spec 2026-10-05 §2.16.3: a renewal (and each retry) is priced in the subscription's own currency.
      currency: state.currency
    });
    const charge: ChargeRow = Object.freeze({
      chargeId: newChargeId(), ownerRef: state.ownerRef, subscriptionId: state.subscriptionId, kind: "RENEWAL", attempt, periodStart,
      periodEnd: computeWindows(state.periodAnchorAt!, periodStart).month.end, quoteId,
      netMicros: quote.netMicros, taxMicros: quote.taxMicros, totalMicros: quote.totalMicros,
      // Spec 2026-10-05 §2.16.4: the charge is in its quote's currency, the subscription's (a dunning retry inherits it).
      currency: quote.currency, createdAt: now,
      // Spec §2.5.4: every charge of a subscription is paid in the system the subscription was created in.
      paymentProvider: state.paymentProvider, paymentEnvironment: state.paymentEnvironment
    });
    return Object.freeze({ quote, charge });
  }

  /** Writes one attempt's quote, charge and first REQUESTED in the caller's transaction (A1: REQUESTED before any call). */
  private async writeAttempt(client: PoolClient, rows: Readonly<{ quote: QuoteRow; charge: ChargeRow }>, now: Date): Promise<void> {
    await this.deps.repository.insertQuote(client, rows.quote);
    await this.deps.repository.insertCharge(client, rows.charge);
    await this.deps.repository.appendChargeEvent(client, chargeEvent(rows.charge.chargeId, "REQUESTED", now, {
      providerPaymentId: null, amountMicros: rows.charge.totalMicros, errorCode: null
    }));
  }

  /**
   * The quote, the charge and its REQUESTED, written only under the owner lock and only if the subscription, folded
   * again inside it, is still the one this renewal was priced for (see "The decision is re-checked under the owner
   * lock"). A pending erasure is asked right before the lock (the port has no transaction form). Every read under
   * the lock runs on its `client`. `null`: nothing was written; the next tick decides again.
   */
  private async createCharge(state: SubscriptionState, priced: PricedRenewal, periodStart: Date, now: Date): Promise<LockedCharge | null> {
    const rows = this.attemptRows(state, priced, periodStart, 1, now);
    if (await this.erasureBlocks(state.ownerRef)) return null;
    return this.deps.repository.withTransaction(async (client): Promise<LockedCharge | null> => {
      await this.deps.jobs.lockOwner(client, state.ownerRef);
      const fresh = foldSubscription(await this.deps.repository.subscriptionEvents(state.subscriptionId, client));
      if (!renewable(fresh, now) || fresh.currentPeriodEnd?.getTime() !== periodStart.getTime()
        || (fresh.scheduledDowngradePlanId ?? fresh.planId) !== priced.planId) return null;
      const existing = await this.deps.repository.chargesForSubscription(state.subscriptionId, client);
      if (existing.some((row) => row.kind === "RENEWAL" && row.periodStart.getTime() === periodStart.getTime())) return null;
      await this.writeAttempt(client, rows, now);
      return Object.freeze({ charge: rows.charge, state: fresh });
    });
  }

  /**
   * A2: a dunning retry is a NEW charge row for the same period with the next attempt number, at the price
   * `retryPrice` chose (P2-M10: the failed attempt's own total): its own RENEWAL quote row. Written under the
   * owner lock only while the subscription, folded again inside it, is still PAST_DUE on this period with no cancel
   * requested, and no charge of this attempt or a later one exists (spec §2.5.6: cancel means no renewal); a pending
   * erasure is asked right before the lock. `null`: nothing was written.
   */
  async createRetryCharge(
    state: SubscriptionState, periodStart: Date, attempt: number, priced: PricedRenewal, now: Date
  ): Promise<LockedCharge | null> {
    const rows = this.attemptRows(state, priced, periodStart, attempt, now);
    if (await this.erasureBlocks(state.ownerRef)) return null;
    return this.deps.repository.withTransaction(async (client): Promise<LockedCharge | null> => {
      await this.deps.jobs.lockOwner(client, state.ownerRef);
      const fresh = foldSubscription(await this.deps.repository.subscriptionEvents(state.subscriptionId, client));
      if (fresh.status !== "PAST_DUE" || fresh.cancelRequested
        || fresh.currentPeriodEnd?.getTime() !== periodStart.getTime()) return null;
      const existing = await this.deps.repository.chargesForSubscription(state.subscriptionId, client);
      if (existing.some((row) => row.kind === "RENEWAL" && row.periodStart.getTime() === periodStart.getTime()
        && row.attempt >= attempt)) return null;
      await this.writeAttempt(client, rows, now);
      return Object.freeze({ charge: rows.charge, state: fresh });
    });
  }

  /**
   * Q-1: an attempt the tax service could not price is a failed attempt of the normal dunning, with no charge row
   * (none may be made without a fresh quote). Attempt 1 is the renewal itself once its 72 hours are over (from ACTIVE);
   * a later one is a dunning retry (from PAST_DUE, the next attempt after the ones the history records). Under the
   * owner lock, on the subscription folded again inside it: still in that status on this period, no cancel pending,
   * and no RENEWAL charge of this attempt or a later one for the period; a pending erasure is asked right before the
   * lock. Written through the settlement's own `writeDunningAttempt`: PAST_DUE with its grace and M5A–C, or past the
   * last retry day ENDED(DUNNING), Free and M6. One content-free line. Returns whether it wrote. `code` is the
   * attempt's `reason`: TAX_SERVICE_UNAVAILABLE, RETRY_TOTAL_CHANGED, or B2's REFUSAL_NOT_RETRIED (the maintenance pass:
   * a refusal NETOPIA's answers of 2026-10-21 (Q15) say is not worth retrying, so the attempt sends nothing).
   */
  async failUnpricedAttempt(
    state: SubscriptionState, periodStart: Date, attempt: number, firstFailedAt: Date, now: Date, code: string
  ): Promise<boolean> {
    if (await this.erasureBlocks(state.ownerRef)) return false;
    const written = await this.deps.repository.withTransaction(async (client): Promise<boolean> => {
      await this.deps.jobs.lockOwner(client, state.ownerRef);
      const events = await this.deps.repository.subscriptionEvents(state.subscriptionId, client);
      const fresh = foldSubscription(events);
      const allowed = attempt === 1
        ? renewable(fresh, now)
        : fresh.status === "PAST_DUE" && !fresh.cancelRequested && (dunningProgress(events, fresh)?.failedAttempts ?? 0) + 1 === attempt;
      if (!allowed || fresh.periodAnchorAt === null || fresh.currentPeriodEnd?.getTime() !== periodStart.getTime()) return false;
      const charges = await this.deps.repository.chargesForSubscription(state.subscriptionId, client);
      if (charges.some((row) => row.kind === "RENEWAL" && row.periodStart.getTime() === periodStart.getTime()
        && row.attempt >= attempt)) return false;
      const customer = await this.deps.repository.customerByOwner(fresh.ownerRef, client);
      if (customer === null) throw new TypedDomainError("BILLING_CUSTOMER_MISSING", "a subscription without its customer");
      await writeDunningAttempt(this.deps, client, {
        subscription: fresh, customerId: customer.customerId, attempt, chargeId: null, reason: code, chargeErrorCode: null,
        bankDeclined: false, declineCode: null, periodStart, firstFailedAt, now
      });
      return true;
    });
    if (written) this.deps.audit("billing.renewal.dunning_unpriced", { attempt, code });
    return written;
  }

  /**
   * Called only under the subscription lease, after the call's marker (the charge's REQUESTED, or a later
   * `RESEND_STARTED`) is committed. Never retries a call whose outcome it could not see. P2-I7: every row the call's
   * answer writes (SUBMITTED, SUBMIT_UNKNOWN, the not-sent REQUESTED, a refusal's FAILED, the hold and the check) is
   * dated by the clock read when the call returned, never by the caller's `now`.
   */
  async submit(charge: ChargeRow, state: SubscriptionState): Promise<void> {
    return this.submitNetopia(charge, state);
  }

  /**
   * A final unpaid state of this renewal's charge: FAILED with the code, then the settlement's dunning. F8 (ruling
   * PR-56): a VOIDED report (the money never moved; the owner may have cancelled that month in NETOPIA's admin) starts
   * or continues no dunning: the plan ends as one refunded before the site saw it paid does (`endGivenBackRenewal`),
   * with no customer email and one O3, as VERIFY_PAYMENT's `netopiaFailed` does for the same report. `declineCode`
   * (B2, NETOPIA answers 2026-10-21, Q15): NETOPIA's refusal code from the answer or the read, kept on the PAST_DUE;
   * the FAILED event keeps `errorCode` unchanged.
   */
  private async refused(
    charge: ChargeRow, errorCode: RenewalFailureCode, providerPaymentId: string | null, now: Date, bankDeclined?: boolean,
    declineCode?: string | null
  ): Promise<void> {
    const quote = charge.quoteId === null ? null : await this.deps.repository.quote(charge.quoteId, charge.ownerRef);
    const customer = await this.deps.repository.customerByOwner(charge.ownerRef);
    if (quote === null || customer === null) throw new TypedDomainError("BILLING_INVOICE_DATA_MISSING", "a charge without its quote or customer");
    const ended = await this.deps.repository.withTransaction(async (client): Promise<boolean> => {
      await this.deps.jobs.lockOwner(client, charge.ownerRef);
      const inserted = await this.deps.repository.appendChargeEvent(client, chargeEvent(charge.chargeId, "FAILED", now, {
        providerPaymentId, amountMicros: charge.totalMicros, errorCode
      }));
      if (inserted === "DUPLICATE") return false;
      if (errorCode === "VOIDED" && providerPaymentId !== null) {
        await endGivenBackRenewal(this.deps, client, { charge, paymentId: providerPaymentId, now });
        return true;
      }
      const events = await this.deps.repository.subscriptionEvents(charge.subscriptionId, client);
      await this.deps.settlement.failed({
        client, now, charge, payment: null, subscription: foldSubscription(events), events, quote,
        ownerRef: charge.ownerRef, customerId: customer.customerId, cardCountry: null, errorCode,
        ...(bankDeclined === undefined ? {} : { bankDeclined }), declineCode: declineCode ?? null
      });
      return false;
    });
    this.deps.audit("billing.payment.failed", { chargeKind: charge.kind, code: errorCode });
    if (ended) this.deps.audit("billing.renewal.refunded_before_seen", { attempt: charge.attempt, voided: true });
  }

  /**
   * Spec §2.9.3: an open RENEWAL charge is probed on its own orderID, resent after its quiet wait, and closed for the
   * owner when its window is over (`recoverNetopiaCharge`). Returns whether it acted.
   */
  async recoverOpenCharge(chargeId: string): Promise<boolean> {
    const now = this.deps.clock();
    const charge = await this.deps.repository.charge(chargeId);
    if (charge === null) return false;
    return this.recoverNetopiaCharge(charge, now);
  }

  /**
   * The end state of a charge that never reached NETOPIA or whose outcome stayed unknown past its window:
   * FAILED(NO_TRANSACTION), one audit line naming why, and the settlement's normal dunning (Q-1: PAST_DUE, its grace,
   * M5A–C). P16b's owner summary lists it.
   */
  private async closeStuck(charge: ChargeRow, code: string, now: Date): Promise<boolean> {
    this.deps.audit("billing.renewal.stuck", { attempt: charge.attempt, code });
    await this.refused(charge, "NO_TRANSACTION", null, now);
    return true;
  }

  /**
   * M3 in the caller's transaction; also used by the look-ahead job (P11b). It takes the owner lock (re-entrant
   * inside the caller's transaction) and folds the subscription again (D5 5d): nothing is queued, and false returned,
   * unless it is still ACTIVE, on the period `state` names, with no cancel pending. W12 (the controller's ruling on
   * P2-I16, A7): RENEWAL_NOTICE_SENT is NOT written here but by `noticeMailSent`, once the email went out, so a changed
   * amount is never charged on a notice that was not sent. Until then the announced total is unchanged, so the renewal
   * at the end of the wait finds the notice missing and queues M3 again (the same ref, a new job once a dead one
   * ended) with a new wait. A notice that goes out late counts from when it went out (the WAIT branch of
   * `renewalNoticeDecision`).
   */
  async writeNotice(client: PoolClient, state: SubscriptionState, priced: PricedRenewal, now: Date, chargeDate: Date): Promise<boolean> {
    await this.deps.jobs.lockOwner(client, state.ownerRef);
    const fresh = foldSubscription(await this.deps.repository.subscriptionEvents(state.subscriptionId, client));
    if (fresh.status !== "ACTIVE" || fresh.cancelRequested || fresh.currentPeriodEnd === null
      || fresh.currentPeriodEnd.getTime() !== state.currentPeriodEnd?.getTime()) return false;
    const customer = await this.deps.repository.customerByOwner(fresh.ownerRef, client);
    if (customer === null) throw new TypedDomainError("BILLING_CUSTOMER_MISSING", "a subscription without its customer");
    await enqueueEmail(this.deps.repository, client, {
      template: "M3", recipient: { kind: "CUSTOMER", customerId: customer.customerId },
      dedupeRef: `${fresh.subscriptionId}:${fresh.currentPeriodEnd.toISOString()}:${priced.tax.totalMicros}`,
      params: {
        plan: priced.planId, totalAmount: microsToDecimal(priced.tax.totalMicros), currency: fresh.currency,
        chargeDate: chargeDate.toISOString(),
        // A25: M3 links to the /cancel page, never to a token.
        cancelPageUrl: new URL("/cancel", this.deps.publicAppUrl).toString()
      },
      notice: {
        subscriptionId: fresh.subscriptionId, periodEnd: fresh.currentPeriodEnd, announcedTotalMicros: priced.tax.totalMicros
      },
      notBefore: now
    });
    return true;
  }

  /**
   * W12 (the controller's ruling on P2-I16, A7): the EMAIL handler's `sent` hook. Once an M3 went out, its notice is
   * recorded (RENEWAL_NOTICE_SENT with the announced total and `sent_at` = when it was sent), under the owner lock and
   * on the same conditions `writeNotice` queued it on: still ACTIVE, on the announced period, with no cancel pending.
   * Otherwise nothing is recorded (an unrecorded notice is only ever re-sent, never charged on). Every other email,
   * and an M3 queued before W12 (no notice fields), passes through untouched.
   */
  async noticeMailSent(job: OutboxJob, sentAt: Date): Promise<void> {
    const {
      template, "notice.subscription_id": subscriptionId, "notice.period_end": periodEnd,
      "notice.announced_total_micros": announcedTotalMicros
    } = job.payload;
    if (template !== "M3" || typeof subscriptionId !== "string" || typeof periodEnd !== "string"
      || typeof announcedTotalMicros !== "number") return;
    const ownerRef = foldSubscription(await this.deps.repository.subscriptionEvents(subscriptionId)).ownerRef;
    await this.deps.repository.withTransaction(async (client) => {
      await this.deps.jobs.lockOwner(client, ownerRef);
      const fresh = foldSubscription(await this.deps.repository.subscriptionEvents(subscriptionId, client));
      if (fresh.status !== "ACTIVE" || fresh.cancelRequested || fresh.currentPeriodEnd?.toISOString() !== periodEnd) return;
      await this.deps.repository.appendSubscriptionEvent(client, subscriptionEvent(fresh, "RENEWAL_NOTICE_SENT", sentAt, {
        announced_total_micros: announcedTotalMicros, sent_at: sentAt.toISOString()
      }));
    });
  }

  /**
   * The notice and the postponement, under the owner lock and only while the subscription, folded again inside it,
   * is still renewable on the same period with no cancel pending (D5 5d): an append after WITHDRAWN or ERASURE_STOPPED
   * would be refused by P1b and roll the transaction back. Returns whether it wrote ("skipped" otherwise).
   */
  private async postpone(state: SubscriptionState, until: Date, now: Date, priced: PricedRenewal | null): Promise<boolean> {
    return this.deps.repository.withTransaction(async (client): Promise<boolean> => {
      await this.deps.jobs.lockOwner(client, state.ownerRef);
      const fresh = foldSubscription(await this.deps.repository.subscriptionEvents(state.subscriptionId, client));
      if (!renewable(fresh, now) || fresh.currentPeriodEnd?.getTime() !== state.currentPeriodEnd?.getTime()) return false;
      if (priced !== null && !(await this.writeNotice(client, fresh, priced, now, until))) return false;
      await this.deps.repository.appendSubscriptionEvent(client, subscriptionEvent(fresh, "RENEWAL_POSTPONED", now, {
        until: until.toISOString(), reason: "NOTICE_PERIOD"
      }));
      await this.deps.entitlements.append(client, {
        ownerRef: fresh.ownerRef, planId: fresh.planId, periodAnchorAt: fresh.periodAnchorAt!, cause: "RENEWAL_POSTPONED",
        effectiveAt: now, subscriptionId: fresh.subscriptionId, paidThrough: until,
        monthCreditOverrideMicros: await paidMonthCreditOverride(this.deps.repository, client, fresh, now)
      });
      return true;
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // N11 — the NETOPIA renewal (spec §2.9).
  // ---------------------------------------------------------------------------------------------------------------

  /** N11 (spec §2.9.3): the open NETOPIA RENEWAL charges of the last 30 days, each under its subscription lease. */
  private async recoverPaymentCharges(now: Date, report: RenewalReport, codes: Set<string>): Promise<void> {
    const netopia = this.netopiaDeps();
    let after: Readonly<{ createdAt: Date; chargeId: string }> | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const open = await this.deps.jobs.openPaymentCharges({
        provider: "netopia", environment: netopia.paymentEnvironment, kinds: ["RENEWAL"],
        createdFrom: new Date(now.getTime() - PAYMENT_LOOK_BACK_MS), after, limit: PAGE
      });
      for (const charge of open) {
        try {
          const leased = await this.deps.jobs.withSubscriptionLease(charge.subscriptionId, () => this.recoverOpenCharge(charge.chargeId));
          if (leased.kind === "RAN" && leased.value) report.recovered += 1;
        } catch (error) {
          report.failed += 1;
          codes.add(failureCode(error));
        }
      }
      const last = open.at(-1);
      if (open.length < PAGE || last === undefined) break;
      after = Object.freeze({ createdAt: last.createdAt, chargeId: last.chargeId });
    }
  }

  /** N11 (spec §2.9.4): the SUBMITTED, unsettled NETOPIA renewals: held until their deadline, then decided by one read. */
  private async decidePending(now: Date, report: RenewalReport, codes: Set<string>): Promise<void> {
    const netopia = this.netopiaDeps();
    let after: Readonly<{ createdAt: Date; chargeId: string }> | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const waiting = await this.deps.jobs.submittedPaymentRenewals({
        provider: "netopia", environment: netopia.paymentEnvironment,
        createdFrom: new Date(now.getTime() - PAYMENT_LOOK_BACK_MS), submittedBefore: new Date(now.getTime() - 60_000),
        after, limit: PAGE
      });
      for (const charge of waiting) {
        try {
          const leased = await this.deps.jobs.withSubscriptionLease(charge.subscriptionId, () => this.decidePendingRenewal(charge.chargeId));
          if (leased.kind === "RAN" && leased.value) report.recovered += 1;
        } catch (error) {
          report.failed += 1;
          codes.add(failureCode(error));
        }
      }
      const last = waiting.at(-1);
      if (waiting.length < PAGE || last === undefined) break;
      after = Object.freeze({ createdAt: last.createdAt, chargeId: last.chargeId });
    }
  }

  /**
   * Spec §2.9.2 steps 1–3: what a saved-card charge needs before it is sent: a usable card and a complete payer (names,
   * phone and address from the newest profile, the account's current email, the profile's `paymentIp` else the checkout
   * quote's address). `CARD_NOT_SAVED` when either is missing. A read that fails throws (nothing is sent).
   */
  private async preparedCharge(charge: ChargeRow, state: SubscriptionState, now: Date): Promise<SavedCardCharge | "CARD_NOT_SAVED"> {
    const netopia = this.netopiaDeps();
    const card = await usableSavedCard(this.deps.repository, state, now);
    if (card === null) return "CARD_NOT_SAVED";
    const stored = await storedTaxContext({ billing: this.deps.repository, recordsKey: this.deps.recordsKey }, state);
    const email = await netopia.recipients.currentAddress(stored.customerId);
    const payer = payerFromProfile(stored.profile, email);
    const payerIp = stored.profile?.paymentIp ?? stored.quoteLocation.ip;
    if (payer === null || payerIp === null) return "CARD_NOT_SAVED";
    const quote = charge.quoteId === null ? null : await this.deps.repository.quote(charge.quoteId, charge.ownerRef);
    const locale = stored.profile?.locale ?? "en";
    return Object.freeze({
      orderId: charge.chargeId, amountMicros: charge.totalMicros, currency: charge.currency,
      description: netopia.orderText("ORDER_PLAN", locale, { plan: planName(quote?.planId ?? state.planId) }),
      payer, cardToken: openCardToken(this.deps.recordsKey, card), payerIp,
      returnUrl: paymentReturnUrl(this.deps.publicAppUrl, "/checkout/return", charge.chargeId),
      notifyUrl: netopiaNotifyUrl(this.deps.publicAppUrl), language: netopiaLanguageOf(locale)
    });
  }

  /**
   * N11 (spec §2.9.2): the first call of a NETOPIA renewal charge, after its REQUESTED is committed. No usable card or no
   * complete payer: FAILED(CARD_NOT_SAVED) with no call. A preparation that cannot read (the account's address, the
   * records) leaves a CHARGE_NOT_SENT marker, so the recovery retries it on the not-sent backoff instead of reading it as a
   * call that died, and the error goes back to the tick.
   */
  private async submitNetopia(charge: ChargeRow, state: SubscriptionState): Promise<void> {
    let prepared: SavedCardCharge | "CARD_NOT_SAVED";
    try {
      prepared = await this.preparedCharge(charge, state, this.deps.clock());
    } catch (error) {
      await this.notSent(charge, state, "CHARGE_NOT_SENT", this.deps.clock());
      throw error;
    }
    if (prepared === "CARD_NOT_SAVED") {
      await this.refused(charge, "CARD_NOT_SAVED", null, this.deps.clock(), false);
      return;
    }
    await this.sendNetopia(charge, state, prepared, false);
  }

  /**
   * One saved-card call (the first, or a resend: always the charge's own orderID) and its answer (spec §2.9.2 step 4).
   * Every row is dated by the clock read when the call returned (P2-I7). Ruling PR-11: a FIRST send answered from a `56`
   * (`answeredOrderReused`) is an anomaly: one content-free audit line and O3 ORDER_REUSED, then the answer is recorded
   * as this order's report; a resend is expected to meet a 56 and writes nothing more. `resumes`: the owner's resume
   * markers the charge already holds (`resend` counts them; a first send has none), for the refusal's O3 (`notSent`).
   */
  private async sendNetopia(
    charge: ChargeRow, state: SubscriptionState, request: SavedCardCharge, resend: boolean, resumes = 0
  ): Promise<void> {
    let answer: PaymentReport;
    try {
      answer = await this.netopiaDeps().payments.chargeSavedCard(request);
    } catch (error) {
      const now = this.deps.clock();
      const code = paymentErrorCode(error);
      // A payer the package refused is a programming error the check above should have caught. On a first send nothing
      // reached NETOPIA: the same CARD_NOT_SAVED. On a resend an earlier call may hold the payment: only not sent.
      if (code === "PAYMENT_PAYER_INCOMPLETE") {
        if (resend) await this.notSent(charge, state, "CHARGE_NOT_SENT", now);
        else await this.refused(charge, "CARD_NOT_SAVED", null, now, false);
        return;
      }
      if (code === "PAYMENT_PROVIDER_UNAVAILABLE" || code === "PAYMENT_CREDENTIALS_REFUSED" || code === "PAYMENT_CONFIGURATION_REFUSED") {
        await this.notSent(charge, state, NETOPIA_NOT_SENT[code], now, resumes);
        return;
      }
      // PAYMENT_OUTCOME_UNKNOWN, an answer of an unexpected shape, anything else: it may have reached NETOPIA (§2.9.3).
      // PR-27: the full code `PAYMENT_OUTCOME_UNKNOWN:56` says NETOPIA confirmed the order exists.
      answerRejected(this.deps.audit, error, "renewal");
      const recorded = error instanceof TypedDomainError && error.code === "PAYMENT_OUTCOME_UNKNOWN:56" ? ORDER_EXISTS : "CHARGE_OUTCOME_UNKNOWN";
      await this.deps.repository.withTransaction((client) => this.deps.repository.appendChargeEvent(client,
        chargeEvent(charge.chargeId, "SUBMIT_UNKNOWN", now, { providerPaymentId: null, amountMicros: charge.totalMicros, errorCode: recorded })));
      this.deps.audit("billing.renewal.unknown", { attempt: charge.attempt, code: recorded });
      if (charge.attempt === 1) await this.holdPending(state, charge.periodStart, now, recorded);
      return;
    }
    const now = this.deps.clock();
    if (!resend && answeredOrderReused(answer)) {
      this.deps.audit("billing.payment.order_reused", { orderId: charge.chargeId });
      await queuePaymentAlert(this.deps, {
        code: "ORDER_REUSED", reference: `charge ${charge.chargeId}`, nextSteps: OWNER_STEPS.ORDER_REUSED,
        dedupeRef: `ORDER_REUSED:${charge.chargeId}`, now
      });
    }
    await this.recordAnswer(charge, answer, now);
  }

  /**
   * Ruling C-8 / D5 5i: nothing was charged. The request stands (a REQUESTED with why), the renewal itself is held (Q-1),
   * no email reaches the person; a refused key or a refusal of our own settings emails the owner at once (O3, once per
   * code and hour) and a refused key raises the operator alarm. B1 part 2 (NETOPIA answers 2026-10-21, Q22): such a
   * refusal is then never sent again by itself (`recoverNetopiaCharge`); the O3 names the owner's resume command. A
   * refusal that follows the owner's resume (`resumes` > 0: the charge's `CHARGE_RESUMED` markers) gets its own O3
   * (`:r<resumes>` on the dedupe ref), so the owner hears that the renewal waits again even within the same hour;
   * before any resume, several refusals in one hour still give one email.
   */
  private async notSent(charge: ChargeRow, state: SubscriptionState, code: string, now: Date, resumes = 0): Promise<void> {
    await this.deps.repository.withTransaction((client) => this.deps.repository.appendChargeEvent(client,
      chargeEvent(charge.chargeId, "REQUESTED", now, { providerPaymentId: null, amountMicros: charge.totalMicros, errorCode: code })));
    this.deps.audit("billing.renewal.unknown", { attempt: charge.attempt, code });
    if (code === "CHARGE_CREDENTIALS_REFUSED") this.deps.audit("billing.payment.credentials_refused", { operation: "charge" });
    if (code === "CHARGE_CREDENTIALS_REFUSED" || code === "CHARGE_CONFIGURATION_REFUSED") {
      await queuePaymentAlert(this.deps, {
        code, reference: `charge ${charge.chargeId}`, nextSteps: OWNER_STEPS[code],
        dedupeRef: resumes > 0 ? `${code}:${hourOf(now)}:r${resumes}` : `${code}:${hourOf(now)}`, now
      });
    }
    if (charge.attempt === 1) await this.holdPending(state, charge.periodStart, now, code);
  }

  /**
   * A report NETOPIA gave for this charge's order, from the charge's answer or a probe. SUBMITTED with its ntpID (a
   * repeat is a no-op: P1a's per-payment index answers DUPLICATE). A final unpaid state then writes FAILED at once
   * (`renewalFailureOf`: a renewal never waits for a bank check nobody can finish); any other state stores the saved card
   * the answer carries (NETOPIA issues a new token with each token payment) and brings VERIFY_PAYMENT forward.
   */
  private async recordAnswer(charge: ChargeRow, answer: PaymentReport, at: Date): Promise<void> {
    const failure = renewalFailureOf(answer.state);
    await this.deps.repository.withTransaction(async (client) => {
      await this.deps.repository.appendChargeEvent(client, chargeEvent(charge.chargeId, "SUBMITTED", at, {
        providerPaymentId: answer.providerPaymentId, amountMicros: charge.totalMicros, errorCode: null
      }));
      if (failure !== null) return;
      await this.storeAnsweredCard(client, charge, answer, at);
      await queueVerifyNow(this.deps, client, charge.chargeId, at);
    });
    if (failure === null) {
      this.deps.kick();
      return;
    }
    await this.refused(
      charge, failure, answer.providerPaymentId, at, failure === "PAYMENT_DECLINED" && answer.bankDeclined, answer.declineCode
    );
  }

  /**
   * Spec §2.9.2 step 4: a saved card in the answer becomes a `card_token` row at once (`storeReportedCard`: sealed, AAD
   * naming the row, sourced from this charge); adoption is VERIFY_PAYMENT's settlement's (§2.15.2). One row per charge:
   * a later probe of the same charge that carries a card again adds none.
   */
  private async storeAnsweredCard(client: PoolClient, charge: ChargeRow, answer: PaymentReport, at: Date): Promise<void> {
    await storeReportedCard({ repository: this.deps.repository, recordsKey: this.deps.recordsKey }, client, charge, answer, at);
  }

  /**
   * One status read of this charge's order (spec §2.9.3 step 1, §2.9.4), with the best ntpID we hold: the charge's
   * SUBMITTED one, else the newest stored notice's for the order, else none (N-16). Every read writes its content-free
   * `billing.status_read` row (the state, NO_SUCH_ORDER, or the error code). An error, or an answer for another order,
   * is "UNREADABLE", never thrown.
   */
  private async readStatus(charge: ChargeWithEvents, now: Date): Promise<PaymentReport | "NO_SUCH_ORDER" | "UNREADABLE"> {
    const submitted = [...charge.events].reverse()
      .find((event) => event.kind === "SUBMITTED" && event.providerPaymentId !== null)?.providerPaymentId ?? null;
    const notice = submitted !== null ? null
      : await this.deps.repository.withTransaction((client) => this.deps.repository.newestNoticeForOrder(client, charge.chargeId));
    let read: PaymentReport | "NO_SUCH_ORDER" | "UNREADABLE";
    let outcome: string;
    try {
      const answer = await this.netopiaDeps().payments.status({
        orderId: charge.chargeId, providerPaymentId: submitted ?? notice?.providerPaymentId ?? null
      });
      if (answer !== "NO_SUCH_ORDER" && answer.orderId !== charge.chargeId) {
        read = "UNREADABLE";
        outcome = "PAYMENT_RESPONSE_INVALID";
      } else {
        read = answer;
        outcome = answer === "NO_SUCH_ORDER" ? answer : answer.state;
      }
    } catch (error) {
      const code = paymentErrorCode(error);
      if (code === "PAYMENT_CREDENTIALS_REFUSED") this.deps.audit("billing.payment.credentials_refused", { operation: "status" });
      read = "UNREADABLE";
      outcome = code ?? "PAYMENT_RESPONSE_INVALID";
    }
    await this.deps.repository.withTransaction((client) => this.deps.repository.insertStatusRead(client, {
      chargeId: charge.chargeId, at: now, outcome
    }));
    return read;
  }

  /** O3 RENEWAL_OUTCOME_OPEN, once per charge (spec §2.9.3 step 4, §2.9.4). */
  private async outcomeOpen(charge: ChargeRow, now: Date): Promise<void> {
    const queued = await queuePaymentAlert(this.deps, {
      code: "RENEWAL_OUTCOME_OPEN", reference: `charge ${charge.chargeId}`, nextSteps: OWNER_STEPS.RENEWAL_OUTCOME_OPEN,
      dedupeRef: `RENEWAL_OUTCOME_OPEN:${charge.chargeId}`, now
    });
    if (queued) this.deps.audit("billing.renewal.outcome_open", { attempt: charge.attempt });
  }

  /**
   * When a NETOPIA attempt's window ends: the renewal itself at Q-1's 72 hours past its due instant, a retry 24 hours
   * after its first marker. Null for a charge with no marker yet. B1 part 2 (NETOPIA answers 2026-10-21, Q22): the
   * owner's resume gives the charge a fresh day: with a `CHARGE_RESUMED`, the window ends at the later of that end and
   * 24 hours after the newest resume, so a renewal resumed after its 72 hours is still sent, not closed NO_TRANSACTION.
   */
  private paymentWindowEnd(charge: ChargeWithEvents, state: SubscriptionState): Date | null {
    let end: Date | null;
    if (charge.attempt === 1) end = renewalPendingUntil(state, charge.periodStart);
    else {
      const first = charge.events.find((event) => event.kind === "REQUESTED") ?? null;
      end = first === null ? null : new Date(first.at.getTime() + DAY_MS);
    }
    const resumed = charge.events.filter((event) => event.kind === "REQUESTED" && event.errorCode === CHARGE_RESUMED).at(-1);
    if (resumed === undefined) return end;
    const resumedEnd = new Date(resumed.at.getTime() + DAY_MS);
    return end === null || resumedEnd.getTime() > end.getTime() ? resumedEnd : end;
  }

  /**
   * N11 (spec §2.9.3, ruling C-8): the recovery of an open NETOPIA renewal charge, always on its own orderID.
   * 1. A call marker with no outcome after 10 minutes: the process died during the call (SUBMIT_INTERRUPTED, held).
   * 2. Calls that all proved nothing was sent: an outage is retried on the not-sent backoff (1, 5, 15, 60 minutes, then
   *    hourly), and at the window's end it closes FAILED(NO_TRANSACTION) and the dunning starts (Q-1). B1 part 2 (NETOPIA
   *    answers 2026-10-21, Q22: at most 3 saved-card tries a day): our own setup's refusal (`OUR_SETUP_CODES`) is never
   *    sent again by itself and never closed; the owner was told at the refusal (O3), and the charge waits for the
   *    owner's resume command. A `CHARGE_RESUMED` is sent again at once, still through `resend` (the daily cap, the card
   *    and the payer apply), within the fresh day `paymentWindowEnd` gives it.
   * 3. A call that may have reached NETOPIA: a status read a minute after the unknown, then hourly; a report decides.
   *    After 30 quiet minutes (then hourly), a resend with the same orderID (NETOPIA processes it or answers 56).
   *    At the window's end a fresh read (one made at or after it, then hourly) decides: NO_SUCH_ORDER closes
   *    FAILED(NO_TRANSACTION) unless NETOPIA confirmed the order exists (PR-27) or the charge waits for the owner after
   *    our own setup refused its resend (then nothing: no close, no alert); an unreadable or confirmed order is
   *    never closed (O3 RENEWAL_OUTCOME_OPEN); a report is recorded. Its status reads go on whatever its last call was;
   *    a resend waits for the owner after our own setup's refusal (as in 2), and follows a resume at once.
   * A plan no longer renewable (cancelled, ended, moved on) is never sent again; with nothing ever sent it closes now.
   */
  private async recoverNetopiaCharge(charge: ChargeWithEvents, now: Date): Promise<boolean> {
    const trail = charge.events.filter((event) => event.kind === "REQUESTED" || event.kind === "SUBMIT_UNKNOWN");
    const last = trail.at(-1);
    if (last === undefined) return false;
    const blind = charge.events.filter((event) => event.kind === "SUBMIT_UNKNOWN");
    const notSentLast = last.kind === "REQUESTED" && last.errorCode !== null && NOT_SENT_CODES.has(last.errorCode);
    // B1 part 2 (Q22): held for the owner after our own setup's refusal; released by the owner's resume.
    const waitsForOwner = notSentLast && OUR_SETUP_CODES.has(last.errorCode!);
    const resumed = notSentLast && last.errorCode === CHARGE_RESUMED;
    if (last.kind === "REQUESTED" && !notSentLast) {
      if (now.getTime() - last.at.getTime() < 10 * 60_000) return false;
      await this.deps.repository.withTransaction((client) => this.deps.repository.appendChargeEvent(client,
        chargeEvent(charge.chargeId, "SUBMIT_UNKNOWN", now, { providerPaymentId: null, amountMicros: charge.totalMicros, errorCode: "SUBMIT_INTERRUPTED" })));
      this.deps.audit("billing.renewal.unknown", { attempt: charge.attempt, code: "SUBMIT_INTERRUPTED" });
      if (charge.attempt === 1) {
        const state = foldSubscription(await this.deps.repository.subscriptionEvents(charge.subscriptionId));
        await this.holdPending(state, charge.periodStart, now, "SUBMIT_INTERRUPTED");
      }
      return false;
    }
    const fresh = foldSubscription(await this.deps.repository.subscriptionEvents(charge.subscriptionId));
    const windowEnd = this.paymentWindowEnd(charge, fresh);
    const windowOver = windowEnd !== null && now.getTime() >= windowEnd.getTime();
    const live = (charge.attempt === 1 ? fresh.status === "ACTIVE" : fresh.status === "PAST_DUE")
      && !fresh.cancelRequested && fresh.currentPeriodEnd?.getTime() === charge.periodStart.getTime();
    // The calls that failed before reaching NETOPIA (the owner's resume is no call, so it does not lengthen the backoff).
    const notSentCount = trail.filter((event) => event.kind === "REQUESTED" && event.errorCode !== null
      && event.errorCode !== CHARGE_RESUMED && NOT_SENT_CODES.has(event.errorCode)).length;
    if (blind.length === 0) {
      // Every call proved nothing was sent: no money can be on this order.
      if (!live) {
        await this.refused(charge, "NO_TRANSACTION", null, now);
        return true;
      }
      // Held for the owner: no resend and no close; the O3 at the refusal already told the owner, so none at the end.
      if (waitsForOwner) return false;
      if (windowOver) return this.closeStuck(charge, last.errorCode ?? "CHARGE_NOT_SENT", now);
      if (!resumed && now.getTime() - last.at.getTime() < notSentBackoffMs(notSentCount)) return false;
      return this.resend(charge, fresh, now, "CARD_NOT_SAVED_CLOSES");
    }
    const lastBlind = blind.at(-1)!;
    if (now.getTime() - lastBlind.at.getTime() < 60_000) return false;
    const lastRead = await this.deps.repository.lastStatusRead(charge.chargeId);
    const readDue = lastRead === null || lastRead.at.getTime() < lastBlind.at.getTime()
      || now.getTime() - lastRead.at.getTime() >= HOUR_MS
      || (windowOver && windowEnd !== null && lastRead.at.getTime() < windowEnd.getTime());
    if (readDue) {
      const read = await this.readStatus(charge, now);
      if (read !== "NO_SUCH_ORDER" && read !== "UNREADABLE") {
        await this.recordAnswer(charge, read, now);
        return true;
      }
      if (windowOver) {
        const confirmed = blind.some((event) => event.errorCode === ORDER_EXISTS);
        if (read === "NO_SUCH_ORDER" && !confirmed) {
          // Ruling C-8, B1 part 2 (Q22): a charge held for the owner after our own setup refused its resend is never
          // closed into the dunning (NO_TRANSACTION would email the person and retry); the owner was told at the
          // refusal, so no new alert either. It waits for the owner's resume, its status reads going on hourly.
          if (waitsForOwner) return false;
          return this.closeStuck(charge, "CHARGE_OUTCOME_UNKNOWN", now);
        }
        await this.outcomeOpen(charge, now);
        return false;
      }
    }
    if (!live || windowOver || waitsForOwner) return false;
    const resends = trail.filter((event) => event.kind === "REQUESTED" && event.errorCode === RESEND_STARTED).length;
    const quietMs = resumed ? 0 : notSentLast ? notSentBackoffMs(notSentCount) : resends === 0 ? 30 * 60_000 : HOUR_MS;
    if (now.getTime() - last.at.getTime() < quietMs) return false;
    return this.resend(charge, fresh, now, "CARD_NOT_SAVED_WAITS");
  }

  /**
   * A resend with the charge's own orderID, its marker committed first (a process that dies during it leaves the marker,
   * which becomes SUBMIT_INTERRUPTED). Without a usable card or payer now: a charge nothing of which reached NETOPIA fails
   * CARD_NOT_SAVED (`..._CLOSES`); one that may hold a payment is only read on (`..._WAITS`). B1 (NETOPIA answers
   * 2026-10-21, Q22): a resend the card's daily allowance holds (`savedCardSendAllowed`) is not made and writes no marker.
   * C1: the allowance is asked first (it answers true when there is no usable card, so the card paths below still
   * decide), so a capped resend neither opens the token nor reads the payer each pass; still under the caller's lease.
   */
  private async resend(
    charge: ChargeWithEvents, state: SubscriptionState, now: Date, missingCard: "CARD_NOT_SAVED_CLOSES" | "CARD_NOT_SAVED_WAITS"
  ): Promise<boolean> {
    if (await this.erasureBlocks(state.ownerRef)) return false;
    // B1 (NETOPIA Q22), under the caller's lease before the marker: no third send in 24 hours; a later pass resends.
    if (!(await this.savedCardSendAllowed(state, now, charge.attempt))) return false;
    let prepared: SavedCardCharge | "CARD_NOT_SAVED";
    try {
      prepared = await this.preparedCharge(charge, state, now);
    } catch (error) {
      await this.notSent(charge, state, "CHARGE_NOT_SENT", now);
      throw error;
    }
    if (prepared === "CARD_NOT_SAVED") {
      if (missingCard === "CARD_NOT_SAVED_WAITS") return false;
      await this.refused(charge, "CARD_NOT_SAVED", null, now, false);
      return true;
    }
    await this.deps.repository.withTransaction((client) => this.deps.repository.appendChargeEvent(client,
      chargeEvent(charge.chargeId, "REQUESTED", now, { providerPaymentId: null, amountMicros: charge.totalMicros, errorCode: RESEND_STARTED })));
    const resumes = charge.events.filter((event) => event.kind === "REQUESTED" && event.errorCode === CHARGE_RESUMED).length;
    await this.sendNetopia(charge, state, prepared, true, resumes);
    return true;
  }

  /**
   * N11 (spec §2.9.4): a SUBMITTED, unsettled NETOPIA renewal. Before its deadline (attempt 1: the window's end, with the
   * Q-1 hold; a retry: 24 hours after its first marker) it is only held. At the deadline (a read made at or after it), and
   * hourly after it, one read: a final unpaid state records FAILED and the dunning starts; PAID brings VERIFY_PAYMENT
   * forward; NO_SUCH_ORDER closes NO_TRANSACTION (ruling PR-10, audit code PAYMENT_NOT_FOUND); anything else keeps it
   * held and tells the owner once. Returns whether it decided the charge.
   */
  async decidePendingRenewal(chargeId: string): Promise<boolean> {
    const now = this.deps.clock();
    const charge = await this.deps.repository.charge(chargeId);
    if (charge === null || charge.paymentProvider !== "netopia" || charge.kind !== "RENEWAL") return false;
    if (charge.events.some((event) => event.kind === "SUCCEEDED" || event.kind === "FAILED")) return false;
    const state = foldSubscription(await this.deps.repository.subscriptionEvents(charge.subscriptionId));
    const deadline = this.paymentWindowEnd(charge, state);
    if (deadline === null) return false;
    if (now.getTime() < deadline.getTime()) {
      if (charge.attempt === 1) await this.holdPending(state, charge.periodStart, now, "PAYMENT_NOT_VERIFIED");
      return false;
    }
    const lastRead = await this.deps.repository.lastStatusRead(charge.chargeId);
    if (lastRead !== null && lastRead.at.getTime() >= deadline.getTime() && now.getTime() - lastRead.at.getTime() < HOUR_MS) {
      return false;
    }
    const read = await this.readStatus(charge, now);
    if (read === "NO_SUCH_ORDER") return this.closeStuck(charge, "PAYMENT_NOT_FOUND", now);
    if (read !== "UNREADABLE") {
      const failure = renewalFailureOf(read.state);
      if (failure !== null) {
        await this.refused(
          charge, failure, read.providerPaymentId, now, failure === "PAYMENT_DECLINED" && read.bankDeclined, read.declineCode
        );
        return true;
      }
      if (read.state === "PAID") {
        await this.deps.repository.withTransaction((client) => queueVerifyNow(this.deps, client, charge.chargeId, now));
        this.deps.kick();
        return true;
      }
    }
    await this.outcomeOpen(charge, now);
    return false;
  }

  /**
   * N11 (spec §2.9.3 step 5): before a dunning retry (a NEW orderID) of a NETOPIA subscription, every earlier attempt of
   * the period that may have reached NETOPIA (a SUBMITTED or a SUBMIT_UNKNOWN) is read again. One that reads PAID gets its
   * SUBMITTED and VERIFY_PAYMENT (which settles the period, RECOVERED): "PAID", at once, and no retry is made. One whose
   * report is still PENDING or AUTHORIZED at NETOPIA: "PENDING", the owner gets O3 RENEWAL_OUTCOME_OPEN once for that
   * charge, and no retry this pass (its money could still be taken). An attempt that cannot be read: "UNKNOWN", and no
   * retry this pass (a second payment is never risked); "PENDING" wins over "UNKNOWN". Every other read (NO_SUCH_ORDER, a
   * final unpaid state, REFUNDED, CHARGEBACK_*, UNCLEAR) holds nothing. A plan of another payment system: "NONE".
   * F2 (ruling PR-55, defence in depth): an earlier attempt whose SUCCEEDED was refunded in full (`paidAndRefundedInFull`)
   * paid for nothing, so it is not "PAID" and holds nothing.
   */
  async earlierAttemptPaid(
    state: SubscriptionState, periodStart: Date, attempt: number, now: Date
  ): Promise<"PAID" | "PENDING" | "UNKNOWN" | "NONE"> {
    if (state.paymentProvider !== "netopia") return "NONE";
    let unknown = false;
    let pending = false;
    const earlier = (await this.deps.repository.chargesForSubscription(state.subscriptionId))
      .filter((row) => row.kind === "RENEWAL" && row.periodStart.getTime() === periodStart.getTime() && row.attempt < attempt)
      .sort((left, right) => left.attempt - right.attempt);
    for (const row of earlier) {
      const charge = await this.deps.repository.charge(row.chargeId);
      if (charge === null || !charge.events.some((event) => event.kind === "SUBMITTED" || event.kind === "SUBMIT_UNKNOWN")) continue;
      if (charge.events.some((event) => event.kind === "SUCCEEDED")) {
        if (paidAndRefundedInFull(charge)) continue;
        return "PAID";
      }
      const read = await this.readStatus(charge, now);
      if (read === "UNREADABLE") {
        unknown = true;
        continue;
      }
      if (read !== "NO_SUCH_ORDER" && read.state === "PAID") {
        await this.deps.repository.withTransaction(async (client) => {
          await this.deps.repository.appendChargeEvent(client, chargeEvent(charge.chargeId, "SUBMITTED", now, {
            providerPaymentId: read.providerPaymentId, amountMicros: charge.totalMicros, errorCode: null
          }));
          await queueVerifyNow(this.deps, client, charge.chargeId, now);
        });
        this.deps.kick();
        this.deps.audit("billing.renewal.recovered_earlier", { attempt: charge.attempt });
        return "PAID";
      }
      if (read !== "NO_SUCH_ORDER" && (read.state === "PENDING" || read.state === "AUTHORIZED")) {
        await this.outcomeOpen(charge, now);
        pending = true;
        continue;
      }
    }
    return pending ? "PENDING" : unknown ? "UNKNOWN" : "NONE";
  }
}
