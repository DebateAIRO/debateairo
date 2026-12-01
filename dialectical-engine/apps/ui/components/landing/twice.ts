/**
 * The two practice debates the home page sets side by side: one question on Free and on a paid plan. The counts are the
 * runs' own, as their practice reports give them; the words shown with them are in the billing catalogue (billing.twice.*).
 * The paid debate's point rests on the page named here; the quote is that page's own words, as the debate showed them,
 * so it is kept in the page's language and is no catalogue sentence.
 */
export const TWICE = Object.freeze({
  free: Object.freeze({ ais: 3, calls: 38, minutes: 3 }),
  paid: Object.freeze({
    ais: 4, calls: 172, searches: 10, pages: 8, minutes: 11,
    source: Object.freeze({
      site: "nationalacademies.org", href: "https://www.nationalacademies.org/read/27928/chapter/9", language: "en",
      quote: "“… required $2 million in operational costs to collect $7 million in fares …”"
    })
  })
});
