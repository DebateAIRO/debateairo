// @vitest-environment jsdom
/**
 * Flicker pass, 2 Jan 2027: the payment pages and /export start with what the server already knows, and a shown
 * message stays until its answer replaces it. Each test names what moved or blinked before.
 */
import { act, type ReactElement } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { CancelFlow, type CancelClient } from "../../apps/ui/components/billing/CancelFlow.js";
import { CardChangeFlow, type CardChangeClient } from "../../apps/ui/components/billing/CardChangeFlow.js";
import { ChargeStatusPoller } from "../../apps/ui/components/billing/ChargeStatusPoller.js";
import { CheckoutReturnStatus } from "../../apps/ui/components/billing/ChargeOutcome.js";
import { CheckoutFlow, type CheckoutClient } from "../../apps/ui/components/billing/CheckoutFlow.js";
import { ExportDownloadClient } from "../../apps/ui/components/ExportDownloadClient.js";
import { LINK_ARRIVING } from "../../apps/ui/components/auth/linkArrival.js";
import { cardPageFacts } from "../../apps/ui/lib/billing/cardPage.js";
import { countryChoices } from "../../apps/ui/lib/billing/countries.js";
import { exportArrivalCode } from "../../apps/ui/lib/exportArrival.js";
import { EXPORT_LINK_OUTCOME_KEY, PENDING_EXPORT_KEY } from "../../apps/ui/lib/dataExportPending.js";
import billingEnglish from "../../apps/ui/messages/en/billing.json" with { type: "json" };
import settingsEnglish from "../../apps/ui/messages/en/settings.json" with { type: "json" };
import { holdSessionCookies } from "../support/sessionCookie.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const EN = billingEnglish as Readonly<Record<string, string>>;
const REF = "0123456789abcdef0123456789abcdef";
const TOKEN = "t".repeat(43);
const CONSENT = { version: "consent-1", sha256: "a".repeat(64) };
const CONSENTS = { renewal: CONSENT, immediateStart: CONSENT };
const QUOTE = {
  quote_ref: "11111111-1111-4111-8111-111111111111", plan_id: "PLUS", net: "20.00", tax: "3.80", total: "23.80",
  currency: "EUR", tax_name: "MwSt.", tax_rate_bp: 1900, tax_country: "DE", tax_region: null, tax_status: "TAXABLE",
  country: "DE", ip_country: "DE", country_confirm_needed: false, address_required: false,
  renews_on: "2026-10-29T10:00:00.000Z", withdrawal_days: 14, expires_at: "2026-09-29T10:30:00.000Z"
};

