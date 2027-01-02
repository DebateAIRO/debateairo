// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SERVED_REGION_COUNTRIES } from "@debateai/kernel";
import { PricingPlaceForm } from "../../apps/ui/components/billing/PricingPlaceForm.js";
import authEnglish from "../../apps/ui/messages/en/auth.json" with { type: "json" };
import billingEnglish from "../../apps/ui/messages/en/billing.json" with { type: "json" };

/**
 * Terms §12: the pricing page's place form is sign-up's own country picker (one searchable list of the countries we serve),
 * and no postal code: in the US and Canada the cards show our price before tax and the checkout adds the tax.
 */
type Place = Readonly<{ country: string | null; status: string }>;

let root: Root;
let host: HTMLDivElement;
const query = <T extends Element>(selector: string): T | null => host.querySelector<T>(selector);

async function mount(place: Place): Promise<void> {
  await act(async () => root.render(
    <PricingPlaceForm key={JSON.stringify(place)}
      catalog={billingEnglish} regionCatalog={authEnglish} locale="en"
      place={place as Parameters<typeof PricingPlaceForm>[0]["place"]}
    />
  ));
}
async function click(selector: string): Promise<void> {
  const target = query<HTMLElement>(selector);
  expect(target, `missing ${selector}`).not.toBeNull();
  await act(async () => target!.click());
}
async function pick(code: string): Promise<void> {
  await click("#pricing-region-trigger");
  // The picker opens on one searchable list of every country, as at sign-up.
  await click(`.regionCountry[data-code="${code}"]`);
}
const sentCountry = () => query<HTMLInputElement>('input[type="hidden"][name="country"]')?.value ?? null;
const submit = () => query<HTMLButtonElement>('[data-pricing-place] button[type="submit"]')!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("Terms §12 the pricing page's place picker", () => {
  it("is sign-up's region picker, labelled for the pricing page, with no state select", async () => {
    await mount({ country: null, status: "COUNTRY_NEEDED" });
    expect(query('label[for="pricing-region-trigger"]')?.textContent).toBe(billingEnglish["billing.checkout.country"]);
    expect(query("#signup-region-trigger")).toBeNull();
    expect(sentCountry()).toBeNull();
    expect(submit().disabled).toBe(true);
    await click("#pricing-region-trigger");
    // One searchable list of every country we serve, as at sign-up.
    expect(host.querySelector("#pricing-region-search")).not.toBeNull();
    expect([...host.querySelectorAll(".regionCountry")].length).toBe(SERVED_REGION_COUNTRIES.length);
    await click('.regionCountry[data-code="DE"]');
    expect(query("#pricing-region-value")?.textContent).toBe("Germany");
    // The row keeps the shape it was pressed in (flicker pass, 2 Jan 2027): only the picked name turns to ink.
    expect(query("form")?.className).toBe("pl-place pl-placeNone pl-picked");
    expect(sentCountry()).toBe("DE");
    expect(submit().disabled).toBe(false);
    expect(query("#pricing-postal-code")).toBeNull();
    // Sign-up's state select never shows here, nor a postal code: the US is priced before tax.
    await pick("US");
    expect(query("#pricing-region-state")).toBeNull();
    expect(query("#pricing-postal-code")).toBeNull();
  });

  it("asks no postal code for the US or Canada: it sends the country alone", async () => {
    await mount({ country: "US", status: "TAX_AT_PAYMENT" });
    expect(sentCountry()).toBe("US");
    expect(host.querySelector('[name="postal_code"]')).toBeNull();
    await pick("CA");
    expect([sentCountry(), host.querySelector('[name="postal_code"]')]).toEqual(["CA", null]);
  });

  it("starts from the priced place, even a country its grid does not list, and sends it again", async () => {
    await mount({ country: "US", status: "TAX_AT_PAYMENT" });
    expect(sentCountry()).toBe("US");
    // A connection's country outside the countries we serve: the picker names it, as the cards do.
    await mount({ country: "PR", status: "PRICED" });
    expect([query("#pricing-region-value")?.textContent, sentCountry(), submit().disabled]).toEqual(["Puerto Rico", "PR", false]);
    // A priced country we do not serve opens on the full list of those we do, never on an empty one.
    await mount({ country: "BR", status: "PRICED" });
    expect([query("#pricing-region-value")?.textContent, sentCountry()]).toEqual(["Brazil", "BR"]);
    await click("#pricing-region-trigger");
    expect([...host.querySelectorAll(".regionCountry")].length).toBe(SERVED_REGION_COUNTRIES.length);
    expect(host.querySelector('.regionCountry[data-code="BR"]')).toBeNull();
  });

  it("sends the country once: with scripts, the picker's field only", async () => {
    await mount({ country: "DE", status: "PRICED" });
    const form = query<HTMLFormElement>("[data-pricing-place]")!;
    expect([...new FormData(form).getAll("country")]).toEqual(["DE"]);
    await pick("RO");
    expect([...new FormData(form).getAll("country")]).toEqual(["RO"]);
  });
});
