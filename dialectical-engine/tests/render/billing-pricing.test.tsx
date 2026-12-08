import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { SERVED_REGION_COUNTRIES } from "@debateai/kernel";

const mocks = vi.hoisted(() => ({
  locale: "en",
  session: null as string | null,
  client: vi.fn(),
  getBillingPlans: vi.fn()
}));

vi.mock("@/lib/serverApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  createServerContractClient: (...args: unknown[]) => {
    mocks.client(...args);
    return { getBillingPlans: mocks.getBillingPlans };
  }
}));
vi.mock("next/headers", async () => {
  const { LOCALE_COOKIE } = await import("../../apps/ui/lib/i18n/locales.js");
  return {
    cookies: async () => ({
      get: (name: string) => {
        if (name === LOCALE_COOKIE) return { value: mocks.locale };
        if (name === "__Host-debateai-session" && mocks.session !== null) return { value: mocks.session };
        return undefined;
      }
    }),
    headers: async () => new Headers({ "user-agent": "billing-pricing-test" })
  };
});

import PricingPage from "../../apps/ui/app/pricing/page.js";
import { formatMoney, formatPlanMoney, formatTaxAdded } from "../../apps/ui/lib/billing/format.js";
import billingEnglish from "../../apps/ui/messages/en/billing.json" with { type: "json" };
import billingRomanian from "../../apps/ui/messages/ro/billing.json" with { type: "json" };

const NETS = Object.freeze({
  FREE: { USD: "0.00", EUR: "0.00", RON: "0.00" }, PLUS: { USD: "20.00", EUR: "20.00", RON: "100.00" },
  PRO: { USD: "50.00", EUR: "50.00", RON: "250.00" }, MAX: { USD: "200.00", EUR: "200.00", RON: "1000.00" }
});
const ALLOWANCE = Object.freeze({ FREE: "0.05", PLUS: "1", PRO: "3", MAX: "15" });
type PlanId = keyof typeof NETS;
const PLAN_IDS: readonly PlanId[] = ["FREE", "PLUS", "PRO", "MAX"];
type Place = Readonly<{ country: string | null; postal_code: string | null; status: string }>;
type Tax = Readonly<{ country: string; tax_name: string; tax_rate_bp: number; tax_status: string }>;

/** A plans answer for one place: priced (its tax and totals) or not (no tax, no totals). */
function answer(currency: "USD" | "EUR" | "RON", place: Place, tax: Tax | null, totals?: Readonly<Record<PlanId, string>>) {
  return Object.freeze({
    currency, place, tax,
    plans: PLAN_IDS.map((plan_id) => ({
      plan_id, net_prices: NETS[plan_id], total_price: totals?.[plan_id] ?? null, allowance_vs_plus: ALLOWANCE[plan_id]
    }))
  });
}
/** Terms §12: Texas, by its ZIP code, adds its 6.25 % sales tax to every paid price. */
const TEXAS = answer("USD", { country: "US", postal_code: "75201", status: "PRICED" },
  { country: "US", tax_name: "Sales tax", tax_rate_bp: 625, tax_status: "TAXABLE" },
  { FREE: "0.00", PLUS: "21.25", PRO: "53.13", MAX: "212.50" });
/** A visitor from Germany sees Germany's 19 % in every paid price. */
const GERMANY = answer("EUR", { country: "DE", postal_code: null, status: "PRICED" },
  { country: "DE", tax_name: "MwSt.", tax_rate_bp: 1_900, tax_status: "TAXABLE" },
  { FREE: "0.00", PLUS: "23.80", PRO: "59.50", MAX: "238.00" });
const ROMANIA = answer("RON", { country: "RO", postal_code: null, status: "PRICED" },
  { country: "RO", tax_name: "VAT", tax_rate_bp: 2_100, tax_status: "TAXABLE" },
  { FREE: "0.00", PLUS: "121.00", PRO: "302.50", MAX: "1210.00" });
const SWITZERLAND = answer("USD", { country: "CH", postal_code: null, status: "PRICED" },
  { country: "CH", tax_name: "VAT", tax_rate_bp: 0, tax_status: "NOT_REGISTERED" },
  { FREE: "0.00", PLUS: "20.00", PRO: "50.00", MAX: "200.00" });
const NO_COUNTRY = answer("USD", { country: null, postal_code: null, status: "COUNTRY_NEEDED" }, null);
/** Spec 2026-10-05 §2.16.5: the sentence under the cards (it names no currency). */
const CURRENCY_NOTE = billingEnglish["billing.pricing.currencyNote"];