let root: Root | null = null;
let host: HTMLDivElement;
beforeEach(() => {
  holdSessionCookies();
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  for (const mark of ["data-link-arriving", "data-export-arriving"]) document.documentElement.removeAttribute(mark);
  vi.restoreAllMocks();
});
async function settle(): Promise<void> {
  for (let hop = 0; hop < 6; hop += 1) await act(async () => { await Promise.resolve(); });
}
async function mount(view: ReactElement): Promise<void> {
  root = createRoot(host);
  await act(async () => { root!.render(view); });
  await settle();
}
/** The server's page, then the browser over it; any difference between the two is a full redraw, and fails the test. */
async function hydrate(view: ReactElement): Promise<string> {
  host.innerHTML = renderToString(view);
  const served = host.innerHTML;
  const mismatch = vi.fn();
  await act(async () => { root = hydrateRoot(host, view, { onRecoverableError: mismatch }); });
  await settle();
  expect(mismatch).not.toHaveBeenCalled();
  return served;
}
function later<T>() {
  let resolve!: (value: T) => void, reject!: (failure: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const type = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

describe("/checkout", () => {
  const flow = (client: Partial<Record<keyof CheckoutClient, unknown>>, connectionCountry: string | null = null) =>
    <CheckoutFlow planId="PLUS" locale="en" catalog={billingEnglish} consents={CONSENTS} countries={countryChoices("en")}
      connectionCountry={connectionCountry} client={client as unknown as CheckoutClient} navigate={vi.fn()} goToPayment={vi.fn()} />;

  it("lists the countries it is given, never names of its own: the server and a browser name some places differently", async () => {
    const view = <CheckoutFlow planId="PLUS" locale="en" catalog={billingEnglish} consents={CONSENTS}
      countries={[{ code: "HK", label: "As the server says" }]} client={{ createBillingQuote: vi.fn(() => new Promise(() => {})) } as unknown as CheckoutClient} />;
    await hydrate(view);
    expect([...host.querySelectorAll("#checkout-country option")].map((option) => option.textContent)).toContain("As the server says");
    expect(host.querySelectorAll("#checkout-country option").length).toBeLessThanOrEqual(2);
  });

  it("has the connection's country and its county row from the server's page on; the first quote still names no country", async () => {
    const createBillingQuote = vi.fn(async () => ({ ...QUOTE, country: "RO", ip_country: "RO", address_required: true }));
    const served = await hydrate(flow({ createBillingQuote }, "RO"));
    const first = new DOMParser().parseFromString(served, "text/html");
    expect(first.querySelector<HTMLOptionElement>("#checkout-country option[selected]")?.value).toBe("RO");
    expect(first.querySelector("#checkout-region")).not.toBeNull();
    expect(first.querySelector<HTMLInputElement>("#checkout-phone")?.value.trim()).toBe("+40");
    expect(createBillingQuote.mock.calls).toEqual([[{ plan_id: "PLUS" }]]);
  });

  it("keeps a county picked while the first quote was on its way, and follows the quote where it names another country", async () => {
    const answer = later<typeof QUOTE>();
    const createBillingQuote = vi.fn(() => answer.promise);
    await mount(flow({ createBillingQuote }, "RO"));
    const region = host.querySelector<HTMLSelectElement>("#checkout-region")!;
    await act(async () => { region.value = "Cluj"; region.dispatchEvent(new Event("change", { bubbles: true })); });
    answer.resolve({ ...QUOTE, country: "RO", ip_country: "RO" });
    await settle();
    expect(host.querySelector<HTMLSelectElement>("#checkout-region")!.value).toBe("Cluj");
    act(() => root!.unmount());
    await mount(flow({ createBillingQuote: vi.fn(async () => QUOTE) }, "RO"));
    expect(host.querySelector<HTMLSelectElement>("#checkout-country")!.value).toBe("DE");
    expect(host.querySelector("#checkout-region")).toBeNull();
  });

  it("keeps a refusal on the page until the next answer, and announces a second one in the same words", async () => {
    const second = later<typeof QUOTE>();
    const third = later<typeof QUOTE>();
    const refused = new ContractHttpError("SERVER_FAILURE", 503, "Unavailable");
    const createBillingQuote = vi.fn().mockResolvedValueOnce(QUOTE).mockRejectedValueOnce(refused)
      .mockReturnValueOnce(second.promise).mockReturnValueOnce(third.promise);
    await mount(flow({ createBillingQuote }, "DE"));
    for (const [id, value] of [["firstName", "Anna"], ["lastName", "Schmidt"], ["phone", "+4915112345678"], ["street", "Weg 1"], ["city", "Berlin"], ["postalCode", "10115"]] as const) {
      await type(host.querySelector<HTMLInputElement>(`#checkout-${id}`)!, value);
    }
    const price = [...host.querySelectorAll("button")].find((button) => button.textContent === EN["billing.checkout.showPrice"])!;
    const alert = () => host.querySelector('[role="alert"]');
    const note = () => host.textContent!.includes(EN["billing.checkout.priceClearedTitle"]!);
    expect(note()).toBe(true);
    const press = async () => { await act(async () => { price.click(); }); };
    await press();
    await settle();
    const first = alert();
    expect(first).not.toBeNull();
    await press();
    expect(createBillingQuote).toHaveBeenCalledTimes(3);
    expect(alert()).toBe(first);
    second.reject(refused);
    await settle();
    expect(alert()?.textContent).toBe(first!.textContent);
    expect(alert()).not.toBe(first);
    await press();
    third.resolve(QUOTE);
    await settle();
    expect(alert()).toBeNull();
    expect(note()).toBe(false);
  });
});

describe("a payment's outcome", () => {
  it("is in the server's page when the payment is settled by then, and is never asked about again", async () => {
    const getBillingCharge = vi.fn();
    const onSettled = vi.fn();
    await hydrate(<ChargeStatusPoller chargeRef={REF} catalog={billingEnglish} client={{ getBillingCharge }} onSettled={onSettled}
      initial={{ state: "SUCCEEDED", reason_code: null, kind: "INITIAL" } as never} successText="PAID" failureText="REFUSED"
      render={(status) => <p data-state={status.state}>{status.text}</p>} />);
    expect(host.querySelector("[data-state]")?.outerHTML).toBe('<p data-state="SUCCEEDED">PAID</p>');
    expect(getBillingCharge).not.toHaveBeenCalled();
    expect(onSettled.mock.calls).toEqual([["SUCCEEDED"]]);
    const html = renderToString(<CheckoutReturnStatus chargeRef={REF} catalog={billingEnglish} initial={{ state: "SUCCEEDED", reason_code: null, kind: "INITIAL" } as never} />);
    expect(html).toContain('data-charge-state="SUCCEEDED"');
    expect(html).toMatch(/^<div class="rise"/u);
  });

  it("that comes after the wait keeps the card and lets only what it says arrive", async () => {
    const answer = later<{ state: string; reason_code: null; kind: string }>();
    const client = { getBillingCharge: vi.fn(() => answer.promise), startCardChange: vi.fn(), getBillingCardDetails: vi.fn(), getBillingSubscription: vi.fn() };
    await mount(<CardChangeFlow catalog={billingEnglish} locale="en" renewalConsent={CONSENT} returnedChargeRef={REF}
      initialCharge={{ state: "PENDING", reason_code: null, kind: "CARD_CHANGE" } as never} client={client as unknown as CardChangeClient} />);
    const region = host.querySelector('.rise > [role="status"][data-charge-state="PENDING"]')!;
    const panel = region.querySelector(".says");
    expect(client.getBillingCharge).toHaveBeenCalledTimes(1);
    answer.resolve({ state: "SUCCEEDED", reason_code: null, kind: "CARD_CHANGE" });
    await settle();
    expect(host.querySelector('.co-settled > [role="status"][data-charge-state="SUCCEEDED"]')).toBe(region);
    expect(region.querySelector(".says")).toBe(panel);
  });
});

describe("/settings/card", () => {
  const stored = { country: "RO", region: "Cluj", first_name: "Ana", last_name: "Pop", phone: "+40712345678", street: "Strada 1", city: "Cluj-Napoca", postal_code: "400001" };
  const client = () => ({ getBillingCardDetails: vi.fn(), getBillingSubscription: vi.fn(), startCardChange: vi.fn(), getBillingCharge: vi.fn() });

  it("has its form, filled in, in the server's page, and asks for nothing twice", async () => {
    const calls = client();
    const facts = cardPageFacts("en", stored as never, { renewal_total: "24.20", currency: "USD", cancel_requested: false } as never);
    await hydrate(<CardChangeFlow catalog={billingEnglish} locale="en" renewalConsent={CONSENT} initial={facts} client={calls as unknown as CardChangeClient} />);
    expect(host.querySelector<HTMLInputElement>("#card-firstName")!.value).toBe("Ana");
    expect(host.querySelector<HTMLInputElement>("#card-city")!.value).toBe("Cluj-Napoca");
    expect(host.querySelector("#card-country")!.textContent).toBe("Romania");
    expect(host.textContent).toContain(EN["billing.consent.renewal"]!.replace("{total}", "$24.20"));
    expect(calls.getBillingCardDetails).not.toHaveBeenCalled();
    expect(calls.getBillingSubscription).not.toHaveBeenCalled();
  });

  it("says there is no plan from the server's page on", async () => {
    const calls = client();
    const served = await hydrate(<CardChangeFlow catalog={billingEnglish} locale="en" renewalConsent={CONSENT} initial="NOT_SUBSCRIBED" client={calls as unknown as CardChangeClient} />);
    expect(served).toContain('role="alert"');
    expect(new DOMParser().parseFromString(served, "text/html").querySelector('[role="alert"]')!.textContent).toContain(EN["billing.card.notSubscribed"]);
    expect(calls.getBillingCardDetails).not.toHaveBeenCalled();
  });
});

describe("/cancel", () => {
  const flow = (client: Record<string, unknown>) => <CancelFlow catalog={billingEnglish} client={client as unknown as CancelClient} />;

  it("opened from the emailed link shows the confirm step before the browser paints, then lets the page be seen", () => {
    window.history.replaceState({ next: `/cancel#token=${TOKEN}` }, "", `/cancel#token=${TOKEN}`);
    document.documentElement.setAttribute(LINK_ARRIVING, "");
    root = createRoot(host);
    // Read at once after the first render: a passive effect would still show the email form here.
    act(() => { root!.render(flow({})); });
    expect(host.querySelector('input[type="email"]')).toBeNull();
    expect(host.querySelector(".pcn-flow")).not.toBeNull();
    expect(document.documentElement.hasAttribute(LINK_ARRIVING)).toBe(false);
    // The token is out of the address and of what Next wrote on the entry; the rest stays (Back to this page needs it).
    expect(window.location.hash).toBe("");
    expect(window.history.state).toEqual({ next: "/cancel" });
  });

  it("keeps a refusal on the page until the next answer", async () => {
    const second = later<void>();
    const refused = new ContractHttpError("SERVER_FAILURE", 503, "Unavailable");
    const requestCancelLink = vi.fn().mockRejectedValueOnce(refused).mockReturnValueOnce(second.promise);
    await mount(flow({ requestCancelLink }));
    await type(host.querySelector<HTMLInputElement>('input[type="email"]')!, "ana@example.com");
    const submit = async () => { await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
    await submit();
    const first = host.querySelector('[role="alert"]');
    expect(first).not.toBeNull();
    await submit();
    expect(requestCancelLink).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[role="alert"]')).toBe(first);
    second.resolve();
    await settle();
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});

describe("/export", () => {
  const arrive = (cookie: string, hash: string) => {
    const replace = vi.fn();
    // The page's inline script as the browser runs it, over stand-ins for the two things jsdom will not let it touch.
    new Function("location", "document", "sessionStorage", exportArrivalCode("__Host-debateai-csrf"))(
      { hash, replace }, { documentElement: document.documentElement, cookie }, sessionStorage);
    return replace;
  };
  const mark = () => document.documentElement.getAttribute("data-export-arriving");

  it("has the bare visit's card in the server's page, and no mark holds it back", async () => {
    expect(arrive("", "")).not.toHaveBeenCalled();
    expect(mark()).toBeNull();
    const served = await hydrate(<ExportDownloadClient catalog={settingsEnglish} client={{ downloadDataExport: vi.fn() } as never} />);
    expect(served).toContain('data-export-view="noLink"');
  });

  it("holds that card back where another view is coming, and goes to sign-in at once with a good link and no session", () => {
    expect(arrive("a=b; __Host-debateai-csrf=c", `#${TOKEN}`)).not.toHaveBeenCalled();
    expect(mark()).toBe("");
    expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBeNull();
    sessionStorage.setItem(EXPORT_LINK_OUTCOME_KEY, "invalid");
    expect(arrive("a=b", "#broken")).not.toHaveBeenCalled();
    expect(mark()).toBe("");
    expect(arrive("a=b", `#${TOKEN}`).mock.calls).toEqual([["/login?next=/export"]]);
    expect(mark()).toBe("leaving");
    expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBe(TOKEN);
    expect(sessionStorage.getItem(EXPORT_LINK_OUTCOME_KEY)).toBeNull();
    // A link kept earlier in this tab, still with no session.
    expect(arrive("", "").mock.calls).toEqual([["/login?next=/export"]]);
  });

  it("starts nothing itself while the script's own journey to sign-in is under way", async () => {
    sessionStorage.setItem(PENDING_EXPORT_KEY, TOKEN);
    document.documentElement.setAttribute("data-export-arriving", "leaving");
    const downloadDataExport = vi.fn(() => new Promise(() => {}));
    await mount(<ExportDownloadClient catalog={settingsEnglish} client={{ downloadDataExport } as never} />);
    expect(downloadDataExport).not.toHaveBeenCalled();
    expect(document.documentElement.getAttribute("data-export-arriving")).toBe("leaving");
  });

  it("keeps the card of the last link until a new link's answer is here", async () => {
    sessionStorage.setItem(EXPORT_LINK_OUTCOME_KEY, "invalid");
    const answer = later<never>();
    await mount(<ExportDownloadClient catalog={settingsEnglish} client={{ downloadDataExport: vi.fn(() => answer.promise) } as never} />);
    const card = host.querySelector('[data-export-view="invalid"]')!;
    window.history.replaceState({ next: `/export#${TOKEN}` }, "", `/export#${TOKEN}`);
    await act(async () => { window.dispatchEvent(new Event("hashchange")); });
    expect(host.querySelector("[data-export-view]")).toBe(card);
    expect(card.getAttribute("aria-busy")).toBe("true");
    expect(window.location.hash).toBe("");
    expect(window.history.state).toEqual({ next: "/export" });
    answer.reject(new ContractHttpError("HTTP_ERROR", 410, "gone", "EXPORT_LINK_INVALID"));
    await settle();
    expect(host.querySelector("[data-export-view]")).toBe(card);
    expect(card.hasAttribute("aria-busy")).toBe(false);
  });
});
