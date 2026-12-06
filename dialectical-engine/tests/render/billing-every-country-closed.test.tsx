import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * NETOPIA's check of the public main site, with purchases off (the owner's choice of 24 October 2026): billing ON and
 * every country closed for payment. The website never reads the country policy: billing is on when the plans route
 * answers (P19's billingIsOn()), and the plans route answers whatever the countries, saying of each that it is closed
 * for payment (`purchase: "COUNTRY_CLOSED"`; the integration suite billing-every-country-closed.test.ts proves it).
 * So with billing on and PAYMENT_MARKS_AVAILABLE=visa,mastercard, the pages NETOPIA reads render with their footer, the
 * card marks and the links to pricing, cancel and withdraw, and /pricing shows the plans with the sentence that paid
 * plans are not available in the visitor's country in place of their prices and buttons. The footer facts are the real
 * ones (footerBilling.ts and paymentMarks.ts read the setting); only the API is answered here.
 */
const mocks = vi.hoisted(() => ({ getBillingPlans: vi.fn() }));
vi.mock("next/headers", async () => {
  const { LOCALE_COOKIE } = await import("../../apps/ui/lib/i18n/locales.js");
  return {
    cookies: async () => ({ get: (name: string) => (name === LOCALE_COOKIE ? { value: "en" } : undefined) }),
    headers: async () => new Headers({ "user-agent": "billing-every-country-closed-test" })
  };
});
// P19's one plans read: the plans route answered, so billing is on (what /cancel, /withdraw and the footer ask).
vi.mock("@/lib/billing/serverBilling", () => ({ billingIsOn: async () => true }));
vi.mock("@/lib/serverApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  createServerContractClient: () => ({ getBillingPlans: mocks.getBillingPlans })
}));

import CancelPage from "../../apps/ui/app/cancel/page.js";
import PricingPage from "../../apps/ui/app/pricing/page.js";
import TermsPage from "../../apps/ui/app/terms/page.js";
import WithdrawPage from "../../apps/ui/app/withdraw/page.js";

/**
 * GET /v1/billing/plans as the API answers it with every country closed (the integration suite's answer for a German
 * connection: that stack prices every country in US dollars, with Germany's 19 % in each paid price, Terms §12, and
 * says the country is closed for payment).
 */
const PLANS = Object.freeze({
  currency: "USD" as const,
  purchase: "COUNTRY_CLOSED" as const,
  place: { country: "DE", postal_code: null, status: "PRICED" as const },
  tax: { country: "DE", tax_name: "MwSt.", tax_rate_bp: 1_900, tax_status: "TAXABLE" as const },
  plans: [
    { plan_id: "FREE" as const, net_prices: { USD: "0.00", EUR: "0.00", RON: "0.00" }, total_price: "0.00", allowance_vs_plus: "0.04" },
    { plan_id: "PLUS" as const, net_prices: { USD: "20.00", EUR: "20.00", RON: "100.00" }, total_price: "23.80", allowance_vs_plus: "1" },
    { plan_id: "PRO" as const, net_prices: { USD: "50.00", EUR: "50.00", RON: "250.00" }, total_price: "59.50", allowance_vs_plus: "3" },
    { plan_id: "MAX" as const, net_prices: { USD: "200.00", EUR: "200.00", RON: "1000.00" }, total_price: "238.00", allowance_vs_plus: "15" }
  ]
});
/** The full footer's billing links; owner, 2 Dec 2026: cancel and withdraw are done in Settings, under Subscription. */
const BILLING_LINKS = ["/pricing", "/terms#legal-section-12"];
const page = async (render: () => Promise<JSX.Element>): Promise<Document> =>
  new JSDOM(renderToStaticMarkup(await render())).window.document;

let marksBefore: string | undefined;
beforeAll(() => {
  marksBefore = process.env.PAYMENT_MARKS_AVAILABLE;
  process.env.PAYMENT_MARKS_AVAILABLE = "visa,mastercard";
  mocks.getBillingPlans.mockResolvedValue(PLANS);
});
afterAll(() => {
  if (marksBefore === undefined) delete process.env.PAYMENT_MARKS_AVAILABLE;
  else process.env.PAYMENT_MARKS_AVAILABLE = marksBefore;
});

