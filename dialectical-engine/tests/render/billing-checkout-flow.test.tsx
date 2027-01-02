// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUCHAREST_SECTORS, ContractHttpError, ROMANIA_COUNTIES } from "@debateai/contract";
import { CheckoutFlow, type CheckoutClient } from "../../apps/ui/components/billing/CheckoutFlow.js";
import { countryChoices } from "../../apps/ui/lib/billing/countries.js";
import { formatMoney } from "../../apps/ui/lib/billing/format.js";
import billingEnglish from "../../apps/ui/messages/en/billing.json" with { type: "json" };
import { holdSessionCookies } from "../support/sessionCookie.js";

// These pages are only shown to a signed-in person: each test starts in a browser that holds a session's cookies.
beforeEach(() => holdSessionCookies().drop);

/**
 * Locked: natively disabled, or aria-disabled — a locked control that stays in the Tab order so a
 * screen reader can reach it and hear why it is locked. Either way it must not act.
 */
const isLocked = (control: HTMLButtonElement | HTMLSelectElement): boolean =>
  control.disabled || control.getAttribute("aria-disabled") === "true";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Every English sentence is read from the catalogue, so N20's rewording changes no expectation here. */
const EN = billingEnglish as Readonly<Record<string, string>>;
const CONSENTS = Object.freeze({
  renewal: { version: "consent-renewal-1", sha256: "a".repeat(64) },
  immediateStart: { version: "consent-immediate-1", sha256: "b".repeat(64) }
});
const PAGE = "https://secure-sandbox.netopia-payments.com/ui/card?p=0123456789ab";
const STARTED = Object.freeze({ redirect_url: PAGE, charge_ref: "0123456789abcdef0123456789abcdef", environment: "sandbox" as const });
/** N18's BillingQuoteResponse, field for field (a connection in Germany, priced for Germany: in EUR, spec §2.16.1). */
function quote(overrides: Record<string, unknown> = {}) {
  return {
    quote_ref: "11111111-1111-4111-8111-111111111111", plan_id: "PLUS", net: "20.00", tax: "3.80", total: "23.80",
    currency: "EUR", tax_name: "MwSt.", tax_rate_bp: 1900, tax_country: "DE", tax_region: null, tax_status: "TAXABLE",
    country: "DE", ip_country: "DE", country_confirm_needed: false, address_required: false,
    renews_on: "2026-10-29T10:00:00.000Z", withdrawal_days: 14, expires_at: "2026-09-29T10:30:00.000Z", ...overrides
  };
}

let container: HTMLDivElement;
let root: Root;
let client: { [K in keyof CheckoutClient]: ReturnType<typeof vi.fn> };
let goToPayment: ReturnType<typeof vi.fn>;
beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  client = { createBillingQuote: vi.fn(), startBillingCheckout: vi.fn(), getBillingCharge: vi.fn() };
  goToPayment = vi.fn();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function settle(): Promise<void> {
  for (let hop = 0; hop < 6; hop += 1) await act(async () => { await Promise.resolve(); });
}
async function render(navigate?: (href: string) => void): Promise<void> {
  await act(async () => {
    root.render(<CheckoutFlow planId="PLUS" locale="en" catalog={billingEnglish} consents={CONSENTS} countries={countryChoices("en")}
      client={client as unknown as CheckoutClient} navigate={navigate} goToPayment={goToPayment} />);
  });
  await settle();
}
async function remount(navigate?: (href: string) => void): Promise<void> {
  act(() => root.unmount());
  root = createRoot(container);
  await render(navigate);
}
const text = (): string => container.textContent ?? "";
/**
 * The order as the design sets it (45-plans.js coOrder), part by part: the plan and our price, the tax with its name,
 * rate and country and its amount, the renewal, and the total a month.
 */
const order = (): string[] => {
  const section = container.querySelector("#checkout-total");
  if (section === null) return [];
  return [...section.querySelectorAll(".co-line > dt, .co-line > dd, .co-renew, .co-amt")]
    .map((part) => part.classList.contains("co-amt") ? [...part.children].map((piece) => piece.textContent).join(" ") : part.textContent ?? "");
};
/** A sentence the page shows as a statement card's title and its line (the design's two parts), each its own key. */
const PARTS: Readonly<Record<string, readonly [string, string]>> = {
  "billing.checkout.formUnavailable": ["billing.checkout.formUnavailableTitle", "billing.checkout.formUnavailableText"],
  "billing.checkout.failed": ["billing.checkout.failedTitle", "billing.checkout.failedText"]
};
const shows = (key: string, note = key): void => {
  const parts = PARTS[key];
  // The two parts are the whole sentence, word for word.
  if (parts !== undefined) expect(`${EN[parts[0]]} ${EN[parts[1]]}`).toBe(EN[key]);
  for (const part of parts ?? [key]) expect(text(), note).toContain(EN[part]);
};
const input = (id: string): HTMLInputElement => container.querySelector<HTMLInputElement>(`input#${id}`)!;
const select = (id: string): HTMLSelectElement => container.querySelector<HTMLSelectElement>(`select#${id}`)!;
const button = (key: string): HTMLButtonElement | undefined =>
  [...container.querySelectorAll("button")].find((candidate) => candidate.textContent === EN[key]);