async function renderPricing(searchParams?: Record<string, string | string[]>): Promise<Document> {
  // Next.js always passes the page its props object (a page whose props may be undefined fails `next build`).
  const page = await PricingPage(searchParams === undefined ? {} : { searchParams: Promise.resolve(searchParams) });
  return new JSDOM(renderToStaticMarkup(page)).window.document;
}
/**
 * The plans as the landing draws them (owner, 4 Dec 2026: the landing's plans on this page too): the paid plan is one
 * slab with three sizes to pick (`.tile[data-plan]`, a radio each), each tile with its price and, under it, our price
 * and the tax apart (`.tTax`); what a size changes (its quota line, how it compares with Free, what the price still
 * needs, its ring figure, its button) is written once per size in `.pv-<id>`; Free is the strip under the slab
 * (`article[data-plan="FREE"]`).
 */
const PAID = ["PLUS", "PRO", "MAX"] as const;
const tile = (document: Document, id: string) => document.querySelector(`.tile[data-plan="${id}"]`);
const paidCards = (document: Document) => PAID.map((id) => tile(document, id)!);
/** What the size changes: its quota line, its work line, its note, its ring figure and its button. */
const detail = (document: Document, id: string) => [...document.querySelectorAll(`.pv-${id.toLowerCase()}`)];
const detailText = (document: Document, id: string) => detail(document, id).map((part) => part.textContent).join(" ");
/** A size's price as the tile sets it: the amount large and the words under it ("$21.25" and "a month"). */
const price = (card: Element | null) => {
  const amount = card?.querySelector(".tAmt")?.textContent;
  return amount === undefined ? null : `${amount} ${card?.querySelector(".tPer")?.textContent ?? ""}`.trim();
};
/** The small line under a size's price in its own tile: our price and the tax apart, or that no tax is added. */
const taxLine = (document: Document, id: string) => tile(document, id)?.querySelector(".tTax") ?? null;
/** What the size picked says under its quota in place of a price: what the price still needs, or that it is closed. */
const sizeNote = (document: Document, id: string) => document.querySelector(`.pv-${id.toLowerCase()}.pNote`)?.textContent ?? "";
const choose = (document: Document, id: string) => document.querySelector<HTMLAnchorElement>(`a.go.pv-${id.toLowerCase()}`);

