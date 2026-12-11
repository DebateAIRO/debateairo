import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { PlansInForcePort } from "@debateai/billing-core";
import type { ReadableUserDekStore } from "@debateai/crypto";
import { AcceptanceRepository, BillingJobQueries, BillingRepository, EntitlementRepository } from "@debateai/db";
import type { GeoLookup } from "@debateai/geo";
import { currentDocument } from "@debateai/legal-manifest";
import { TypedDomainError } from "@debateai/kernel";
import type { BillingPlans, BillingPolicy, CountryPolicy, TaxAuthorities } from "@debateai/register";
import { createSingleFlightErasureReconciler } from "../account-erasure.js";
import { DekAccountEmailReader, DekBillingRecipientReader } from "./account-email.js";
import type { BillingAudit } from "./audit.js";
import { CancelLinkService } from "./cancel-link.js";
import { createCardCheckSettlement } from "./card-change.js";
import { CardCustody } from "./card-custody.js";
import { ChargeStatusReader } from "./charge-status.js";
import { CheckoutService } from "./checkout.js";
import type { BillingConnectors } from "./connectors.js";
import { createDeadJobAlert } from "./dead-jobs.js";
import { DisplayedTaxReader } from "./displayed-tax.js";
import { createEmailJobHandler, type AttachmentResolver, type BillingAttachmentKind, type BillingMailPort } from "./email-job.js";
import { BillingErasureHook, erasurePendingOf, reconcileWork } from "./erasure-hook.js";
import type { BillingLegalGate, BillingRouteOptions } from "./index.js";
import { createQuadernoRefundHandler, createQuadernoSaleHandler } from "./invoice-quaderno.js";
import { createSmartBillInvoiceHandler, createSmartBillStornoHandler, smartBillPdfResolver } from "./invoice-smartbill.js";
import { BillingMaintenance } from "./maintenance.js";
import { NetopiaNoticeIntake } from "./netopia-intake.js";
import type { NoticeSpool } from "./notice-spool.js";
import type { AccountCountryPort } from "./account-country.js";
import { catalogueOrderText } from "./order-text-catalogue.js";
import { PRICING_DEFAULT_COUNTRY } from "./place.js";
import { BillingOutboxWorker } from "./outbox.js";
import { OwnerJobs } from "./owner-jobs.js";
import { QuoteService } from "./quote.js";
import { BillingReconciler } from "./reconcile.js";
import { RefundDesk } from "./refunds.js";
import { RenewalService } from "./renewal.js";
import { remindHeldRenewals } from "./renewal-resume.js";
import { registerRetiredJobs } from "./retired-jobs.js";
import { createRenewalNoticeHandler } from "./renewal-notice-job.js";
import { createInitialSettlement } from "./settlement-initial.js";
import { createRenewalSettlement } from "./settlement-renewal.js";
import { createCoalescingSingleFlight } from "./single-flight.js";
import type { SubscriptionRouteDeps } from "./subscription-deps.js";
import { createUpgradeSettlement } from "./upgrade.js";
import { VerifyPaymentHandler } from "./verify-payment.js";

/**
 * Everything billing needs, composed once in apps/api/src/main.ts, and only when hosted with billing on (P6a builds
 * `connectors` exactly then). Later tasks register their handlers and routes HERE, so main.ts is edited only where a
 * new runtime input is needed. The public origin of every link (R-7) is `connectors.publicAppUrl`, the one source
 * of that setting (A22).
 */
