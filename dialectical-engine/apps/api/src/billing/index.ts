import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  BillingChargeStatusResponseSchema, BillingCheckoutRequestSchema, BillingCheckoutResponseSchema, BillingCurrencySchema,
  BillingPlansQuerySchema, BillingPlansResponseSchema, BillingQuoteRequestSchema, BillingQuoteResponseSchema, BillingUsageResponseSchema,
  type BillingCurrency, type BillingPlansResponse
} from "@debateai/contract";
import { allowanceVsPlus, microsToDecimal, type PaymentEnvironment } from "@debateai/billing-core";
import type { GeoLookup } from "@debateai/geo";
import { countryRule, planNetPrice, priceCurrencyFor, type BillingPlans, type CountryPolicy, type PlanId } from "@debateai/register";
import { clientIpNetworkScope } from "../client-ip.js";
import type { LegalAcceptanceApplication } from "../legal.js";
import type { AuthenticatedSession } from "../sessions.js";
import type { AccountCountryPort } from "./account-country.js";
import type { ChargeStatusPort } from "./charge-status.js";
import type { CheckoutServicePort } from "./checkout.js";
import { visitorKind, type DisplayedTaxPort } from "./displayed-tax.js";
import type { NetopiaNoticeIntakePort } from "./netopia-intake.js";
import { pricingCountrySource, pricingPlace, type PricingPlace } from "./place.js";
import type { QuoteResult, QuoteServicePort } from "./quote.js";
import { answerRefusal, BillingRefusal, billingNotFound, refusedByBuyerRule, type BillingBuyerAdmits, type BillingBuyerVerdict } from "./refusal.js";
import { installSubscriptionRoutes, SUBSCRIPTION_ROUTE_PATHS } from "./subscription-routes.js";
import type { SubscriptionRouteDeps } from "./subscription-deps.js";

/**
 * Paid-plans spec §2.5 — THE BILLING ROUTES, installed by `installBillingRoutes`
 * (pattern: `installSupportRoutes`, apps/api/src/support/index.ts:303). Every one
 * is always registered (the authorization inventory stays true) and answers 404
 * NOT_FOUND when billing is off or the deployment is local: the dependency that
 * serves it is simply absent. B7a creates this module with the first route, the
 * usage read; the plans, quote, checkout, notice and subscription tasks ADD their
 * paths to BILLING_ROUTE_PATHS, their optional members to BillingRouteDeps and
 * their routes to the same function (R-3). Nobody creates it twice. P8a adds the
 * public plans list and the shared refusal envelope.
 */
export const BILLING_ROUTE_PATHS = Object.freeze([
  "GET /v1/billing/usage",
  "GET /v1/billing/plans",
  "POST /v1/billing/quote",
  "POST /v1/billing/checkout",
  "GET /v1/billing/charges/{chargeRef}",
  "POST /v1/billing/netopia/notify",
  ...SUBSCRIPTION_ROUTE_PATHS
] as const);
export type BillingRoutePath = typeof BILLING_ROUTE_PATHS[number];

export type BillingRoutePolicy = (route: BillingRoutePath) => Readonly<{
  config: Readonly<{ auth: "public" | "user" | "operator"; origin?: "trusted"; session?: "optional" | "best-effort" | "unextended" }>;
}>;

export interface BillingUsageReader {
  read(ownerRef: string, now: Date): Promise<Readonly<{
    planId: PlanId | null;
    funding?: Readonly<{kind:"INTERNAL";expiresAt:Date}>;
    windows: ReadonlyArray<Readonly<{
      scope: "PERSON_DAY" | "PERSON_WEEK" | "PERSON_MONTH" | "PERSON_GRANT";
      percent: number;
      resetsAt: Date;
    }>>;
    /** The money rule (W3-2): the runs borrowing from the next day or week to finish; absent when none is. */
    borrowed?: ReadonlyArray<Readonly<{ scope: "PERSON_DAY" | "PERSON_WEEK"; runRef: string; percent: number; nextWindowStartsAt: Date }>>;
  }>>;
}

/** Spec §2.3.2: L4's re-acceptance rule is the one source of LEGAL_REACCEPTANCE_REQUIRED. */
export type BillingLegalGate = Pick<LegalAcceptanceApplication, "requiresReacceptance">;

/** The sealed admission scopes billing charges (the admission policy's next versions, contract §2). */
export type BillingAdmissionScope = "publicReads" | "billingQuote" | "billingCheckout" | "billingNotify"
  | "billingCancelLink";