describe("NETOPIA's check: billing on with every country closed for payment, on the website", () => {
  const PAGES: ReadonlyArray<readonly [string, () => Promise<JSX.Element>]> = [
    ["/pricing", () => PricingPage({})], ["/withdraw", WithdrawPage], ["/cancel", CancelPage], ["/terms", () => TermsPage({})]
  ];

  for (const [path, render] of PAGES) {
    it(`billing on with every country closed: ${path} renders, and its footer shows the Visa and Mastercard marks and the billing links`, async () => {
      const document = await page(render);
      const footer = document.querySelector("footer.siteFooterFull");
      expect(footer, path).not.toBeNull();
      const marks = [...footer!.querySelectorAll('.marks[role="group"] img')];
      expect(marks.map((image) => [image.getAttribute("src"), image.getAttribute("alt")]), path).toEqual([
        ["/payment-marks/visa.svg", "Visa"], ["/payment-marks/mastercard.svg", "Mastercard"]
      ]);
      for (const href of BILLING_LINKS) expect(footer!.querySelector(`a[href="${href}"]`), `${path} ${href}`).not.toBeNull();
    });
  }

  it("billing on with every country closed: /pricing shows the four plans, and says in place of the paid prices and buttons that paid plans aren't available in the visitor's country", async () => {
    const document = await page(() => PricingPage({}));
    // The landing's plans (owner, 4 Dec 2026): the three paid sizes on one slab, each with its own quota line, then Free
    // under it. The country is closed for payment, so the size picked says so where the price would be (each says the same).
    expect([...document.querySelectorAll("[data-landing-plans] [data-plan]")].map((card) => card.getAttribute("data-plan")))
      .toEqual(["PLUS", "PRO", "MAX", "FREE"]);
    expect([...new Set([...document.querySelectorAll(".pNote")].map((line) => line.textContent).filter((line) => line !== ""))])
      .toEqual(["Paid plans aren't available in Germany yet. You can keep using the Free plan."]);
    for (const id of ["plus", "pro", "max"]) {
      expect(document.querySelector(`.tile-${id} .tAmt`), id).toBeNull();
      expect(document.querySelector(`.tile-${id} .tTax`), id).toBeNull();
      expect(document.querySelector(`a.go.pv-${id}`), id).toBeNull();
      // Each size still says how many debates fit in its month.
      expect(document.querySelector(`.pv-${id}.pQ`)?.textContent, id).toMatch(/researched debates a month/u);
    }
    expect(document.querySelector("[data-pricing-cards]")?.textContent).not.toMatch(/\$23\.80|\$59\.50|\$238\.00|MwSt\./u);
    expect(document.querySelector('a[href^="/checkout"]')).toBeNull();
    // Free keeps its price and its way in.
    expect(document.querySelector('[data-plan="FREE"]')?.textContent).toContain("$0.00 a month");
    expect(document.querySelector('[data-plan="FREE"] a')?.getAttribute("href")).toBe("/sign-up");
    expect(document.body.textContent).not.toContain("The plans can't be shown right now.");
    // Where the withdrawal function is, and the page that explains it, also while no country can pay.
    expect(document.querySelector(".pricingFaq")?.textContent).toContain("Can I withdraw after I subscribe?");
    expect(document.querySelector('.pricingFaq a[href="/withdraw"]')?.textContent).toBe("Withdraw from contract");
  });

  it("with NETOPIA_LOGO_ID set, each page NETOPIA reads has NETOPIA's hosted logo once in its footer, in its two versions, and no mark file", async () => {
    const before = process.env.NETOPIA_LOGO_ID;
    // A made-up shop id: the real one is never in the repository.
    process.env.NETOPIA_LOGO_ID = "123456";
    try {
      for (const [path, render] of PAGES) {
        const footer = (await page(render)).querySelector("footer.siteFooterFull")!;
        const images = [...footer.querySelectorAll('.marks[role="group"] img')];
        expect(images.map((image) => [image.getAttribute("src"), image.getAttribute("alt")]), path)
          .toEqual([
            ["https://mny.ro/np-black-0.svg?id=123456", "NETOPIA Payments, Visa, Mastercard"],
            ["https://mny.ro/np-white-0.svg?id=123456", "NETOPIA Payments, Visa, Mastercard"]
          ]);
        expect(footer.querySelectorAll("a.markNetopia"), path).toHaveLength(1);
        expect(footer.querySelector('a.markNetopia[href="https://netopia-payments.com/"]'), path).not.toBeNull();
        expect(footer.querySelector('img[src^="/payment-marks/"]'), path).toBeNull();
      }
    } finally {
      if (before === undefined) delete process.env.NETOPIA_LOGO_ID;
      else process.env.NETOPIA_LOGO_ID = before;
    }
  });

  it("billing on with every country closed: /withdraw and /cancel keep their own content", async () => {
    expect((await page(WithdrawPage)).body.textContent).toContain("within 14 days of subscribing");
    const cancel = await page(CancelPage);
    expect(cancel.querySelector("h1#cancel-title")?.textContent).toBe("Cancel your plan");
    expect(cancel.querySelector("input#cancel-email")).not.toBeNull();
  });
});
