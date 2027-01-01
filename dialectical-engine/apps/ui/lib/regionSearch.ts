import { SERVED_REGION_COUNTRIES, regionCountryName as browserCountryName } from "@debateai/kernel";
import { bookCountryName, byCountryName } from "./i18n/languageBook";

/**
 * The country picker's search (components/RegionField.tsx): one flat list of the countries we serve (kernel
 * SERVED_REGION_COUNTRIES, held equal to the country policy), filtered as a person types. The full vocabulary stays
 * what the server parses, so the country gate still refuses the rest.
 *
 * A country matches on its name in the page's language, its English name, a few English names people type that the
 * list spells otherwise ("UK", "USA", "Holland"), and its two-letter code. The order is: the whole code or a whole name
 * typed ("uk" is the United Kingdom before Ukraine); then a name that starts with what was typed; then a word of a name
 * that starts with it; then a name that holds it.
 * Within each rank the list keeps the page language's alphabetical order. Case and accents never matter.
 */

const ALIASES: Readonly<Record<string, readonly string[]>> = {
  AE: ["UAE", "Emirates"],
  CZ: ["Czech Republic"],
  GB: ["UK", "Britain", "Great Britain", "England", "Scotland", "Wales", "Northern Ireland"],
  KR: ["Korea"],
  NL: ["Holland"],
  TR: ["Turkey"],
  US: ["USA", "America", "United States of America"]
};

export type RegionSearchEntry = Readonly<{ code: string; name: string; terms: readonly string[] }>;

/** A country's name in the page's language: from the page's language book where it names countries, else from the browser. */
export function regionCountryName(code: string, locale: string): string {
  return bookCountryName(locale, code) ?? browserCountryName(code, locale);
}

/** A name compared without case or accents. */
export function plainText(text: string, locale: string): string {
  let lower: string;
  try { lower = text.toLocaleLowerCase(locale); } catch { lower = text.toLowerCase(); }
  return lower.normalize("NFD").replace(/\p{M}/gu, "");
}

/** Every country we serve, alphabetical in the page's language, with the terms a search compares. */
export function regionSearchEntries(locale: string): readonly RegionSearchEntry[] {
  const inOrder = byCountryName(locale);
  return SERVED_REGION_COUNTRIES.map(({ code, englishName }) => {
    const name = regionCountryName(code, locale);
    const terms = [...new Set([name, englishName, ...(ALIASES[code] ?? [])].map((term) => plainText(term, locale)))];
    return { code, name, terms };
  }).sort((a, b) => inOrder({ code: a.code, label: a.name }, { code: b.code, label: b.name }));
}

const WORD_BREAK = /[\s\-‐‑'’().,]+/u;

function rankOf(entry: RegionSearchEntry, needle: string): number | null {
  if (entry.code.toLowerCase() === needle) return 0;
  let best: number | null = null;
  for (const term of entry.terms) {
    const rank = term === needle ? 0
      : term.startsWith(needle) ? 1
      : term.split(WORD_BREAK).some((word) => word.startsWith(needle)) ? 2
      : term.includes(needle) ? 3 : null;
    if (rank !== null && (best === null || rank < best)) best = rank;
  }
  return best;
}

/** The codes of the countries that match what was typed, best first; every country when nothing is typed. */
export function searchRegionCountries(query: string, entries: readonly RegionSearchEntry[], locale: string): readonly string[] {
  const needle = plainText(query.trim(), locale);
  if (needle === "") return entries.map(({ code }) => code);
  return entries
    .map((entry, index) => ({ code: entry.code, index, rank: rankOf(entry, needle) }))
    .filter((row): row is { code: string; index: number; rank: number } => row.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ code }) => code);
}