/** Like `SupportAdmission`: a scope the register version does not publish admits. */
export type BillingAdmission = Readonly<{
  gate(reply: FastifyReply, scope: BillingAdmissionScope, route: BillingRoutePath, key: string): boolean;
}>;

export type BillingRequestSource = (request: FastifyRequest) => Readonly<{ ip: string; userAgent: string }>;

/**
 * R3-2 (the age gate, PR #41): whether a session's account still owes its one-time age check. It is
 * `SessionApplication.readAgeConfirmation` (apps/api/src/sessions.ts:77), bound to its session application.
 */
export type BillingAgeConfirmation = (session: AuthenticatedSession) => Promise<"required" | "confirmed">;

export type BillingRouteDeps = Readonly<{
  /** `routePolicy` of apps/api/src/index.ts, so the authorization inventory stays the one source. */
  policy: BillingRoutePolicy;
  /** Present only when hosted and billingPolicy.enabled; absent, the usage route answers 404. */
  usage?: BillingUsageReader;
  clock?: () => Date;
  /** P8a: the admission budgets and the caller's source; apps/api/src/index.ts always supplies both. */
  admission?: BillingAdmission;
  source?: BillingRequestSource;
  /** P8a: composed by the billing runtime, present only when hosted with billing on. */
  plans?: BillingPlans;
  /** Part C: the connection's country for the plans' currency; absent, the rule's default. */
  geo?: GeoLookup;
  /**
   * The signed-in account's sign-up country, which the plans list prices for before the connection's; absent, the
   * connection's country, as before. main.ts supplies it through the billing runtime.
   */
  accountCountry?: AccountCountryPort;
  /**
   * The country the plans list prices for when no country was chosen and neither the account nor the connection names
   * one; absent, the list asks for a country. The billing runtime supplies PRICING_DEFAULT_COUNTRY.
   */
  defaultCountry?: string;
  /** Terms §12: the connection country's tax on the plans list; absent, the list carries no total and the page shows no price. */
  displayedTax?: DisplayedTaxPort;
  /**
   * The country policy the quote and the checkout decide with, so the plans list can say beforehand that the place it
   * prices is closed for payment; absent, the list says nothing about the place.
   */
  countryPolicy?: CountryPolicy;
  /**
   * Which NETOPIA system the card payments go to (it follows NETOPIA_API_BASE_URL). The plans list names it, so the
   * pages show their test-mode note only while payments run on the sandbox; absent, the list names none.
   */
  paymentEnvironment?: PaymentEnvironment;
  legal?: BillingLegalGate;
  /** P8b. */
  quotes?: QuoteServicePort;
  /** P8c. */
  checkout?: CheckoutServicePort;
  charges?: ChargeStatusPort;
  /** N9 (spec 2026-10-05 §2.7): NETOPIA's message. Present with billing on, and in the provider-only mode. */
  netopiaNotices?: NetopiaNoticeIntakePort;
  /**
   * P8c (R3-2): the age gate's reader. Only `buildApi` supplies it, from `options.sessions`; absent, the checkout
   * refuses 503 AGE_CHECK_UNAVAILABLE (this guard fails closed).
   */
  ageConfirmation?: BillingAgeConfirmation;
  /**
   * Who may buy or upgrade a plan. Only `buildApi` supplies it, and only on the hosted preview: while payments are real
   * it is the rule for who may ask, so nobody pays for questions they would then be refused; on the sandbox it is the
   * team list, except in the friends' test. The price request carries no rule. Absent, anyone signed in may, as before.
   */
  buyerAdmits?: BillingBuyerAdmits;
  /** P12/P13: present only when hosted with billing on; absent, the subscriber's routes answer 404. */
  subscription?: SubscriptionRouteDeps;
}>;

/**
 * What main.ts hands `buildApi` as `ApiOptions.billing`: every member except
 * those only `buildApi` can build (the route policy). A later task that adds a
 * member only `buildApi` knows adds its name to this Omit as well.
 * (B7a's type; P8a adds `admission` and `source`, which `buildApi` supplies.)
 * (P8c adds ageConfirmation, the age gate's reader, which buildApi binds.)
 */
export type BillingRouteOptions = Omit<BillingRouteDeps, "policy" | "admission" | "source" | "ageConfirmation" | "buyerAdmits">;

/** The house 404 and the refusal envelope (B7a, P8a) are defined once, in ./refusal.ts, and exported here. */
export { answerRefusal, billingNotFound };

