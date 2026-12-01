"use client";

import { useEffect, useState, type JSX } from "react";
import type { BillingPlansPlace } from "@debateai/contract";
import { SERVED_REGION_COUNTRY_CODES, regionCountryName } from "@debateai/kernel";
import { RegionField, type RegionPick } from "@/components/RegionField";
import { I } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/** The US and Canada price their tax by the state or province, which only the postal code tells (as at checkout). */
const POSTAL_CODE_COUNTRIES: ReadonlySet<string> = new Set(["US", "CA"]);

/**
 * Terms §12: the place the cards are priced for, as the checkout asks it: the country where the visitor lives (the
 * connection's, until they choose), picked with sign-up's own region picker among the countries we serve, and in the
 * US and Canada the postal code. A GET form back to /pricing (or, by `action`, to the landing's own plan cards); the
 * place is used for that page only and stored nowhere.
 * The postal code is asked only while the picked country needs it, and is not `required`: one sent empty is asked for
 * again by the cards. The picker needs scripts, so without them (a Tor exit, whose country is never known, often has
 * none) a plain select of the same countries sends the country instead; the picker's hidden field and the disabled
 * button apply only once scripts run, so the two never both send one.
 *
 * The design (45-plans.js, the place row of the plans tray, `.pl-place`): the label, the country as a select, "Show
 * prices" outlined; with no country yet the label is read only by a screen reader (the picker says the same words) and
 * the button rests switched off.
 */
export function PricingPlaceForm({
  catalog,
  regionCatalog,
  locale,
  place,
  typedPostalCode,
  action = "/pricing"
}: Readonly<{
  catalog: MessageCatalog;
  /** Sign-up's catalogue, for the picker's continents and its back button. */
  regionCatalog: MessageCatalog;
  locale: string;
  place: BillingPlansPlace;
  /** The postal code as the visitor typed it, given back when it did not fit so they can correct it. */
  typedPostalCode?: string | undefined;
  /** Where the form sends the place: the pricing page, or the landing's plan cards ("/#plans"). */
  action?: string;
}>): JSX.Element {
  // The picker starts from the priced place, even one outside its list (a connection's country): it shows the country
  // the cards are priced for, and sends it again.
  const [pick, setPick] = useState<RegionPick>({ country: place.country, usState: "" });
  const [scripted, setScripted] = useState(false);
  useEffect(() => setScripted(true), []);
  const listed: readonly string[] = SERVED_REGION_COUNTRY_CODES;
  const choices = [...(place.country === null || listed.includes(place.country) ? listed : [...listed, place.country])]
    .map((code) => ({ code, label: regionCountryName(code, locale) }))
    .sort((left, right) => left.label.localeCompare(right.label, locale));
  const asksPostalCode = pick.country !== null && POSTAL_CODE_COUNTRIES.has(pick.country);
  // The answer's postal code and its error belong to the answer's country, not to one picked since.
  const samePlace = pick.country === place.country;
  const postalInvalid = samePlace && place.status === "POSTAL_CODE_INVALID";
  const postalDefault = !samePlace ? "" : place.postal_code ?? (postalInvalid ? typedPostalCode ?? "" : "");
  const off = scripted && pick.country === null;
  return (
    <form className={pick.country === null ? "pl-place pl-placeNone" : "pl-place"} method="get" action={action} data-pricing-place>
      <RegionField
        catalog={regionCatalog} locale={locale} value={pick} onChange={setPick} disabled={false}
        idPrefix="pricing-region" label={t(catalog, "billing.checkout.country")}
        placeholder={t(catalog, "billing.checkout.country")} askUsState={false}
      />
      {scripted && pick.country !== null ? <input type="hidden" name="country" value={pick.country} /> : null}
      <noscript>
        <label htmlFor="pricing-country">{t(catalog, "billing.checkout.country")}</label>
        <span className="selWrap">
          <select className="select" id="pricing-country" name="country" defaultValue={place.country ?? ""} required>
            <option value="" disabled>{t(catalog, "billing.checkout.country")}</option>
            {choices.map((entry) => <option key={entry.code} value={entry.code}>{entry.label}</option>)}
          </select>
          <I.chev />
        </span>
      </noscript>
      {asksPostalCode ? (
        <>
          <label htmlFor="pricing-postal-code">{t(catalog, "billing.checkout.postalCode")}</label>
          <input
            key={pick.country} id="pricing-postal-code" name="postal_code" defaultValue={postalDefault}
            className="input pl-postal" autoComplete="postal-code" maxLength={16} aria-invalid={postalInvalid}
            aria-describedby={postalInvalid ? "pricing-postal-code-error" : undefined}
          />
        </>
      ) : null}
      <button className={off ? "btn out off" : "btn out"} type="submit" disabled={off}>{t(catalog, "billing.pricing.showPrices")}</button>
      {asksPostalCode && postalInvalid
        ? <p id="pricing-postal-code-error" className="err pl-placeErr"><I.warn /><span>{t(catalog, "billing.checkout.postalCodeInvalid")}</span></p>
        : null}
    </form>
  );
}
