"use client";

import { useState, type JSX } from "react";

/*
 * The plans tray's first row (build/landing/gen.js, `.place`): the country where the visitor lives and "Show prices".
 * It is the pricing page's place form in the landing's look: a GET form back to the landing's own plans, the place used
 * for that page only and stored nowhere. No postal code is asked (owner, 8 Dec 2026): in the US and Canada the cards
 * show our price before tax and the checkout adds the billing address's tax. A plain select works with no script.
 */
export function LandingPlaceForm({
  words, countries, country, action
}: Readonly<{
  words: Readonly<{ country: string; showPrices: string }>;
  /** The countries we serve, named in the reader's language and in their order. */
  countries: readonly Readonly<{ code: string; label: string }>[];
  /** The country the plans are priced for (the connection's, until the visitor chose one), or none yet. */
  country: string | null;
  /** Where the form sends the place: the landing's plans. */
  action: string;
}>): JSX.Element {
  const [picked, setPicked] = useState(country ?? "");
  return (
    <form className="place" method="get" action={action} data-pricing-place>
      <label htmlFor="place">{words.country}</label>
      {/* With no country yet the select says what it asks, which is wider than most countries' names. It keeps that width once one is
          picked (landing.css, data-room): narrower, it let the row wrap anew, and on a phone the plans under it jumped up. */}
      <span className="selWrap" data-room={country === null ? words.country : undefined}>
        <select id="place" name="country" value={picked} required onChange={(event) => setPicked(event.target.value)}>
          {country === null ? <option value="" disabled>{words.country}</option> : null}
          {countries.map((entry) => <option key={entry.code} value={entry.code}>{entry.label}</option>)}
        </select>
        <svg className="chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
      </span>
      <button type="submit" className="btn2" id="showPrices">{words.showPrices}</button>
    </form>
  );
}
