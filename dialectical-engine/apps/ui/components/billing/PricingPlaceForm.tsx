"use client";

import { useEffect, useRef, useState, type CSSProperties, type JSX } from "react";
import type { BillingPlansPlace } from "@debateai/contract";
import { SERVED_REGION_COUNTRY_CODES, regionCountryName } from "@debateai/kernel";
import { RegionField, type RegionPick } from "@/components/RegionField";
import { I } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/**
 * Terms §12: the place the cards are priced for, as the checkout asks it: the country where the visitor lives (the
 * connection's, until they choose), picked with sign-up's own region picker among the countries we serve. A GET form
 * back to /pricing's plans (or, by `action`, to the landing's own plan cards): the answer is a new page, and it opens where
 * the person was, on the plans, not at its top. The place is used for that page only and stored
 * nowhere. No postal code is asked (owner, 8 Dec 2026): in the US and Canada the cards show our price before tax and
 * the checkout adds the billing address's tax. The picker needs scripts, so without them (a Tor exit, whose country is never known, often has
 * none) a plain select of the same countries sends the country instead; the picker's hidden field and the disabled
 * button apply only once scripts run, so the two never both send one.
 *
 * The design (45-plans.js, the place row of the plans tray, `.pl-place`): the label, the country as a select, "Show
 * prices" outlined; with no country yet the label is read only by a screen reader (the picker says the same words) and
 * the button rests switched off. Which of the two rows is drawn follows the page's place, not the pick: a country picked
 * on a page that had none changes the words in the row and moves nothing; the priced page draws the row with its label.
 */
export function PricingPlaceForm({
  catalog,
  regionCatalog,
  locale,
  place,
  action = "/pricing#pl-plans"
}: Readonly<{
  catalog: MessageCatalog;
  /** Sign-up's catalogue, for the picker's continents and its back button. */
  regionCatalog: MessageCatalog;
  locale: string;
  place: BillingPlansPlace;
  /** Where the form sends the place: the pricing page's plans, or the landing's plan cards ("/#plans"). */
  action?: string;
}>): JSX.Element {
  // The picker starts from the priced place, even one outside its list (a connection's country): it shows the country
  // the cards are priced for, and sends it again.
  const [pick, setPick] = useState<RegionPick>({ country: place.country, usState: "" });
  /**
   * The picker's width at the first pick. On a phone the question alone ("Country where you live") fills the row and the
   * button stands under it; a shorter country name would let the button up beside it, and the plans would jump.
   */
  const form = useRef<HTMLFormElement>(null);
  const [held, setHeld] = useState<number | null>(null);
  function choose(next: RegionPick): void {
    if (pick.country === null) setHeld(form.current?.querySelector(".selWrap")?.getBoundingClientRect().width ?? null);
    setPick(next);
  }
  const [scripted, setScripted] = useState(false);
  useEffect(() => setScripted(true), []);
  const listed: readonly string[] = SERVED_REGION_COUNTRY_CODES;
  const choices = [...(place.country === null || listed.includes(place.country) ? listed : [...listed, place.country])]
    .map((code) => ({ code, label: regionCountryName(code, locale) }))
    .sort((left, right) => left.label.localeCompare(right.label, locale));
  const off = scripted && pick.country === null;
  return (
    <form className={place.country !== null ? "pl-place" : pick.country === null ? "pl-place pl-placeNone" : "pl-place pl-placeNone pl-picked"}
      ref={form} style={held === null ? undefined : { "--pl-held": `${Math.floor(held)}px` } as CSSProperties} method="get" action={action} data-pricing-place>
      <RegionField
        catalog={regionCatalog} locale={locale} value={pick} onChange={choose} disabled={false}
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
      <button className={off ? "btn out off" : "btn out"} type="submit" disabled={off}>{t(catalog, "billing.pricing.showPrices")}</button>
    </form>
  );
}
