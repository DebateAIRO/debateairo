import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: null as string | null,
  locale: "en",
  billingOn: true,
  testMode: false,
  ageOwed: false,
  sessionLive: true,
  connection: null as string | null,
  charge: null as Record<string, unknown> | null,
  chargeAskedWith: [] as string[][],
  sessionCheckedWith: [] as string[],
  ageAskedWith: [] as string[],
  consentMissingFor: null as string | null,
  marks: { netopia: false, visa: false, mastercard: false },
  netopiaLogo: null as string | null,
  flowProps: [] as Record<string, unknown>[],
  pollerProps: [] as Record<string, unknown>[]
}));

vi.mock("next/headers", async () => {
  const { LOCALE_COOKIE } = await import("../../apps/ui/lib/i18n/locales.js");
  const { NONCE_REQUEST_HEADER } = await import("../../apps/ui/content-security-policy.mjs");
  return {
    cookies: async () => ({
      get: (name: string) => name === "__Host-debateai-session" && mocks.session !== null
        ? { value: mocks.session }
        : name === LOCALE_COOKIE ? { value: mocks.locale } : undefined
    }),
    headers: async () => new Headers({
      "user-agent": "checkout-page-test", [NONCE_REQUEST_HEADER]: "AAAAAAAAAAAAAAAAAAAAAA==",
      "accept-language": "de-DE,de;q=0.9,en;q=0.8"
    })
  };
});
vi.mock("@/lib/billing/serverBilling", () => ({
  billingIsOn: async () => mocks.billingOn,
  billingState: async () => ({ on: mocks.billingOn, testMode: mocks.testMode }),
  sessionConfirmed: async (sessionToken: string) => { mocks.sessionCheckedWith.push(sessionToken); return mocks.sessionLive; },
  ageConfirmationOwed: async (sessionToken: string) => { mocks.ageAskedWith.push(sessionToken); return mocks.ageOwed; },
  connectionCountry: async () => mocks.connection,
  chargeNow: async (...asked: string[]) => { mocks.chargeAskedWith.push(asked); return mocks.charge; }
}));
// The marks and NETOPIA's hosted logo are read from the server's settings; the flow and the footer get the same answer.
// The two settings readers are stand-ins; the footer's pure helper for the dark-background logo stays the real one.
vi.mock("@/lib/billing/paymentMarks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/billing/paymentMarks")>()),
  availablePaymentMarks: () => mocks.marks,
  netopiaLogoAddress: () => mocks.netopiaLogo
}));
vi.mock("@/components/billing/CheckoutFlow", () => ({
  CheckoutFlow: (props: Record<string, unknown>) => { mocks.flowProps.push(props); return null; }
}));
vi.mock("@/components/billing/ChargeStatusPoller", () => ({
  ChargeStatusPoller: (props: Record<string, unknown>) => { mocks.pollerProps.push(props); return null; }
}));
vi.mock("@debateai/legal-manifest", () => ({
  currentDocument: (kind: string, locale: string) => locale === mocks.consentMissingFor
    ? null
    : { version: `${kind}@${locale}`, sha256: "c".repeat(64) }
}));

import CheckoutPage from "../../apps/ui/app/checkout/page.js";
import CheckoutReturnPage from "../../apps/ui/app/checkout/return/page.js";
import { readNotFoundCalls, readRedirects, resetNotFoundCalls, resetRedirects } from "./stubs/next-navigation.js";

beforeEach(() => {
  mocks.session = null;
  mocks.locale = "en";
  mocks.billingOn = true;
  mocks.testMode = false;
  mocks.ageOwed = false;
  mocks.sessionLive = true;
  mocks.connection = null;
  mocks.charge = null;
  mocks.chargeAskedWith = [];
  mocks.sessionCheckedWith = [];
  mocks.ageAskedWith = [];
  mocks.consentMissingFor = null;
  mocks.marks = { netopia: false, visa: false, mastercard: false };
  mocks.netopiaLogo = null;
  mocks.flowProps = [];
  mocks.pollerProps = [];
  resetRedirects();
  resetNotFoundCalls();
});