export type BillingRuntimeDeps = Readonly<{
  pool: Pool;
  connectors: BillingConnectors;
  policy: BillingPolicy;
  plans: BillingPlans;
  /**
   * The plans the site served over a span (register `createBillingPlansInForce`): the refund and the upgrade credit
   * measure a person's month against the numbers it started with. Absent: `plans` alone.
   */
  plansInForce?: PlansInForcePort;
  countryPolicy: CountryPolicy;
  geo: GeoLookup;
  /** The sign-up country of the request's account; absent: the connection's. */
  accountCountry?: AccountCountryPort;
  /** L4's re-acceptance answer (main.ts's `legal`): billing routes refuse LEGAL_REACCEPTANCE_REQUIRED. */
  legal: BillingLegalGate;
  dekStore: ReadableUserDekStore;
  /** P17 supplies the sender and the Terms / withdrawal-form resolvers; until then EMAIL jobs wait in the queue. */
  mail: Readonly<{ sender: BillingMailPort; attachments: ReadonlyMap<BillingAttachmentKind, AttachmentResolver> }> | undefined;
  audit: BillingAudit;
  clock: () => Date;
  /**
   * F7 (final review money-3): how far `clock` runs ahead of real time (the stage clock's `offsetMs`; absent or 0 off
   * the OWNER-RUN sandbox). NETOPIA's message intake moves NETOPIA's own times by it, as TimeShiftedCardPayments does.
   */
  clockOffsetMs?: number;
  reportPending: (code: string) => void;
  /**
   * R-35: inputs later tasks need, declared here once and passed by main.ts in the task that uses them:
   * P12d the owner's spend (NV-45's `readWithdrawalSpend`), P13 the sign-up blind-index key and the identity lookup,
   * P16c the `taxAuthorities` row (P16a's `TaxAuthorities` type).
   */
  ownerSpend?: Readonly<{
    readWithdrawalSpend(ownerRef: string, from: Date, withdrewAt: Date): Promise<Readonly<{ spentMicros: number; liveRuns: number }>>;
  }>;
  blindIndexKey?: Uint8Array;
  /** The register's abuseLimits row (R22 decision 18). */
  cancelLinksPerDay?: number;
  identities?: Readonly<{ ownerRefByEmailBlindIndex(emailBlindIndex: Buffer): Promise<string | null> }>;
  /** P16a/P16c (R-35): where and when each tax is paid (the O1 text). Billing does not start without it. */
  taxAuthorities?: TaxAuthorities;
  /**
   * B3a (NETOPIA answers 2026-10-21): BILLING_NOTICE_SPOOL_PATH's spool, where the intake keeps a verified message the
   * database could not take; replayed on the 10-minute tick (main.ts replays it once at the start). Absent: none.
   */
  noticeSpool?: NoticeSpool;
}>;

export type BillingRuntime = Readonly<{
  outbox: BillingOutboxWorker;
  /** P8c / N18: the checkout (NETOPIA's hosted page). */
  checkout: CheckoutService;
  /** P8a onward: the billing routes' members this runtime composes (main.ts's `billingRouteOptions`). */
  routes: BillingRouteOptions;
  /** N9: NETOPIA's message intake (the routes hold it too); main.ts runs its quarantine re-check at every start. */
  netopiaNotices: NetopiaNoticeIntake;
  /** P9b: VERIFY_PAYMENT; P11a and P12 register their charge kinds' settlements on it. */
  verify: VerifyPaymentHandler;
  /** P9b (R-32): the one refund executor; P12d and P12e move money back through it. */
  refunds: RefundDesk;
  /** P11a: the renewal timer's service; P11b's maintenance pass and P12 reuse its writers. */
  renewal: RenewalService;
  /**
   * P11b: the maintenance pass on the renewal timer, at most once every 10 minutes (dunning retries, the period-end
   * endings, R-33's abandoned-checkout sweep, the yearly reminder and the look-ahead notice). P23's whole-flow
   * harness drives it directly.
   */
  maintenance: BillingMaintenance;
  /**
   * P15, W7: stops an owner's renewal when an account erasure is scheduled (the route's hook) and, on the reconciler's
   * 10-minute tick, sweeps every owner whose erasure is pending (the renewal stop again) or finished (the plan ends),
   * or whose account the age gate froze (the plan ends).
   */
  erasure: BillingErasureHook;
  kick(): void;
  /** Side-by-side spec §4 (plan C7): `when` gates every timer callback and first pass (absent: always). */
  start(options?: Readonly<{ when?: () => boolean }>): void;
  stop(): void;
}>;

/** A runtime input main.ts must supply once billing is on; billing never runs half-composed. */
function required<T>(value: T | undefined, member: string): T {
  if (value === undefined) {
    throw new TypedDomainError("BILLING_CONFIGURATION_INCOMPLETE", `createBillingRuntime needs ${member}`);
  }
  return value;
}