const checkbox = (index: number): HTMLInputElement => container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[index]!;
async function click(element: HTMLElement): Promise<void> {
  await act(async () => { element.click(); });
  await settle();
}
async function fill(element: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function choose(element: HTMLSelectElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
/** The billing block NETOPIA needs, for a German buyer (no region asked). */
async function fillDetails(): Promise<void> {
  await fill(input("checkout-firstName"), " Anna ");
  await fill(input("checkout-lastName"), "Schmidt");
  await fill(input("checkout-phone"), "+49 151 1234 5678");
  await fill(input("checkout-street"), "Invalidenstrasse 1");
  await fill(input("checkout-city"), "Berlin");
  await fill(input("checkout-postalCode"), "10115");
}
async function consentAndContinue(): Promise<void> {
  await click(checkbox(0));
  await click(checkbox(1));
  await click(button("billing.checkout.continueToCard")!);
}

describe("N19 CheckoutFlow on NETOPIA's page", () => {
  it("shows the billing block at once, prices it, takes both consents with the total, and leaves for NETOPIA's page", async () => {
    client.createBillingQuote.mockResolvedValueOnce(quote({ address_required: true })).mockResolvedValueOnce(quote());
    client.startBillingCheckout.mockResolvedValue(STARTED);
    await render();
    expect(client.createBillingQuote).toHaveBeenCalledWith({ plan_id: "PLUS" });
    expect(select("checkout-country").value).toBe("DE");
    expect(text()).toContain(EN["billing.checkout.billingNote"]);
    // The phone field offers the connection country's calling code.
    expect(input("checkout-phone").value).toBe("+49 ");
    expect(isLocked(button("billing.checkout.continueToCard")!)).toBe(true);
    expect(isLocked(button("billing.checkout.showPrice")!)).toBe(true);
    await fillDetails();
    expect(isLocked(button("billing.checkout.showPrice")!)).toBe(false);
    await click(button("billing.checkout.showPrice")!);
    expect(client.createBillingQuote).toHaveBeenLastCalledWith({
      plan_id: "PLUS", country: "DE", first_name: "Anna", last_name: "Schmidt", phone: "+49 151 1234 5678",
      street: "Invalidenstrasse 1", city: "Berlin", postal_code: "10115"
    });
    // CF1 (ui-1, tests-2): a German quote is in EUR, so every amount the buyer agrees to is in EUR (spec §2.16.5).
    const eur = (decimal: string): string => formatMoney("en", decimal, "EUR");
    expect(eur("23.80")).toBe("€23.80");
    expect(order()).toEqual(["Plus", eur("20.00"), "MwSt. (19%, Germany)", eur("3.80"),
      "Renews on the 29th of each month until you cancel.", `${eur("23.80")} per month`]);
    // Spec §2.18: the card-saving agreement names the monthly total (live once N20 adds {total} to the sentence).
    expect(text()).toContain(EN["billing.consent.renewal"]!.replace("{total}", eur("23.80")));
    expect(text()).not.toContain("$");
    expect(text()).toContain(EN["billing.checkout.cardNote"]);
    const next = button("billing.checkout.continueToCard")!;
    await click(checkbox(0));
    expect(isLocked(next)).toBe(true);
    await click(checkbox(1));
    expect(isLocked(next)).toBe(false);
    await click(next);
    expect(client.startBillingCheckout).toHaveBeenCalledWith({
      quote_ref: "11111111-1111-4111-8111-111111111111", locale: "en",
      consents: { renewal_terms: CONSENTS.renewal, immediate_start: CONSENTS.immediateStart }
    });
    // Spec §2.6.2 step 7: a top-level navigation to the page the server answered; no frame, no script of NETOPIA's.
    expect(goToPayment.mock.calls).toEqual([[PAGE]]);
    expect(container.querySelectorAll("iframe, script")).toHaveLength(0);
  });

  it("says before the payment where the withdrawal function is, and links to /withdraw for the steps and the model form", async () => {
    // OUG 34/2014 art. 6(1)(h): the pre-contract information names the withdrawal function and where it is.
    client.createBillingQuote.mockResolvedValueOnce(quote({ address_required: true })).mockResolvedValueOnce(quote());
    await render();
    await fillDetails();
    await click(button("billing.checkout.showPrice")!);
    const note = container.querySelector<HTMLElement>("[data-withdrawal-where]")!;
    expect(note.textContent).toBe("You can withdraw within 14 days of subscribing, without giving a reason: in Settings, under"
      + " Subscription, press “Withdraw from contract here”, then “Confirm withdrawal”. How to withdraw, and the model withdrawal form");
    const link = note.querySelector<HTMLAnchorElement>('a[href="/withdraw"]')!;
    expect(link.textContent).toBe("How to withdraw, and the model withdrawal form");
    // A new tab, so the checkout and its ticked boxes stay as they are.
    expect([link.getAttribute("target"), link.getAttribute("rel")]).toEqual(["_blank", "noopener"]);
    // After the immediate-start box, before the Payment heading.
    const immediate = container.querySelector("#checkout-immediate")!.closest("label")!;
    const payment = [...container.querySelectorAll("h2")].find((heading) => heading.textContent === EN["billing.checkout.cardTitle"])!;
    expect(immediate.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note.compareDocumentPosition(payment) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The sealed consent sentences are untouched: the note is a paragraph of its own.
    expect(immediate.textContent).toBe(EN["billing.consent.immediateStart"]);
    // A quote with no withdrawal right says nothing about one.
    client.createBillingQuote.mockReset();
    client.createBillingQuote.mockResolvedValueOnce(quote({ address_required: true }))
      .mockResolvedValueOnce(quote({ withdrawal_days: null }));
    await remount();
    await fillDetails();
    await click(button("billing.checkout.showPrice")!);
    expect(text()).toContain(EN["billing.checkout.cardNote"]);
    expect(container.querySelector("[data-withdrawal-where]")).toBeNull();
  });

  it("asks Romania for the county from SmartBill's list and, in Bucharest, a sector as the city (R-15, P2-M15)", async () => {
    client.createBillingQuote.mockResolvedValue(quote({ country: "RO", ip_country: "RO", tax_country: "RO", address_required: true }));
    await render();
    expect(input("checkout-phone").value).toBe("+40 ");
    const county = select("checkout-region");
    expect([...county.options].map((option) => option.value)).toEqual(["", ...ROMANIA_COUNTIES]);
    await fill(input("checkout-firstName"), "Ana");
    await fill(input("checkout-lastName"), "Pop");
    await fill(input("checkout-phone"), "+40 712 345 678");
    await fill(input("checkout-street"), "Strada Lipscani 1");
    await fill(input("checkout-postalCode"), "030031");
    await choose(county, "Bucuresti");
    const sector = select("checkout-city");
    expect([...sector.options].map((option) => option.value)).toEqual(["", ...BUCHAREST_SECTORS]);
    expect(isLocked(button("billing.checkout.showPrice")!)).toBe(true);
    await choose(sector, "Sector 3");
    await click(button("billing.checkout.showPrice")!);
    expect(client.createBillingQuote).toHaveBeenLastCalledWith(expect.objectContaining({
      country: "RO", region: "Bucuresti", city: "Sector 3", postal_code: "030031", first_name: "Ana"
    }));
    // Moving the county away from Bucharest clears the sector, so "Sector 3" never names a city elsewhere.
    await choose(select("checkout-region"), "Ilfov");
    expect(input("checkout-city").value).toBe("");
  });

  it("CF1 (ui-1, tests-2): a Romanian quote shows its total, its tax and the agreement in RON, never in dollars", async () => {
    const romanian = { country: "RO", ip_country: "RO", tax_country: "RO", tax_name: "TVA", tax_rate_bp: 2100 };
    client.createBillingQuote.mockResolvedValueOnce(quote({ ...romanian, address_required: true }))
      .mockResolvedValueOnce(quote({ ...romanian, net: "100.00", tax: "21.00", total: "121.00", currency: "RON" }));
    await render();
    await fill(input("checkout-firstName"), "Ana");
    await fill(input("checkout-lastName"), "Pop");
    await fill(input("checkout-phone"), "+40 712 345 678");
    await fill(input("checkout-street"), "Strada Lipscani 1");
    await fill(input("checkout-postalCode"), "030031");
    await choose(select("checkout-region"), "Bucuresti");
    await choose(select("checkout-city"), "Sector 3");
    await click(button("billing.checkout.showPrice")!);
    const ron = (decimal: string): string => formatMoney("en", decimal, "RON");
    expect(ron("121.00")).toMatch(/RON/u);
    // The total line, its tax label and the card-saving agreement each name RON.
    expect(order()).toEqual(["Plus", ron("100.00"), "TVA (21%, Romania)", ron("21.00"),
      "Renews on the 29th of each month until you cancel.", `${ron("121.00")} per month`]);
    expect(text()).toContain(EN["billing.consent.renewal"]!.replace("{total}", ron("121.00")));
    expect(text()).not.toContain("$");
  });

  it("asks the US and Canada for the state, and lets Ireland go without a postal code", async () => {
    client.createBillingQuote.mockResolvedValue(quote({ address_required: true }));
    await render();
    await fillDetails();
    await choose(select("checkout-country"), "US");
    expect(input("checkout-phone").value).toBe("+49 151 1234 5678");
    expect(isLocked(button("billing.checkout.showPrice")!)).toBe(true);
    await fill(input("checkout-region"), "NY");
    expect(isLocked(button("billing.checkout.showPrice")!)).toBe(false);
    await choose(select("checkout-country"), "IE");
    expect(container.querySelector("#checkout-region")).toBeNull();
    await fill(input("checkout-postalCode"), "");
    expect(container.querySelector("label[for='checkout-postalCode']")?.textContent).toBe(EN["billing.checkout.postalCodeOptional"]);
    expect(isLocked(button("billing.checkout.showPrice")!)).toBe(false);
    await click(button("billing.checkout.showPrice")!);
    expect(client.createBillingQuote.mock.calls.at(-1)![0]).not.toHaveProperty("postal_code");
  });

  it("asks G3 when the person picks a country other than the connection's", async () => {
    client.createBillingQuote
      .mockResolvedValueOnce(quote({ country: "IT", ip_country: "IT", tax_name: "IVA", tax_rate_bp: 2200, tax_country: "IT" }))
      .mockResolvedValueOnce(quote({ ip_country: "IT", country_confirm_needed: true }));
    client.startBillingCheckout.mockResolvedValue(STARTED);
    await render();
    await choose(select("checkout-country"), "DE");
    await fillDetails();
    await click(button("billing.checkout.showPrice")!);
    expect(text()).toContain("Your connection looks like it's from Italy. Do you live in Germany?");
    await click(checkbox(0));
    await click(checkbox(1));
    expect(isLocked(button("billing.checkout.continueToCard")!)).toBe(true);
    await click(button("billing.checkout.confirmCountryYes")!);
    await click(button("billing.checkout.continueToCard")!);
    expect(client.startBillingCheckout).toHaveBeenCalledWith(expect.objectContaining({ country_confirmed: true }));
  });

  it("keeps Subscribe and pay focusable while locked, says why, and takes focus to what is missing (a11y 2026-10-17)", async () => {
    client.createBillingQuote.mockResolvedValue(quote());
    await render();
    await fillDetails();
    await click(button("billing.checkout.showPrice")!);
    const next = button("billing.checkout.continueToCard")!;
    expect(next.disabled).toBe(false);
    expect(next.getAttribute("aria-disabled")).toBe("true");
    const reason = (): string | null | undefined =>
      next.hasAttribute("aria-describedby") ? container.querySelector(`#${next.getAttribute("aria-describedby")}`)?.textContent : null;
    expect(reason()).toBe(EN["billing.checkout.consentsRequired"]);
    await click(next);
    expect(document.activeElement).toBe(checkbox(0));
    await click(checkbox(0));
    await click(next);
    expect(document.activeElement).toBe(checkbox(1));
    expect(client.startBillingCheckout).not.toHaveBeenCalled();
    await click(checkbox(1));
    expect(isLocked(next)).toBe(false);
    expect(reason()).toBeNull();
  });

  it("keeps the price disabled while the phone holds only its calling code", async () => {
    client.createBillingQuote.mockResolvedValue(quote({ address_required: true }));
    await render();
    await fill(input("checkout-firstName"), "Anna");
    await fill(input("checkout-lastName"), "Schmidt");
    await fill(input("checkout-street"), "Invalidenstrasse 1");
    await fill(input("checkout-city"), "Berlin");
    await fill(input("checkout-postalCode"), "10115");
    // The quote's schema refuses "+49" before any request leaves, so the page never asks with it.
    expect(input("checkout-phone").value).toBe("+49 ");
    expect(isLocked(button("billing.checkout.showPrice")!)).toBe(true);
    await fill(input("checkout-phone"), "+49 151 1234 5678");
    expect(isLocked(button("billing.checkout.showPrice")!)).toBe(false);
  });

  it("takes the price away after any edit, so the next price carries the corrected details", async () => {
    client.createBillingQuote.mockResolvedValue(quote());
    await render();
    await fillDetails();
    const priced = async (): Promise<void> => {
      await click(button("billing.checkout.showPrice")!);
      expect(button("billing.checkout.continueToCard")).toBeDefined();
    };
    await priced();
    await fill(input("checkout-street"), "Unter den Linden 5");
    expect(button("billing.checkout.continueToCard")).toBeUndefined();
    await click(button("billing.checkout.showPrice")!);
    expect(client.createBillingQuote).toHaveBeenLastCalledWith(expect.objectContaining({ street: "Unter den Linden 5" }));
    expect(button("billing.checkout.continueToCard")).toBeDefined();
    await fill(input("checkout-city"), "Potsdam");
    expect(button("billing.checkout.continueToCard")).toBeUndefined();
    await click(button("billing.checkout.showPrice")!);
    expect(client.createBillingQuote).toHaveBeenLastCalledWith(expect.objectContaining({ city: "Potsdam" }));
    await click(button("billing.checkout.companyToggle")!);
    expect(button("billing.checkout.continueToCard")).toBeUndefined();
    await fill(input("checkout-company-name"), "Acme GmbH");
    await fill(input("checkout-company-vat"), "DE123456789");
    await fill(input("checkout-company-address"), "1 Hauptstraße, Berlin");
    await priced();
    await fill(input("checkout-company-name"), "Acme Berlin GmbH");
    expect(button("billing.checkout.continueToCard")).toBeUndefined();
    await click(button("billing.checkout.showPrice")!);
    expect(client.createBillingQuote).toHaveBeenLastCalledWith(expect.objectContaining({
      street: "Unter den Linden 5", city: "Potsdam",
      company: { name: "Acme Berlin GmbH", vat_id: "DE123456789", address: "1 Hauptstraße, Berlin" }
    }));
    expect(button("billing.checkout.continueToCard")).toBeDefined();
  });

  it("drops a price that answers after an edit made while it was asked", async () => {
    let answer: (value: ReturnType<typeof quote>) => void = () => undefined;
    client.createBillingQuote.mockResolvedValueOnce(quote())
      .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await render();
    await fillDetails();
    await click(button("billing.checkout.showPrice")!);
    await fill(input("checkout-street"), "Unter den Linden 5");
    await act(async () => { answer(quote()); });
    await settle();
    expect(button("billing.checkout.continueToCard")).toBeUndefined();
    expect(isLocked(button("billing.checkout.showPrice")!)).toBe(false);
  });

  it("refuses to price a half-filled company block", async () => {
    client.createBillingQuote.mockResolvedValue(quote());
    await render();
    await fillDetails();
    await click(button("billing.checkout.companyToggle")!);
    await fill(input("checkout-company-name"), "Acme GmbH");
    expect(isLocked(button("billing.checkout.showPrice")!)).toBe(true);
    expect(text()).toContain(EN["billing.checkout.companyIncomplete"]);
    await fill(input("checkout-company-vat"), "DE123456789");
    await fill(input("checkout-company-address"), "1 Hauptstraße, Berlin");
    await click(button("billing.checkout.showPrice")!);
    expect(client.createBillingQuote).toHaveBeenLastCalledWith(expect.objectContaining({
      company: { name: "Acme GmbH", vat_id: "DE123456789", address: "1 Hauptstraße, Berlin" }
    }));
  });

  it("words every refusal plainly and never leaves for a page it did not get", async () => {
    client.createBillingQuote.mockResolvedValue(quote());
    for (const [code, status, key] of [
      ["PAYMENT_PROVIDER_UNAVAILABLE", 503, "billing.checkout.formUnavailable"],
      ["BILLING_ADDRESS_REQUIRED", 422, "billing.checkout.detailsRequired"],
      ["QUOTE_EXPIRED", 409, "billing.checkout.quoteExpired"],
      ["LEGAL_DOCUMENT_STALE", 409, "billing.checkout.pageOutdated"],
      ["COUNTRY_CONFIRMATION_REQUIRED", 422, "billing.checkout.confirmCountryRequired"],
      ["ACCOUNT_ERASURE_PENDING", 409, "billing.checkout.erasurePending"],
      ["ADMISSION_RATE_LIMITED", 429, "billing.checkout.rateLimited"],
      ["AGE_CHECK_UNAVAILABLE", 503, "billing.checkout.genericError"],
      // The preview's buyer rule could not read the Owner's list of approved buyers: refused before anything was written.
      ["PREVIEW_BUYERS_UNAVAILABLE", 503, "billing.checkout.genericError"],
      // Payment region blocks (2026-10-20): checkout start re-checks the full address.
      ["REGION_PAYMENT_UNAVAILABLE", 403, "billing.checkout.regionUnavailable"],
      ["REGION_TERMS_EXCLUDED", 403, "billing.checkout.regionTermsExcluded"],
      ["BILLING_POSTCODE_INVALID", 422, "billing.checkout.postalCodeInvalid"]
    ] as const) {
      client.startBillingCheckout.mockRejectedValueOnce(new ContractHttpError("SERVER_FAILURE", status, "x", code));
      await remount();
      await consentAndContinue();
      shows(key, code);
    }
    client.createBillingQuote.mockRejectedValueOnce(new ContractHttpError("UNPROCESSABLE", 422, "x", "BILLING_PHONE_INVALID"));
    await remount();
    expect(text()).toContain(EN["billing.checkout.phoneInvalid"]);
    // The quote refuses a closed region, or a postal code that does not fit its country, before any price.
    for (const [code, status, key] of [
      ["REGION_PAYMENT_UNAVAILABLE", 403, "billing.checkout.regionUnavailable"],
      ["REGION_TERMS_EXCLUDED", 403, "billing.checkout.regionTermsExcluded"],
      ["BILLING_POSTCODE_INVALID", 422, "billing.checkout.postalCodeInvalid"]
    ] as const) {
      client.createBillingQuote.mockRejectedValueOnce(new ContractHttpError(status === 403 ? "FORBIDDEN" : "UNPROCESSABLE", status, "x", code));
      await remount();
      expect(text(), code).toContain(EN[key]);
    }
    expect(goToPayment).not.toHaveBeenCalled();
  });

  // The preview's buyer rule: the price request is open to every signed-in account, so an account not invited to buy
  // reads the whole order page, and only the last button answers 403 PREVIEW_TEAM_ONLY, with nothing charged.
  it("an account not invited to buy sees the whole order page with its price, and the invited-accounts sentence only after the last button", async () => {
    const SENTENCE = "Buying a plan is open only to invited accounts for now. You can keep using the Free plan.";
    client.createBillingQuote.mockResolvedValue(quote());
    client.startBillingCheckout.mockRejectedValueOnce(new ContractHttpError("FORBIDDEN", 403, "x", "PREVIEW_TEAM_ONLY"));
    await render();
    const eur = (decimal: string): string => formatMoney("en", decimal, "EUR");
    expect(order()).toEqual(["Plus", eur("20.00"), "MwSt. (19%, Germany)", eur("3.80"),
      "Renews on the 29th of each month until you cancel.", `${eur("23.80")} per month`]);
    expect(text()).toContain(EN["billing.consent.renewal"]!.replace("{total}", eur("23.80")));
    expect(text()).not.toContain(SENTENCE);
    await consentAndContinue();
    expect(client.startBillingCheckout).toHaveBeenCalledTimes(1);
    const alert = [...container.querySelectorAll('[role="alert"]')].map((node) => node.textContent);
    expect(alert).toContain(SENTENCE);
    expect(text()).not.toContain(EN["billing.checkout.genericError"]);
    expect(goToPayment).not.toHaveBeenCalled();
  });

  // NETOPIA's check of the public main site (the owner's choice of 24 October 2026): billing on, every country closed,
  // so every quote answers 403 COUNTRY_PAYMENT_UNAVAILABLE (tests/integration/billing-every-country-closed.test.ts).
  it("billing on with every country closed: the checkout shows the country sentence when the quote answers COUNTRY_PAYMENT_UNAVAILABLE, and never reaches a payment page", async () => {
    client.createBillingQuote.mockRejectedValue(new ContractHttpError("FORBIDDEN", 403, "x", "COUNTRY_PAYMENT_UNAVAILABLE"));
    const SENTENCE = "Paid plans aren't available in your country yet. You can keep using the Free plan.";
    expect(EN["billing.checkout.countryUnavailable"]).toBe(SENTENCE);
    await render();
    // The connection's first quote (no country sent) is refused at once.
    expect(client.createBillingQuote).toHaveBeenCalledWith({ plan_id: "PLUS" });
    expect(text()).toContain(SENTENCE);
    expect(text()).not.toContain(EN["billing.checkout.genericError"]);
    // The person's own country and details are refused alike, with the same sentence and no price.
    await choose(select("checkout-country"), "DE");
    await fillDetails();
    await click(button("billing.checkout.showPrice")!);
    expect(client.createBillingQuote).toHaveBeenCalledTimes(2);
    expect(text()).toContain(SENTENCE);
    const continueButton = button("billing.checkout.continueToCard");
    expect(continueButton === undefined || isLocked(continueButton)).toBe(true);
    expect(client.startBillingCheckout).not.toHaveBeenCalled();
    expect(goToPayment).not.toHaveBeenCalled();
  });

  // N19b (A3 (a)): a failed start leaves a FAILED charge holding the quote's one use, so the next try needs a new price.
  for (const [code, status, key] of [
    ["PAYMENT_PROVIDER_UNAVAILABLE", 503, "billing.checkout.formUnavailable"],
    ["BILLING_ADDRESS_REQUIRED", 422, "billing.checkout.detailsRequired"]
  ] as const) {
    it(`a failed start (${status} ${code}) asks for a fresh price and never resends the used one`, async () => {
      const used = "22222222-2222-4222-8222-222222222222";
      const fresh = "33333333-3333-4333-8333-333333333333";
      client.createBillingQuote.mockResolvedValueOnce(quote())
        .mockResolvedValueOnce(quote({ quote_ref: used })).mockResolvedValueOnce(quote({ quote_ref: fresh }));
      client.startBillingCheckout.mockRejectedValueOnce(new ContractHttpError("SERVER_FAILURE", status, "x", code))
        .mockResolvedValueOnce(STARTED);
      await render();
      await fillDetails();
      await click(button("billing.checkout.showPrice")!);
      await consentAndContinue();
      expect(client.startBillingCheckout).toHaveBeenLastCalledWith(expect.objectContaining({ quote_ref: used }));
      shows(key);
      // The used price is gone: nothing to continue with until the price is asked again.
      expect(button("billing.checkout.continueToCard")).toBeUndefined();
      expect(isLocked(button("billing.checkout.showPrice")!)).toBe(false);
      const asked = client.createBillingQuote.mock.calls.length;
      await click(button("billing.checkout.showPrice")!);
      expect(client.createBillingQuote).toHaveBeenCalledTimes(asked + 1);
      // The fresh price is accepted afresh: both confirmations start unticked.
      expect(checkbox(0).checked).toBe(false);
      expect(checkbox(1).checked).toBe(false);
      expect(isLocked(button("billing.checkout.continueToCard")!)).toBe(true);
      await consentAndContinue();
      expect(client.startBillingCheckout).toHaveBeenCalledTimes(2);
      expect(client.startBillingCheckout).toHaveBeenLastCalledWith(expect.objectContaining({ quote_ref: fresh }));
      expect(client.startBillingCheckout.mock.calls.filter(([body]) => body.quote_ref === used)).toHaveLength(1);
      expect(goToPayment.mock.calls).toEqual([[PAGE]]);
    });
  }

  it("links the updated-Terms sentence to the accept screen, and sends the age gate and a lost session where they belong", async () => {
    client.createBillingQuote.mockResolvedValue(quote());
    client.startBillingCheckout.mockRejectedValueOnce(new ContractHttpError("FORBIDDEN", 403, "x", "LEGAL_REACCEPTANCE_REQUIRED"));
    await render();
    await consentAndContinue();
    const link = [...container.querySelectorAll("a")].find((candidate) => candidate.textContent === EN["billing.checkout.reacceptRequired"]);
    expect(link?.getAttribute("href")).toBe("/");
    const navigate = vi.fn();
    client.startBillingCheckout.mockRejectedValueOnce(new ContractHttpError("FORBIDDEN", 403, "x", "AGE_CONFIRMATION_REQUIRED"));
    await remount(navigate);
    await consentAndContinue();
    client.startBillingCheckout.mockRejectedValueOnce(new ContractHttpError("SESSION_REQUIRED", 401, "Session required"));
    await remount(navigate);
    await consentAndContinue();
    expect(navigate.mock.calls).toEqual([["/?next=%2Fcheckout%3Fplan%3DPLUS"], ["/login?next=%2Fcheckout%3Fplan%3DPLUS"]]);
    expect(goToPayment).not.toHaveBeenCalled();
  });

  it("waits on the open checkout's charge when the server says its payment is on its way, and offers Try again after a decline", async () => {
    client.createBillingQuote.mockResolvedValue(quote());
    client.startBillingCheckout.mockResolvedValue({ state: "PENDING", charge_ref: STARTED.charge_ref });
    client.getBillingCharge.mockResolvedValue({ state: "NEEDS_ACTION", reason_code: "PAYMENT_DECLINED", kind: "INITIAL" });
    await render();
    await consentAndContinue();
    expect(goToPayment).not.toHaveBeenCalled();
    expect(client.getBillingCharge).toHaveBeenCalledWith(STARTED.charge_ref);
    shows("billing.checkout.failed");
    await click(button("billing.checkout.tryAgain")!);
    expect(client.createBillingQuote).toHaveBeenCalledTimes(2);
  });

  it("after two minutes of waiting says not to pay again and leads to Settings", async () => {
    vi.useFakeTimers();
    try {
      client.createBillingQuote.mockResolvedValue(quote());
      client.startBillingCheckout.mockResolvedValue({ state: "PENDING", charge_ref: STARTED.charge_ref });
      client.getBillingCharge.mockResolvedValue({ state: "PENDING", reason_code: null, kind: "INITIAL" });
      await render();
      await consentAndContinue();
      await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
      expect(text()).toContain(EN["billing.checkout.doNotPayAgain"]);
      expect(button("billing.checkout.tryAgain")).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("N25b the payment marks under Continue (spec §2.18)", () => {
  const marksImages = (): string[][] => [...container.querySelectorAll('[role="group"] img')]
    .map((image) => [image.getAttribute("src") ?? "", image.getAttribute("alt") ?? ""]);
  async function renderWithMarks(
    paymentMarks?: Readonly<{ netopia: boolean; visa: boolean; mastercard: boolean }>, netopiaLogo?: string | null
  ): Promise<void> {
    await act(async () => {
      root.render(<CheckoutFlow planId="PLUS" locale="en" catalog={billingEnglish} consents={CONSENTS} countries={countryChoices("en")}
        client={client as unknown as CheckoutClient} goToPayment={goToPayment} paymentMarks={paymentMarks} netopiaLogo={netopiaLogo} />);
    });
    await settle();
  }

  it("shows the marks it is given, NETOPIA's first, in the footer's words, right under the Continue button", async () => {
    client.createBillingQuote.mockResolvedValue(quote());
    await renderWithMarks({ netopia: true, visa: true, mastercard: true });
    expect(marksImages()).toEqual([
      ["/payment-marks/netopia.svg", "NETOPIA Payments"],
      ["/payment-marks/visa.svg", "Visa"],
      ["/payment-marks/mastercard.svg", "Mastercard"]
    ]);
    const group = container.querySelector('[role="group"]')!;
    expect(group.getAttribute("aria-label")).toBe("Cards we accept");
    expect(group.previousElementSibling?.contains(button("billing.checkout.continueToCard")!)).toBe(true);
  });

  it("shows only the marks it is given, and no group when none is given or none is on", async () => {
    client.createBillingQuote.mockResolvedValue(quote());
    await renderWithMarks({ netopia: true, visa: false, mastercard: false });
    expect(marksImages()).toEqual([["/payment-marks/netopia.svg", "NETOPIA Payments"]]);
    await renderWithMarks({ netopia: false, visa: false, mastercard: false });
    expect(button("billing.checkout.continueToCard")).toBeDefined();
    expect(container.querySelector('[role="group"]')).toBeNull();
    await renderWithMarks();
    expect(button("billing.checkout.continueToCard")).toBeDefined();
    expect(container.querySelectorAll("img")).toHaveLength(0);
  });

  it("shows NETOPIA's hosted logo under the button instead of the marks when the page hands one over", async () => {
    client.createBillingQuote.mockResolvedValue(quote());
    // A made-up shop id: the real one is never in the repository.
    await renderWithMarks({ netopia: true, visa: true, mastercard: true }, "https://mny.ro/np-black-0.svg?id=123456");
    // The version for a light background and the one for a dark background; the style sheet shows the theme's.
    expect(marksImages()).toEqual([
      ["https://mny.ro/np-black-0.svg?id=123456", "NETOPIA Payments, Visa, Mastercard"],
      ["https://mny.ro/np-white-0.svg?id=123456", "NETOPIA Payments, Visa, Mastercard"]
    ]);
    const group = container.querySelector('[role="group"]')!;
    expect(group.previousElementSibling?.contains(button("billing.checkout.continueToCard")!)).toBe(true);
    const link = group.querySelector("a")!;
    expect([link.getAttribute("href"), link.getAttribute("target"), link.getAttribute("rel")])
      .toEqual(["https://netopia-payments.com/", "_blank", "noopener noreferrer"]);
    for (const image of group.querySelectorAll("img")) {
      expect([image.getAttribute("loading"), image.getAttribute("referrerpolicy"), image.hasAttribute("crossorigin")]).toEqual(["lazy", "no-referrer", false]);
    }
    expect(container.querySelector('img[src^="/payment-marks/"]')).toBeNull();
  });
});