describe("P19 /checkout and /checkout/return", () => {
  it("sends a signed-out person to sign in and back to the same plan", async () => {
    await expect(CheckoutPage({ searchParams: Promise.resolve({ plan: "PRO" }) })).rejects.toThrow("NEXT_REDIRECT");
    expect(readRedirects()).toEqual(["/login?next=%2Fcheckout%3Fplan%3DPRO"]);
  });

  it("sends an account that still owes its one-time age check to the age gate first, and back to the same plan (R3-2)", async () => {
    mocks.session = "t".repeat(43);
    mocks.ageOwed = true;
    await expect(CheckoutPage({ searchParams: Promise.resolve({ plan: "PRO" }) })).rejects.toThrow("NEXT_REDIRECT");
    // The age gate's own interstitial and its own return path (ageConfirmationHref over the allow-listed /checkout).
    expect(readRedirects()).toEqual(["/?next=%2Fcheckout%3Fplan%3DPRO"]);
    expect(mocks.ageAskedWith).toEqual(["t".repeat(43)]);
    expect(mocks.flowProps).toHaveLength(0);
  });

  it("hands the flow the plan and the consent pairs of the reader's locale, and nothing of a card form", async () => {
    mocks.session = "t".repeat(43);
    mocks.locale = "ro";
    renderToStaticMarkup(await CheckoutPage({ searchParams: Promise.resolve({ plan: "PLUS" }) }));
    expect(mocks.flowProps).toHaveLength(1);
    expect(mocks.flowProps[0]).toMatchObject({
      planId: "PLUS",
      locale: "ro",
      consents: {
        renewal: { version: "CONSENT_RENEWAL@ro", sha256: "c".repeat(64) },
        immediateStart: { version: "CONSENT_IMMEDIATE_START@ro", sha256: "c".repeat(64) }
      }
    });
    // The country comes from the connection, never from the browser's language (German here): the page's own read of it,
    // and P8b's first quote.
    expect(mocks.flowProps[0]).toMatchObject({ connectionCountry: null });
    expect(Object.keys(mocks.flowProps[0]!)).not.toContain("suggestedCountry");
    expect(Object.keys(mocks.flowProps[0]!)).not.toContain("sdkOrigin");
  });

  it("hands the flow the connection's country and the country list, named and sorted for the reader (flicker pass, 2 Jan 2027)", async () => {
    mocks.session = "t".repeat(43);
    mocks.locale = "ro";
    mocks.connection = "FR";
    renderToStaticMarkup(await CheckoutPage({ searchParams: Promise.resolve({ plan: "PLUS" }) }));
    expect(mocks.flowProps[0]?.connectionCountry).toBe("FR");
    const countries = mocks.flowProps[0]?.countries as readonly { code: string; label: string }[];
    expect(countries).toHaveLength(249);
    expect(countries.find(({ code }) => code === "FR")?.label).toBe("Franța");
    expect(countries.map(({ label }) => label)).toEqual(countries.map(({ label }) => label).sort((left, right) => left.localeCompare(right, "ro")));
  });

  it("reads the payment marks on the server and hands them to the flow, NETOPIA's beside the card marks (N25b)", async () => {
    mocks.session = "t".repeat(43);
    mocks.marks = { netopia: true, visa: false, mastercard: true };
    const html = renderToStaticMarkup(await CheckoutPage({ searchParams: Promise.resolve({ plan: "PLUS" }) }));
    expect(mocks.flowProps[0]?.paymentMarks).toEqual({ netopia: true, visa: false, mastercard: true });
    // The footer under the flow shows the same two.
    expect(html).toContain('src="/payment-marks/netopia.svg"');
    expect(html).toContain('src="/payment-marks/mastercard.svg"');
    expect(html).not.toContain('src="/payment-marks/visa.svg"');
  });

  it("hands the flow NETOPIA's hosted logo when its setting is set, and the footer under the flow shows it instead of the marks", async () => {
    mocks.session = "t".repeat(43);
    mocks.marks = { netopia: true, visa: true, mastercard: true };
    renderToStaticMarkup(await CheckoutPage({ searchParams: Promise.resolve({ plan: "PLUS" }) }));
    expect(mocks.flowProps[0]?.netopiaLogo).toBeNull();
    // A made-up shop id: the real one is never in the repository.
    mocks.netopiaLogo = "https://mny.ro/np-black-0.svg?id=123456";
    const html = renderToStaticMarkup(await CheckoutPage({ searchParams: Promise.resolve({ plan: "PLUS" }) }));
    expect(mocks.flowProps[1]?.netopiaLogo).toBe("https://mny.ro/np-black-0.svg?id=123456");
    expect(html).toContain('src="https://mny.ro/np-black-0.svg?id=123456"');
    expect(html).toContain('src="https://mny.ro/np-white-0.svg?id=123456"');
    expect(html).not.toContain('src="/payment-marks/');
  });

  it("tells the flow payments are test-only exactly while the plans list names NETOPIA's sandbox", async () => {
    mocks.session = "t".repeat(43);
    mocks.testMode = true;
    renderToStaticMarkup(await CheckoutPage({ searchParams: Promise.resolve({ plan: "PLUS" }) }));
    mocks.testMode = false;
    renderToStaticMarkup(await CheckoutPage({ searchParams: Promise.resolve({ plan: "PLUS" }) }));
    expect(mocks.flowProps.map((props) => props.testMode)).toEqual([true, false]);
  });

  it("is not found while billing is off, for the checkout and its return page alike", async () => {
    mocks.session = "t".repeat(43);
    mocks.billingOn = false;
    await expect(CheckoutPage({ searchParams: Promise.resolve({ plan: "PLUS" }) })).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(CheckoutReturnPage({ searchParams: Promise.resolve({ charge: "0".repeat(32) }) })).rejects.toThrow("NEXT_NOT_FOUND");
    expect(readNotFoundCalls()).toBe(2);
    expect(mocks.flowProps).toHaveLength(0);
  });

  it("refuses an unknown or free plan in words, with a way back to the plans", async () => {
    mocks.session = "t".repeat(43);
    for (const plan of ["FREE", "GOLD", undefined]) {
      const html = renderToStaticMarkup(await CheckoutPage({ searchParams: Promise.resolve(plan === undefined ? {} : { plan }) }));
      expect(html).toContain("That plan doesn&#x27;t exist. Choose one on the pricing page.");
      expect(html).toContain('href="/pricing"');
    }
    expect(mocks.flowProps).toHaveLength(0);
  });

  it("never sends another locale's consent pair: without the reader's own pair the flow gets none (P8c would refuse it)", async () => {
    mocks.session = "t".repeat(43);
    mocks.locale = "ro";
    mocks.consentMissingFor = "ro";
    renderToStaticMarkup(await CheckoutPage({ searchParams: Promise.resolve({ plan: "PLUS" }) }));
    expect(mocks.flowProps[0]).toMatchObject({ locale: "ro", consents: null });
  });

  it("hands a German reader the German page and the German consent pairs (the site offers all 35 languages)", async () => {
    mocks.session = "t".repeat(43);
    mocks.locale = "de";
    renderToStaticMarkup(await CheckoutPage({ searchParams: Promise.resolve({ plan: "PLUS" }) }));
    expect(mocks.flowProps).toHaveLength(1);
    expect(mocks.flowProps[0]).toMatchObject({
      planId: "PLUS",
      locale: "de",
      consents: {
        renewal: { version: "CONSENT_RENEWAL@de", sha256: "c".repeat(64) },
        immediateStart: { version: "CONSENT_IMMEDIATE_START@de", sha256: "c".repeat(64) }
      }
    });
  });

  it("never sends another locale's consent pair to a German reader either: without the German pair the flow gets none", async () => {
    mocks.session = "t".repeat(43);
    mocks.locale = "de";
    mocks.consentMissingFor = "de";
    renderToStaticMarkup(await CheckoutPage({ searchParams: Promise.resolve({ plan: "PLUS" }) }));
    expect(mocks.flowProps[0]).toMatchObject({ locale: "de", consents: null });
  });

  it("reads a cookie naming a language the site does not offer as English, consent pairs included", async () => {
    for (const cookie of ["xx", "en-AU"]) {
      mocks.flowProps = [];
      mocks.session = "t".repeat(43);
      mocks.locale = cookie;
      renderToStaticMarkup(await CheckoutPage({ searchParams: Promise.resolve({ plan: "PLUS" }) }));
      expect(mocks.flowProps[0], cookie).toMatchObject({
        locale: "en",
        consents: {
          renewal: { version: "CONSENT_RENEWAL@en", sha256: "c".repeat(64) },
          immediateStart: { version: "CONSENT_IMMEDIATE_START@en", sha256: "c".repeat(64) }
        }
      });
    }
  });

  it("sends an expired or revoked session to sign in, from the checkout and its return page alike (spec §2.10)", async () => {
    mocks.session = "t".repeat(43);
    mocks.sessionLive = false;
    await expect(CheckoutPage({ searchParams: Promise.resolve({ plan: "PRO" }) })).rejects.toThrow("NEXT_REDIRECT");
    const ref = "0123456789abcdef0123456789abcdef";
    await expect(CheckoutReturnPage({ searchParams: Promise.resolve({ charge: ref }) })).rejects.toThrow("NEXT_REDIRECT");
    expect(readRedirects()).toEqual([
      "/login?next=%2Fcheckout%3Fplan%3DPRO",
      `/login?next=%2Fcheckout%2Freturn%3Fcharge%3D${ref}`
    ]);
    expect(mocks.sessionCheckedWith).toEqual(["t".repeat(43), "t".repeat(43)]);
    expect(mocks.ageAskedWith).toHaveLength(0);
    expect(mocks.flowProps).toHaveLength(0);
    expect(mocks.pollerProps).toHaveLength(0);
  });

  it("is not found while billing is off for a signed-out visitor too, with no sign-in redirect (like /pricing)", async () => {
    mocks.billingOn = false;
    await expect(CheckoutPage({ searchParams: Promise.resolve({ plan: "PLUS" }) })).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(CheckoutReturnPage({ searchParams: Promise.resolve({ charge: "0".repeat(32) }) })).rejects.toThrow("NEXT_NOT_FOUND");
    expect(readNotFoundCalls()).toBe(2);
    expect(readRedirects()).toEqual([]);
  });

  it("brings a signed-out visitor with an unknown plan back to plain /checkout, never to a plan they did not pick", async () => {
    for (const plan of ["GOLD", "pro"]) {
      resetRedirects();
      await expect(CheckoutPage({ searchParams: Promise.resolve({ plan }) })).rejects.toThrow("NEXT_REDIRECT");
      expect(readRedirects(), plan).toEqual(["/login?next=%2Fcheckout"]);
    }
  });

  it("the return page polls the server for the charge it names, and only for a well-formed one", async () => {
    mocks.session = "t".repeat(43);
    renderToStaticMarkup(await CheckoutReturnPage({ searchParams: Promise.resolve({ charge: "0123456789abcdef0123456789abcdef" }) }));
    expect(mocks.pollerProps[0]).toMatchObject({ chargeRef: "0123456789abcdef0123456789abcdef" });
    expect(mocks.pollerProps[0]).toMatchObject({ upgradeSuccessText: "Your upgrade is paid. Your new plan has started." });
    // The page's own read of the charge goes with it, asked with the person's session; here it could not be made.
    expect(mocks.chargeAskedWith).toEqual([["t".repeat(43), "0123456789abcdef0123456789abcdef"]]);
    expect(mocks.pollerProps[0]?.initial).toBeNull();
    const bad = renderToStaticMarkup(await CheckoutReturnPage({ searchParams: Promise.resolve({ charge: "../x" }) }));
    expect(bad).toContain("Something went wrong. Please try again.");
    expect(mocks.pollerProps).toHaveLength(1);
    expect(mocks.chargeAskedWith).toHaveLength(1);
    mocks.charge = { state: "SUCCEEDED", reason_code: null, kind: "INITIAL" };
    renderToStaticMarkup(await CheckoutReturnPage({ searchParams: Promise.resolve({ charge: "0123456789abcdef0123456789abcdef" }) }));
    expect(mocks.pollerProps[1]?.initial).toEqual(mocks.charge);
  });
});
