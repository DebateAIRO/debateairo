"use client";

import { useState, type JSX } from "react";

/** The US and Canada price their tax by the state or province, which only the postal code tells (as at checkout). */
const POSTAL_CODE_COUNTRIES: ReadonlySet<string> = new Set(["US", "CA"]);

/*
 * The plans tray's first row (build/landing/gen.js, `.place`): the country where the visitor lives and "Show prices".
 * It is the pricing page's place form in the landing's look: a GET form back to the landing's own plans, the place used
 * for that page only and stored nowhere. It asks for the postal code only while the country picked needs it (the US
 * and Canada), and a plain select works with no script.
 */
export function LandingPlaceForm({
  words, countries, country, postalCode, postalInvalid, action
}: Readonly<{
  words: Readonly<{ country: string; postalCode: string; postalCodeInvalid: string; showPrices: string }>;
  /** The countries we serve, named in the reader's language and in their order. */
  countries: readonly Readonly<{ code: string; label: string }>[];
  /** The country the plans are priced for (the connection's, until the visitor chose one), or none yet. */
  country: string | null;
  /** The postal code to start from: the answer's, or the one typed when it did not fit. */
  postalCode: string;
  postalInvalid: boolean;
  /** Where the form sends the place: the landing's plans. */
  action: string;
}>): JSX.Element {
  const [picked, setPicked] = useState(country ?? "");
  const asksPostalCode = POSTAL_CODE_COUNTRIES.has(picked);
  const samePlace = picked === (country ?? "");
  return (
    <form className="place" method="get" action={action} data-pricing-place>
      <label htmlFor="place">{words.country}</label>
      <span className="selWrap">
        <select id="place" name="country" value={picked} required onChange={(event) => setPicked(event.target.value)}>
          {country === null ? <option value="" disabled>{words.country}</option> : null}
          {countries.map((entry) => <option key={entry.code} value={entry.code}>{entry.label}</option>)}
        </select>
        <svg className="chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
      </span>
      {asksPostalCode ? (
        <>
          <label htmlFor="place-postal-code">{words.postalCode}</label>
          <input
            key={picked} className="placeCode" id="place-postal-code" name="postal_code" defaultValue={samePlace ? postalCode : ""}
            autoComplete="postal-code" maxLength={16} aria-invalid={samePlace && postalInvalid}
            aria-describedby={samePlace && postalInvalid ? "place-postal-code-error" : undefined}
          />
        </>
      ) : null}
      <button type="submit" className="btn2" id="showPrices">{words.showPrices}</button>
      {asksPostalCode && samePlace && postalInvalid
        ? <p className="placeErr" id="place-postal-code-error">{words.postalCodeInvalid}</p> : null}
    </form>
  );
}