/**
 * R3-2 (the age gate, 0077): the checkout takes no money from an account that still owes its one-time age check.
 * Answered under 18, that check freezes the account (`age_frozen`, every session revoked) while a plan bought
 * before it would go on renewing. The UI sends such a session to the interstitial first and may fail open (Q-10);
 * this guard fails closed: no reader, or a read that fails, is the age gate's own 503 AGE_CHECK_UNAVAILABLE
 * (`GET /v1/auth/age-confirmation`, apps/api/src/index.ts). Anything but "confirmed" is owed.
 */
async function refuseUnconfirmedAge(read: BillingAgeConfirmation | undefined, session: AuthenticatedSession): Promise<void> {
  if (read === undefined) throw new BillingRefusal(503, "AGE_CHECK_UNAVAILABLE");
  let status: "required" | "confirmed";
  try {
    status = await read(session);
  } catch {
    throw new BillingRefusal(503, "AGE_CHECK_UNAVAILABLE");
  }
  if (status !== "confirmed") throw new BillingRefusal(403, "AGE_CONFIRMATION_REQUIRED");
}

/**
 * Spec 2026-10-05 §2.16.5: the answer names the caller's currency and country's tax, so only the browser may keep it
 * for a minute; a shared cache would hand one country's prices to everyone. It also depends on the signed-in account
 * (its sign-up country, and whether the buyer rule lets it buy), so the answer varies by cookie and a browser does not
 * keep one person's list for another.
 */
const PLANS_CACHE_CONTROL = "private, max-age=60";

type PlansPurchase = NonNullable<BillingPlansResponse["purchase"]>;

/** Whether the country policy closes the place for payment, for every buyer. */
function closedForPayment(place: PricingPlace, countryPolicy: CountryPolicy | undefined): boolean {
  return place.country !== null && countryPolicy !== undefined && !countryRule(countryPolicy, place.country).pay;
}

/**
 * Whether the plans list's place and account can buy, so the cards say it before the checkout refuses. Nothing is said
 * with no country. The place first, from the country policy the quote uses: the country's own rule (only the country
 * priced; the connection's checks stay at the checkout), then, in the US and Canada, the state or province the postal
 * code names, as a buyer with no company (a closure for business buyers only is not shown). Then, for a signed-in
 * account only, the buyer rule: only a plain REFUSE says INVITED_ONLY; a rule that cannot answer says nothing here,
 * and the checkout still fails closed. Nothing is written.
 */
async function plansPurchase(input: Readonly<{
  place: PricingPlace; countryPolicy: CountryPolicy | undefined; buyerAdmits: BillingBuyerAdmits | undefined;
  session: AuthenticatedSession | undefined;
}>): Promise<PlansPurchase | undefined> {
  const { place, countryPolicy } = input;
  if (place.country === null) return undefined;
  if (closedForPayment(place, countryPolicy)) return "COUNTRY_CLOSED";
  if (input.session !== undefined && input.buyerAdmits !== undefined) {
    let verdict: BillingBuyerVerdict;
    try { verdict = await input.buyerAdmits(input.session); } catch { verdict = "UNAVAILABLE"; }
    if (verdict === "REFUSE") return "INVITED_ONLY";
  }
  return "OPEN";
}

/** Quote, checkout and card bodies are small; each declares the 16 KiB credential-route ceiling. */
const BILLING_BODY_LIMIT_BYTES = 16_384;

const NOTIFY_BODY_LIMIT_BYTES = 65_536;
/** N9 (spec 2026-10-05 §2.7.1): the route NETOPIA posts its message to (the public address adds `/api`). */
export const NETOPIA_NOTIFY_PATH = "/v1/billing/netopia/notify";
/**
 * NETOPIA's message must reach its verifier as the exact bytes received, whatever content type it was sent with: the
 * route's preParsing hook relabels the request with this private type, the one parser registered for it keeps a
 * Buffer, and every other route refuses the type with the house 415. Fastify's JSON parsing stays for all others.
 */
const NETOPIA_NOTICE_MEDIA_TYPE = "application/vnd.debateai.netopia-notice";

/** A transport fault the house error handler already maps to its constant envelope (index.ts TRANSPORT_FAULT_ENVELOPES). */
function transportFault(code: "FST_ERR_CTP_INVALID_MEDIA_TYPE" | "FST_ERR_CTP_BODY_TOO_LARGE", statusCode: 413 | 415): Error {
  return Object.assign(new Error(code), { code, statusCode });
}

