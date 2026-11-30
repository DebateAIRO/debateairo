import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { authorizationPolicyInventory, buildApi } from "@debateai/api";
import { BillingPlansResponseSchema, contractInventory } from "@debateai/contract";
import { TAX_AUTHORITIES_DEPLOYMENT_REGISTER_ROW, taxAuthoritiesFromValue } from "@debateai/register";
import type { AdmissionLimiter } from "../../apps/api/src/admission.js";
import type { BillingAudit } from "../../apps/api/src/billing/audit.js";
import { loadNetopiaConnectors, type TrustedKeyFileOwners } from "../../apps/api/src/billing/connectors.js";
import { DisplayedTaxReader } from "../../apps/api/src/billing/displayed-tax.js";
import { BILLING_ROUTE_PATHS, type BillingRouteOptions } from "../../apps/api/src/billing/index.js";
import { createBillingRuntime, type BillingRuntimeDeps } from "../../apps/api/src/billing/runtime.js";
import type { GeoLookup } from "@debateai/geo";
import { QuadernoTaxEngine } from "@debateai/tax-quaderno";
import {
  testBillingPlans, testBillingPolicy, testCountryPolicy, testRegionalPlans, unusedAskApplication
} from "../support/billingFixtures.js";
import { COUNTRY_CODES } from "../../apps/ui/lib/billing/countries.js";
import { FakeTaxEngine } from "../support/fake-tax-engine.js";
import { testNetopiaKeys } from "../support/netopia-notice.js";
import { startFakeQuaderno } from "../support/fake-quaderno.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";
import { createPool } from "@debateai/db";
import { accountContextRoute } from "../../packages/db/src/account-context.js";
import type { AccountCountryPort } from "../../apps/api/src/billing/account-country.js";
import type { SessionApplication } from "../../apps/api/src/sessions.js";

const NOW = new Date("2026-10-01T10:00:00.000Z");
/** testBillingPlans' prices (the regional fixture shares them): every plan in every currency; no country's tax. */
const PLANS_ANSWER = [
  { plan_id: "FREE", net_prices: { USD: "0.00", EUR: "0.00", RON: "0.00" }, total_price: null, allowance_vs_plus: "0.05" },
  { plan_id: "PLUS", net_prices: { USD: "20.00", EUR: "20.00", RON: "100.00" }, total_price: null, allowance_vs_plus: "1" },
  { plan_id: "PRO", net_prices: { USD: "50.00", EUR: "50.00", RON: "250.00" }, total_price: null, allowance_vs_plus: "3" },
  { plan_id: "MAX", net_prices: { USD: "200.00", EUR: "200.00", RON: "1000.00" }, total_price: null, allowance_vs_plus: "15" }
] as const;
const billing = (): BillingRouteOptions => ({
  plans: testBillingPlans, legal: { requiresReacceptance: async () => false }, clock: () => NOW
});

describe("P8a GET /v1/billing/plans", () => {
  it("answers the house 404 when billing is off or the deployment is local, with the route still registered", async () => {
    for (const options of [{}, { billing: {} }]) {
      const api = buildApi({ application: unusedAskApplication(), ...options });
      const response = await api.inject({ method: "GET", url: "/v1/billing/plans" });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: "NOT_FOUND", message: "NOT_FOUND" });
      // The router's own not-found handler answers the same body, so only the registration tells the two apart.
      expect(api.hasRoute({ method: "GET", url: "/v1/billing/plans" })).toBe(true);
      await api.close();
    }
  });

  it("lists net prices in each currency and the allowance as a multiple of Plus, never credit in dollars", async () => {
    const api = buildApi({ application: unusedAskApplication(), billing: billing() });
    const response = await api.inject({ method: "GET", url: "/v1/billing/plans" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      currency: "USD", place: { country: null, postal_code: null, status: "COUNTRY_NEEDED" }, tax: null, plans: PLANS_ANSWER
    });
    expect(response.body).not.toMatch(/credit|6\.60|220\.00|0\.33/);
    expect(BillingPlansResponseSchema.safeParse({
      ...response.json<Record<string, unknown>>(),
      plans: [{ plan_id: "PLUS", net_prices: PLANS_ANSWER[1]!.net_prices, total_price: null, allowance_vs_plus: "1", credit: "6.60" }]
    }).success).toBe(false);
    // Part C: one price per plan is gone; every plan carries all three.
    expect(BillingPlansResponseSchema.safeParse({
      currency: "USD", place: { country: null, postal_code: null, status: "COUNTRY_NEEDED" }, tax: null,
      plans: [{ plan_id: "PLUS", net_price: "20.00", total_price: null, allowance_vs_plus: "1" }]
    }).success).toBe(false);
    await api.close();
  });

  it("answers each visitor in the currency their connection pays in, with the same prices for everyone (spec 2026-10-05 §2.16.1)", async () => {
    const PLACES: Readonly<Record<string, Readonly<{ country: string; tor: boolean }>>> = {
      "198.51.100.10": { country: "RO", tor: false },
      "198.51.100.20": { country: "DE", tor: false },
      "198.51.100.30": { country: "US", tor: false },
      "198.51.100.40": { country: "RO", tor: true }
    };
    const geo: GeoLookup = { lookup: (ip) => PLACES[ip] ?? { country: "XX", tor: false }, close: () => undefined };
    const api = buildApi({ application: unusedAskApplication(), billing: { ...billing(), plans: testRegionalPlans, geo } });
    // With no tax reader composed, a known place is TAX_UNAVAILABLE: no price, never one before tax.
    const answers: Array<[string, string, string]> = [
      ["198.51.100.10", "RON", "TAX_UNAVAILABLE"], ["198.51.100.20", "EUR", "TAX_UNAVAILABLE"],
      ["198.51.100.30", "USD", "POSTAL_CODE_NEEDED"],
      // An unknown place, a Tor exit and an address that is not an IP say nothing about where the person is billed.
      ["198.51.100.99", "USD", "COUNTRY_NEEDED"], ["198.51.100.40", "USD", "COUNTRY_NEEDED"], ["not-an-address", "USD", "COUNTRY_NEEDED"]
    ];
    for (const [remoteAddress, currency, status] of answers) {
      const response = await api.inject({ method: "GET", url: "/v1/billing/plans", remoteAddress });
      expect(response.statusCode, remoteAddress).toBe(200);
      expect(response.json(), remoteAddress).toMatchObject({ currency, place: { status }, tax: null, plans: PLANS_ANSWER });
      expect(response.body, remoteAddress).not.toMatch(/credit/u);
    }
    await api.close();
  });

  it("lets a served list be cached for 60 seconds, and nothing else (spec §2.5.3)", async () => {
    const on = buildApi({ application: unusedAskApplication(), billing: billing() });
    const served = await on.inject({ method: "GET", url: "/v1/billing/plans" });
    // Spec 2026-10-05 §2.16.5: the answer names the caller's currency, so no shared cache may keep it.
    expect([served.statusCode, served.headers["cache-control"]]).toEqual([200, "private, max-age=60"]);
    // The house security headers still ride along on the cached answer.
    expect(served.headers["x-content-type-options"]).toBe("nosniff");
    await on.close();
    const off = buildApi({ application: unusedAskApplication() });
    const missing = await off.inject({ method: "GET", url: "/v1/billing/plans" });
    expect([missing.statusCode, missing.headers["cache-control"]]).toEqual([404, "no-store"]);
    await off.close();
    const refusing = { configured: () => true, decide: () => ({ allowed: false, reason: "LIMIT", retryAfterMs: 1_000, windowMs: 60_000 }) } as unknown as AdmissionLimiter;
    const limited = buildApi({ application: unusedAskApplication(), billing: billing(), admission: refusing });
    const refused = await limited.inject({ method: "GET", url: "/v1/billing/plans" });
    expect([refused.statusCode, refused.headers["cache-control"]]).toEqual([429, "no-store"]);
    await limited.close();
  });

  it("charges the per-source public-read budget, keyed by the caller's network: one IPv6 /64 is one source", async () => {
    const decide = vi.fn((_scope: string, _key: string, _at: Date) =>
      ({ allowed: false, reason: "LIMIT", retryAfterMs: 1_000, windowMs: 60_000 }));
    const refusing = { configured: () => true, decide } as unknown as AdmissionLimiter;
    const api = buildApi({ application: unusedAskApplication(), billing: billing(), admission: refusing });
    const response = await api.inject({ method: "GET", url: "/v1/billing/plans", remoteAddress: "198.51.100.23" });
    expect(response.statusCode).toBe(429);
    expect(response.json()).toEqual({ error: "ADMISSION_RATE_LIMITED", message: "ADMISSION_RATE_LIMITED" });
    expect(decide).toHaveBeenCalledWith("publicReads", "198.51.100.23", expect.any(Date));
    // DL5-F3: two addresses of one /64 allocation share one bucket (clientIpNetworkScope), never 2^64 of them.
    for (const remoteAddress of ["2001:db8:1:2::a", "2001:db8:1:2:ffff::b"]) {
      expect((await api.inject({ method: "GET", url: "/v1/billing/plans", remoteAddress })).statusCode).toBe(429);
    }
    expect(decide.mock.calls.slice(-2).map((call) => call[1])).toEqual(["2001:db8:1:2::/64", "2001:db8:1:2::/64"]);
    await api.close();
  });

  it("is declared public in the one policy table and in the contract, beside B7a's usage route", () => {
    expect(authorizationPolicyInventory).toContainEqual(
      { route: "GET /v1/billing/plans", auth: "public", session: "best-effort", resource: "billing", action: "read-plans" }
    );
    expect(contractInventory.routes).toContain("GET /v1/billing/plans");
    const paths = BILLING_ROUTE_PATHS as readonly string[];
    expect(paths.indexOf("GET /v1/billing/plans")).toBe(paths.indexOf("GET /v1/billing/usage") + 1);
    const routes = contractInventory.routes as readonly string[];
    expect(routes.indexOf("GET /v1/billing/plans")).toBe(routes.indexOf("GET /v1/billing/usage") + 1);
  });
});

