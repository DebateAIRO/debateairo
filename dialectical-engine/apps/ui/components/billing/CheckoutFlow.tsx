"use client";

import { useCaretAtEnd } from "./useCaretAtEnd";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type JSX, type ReactNode, type SelectHTMLAttributes } from "react";
import {
  BUCHAREST_COUNTY, BUCHAREST_SECTORS, ContractHttpError, isRomanianInvoiceLocality, postcodeOptional, ROMANIA_COUNTIES,
  type ContractClient
} from "@debateai/contract";
import { PaymentMarksGroup } from "@/components/SiteFooter";
import { I, Note, Says, State, Tile } from "@/components/ui/kit";
import { useFormAnnouncer } from "@/components/auth/InlineFieldMessage";
import { ageConfirmationHref } from "@/lib/ageConfirmation";
import { focusIsLost } from "@/lib/focusGuard";
import { contractClient } from "@/lib/contractClient";
import { phonePrefill, phoneTyped } from "@/lib/billing/callingCodes";
import { checkoutFailureKey } from "@/lib/billing/checkoutFailure";
import type { CountryChoice } from "@/lib/billing/countries";
import { countryName, formatMoney, planName, renewDayLabel, taxLabel } from "@/lib/billing/format";
import type { PaymentMarks } from "@/lib/billing/paymentMarks";
import type { PaidPlanId } from "@/lib/billing/plans";
import { catalogLocale, type LocaleCode } from "@/lib/i18n/locales";
import { formatNumber, t, type MessageCatalog } from "@/lib/i18n/translate";
import billingEnglish from "@/messages/en/billing.json";
import { BillingDetailsFields, type BillingDetails } from "./BillingDetailsFields";
import { ChargeOutcomeCard, outcomeLook } from "./ChargeOutcome";
import { ChargeStatusPoller } from "./ChargeStatusPoller";

export type CheckoutClient = Pick<ContractClient, "createBillingQuote" | "startBillingCheckout" | "getBillingCharge">
  & Partial<Pick<ContractClient, "readImproveSetting">>;
type Quote = Awaited<ReturnType<ContractClient["createBillingQuote"]>>;
export type ConsentPair = Readonly<{ version: string; sha256: string }>;
export type CheckoutConsents = Readonly<{ renewal: ConsentPair; immediateStart: ConsentPair }>;

/** A31 (h), R-15: the countries whose region the invoice and the tax need (as N18's `addressRequired`). */
const REGION_COUNTRIES: ReadonlySet<string> = new Set(["US", "CA", "RO"]);
const EMPTY_DETAILS: BillingDetails = Object.freeze({ firstName: "", lastName: "", phone: "", street: "", postalCode: "" });
const NO_MARKS: PaymentMarks = Object.freeze({ netopia: false, visa: false, mastercard: false });
/** The fields a price needs, in page order: a refused "Show the full price" goes to the first one still wrong. */
type CheckoutField = "country" | keyof BillingDetails | "region" | "city";
const FIELD_ORDER: readonly CheckoutField[] = ["country", "region", "firstName", "lastName", "phone", "city", "street", "postalCode"];
const FIELD_REQUIRED = "billing.checkout.fieldRequired";
const COMPANY_IDS = ["checkout-company-name", "checkout-company-vat", "checkout-company-address"] as const;

/** Leaves for the age gate's interstitial the way AuthGate does (no history entry back to a page that cannot pay). */
const leaveFor = (href: string): void => { window.location.replace(href); };
/** Spec §2.6.2 step 7: NETOPIA's page is reached by a top-level navigation, never a frame or a fetch. */
const leaveForPayment = (url: string): void => { window.location.assign(url); };

/** The API's SESSION_REQUIRED: the session ended while the page was open (expired, revoked, signed out elsewhere). */
const sessionEnded = (failure: unknown): boolean => failure instanceof ContractHttpError && failure.status === 401;