function quoteResponse(result: QuoteResult): Readonly<Record<string, unknown>> {
  const { quote } = result;
  return BillingQuoteResponseSchema.parse({
    quote_ref: quote.quoteId, plan_id: quote.planId,
    net: microsToDecimal(quote.netMicros), tax: microsToDecimal(quote.taxMicros), total: microsToDecimal(quote.totalMicros),
    currency: quote.currency, tax_name: quote.taxName, tax_rate_bp: quote.taxRateBasisPoints, tax_country: quote.taxCountry,
    tax_region: quote.taxRegion, tax_status: quote.taxStatus, country: result.declaredCountry,
    ip_country: result.ipCountry, country_confirm_needed: result.countryConfirmNeeded,
    address_required: result.addressRequired, renews_on: result.renewsOn.toISOString(),
    withdrawal_days: result.withdrawalDays, expires_at: quote.expiresAt.toISOString()
  });
}

/** The fallbacks match apps/api/src/index.ts's own rule: no limiter composed = no budget to charge. */
const ADMIT_WITHOUT_LIMITER: BillingAdmission = Object.freeze({ gate: () => true });
const SOCKET_SOURCE: BillingRequestSource = (request) => Object.freeze({ ip: request.ip, userAgent: "unknown" });

export function installBillingRoutes(api: FastifyInstance, deps: BillingRouteDeps): void {
  const clock = deps.clock ?? (() => new Date());
  const admit = deps.admission ?? ADMIT_WITHOUT_LIMITER;
  const source = deps.source ?? SOCKET_SOURCE;

  api.get("/v1/billing/usage", deps.policy("GET /v1/billing/usage"), async (request, reply) => {
    const ownerRef = request.authenticatedSession?.ownerRef;
    if (deps.usage === undefined || ownerRef === undefined) return billingNotFound(reply);
    const usage = await deps.usage.read(ownerRef, clock());
    return reply.send(BillingUsageResponseSchema.parse({
      plan_id: usage.planId,
      ...(usage.funding === undefined ? {} : {funding:{kind:"INTERNAL",expires_at:usage.funding.expiresAt.toISOString()}}),
      windows: usage.windows.map((window) => ({
        scope: window.scope, percent: window.percent, resets_at: window.resetsAt.toISOString()
      })),
      ...(usage.borrowed === undefined || usage.borrowed.length === 0 ? {} : { borrowed: usage.borrowed.map((borrow) => ({
        scope: borrow.scope, run_ref: borrow.runRef, percent: borrow.percent, next_window_starts_at: borrow.nextWindowStartsAt.toISOString()
      })) })
    }));
  });

  // N9: root-level, because Fastify parsers are per encapsulation context and a plugin would register the route
  // asynchronously; for NETOPIA's notify route only (the route relabels its own requests), so every other route keeps
  // its 415.
  api.addContentTypeParser(
    NETOPIA_NOTICE_MEDIA_TYPE, { parseAs: "buffer", bodyLimit: NOTIFY_BODY_LIMIT_BYTES },
    (request, body, done) => {
      if (request.routeOptions.url !== NETOPIA_NOTIFY_PATH) {
        done(transportFault("FST_ERR_CTP_INVALID_MEDIA_TYPE", 415), undefined);
        return;
      }
      done(null, body);
    }
  );

  api.get("/v1/billing/plans", {
    ...deps.policy("GET /v1/billing/plans"),
    // Spec §2.5.3: "GET /v1/billing/plans (public; cached 60 s)". The house onSend hook of `buildApi`
    // (apps/api/src/index.ts) stamps `no-store` on every answer; a route-level hook runs after it (Fastify runs route
    // hooks last in their category), so only a served list may be cached for a minute. A 404 (billing off) or a 429
    // keeps no-store.
    onSend: async (_request, reply, payload) => {
      if (reply.statusCode === 200) reply.header("cache-control", PLANS_CACHE_CONTROL).header("vary", "Cookie");
      return payload;
    }
  }, async (request, reply) => {
    const plans = deps.plans;
    if (plans === undefined) return billingNotFound(reply);
    // A source-keyed scope counts the caller's network (DL5-F3: an IPv6 address is its /64), as G3a's does.
    if (!admit.gate(reply, "publicReads", "GET /v1/billing/plans", clientIpNetworkScope(source(request).ip))) return reply;
    // Terms §12: prices include the tax of where the person lives, so the list prices for a place: the country the
    // visitor chose, else the signed-in account's sign-up country, else the connection's, else the default country.
    // In the US and Canada the list shows our price before tax, and the checkout adds the billing address's tax. A
    // query that does not parse is no choice at all.
    const query = BillingPlansQuerySchema.safeParse(request.query);
    const country = query.success ? query.data.country : undefined;
    // The account's country is read only when nothing was chosen; a read that fails, however it fails, answers as for
    // a visitor.
    const ownerRef = request.authenticatedSession?.ownerRef;
    let accountCountry: string | null | undefined;
    if (country === undefined && ownerRef !== undefined && deps.accountCountry !== undefined) {
      try {
        accountCountry = await deps.accountCountry.read(ownerRef);
      } catch {
        accountCountry = null;
      }
    }
    const place = pricingPlace({
      geo: deps.geo, ip: source(request).ip, country,
      ...(accountCountry === undefined ? {} : { accountCountry }),
      ...(deps.defaultCountry === undefined ? {} : { defaultCountry: deps.defaultCountry })
    });
    // Spec 2026-10-05 §2.16.1: every plan's net price in each currency, and the one that place pays in.
    const currency: BillingCurrency = priceCurrencyFor(plans, place.country);
    // The list never fails over its tax: a reader that throws is TAX_UNAVAILABLE, and no price is offered. A place
    // closed for payment is not priced at all: its page shows no paid price, and any visit, or any country written in
    // the page's address, would otherwise spend a call to the tax service.
    const userAgent = request.headers["user-agent"];
    const read = place.status !== "READY" || place.country === null || deps.displayedTax === undefined
      || closedForPayment(place, deps.countryPolicy) ? null
      : await deps.displayedTax.read({ country: place.country, postalCode: null }, {
        source: pricingCountrySource({
          geo: deps.geo, ip: source(request).ip, country, ...(accountCountry === undefined ? {} : { accountCountry })
        }),
        visitor: visitorKind(userAgent)
      }).catch(() => null);
    // A price is shown with tax only when every plan has one in this currency; never a net price called a total.
    const tax = read !== null && read.currency === currency
      && plans.plans.every((plan) => read.totalMicros.has(plan.planId)) ? read : null;
    // Whether this place and account can buy.
    const purchase = await plansPurchase({
      place, countryPolicy: deps.countryPolicy, buyerAdmits: deps.buyerAdmits, session: request.authenticatedSession
    });
    return reply.send(BillingPlansResponseSchema.parse({
      currency,
      place: {
        country: place.country,
        status: tax !== null ? "PRICED" : place.status === "READY" ? "TAX_UNAVAILABLE" : place.status
      },
      tax: tax === null ? null : {
        country: tax.country, tax_name: tax.taxName, tax_rate_bp: tax.taxRateBasisPoints, tax_status: tax.status
      },
      // Read at every request from the running server, so switching the server to live payments removes the pages'
      // test-mode note with no new release of the website.
      ...(deps.paymentEnvironment === undefined ? {} : { environment: deps.paymentEnvironment }),
      ...(purchase === undefined ? {} : { purchase }),
      plans: plans.plans.map((plan) => {
        const total = tax?.totalMicros.get(plan.planId);
        return {
          plan_id: plan.planId,
          net_prices: Object.fromEntries(BillingCurrencySchema.options.map((priced) =>
            [priced, microsToDecimal(planNetPrice(plan, priced))])),
          total_price: total === undefined ? null : microsToDecimal(total),
          allowance_vs_plus: allowanceVsPlus(plans, plan.planId)
        };
      })
    }));
  });

  api.post("/v1/billing/quote", { ...deps.policy("POST /v1/billing/quote"), bodyLimit: BILLING_BODY_LIMIT_BYTES }, async (request, reply) => {
    const { quotes, legal } = deps;
    if (quotes === undefined || legal === undefined) return billingNotFound(reply);
    const authenticated = request.authenticatedSession;
    if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    // Owner-keyed (contract §2: 10 an hour per owner), so no network scope applies here.
    if (!admit.gate(reply, "billingQuote", "POST /v1/billing/quote", authenticated.ownerRef)) return reply;
    const parsed = BillingQuoteRequestSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    const body = parsed.data;
    return answerRefusal(reply, async () => {
      if (await legal.requiresReacceptance(authenticated.ownerRef)) {
        throw new BillingRefusal(403, "LEGAL_REACCEPTANCE_REQUIRED");
      }
      const result = await quotes.create({
        ownerRef: authenticated.ownerRef, ip: source(request).ip, planId: body.plan_id, country: body.country ?? null,
        name: body.name ?? null, firstName: body.first_name ?? null, lastName: body.last_name ?? null,
        phone: body.phone ?? null, street: body.street ?? null, region: body.region ?? null,
        postalCode: body.postal_code ?? null, city: body.city ?? null,
        company: body.company === undefined ? null
          : { name: body.company.name, vatId: body.company.vat_id, address: body.company.address },
        now: clock()
      });
      return reply.send(quoteResponse(result));
    });
  });

  api.post("/v1/billing/checkout", { ...deps.policy("POST /v1/billing/checkout"), bodyLimit: BILLING_BODY_LIMIT_BYTES }, async (request, reply) => {
    const { checkout, legal } = deps;
    if (checkout === undefined || legal === undefined) return billingNotFound(reply);
    const authenticated = request.authenticatedSession;
    if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    const refused = await refusedByBuyerRule(reply, deps.buyerAdmits, authenticated);
    if (refused !== null) return refused;
    if (!admit.gate(reply, "billingCheckout", "POST /v1/billing/checkout", authenticated.ownerRef)) return reply;
    const parsed = BillingCheckoutRequestSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    const body = parsed.data;
    return answerRefusal(reply, async () => {
      // R3-2: the age check first (403 AGE_CONFIRMATION_REQUIRED, or 503 AGE_CHECK_UNAVAILABLE), then L4's legal gate.
      await refuseUnconfirmedAge(deps.ageConfirmation, authenticated);
      if (await legal.requiresReacceptance(authenticated.ownerRef)) {
        throw new BillingRefusal(403, "LEGAL_REACCEPTANCE_REQUIRED");
      }
      const from = source(request);
      const result = await checkout.start({
        ownerRef: authenticated.ownerRef, userId: authenticated.userId, ip: from.ip, userAgent: from.userAgent,
        quoteRef: body.quote_ref, locale: body.locale,
        consents: { renewal: body.consents.renewal_terms, immediateStart: body.consents.immediate_start },
        countryConfirmed: body.country_confirmed === true, now: clock()
      });
      return reply.send(BillingCheckoutResponseSchema.parse({
        redirect_url: result.redirectUrl, charge_ref: result.chargeId, environment: result.environment
      }));
    });
  });
  api.get<{ Params: { chargeRef: string } }>(
    "/v1/billing/charges/:chargeRef", deps.policy("GET /v1/billing/charges/{chargeRef}"), async (request, reply) => {
      const { charges } = deps;
      if (charges === undefined) return billingNotFound(reply);
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
      const status = await charges.read(request.params.chargeRef, authenticated.ownerRef);
      if (status === null) return billingNotFound(reply);
      return reply.send(BillingChargeStatusResponseSchema.parse({ state: status.state, reason_code: status.reasonCode, kind: status.kind }));
    }
  );

  // N9 (spec 2026-10-05 §2.7.1-2.7.2): verification before admission. A verified message is never refused for volume;
  // only one that fails verification is charged to the source's billingNotify budget (429 over it). Every answer is
  // JSON; the intake decides it. Installed in BILLING_ROUTE_PATHS order.
  api.post(NETOPIA_NOTIFY_PATH, {
    ...deps.policy("POST /v1/billing/netopia/notify"),
    bodyLimit: NOTIFY_BODY_LIMIT_BYTES,
    preParsing: async (request, _reply, payload) => {
      request.headers = { ...request.headers, "content-type": NETOPIA_NOTICE_MEDIA_TYPE };
      return payload;
    }
  }, async (request, reply) => {
    const intake = deps.netopiaNotices;
    if (intake === undefined) return billingNotFound(reply);
    const sourceKey = clientIpNetworkScope(source(request).ip);
    // Node lowercases header names, so NETOPIA's `Verification-token` is read whatever its letter case.
    const header = request.headers["verification-token"];
    let refused = false;
    const answer = await intake.receive({
      rawBody: Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0),
      header: typeof header === "string" ? header : undefined,
      sourceKey,
      now: clock(),
      admit: () => {
        const admitted = admit.gate(reply, "billingNotify", "POST /v1/billing/netopia/notify", sourceKey);
        if (!admitted) refused = true;
        return admitted;
      }
    });
    // The gate has already answered 429 with its retry-after; never send twice, whatever the onSend hooks' timing.
    if (refused || reply.sent) return reply;
    return reply.status(answer.status).header("content-type", "application/json").send(answer.body);
  });

  // P12b onward: the subscriber's own routes, in BILLING_ROUTE_PATHS order after the notice route.
  installSubscriptionRoutes(api, deps.subscription, deps.policy, admit, source, deps.buyerAdmits);
}