/**
 * Terms §12: "Prices include VAT, GST or sales tax, which depends on where you live". The list prices every plan for a
 * place, from the tax engine the quote asks (FakeTaxEngine's rates: RO 21 %, DE 19 %, FR 20 %, Texas 6.25 % by its
 * postal code; elsewhere none): the country the visitor chose, else the connection's, and in the US and Canada the
 * postal code. A place it cannot price yet gets no price at all, never one before tax.
 */
describe("Terms §12 GET /v1/billing/plans prices each place with its own tax", () => {
  const PLACES: Readonly<Record<string, Readonly<{ country: string; tor: boolean }>>> = {
    "198.51.100.10": { country: "RO", tor: false },
    "198.51.100.20": { country: "DE", tor: false },
    "198.51.100.21": { country: "FR", tor: false },
    "198.51.100.30": { country: "US", tor: false },
    "198.51.100.31": { country: "CA", tor: false },
    "198.51.100.40": { country: "RO", tor: true },
    "198.51.100.50": { country: "CH", tor: false }
  };
  const geo: GeoLookup = { lookup: (ip) => PLACES[ip] ?? { country: "XX", tor: false }, close: () => undefined };
  type Answer = {
    currency: string; place: Record<string, unknown>; tax: Record<string, unknown> | null;
    plans: ReadonlyArray<{ plan_id: string; total_price: string | null; net_prices: Record<string, string> }>;
  };

  function taxed(tax = new FakeTaxEngine(), clock = () => NOW, reader: Partial<{ maxPlaces: number }> = {}) {
    const audit: Array<Readonly<Record<string, unknown>>> = [];
    const record: BillingAudit = (event, fields) => { audit.push({ event, ...fields }); };
    const displayedTax = new DisplayedTaxReader({
      tax, plans: testRegionalPlans, policy: testBillingPolicy, audit: record, clock, ...reader
    });
    const api = buildApi({
      application: unusedAskApplication(),
      billing: { ...billing(), plans: testRegionalPlans, geo, displayedTax, clock }
    });
    const read = async (remoteAddress: string, query = "") => {
      const response = await api.inject({ method: "GET", url: `/v1/billing/plans${query}`, remoteAddress });
      expect(response.statusCode, remoteAddress).toBe(200);
      return response.json<Answer>();
    };
    const totals = (answer: Answer) => Object.fromEntries(answer.plans.map((plan) => [plan.plan_id, plan.total_price]));
    return { api, tax, audit, read, totals };
  }
  const unpriced = (answer: Answer) => {
    expect(answer.tax).toBeNull();
    expect(answer.plans.map((plan) => plan.total_price)).toEqual([null, null, null, null]);
    return answer.place;
  };

  it("prices each plan with its own country's tax, in that country's currency", async () => {
    const { api, read, totals } = taxed();
    const romania = await read("198.51.100.10");
    expect([romania.currency, romania.place]).toEqual(["RON", { country: "RO", postal_code: null, status: "PRICED" }]);
    expect(romania.tax).toEqual({ country: "RO", tax_name: "VAT", tax_rate_bp: 2_100, tax_status: "TAXABLE" });
    expect(totals(romania)).toEqual({ FREE: "0.00", PLUS: "121.00", PRO: "302.50", MAX: "1210.00" });
    const germany = await read("198.51.100.20");
    expect(germany.currency).toBe("EUR");
    expect(germany.tax).toEqual({ country: "DE", tax_name: "MwSt.", tax_rate_bp: 1_900, tax_status: "TAXABLE" });
    expect(totals(germany)).toEqual({ FREE: "0.00", PLUS: "23.80", PRO: "59.50", MAX: "238.00" });
    // Two countries of one currency, two different totals: the price is the visitor's own country's.
    const france = await read("198.51.100.21");
    expect([france.currency, france.tax?.tax_rate_bp]).toEqual(["EUR", 2_000]);
    expect(totals(france)).toEqual({ FREE: "0.00", PLUS: "24.00", PRO: "60.00", MAX: "240.00" });
    // Where the tax engine adds nothing, the total is the net, and the answer says so.
    const switzerland = await read("198.51.100.50");
    expect(switzerland.tax).toEqual({ country: "CH", tax_name: "VAT", tax_rate_bp: 0, tax_status: "NOT_REGISTERED" });
    expect(totals(switzerland)).toEqual({ FREE: "0.00", PLUS: "20.00", PRO: "50.00", MAX: "200.00" });
    // The net prices in every currency are still listed beside the total, unchanged.
    expect(germany.plans.map((plan) => plan.net_prices)).toEqual(PLANS_ANSWER.map((plan) => plan.net_prices));
    await api.close();
  });

  it("prices the country the visitor chose, in its currency, as the checkout's declared country", async () => {
    const { api, read, totals } = taxed();
    // A visitor connecting from Germany who lives in Romania.
    const chosen = await read("198.51.100.20", "?country=ro");
    expect([chosen.currency, chosen.place.country, chosen.tax?.country]).toEqual(["RON", "RO", "RO"]);
    expect(totals(chosen).PLUS).toBe("121.00");
    // An unknown connection is no obstacle once a country is chosen; a malformed choice is no choice.
    expect((await read("198.51.100.99", "?country=FR")).place).toEqual({ country: "FR", postal_code: null, status: "PRICED" });
    expect((await read("198.51.100.20", "?country=Germany")).place.country).toBe("DE");
    await api.close();
  });

  it("asks for a country, and shows no price, where none is known", async () => {
    const { api, tax, read } = taxed();
    for (const remoteAddress of ["198.51.100.99", "198.51.100.40", "not-an-address"]) {
      const answer = await read(remoteAddress);
      expect(unpriced(answer), remoteAddress).toEqual({ country: null, postal_code: null, status: "COUNTRY_NEEDED" });
      expect(answer.currency).toBe("USD");
    }
    expect(tax.quotedCurrencies).toEqual([]);
    await api.close();
  });

  it("prices the default country, in its currency and with its tax, where no country is known", async () => {
    const tax = new FakeTaxEngine();
    const displayedTax = new DisplayedTaxReader({
      tax, plans: testRegionalPlans, policy: testBillingPolicy, audit: () => undefined, clock: () => NOW
    });
    const api = buildApi({
      application: unusedAskApplication(),
      billing: { ...billing(), plans: testRegionalPlans, geo, displayedTax, clock: () => NOW, defaultCountry: "RO" }
    });
    const read = async (remoteAddress: string, query = "") => {
      const response = await api.inject({ method: "GET", url: `/v1/billing/plans${query}`, remoteAddress });
      expect(response.statusCode, remoteAddress).toBe(200);
      return response.json<Answer>();
    };
    // An unknown address, a Tor exit, an address that is not one: priced for Romania at once, nothing to press.
    for (const remoteAddress of ["198.51.100.99", "198.51.100.40", "not-an-address"]) {
      const answer = await read(remoteAddress);
      expect([answer.currency, answer.place], remoteAddress).toEqual(["RON", { country: "RO", postal_code: null, status: "PRICED" }]);
      expect(answer.plans.map((plan) => plan.total_price), remoteAddress).toEqual(["0.00", "121.00", "302.50", "1210.00"]);
    }
    // A known connection and a chosen country still win over the default.
    expect((await read("198.51.100.20")).place.country).toBe("DE");
    expect((await read("198.51.100.99", "?country=FR")).place.country).toBe("FR");
    await api.close();
  });

  it("prices the US and Canada by the postal code, as the checkout does, and asks for one until it is given", async () => {
    const { api, tax, read, totals } = taxed();
    const quote = vi.spyOn(tax, "quote");
    expect(unpriced(await read("198.51.100.30"))).toEqual({ country: "US", postal_code: null, status: "POSTAL_CODE_NEEDED" });
    expect(unpriced(await read("198.51.100.31"))).toEqual({ country: "CA", postal_code: null, status: "POSTAL_CODE_NEEDED" });
    expect(quote).not.toHaveBeenCalled();
    // Texas: its 6.25 % is in the price; the ZIP+4's extra digits do not make another place.
    const texas = await read("198.51.100.30", "?postal_code=75201-1234");
    expect(texas.place).toEqual({ country: "US", postal_code: "75201", status: "PRICED" });
    expect(texas.tax).toEqual({ country: "US", tax_name: "Sales tax", tax_rate_bp: 625, tax_status: "TAXABLE" });
    expect(totals(texas)).toEqual({ FREE: "0.00", PLUS: "21.25", PRO: "53.13", MAX: "212.50" });
    expect(quote.mock.calls[0]?.[0].location).toEqual(
      { country: "US", region: null, postalCode: "75201", city: null, street: null, ip: null }
    );
    // A state the seller does not collect in: the total is the net, and says no tax is added.
    const oregon = await read("198.51.100.30", "?postal_code=97201");
    expect([oregon.place.status, oregon.tax?.tax_rate_bp, totals(oregon).PLUS]).toEqual(["PRICED", 0, "20.00"]);
    // Canada's code is sent as written on mail ("A1A 1A1"); one that does not fit the country's format is sent back.
    expect((await read("198.51.100.31", "?postal_code=m5v3l9")).place).toEqual({ country: "CA", postal_code: "M5V 3L9", status: "PRICED" });
    expect(unpriced(await read("198.51.100.30", "?postal_code=ABCDE")).status).toBe("POSTAL_CODE_INVALID");
    // Elsewhere a postal code changes nothing.
    expect((await read("198.51.100.20", "?postal_code=10115")).place).toEqual({ country: "DE", postal_code: null, status: "PRICED" });
    await api.close();
  });

  /** The US and Canada are priced by a postal code the visitor gives (New York; Toronto). */
  const EVERY_COUNTRY_POSTAL_CODES: Readonly<Record<string, string>> = { US: "10001", CA: "M5V 3L9" };
  /** Each country the page offers comes back PRICED with its own tax, every plan's total its net plus that tax. */
  async function expectEveryCountryPriced(read: (remoteAddress: string, query?: string) => Promise<Answer>) {
    expect(COUNTRY_CODES).toHaveLength(249);
    for (const country of COUNTRY_CODES) {
      const postal = EVERY_COUNTRY_POSTAL_CODES[country];
      const answer = await read("198.51.100.99", `?country=${country}${postal === undefined ? "" : `&postal_code=${encodeURIComponent(postal)}`}`);
      expect(answer.place.status, country).toBe("PRICED");
      expect(answer.tax?.country, country).toBe(country);
      const rate = answer.tax!.tax_rate_bp as number;
      for (const plan of answer.plans) {
        const netCents = Math.round(Number(plan.net_prices[answer.currency]) * 100);
        expect(plan.total_price, `${country} ${plan.plan_id}`).toBe((Math.round(netCents * (10_000 + rate) / 10_000) / 100).toFixed(2));
      }
    }
  }

  it("prices every country the pricing page offers with that country's own tax, and leaves no plan without its total", async () => {
    const { api, read } = taxed();
    await expectEveryCountryPriced(read);
    await api.close();
  });

  it("prices every country through the real Quaderno client, asking Quaderno for that country in its own currency", async () => {
    // The production adapter over HTTP, against the acceptance fake of Quaderno's /tax_rates/calculate (same rates).
    const quaderno = await startFakeQuaderno();
    const tax = new QuadernoTaxEngine({ baseUrl: quaderno.baseUrl, apiKey: quaderno.apiKey, timeoutMs: 2_000 });
    const displayedTax = new DisplayedTaxReader({
      tax, plans: testRegionalPlans, policy: testBillingPolicy, audit: () => undefined, clock: () => NOW
    });
    const api = buildApi({
      application: unusedAskApplication(),
      billing: { ...billing(), plans: testRegionalPlans, geo, displayedTax, clock: () => NOW }
    });
    const answers = new Map<string, Answer>();
    await expectEveryCountryPriced(async (remoteAddress, query = "") => {
      const response = await api.inject({ method: "GET", url: `/v1/billing/plans${query}`, remoteAddress });
      expect(response.statusCode, query).toBe(200);
      const answer = response.json<Answer>();
      answers.set(String(answer.place.country), answer);
      return answer;
    });
    // Three paid plans per country, each asked once, for that country (and the US/Canadian postal code), in its currency.
    const calculations = quaderno.requests.filter((request) => request.path === "/api/tax_rates/calculate");
    expect(calculations).toHaveLength(COUNTRY_CODES.length * 3);
    for (const request of calculations) {
      const country = request.query.to_country!;
      expect(request.query, country).toMatchObject({ currency: answers.get(country)!.currency, tax_behavior: "exclusive" });
      expect(request.query.to_postal_code, country).toBe(EVERY_COUNTRY_POSTAL_CODES[country]);
    }
    await api.close();
    await quaderno.stop();
  });

  it("asks the tax engine once per place, for every paid plan, and keeps the answer for six hours", async () => {
    let now = NOW.getTime();
    const { api, tax, read } = taxed(new FakeTaxEngine(), () => new Date(now));
    const quote = vi.spyOn(tax, "quote");
    await Promise.all([read("198.51.100.20"), read("198.51.100.20"), read("198.51.100.21")]);
    // The free plan costs nothing anywhere, so it is never quoted: three paid plans, two places.
    expect(quote).toHaveBeenCalledTimes(6);
    expect(quote.mock.calls.every(([call]) => call.taxId === null && call.taxCode === "saas")).toBe(true);
    now += 6 * 60 * 60 * 1_000 - 1;
    await read("198.51.100.20");
    expect(quote).toHaveBeenCalledTimes(6);
    now += 1;
    await read("198.51.100.20");
    expect(quote).toHaveBeenCalledTimes(9);
    await api.close();
  });

  it("keeps only so many places, forgetting the least recently read first", async () => {
    const { api, tax, read } = taxed(new FakeTaxEngine(), () => NOW, { maxPlaces: 2 });
    const quote = vi.spyOn(tax, "quote");
    await read("198.51.100.30", "?postal_code=75201");
    await read("198.51.100.30", "?postal_code=97201");
    await read("198.51.100.30", "?postal_code=75201");
    expect(quote).toHaveBeenCalledTimes(6);
    await read("198.51.100.30", "?postal_code=10001");
    // 97201 was read least recently, so it made room; 75201 is still kept.
    await read("198.51.100.30", "?postal_code=75201");
    expect(quote).toHaveBeenCalledTimes(9);
    await read("198.51.100.30", "?postal_code=97201");
    expect(quote).toHaveBeenCalledTimes(12);
    await api.close();
  });

  it("shows no price while the tax service is down, and asks again only after a minute", async () => {
    let now = NOW.getTime();
    const { api, tax, audit, read } = taxed(new FakeTaxEngine(), () => new Date(now));
    tax.failNext("TAX_SERVICE_UNAVAILABLE");
    const down = await read("198.51.100.20");
    expect([down.currency, unpriced(down)]).toEqual(["EUR", { country: "DE", postal_code: null, status: "TAX_UNAVAILABLE" }]);
    expect(audit).toEqual([
      { event: "billing.plans.tax_unavailable", country: "DE", code: "TAX_SERVICE_UNAVAILABLE", reason: "UNKNOWN" }
    ]);
    const quote = vi.spyOn(tax, "quote");
    now += 59_999;
    expect((await read("198.51.100.20")).tax).toBeNull();
    expect(quote).not.toHaveBeenCalled();
    now += 1;
    expect((await read("198.51.100.20")).tax).toMatchObject({ country: "DE", tax_rate_bp: 1_900 });
    expect(quote).toHaveBeenCalledTimes(3);
    await api.close();
  });

  it("never writes a postal code into the audit line", async () => {
    const { api, tax, audit, read } = taxed();
    tax.failNext("TAX_SERVICE_REFUSED");
    await read("198.51.100.30", "?postal_code=75201");
    expect(audit).toEqual([
      { event: "billing.plans.tax_unavailable", country: "US", code: "TAX_SERVICE_REFUSED", reason: "UNKNOWN" }
    ]);
    expect(JSON.stringify(audit)).not.toContain("75201");
    await api.close();
  });

  it("keeps the last answer when a refresh fails, so an outage never takes a place's price off the cards", async () => {
    let now = NOW.getTime();
    const { api, tax, audit, read, totals } = taxed(new FakeTaxEngine(), () => new Date(now));
    expect(totals(await read("198.51.100.10")).PLUS).toBe("121.00");
    now += 6 * 60 * 60 * 1_000;
    tax.failNext("TAX_SERVICE_REFUSED");
    const kept = await read("198.51.100.10");
    expect([kept.place.status, kept.tax?.country, totals(kept).PLUS]).toEqual(["PRICED", "RO", "121.00"]);
    expect(audit.map((line) => [line.event, line.code])).toEqual([["billing.plans.tax_unavailable", "TAX_SERVICE_REFUSED"]]);
    await api.close();
  });

  it("never holds a page past its wait for a slow tax service, and keeps that answer for the visitors after", async () => {
    const tax = new FakeTaxEngine();
    const honest = tax.quote.bind(tax);
    let release: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(tax, "quote").mockImplementation(async (call) => { await slow; return honest(call); });
    const audit: BillingAudit = () => undefined;
    const reader = new DisplayedTaxReader({
      tax, plans: testRegionalPlans, policy: testBillingPolicy, audit, clock: () => NOW, waitMs: 20
    });
    // The first visitor gets no tax (none is known yet) instead of waiting for the tax service.
    expect(await reader.read({ country: "DE", postalCode: null })).toBeNull();
    release();
    await vi.waitFor(async () => {
      expect((await reader.read({ country: "DE", postalCode: null }))?.taxRateBasisPoints).toBe(1_900);
    });
    expect(tax.quote).toHaveBeenCalledTimes(3);
  });

  it("never shows an answer that is not the plan's net in the place's currency", async () => {
    const tax = new FakeTaxEngine();
    const honest = tax.quote.bind(tax);
    // A tax service that prices Germany as the United States (a USD country) is not Germany's price.
    vi.spyOn(tax, "quote").mockImplementation(async (call) => ({ ...(await honest(call)), taxCountry: "US" }));
    const { api, audit, read } = taxed(tax);
    expect(unpriced(await read("198.51.100.20")).status).toBe("TAX_UNAVAILABLE");
    expect(audit).toEqual([{ event: "billing.plans.tax_unavailable", country: "DE", code: "TAX_ANSWER_MISMATCH" }]);
    await api.close();
  });

  it("answers the list even when the tax reader itself throws, with no price", async () => {
    const displayedTax = { read: async () => { throw new Error("READER_BROKEN"); } };
    const api = buildApi({
      application: unusedAskApplication(), billing: { ...billing(), plans: testRegionalPlans, geo, displayedTax }
    });
    const response = await api.inject({ method: "GET", url: "/v1/billing/plans", remoteAddress: "198.51.100.20" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ currency: "EUR", place: { status: "TAX_UNAVAILABLE" }, tax: null, plans: PLANS_ANSWER });
    await api.close();
  });

  it("refuses a list whose price, tax and place disagree", () => {
    const tax = { country: "DE", tax_name: "MwSt.", tax_rate_bp: 1_900, tax_status: "TAXABLE" };
    const priced = { country: "DE", postal_code: null, status: "PRICED" };
    const plus = { plan_id: "PLUS", net_prices: PLANS_ANSWER[1]!.net_prices, allowance_vs_plus: "1" };
    const parse = (place: unknown, taxed: unknown, total: string | null) =>
      BillingPlansResponseSchema.safeParse({ currency: "EUR", place, tax: taxed, plans: [{ ...plus, total_price: total }] }).success;
    expect(parse(priced, tax, "23.80")).toBe(true);
    expect(parse(priced, null, "23.80")).toBe(false);
    expect(parse(priced, tax, null)).toBe(false);
    expect(parse({ ...priced, status: "TAX_UNAVAILABLE" }, tax, "23.80")).toBe(false);
    expect(parse({ ...priced, status: "TAX_UNAVAILABLE" }, null, null)).toBe(true);
  });
});

