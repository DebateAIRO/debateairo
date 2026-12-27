// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { SubscriptionControls, type SubscriptionClient } from "../../apps/ui/components/billing/SubscriptionControls.js";
import { formatMoney } from "../../apps/ui/lib/billing/format.js";
import billingEnglish from "../../apps/ui/messages/en/billing.json" with { type: "json" };
import { holdSessionCookies } from "../support/sessionCookie.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const NOW = new Date("2026-10-03T12:00:00.000Z");
const CONSENT = Object.freeze({ version: "consent-renewal-1", sha256: "a".repeat(64) });
let goToPayment: ReturnType<typeof vi.fn>;

/** P12b's BillingSubscriptionResponse.subscription, field for field (the schema is strict). */
function subscription(overrides: Record<string, unknown> = {}) {
  return {
    plan_id: "PLUS", status: "ACTIVE", cancel_requested: false, current_period_end: "2026-10-29T10:00:00.000Z",
    renews_on: "2026-10-29T10:00:00.000Z", renewal_total: "24.20", currency: "USD", scheduled_downgrade_plan_id: null,
    // A Romanian window: it closes at midnight in Bucharest (UTC+3 in October), the end of October 13 there, 14 days
    // after the plan started on 29 September.
    withdrawal_open_until: "2026-10-13T21:00:00.000Z", withdrawal_last_day: "2026-10-13", started_on: "2026-09-29",
    can_upgrade: true, can_change_card: true, can_revoke_cancel: false, can_buy_new: false, ...overrides
  };
}
const INVOICES = {
  invoices: [
    { number: "DBAI 0042", issued_on: "2026-10-01", total: "24.20", currency: "USD", kind: "INVOICE", url: "https://quadernoapp.com/i/abc" },
    { number: "DBAI 0043", issued_on: "2026-10-02", total: "24.20", currency: "USD", kind: "CREDIT_NOTE", url: null }
  ]
};
/** P8a's public plans list: the net prices the downgrade confirm names (ruling Q-7). */
const PLANS = {
  currency: "USD",
  plans: [
    { plan_id: "FREE", net_prices: { USD: "0.00", EUR: "0.00", RON: "0.00" }, allowance_vs_plus: "0.04" },
    { plan_id: "PLUS", net_prices: { USD: "20.00", EUR: "20.00", RON: "100.00" }, allowance_vs_plus: "1" },
    { plan_id: "PRO", net_prices: { USD: "50.00", EUR: "50.00", RON: "250.00" }, allowance_vs_plus: "3" },
    { plan_id: "MAX", net_prices: { USD: "200.00", EUR: "200.00", RON: "1000.00" }, allowance_vs_plus: "15" }
  ]
};

let container: HTMLDivElement;
let root: Root;
let client: { [K in keyof SubscriptionClient]: ReturnType<typeof vi.fn> };

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  goToPayment = vi.fn();
  client = {
    getBillingSubscription: vi.fn(async () => ({ subscription: subscription() })),
    getBillingInvoices: vi.fn(async () => INVOICES),
    quoteSubscriptionUpgrade: vi.fn(), upgradeSubscription: vi.fn(), downgradeSubscription: vi.fn(async () => undefined),
    cancelSubscription: vi.fn(async () => undefined), revokeSubscriptionCancel: vi.fn(async () => undefined),
    withdrawSubscription: vi.fn(), getBillingCharge: vi.fn(),
    getBillingPlans: vi.fn(async () => PLANS),
    // The withdrawal statement's facts: the payer's name and the address the confirmation goes to.
    getBillingCardDetails: vi.fn(async () => ({
      country: "RO", region: "Cluj", first_name: "Ana", last_name: "Popescu", phone: "+40712345678", street: "Strada 1",
      city: "Cluj-Napoca", postal_code: "400114"
    })),
    readAccountEmail: vi.fn(async () => ({ email: "ana@example.test", recovery_email: null, pending: null }))
  };
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function settle(): Promise<void> {
  for (let hop = 0; hop < 6; hop += 1) await act(async () => { await Promise.resolve(); });
}
async function render(): Promise<void> {
  await act(async () => {
    root.render(<SubscriptionControls catalog={billingEnglish} locale="en" client={client as unknown as SubscriptionClient} now={() => NOW}
      renewalConsent={CONSENT} goToPayment={goToPayment} />);
  });
  await settle();
}
// The design draws a question as its heading and the line under it (40-settings `askPanel`), and a result as its first
// sentence over the rest (the statement card, SettingsInvoices): each read as one sentence.
const text = (): string => {
  const copy = container.cloneNode(true) as HTMLElement;
  for (const heading of copy.querySelectorAll(".st-head h3, .saysT > .h-sec")) if (heading.nextElementSibling?.matches("p") === true) heading.append(" ");
  return copy.textContent ?? "";
};
/** The design's invoice row (40-settings `invRow`): the number, the date and the total as three cells. */
const invoiceRow = (number: string): string[] | null => {
  const row = [...container.querySelectorAll(".st-inv")].find((candidate) => candidate.querySelector(".st-invNo")?.textContent === number);
  return row === undefined ? null
    : [".st-invNo", ".st-invDate", ".st-invTot > span"].map((cell) => row.querySelector(cell)?.textContent ?? "");
};
const button = (label: string): HTMLButtonElement | undefined =>
  [...container.querySelectorAll("button")].find((candidate) => candidate.textContent === label);
async function click(label: string): Promise<void> {
  await act(async () => { button(label)!.click(); });
  await settle();
}
const upgradeButton = (): HTMLButtonElement | undefined =>
  [...container.querySelectorAll("button")].find((candidate) => candidate.textContent?.startsWith("Upgrade and pay ") === true);