export function CheckoutFlow({
  planId,
  locale,
  catalog = billingEnglish,
  consents,
  countries,
  connectionCountry = null,
  client = contractClient,
  navigate = leaveFor,
  goToPayment = leaveForPayment,
  paymentMarks = NO_MARKS,
  netopiaLogo = null,
  testMode = false
}: Readonly<{
  planId: PaidPlanId;
  locale: LocaleCode;
  catalog?: MessageCatalog;
  consents: CheckoutConsents | null;
  /** The country list as the server named it (countryChoices): named again here, it would not match the server's page. */
  countries: readonly CountryChoice[];
  /** The connection's country as the page read it, picked from the first paint; null waits for the first quote's. */
  connectionCountry?: string | null;
  client?: CheckoutClient;
  navigate?: (href: string) => void;
  goToPayment?: (url: string) => void;
  /** Spec §2.18 (N25b): the marks the PAYMENT_MARKS_AVAILABLE setting names, read on the server by the page; none by default. */
  paymentMarks?: PaymentMarks;
  /** NETOPIA's hosted logo (the NETOPIA_LOGO_ID setting), read on the server by the page; when set it replaces the marks. */
  netopiaLogo?: string | null;
  /** True while the server's card payments run on NETOPIA's sandbox (the page reads it from the plans list); none by default. */
  testMode?: boolean;
}>) {
  // The connection's country (spec §1.3: pre-filled from the address): the page's own read, or, when that named none,
  // empty until the first quote answers it.
  const [country, setCountry] = useState(connectionCountry ?? "");
  /** The country on screen now, for the first quote's answer, which comes back to the first render's function. */
  const shownCountry = useRef(country);
  shownCountry.current = country;
  const [region, setRegion] = useState("");
  const [city, setCity] = useState("");
  const [details, setDetails] = useState<BillingDetails>(() => ({ ...EMPTY_DETAILS, phone: phonePrefill(country, EMPTY_DETAILS.phone) }));
  const [companyOpen, setCompanyOpen] = useState(false);
  const [companyName, setCompanyName] = useState("");
  const [vatId, setVatId] = useState("");
  const [companyAddress, setCompanyAddress] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [countryConfirmed, setCountryConfirmed] = useState(false);
  const [renewalAccepted, setRenewalAccepted] = useState(false);
  const [immediateAccepted, setImmediateAccepted] = useState(false);
  const [chargeRef, setChargeRef] = useState<string | null>(null);
  const [settled, setSettled] = useState<"SUCCEEDED" | "FAILED" | "TIMED_OUT" | null>(null);
  const [busy, setBusy] = useState(false);
  const [messageKey, setMessageKey] = useState<string | null>(null);
  /** Counts the refusals: each one is a new alert, so a second refusal in the same words is read out again. */
  const [refusals, setRefusals] = useState(0);
  /** The price was taken away by an edit: the form says so until a price is asked again (the design's CheckoutEdited). */
  const [cleared, setCleared] = useState(false);
  /** Set by a press on "Show the full price" while something is missing; each field then says what is wrong with it. */
  const [showErrors, setShowErrors] = useState(false);
  /** Always mounted and polite: the price when it arrives, its removal by an edit, and why a press was refused. */
  const announcer = useFormAnnouncer();
  const started = useRef(false);
  const priceButton = useRef<HTMLButtonElement>(null);
  /** Where the price button stood on the screen when its answer came; null outside that moment. */
  const buttonWas = useRef<number | null>(null);
  const totalSection = useRef<HTMLElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useCaretAtEnd(form);
  /** Bumped by every edit, so a price asked before an edit never shows for the edited details. */
  const edits = useRef(0);
  const name = planName(catalog, planId);
  const romanian = country === "RO";
  const bucharest = romanian && region === BUCHAREST_COUNTY;
  const asksRegion = REGION_COUNTRIES.has(country);
  const postalOptional = country !== "" && postcodeOptional(country);
  const filled = (value: string): string => value.trim();
  // Spec §2.6.1: NETOPIA's cardholder for everyone; SmartBill's county list and, in Bucharest, a sector (P2-M15).
  // A phone still at its pre-filled calling code is not typed: the quote's schema would refuse it before sending.
  const addressComplete = country !== ""
    && [details.firstName, details.lastName, details.street, city].every((value) => filled(value) !== "")
    && phoneTyped(details.phone)
    && (postalOptional || filled(details.postalCode) !== "")
    && (!asksRegion || filled(region) !== "")
    && (!romanian || isRomanianInvoiceLocality(region, city));
  // A company block that is open and started must be whole: half of it would quote a business as a consumer.
  const companyFields = [companyName, vatId, companyAddress].map(filled);
  const companyComplete = companyFields.every((value) => value !== "");
  const companyIncomplete = companyOpen && companyFields.some((value) => value !== "") && !companyComplete;
  // The rules of addressComplete, field by field (a11y repair, 2026-10-15). A Bucharest county with no sector chosen,
  // or a city that is no locality of the county, leaves the city wrong.
  const missing: Partial<Record<CheckoutField, string>> = {};
  if (country === "") missing.country = FIELD_REQUIRED;
  if (filled(details.firstName) === "") missing.firstName = FIELD_REQUIRED;
  if (filled(details.lastName) === "") missing.lastName = FIELD_REQUIRED;
  if (!phoneTyped(details.phone)) missing.phone = "billing.checkout.phoneInvalid";
  if (filled(details.street) === "") missing.street = FIELD_REQUIRED;
  if (!postalOptional && filled(details.postalCode) === "") missing.postalCode = FIELD_REQUIRED;
  if (asksRegion && filled(region) === "") missing.region = FIELD_REQUIRED;
  if (filled(city) === "" || (romanian && filled(region) !== "" && !isRomanianInvoiceLocality(region, city))) missing.city = FIELD_REQUIRED;
  const fieldError = (field: CheckoutField): string | undefined => {
    const key = missing[field];
    return showErrors && key !== undefined ? t(catalog, key) : undefined;
  };
  const companyFieldInvalid = (index: number): boolean => showErrors && companyIncomplete && companyFields[index] === "";

  /**
   * The quote seals the payer and the buyer it was priced for (NETOPIA's payer, the stored profile and every invoice
   * are taken from it), so any edit of a value the quote request sends takes the price away until it is asked again.
   * Called in the handlers, never an effect: the connection's first quote runs changeCountry and must survive it.
   */
  function edited(): void {
    edits.current += 1;
    // The price, the two agreements and the payment button go with it; a screen reader is told so (a11y repair, 2026-10-15).
    if (quote !== null) {
      announcer.announce(t(catalog, "billing.checkout.priceCleared"));
      setCleared(true);
    }
    setQuote(null);
  }

  // The note above the button goes when the price is here. The page is scrolled by the same height before it is painted,
  // so the button just pressed stays under the finger and the price opens below it.
  useLayoutEffect(() => {
    const was = buttonWas.current, now = priceButton.current?.getBoundingClientRect().top;
    buttonWas.current = null;
    if (was === null || now === undefined || now === was || was < 0 || was > window.innerHeight) return;
    window.scrollBy({ top: now - was, behavior: "instant" });
  });

  function refuse(key: string): void {
    setMessageKey(key);
    setRefusals((count) => count + 1);
  }

  function changeCountry(next: string): void {
    // A Romanian sector is no city elsewhere, and a city typed elsewhere is no Romanian locality.
    if ((next === "RO") !== (shownCountry.current === "RO")) setCity("");
    setCountry(next);
    setQuote(null);
    setRegion("");
    setDetails((current) => ({ ...current, phone: phonePrefill(next, current.phone) }));
  }

  /**
   * `fromConnection`: the first quote sends no country (the server's pre-fill); later ones send the whole block. What the
   * last answer left on the page (a refusal above the form, the note that an edit took the price) stays until this
   * answer is here: taken away at the press, it moved the form and the pressed button, and a second refusal moved them back.
   */
  async function requestQuote(fromConnection = false): Promise<void> {
    setBusy(true);
    setQuote(null);
    setCountryConfirmed(false);
    setRenewalAccepted(false);
    setImmediateAccepted(false);
    const company = companyOpen && companyComplete
      ? { name: companyFields[0]!, vat_id: companyFields[1]!, address: companyFields[2]! }
      : null;
    const asked = edits.current;
    try {
      const answer = await client.createBillingQuote(fromConnection ? { plan_id: planId } : {
        plan_id: planId,
        country,
        first_name: filled(details.firstName),
        last_name: filled(details.lastName),
        phone: filled(details.phone),
        street: filled(details.street),
        city: filled(city),
        ...(filled(details.postalCode) === "" ? {} : { postal_code: filled(details.postalCode) }),
        ...(!asksRegion || filled(region) === "" ? {} : { region: filled(region) }),
        ...(company === null ? {} : { company })
      });
      if (!fromConnection) buttonWas.current = priceButton.current?.getBoundingClientRect().top ?? null;
      setMessageKey(null);
      setCleared(false);
      // The page already shows this country when it read it itself: a county picked meanwhile then stays.
      if (fromConnection) { if (answer.country !== shownCountry.current) changeCountry(answer.country); }
      // The connection's first quote prices no payer, so an edit made while it loads leaves it standing.
      else if (edits.current !== asked) return;
      setQuote(answer);
      // A price the person asked for is said as it appears; the connection's is simply part of the page on arrival.
      if (!fromConnection) announcer.announce(totalSentence(answer));
    } catch (failure) {
      if (sessionEnded(failure)) {
        navigate(`/login?next=${encodeURIComponent(`/checkout?plan=${planId}`)}`);
        return;
      }
      setCleared(false);
      refuse(checkoutFailureKey(failure));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void requestQuote(true);
  });

  // Migration 0235: while the server lets our team read the AIs' work, the page says so before the plan is bought, in one plain
  // line. A client that cannot ask, or a failed read, leaves the line out.
  const [improveOffered, setImproveOffered] = useState(false);
  useEffect(() => {
    let active = true;
    if (client.readImproveSetting === undefined) return () => { active = false; };
    void Promise.resolve().then(() => client.readImproveSetting!()).then(
      (setting) => { if (active) setImproveOffered(setting.offered); },
      () => { if (active) setImproveOffered(false); });
    return () => { active = false; };
  }, [client]);

  async function continueToPayment(): Promise<void> {
    if (quote === null || consents === null) return;
    setBusy(true);
    setMessageKey(null);
    try {
      const answer = await client.startBillingCheckout({
        quote_ref: quote.quote_ref,
        locale: catalogLocale(locale),
        consents: { renewal_terms: consents.renewal, immediate_start: consents.immediateStart },
        ...(quote.country_confirm_needed ? { country_confirmed: true as const } : {})
      });
      // N18's CHECKOUT_PENDING: the open checkout's payment is on its way; wait on that charge, never pay twice.
      if ("state" in answer) {
        setChargeRef(answer.charge_ref);
        setBusy(false);
        return;
      }
      // The page stays busy while the browser leaves for NETOPIA's page.
      goToPayment(answer.redirect_url);
    } catch (failure) {
      setBusy(false);
      if (failure instanceof ContractHttpError && failure.serverCode === "AGE_CONFIRMATION_REQUIRED") {
        navigate(ageConfirmationHref(`/checkout?plan=${planId}`));
        return;
      }
      if (sessionEnded(failure)) {
        navigate(`/login?next=${encodeURIComponent(`/checkout?plan=${planId}`)}`);
        return;
      }
      // N19b (spec §2.6.3, A3 (a)): a failed start leaves a FAILED charge holding this quote's one use, so it is never
      // sent again; the next try asks for a fresh price, accepted afresh (as requestQuote does).
      setQuote(null);
      setCountryConfirmed(false);
      setRenewalAccepted(false);
      setImmediateAccepted(false);
      refuse(checkoutFailureKey(failure));
      // Keyboard audit 2026-11-12: the price goes, and the pressed button with it; the way on is a fresh price.
      if (focusIsLost() || totalSection.current?.contains(document.activeElement)) priceButton.current?.focus();
    }
  }

  function startAgain(): void {
    setChargeRef(null);
    setSettled(null);
    void requestQuote();
  }

  function totalSentence(priced: Quote): string {
    return t(catalog, "billing.checkout.total", {
      plan: name,
      net: formatMoney(locale, priced.net, priced.currency),
      taxLabel: taxLabel(catalog, locale, {
        status: priced.tax_status, taxAmount: priced.tax, currency: priced.currency, taxName: priced.tax_name,
        rateBasisPoints: priced.tax_rate_bp, country: priced.tax_country
      }),
      total: formatMoney(locale, priced.total, priced.currency),
      day: renewDayLabel(locale, priced.renews_on)
    });
  }
  /**
   * The order's lines as the design sets them (45-plans.js coOrder): the plan and our price, the tax with its name, rate
   * and country, the renewal, and the total a month. The same facts as the total sentence, which a screen reader hears
   * when the price arrives.
   */
  function orderLines(priced: Quote): Readonly<{ net: string; taxRow: string; tax: string; renews: string; total: string; per: readonly [string, string] }> {
    const country = countryName(locale, priced.tax_country);
    const taxRow = priced.tax_status === "REVERSE_CHARGE" ? t(catalog, "billing.checkout.taxReverseCharge")
      : priced.tax_status !== "TAXABLE" || priced.tax_rate_bp === 0 ? t(catalog, "billing.pricing.noTaxAdded", { country })
        : t(catalog, "billing.checkout.taxRow", {
          taxName: priced.tax_name, rate: formatNumber(locale, priced.tax_rate_bp / 100, { maximumFractionDigits: 3 }), country
        });
    // "{total} per month" around its amount, in the sentence's own order ("per month", "havi", "月額").
    const [before = "", after = ""] = t(catalog, "billing.checkout.totalPerMonth", { total: "\uE000" }).split("\uE000");
    return {
      net: formatMoney(locale, priced.net, priced.currency), taxRow, tax: formatMoney(locale, priced.tax, priced.currency),
      renews: t(catalog, "billing.checkout.renews", { day: renewDayLabel(locale, priced.renews_on) }),
      total: formatMoney(locale, priced.total, priced.currency), per: [before.trim(), after.trim()]
    };
  }

  if (chargeRef !== null) {
    // The design's payment outcome (45-plans.js, "After paying"), in place: the statement card says the outcome, and
    // offers what each outcome leaves to do.
    const declined = { title: t(catalog, "billing.checkout.failedTitle"), text: t(catalog, "billing.checkout.failedText") };
    return (
      <section aria-labelledby="checkout-status-title">
        <div className="pageHead"><h1 id="checkout-status-title" className="h-page">{t(catalog, "billing.checkout.title", { plan: name })}</h1></div>
        <ChargeStatusPoller
          chargeRef={chargeRef}
          catalog={catalog}
          client={client}
          successText={t(catalog, "billing.checkout.succeeded", { plan: name })}
          failureText={t(catalog, "billing.checkout.failed")}
          onSettled={setSettled}
          render={(status) => {
            const look = outcomeLook(status, catalog, declined);
            const state = settled ?? (status.state === "PENDING" ? null : status.state);
            return (
              <ChargeOutcomeCard
                look={look} label={t(catalog, "billing.checkout.returnTitle")} tag="h2" state={status.state}
                // The bank may still confirm: never offer a new payment here, only the way to Settings.
                more={state === "TIMED_OUT" ? <p className="t2">{t(catalog, "billing.checkout.doNotPayAgain")}</p> : null}
                acts={state === "SUCCEEDED" ? (
                  <>
                    <a className="btn cta" href="/new">{t(catalog, "billing.checkout.startDebate")}</a>
                    <a className="btn out" href="/settings">{t(catalog, "billing.checkout.goToSettings")}</a>
                  </>
                ) : state === "FAILED" ? (
                  <button type="button" className="btn" onClick={startAgain}>{t(catalog, "billing.checkout.tryAgain")}</button>
                ) : state === "TIMED_OUT" ? (
                  <a className="btn out" href="/settings">{t(catalog, "billing.checkout.goToSettings")}</a>
                ) : null}
              />
            );
          }}
        />
      </section>
    );
  }

  const canQuote = !busy && addressComplete && !companyIncomplete;

  /**
   * "Show the full price" stays focusable (aria-disabled, a11y repair 2026-10-15), so a press made while a field is
   * missing or wrong is answered here and asks for nothing: every such field says why, focus goes to the first, and
   * the first reason is said (a press from inside that very field moves focus nowhere).
   */
  function askForPrice(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (busy) return;
    if (canQuote) {
      setShowErrors(false);
      void requestQuote();
      return;
    }
    setShowErrors(true);
    const first = FIELD_ORDER.find((field) => missing[field] !== undefined);
    const companyGap = companyIncomplete ? companyFields.findIndex((value) => value === "") : -1;
    const target = first !== undefined ? `checkout-${first}` : companyGap >= 0 ? COMPANY_IDS[companyGap] : undefined;
    if (target !== undefined) event.currentTarget.querySelector<HTMLElement>(`#${target}`)?.focus();
    announcer.announce(first !== undefined ? t(catalog, missing[first]!)
      : t(catalog, companyIncomplete ? "billing.checkout.companyIncomplete" : "billing.checkout.detailsRequired"));
  }
  // The server refuses 422 BILLING_ADDRESS_REQUIRED for a quote that still lacks a payer field, so it never goes on.
  const canContinue = !busy && quote !== null && consents !== null && renewalAccepted && immediateAccepted
    && !quote.address_required && (!quote.country_confirm_needed || countryConfirmed);
  // "Subscribe and pay" stays focusable too: while it is locked, this says why (as its description and
  // when pressed), and a press moves focus to the first thing still missing.
  const continueBlocker: { key: string; target: string } | null = busy || quote === null || consents === null ? null
    : quote.address_required ? { key: "billing.checkout.detailsRequired", target: `checkout-${FIELD_ORDER.find((field) => missing[field] !== undefined) ?? FIELD_ORDER[0]}` }
    : quote.country_confirm_needed && !countryConfirmed ? { key: "billing.checkout.confirmCountryRequired", target: "checkout-confirm-country" }
    : !renewalAccepted ? { key: "billing.checkout.consentsRequired", target: "checkout-renewal" }
    : !immediateAccepted ? { key: "billing.checkout.consentsRequired", target: "checkout-immediate" }
    : null;
  function pressLockedContinue(): void {
    if (continueBlocker === null) return;
    if (quote?.address_required) setShowErrors(true);
    document.getElementById(continueBlocker.target)?.focus();
    announcer.announce(t(catalog, continueBlocker.key));
  }

  const order = quote === null ? null : orderLines(quote);
  const ticked = renewalAccepted && immediateAccepted;
  const selectField = (id: string, label: string, error: string | undefined, control: JSX.Element): JSX.Element => (
    <div className={error ? "field bad" : "field"}>
      <label className="label" htmlFor={id}>{label}</label>
      {control}
      {error ? <p id={`${id}-error`} className="err"><I.warn /><span>{error}</span></p> : null}
    </div>
  );
  const select = (props: SelectHTMLAttributes<HTMLSelectElement>, options: ReactNode): JSX.Element => (
    <span className="selWrap"><select className="select" {...props}>{options}</select><I.chev /></span>
  );
  const described = (field: CheckoutField) => ({
    "aria-invalid": Boolean(fieldError(field)), "aria-describedby": fieldError(field) ? `checkout-${field}-error` : undefined
  });
  // One crest and two lights per screen, on whatever the buyer is at (45-plans.js): the form while there is no price,
  // the price once it is shown, the payment once both agreements are ticked. The error card carries its own.
  const failure = messageKey !== null || consents === null;
  const leadForm = quote === null && !failure;

  // The design (45-plans.js Checkout, CheckoutEdited, CheckoutReady, CheckoutError): the title, then one column of two
  // objects, the form and the order; a refusal is a statement card above them.
  return (
    <section aria-labelledby="checkout-title">
      <div className="pageHead"><h1 id="checkout-title" className="h-page">{t(catalog, "billing.checkout.title", { plan: name })}</h1></div>
      <div className="co-col">
        {messageKey === null ? null : (
          <div role="alert" key={refusals}>
            <Says icon="warn" kind="bad" h="h-sec"
              title={messageKey === "billing.checkout.reacceptRequired"
                // W10 (P2-M20): the accept screen covers the signed-in home page (L4); /checkout has none of its own.
                ? <a className="link" href="/">{t(catalog, messageKey)}</a>
                : t(catalog, messageKey === "billing.checkout.formUnavailable" ? "billing.checkout.formUnavailableTitle" : messageKey)}
              text={messageKey === "billing.checkout.formUnavailable" ? t(catalog, "billing.checkout.formUnavailableText") : undefined}
              acts={messageKey === "billing.checkout.alreadySubscribed"
                ? <a className="btn out" href="/settings">{t(catalog, "billing.checkout.goToSettings")}</a> : undefined} />
          </div>
        )}
        {consents === null ? (
          <div role="alert"><Says icon="warn" kind="bad" h="h-sec" title={t(catalog, "billing.checkout.genericError")} /></div>
        ) : null}
        {/* noValidate: the browser's own bubbles would stop a press before askForPrice could explain it in the page. */}
        <form ref={form} className={leadForm ? "panel co-form lit crest" : "panel co-form"} noValidate onSubmit={askForPrice}>
          {/* Design Document v2 (19b): the place first (the country, with its county or region), then the payer. */}
          {selectField("checkout-country", t(catalog, "billing.checkout.country"), fieldError("country"), select(
            { id: "checkout-country", value: country, onChange: (event) => { edited(); changeCountry(event.target.value); }, required: true, ...described("country") },
            <>
              <option value="" disabled>{t(catalog, "billing.checkout.country")}</option>
              {countries.map((entry) => <option key={entry.code} value={entry.code}>{entry.label}</option>)}
            </>
          ))}
          {!asksRegion ? null : romanian ? selectField("checkout-region", t(catalog, "billing.checkout.county"), fieldError("region"), select(
            {
              id: "checkout-region", value: region, autoComplete: "address-level1", required: true, ...described("region"),
              onChange: (event) => {
                const next = event.target.value;
                // A sector is no city outside Bucharest, and a city is no sector inside it.
                if ((next === BUCHAREST_COUNTY) !== (region === BUCHAREST_COUNTY)) setCity("");
                edited();
                setRegion(next);
              }
            },
            <>
              {/* The design (45-plans.js Checkout) draws a county not yet chosen as an empty box: the label above names it. */}
              <option value="" disabled></option>
              {ROMANIA_COUNTIES.map((county) => <option key={county} value={county}>{county}</option>)}
            </>
          )) : selectField("checkout-region", t(catalog, "billing.checkout.region"), fieldError("region"), (
            <input className="input" id="checkout-region" value={region} onChange={(event) => { edited(); setRegion(event.target.value); }} autoComplete="address-level1" required
              {...described("region")} />
          ))}
          <hr className="hr co-hr" />
          <div className="co-sub">
            <Tile icon="user" kind={addressComplete ? "done" : "ask"} />
            <div>
              <h2 className="h-sec">{t(catalog, "billing.checkout.billingTitle")}</h2>
              <p className="sm t2">{t(catalog, "billing.checkout.billingNote")}</p>
            </div>
          </div>
          <BillingDetailsFields catalog={catalog} idPrefix="checkout" values={details} postalOptional={postalOptional}
            errors={{
              firstName: fieldError("firstName"), lastName: fieldError("lastName"), phone: fieldError("phone"),
              street: fieldError("street"), postalCode: fieldError("postalCode")
            }}
            onChange={(field, value) => { edited(); setDetails((current) => ({ ...current, [field]: value })); }}
            cityField={selectField("checkout-city", t(catalog, "billing.checkout.city"), fieldError("city"), bucharest ? select(
              { id: "checkout-city", value: city, onChange: (event) => { edited(); setCity(event.target.value); }, autoComplete: "address-level2", required: true, ...described("city") },
              <>
                {/* And a sector not yet chosen the same way. */}
                <option value=""></option>
                {BUCHAREST_SECTORS.map((sector) => <option key={sector} value={sector}>{sector}</option>)}
              </>
            ) : (
              <input className="input" id="checkout-city" value={city} onChange={(event) => { edited(); setCity(event.target.value); }} autoComplete="address-level2" required
                {...described("city")} />
            ))} />
          <button type="button" className="link co-linkbtn" aria-expanded={companyOpen} onClick={() => { edited(); setCompanyOpen(!companyOpen); }}>
            {t(catalog, "billing.checkout.companyToggle")}
          </button>
          {companyOpen ? (
            <>
              {([
                ["checkout-company-name", "billing.checkout.companyName", companyName, setCompanyName, "organization"],
                ["checkout-company-vat", "billing.checkout.companyVatId", vatId, setVatId, undefined],
                ["checkout-company-address", "billing.checkout.companyAddress", companyAddress, setCompanyAddress, "street-address"]
              ] as const).map(([id, labelKey, value, set, autoComplete], index) => (
                <div key={id} className={companyFieldInvalid(index) ? "field bad" : "field"}>
                  <label className="label" htmlFor={id}>{t(catalog, labelKey)}</label>
                  <input className="input" id={id} value={value} onChange={(event) => { edited(); set(event.target.value); }} autoComplete={autoComplete}
                    aria-invalid={companyFieldInvalid(index)} aria-describedby={companyFieldInvalid(index) ? "checkout-company-error" : undefined} />
                </div>
              ))}
              {companyIncomplete ? (
                <p id="checkout-company-error" className={showErrors ? "err" : "help"} role="status">
                  {showErrors ? <I.warn /> : null}<span>{t(catalog, "billing.checkout.companyIncomplete")}</span>
                </p>
              ) : null}
            </>
          ) : null}
          {cleared && quote === null ? (
            <Note kind="ask" icon="refresh" title={t(catalog, "billing.checkout.priceClearedTitle")}>
              {t(catalog, "billing.checkout.priceClearedText")}
            </Note>
          ) : null}
          {/* aria-disabled, never disabled: Tab still reaches it, and askForPrice says what a press is missing. */}
          <button type="submit" className={quote !== null && !quote.address_required ? "btn co-show out" : "btn co-show"} ref={priceButton}
            aria-disabled={!canQuote || undefined}>{t(catalog, "billing.checkout.showPrice")}</button>
          {announcer.region}
        </form>
        {busy && quote === null ? <State kind="run" role="status">{t(catalog, "billing.checkout.quoting")}</State> : null}
        {quote !== null && order !== null ? (
          // The order arrives (on first view, and each time the price is shown): its parts rise once in their well.
          <section className="tray co-order rise" id="checkout-total" aria-labelledby="checkout-plan" ref={totalSection}>
            <div className={ticked ? "panel" : "panel lit crest"}>
              <dl className="co-lines">
                <div className="co-line"><dt className="b" id="checkout-plan">{name}</dt><dd>{order.net}</dd></div>
                <div className="co-line"><dt className="t2">{order.taxRow}</dt><dd>{order.tax}</dd></div>
              </dl>
              <div className="co-sum">
                <p className="co-renew">{order.renews}</p>
                <p className="co-amt">
                  {order.per[0] === "" ? null : <span className="t2">{order.per[0]}</span>}
                  <span className="co-total">{order.total}</span>
                  {order.per[1] === "" ? null : <span className="t2">{order.per[1]}</span>}
                </p>
              </div>
            </div>
            {quote.country_confirm_needed ? (
              <div className="note ask co-out pco-confirm">
                <I.globe />
                <div>
                  <p>{t(catalog, "billing.checkout.confirmCountry", {
                    ipCountry: countryName(locale, quote.ip_country), declaredCountry: countryName(locale, country)
                  })}</p>
                  <button type="button" id="checkout-confirm-country" className={countryConfirmed ? "btn sm" : "btn out sm"} aria-pressed={countryConfirmed}
                    onClick={() => setCountryConfirmed(true)}>
                    {countryConfirmed ? <I.tick /> : null}{t(catalog, "billing.checkout.confirmCountryYes")}
                  </button>
                </div>
              </div>
            ) : null}
            {/* The two agreements are sealed legal text: each word for word, unticked until the buyer ticks it. */}
            <div className={ticked ? "say plain co-agree" : "say co-agree"}>
              <label className={renewalAccepted ? "chk on" : "chk"}>
                <input type="checkbox" className="sr" id="checkout-renewal" checked={renewalAccepted} onChange={(event) => setRenewalAccepted(event.target.checked)} />
                <span className="chkBox" aria-hidden="true"><I.tick /></span>
                {/* Spec §2.18: the card-saving agreement names the monthly total (N20 adds {total} to the sentence). */}
                <span>{t(catalog, "billing.consent.renewal", { total: formatMoney(locale, quote.total, quote.currency) })}</span>
              </label>
              <label className={immediateAccepted ? "chk on" : "chk"}>
                <input type="checkbox" className="sr" id="checkout-immediate" checked={immediateAccepted} onChange={(event) => setImmediateAccepted(event.target.checked)} />
                <span className="chkBox" aria-hidden="true"><I.tick /></span>
                <span>{t(catalog, "billing.consent.immediateStart")}</span>
              </label>
            </div>
            {/* OUG 34/2014 art. 6(1)(h): before the contract, where the withdrawal function is. A note of its own, so
                the sealed consent sentences above stay as they are; the page opens in a new tab, so this one keeps the
                boxes the person ticked. */}
            {quote.withdrawal_days !== null ? (
              <div className="note tell co-out" data-withdrawal-where>
                <I.refresh />
                <div>
                  <p>{t(catalog, "billing.checkout.withdrawalWhere", { days: quote.withdrawal_days })}</p>{" "}
                  <p><a className="link" href="/withdraw" target="_blank" rel="noopener">{t(catalog, "billing.checkout.withdrawalLink")}</a></p>
                </div>
              </div>
            ) : null}
            {improveOffered ? <p className="sm t2" data-improve-line>{t(catalog, "billing.checkout.improveLine")}</p> : null}
            <div className={ticked ? "panel co-payp lit crest" : "panel co-payp"}>
              <div className="co-sub">
                <Tile icon="lock" kind="tell" />
                <div>
                  <h2 className="h-sec" id="checkout-pay-title">{t(catalog, "billing.checkout.cardTitle")}</h2>
                  <p><span className="b">{t(catalog, "billing.checkout.cardNoteSecure")}</span>{" "}<span className="t2">{t(catalog, "billing.checkout.cardNoteNever")}</span></p>
                </div>
              </div>
              {/* Right above the button that leaves for NETOPIA's page, where a real card would otherwise be typed. */}
              {testMode ? <Note kind="ask" role="note">{t(catalog, "billing.testMode.notice")}</Note> : null}
              <div className="co-pay">
                <button
                  type="button"
                  className={canContinue ? "btn cta lg" : "btn cta lg off"}
                  disabled={busy}
                  aria-disabled={!canContinue || undefined}
                  aria-describedby={continueBlocker !== null ? "checkout-continue-hint" : undefined}
                  onClick={() => { if (canContinue) void continueToPayment(); else pressLockedContinue(); }}
                >
                  {t(catalog, "billing.checkout.continueToCard")}
                </button>
                {continueBlocker !== null ? <p id="checkout-continue-hint" className="sm t2 co-why">{t(catalog, continueBlocker.key)}</p> : null}
              </div>
              {/* NETOPIA's logo and the card marks NETOPIA's shop approval asks for on the checkout, as in the footer: its
                  hosted logo when the page hands one over, otherwise the marks. */}
              <PaymentMarksGroup marks={paymentMarks} netopiaLogo={netopiaLogo} />
            </div>
          </section>
        ) : null}
      </div>
    </section>
  );
}