export function createBillingRuntime(deps: BillingRuntimeDeps): BillingRuntime {
  const repository = new BillingRepository(deps.pool);
  const jobs = new BillingJobQueries(deps.pool);
  // P9b's INITIAL settlement reads the accepted Terms from the same repository.
  const acceptances = new AcceptanceRepository(deps.pool);
  // W12 (P2-I16, the controller's ruling): a dead invoice or credit-note job, and a dead email, email the owner O3 at
  // once; the owner summary and O1 list them until they are settled.
  const outbox = new BillingOutboxWorker({
    repository, workerId: `billing-api-${process.pid}-${randomUUID()}`, clock: deps.clock, audit: deps.audit,
    batchSize: 20, onDead: createDeadJobAlert({ repository })
  });
  const entitlements = new EntitlementRepository(deps.pool);
  // P2-I4 (D5 5h): a refund of a charge paid in another payment system ends DEAD before any call.
  const refunds = new RefundDesk({
    repository, jobs, policy: deps.policy, audit: deps.audit, clock: deps.clock,
    // N14 (spec §2.12.3): the port's `refund` (NETOPIA's credit call) sends each refund; the owner's hand is the fallback.
    netopia: { payments: deps.connectors.payments, paymentEnvironment: deps.connectors.paymentEnvironment, jobs }
  });
  outbox.register("PAYMENT_REFUND", refunds.handle);
  // NETOPIA spec 2026-10-05 §2.5.4: the previous card processor's queued refunds end DEAD OTHER_PAYMENT_SYSTEM.
  registerRetiredJobs(outbox, deps.audit);
  const verify = new VerifyPaymentHandler({
    repository, jobs, refunds, entitlements, countryPolicy: deps.countryPolicy,
    policy: deps.policy, recordsKey: deps.connectors.recordsKey, audit: deps.audit,
    // N10 (skeleton §1 rule 2): NETOPIA charges are verified from NETOPIA's status (N8's connector).
    netopia: { payments: deps.connectors.payments, paymentEnvironment: deps.connectors.paymentEnvironment, jobs }
  });
  verify.registerSettlement("INITIAL", createInitialSettlement({
    repository, entitlements, acceptances, policy: deps.policy, publicAppUrl: deps.connectors.publicAppUrl,
    paymentEnvironment: deps.connectors.paymentEnvironment
  }));
  const renewalSettlement = createRenewalSettlement({
    repository, entitlements, policy: deps.policy, publicAppUrl: deps.connectors.publicAppUrl
  });
  verify.registerSettlement("RENEWAL", renewalSettlement);
  // P12c: a paid upgrade changes the plan only here, inside VERIFY_PAYMENT's one transaction (A3f).
  verify.registerSettlement("UPGRADE", createUpgradeSettlement({
    repository, entitlements, plans: deps.plans, ...(deps.plansInForce === undefined ? {} : { plansInForce: deps.plansInForce }),
    paymentEnvironment: deps.connectors.paymentEnvironment
  }));
  // P12e (A12): a card change's paid hold moves the order and the card only here, then RefundDesk releases it.
  verify.registerSettlement("CARD_CHECK", createCardCheckSettlement({
    repository, recordsKey: deps.connectors.recordsKey, countryPolicy: deps.countryPolicy, audit: deps.audit
  }));
  // P11a: `drain` is declared below; the kick only runs once a tick does. P15 (R-34): `erasurePending` over
  // `billing.owner_erasure_pending`, which answers true for a pending or finished erasure and for an `age_frozen`
  // owner (R3-2); P11b's maintenance reuses this `renewal` and its `erasureBlocks`.
  // W8 (P2-I12, the owner's ruling of 2 October 2026): every billing email, the cancel link's M9 and every invoice go
  // to the account's CURRENT address at the time of sending; the billing profile's only after the account is erased.
  // N11: the NETOPIA renewal's payer email is the same current address (spec §2.5.3).
  const recipients = new DekBillingRecipientReader(deps.pool, deps.dekStore);
  const renewal = new RenewalService({
    repository, jobs, entitlements, tax: deps.connectors.tax, settlement: renewalSettlement,
    policy: deps.policy, plans: deps.plans, recordsKey: deps.connectors.recordsKey,
    publicAppUrl: deps.connectors.publicAppUrl, audit: deps.audit, clock: deps.clock, kick: () => drain(),
    erasurePending: erasurePendingOf(repository),
    // N11 (spec §2.9): the saved-card renewals, their probes and the pending deadline; the payer's current address (W8).
    netopia: {
      payments: deps.connectors.payments, paymentEnvironment: deps.connectors.paymentEnvironment, recipients,
      orderText: catalogueOrderText
    }
  });
  // N17 (spec §2.15.3–2.15.4): the saved card's life — M12 from the look-ahead, the erasure commit's revocation, and the
  // daily sweep and purges of the owner job.
  const custody = new CardCustody({
    repository, jobs, paymentEnvironment: deps.connectors.paymentEnvironment, publicAppUrl: deps.connectors.publicAppUrl,
    audit: deps.audit
  });
  const maintenance = new BillingMaintenance({
    repository, jobs, entitlements, renewal, policy: deps.policy, publicAppUrl: deps.connectors.publicAppUrl,
    paymentEnvironment: deps.connectors.paymentEnvironment, audit: deps.audit, clock: deps.clock, custody
  });
  outbox.register("RENEWAL_NOTICE", createRenewalNoticeHandler({
    repository, jobs, renewal, policy: deps.policy, paymentEnvironment: deps.connectors.paymentEnvironment,
    audit: deps.audit
  }));
  let lastMaintenance = Number.NEGATIVE_INFINITY;
  const renewTick = createSingleFlightErasureReconciler(
    async () => {
      await renewal.runOnce();
      const now = deps.clock().getTime();
      if (now - lastMaintenance >= 10 * 60_000) {
        lastMaintenance = now;
        await maintenance.runOnce();
      }
    },
    () => deps.reportPending("BILLING_RENEWAL_PENDING")
  );
  outbox.register("VERIFY_PAYMENT", verify.handle);
  // P10a: the legal documents of a non-Romanian charge (spec §2.5.9). P17 (D6a F29): the invoice line in the buyer's
  // locale, from the catalogue, as for the checkout below.
  // P2-I4 (D5 5h): no document is issued for a charge paid in another payment system.
  // W8: `recipients` (declared above, before the renewal) is every billing email's and every invoice's address.
  const invoiceDeps = {
    repository, recordsKey: deps.connectors.recordsKey, recipients, policy: deps.policy,
    publicAppUrl: deps.connectors.publicAppUrl,
    audit: deps.audit,
    orderText: catalogueOrderText,
    paymentEnvironment: deps.connectors.paymentEnvironment
  };
  outbox.register("QUADERNO_RECORD_SALE", createQuadernoSaleHandler({ ...invoiceDeps, tax: deps.connectors.tax }));
  outbox.register("QUADERNO_RECORD_REFUND", createQuadernoRefundHandler({ ...invoiceDeps, tax: deps.connectors.tax }));
  const attachments = new Map<BillingAttachmentKind, AttachmentResolver>(deps.mail?.attachments ?? []);
  // P10b: the legal documents of a Romanian charge (spec §2.5.8, A17), and SmartBill's PDF on the RO receipt (A26b).
  // The EMAIL handler below holds this same `attachments` map, so the resolver is seen at send time.
  const smartbill = { ...invoiceDeps, jobs, issuer: deps.connectors.invoiceRo };
  outbox.register("SMARTBILL_INVOICE", createSmartBillInvoiceHandler(smartbill));
  outbox.register("SMARTBILL_STORNO", createSmartBillStornoHandler(smartbill));
  attachments.set("SMARTBILL_INVOICE_PDF", smartBillPdfResolver({ issuer: smartbill.issuer }));
  if (deps.mail !== undefined) {
    // W12 (A7, the controller's ruling on P2-I16): M3's notice is recorded only once the email went out.
    outbox.register("EMAIL", createEmailJobHandler({
      repository, recipients, recordsKey: deps.connectors.recordsKey, ownerReportEmail: deps.connectors.ownerReportEmail,
      mail: deps.mail.sender, attachments, sent: (job, now) => renewal.noticeMailSent(job, now)
    }));
  }
  const checkout = new CheckoutService({
    repository, jobs, acceptances, payments: deps.connectors.payments,
    accountEmail: new DekAccountEmailReader(deps.pool, deps.dekStore), geo: deps.geo, countryPolicy: deps.countryPolicy,
    policy: deps.policy, consentDocuments: (kind, locale) => currentDocument(kind, locale),
    recordsKey: deps.connectors.recordsKey, publicAppUrl: deps.connectors.publicAppUrl, audit: deps.audit,
    // F5: `drain` is declared below; the kick only runs once a checkout's read queues VERIFY_PAYMENT.
    kick: () => drain(),
    // P17 (D6a F29): the order line in the buyer's locale, from the catalogue.
    orderText: catalogueOrderText
  });
  // P13 (A25): the emailed one-time cancel link. P12d's `required` refuses a composition without either input.
  const cancelLinks = new CancelLinkService({
    billing: repository, jobs, entitlements,
    identities: required(deps.identities, "identities"),
    blindIndexKey: required(deps.blindIndexKey, "blindIndexKey"),
    recordsKey: deps.connectors.recordsKey, recipients, mail: deps.mail?.sender,
    linksPerDay: required(deps.cancelLinksPerDay, "cancelLinksPerDay"),
    // R-7/A22: the one origin, P6a's `BillingConnectors.publicAppUrl`.
    publicAppUrl: deps.connectors.publicAppUrl,
    audit: deps.audit, clock: deps.clock
  });
  // P12b: the subscriber's routes (every later P12/P13 task adds to it).
  const subscription: SubscriptionRouteDeps = Object.freeze({
    billing: repository,
    jobs,
    entitlements,
    plans: deps.plans,
    ...(deps.plansInForce === undefined ? {} : { plansInForce: deps.plansInForce }),
    policy: deps.policy,
    tax: deps.connectors.tax,
    recordsKey: deps.connectors.recordsKey,
    // R-7/A22: the one origin, P6a's; BillingRuntimeDeps carries no publicAppUrl of its own.
    publicAppUrl: deps.connectors.publicAppUrl,
    legal: deps.legal,
    audit: deps.audit,
    clock: deps.clock,
    // P12c: checkout's country gate and the outbox kick (`drain` is declared below; the kick only runs once an upgrade
    // is submitted).
    // N12/N13 (spec §2.10, §2.11, §2.18): NETOPIA's page and status read, its environment, the agreement, the order line.
    payments: deps.connectors.payments, paymentEnvironment: deps.connectors.paymentEnvironment, acceptances,
    consentDocuments: (kind, locale) => currentDocument(kind, locale), orderText: catalogueOrderText,
    countryPolicy: deps.countryPolicy,
    geo: deps.geo,
    kick: () => drain(),
    // P12d: the credit-used share of a withdrawal, and its refunds through the one executor (R-32).
    ownerSpend: required(deps.ownerSpend, "ownerSpend"),
    refunds,
    accountEmail: new DekAccountEmailReader(deps.pool, deps.dekStore),
    // P13: the two public cancel routes.
    cancelLinks
  });
  // N9 (spec 2026-10-05 §2.7.3): `drain` is declared below; the kick only runs once a message is stored.
  const netopiaNotices = new NetopiaNoticeIntake({
    repository, jobs, trust: deps.connectors.noticeTrust, recordsKey: deps.connectors.recordsKey,
    paymentEnvironment: deps.connectors.paymentEnvironment, mode: "ON", audit: deps.audit, kick: () => drain(),
    clockOffsetMs: deps.clockOffsetMs ?? 0, ...(deps.noticeSpool === undefined ? {} : { spool: deps.noticeSpool })
  });
  // P8b onward add their members to this object literal.
  const routes: BillingRouteOptions = Object.freeze({
    plans: deps.plans, geo: deps.geo, legal: deps.legal, clock: deps.clock,
    ...(deps.accountCountry === undefined ? {} : { accountCountry: deps.accountCountry }),
    // A visitor no source places still sees a price on load: the seller's own country's.
    defaultCountry: PRICING_DEFAULT_COUNTRY,
    // The plans list names the payment system (sandbox or live), so the pages' test-mode note follows the server.
    paymentEnvironment: deps.connectors.paymentEnvironment,
    // Terms §12: the plans list shows each country's price with its tax, from the tax engine the quote asks.
    displayedTax: new DisplayedTaxReader({
      tax: deps.connectors.tax, plans: deps.plans, policy: deps.policy, audit: deps.audit, clock: deps.clock
    }),
    // The plans list says a place is closed for payment by the same country policy the quote and the checkout use.
    countryPolicy: deps.countryPolicy,
    quotes: new QuoteService({
      repository, paymentEnvironment: deps.connectors.paymentEnvironment, tax: deps.connectors.tax, geo: deps.geo,
      countryPolicy: deps.countryPolicy, policy: deps.policy, plans: deps.plans, recordsKey: deps.connectors.recordsKey,
      audit: deps.audit,
      ...(deps.accountCountry === undefined ? {} : { accountCountry: deps.accountCountry })
    }),
    checkout, charges: new ChargeStatusReader({ repository, jobs, clock: deps.clock }),
    netopiaNotices,
    subscription
  });
  const drain = createCoalescingSingleFlight(() => outbox.drain(10), () => deps.reportPending("BILLING_OUTBOX_PENDING"));
  // P14a / N16: the money check (NETOPIA's status reads, and the owner's daily counts).
  const reconciler = new BillingReconciler({
    billing: repository, jobs, audit: deps.audit, clock: deps.clock, kick: drain,
    // N16 (spec §2.14): NETOPIA's status reads, in this API's NETOPIA environment, on the same 10-minute tick.
    netopia: { payments: deps.connectors.payments, paymentEnvironment: deps.connectors.paymentEnvironment, jobs, pool: deps.pool }
  });
  // P15: the erasure stop sweep runs in front of the money check, isolated from it (`reconcileWork`): a failed sweep
  // reports BILLING_ERASURE_SWEEP_PENDING and the reconciler runs anyway; BILLING_RECONCILIATION_PENDING means only
  // that the reconciler failed. Both are tried again on the next 10-minute tick.
  const erasure = new BillingErasureHook({
    billing: repository, jobs, entitlements, audit: deps.audit, clock: deps.clock, custody
  });
  const reconcile = createCoalescingSingleFlight(
    reconcileWork({ erasure, reconciler, reportPending: deps.reportPending }),
    () => deps.reportPending("BILLING_RECONCILIATION_PENDING")
  );
  // P16c: the owner's quarterly tax summary (spec §2.5.9), queued once per quarter and sent as email O1.
  const ownerJobs = new OwnerJobs({
    billing: repository, jobs, taxAuthorities: required(deps.taxAuthorities, "taxAuthorities"),
    audit: deps.audit, clock: deps.clock, custody, refunds,
    heldRenewals: {
      remindOwner: (now) => remindHeldRenewals({ repository, jobs, paymentEnvironment: deps.connectors.paymentEnvironment }, now)
    }
  });
  outbox.register("OWNER_TAX_SUMMARY", ownerJobs.taxSummary);
  const scheduleOwnerJobs = createCoalescingSingleFlight(
    () => ownerJobs.schedule(), () => deps.reportPending("BILLING_OWNER_JOBS_PENDING")
  );
  // B3a: the spool's replay on the reconcile's 10-minute tick, single-flight; a failed replay is one line, tried again.
  const replaySpool = createCoalescingSingleFlight(
    () => netopiaNotices.replaySpool(deps.clock()),
    () => deps.audit("billing.notice.spool_replay", { code: "BILLING_NOTICE_SPOOL_REPLAY_FAILED" })
  );
  const timers: Array<ReturnType<typeof setInterval>> = [];
  return Object.freeze({
    outbox,
    checkout,
    routes,
    netopiaNotices,
    verify,
    refunds,
    renewal,
    maintenance,
    erasure,
    kick: drain,
    start(options?: Readonly<{ when?: () => boolean }>) {
      if (timers.length > 0) return;
      // Side-by-side spec §4 (plan C7): every tick and every first pass asks `when` (main.ts: the release watcher's
      // ownIsCurrent), so a release that is not current claims no billing row; `kick` above stays ungated.
      const when = options?.when ?? (() => true);
      const gated = (work: () => void) => (): void => { if (when()) work(); };
      const outboxTimer = setInterval(gated(drain), 5_000);
      outboxTimer.unref();
      timers.push(outboxTimer);
      gated(drain)();
      const renewalTimer = setInterval(gated(renewTick), 60_000);
      renewalTimer.unref();
      timers.push(renewalTimer);
      gated(renewTick)();
      // P14a: every 10 minutes; the reconciler itself runs the full pass once a day.
      const reconcileTimer = setInterval(gated(reconcile), 600_000);
      reconcileTimer.unref();
      timers.push(reconcileTimer);
      gated(reconcile)();
      if (deps.noticeSpool !== undefined) {
        const spoolTimer = setInterval(gated(replaySpool), 600_000);
        spoolTimer.unref();
        timers.push(spoolTimer);
      }
      // P16c: the quarter's tax summary is queued once; checking daily is enough.
      const ownerTimer = setInterval(gated(scheduleOwnerJobs), 86_400_000);
      ownerTimer.unref();
      timers.push(ownerTimer);
      gated(scheduleOwnerJobs)();
    },
    stop() {
      for (const timer of timers.splice(0)) clearInterval(timer);
    }
  });
}