/** Spec §2.18: the card-saving agreement is ticked before the upgrade leaves for NETOPIA's page. */
async function upgradeAndPay(): Promise<void> {
  await act(async () => { container.querySelector<HTMLInputElement>("#upgrade-agreement")!.click(); });
  await act(async () => { upgradeButton()!.click(); });
  await settle();
}
describe("P20 SubscriptionControls (S1)", () => {
  it("shows only a still outline while it asks, and nothing at all when billing is off, after ONE request", async () => {
    client.getBillingSubscription.mockReturnValue(new Promise(() => undefined));
    await act(async () => {
      root.render(<SubscriptionControls catalog={billingEnglish} locale="en" client={client as unknown as SubscriptionClient} now={() => NOW}
      renewalConsent={CONSENT} goToPayment={goToPayment} />);
    });
    // While the plan is read: grey bars where the card will be and one hidden "Loading…", but no billing word or heading,
    // since the answer may yet be that there is no billing.
    const outline = container.querySelector("[data-subscription-outline]");
    expect(outline).not.toBeNull();
    expect(container.querySelector("h2, h3, a, button")).toBeNull();
    expect(container.textContent).toBe("Loading…");
    expect(container.querySelector('[role="status"].sr')?.textContent).toBe("Loading…");
    act(() => root.unmount());
    root = createRoot(container);
    // Local mode and billing-off Settings must look exactly as today once the answer is in: no card, not even a "Checking…" line.
    client.getBillingSubscription.mockReset();
    client.getBillingSubscription.mockRejectedValue(new ContractHttpError("NOT_FOUND", 404, "Not found"));
    await render();
    expect(container.innerHTML).toBe("");
    expect(client.getBillingInvoices).not.toHaveBeenCalled();
  });

  it("says the plan, the renewal date and total, the actions, and the invoices", async () => {
    await render();
    expect(text()).toContain("Plan: Plus");
    expect(text()).toContain("Renews on 29 October 2026 for $24.20");
    for (const label of ["Change plan", "Cancel", "Withdraw from contract here"]) expect(button(label), label).toBeDefined();
    expect(container.querySelector('a[href="/settings/card"]')?.textContent).toBe("Update card");
    expect(invoiceRow("DBAI 0042")).toEqual(["DBAI 0042", "1 October 2026", "$24.20"]);
    // The whole row is the one link that opens the document, in a new tab; "Open" is what it says it does.
    const opens = container.querySelector<HTMLAnchorElement>('a[href="https://quadernoapp.com/i/abc"]')!;
    expect(opens.querySelector(".cardMore")?.textContent).toBe("Open");
    expect(opens.getAttribute("target")).toBe("_blank");
    expect(text()).toContain("Credit note");
  });

  it("offers a card change only when the server allows one", async () => {
    client.getBillingSubscription.mockResolvedValue({ subscription: subscription({ can_change_card: false }) });
    await render();
    expect(container.querySelector('a[href="/settings/card"]')).toBeNull();
  });

  it("cancels after a confirmation, then offers to undo it", async () => {
    await render();
    await click("Cancel");
    expect(text()).toContain("Cancel your plan? You keep it until 29 October 2026.");
    client.getBillingSubscription.mockResolvedValueOnce({
      subscription: subscription({ cancel_requested: true, renews_on: null, renewal_total: null, can_revoke_cancel: true })
    });
    await click("Yes, cancel");
    expect(client.cancelSubscription).toHaveBeenCalledTimes(1);
    expect(text()).toContain("Your plan ends on 29 October 2026. You won't be charged again.");
    await click("Undo cancellation");
    expect(client.revokeSubscriptionCancel).toHaveBeenCalledTimes(1);
  });

  it("withdraws with the button and its confirmation alone: no password, no code, no step-up (OUG 34/2014 art. 11^1)", async () => {
    client.withdrawSubscription.mockResolvedValue({ refund: "18.00", currency: "USD" });
    await render();
    await click("Withdraw from contract here");
    // Owner's decision of 16 November 2026: the refund is measured by the plan's credit used alone; days do not count.
    expect(text()).toContain("You can withdraw until 13 October 2026. You get back the price minus the share of the plan's credit you have used. If you have used none, you get the full price back.");
    expect(text()).not.toContain("days used");
    // Recital 37: a person already signed in is not asked to identify again.
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(container.querySelector('input[autocomplete="one-time-code"]')).toBeNull();
    expect(text()).not.toContain("password");
    await click("Confirm withdrawal");
    expect(client.withdrawSubscription).toHaveBeenCalledTimes(1);
    expect(client.withdrawSubscription).toHaveBeenCalledWith();
    // W9 (P2-I11): only what has happened; the refund is on its way, and M8 says when it is done.
    expect(text()).toContain("We've received your withdrawal. We're refunding $18.00 to your card and will email you when it's done.");
    expect(text()).not.toContain("We refunded");
  });

  it("shows the withdrawal statement before the confirmation: the name, the plan and its start, and the confirmation's address", async () => {
    // OUG 34/2014 art. 11^1(4): the buyer gives or confirms the name, the contract and where the confirmation goes.
    client.withdrawSubscription.mockResolvedValue({ refund: "18.00", currency: "USD" });
    await render();
    expect(client.getBillingCardDetails).not.toHaveBeenCalled();
    expect(client.readAccountEmail).not.toHaveBeenCalled();
    await click("Withdraw from contract here");
    expect(client.getBillingCardDetails).toHaveBeenCalledTimes(1);
    expect(client.readAccountEmail).toHaveBeenCalledTimes(1);
    const panel = container.querySelector("[data-withdraw-statement]")!;
    expect([...panel.querySelectorAll("h3, p")].map((line) => line.textContent)).toEqual([
      "Your withdrawal statement",
      "I withdraw from my contract for this plan.",
      "Name: Ana Popescu",
      "Contract: the Plus plan, started on 29 September 2026",
      "We will send the confirmation to: ana@example.test",
      "To use another address, change it under Email on this page first."
    ]);
    // The statement sits above the button that sends it.
    const confirm = button("Confirm withdrawal")!;
    expect(panel.compareDocumentPosition(confirm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await click("Confirm withdrawal");
    expect(client.withdrawSubscription).toHaveBeenCalledTimes(1);
  });

  it("still confirms the withdrawal when the name and the address cannot be read, and never waits for them", async () => {
    client.getBillingCardDetails.mockRejectedValue(new ContractHttpError("SERVER_FAILURE", 503, "x"));
    client.readAccountEmail.mockRejectedValue(new ContractHttpError("NETWORK_FAILURE", 0, "x"));
    client.withdrawSubscription.mockResolvedValue({ refund: "18.00", currency: "USD" });
    await render();
    await click("Withdraw from contract here");
    const panel = container.querySelector("[data-withdraw-statement]")!;
    expect(panel.textContent).not.toContain("Name:");
    expect(panel.textContent).toContain("Contract: the Plus plan, started on 29 September 2026");
    expect(panel.textContent).toContain("We will send the confirmation to the email address of your account.");
    expect(button("Confirm withdrawal")!.disabled).toBe(false);
    // A failed read is not a failed withdrawal: no "try again" before anything was sent.
    expect(text()).not.toContain("That didn't work.");
    await click("Confirm withdrawal");
    expect(client.withdrawSubscription).toHaveBeenCalledTimes(1);
    expect(text()).toContain("We've received your withdrawal. We're refunding $18.00 to your card and will email you when it's done.");
    // Reads that never answer do not hold the button either.
    act(() => root.unmount());
    root = createRoot(container);
    client.getBillingCardDetails.mockReturnValue(new Promise(() => undefined));
    client.readAccountEmail.mockReturnValue(new Promise(() => undefined));
    await render();
    await click("Withdraw from contract here");
    expect(container.querySelector("[data-withdraw-statement]")?.textContent)
      .toContain("We will send the confirmation to the email address of your account.");
    expect(button("Confirm withdrawal")!.disabled).toBe(false);
  });

  it("sends nothing until the confirmation is pressed", async () => {
    await render();
    await click("Withdraw from contract here");
    expect(client.withdrawSubscription).not.toHaveBeenCalled();
    expect(button("Confirm withdrawal")).toBeDefined();
  });

  it("words P12d's two other withdrawal answers: nothing due back, and a refund the owner settles (refund: null)", async () => {
    for (const [refund, sentence] of [
      ["0.00", "Done. Your plan has ended. The part you already used covers the whole price, so nothing was due back."],
      [null, "Your plan has ended. A refund was already made on one of your payments, so we'll check what is still due and email you within 14 days."]
    ] as const) {
      act(() => root.unmount());
      root = createRoot(container);
      client.withdrawSubscription.mockResolvedValueOnce({ refund, currency: "USD" });
      await render();
      await click("Withdraw from contract here");
      await click("Confirm withdrawal");
      expect(text(), String(refund)).toContain(sentence);
      expect(text(), String(refund)).not.toContain("$0.00");
      expect(text(), String(refund)).not.toContain("We refunded");
    }
  });

  it("hides the withdrawal button once the window closed", async () => {
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({ withdrawal_open_until: "2026-10-01T00:00:00.000Z", withdrawal_last_day: "2026-09-30" })
    });
    await render();
    expect(button("Withdraw from contract here")).toBeUndefined();
  });

  it("names the window's last day in the person's calendar, not the UTC day of its closing instant", async () => {
    // A Portuguese window in November closes at midnight Lisbon time (UTC+0) = 00:00 UTC of the day AFTER the last day.
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({ withdrawal_open_until: "2026-11-16T00:00:00.000Z", withdrawal_last_day: "2026-11-15" })
    });
    await render();
    await click("Withdraw from contract here");
    expect(text()).toContain("You can withdraw until 15 November 2026.");
    expect(text()).not.toContain("16 November 2026");
  });

  it("upgrades with a quote for the rest of the month, the agreement with the new monthly total, then NETOPIA's page", async () => {
    const quoteRef = "22222222-2222-4222-8222-222222222222";
    client.quoteSubscriptionUpgrade.mockResolvedValue({
      quote_ref: quoteRef, plan_id: "PRO", net: "30.00", tax: "6.30", total: "36.30", currency: "USD", tax_name: "TVA",
      tax_rate_basis_points: 2100, tax_country: "RO", recurring_total: "60.50",
      renews_on: "2026-10-29T10:00:00.000Z", expires_at: "2026-10-03T12:30:00.000Z", undoes_cancel: false
    });
    const page = "https://secure-sandbox.netopia-payments.com/ui/card?p=0123456789ab";
    client.upgradeSubscription.mockResolvedValue({ redirect_url: page, charge_ref: "0123456789abcdef0123456789abcdef" });
    await render();
    await click("Change plan");
    await click("Upgrade to Pro");
    expect(text()).toContain(
      "Pay $36.30 now for the rest of this month. From 29 October 2026, Pro costs $60.50 a month, tax included, until you cancel."
    );
    // No cancel was pending when the quote was made: nothing is said about one.
    expect(container.querySelector("[data-upgrade-undoes-cancel]")).toBeNull();
    expect(text()).not.toContain("undoes your cancellation");
    expect(text()).toContain((billingEnglish as Record<string, string>)["billing.consent.renewal"]!.replace("{total}", "$60.50"));
    expect(upgradeButton()!.textContent).toBe("Upgrade and pay $36.30");
    expect(upgradeButton()!.disabled).toBe(true);
    await upgradeAndPay();
    expect(client.upgradeSubscription).toHaveBeenCalledWith("PRO", quoteRef, { locale: "en", renewal_terms: CONSENT });
    expect(goToPayment.mock.calls).toEqual([[page]]);
  });

  it("shows the test-mode note in the upgrade step only while card payments run on the sandbox", async () => {
    const quote = {
      quote_ref: "77777777-7777-4777-8777-777777777777", plan_id: "PRO", net: "30.00", tax: "6.30", total: "36.30", currency: "USD", tax_name: "TVA",
      tax_rate_basis_points: 2100, tax_country: "RO", recurring_total: "60.50",
      renews_on: "2026-10-29T10:00:00.000Z", expires_at: "2026-10-03T12:30:00.000Z"
    };
    client.quoteSubscriptionUpgrade.mockResolvedValue(quote);
    const note = (billingEnglish as Record<string, string>)["billing.testMode.notice"]!;
    // The upgrade leaves for the payment page, as the checkout does, so the same note stands before its Pay button.
    await act(async () => {
      root.render(<SubscriptionControls catalog={billingEnglish} locale="en" client={client as unknown as SubscriptionClient} now={() => NOW}
        renewalConsent={CONSENT} goToPayment={goToPayment} testMode />);
    });
    await settle();
    expect(text()).not.toContain(note);
    await click("Change plan");
    await click("Upgrade to Pro");
    expect(container.querySelector('.note[role="note"]')?.textContent).toBe(note);
    act(() => root.unmount());
    root = createRoot(container);
    await render();
    await click("Change plan");
    await click("Upgrade to Pro");
    expect(text()).not.toContain(note);
  });

  it("drops an upgrade quote whose start failed, so choosing the upgrade again pays a fresh price (N19b)", async () => {
    const used = "55555555-5555-4555-8555-555555555555";
    const fresh = "66666666-6666-4666-8666-666666666666";
    const upgradeQuote = (quoteRef: string) => ({
      quote_ref: quoteRef, plan_id: "PRO", net: "30.00", tax: "6.30", total: "36.30", currency: "USD", tax_name: "TVA",
      tax_rate_basis_points: 2100, tax_country: "RO", recurring_total: "60.50",
      renews_on: "2026-10-29T10:00:00.000Z", expires_at: "2026-10-03T12:30:00.000Z"
    });
    const page = "https://secure-sandbox.netopia-payments.com/ui/card?p=0123456789ab";
    client.quoteSubscriptionUpgrade.mockResolvedValueOnce(upgradeQuote(used)).mockResolvedValueOnce(upgradeQuote(fresh));
    client.upgradeSubscription
      .mockRejectedValueOnce(new ContractHttpError("SERVER_FAILURE", 503, "x", "PAYMENT_PROVIDER_UNAVAILABLE"))
      .mockResolvedValueOnce({ redirect_url: page, charge_ref: "0123456789abcdef0123456789abcdef" });
    await render();
    await click("Change plan");
    await click("Upgrade to Pro");
    await upgradeAndPay();
    expect(client.upgradeSubscription).toHaveBeenLastCalledWith("PRO", used, { locale: "en", renewal_terms: CONSENT });
    expect(text()).toContain((billingEnglish as Record<string, string>)["billing.checkout.formUnavailable"]!);
    // The server's FAILED charge holds the quote's one use: no pay button for it any more.
    expect(upgradeButton()).toBeUndefined();
    await click("Upgrade to Pro");
    expect(client.quoteSubscriptionUpgrade).toHaveBeenCalledTimes(2);
    expect(container.querySelector<HTMLInputElement>("#upgrade-agreement")!.checked).toBe(false);
    await upgradeAndPay();
    expect(client.upgradeSubscription).toHaveBeenCalledTimes(2);
    expect(client.upgradeSubscription).toHaveBeenLastCalledWith("PRO", fresh, { locale: "en", renewal_terms: CONSENT });
    expect(goToPayment.mock.calls).toEqual([[page]]);
  });

  it("on a plan whose cancel is pending offers only the higher plans, and says before paying that paying undoes the cancel", async () => {
    const quoteRef = "33333333-3333-4333-8333-333333333333";
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({ plan_id: "PRO", cancel_requested: true, renews_on: null, renewal_total: null, can_revoke_cancel: true })
    });
    client.quoteSubscriptionUpgrade.mockResolvedValue({
      quote_ref: quoteRef, plan_id: "MAX", net: "120.00", tax: "25.20", total: "145.20", currency: "USD", tax_name: "TVA",
      tax_rate_basis_points: 2100, tax_country: "RO", recurring_total: "242.00",
      renews_on: "2026-10-29T10:00:00.000Z", expires_at: "2026-10-03T12:30:00.000Z", undoes_cancel: true
    });
    const page = "https://secure-sandbox.netopia-payments.com/ui/card?p=0123456789ab";
    client.upgradeSubscription.mockResolvedValue({ redirect_url: page, charge_ref: "0123456789abcdef0123456789abcdef" });
    await render();
    expect(text()).toContain("Your plan ends on 29 October 2026. You won't be charged again.");
    expect(button("Undo cancellation")).toBeDefined();
    await click("Change plan");
    expect(button("Upgrade to Max")).toBeDefined();
    // A lower plan starts at a renewal that will not happen: no move down is offered.
    expect(button("Move to Plus at renewal")).toBeUndefined();
    await click("Upgrade to Max");
    expect(text()).toContain(
      "Pay $145.20 now for the rest of this month. From 29 October 2026, Max costs $242.00 a month, tax included, until you cancel."
    );
    const undoes = container.querySelector("[data-upgrade-undoes-cancel]");
    expect(undoes?.textContent).toBe(
      "Paying for this upgrade also undoes your cancellation. Your plan will renew every month at the new price until you cancel."
    );
    // Said before the pay button, and naming no figure of its own (the monthly total is in the sentence above).
    expect(undoes!.compareDocumentPosition(upgradeButton()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(undoes!.textContent).not.toMatch(/\d/u);
    await upgradeAndPay();
    expect(client.upgradeSubscription).toHaveBeenCalledWith("MAX", quoteRef, { locale: "en", renewal_terms: CONSENT });
    expect(goToPayment.mock.calls).toEqual([[page]]);
  });

  it("offers no Change plan on a plan whose cancel is pending where the server offers no upgrade, or once its month is over", async () => {
    const cancelled = { cancel_requested: true, renews_on: null, renewal_total: null, can_revoke_cancel: true };
    client.getBillingSubscription.mockResolvedValue({ subscription: subscription({ ...cancelled, plan_id: "MAX", can_upgrade: false }) });
    await render();
    expect(button("Undo cancellation")).toBeDefined();
    expect(button("Change plan")).toBeUndefined();
    act(() => root.unmount());
    root = createRoot(container);
    // A view read just before the period end: the page's own clock hides it, as it hides the undo.
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({ ...cancelled, current_period_end: "2026-10-02T10:00:00.000Z" })
    });
    await render();
    expect(button("Change plan")).toBeUndefined();
    expect(button("Undo cancellation")).toBeUndefined();
  });

  it("on a plan of another payment system says a new plan replaces it, links to the plans page, and offers no change", async () => {
    // What the server answers for it: no renewal is promised, nothing can be changed, and a new plan can be bought.
    const elsewhere = {
      plan_id: "PRO", renews_on: null, renewal_total: null, scheduled_downgrade_plan_id: "PLUS", can_upgrade: false,
      can_change_card: false, can_revoke_cancel: false, withdrawal_open_until: null, withdrawal_last_day: null, can_buy_new: true
    };
    client.getBillingSubscription.mockResolvedValue({ subscription: subscription(elsewhere) });
    await render();
    const line = container.querySelector("[data-subscription-buy-new]");
    expect(line?.textContent).toBe(
      "This plan can't be renewed or changed. You can choose a new plan at any time; it replaces this one from the moment you pay. "
      + "Choose a plan"
    );
    expect(line?.querySelector("a")?.getAttribute("href")).toBe("/pricing");
    expect(line?.textContent).not.toMatch(/test|sandbox/iu);
    // Nothing promises a renewal or a change that will not happen.
    expect(button("Change plan")).toBeUndefined();
    expect(text()).not.toContain("Renews on");
    expect(text()).not.toContain("You'll move to");
    expect(container.querySelector('a[href="/settings/card"]')).toBeNull();
    // The one-click cancel stays, whatever system the plan was bought in.
    expect(button("Cancel")).toBeDefined();
    // Control: a plan of this payment system says none of it.
    act(() => root.unmount());
    root = createRoot(container);
    client.getBillingSubscription.mockResolvedValue({ subscription: subscription() });
    await render();
    expect(container.querySelector("[data-subscription-buy-new]")).toBeNull();
    expect(button("Change plan")).toBeDefined();
  });

  it("offers no upgrade when the server says none is possible, and still offers the downgrades", async () => {
    client.getBillingSubscription.mockResolvedValue({ subscription: subscription({ plan_id: "PRO", can_upgrade: false }) });
    await render();
    await click("Change plan");
    expect(button("Upgrade to Max")).toBeUndefined();
    expect(button("Move to Plus at renewal")).toBeDefined();
  });

  it("schedules a downgrade only after a confirm that names the lower plan's price (ruling Q-7), and says it is scheduled", async () => {
    client.getBillingSubscription.mockResolvedValue({ subscription: subscription({ plan_id: "MAX" }) });
    await render();
    await click("Change plan");
    expect(button("Move to Pro at renewal")).toBeDefined();
    await click("Move to Plus at renewal");
    // The price is P8a's public net price, named as the price before tax, from the renewal date; nothing has changed yet.
    expect(client.getBillingPlans).toHaveBeenCalledTimes(1);
    expect(client.downgradeSubscription).not.toHaveBeenCalled();
    expect(text()).toContain("Move to Plus at your next renewal? From 29 October 2026, it costs $20.00 a month before tax. This page shows the exact amount, with tax, once the change is scheduled.");
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({ plan_id: "MAX", scheduled_downgrade_plan_id: "PLUS" })
    });
    await click("Yes, move to Plus");
    // The confirm sends the price it showed, so the server schedules the downgrade only at that price.
    expect(client.downgradeSubscription).toHaveBeenCalledWith("PLUS", { netPrice: PLANS.plans[1]!.net_prices.USD, currency: "USD" });
    const paragraphs = [...container.querySelectorAll("p")].map((paragraph) => paragraph.textContent);
    expect(paragraphs).toContain("Done. You'll move to Plus on 29 October 2026, for $24.20 a month, tax included.");
    expect(paragraphs).toContain("You'll move to Plus on 29 October 2026.");
  });

  it("offers a downgrade at the price in the subscription's currency, never the visitor's, and words its amounts in it (spec 2026-10-05 §2.16.3)", async () => {
    // A RON subscription; the visitor's connection would pay in EUR (the plans answer's `currency`).
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({ plan_id: "MAX", renewal_total: "1210.00", currency: "RON" })
    });
    client.getBillingInvoices.mockResolvedValue({
      invoices: [{ number: "DBAI 0044", issued_on: "2026-10-01", total: "1210.00", currency: "RON", kind: "INVOICE", url: null }]
    });
    client.getBillingPlans.mockResolvedValue({ ...PLANS, currency: "EUR" });
    await render();
    expect(text()).toContain(`Renews on 29 October 2026 for ${formatMoney("en", "1210.00", "RON")}`);
    expect(invoiceRow("DBAI 0044")).toEqual(["DBAI 0044", "1 October 2026", formatMoney("en", "1210.00", "RON")]);
    await click("Change plan");
    await click("Move to Pro at renewal");
    expect(text()).toContain(`Move to Pro at your next renewal? From 29 October 2026, it costs ${formatMoney("en", "250.00", "RON")} a month`
      + " before tax.");
    expect(text()).not.toContain("€");
    expect(text()).not.toContain("$");
  });

  it("keeps the plan when the person steps back, and offers no confirm when the price cannot be read", async () => {
    client.getBillingSubscription.mockResolvedValue({ subscription: subscription({ plan_id: "PRO" }) });
    await render();
    await click("Change plan");
    await click("Move to Plus at renewal");
    await click("Keep my plan");
    expect(text()).not.toContain("Move to Plus at your next renewal?");
    expect(client.downgradeSubscription).not.toHaveBeenCalled();
    client.getBillingPlans.mockRejectedValueOnce(new ContractHttpError("SERVER_FAILURE", 503, "x"));
    await click("Change plan");
    await click("Move to Plus at renewal");
    expect(text()).toContain("The plans can't be shown right now. Please try again in a minute.");
    expect(button("Yes, move to Plus")).toBeUndefined();
    expect(client.downgradeSubscription).not.toHaveBeenCalled();
  });

  it("cancelling while a payment is failing says the plan ends now, and the card can still be changed", async () => {
    // The period that failed to renew ended on September 28: a date already past, never a promise.
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({ status: "PAST_DUE", renews_on: null, renewal_total: null, current_period_end: "2026-09-28T10:00:00.000Z" })
    });
    await render();
    expect(container.querySelector('a[href="/settings/card"]')?.textContent).toBe("Update card");
    await click("Cancel");
    expect(text()).toContain("Cancel your plan? It ends now, and we stop trying to take the payment.");
    expect(text()).not.toContain("You keep it until");
    expect(text()).not.toContain("28 September 2026");
  });

  it("offers Undo only when the server says the undo would work: never for a sandbox plan on the live site (C-15)", async () => {
    // README §14.8's same-host switch: the sandbox plan stays ACTIVE with its cancel pending, and the revoke route
    // refuses it NOT_SUBSCRIBED, which would read "try again" until the period end. The server says so in the view.
    const pending = { cancel_requested: true, renews_on: null, renewal_total: null, can_upgrade: false, can_change_card: false,
      withdrawal_open_until: null, withdrawal_last_day: null };
    client.getBillingSubscription.mockResolvedValue({ subscription: subscription({ ...pending, can_revoke_cancel: false, can_buy_new: true }) });
    await render();
    expect(text()).toContain("Your plan ends on 29 October 2026. You won't be charged again.");
    expect(button("Undo cancellation")).toBeUndefined();
    expect(button("Cancel")).toBeUndefined();
    // A new plan can be bought instead, and replaces this one once it is paid.
    expect(container.querySelector("[data-subscription-buy-new] a[href='/pricing']")).not.toBeNull();
    // Control: the same plan on its own system, where the server offers the undo.
    act(() => root.unmount());
    root = createRoot(container);
    client.getBillingSubscription.mockResolvedValue({ subscription: subscription({ ...pending, can_revoke_cancel: true }) });
    await render();
    expect(container.querySelector("[data-subscription-buy-new]")).toBeNull();
    await click("Undo cancellation");
    expect(client.revokeSubscriptionCancel).toHaveBeenCalledTimes(1);
  });

  it("offers Cancel on a plan paused by a payment dispute, with the paused confirm text (P2-W10)", async () => {
    // SUSPENDED: the server writes the cancel (no renewal) and ends nothing; the dispute or the sweep decides the end.
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({ status: "SUSPENDED", renews_on: null, renewal_total: null, can_upgrade: false, can_change_card: false })
    });
    await render();
    expect(text()).toContain("Paid features are paused while a payment dispute is open.");
    expect(button("Undo cancellation")).toBeUndefined();
    await click("Cancel");
    expect(text()).toContain("Cancel your plan? It won't renew. Its paid features stay paused while the payment dispute is open.");
    // Never a promise of access the paused plan does not give.
    expect(text()).not.toContain("You keep it until");
    client.getBillingSubscription.mockResolvedValueOnce({
      subscription: subscription({
        status: "SUSPENDED", cancel_requested: true, renews_on: null, renewal_total: null, can_upgrade: false, can_change_card: false
      })
    });
    await click("Yes, cancel");
    expect(client.cancelSubscription).toHaveBeenCalledTimes(1);
    expect(text()).toContain("Your plan won't renew. You won't be charged again.");
  });

  it("never offers Undo while a plan is paused by a dispute, and says it won't renew (P2-W10, the W7 review's item 3)", async () => {
    // A cancel then a charge-back, a person's own cancel while paused, or a deletion scheduled while paused: the server
    // refuses the undo while SUSPENDED (once a won dispute resumes the plan, the undo comes back until the period end).
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({
        status: "SUSPENDED", cancel_requested: true, renews_on: null, renewal_total: null, can_upgrade: false, can_change_card: false
      })
    });
    await render();
    expect(button("Undo cancellation")).toBeUndefined();
    expect(button("Cancel")).toBeUndefined();
    expect(text()).toContain("Your plan won't renew. You won't be charged again.");
    // "Your plan ends on {date}" would promise the paid features until then; they are paused.
    expect(text()).not.toContain("Your plan ends on");
    expect(client.revokeSubscriptionCancel).not.toHaveBeenCalled();
  });

  it("keeps the withdrawal link on a plan paused by a payment dispute, and gives the e-mail route in place of the confirmation", async () => {
    // The right lasts the whole 14 days. The server records a withdrawal only for an ACTIVE plan, so the panel sends a
    // paused buyer to the e-mail route, which counts from the moment the e-mail arrives.
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({ status: "SUSPENDED", renews_on: null, renewal_total: null, can_upgrade: false, can_change_card: false })
    });
    await render();
    await click("Withdraw from contract here");
    expect(text()).toContain("A payment dispute is open on your plan, so you can't withdraw on this page until it is decided. "
      + "You can withdraw now by email: send the model form, or any clear statement that you withdraw, to support@dezbatere.ro. "
      + "It counts from the moment it reaches us, and we confirm it by email.");
    // The model form the sentence names is on /withdraw.
    expect(container.querySelector('[data-withdraw-while-paused] a[href="/withdraw"]')?.textContent)
      .toBe("How to withdraw, and the model withdrawal form");
    expect(button("Confirm withdrawal")).toBeUndefined();
    expect(container.querySelector("[data-withdraw-statement]")).toBeNull();
    expect(client.withdrawSubscription).not.toHaveBeenCalled();
  });

  it("during an outage at renewal (ruling Q-1) promises no past date, and a downgrade or a cancel names today", async () => {
    // NOW is October 3; the period ended on October 2 and the renewal is being retried quietly (up to 72 h).
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({ plan_id: "PRO", current_period_end: "2026-10-02T10:00:00.000Z", renews_on: "2026-10-02T10:00:00.000Z" })
    });
    // INVOICES lists a credit note of October 2; no invoice here, so any "October 2, 2026" would be the promise.
    client.getBillingInvoices.mockResolvedValue({ invoices: [] });
    await render();
    expect(text()).not.toContain("Renews on 2 October");
    expect(text()).toContain("We're processing your renewal. Your plan stays active meanwhile.");
    await click("Change plan");
    await click("Move to Plus at renewal");
    expect(text()).toContain("Move to Plus at your next renewal? From 3 October 2026, it costs $20.00 a month before tax.");
    await click("Keep my plan");
    await click("Cancel");
    expect(text()).toContain("Cancel your plan? You keep it until 3 October 2026.");
    expect(text()).not.toMatch(/\b2 October 2026/u);
  });

  it("once the paid month is over, a pending cancel names today and offers no undo the server would refuse", async () => {
    // Between the period end and the next period-end sweep (at most 10 minutes) the plan still reads ACTIVE. C-15: the
    // server then says no undo; the page's own clock hides it too, for a view read just before the period end.
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({
        cancel_requested: true, renews_on: null, renewal_total: null, current_period_end: "2026-10-02T10:00:00.000Z",
        can_revoke_cancel: true
      })
    });
    client.getBillingInvoices.mockResolvedValue({ invoices: [] });
    await render();
    expect(button("Undo cancellation")).toBeUndefined();
    expect(button("Cancel")).toBeUndefined();
    expect(text()).toContain("Your plan ends on 3 October 2026.");
    expect(text()).not.toMatch(/\b2 October 2026/u);
    expect(client.revokeSubscriptionCancel).not.toHaveBeenCalled();
  });

  it("a renewal postponed by a price notice still shows its future date, while a cancel names today", async () => {
    // RENEWAL_POSTPONED: the period ended on October 2, the renewal waits for the notice period until October 12.
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({ current_period_end: "2026-10-02T10:00:00.000Z", renews_on: "2026-10-12T10:00:00.000Z" })
    });
    await render();
    expect(text()).toContain("Renews on 12 October 2026 for $24.20");
    expect(text()).not.toContain("We're processing your renewal.");
    await click("Cancel");
    // P12's requestCancelLocked ends a plan whose period end has passed today, so the confirm promises no more.
    expect(text()).toContain("Cancel your plan? You keep it until 3 October 2026.");
    expect(text()).not.toContain("You keep it until 12 October 2026");
  });

  it("says 'Nothing changed' only for a refusal made before any charge, and 'still confirming' when money may be moving", async () => {
    const quoteRef = "33333333-3333-4333-8333-333333333333";
    client.quoteSubscriptionUpgrade.mockResolvedValue({
      quote_ref: quoteRef, plan_id: "PRO", net: "30.00", tax: "6.30", total: "36.30", currency: "USD", tax_name: "TVA",
      tax_rate_basis_points: 2100, tax_country: "RO", recurring_total: "60.50",
      renews_on: "2026-10-29T10:00:00.000Z", expires_at: "2026-10-03T12:30:00.000Z"
    });
    // [the failure, the sentence, whether the card reads the subscription again]
    for (const [failure, sentence, reloads] of [
      [new ContractHttpError("SERVER_FAILURE", 409, "x", "QUOTE_EXPIRED"), "The payment for the upgrade didn't go through. Nothing changed.", false],
      // The plan may have changed in another tab: say so, and show the plan the server has now.
      [new ContractHttpError("UNPROCESSABLE", 422, "x", "UPGRADE_NOT_HIGHER"), "That plan isn't higher than your current plan. To move to a lower plan, choose it for your next renewal.", true],
      [new ContractHttpError("SERVER_FAILURE", 409, "x", "UPGRADE_NOT_AVAILABLE_NOW"), "Your plan is about to renew, so an upgrade can't start right now. You can upgrade as soon as the renewal has gone through.", false],
      [new ContractHttpError("SERVER_FAILURE", 409, "x", "ACCOUNT_ERASURE_PENDING"), "Your account is scheduled for deletion. Cancel the deletion in Settings to subscribe or change your plan.", false],
      [new ContractHttpError("SERVER_FAILURE", 409, "x", "UPGRADE_IN_PROGRESS"), "Your last upgrade payment is still being confirmed. Please wait a few minutes and try again.", true],
      // F4 (finding ui-2): the agreement the page carries was superseded while it was open; only a reload fixes it.
      [new ContractHttpError("SERVER_FAILURE", 409, "x", "LEGAL_DOCUMENT_STALE"), "This page is out of date. Please reload it.", false],
      [new ContractHttpError("NETWORK_FAILURE", 0, "x"), "We're still confirming this with the payment provider.", true],
      [new ContractHttpError("SERVER_FAILURE", 503, "x"), "We're still confirming this with the payment provider.", true]
    ] as const) {
      const label = String(failure.serverCode ?? failure.status);
      act(() => root.unmount());
      root = createRoot(container);
      client.upgradeSubscription.mockRejectedValueOnce(failure);
      await render();
      const readsBefore = client.getBillingSubscription.mock.calls.length;
      await click("Change plan");
      await click("Upgrade to Pro");
      await upgradeAndPay();
      expect(text(), label).toContain(sentence);
      expect(client.getBillingSubscription.mock.calls.length > readsBefore, label).toBe(reloads);
      // Only the refusal made before any charge says "Nothing changed"; money may be moving in every other case.
      if (!sentence.includes("Nothing changed")) expect(text(), label).not.toContain("Nothing changed");
    }
  });

  it("words a refused upgrade quote and a refused downgrade by what the server said, before any money moves", async () => {
    for (const [failure, sentence] of [
      [new ContractHttpError("SERVER_FAILURE", 409, "x", "UPGRADE_NOT_AVAILABLE_NOW"), "Your plan is about to renew, so an upgrade can't start right now."],
      [new ContractHttpError("SERVER_FAILURE", 409, "x", "ACCOUNT_ERASURE_PENDING"), "Your account is scheduled for deletion."],
      // A subscriber whose stored billing address is in a region the Terms exclude (Tennessee or Mississippi).
      [new ContractHttpError("FORBIDDEN", 403, "x", "REGION_TERMS_EXCLUDED"), "We don't offer Dialectical Engine in Tennessee or Mississippi, so we can't take payment for this address."]
    ] as const) {
      act(() => root.unmount());
      root = createRoot(container);
      client.quoteSubscriptionUpgrade.mockRejectedValueOnce(failure);
      await render();
      await click("Change plan");
      await click("Upgrade to Pro");
      expect(text(), failure.serverCode!).toContain(sentence);
      expect(upgradeButton(), failure.serverCode!).toBeUndefined();
      expect(client.upgradeSubscription).not.toHaveBeenCalled();
    }
    act(() => root.unmount());
    root = createRoot(container);
    client.getBillingSubscription.mockResolvedValue({ subscription: subscription({ plan_id: "MAX" }) });
    client.downgradeSubscription.mockRejectedValueOnce(new ContractHttpError("UNPROCESSABLE", 422, "x", "DOWNGRADE_NOT_LOWER"));
    await render();
    await click("Change plan");
    await click("Move to Pro at renewal");
    const readsBefore = client.getBillingSubscription.mock.calls.length;
    await click("Yes, move to Pro");
    expect(text()).toContain("That plan isn't lower than your current plan.");
    // The plan changed elsewhere: the card reads it again.
    expect(client.getBillingSubscription.mock.calls.length).toBeGreaterThan(readsBefore);
    // P12b's DOWNGRADE_NOT_AVAILABLE_NOW: the renewal charge is already written, so nothing was scheduled; say so,
    // never "try again" now, and keep the card as it is (the plan has not changed).
    act(() => root.unmount());
    root = createRoot(container);
    client.downgradeSubscription.mockRejectedValueOnce(new ContractHttpError("SERVER_FAILURE", 409, "x", "DOWNGRADE_NOT_AVAILABLE_NOW"));
    await render();
    await click("Change plan");
    await click("Move to Pro at renewal");
    const readsBeforeRenewing = client.getBillingSubscription.mock.calls.length;
    await click("Yes, move to Pro");
    expect(text()).toContain("Your plan is renewing right now, so a change can't be scheduled yet. You can change it as soon as the renewal has gone through.");
    expect(text()).not.toContain("That didn't work. Please try again.");
    expect(client.getBillingSubscription.mock.calls.length).toBe(readsBeforeRenewing);
    // DOWNGRADE_PRICE_CHANGED: the plan's price changed between the confirmation and the click, so nothing was
    // scheduled; say so, read the card again, and let the person choose again at the price now shown.
    act(() => root.unmount());
    root = createRoot(container);
    client.downgradeSubscription.mockRejectedValueOnce(new ContractHttpError("SERVER_FAILURE", 409, "x", "DOWNGRADE_PRICE_CHANGED"));
    await render();
    await click("Change plan");
    await click("Move to Pro at renewal");
    const readsBeforeChanged = client.getBillingSubscription.mock.calls.length;
    await click("Yes, move to Pro");
    expect(client.downgradeSubscription).toHaveBeenLastCalledWith("PRO", { netPrice: PLANS.plans[2]!.net_prices.USD, currency: "USD" });
    expect(text()).toContain("That plan's price changed while this page was open, so nothing was scheduled. Choose it again to see the current price.");
    expect(text()).not.toContain("That didn't work. Please try again.");
    expect(client.getBillingSubscription.mock.calls.length).toBeGreaterThan(readsBeforeChanged);
    expect(button("Yes, move to Pro")).toBeUndefined();
  });

  // The preview's buyer rule: the upgrade's price is shown to every signed-in account, and only the pay button answers
  // 403 PREVIEW_TEAM_ONLY, with nothing charged: the order page's sentence, never "try again" or "still confirming".
  it("an account not invited to buy sees the upgrade's price, and the invited-accounts sentence after the pay button", async () => {
    const SENTENCE = "Buying a plan is open only to invited accounts for now. You can keep using the Free plan.";
    client.quoteSubscriptionUpgrade.mockResolvedValue({
      quote_ref: "44444444-4444-4444-8444-444444444444", plan_id: "PRO", net: "30.00", tax: "6.30", total: "36.30", currency: "USD", tax_name: "TVA",
      tax_rate_basis_points: 2100, tax_country: "RO", recurring_total: "60.50",
      renews_on: "2026-10-29T10:00:00.000Z", expires_at: "2026-10-03T12:30:00.000Z"
    });
    client.upgradeSubscription.mockRejectedValueOnce(new ContractHttpError("FORBIDDEN", 403, "x", "PREVIEW_TEAM_ONLY"));
    await render();
    await click("Change plan");
    await click("Upgrade to Pro");
    expect(upgradeButton()?.textContent).toContain(formatMoney("en", "36.30", "USD"));
    expect(text()).not.toContain(SENTENCE);
    const readsBefore = client.getBillingSubscription.mock.calls.length;
    await upgradeAndPay();
    expect(client.upgradeSubscription).toHaveBeenCalledTimes(1);
    expect(text()).toContain(SENTENCE);
    expect(text()).not.toContain("That didn't work. Please try again.");
    expect(text()).not.toContain("We're still confirming this with the payment provider.");
    // Nothing moved, so the card is not read again.
    expect(client.getBillingSubscription.mock.calls.length).toBe(readsBefore);
    expect(goToPayment).not.toHaveBeenCalled();
  });

  // The preview's buyer rule could not read the Owner's list of approved buyers (503 PREVIEW_BUYERS_UNAVAILABLE): it refused
  // before any charge or payment page, so the page says "try again", never "still confirming", and reads nothing again.
  it("an upgrade refused because the list of approved buyers could not be read says try again, never still confirming", async () => {
    client.quoteSubscriptionUpgrade.mockResolvedValue({
      quote_ref: "44444444-4444-4444-8444-444444444444", plan_id: "PRO", net: "30.00", tax: "6.30", total: "36.30", currency: "USD", tax_name: "TVA",
      tax_rate_basis_points: 2100, tax_country: "RO", recurring_total: "60.50",
      renews_on: "2026-10-29T10:00:00.000Z", expires_at: "2026-10-03T12:30:00.000Z"
    });
    client.upgradeSubscription.mockRejectedValueOnce(new ContractHttpError("SERVER_FAILURE", 503, "x", "PREVIEW_BUYERS_UNAVAILABLE"));
    await render();
    await click("Change plan");
    await click("Upgrade to Pro");
    const readsBefore = client.getBillingSubscription.mock.calls.length;
    await upgradeAndPay();
    expect(client.upgradeSubscription).toHaveBeenCalledTimes(1);
    expect(text()).toContain("Something went wrong. Please try again.");
    expect(text()).not.toContain("We're still confirming this with the payment provider.");
    expect(client.getBillingSubscription.mock.calls.length).toBe(readsBefore);
    expect(goToPayment).not.toHaveBeenCalled();
  });

  it("asks for the updated Terms first when D6b's routes answer LEGAL_REACCEPTANCE_REQUIRED, never 'try again'", async () => {
    const reaccept = "Please accept the updated Terms first, then come back to this page.";
    const refusal = () => new ContractHttpError("FORBIDDEN", 403, "x", "LEGAL_REACCEPTANCE_REQUIRED");
    // W10 (P2-M20): the sentence is a plain link to the signed-in home page, whose accept screen L4 shows.
    const expectReacceptLink = (): void => {
      const link = container.querySelector<HTMLAnchorElement>('.note[role="status"] a');
      expect(link?.textContent).toBe(reaccept);
      expect(link?.getAttribute("href")).toBe("/");
    };
    // The upgrade quote (refused before any quote is priced).
    client.quoteSubscriptionUpgrade.mockRejectedValueOnce(refusal());
    await render();
    await click("Change plan");
    await click("Upgrade to Pro");
    expect(text()).toContain(reaccept);
    expectReacceptLink();
    expect(upgradeButton()).toBeUndefined();
    // The upgrade itself.
    act(() => root.unmount());
    root = createRoot(container);
    client.quoteSubscriptionUpgrade.mockResolvedValueOnce({
      quote_ref: "44444444-4444-4444-8444-444444444444", plan_id: "PRO", net: "30.00", tax: "6.30", total: "36.30", currency: "USD",
      tax_name: "TVA", tax_rate_basis_points: 2100, tax_country: "RO", recurring_total: "60.50",
      renews_on: "2026-10-29T10:00:00.000Z", expires_at: "2026-10-03T12:30:00.000Z"
    });
    client.upgradeSubscription.mockRejectedValueOnce(refusal());
    await render();
    await click("Change plan");
    await click("Upgrade to Pro");
    await upgradeAndPay();
    expect(text()).toContain(reaccept);
    expectReacceptLink();
    expect(text()).not.toContain("still confirming");
    // The downgrade, after its price confirm.
    act(() => root.unmount());
    root = createRoot(container);
    client.getBillingSubscription.mockResolvedValue({ subscription: subscription({ plan_id: "MAX" }) });
    client.downgradeSubscription.mockRejectedValueOnce(refusal());
    await render();
    await click("Change plan");
    await click("Move to Pro at renewal");
    await click("Yes, move to Pro");
    expect(text()).toContain(reaccept);
    expectReacceptLink();
    expect(text()).not.toContain("That didn't work.");
    // The undo of a cancel (P12b gates it: an undo commits the person to renew under the Terms in force).
    act(() => root.unmount());
    root = createRoot(container);
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({ cancel_requested: true, renews_on: null, renewal_total: null, can_revoke_cancel: true })
    });
    client.revokeSubscriptionCancel.mockRejectedValueOnce(refusal());
    await render();
    await click("Undo cancellation");
    expect(text()).toContain(reaccept);
    expectReacceptLink();
    expect(text()).not.toContain("That didn't work.");
  });

  it("words the hourly limit with its own sentence on the upgrade quote, the downgrade and the undo (W10, P2-M19)", async () => {
    const limited = "Too many tries in the last hour. Please try again later.";
    const refusal = () => new ContractHttpError("RATE_LIMITED", 429, "x", "ADMISSION_RATE_LIMITED");
    client.quoteSubscriptionUpgrade.mockRejectedValueOnce(refusal());
    await render();
    await click("Change plan");
    await click("Upgrade to Pro");
    expect(text()).toContain(limited);
    expect(text()).not.toContain("That didn't work.");
    // Only the updated-Terms sentence is a link; every other sentence stays plain text.
    expect(container.querySelector('.note[role="status"] a')).toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    client.getBillingSubscription.mockResolvedValue({ subscription: subscription({ plan_id: "MAX" }) });
    client.downgradeSubscription.mockRejectedValueOnce(refusal());
    await render();
    await click("Change plan");
    await click("Move to Pro at renewal");
    await click("Yes, move to Pro");
    expect(text()).toContain(limited);
    expect(text()).not.toContain("That didn't work.");
    act(() => root.unmount());
    root = createRoot(container);
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({ cancel_requested: true, renews_on: null, renewal_total: null, can_revoke_cancel: true })
    });
    client.revokeSubscriptionCancel.mockRejectedValueOnce(refusal());
    await render();
    await click("Undo cancellation");
    expect(text()).toContain(limited);
    expect(text()).not.toContain("That didn't work.");
  });

  it("W7: an undo refused while the account deletion is pending says so, never 'try again'", async () => {
    client.getBillingSubscription.mockResolvedValue({
      subscription: subscription({ cancel_requested: true, renews_on: null, renewal_total: null, can_revoke_cancel: true })
    });
    client.revokeSubscriptionCancel.mockRejectedValueOnce(new ContractHttpError("SERVER_FAILURE", 409, "x", "ACCOUNT_ERASURE_PENDING"));
    await render();
    await click("Undo cancellation");
    expect(text()).toContain(billingEnglish["billing.checkout.erasurePending"]);
    expect(text()).not.toContain("That didn't work.");
  });

  it("words a closed window and an unknown refund outcome, and never asks to check a password", async () => {
    for (const [failure, sentence] of [
      // Everyone served has the 14 days (owner's decision of 16 November 2026): the sentence names no place where they do not apply.
      [new ContractHttpError("SERVER_FAILURE", 409, "x", "WITHDRAWAL_WINDOW_CLOSED"), "The 14-day withdrawal period has ended. You can still cancel at any time."],
      [new ContractHttpError("NETWORK_FAILURE", 0, "x"), "We're still confirming this with the payment provider."]
    ] as const) {
      act(() => root.unmount());
      root = createRoot(container);
      client.withdrawSubscription.mockRejectedValueOnce(failure);
      await render();
      await click("Withdraw from contract here");
      await click("Confirm withdrawal");
      expect(text(), String(failure.serverCode ?? failure.status)).toContain(sentence);
      expect(text(), String(failure.serverCode ?? failure.status)).not.toContain("password");
      expect(text(), String(failure.serverCode ?? failure.status)).not.toContain("where you live");
    }
  });

  it("tells a person with a failed payment, and one without a plan, what is true", async () => {
    client.getBillingSubscription.mockResolvedValue({ subscription: subscription({ status: "PAST_DUE" }) });
    await render();
    expect(text()).toContain("Your last payment failed. You keep your plan while we try again.");
    expect(button("Change plan")).toBeUndefined();
    act(() => root.unmount());
    root = createRoot(container);
    client.getBillingSubscription.mockResolvedValue({ subscription: null });
    client.getBillingInvoices.mockResolvedValue({ invoices: [] });
    await render();
    expect(text()).toContain("You're on the Free plan.");
    expect(container.querySelector('a[href="/pricing"]')?.textContent).toBe("Choose a plan");
    expect(text()).toContain("No invoices yet.");
  });

  it("words no plan from a failed first read: a 5xx, a network failure, a 401 or a 429 shows nothing and asks for no invoices", async () => {
    for (const failure of [
      new ContractHttpError("SERVER_FAILURE", 503, "x"),
      new ContractHttpError("NETWORK_FAILURE", 0, "x"),
      // Local mode: a dead session's 401 comes before billing-off's 404, so not even a billing heading may show.
      new ContractHttpError("SESSION_REQUIRED", 401, "x"),
      new ContractHttpError("RATE_LIMITED", 429, "x")
    ]) {
      const label = String(failure.status);
      act(() => root.unmount());
      root = createRoot(container);
      client.getBillingSubscription.mockReset();
      client.getBillingInvoices.mockClear();
      client.getBillingSubscription.mockRejectedValue(failure);
      await render();
      expect(container.innerHTML, label).toBe("");
      expect(client.getBillingInvoices, label).not.toHaveBeenCalled();
    }
  });

  it("keeps the plan just read when only the invoices fail, and never says 'No invoices yet.' or 'Free' for it", async () => {
    client.getBillingInvoices.mockRejectedValue(new ContractHttpError("SERVER_FAILURE", 503, "x"));
    await render();
    expect(text()).toContain("Plan: Plus");
    expect(text()).toContain("That didn't work. Please try again.");
    for (const label of ["Change plan", "Cancel", "Withdraw from contract here"]) expect(button(label), label).toBeDefined();
    expect(text()).not.toContain("You're on the Free plan.");
    expect(text()).not.toContain("No invoices yet.");
    expect(container.querySelector('a[href="/pricing"]')).toBeNull();
  });

  it("keeps the last plan and invoices the server named when a later read fails", async () => {
    const signedIn = holdSessionCookies();
    onTestFinished(() => signedIn.drop());
    await render();
    client.getBillingSubscription.mockRejectedValue(new ContractHttpError("SERVER_FAILURE", 503, "x"));
    await click("Cancel");
    await click("Yes, cancel");
    expect(client.cancelSubscription).toHaveBeenCalledTimes(1);
    expect(text()).toContain("Plan: Plus");
    // The cancel went through: only the reading failed, and it is repeated by itself (settings-change-worked.test.tsx).
    expect(text()).not.toContain("That didn't work. Please try again.");
    expect(text()).toContain("We lost touch for a moment. Trying again…");
    expect(invoiceRow("DBAI 0042")).toEqual(["DBAI 0042", "1 October 2026", "$24.20"]);
    expect(text()).not.toContain("You're on the Free plan.");
  });
});