/**
 * P8a's production wiring (F33 class, the B7a judge's ruling): apps/api/src/main.ts hands buildApi the billing
 * runtime's routes, and those routes carry L4's own legal gate. Source pins, not a call of createBillingRuntime:
 * from P12d its required() helper refuses to compose without inputs this task does not pass, and P23's whole-flow
 * test exercises runtime.routes behaviourally. The pins read only TOP-LEVEL members of each object literal, because
 * from P8b the services built inside the routes literal also receive `plans: deps.plans` / `legal: deps.legal`, and
 * a substring match would still pass with the top-level member gone. They tolerate whitespace, comments and the
 * members later tasks append.
 */
describe("P8a the API root hands the billing runtime's routes to buildApi", () => {
  /** The source with every comment and string body blanked (same length), so brackets and commas in them never count. */
  function code(source: string): string {
    let out = "";
    let i = 0;
    while (i < source.length) {
      const c = source[i] ?? "";
      const next = source[i + 1] ?? "";
      if (c === "/" && next === "/") {
        while (i < source.length && source[i] !== "\n") { out += " "; i += 1; }
      } else if (c === "/" && next === "*") {
        const end = source.indexOf("*/", i + 2);
        const stop = end === -1 ? source.length : end + 2;
        for (; i < stop; i += 1) out += source[i] === "\n" ? "\n" : " ";
      } else if (c === "\"" || c === "'" || c === "`") {
        out += c;
        i += 1;
        while (i < source.length && source[i] !== c) {
          if (source[i] === "\\") { out += " "; i += 1; }
          out += source[i] === "\n" ? "\n" : " ";
          i += 1;
        }
        out += c;
        i += 1;
      } else {
        out += c;
        i += 1;
      }
    }
    return out;
  }

  /** The index of the bracket that closes the one at `open`, in blanked source. */
  function closing(text: string, open: number): number {
    let depth = 0;
    for (let i = open; i < text.length; i += 1) {
      const c = text[i];
      if (c === "(" || c === "[" || c === "{") depth += 1;
      else if (c === ")" || c === "]" || c === "}") {
        depth -= 1;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  /** The depth-1 members of the object literal whose `{` is at `open`, whitespace collapsed. */
  function topLevelMembers(text: string, open: number): string[] {
    expect(text[open]).toBe("{");
    const close = closing(text, open);
    expect(close).toBeGreaterThan(open);
    const members: string[] = [];
    let depth = 0;
    let start = open + 1;
    for (let i = open + 1; i < close; i += 1) {
      const c = text[i];
      if (c === "(" || c === "[" || c === "{") depth += 1;
      else if (c === ")" || c === "]" || c === "}") depth -= 1;
      else if (c === "," && depth === 0) {
        members.push(text.slice(start, i));
        start = i + 1;
      }
    }
    members.push(text.slice(start, close));
    return members.map((member) => member.replace(/\s+/gu, " ").trim()).filter((member) => member !== "");
  }

  /** The `{` that a match of `pattern` (ending at that brace) opens; the pattern must match exactly once. */
  function braceAfter(text: string, pattern: RegExp, from = 0, to = text.length): number {
    const region = text.slice(from, to);
    const matches = [...region.matchAll(new RegExp(pattern.source, "gu"))];
    expect(matches.length, `${pattern.source} matches once`).toBe(1);
    const match = matches[0];
    const index = from + (match?.index ?? 0) + (match?.[0].length ?? 0) - 1;
    expect(text[index]).toBe("{");
    return index;
  }

  it("spreads the billing runtime's routes into the billing options main.ts hands buildApi", async () => {
    const main = code(await readFile("apps/api/src/main.ts", "utf8"));
    const start = main.search(/const\s+billingRouteOptions\s*:\s*BillingRouteOptions\s*\|\s*undefined\s*=/u);
    expect(start).toBeGreaterThan(-1);
    const end = main.indexOf(";", start);
    expect(end).toBeGreaterThan(start);
    expect(main.slice(start, end + 1)).toMatch(
      /\.\.\.\(\s*billingRuntime\s*===\s*undefined\s*\?\s*\{\s*\}\s*:\s*billingRuntime\.routes\s*\)/u
    );
  });

  it("composes the runtime with L4's legal gate, main.ts's own binding, never an inline object", async () => {
    const main = code(await readFile("apps/api/src/main.ts", "utf8"));
    const open = braceAfter(main, /\bcreateBillingRuntime\(\s*\{/u);
    const legal = topLevelMembers(main, open).filter((member) => /^legal\b/u.test(member));
    expect(legal.length, "createBillingRuntime gets one top-level legal member").toBe(1);
    expect(legal[0]).toMatch(/^legal(?:\s*:\s*legal)?$/u);
    expect(main.match(/\bconst\s+legal\s*=\s*new\s+RepositoryLegalAcceptanceApplication\(/gu)?.length).toBe(1);
    // No second binding named legal (a shadow inside the billing-runtime closure, say) can stand in for L4's.
    expect(main.match(/\b(?:const|let|var)\s+legal\b/gu)?.length).toBe(1);
  });

  it("puts plans and the legal gate at the top level of the runtime's routes, and returns those routes", async () => {
    const runtime = code(await readFile("apps/api/src/billing/runtime.ts", "utf8"));
    const signature = runtime.search(/export\s+function\s+createBillingRuntime\(/u);
    expect(signature).toBeGreaterThan(-1);
    const params = runtime.indexOf("(", signature);
    const bodyOpen = runtime.indexOf("{", closing(runtime, params));
    const bodyClose = closing(runtime, bodyOpen);
    expect(bodyClose).toBeGreaterThan(bodyOpen);

    const routesOpen = braceAfter(
      runtime, /\bconst\s+routes\s*(?::[^=]+)?=\s*(?:Object\.freeze\(\s*)?\{/u, bodyOpen, bodyClose
    );
    const routes = topLevelMembers(runtime, routesOpen);
    expect(routes.filter((member) => /^plans\s*:\s*deps\.plans$/u.test(member)), routes.join(" | ")).toHaveLength(1);
    expect(routes.filter((member) => /^legal\s*:\s*deps\.legal$/u.test(member)), routes.join(" | ")).toHaveLength(1);

    // The function's own return (depth 0 of its body; nested helpers' returns sit deeper) lists `routes`.
    const returns: number[] = [];
    let depth = 0;
    for (let i = bodyOpen + 1; i < bodyClose; i += 1) {
      const c = runtime[i];
      if (c === "(" || c === "[" || c === "{") depth += 1;
      else if (c === ")" || c === "]" || c === "}") depth -= 1;
      else if (depth === 0 && runtime.startsWith("return", i)
        && !/[\w$]/u.test(runtime[i - 1] ?? "") && !/[\w$]/u.test(runtime[i + 6] ?? "")) {
        returns.push(i);
      }
    }
    expect(returns.length, "createBillingRuntime has one top-level return").toBe(1);
    const returned = /^return\s+(?:Object\.freeze\(\s*)?\{/u.exec(runtime.slice(returns[0]));
    expect(returned, "createBillingRuntime returns an object literal").not.toBeNull();
    const returnOpen = (returns[0] ?? 0) + (returned?.[0].length ?? 0) - 1;
    expect(topLevelMembers(runtime, returnOpen)).toContainEqual(expect.stringMatching(/^routes(?:\s*:\s*routes)?$/u));
  });

  it("gives the billing runtime the sign-up country reader on the request pool, and the runtime gives it to the routes and the quote", async () => {
    const main = code(await readFile("apps/api/src/main.ts", "utf8"));
    const members = topLevelMembers(main, braceAfter(main, /\bcreateBillingRuntime\(\s*\{/u)).filter((member) => /^accountCountry\b/u.test(member));
    expect(members).toEqual(["accountCountry: new PostgresRegistrationCountryReader(pool)"]);
    const runtime = code(await readFile("apps/api/src/billing/runtime.ts", "utf8"));
    expect(runtime.match(/accountCountry:\s*deps\.accountCountry/gu)?.length).toBe(2);
  });
});

/** The billing runtime as main.ts composes it, over the given pool and connectors; composing it starts nothing. */
function composeRuntime(pool: BillingRuntimeDeps["pool"], connectors: BillingRuntimeDeps["connectors"]) {
  return createBillingRuntime({
    cancelLinksPerDay: 11,
    pool,
    connectors,
    policy: testBillingPolicy,
    plans: testBillingPlans,
    countryPolicy: testCountryPolicy,
    geo: { lookup: () => ({ country: "XX", tor: false }), close: () => undefined } as unknown as GeoLookup,
    legal: { requiresReacceptance: async () => false },
    dekStore: {} as unknown as BillingRuntimeDeps["dekStore"],
    mail: undefined,
    audit: () => undefined,
    clock: () => new Date(),
    reportPending: () => undefined,
    ownerSpend: { readWithdrawalSpend: async () => ({ spentMicros: 0, liveRuns: 0 }) },
    blindIndexKey: new Uint8Array(32),
    identities: { ownerRefByEmailBlindIndex: async () => null },
    taxAuthorities: taxAuthoritiesFromValue(
      TAX_AUTHORITIES_DEPLOYMENT_REGISTER_ROW.value, TAX_AUTHORITIES_DEPLOYMENT_REGISTER_ROW.sourceRef
    )
  });
}

/**
 * Side-by-side uploads spec 2026-10-21 §4 (plan C task C7): the billing runtime's five timers (outbox 5 s, renewals
 * 60 s, the money check 10 min, the spool replay 10 min, the owner's daily jobs) and their immediate first passes run
 * only while `when()` says this release is current; `kick` (a route's, on work this process accepted) never asks.
 * Composed over a pool that only counts: a loop that ran would touch it.
 */
describe("side-by-side C7 the billing runtime's loops run only while the release is current", () => {
  afterEach(() => { vi.useRealTimers(); });

  function composed() {
    const touches = { count: 0 };
    const query = async () => { touches.count += 1; throw new Error("COUNTING_POOL_ANSWERS_NOTHING"); };
    const pool = { query, connect: query } as unknown as BillingRuntimeDeps["pool"];
    const runtime = composeRuntime(pool, {
      payments: {}, noticeTrust: {}, paymentEnvironment: "sandbox", tax: {}, invoiceRo: {}, recordsKey: Buffer.alloc(32, 7),
      ownerReportEmail: "owner@example.test", publicAppUrl: TEST_APP_ORIGIN
    } as unknown as BillingRuntimeDeps["connectors"]);
    const drain = vi.spyOn(runtime.outbox, "drain").mockResolvedValue(0 as never);
    const renew = vi.spyOn(runtime.renewal, "runOnce").mockResolvedValue(undefined as never);
    const maintain = vi.spyOn(runtime.maintenance, "runOnce").mockResolvedValue(undefined as never);
    const sweep = vi.spyOn(runtime.erasure, "sweep").mockResolvedValue(undefined as never);
    return { runtime, touches, drain, renew, maintain, sweep };
  }

  it("asks nothing for ten minutes while not current, and the routes' kick still drains", async () => {
    vi.useFakeTimers();
    const { runtime, touches, drain, renew, maintain, sweep } = composed();
    try {
      runtime.start({ when: () => false });
      await vi.advanceTimersByTimeAsync(600_000);
      expect(drain).toHaveBeenCalledTimes(0);
      expect(renew).toHaveBeenCalledTimes(0);
      expect(maintain).toHaveBeenCalledTimes(0);
      expect(sweep).toHaveBeenCalledTimes(0);
      expect(touches.count).toBe(0);
      runtime.kick();
      await vi.advanceTimersByTimeAsync(0);
      expect(drain).toHaveBeenCalledTimes(1);
    } finally { runtime.stop(); }
  });

  it("runs as before while current: the outbox 121 times in 600 s (1 at the start + 120 ticks)", async () => {
    vi.useFakeTimers();
    const { runtime, drain, renew, sweep } = composed();
    try {
      runtime.start({ when: () => true });
      await vi.advanceTimersByTimeAsync(600_000);
      expect(drain).toHaveBeenCalledTimes(121);
      expect(renew).toHaveBeenCalledTimes(11);
      expect(sweep).toHaveBeenCalledTimes(2);
    } finally { runtime.stop(); }
  });

  it("starts loops that wait for the release: they run from the first tick after it becomes current", async () => {
    vi.useFakeTimers();
    const { runtime, drain, renew } = composed();
    let current = false;
    try {
      runtime.start({ when: () => current });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(drain).toHaveBeenCalledTimes(0);
      current = true;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(drain).toHaveBeenCalledTimes(12);
      expect(renew).toHaveBeenCalledTimes(1);
    } finally { runtime.stop(); }
  });
});

/**
 * The pages' test-mode note: the plans list names the payment system this server's card payments go to, sandbox or
 * live. It comes from NETOPIA_API_BASE_URL through the same connector the checkout pays through, and it is read at
 * every request, so switching the server to live payments removes the note with no new release of the website.
 */
describe("GET /v1/billing/plans names the payment system, so the pages know when payments are test-only", () => {
  const POS = ["PLAN", "0001", "0002", "0003", "0004"].join("-");
  const NETOPIA_KEY = ["plans", "environment", "key", "fixture"].join("-");
  const OWN: TrustedKeyFileOwners = Object.freeze({ ownerUid: process.getuid!(), apiUid: -1 });
  const roots: string[] = [];
  afterAll(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });
  function netopiaFiles(): string {
    const root = mkdtempSync(join(tmpdir(), "plans-environment-"));
    chmodSync(root, 0o700);
    roots.push(root);
    writeFileSync(join(root, "netopia-api-key"), `${NETOPIA_KEY}\n`);
    chmodSync(join(root, "netopia-api-key"), 0o600);
    writeFileSync(join(root, "netopia-ipn-keys.pem"), testNetopiaKeys().publicPem);
    chmodSync(join(root, "netopia-ipn-keys.pem"), 0o644);
    return root;
  }
  const BASE_ANSWER = {
    currency: "USD", place: { country: null, postal_code: null, status: "COUNTRY_NEEDED" }, tax: null, plans: [PLANS_ANSWER[1]]
  };

  it("lets the contract carry sandbox, live or nothing, and nothing else", () => {
    expect(BillingPlansResponseSchema.parse({ ...BASE_ANSWER, environment: "sandbox" }).environment).toBe("sandbox");
    expect(BillingPlansResponseSchema.parse({ ...BASE_ANSWER, environment: "live" }).environment).toBe("live");
    // Optional: an older server's answer, or a test's hand-made one, still parses, and the pages show no note for it.
    expect(BillingPlansResponseSchema.parse(BASE_ANSWER)).not.toHaveProperty("environment");
    for (const environment of ["stage", "test", "LIVE", "", null, true]) {
      expect(BillingPlansResponseSchema.safeParse({ ...BASE_ANSWER, environment }).success, String(environment)).toBe(false);
    }
  });

  it("answers the payment system the route is given, and names none when it is given none", async () => {
    for (const paymentEnvironment of ["sandbox", "live"] as const) {
      const api = buildApi({ application: unusedAskApplication(), billing: { ...billing(), paymentEnvironment } });
      const response = await api.inject({ method: "GET", url: "/v1/billing/plans" });
      expect(response.statusCode, paymentEnvironment).toBe(200);
      expect(response.json(), paymentEnvironment).toEqual({ ...BASE_ANSWER, plans: PLANS_ANSWER, environment: paymentEnvironment });
      await api.close();
    }
    const api = buildApi({ application: unusedAskApplication(), billing: billing() });
    const response = await api.inject({ method: "GET", url: "/v1/billing/plans" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).not.toHaveProperty("environment");
    await api.close();
  });

  it("prices a visitor the hosted runtime cannot place for Romania, so the pages show a price before anyone presses", async () => {
    const query = async () => { throw new Error("PLANS_READ_TOUCHES_NO_DATABASE"); };
    const pool = { query, connect: query } as unknown as BillingRuntimeDeps["pool"];
    const root = netopiaFiles();
    const netopia = loadNetopiaConnectors({
      environment: {
        netopiaApiBaseUrl: "https://secure-sandbox.netopia-payments.com", netopiaPosSignature: POS,
        netopiaApiKeyPath: join(root, "netopia-api-key"), netopiaIpnKeysPath: join(root, "netopia-ipn-keys.pem"),
        publicAppUrl: TEST_APP_ORIGIN
      },
      recordsKey: Buffer.alloc(32, 9), trustedKeyOwners: OWN
    });
    const runtime = composeRuntime(pool, {
      ...netopia, tax: {}, invoiceRo: {}, ownerReportEmail: "owner@example.test"
    } as unknown as BillingRuntimeDeps["connectors"]);
    expect(runtime.routes.defaultCountry).toBe("RO");
    const api = buildApi({ application: unusedAskApplication(), billing: runtime.routes });
    // composeRuntime's lookup places no address, as for a VPN, a Tor exit or an address missing from the GeoIP file.
    const response = await api.inject({ method: "GET", url: "/v1/billing/plans", remoteAddress: "203.0.113.9" });
    expect(response.statusCode).toBe(200);
    // The currency follows the plans' own regional rule (testBillingPlans has none); the route test above checks RON.
    expect(response.json<{ place: { country: string | null } }>().place.country).toBe("RO");
    await api.close();
  });

  it("says sandbox for NETOPIA's sandbox addresses and live for its live ones, as the checkout's own answer does", async () => {
    const BASES: ReadonlyArray<readonly [string, "sandbox" | "live"]> = [
      ["https://secure-sandbox.netopia-payments.com", "sandbox"], ["https://secure.sandbox.netopia-payments.com", "sandbox"],
      ["https://secure.netopia-payments.com/api", "live"], ["https://secure.mobilpay.ro/pay", "live"]
    ];
    const query = async () => { throw new Error("PLANS_READ_TOUCHES_NO_DATABASE"); };
    const pool = { query, connect: query } as unknown as BillingRuntimeDeps["pool"];
    for (const [base, expected] of BASES) {
      const root = netopiaFiles();
      const netopia = loadNetopiaConnectors({
        environment: {
          netopiaApiBaseUrl: base, netopiaPosSignature: POS,
          netopiaApiKeyPath: join(root, "netopia-api-key"), netopiaIpnKeysPath: join(root, "netopia-ipn-keys.pem"),
          publicAppUrl: TEST_APP_ORIGIN
        },
        recordsKey: Buffer.alloc(32, 9), trustedKeyOwners: OWN
      });
      // The checkout answers `environment` from the payment port it pays through; the list must name the same system.
      expect(netopia.payments.environment, base).toBe(expected);
      const runtime = composeRuntime(pool, {
        ...netopia, tax: {}, invoiceRo: {}, ownerReportEmail: "owner@example.test"
      } as unknown as BillingRuntimeDeps["connectors"]);
      const api = buildApi({ application: unusedAskApplication(), billing: runtime.routes });
      const response = await api.inject({ method: "GET", url: "/v1/billing/plans" });
      expect(response.statusCode, base).toBe(200);
      expect(response.json<Record<string, unknown>>().environment, base).toBe(expected);
      await api.close();
    }
  });
});

describe("GET /v1/billing/plans starts from the signed-in account's sign-up country", () => {
  const OWNER = testHttpIdentity("plans-account-country");
  // The lookup answers DE here, a Tor exit at 198.51.100.40, and XX (no known country) everywhere else.
  const DE = "198.51.100.20";
  const PLACES: Readonly<Record<string, Readonly<{ country: string; tor: boolean }>>> = {
    [DE]: { country: "DE", tor: false },
    "198.51.100.40": { country: "RO", tor: true }
  };
  const geo: GeoLookup = { lookup: (ip) => PLACES[ip] ?? { country: "XX", tor: false }, close: () => undefined };
  const opened: Array<ReturnType<typeof buildApi>> = [];
  afterEach(async () => { await Promise.all(opened.splice(0).map((api) => api.close())); });
  const plansApi = (over: { read?: AccountCountryPort["read"]; sessions?: SessionApplication } = {}) => {
    const read = vi.fn(over.read ?? (async () => "RO"));
    const api = buildApi({
      application: unusedAskApplication(), sessions: over.sessions ?? testSessionApplication([OWNER]),
      billing: { ...billing(), plans: testRegionalPlans, geo, accountCountry: { read } }
    });
    opened.push(api);
    return { api, read };
  };
  const get = (api: ReturnType<typeof buildApi>, headers: Readonly<Record<string, string>> = {},
    url = "/v1/billing/plans", remoteAddress = DE) => api.inject({ method: "GET", url, remoteAddress, headers });
  const seen = (response: Awaited<ReturnType<typeof get>>) => {
    const body = response.json<{ currency: string; place: { country: string | null } }>();
    return [response.statusCode, body.currency, body.place.country];
  };
  /** Sessions whose store is down: every lookup throws. */
  const throwingSessions = (): SessionApplication => ({
    ...testSessionApplication([OWNER]), authenticate: async () => { throw new Error("SESSION_STORE_DOWN"); }
  });

  it("prices a signed-in account for its sign-up country before the connection's", async () => {
    const { api, read } = plansApi({ read: async () => "RO" });
    expect(seen(await get(api, testSessionHeaders(OWNER)))).toEqual([200, "RON", "RO"]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(OWNER.authenticated.ownerRef);
  });

  it("falls back to the connection's country when the account chose none", async () => {
    const { api } = plansApi({ read: async () => null });
    expect(seen(await get(api, testSessionHeaders(OWNER)))).toEqual([200, "EUR", "DE"]);
  });

  it("asks for a country when neither the account nor the connection names one", async () => {
    const { api } = plansApi({ read: async () => null });
    const response = await get(api, testSessionHeaders(OWNER), "/v1/billing/plans", "203.0.113.9");
    expect(seen(response)).toEqual([200, "USD", null]);
    expect(response.json<{ place: { status: string } }>().place.status).toBe("COUNTRY_NEEDED");
  });

  it("answers a visitor with no cookie by the connection, without reading", async () => {
    const { api, read } = plansApi();
    expect(seen(await get(api))).toEqual([200, "EUR", "DE"]);
    expect(read).not.toHaveBeenCalled();
  });

  it("answers a malformed session cookie as a visitor, without reading", async () => {
    const { api, read } = plansApi();
    expect(seen(await get(api, { cookie: "__Host-debateai-session=short" }))).toEqual([200, "EUR", "DE"]);
    expect(read).not.toHaveBeenCalled();
  });

  it("answers a well-formed token no identity has as a visitor, without reading", async () => {
    const { api, read } = plansApi();
    expect(seen(await get(api, testSessionHeaders(testHttpIdentity("stranger"))))).toEqual([200, "EUR", "DE"]);
    expect(read).not.toHaveBeenCalled();
  });

  it("answers as a visitor when the session lookup throws, without reading", async () => {
    const { api, read } = plansApi({ sessions: throwingSessions() });
    expect(seen(await get(api, testSessionHeaders(OWNER)))).toEqual([200, "EUR", "DE"]);
    expect(read).not.toHaveBeenCalled();
  });

  it("answers by the connection when the country read fails", async () => {
    const { api } = plansApi({ read: async () => { throw new Error("down"); } });
    expect(seen(await get(api, testSessionHeaders(OWNER)))).toEqual([200, "EUR", "DE"]);
  });

  it("answers by the connection when the database refuses the read as another account's", async () => {
    const { api } = plansApi({
      read: async () => { throw Object.assign(new Error("REQUEST_OWNER_MISMATCH"), { code: "42501" }); }
    });
    expect(seen(await get(api, testSessionHeaders(OWNER)))).toEqual([200, "EUR", "DE"]);
  });

  it("keeps the country the person chose before the account's, without reading", async () => {
    const { api, read } = plansApi({ read: async () => "RO" });
    expect(seen(await get(api, testSessionHeaders(OWNER), "/v1/billing/plans?country=FR"))).toEqual([200, "EUR", "FR"]);
    expect(read).not.toHaveBeenCalled();
  });

  it("treats a query that does not parse as no choice, so the account's country applies", async () => {
    const { api } = plansApi({ read: async () => "RO" });
    expect(seen(await get(api, testSessionHeaders(OWNER), "/v1/billing/plans?country=zz9"))).toEqual([200, "RON", "RO"]);
  });

  it("uses a postal code with the account's country, as with a chosen one", async () => {
    const { api } = plansApi({ read: async () => "US" });
    const response = await get(api, testSessionHeaders(OWNER), "/v1/billing/plans?postal_code=75201");
    expect(seen(response)).toEqual([200, "USD", "US"]);
    expect(response.json<{ place: { postal_code: string | null } }>().place.postal_code).toBe("75201");
  });

  it("prices by the account's country even over a Tor exit", async () => {
    const { api } = plansApi({ read: async () => "RO" });
    expect(seen(await get(api, testSessionHeaders(OWNER), "/v1/billing/plans", "198.51.100.40"))).toEqual([200, "RON", "RO"]);
  });

  it("says the answer depends on who asks, and never sets a cookie on an answer a browser may keep", async () => {
    const { api } = plansApi();
    const signedIn = await get(api, testSessionHeaders(OWNER));
    expect([signedIn.headers["cache-control"], signedIn.headers.vary]).toEqual(["private, max-age=60", "Cookie"]);
    expect(signedIn.headers["set-cookie"]).toBeUndefined();
    expect((await get(api)).headers.vary).toBe("Cookie");
  });

  it("reads the country inside the account's own request, on the request login", async () => {
    // A pool shaped as main.ts's request pool; it never connects. createPool and accountContextRoute are @debateai/db's.
    const target = createPool("postgres://127.0.0.1:1/unused", { max: 1 });
    const routed = createPool("postgres://127.0.0.1:1/unused", { max: 1, crossAccount: target });
    let route: unknown;
    const { api } = plansApi({ read: async () => { route = accountContextRoute(routed); return "RO"; } });
    await get(api, testSessionHeaders(OWNER));
    expect(route).toEqual({ kind: "own", credential: OWNER.rawSessionToken });
    await Promise.all([routed.end(), target.end()]);
  });

  it("leaves the optional-session routes as they were: a session lookup that throws still fails them", async () => {
    const { api } = plansApi({ sessions: throwingSessions() });
    const status = await api.inject({ method: "GET", url: "/v1/support/status", headers: testSessionHeaders(OWNER) });
    expect(status.statusCode).toBe(500);
    expect(status.json()).toEqual({ error: "INTERNAL_ERROR", message: "INTERNAL_ERROR" });
    // Control: with working sessions the same request reaches the handler, which answers that support is not composed.
    const control = plansApi({}).api;
    const answered = await control.inject({ method: "GET", url: "/v1/support/status", headers: testSessionHeaders(OWNER) });
    expect(answered.statusCode).toBe(503);
    expect(answered.json()).toMatchObject({ error: "SUPPORT_NOT_COMPOSED" });
  });
});