describe("P18 /pricing", () => {
  beforeEach(() => {
    mocks.locale = "en";
    mocks.session = null;
    mocks.client.mockReset();
    mocks.getBillingPlans.mockReset();
  });

  it("asks for the plans as the signed-in person, so the answer is for their account's country", async () => {
    const token = "s".repeat(43);
    mocks.session = token;
    mocks.getBillingPlans.mockResolvedValue(ROMANIA);
    const document = await renderPricing();
    expect(mocks.client.mock.calls.at(-1)?.[1]).toBe(token);
    expect(price(tile(document, "PLUS"))).toBe(`${formatPlanMoney("en", "100.00", "RON")} ${formatTaxAdded("en", "21.00", "VAT")} a month`);
  });

  it("asks with no session when signed out, and when the cookie is not a session", async () => {
    mocks.getBillingPlans.mockResolvedValue(GERMANY);
    for (const session of [null, "short", `${"s".repeat(43)}x`]) {
      mocks.session = session;
      await renderPricing();
      expect(mocks.client.mock.calls.at(-1)?.[1]).toBeUndefined();
    }
  });

  it("shows the four plans in price order with prices, the debates that fit in a month, and the right next step", async () => {
    mocks.getBillingPlans.mockResolvedValue(TEXAS);
    const document = await renderPricing();
    // The design: the three paid sizes on the slab, in price order, then Free under it.
    const cards = [...document.querySelectorAll("[data-landing-plans] [data-plan]")];
    expect(cards.map((card) => card.getAttribute("data-plan"))).toEqual(["PLUS", "PRO", "MAX", "FREE"]);
    // The sizes are one radio group, named, with the middle one picked when the page arrives.
    const group = document.querySelector('[role="radiogroup"]')!;
    expect(group.getAttribute("aria-label")).toBe(billingEnglish["billing.pricing.paidPlans"]);
    expect([...group.querySelectorAll<HTMLInputElement>('input[type="radio"]')].map((radio) => [radio.value, radio.checked]))
      .toEqual([["plus", false], ["pro", true], ["max", false]]);
    const plus = tile(document, "PLUS")!;
    // The large figure is our price with the place's tax after it in brackets (owner, 7 Dec 2026), and under it,
    // smaller, the total a month the buyer pays with that tax named (Terms §12).
    expect(price(plus)).toBe("$20 (+1.25 Sales tax) a month");
    expect(taxLine(document, "PLUS")?.textContent).toBe("$21.25 in total, Sales tax included");
    expect(price(tile(document, "PRO"))).toBe("$50 (+3.13 Sales tax) a month");
    expect(taxLine(document, "PRO")?.textContent).toBe("$53.13 in total, Sales tax included");
    // A size says about how many debates fit in its month, how that month compares with a Free month (Free is written
    // as 0.05 of Plus, rounded down, so Plus is surely more than 16 times it), and how many fit in one day.
    expect(detailText(document, "PLUS")).toContain("About 12 researched debates a month");
    expect(detailText(document, "PLUS")).toContain("More than 16 times the AI work of a Free month. About 2 on any one day.");
    expect(choose(document, "PLUS")?.getAttribute("href")).toBe("/checkout?plan=PLUS");
    expect(choose(document, "PLUS")?.textContent).toBe("Choose Plus");
    expect(detailText(document, "PRO")).toContain("About 36 researched debates a month");
    expect(detailText(document, "PRO")).toContain("More than 50 times the AI work of a Free month. About 6 on any one day.");
    expect(detailText(document, "MAX")).toContain("About 180 researched debates a month");
    expect(detailText(document, "MAX")).toContain("More than 250 times the AI work of a Free month. About 30 on any one day.");
    expect(document.body.textContent).not.toMatch(/small monthly quota|debaters/u);
    // The landing's quota ring (owner, 2 Dec 2026), here too: each size hands the ring its multiple of Plus, and the
    // ring's middle says it ("15×" over "the Plus quota").
    const slab = document.querySelector<HTMLElement>("[data-pricing-cards]")!;
    expect(["plus", "pro", "max"].map((id) => slab.style.getPropertyValue(`--qr-${id}`))).toEqual(["1", "3", "15"]);
    expect(document.querySelectorAll("[data-quota-ring]")).toHaveLength(1);
    expect(document.querySelector(".qrX .pv-max [aria-hidden]")?.textContent).toBe("15×");
    expect(document.querySelector(".plans")?.getAttribute("data-plan")).toBe("pro");
    const free = document.querySelector('[data-plan="FREE"]')!;
    expect(free.textContent).toContain("About 5 quick debates a month");
    expect(free.textContent).toContain(billingEnglish["billing.pricing.freeFeatures"]);
    expect(document.body.textContent).toContain(billingEnglish["billing.pricing.paidFeatures"]);
    expect(document.body.textContent).toContain(billingEnglish["billing.pricing.countsNote"]);
    expect(free.querySelector("a")?.getAttribute("href")).toBe("/sign-up");
    expect(document.querySelector('a[href="/terms"]')).not.toBeNull();
    expect(document.querySelector('a[href="/privacy"]')).not.toBeNull();
    expect(document.body.textContent).toContain(CURRENCY_NOTE);
  });

  it("sets one question on Free and on a paid plan side by side above the plans, each debate drawn to its size", async () => {
    mocks.getBillingPlans.mockResolvedValue(ROMANIA);
    const document = await renderPricing();
    const comparison = document.querySelector("[data-plan-comparison]")!;
    // Above the plans tray, and its "Choose a size" leads to the tray.
    expect(comparison.compareDocumentPosition(document.querySelector("#pl-plans")!) & 4).toBe(4);
    expect(comparison.querySelector<HTMLAnchorElement>("a.btn.cta")?.getAttribute("href")).toBe("#pl-plans");
    expect(comparison.querySelector<HTMLAnchorElement>("a.btn.out")?.getAttribute("href")).toBe("/sign-up");
    // Two columns, Free and Paid, and a row per thing compared, each named for a screen reader.
    expect([...comparison.querySelectorAll("thead th")].map((head) => head.getAttribute("scope"))).toEqual(["col", "col"]);
    const rows = [...comparison.querySelectorAll("tbody tr")];
    expect(rows.map((row) => row.querySelector("th")?.getAttribute("scope"))).toEqual(Array.from({ length: 7 }, () => "row"));
    const cells = (at: number) => [rows[at]!.querySelector(".pl-cmpFree")!, rows[at]!.querySelector(".pl-cmpPaid")!] as const;
    // One mark per AI call, with the count in words beside them.
    const [freeWork, paidWork] = cells(0);
    expect(freeWork.textContent).toContain("About 45 AI calls");
    expect(freeWork.querySelectorAll(".pl-cmpMarks i")).toHaveLength(45);
    expect(freeWork.querySelector(".pl-cmpMarks")?.getAttribute("aria-label")).toBe("45 marks, one for each AI call");
    expect(paidWork.textContent).toContain("About 200 AI calls");
    expect(paidWork.querySelectorAll(".pl-cmpMarks i")).toHaveLength(200);
    // Only a paid plan checks the web.
    expect(cells(1)[0].textContent).toBe("No. The AIs argue from what they already know.");
    expect(cells(1)[1].textContent).toBe("Yes. 10 to 16 web searches and 25 to 80 pages read. Each quote links to its page.");
    expect(cells(2).map((cell) => cell.textContent)).toEqual(["3, each from a different company", "5+, each from a different company"]);
    // The month: a square per debate, and a paid month against a Free one (Free is written as 0.05 of Plus here).
    const [freeMonth, paidMonth] = cells(6);
    expect(freeMonth.querySelectorAll(".pl-cmpSquares i")).toHaveLength(5);
    expect(freeMonth.textContent).toContain("5 quick debates");
    expect(freeMonth.textContent).toContain("About 220 AI calls in all. Nothing looked up on the web.");
    expect(paidMonth.querySelectorAll(".pl-cmpSquares i")).toHaveLength(12);
    expect(paidMonth.textContent).toContain("12 researched debates, more than 16 times the AI work of a Free month");
    expect(paidMonth.textContent).toContain("On Plus: about 2,400 AI calls, more than 120 web searches and more than 300 pages read for you.");
    // A paid debate's square is drawn three times as wide as a Free one.
    expect((comparison as HTMLElement).style.getPropertyValue("--pl-sq-sides")).toBe("3");
    // Counts only: never an amount of money.
    expect(comparison.textContent).not.toMatch(/[$€]|RON|lei/u);
  });

  it("shows the prices in the currency the place pays in, with the note under the cards (spec 2026-10-05 §2.16.1)", async () => {
    mocks.getBillingPlans.mockResolvedValue(ROMANIA);
    const document = await renderPricing();
    const plus = tile(document, "PLUS")!;
    expect(price(plus)).toBe(`${formatPlanMoney("en", "100.00", "RON")} ${formatTaxAdded("en", "21.00", "VAT")} a month`);
    expect(taxLine(document, "PLUS")?.textContent).toBe(`${formatPlanMoney("en", "121.00", "RON")} in total, VAT included`);
    expect(`${plus.textContent} ${detailText(document, "PLUS")}`).not.toContain("$");
    expect(tile(document, "PRO")?.textContent).toContain(formatPlanMoney("en", "302.50", "RON"));
    expect(document.body.textContent).toContain(CURRENCY_NOTE);
    // The note follows the plans.
    expect(document.querySelector(".plansPanel")?.nextElementSibling?.textContent).toBe(CURRENCY_NOTE);
  });

  it("shows every paid price as our price with the tax after it, and the total with the tax in it under it (Terms §12)", async () => {
    mocks.getBillingPlans.mockResolvedValue(GERMANY);
    const document = await renderPricing();
    const plus = tile(document, "PLUS")!;
    // Our price comes first, in the large figure, and the tax after it in brackets with its name (owner, 7 Dec 2026:
    // "RON 100 (+21 VAT)"), set apart so it is half the price's size and fainter.
    expect(price(plus)).toBe("€20 (+3.80 MwSt.) a month");
    expect(plus.querySelector(".tAmt .tVat")?.textContent?.trim()).toBe("(+3.80 MwSt.)");
    // Under it in the size's own tile, smaller: the price the buyer pays, with the tax named, and not a second time
    // under the quota of the size picked.
    const split = taxLine(document, "PLUS");
    expect(split?.previousElementSibling?.className).toBe("tPer");
    expect(split?.textContent).toBe("€23.80 in total, MwSt. included");
    expect(PAID.map((id) => sizeNote(document, id))).toEqual(["", "", ""]);
    expect(price(tile(document, "PRO"))).toBe("€50 (+9.50 MwSt.) a month");
    expect(taxLine(document, "PRO")?.textContent).toBe("€59.50 in total, MwSt. included");
    expect(price(tile(document, "MAX"))).toBe("€200 (+38 MwSt.) a month");
    expect(taxLine(document, "MAX")?.textContent).toBe("€238 in total, MwSt. included");
    // The three figures share one size, the longest's (landing.css: .tAmt fits --amt-len characters in its tile); the
    // bracketed tax is at half size, so it counts half, with its space.
    const figures: Array<[string, string]> = [["€20", "(+3.80 MwSt.)"], ["€50", "(+9.50 MwSt.)"], ["€200", "(+38 MwSt.)"]];
    expect(document.querySelector<HTMLElement>("[data-pricing-cards]")?.style.getPropertyValue("--amt-len"))
      .toBe(String(Math.max(...figures.map(([amount, vat]) => amount.length + (vat.length + 1) / 2))));
    // The free plan has no tax line at all.
    const free = document.querySelector('[data-plan="FREE"]')!;
    expect(free.textContent).not.toMatch(/MwSt\.|No tax added|\+/u);
    expect(free.querySelector(".tTax")).toBeNull();
    expect(document.body.textContent).toContain(billingEnglish["billing.pricing.faqTaxQuestionIncluded"]);
    expect(document.body.textContent).toContain(billingEnglish["billing.pricing.faqTaxAnswerIncluded"]);
    // The place form (sign-up's region picker) shows the country the cards are priced for, and asks no postal code
    // outside the US and Canada. As served (before scripts run), the plain select is what sends the country.
    expect(document.querySelector("#pricing-region-value")?.textContent).toBe("Germany");
    expect((document.querySelector("#pricing-country") as HTMLSelectElement).value).toBe("DE");
    expect(document.querySelectorAll('[data-pricing-place] [name="country"]')).toHaveLength(1);
    expect(document.querySelector("#pricing-postal-code")).toBeNull();
    expect(document.querySelector("[data-pricing-place]")?.getAttribute("action")).toBe("/pricing");
    // A total that cannot be split (below its net: never one the API sends) is shown alone, and never the price
    // before tax.
    mocks.getBillingPlans.mockResolvedValue(answer("EUR", GERMANY.place, GERMANY.tax,
      { FREE: "0.00", PLUS: "19.00", PRO: "59.50", MAX: "238.00" }));
    const unsplitPage = await renderPricing();
    expect(price(tile(unsplitPage, "PLUS"))).toBe("€19 a month");
    expect(taxLine(unsplitPage, "PLUS")).toBeNull();
    expect(`${tile(unsplitPage, "PLUS")?.textContent} ${detailText(unsplitPage, "PLUS")}`).not.toMatch(/€20|\+/u);
  });

  it("says no tax is added where the place adds none", async () => {
    mocks.getBillingPlans.mockResolvedValue(SWITZERLAND);
    const document = await renderPricing();
    expect(price(tile(document, "PLUS"))).toBe("$20 a month");
    expect(taxLine(document, "PLUS")?.textContent).toBe("No tax added (Switzerland)");
    expect(tile(document, "PLUS")?.querySelector(".tVat")).toBeNull();
    // No tax to show apart.
    expect(detailText(document, "PLUS")).not.toContain("+");
    expect(document.body.textContent).toContain(billingEnglish["billing.pricing.faqTaxAnswerNoTax"]);
    expect(document.body.textContent).not.toContain(billingEnglish["billing.pricing.faqTaxAnswerIncluded"]);
  });

  it("never shows a paid price before tax: it asks for the country, the postal code, or a moment instead", async () => {
    const cases: Array<[unknown, string]> = [
      [NO_COUNTRY, billingEnglish["billing.pricing.chooseCountry"]],
      [answer("USD", { country: "US", postal_code: null, status: "POSTAL_CODE_NEEDED" }, null), billingEnglish["billing.pricing.enterPostalCode"]],
      [answer("USD", { country: "US", postal_code: null, status: "POSTAL_CODE_INVALID" }, null), billingEnglish["billing.checkout.postalCodeInvalid"]],
      [answer("EUR", { country: "DE", postal_code: null, status: "TAX_UNAVAILABLE" }, null), billingEnglish["billing.pricing.unavailable"]],
      // A hand-made answer without the fields (the contract client always parses them in) is no price either.
      [{ currency: "USD", plans: PLAN_IDS.map((plan_id) => ({ plan_id, net_prices: NETS[plan_id], allowance_vs_plus: ALLOWANCE[plan_id] })) },
        billingEnglish["billing.pricing.unavailable"]]
    ];
    for (const [plans, prompt] of cases) {
      mocks.getBillingPlans.mockResolvedValue(plans);
      const document = await renderPricing();
      // The size picked says what the price still needs, in place of any figure (each size says the same).
      expect(PAID.map((id) => sizeNote(document, id)), prompt).toEqual([prompt, prompt, prompt]);
      for (const id of PAID) {
        const card = tile(document, id)!;
        expect(card.querySelector(".tAmt"), prompt).toBeNull();
        // No price and no "a month" beside one: the tile is the size's name alone ("a month" in the size's detail is
        // the count of debates, which is no price).
        expect(card.querySelector(".tPer"), prompt).toBeNull();
        expect(card.querySelector(".tTax"), prompt).toBeNull();
        expect(card.textContent, prompt).not.toMatch(/a month/u);
        expect(`${card.textContent} ${detailText(document, id)}`, prompt).not.toMatch(/\$|€|RON|\+|No tax added/u);
        // The way to each plan stays.
        expect(choose(document, id)?.getAttribute("href")).toBe(`/checkout?plan=${id}`);
      }
      expect(paidCards(document)).toHaveLength(3);
      // Free costs nothing anywhere, so it keeps its price.
      expect(document.querySelector('[data-plan="FREE"]')?.textContent).toContain("0.00 a month");
      expect(document.body.textContent, prompt).toContain(billingEnglish["billing.pricing.faqTaxAnswerChoose"]);
    }
    // Terms §12: no pricing text offers a price before tax.
    const pricing = Object.entries(billingEnglish).filter(([key]) => key.startsWith("billing.pricing.")).map(([, text]) => text);
    expect(pricing.join(" ")).not.toMatch(/plus tax|before tax|\+ tax|where it applies/iu);
  });

  it("asks a US or Canadian visitor for the postal code, and says when it does not fit", async () => {
    mocks.getBillingPlans.mockResolvedValue(answer("USD", { country: "US", postal_code: null, status: "POSTAL_CODE_NEEDED" }, null));
    const needed = await renderPricing();
    const postal = needed.querySelector("#pricing-postal-code") as HTMLInputElement;
    // Not required: a visitor priced for the US who picks another country is not held back by it.
    expect([postal.name, postal.required, postal.getAttribute("aria-invalid")]).toEqual(["postal_code", false, "false"]);
    expect(needed.querySelector('label[for="pricing-postal-code"]')?.textContent).toBe(billingEnglish["billing.checkout.postalCode"]);
    mocks.getBillingPlans.mockResolvedValue(answer("USD", { country: "US", postal_code: null, status: "POSTAL_CODE_INVALID" }, null));
    const invalid = await renderPricing({ country: "US", postal_code: "ABCDE" });
    expect(invalid.querySelector("#pricing-postal-code")?.getAttribute("aria-invalid")).toBe("true");
    expect(invalid.querySelector("#pricing-postal-code-error")?.textContent).toBe(billingEnglish["billing.checkout.postalCodeInvalid"]);
    // The code that did not fit is given back to correct, not cleared.
    expect((invalid.querySelector("#pricing-postal-code") as HTMLInputElement).value).toBe("ABCDE");
    mocks.getBillingPlans.mockResolvedValue(TEXAS);
    expect(((await renderPricing({ country: "US", postal_code: "75201" })).querySelector("#pricing-postal-code") as HTMLInputElement).value)
      .toBe("75201");
  });

  it("asks the plans for the place the visitor chose, and for the connection's when none was chosen", async () => {
    mocks.getBillingPlans.mockResolvedValue(TEXAS);
    await renderPricing({ country: "US", postal_code: "75201" });
    expect(mocks.getBillingPlans).toHaveBeenLastCalledWith({ country: "US", postalCode: "75201" });
    await renderPricing();
    expect(mocks.getBillingPlans).toHaveBeenLastCalledWith({});
    // A repeated or empty parameter is no choice.
    await renderPricing({ country: ["US", "DE"], postal_code: " " });
    expect(mocks.getBillingPlans).toHaveBeenLastCalledWith({});
    // With no place yet, the picker is empty. Without scripts (a Tor exit's country is never known, and Tor often runs
    // without them) the plain select of the countries we serve still lets the visitor choose one and send it.
    mocks.getBillingPlans.mockResolvedValue(NO_COUNTRY);
    const empty = await renderPricing();
    expect(empty.querySelector("#pricing-region-value")?.textContent).toBe(billingEnglish["billing.checkout.country"]);
    expect(empty.querySelector('input[type="hidden"][name="country"]')).toBeNull();
    const select = empty.querySelector("#pricing-country") as HTMLSelectElement;
    expect([select.name, select.required, select.value]).toEqual(["country", true, ""]);
    expect(select.options).toHaveLength(SERVED_REGION_COUNTRIES.length + 1);
    expect([...select.options].map((option) => option.value)).not.toContain("GB");
    expect([...select.options].find((option) => option.value === "RO")?.textContent).toBe("Romania");
    expect((empty.querySelector('[data-pricing-place] button[type="submit"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it("says in its questions where the withdrawal function is, with a link to the Withdraw from contract page", async () => {
    // OUG 34/2014 art. 6(1)(h): where the withdrawal function is, before anyone subscribes.
    mocks.getBillingPlans.mockResolvedValue(GERMANY);
    const document = await renderPricing();
    const faq = document.querySelector(".pricingFaq")!;
    // The questions are folds (the design's k.fold): the question is the fold's button, and this one is open.
    const questions = [...faq.querySelectorAll(".foldH")].map((question) => question.textContent);
    expect(questions.indexOf(billingEnglish["billing.pricing.faqWithdrawQuestion"]))
      .toBe(questions.indexOf(billingEnglish["billing.pricing.faqCancelQuestion"]) + 1);
    expect(billingEnglish["billing.pricing.faqWithdrawQuestion"]).toBe("Can I withdraw after I subscribe?");
    const answer = [...faq.querySelectorAll("p")].find((line) => line.textContent?.startsWith("Yes. Wherever you live"))!;
    expect(answer.textContent).toBe("Yes. Wherever you live, you can withdraw within 14 days of subscribing, without giving a reason:"
      + " in Settings, under Subscription, press “Withdraw from contract here”. You get back the price minus the share of the"
      + " plan's credit you have used.");
    expect(faq.querySelector('a[href="/withdraw"]')?.textContent).toBe("Withdraw from contract");
    expect(answer.closest(".fold")?.querySelector(".foldH")?.getAttribute("aria-expanded")).toBe("true");
  });

  it("never shows a dollar amount of AI credit", async () => {
    mocks.getBillingPlans.mockResolvedValue(TEXAS);
    const text = (await renderPricing()).body.textContent ?? "";
    for (const credit of ["$0.33", "$6.60", "$220.00", "0.05"]) expect(text).not.toContain(credit);
  });

  it("is not found when billing is off, and says so plainly when the plans cannot be read", async () => {
    mocks.getBillingPlans.mockRejectedValue(new ContractHttpError("NOT_FOUND", 404, "Not found"));
    await expect(PricingPage({})).rejects.toThrow("NEXT_NOT_FOUND");
    mocks.getBillingPlans.mockRejectedValue(new ContractHttpError("SERVER_FAILURE", 503, "Unavailable"));
    const document = await renderPricing();
    expect(document.body.textContent).toContain("The plans can't be shown right now. Please try again in a minute.");
    expect(document.querySelector("[data-plan]")).toBeNull();
    expect(document.querySelector("[data-pricing-place]")).toBeNull();
    // No cards, no note about their currency.
    expect(document.body.textContent).not.toContain(CURRENCY_NOTE);
  });

  it("speaks the reader's locale", async () => {
    mocks.getBillingPlans.mockResolvedValue(ROMANIA);
    mocks.locale = "ro";
    const document = await renderPricing();
    expect(document.querySelector("h1")?.textContent).not.toBe("Choose how much you debate");
    expect(document.body.textContent).toContain(billingRomanian["billing.pricing.currencyNote"]);
    // Romanian puts the currency last, and the tax follows our whole price: "100 RON (+21 VAT)".
    expect(price(tile(document, "PLUS"))).toBe(`${formatPlanMoney("ro", "100.00", "RON")} ${formatTaxAdded("ro", "21.00", "VAT")} pe lună`);
    expect(price(tile(document, "PLUS"))?.startsWith("100")).toBe(true);
    expect(taxLine(document, "PLUS")?.textContent).toBe(`${formatPlanMoney("ro", "121.00", "RON")} în total, cu VAT inclus`);
    expect(document.body.textContent).toContain(billingRomanian["billing.pricing.faqTaxAnswerIncluded"]);
    expect(document.querySelector('label[for="pricing-region-trigger"]')?.textContent).toBe(billingRomanian["billing.checkout.country"]);
  });
});

/**
 * Before the checkout: the plans list says (`purchase`) whether the paid plans can be bought from the place and by the
 * account. A place closed for payment shows one sentence under the size picked in place of every paid price, its tax line
 * and the choose buttons; an account not invited to buy keeps the prices and reads the sentence in place of the buttons. Either
 * way no card leads to the checkout, and Free is as before. OPEN, or an answer that says nothing, is today's page.
 */
describe("/pricing says before the checkout when the paid plans cannot be bought", () => {
  beforeEach(() => {
    mocks.locale = "en";
    mocks.session = null;
    mocks.client.mockReset();
    mocks.getBillingPlans.mockReset();
  });
  const KOREA = answer("USD", { country: "KR", postal_code: null, status: "PRICED" },
    { country: "KR", tax_name: "VAT", tax_rate_bp: 0, tax_status: "NOT_REGISTERED" },
    { FREE: "0.00", PLUS: "20.00", PRO: "50.00", MAX: "200.00" });
  const HAWAII = answer("USD", { country: "US", postal_code: "96801", status: "PRICED" },
    { country: "US", tax_name: "Sales tax", tax_rate_bp: 0, tax_status: "NOT_REGISTERED" },
    { FREE: "0.00", PLUS: "20.00", PRO: "50.00", MAX: "200.00" });
  const TENNESSEE = answer("USD", { country: "US", postal_code: "37201", status: "PRICED" },
    { country: "US", tax_name: "Sales tax", tax_rate_bp: 0, tax_status: "NOT_REGISTERED" },
    { FREE: "0.00", PLUS: "20.00", PRO: "50.00", MAX: "200.00" });
  const cards = (document: Document) => document.querySelector("[data-pricing-cards]")!;
  /** Every place on the page that could lead into the checkout. */
  const checkoutLinks = (document: Document) => [...document.querySelectorAll("a[href], form[action]")]
    .map((element) => element.getAttribute("href") ?? element.getAttribute("action") ?? "")
    .filter((target) => target.includes("/checkout"));
  /** The sentences said in place of a price or the buttons: each size's own (the same for all), counted once. */
  const sentences = (document: Document) => [...new Set([...document.querySelectorAll(".pNote")]
    .map((line) => line.textContent ?? "").filter((line) => line !== ""))];
  const expectFreeAsBefore = (document: Document) => {
    const free = document.querySelector('[data-plan="FREE"]')!;
    expect(free.textContent).toContain("0.00 a month");
    expect(free.querySelector("a")?.getAttribute("href")).toBe("/sign-up");
  };

  it("shows OPEN exactly as an answer that says nothing", async () => {
    for (const plans of [GERMANY, TEXAS, NO_COUNTRY]) {
      mocks.getBillingPlans.mockResolvedValue(plans);
      const before = cards(await renderPricing()).outerHTML;
      mocks.getBillingPlans.mockResolvedValue({ ...plans, purchase: "OPEN" });
      expect(cards(await renderPricing()).outerHTML).toBe(before);
    }
  });

  it("a country closed for payment: the sentence names it, in place of every paid price, tax line and button", async () => {
    mocks.getBillingPlans.mockResolvedValue({ ...KOREA, purchase: "COUNTRY_CLOSED" });
    const document = await renderPricing();
    const sentence = "Paid plans aren't available in South Korea yet. You can keep using the Free plan.";
    expect(billingEnglish["billing.pricing.countryClosed"]).toBe("Paid plans aren't available in {country} yet. You can keep using the Free plan.");
    // Said under the size picked, where the tax line and the price would be (each size says the same).
    expect(sentences(document)).toEqual([sentence]);
    expect(PAID.map((id) => sizeNote(document, id))).toEqual([sentence, sentence, sentence]);
    for (const id of PAID) {
      expect(price(tile(document, id)), id).toBeNull();
      expect(tile(document, id)?.classList.contains("bare"), id).toBe(true);
      expect(taxLine(document, id), id).toBeNull();
      expect(choose(document, id), id).toBeNull();
      // The size still says what it holds.
      expect(detailText(document, id), id).toMatch(/researched debates a month/u);
    }
    expect(cards(document).textContent).not.toMatch(/\$20\.00|\$50\.00|\$200\.00|No tax added|Choose/u);
    expect(checkoutLinks(document)).toEqual([]);
    expectFreeAsBefore(document);
    // The country stays in the picker, so the visitor can choose another.
    expect(document.querySelector("#pricing-region-value")?.textContent).toBe("South Korea");
  });

  it("a country closed for payment whose price could not be shown either: still the one sentence that it is closed", async () => {
    mocks.getBillingPlans.mockResolvedValue({
      ...answer("USD", { country: "KR", postal_code: null, status: "TAX_UNAVAILABLE" }, null), purchase: "COUNTRY_CLOSED"
    });
    const document = await renderPricing();
    expect(sentences(document)).toEqual(["Paid plans aren't available in South Korea yet. You can keep using the Free plan."]);
    expect(checkoutLinks(document)).toEqual([]);
  });

  it("a US state closed for payment, or excluded by the Terms: the checkout's own sentence, once, and no way to pay", async () => {
    const cases: Array<[unknown, string]> = [
      [{ ...HAWAII, purchase: "REGION_CLOSED" }, billingEnglish["billing.checkout.regionUnavailable"]],
      [{ ...TENNESSEE, purchase: "REGION_TERMS_EXCLUDED" }, billingEnglish["billing.checkout.regionTermsExcluded"]]
    ];
    for (const [plans, sentence] of cases) {
      mocks.getBillingPlans.mockResolvedValue(plans);
      const document = await renderPricing({ country: "US", postal_code: "96801" });
      expect(sentences(document), sentence).toEqual([sentence]);
      for (const id of PAID) {
        expect(price(tile(document, id)), id).toBeNull();
        expect(taxLine(document, id), id).toBeNull();
      }
      expect(checkoutLinks(document), sentence).toEqual([]);
      expectFreeAsBefore(document);
    }
  });

  it("an account not invited to buy: the prices and tax lines stay, and the sentence stands once where the buttons were", async () => {
    mocks.session = "s".repeat(43);
    mocks.getBillingPlans.mockResolvedValue({ ...GERMANY, purchase: "INVITED_ONLY" });
    const document = await renderPricing();
    expect(price(tile(document, "PLUS"))).toBe("€20 (+3.80 MwSt.) a month");
    expect(price(tile(document, "MAX"))).toBe("€200 (+38 MwSt.) a month");
    expect(taxLine(document, "PLUS")?.textContent).toBe("€23.80 in total, MwSt. included");
    expect(sentences(document)).toEqual([billingEnglish["billing.checkout.invitedBuyersOnly"]]);
    expect(document.querySelector(".pFoot > .pNote")?.textContent).toBe(billingEnglish["billing.checkout.invitedBuyersOnly"]);
    expect(document.querySelector(".pGo")).toBeNull();
    for (const id of PAID) expect(choose(document, id), id).toBeNull();
    expect(checkoutLinks(document)).toEqual([]);
    expectFreeAsBefore(document);
  });

  it("names the closed country in the reader's language", async () => {
    mocks.locale = "ro";
    mocks.getBillingPlans.mockResolvedValue({ ...KOREA, purchase: "COUNTRY_CLOSED" });
    const document = await renderPricing();
    expect(sentences(document)).toEqual([
      billingRomanian["billing.pricing.countryClosed"].replace("{country}", new Intl.DisplayNames(["ro"], { type: "region" }).of("KR")!)
    ]);
  });
});
