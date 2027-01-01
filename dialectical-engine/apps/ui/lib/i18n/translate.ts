import chromeEnglish from "../../messages/en/chrome.json" with { type: "json" };
import homeEnglish from "../../messages/en/home.json" with { type: "json" };
import newDebateEnglish from "../../messages/en/newDebate.json" with { type: "json" };
import supportEnglish from "../../messages/en/support.json" with { type: "json" };
import timeEnglish from "../../messages/en/time.json" with { type: "json" };
import { languageBookOf, listParts, writeDate } from "./languageBook.js";

export type MessageCatalog = Readonly<Record<string, string>>;
/**
 * Where the layout of /recover puts the name of the password-reset link, taken from the reader's password-reset
 * catalogue. Kept out of the "use client" files: the server would get a stand-in for it there, not this text.
 */
export const PASSWORD_RESET_LINK_KEY = "password-reset.request.title";
export type TranslationVariables = Readonly<Record<string, string | number>>;

const ENGLISH_MESSAGES: MessageCatalog = Object.freeze({
  ...chromeEnglish,
  ...homeEnglish,
  ...newDebateEnglish,
  ...supportEnglish,
  ...timeEnglish
});

function interpolate(message: string, vars: TranslationVariables = {}): string {
  return message.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (placeholder, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : placeholder
  );
}

export function t(
  catalog: MessageCatalog | null | undefined,
  key: string,
  vars?: TranslationVariables
): string {
  return interpolate(catalog?.[key] ?? ENGLISH_MESSAGES[key] ?? key, vars);
}

export function tPlural(
  catalog: MessageCatalog | null | undefined,
  key: string,
  count: number,
  locale: string,
  vars: TranslationVariables = {}
): string {
  let category: Intl.LDMLPluralRule;
  try {
    category = new Intl.PluralRules(locale).select(count);
  } catch {
    category = new Intl.PluralRules("en").select(count);
  }
  const selectedKey = `${key}.${category}`;
  const otherKey = `${key}.other`;
  const message = catalog?.[selectedKey]
    ?? ENGLISH_MESSAGES[selectedKey]
    ?? catalog?.[otherKey]
    ?? ENGLISH_MESSAGES[otherKey]
    ?? otherKey;
  return interpolate(message, { ...vars, count });
}

/**
 * The language tag a date or time is written in. Owner's answer to question 5 (5 Nov 2026, B, and its follow-ups):
 * every English page writes the day first on the 24-hour clock ("5 November 2026", "1 December", "5 Nov 2026, 14:30"),
 * whichever English the reader chose (plain, United States or United Kingdom), so English takes the British form.
 * Every other language keeps its own order.
 */
export function dateLocale(locale: string): string {
  return isEnglishLocale(locale) ? "en-GB" : locale;
}

/** Every English the reader can choose: plain "en", "en-US" and "en-GB". */
export function isEnglishLocale(locale: string): boolean {
  return /^en(?:-|$)/i.test(locale);
}

/**
 * A date in the page's language, from the book the server sent with the page (languageBook.ts), so the browser writes the very words the
 * server wrote. Without a book (the server's own pages, an email) or for a shape it does not hold, from the machine's own language data.
 */
export function formatDate(
  locale: string,
  value: string | number | Date,
  options?: Intl.DateTimeFormatOptions
): string {
  const at = new Date(value);
  const book = languageBookOf(dateLocale(locale));
  const written = book === null ? null : writeDate(book, at, options);
  if (written !== null) return written;
  try {
    return new Intl.DateTimeFormat(dateLocale(locale), options).format(at);
  } catch {
    return new Intl.DateTimeFormat(dateLocale("en"), options).format(at);
  }
}

/**
 * A date in the long form with the year and its clock on the 24-hour form, for a page or an email. English joins the two
 * with a comma, as the owner's record writes them ("29 October 2026, 14:30"; question 4 A and the second round's follow-ups
 * of 5 Nov 2026); the third round keeps "at" only for the data download, the sign-in link email and the classic report
 * PDF, none of which uses this. Every other language joins them its own way (German "4. November 2026 um 14:02").
 */
export function formatDateAndTime(locale: string, value: string | number | Date, timeZone?: string): string {
  if (isEnglishLocale(locale)) {
    return `${formatDate(locale, value, { dateStyle: "long", timeZone })}, ${formatDate(locale, value, { timeStyle: "short", hourCycle: "h23", timeZone })}`;
  }
  return formatDate(locale, value, { dateStyle: "long", timeStyle: "short", hourCycle: "h23", timeZone });
}

/**
 * The language tag a number is written in. Irish writes numbers and prices as plain English does and Maltese as British English does, to
 * the last mark; Chromium knows neither by name and would write them as the browser's own language does ("1.234,5" in a German Chrome).
 */
export function numberLocale(locale: string): string {
  return locale === "ga" ? "en" : locale === "mt" ? "en-GB" : locale;
}

export function formatNumber(
  locale: string,
  value: number,
  options?: Intl.NumberFormatOptions
): string {
  try {
    return new Intl.NumberFormat(numberLocale(locale), options).format(value);
  } catch {
    return new Intl.NumberFormat("en", options).format(value);
  }
}

/** One stretch of a written list: an item (which one), or the words between two. */
export type ListPart = Readonly<{ item: number } | { between: string }>;

/** "a, b and c" in the page's language, in parts, so an item can be drawn as a link. */
export function formatListParts(locale: string, items: readonly string[]): readonly ListPart[] {
  const between = listParts(locale, items.length);
  if (between !== null) {
    return items.flatMap((_, at): ListPart[] => at === 0 ? [{ item: 0 }] : [{ between: between[at - 1]! }, { item: at }]);
  }
  try {
    let next = 0;
    return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).formatToParts(items)
      .map((part): ListPart => part.type === "element" ? { item: next++ } : { between: part.value });
  } catch {
    return items.flatMap((_, at): ListPart[] => at === 0 ? [{ item: 0 }] : [{ between: ", " }, { item: at }]);
  }
}

/** "a, b and c" in the page's language. */
export function formatList(locale: string, items: readonly string[]): string {
  return formatListParts(locale, items).map((part) => "item" in part ? items[part.item]! : part.between).join("");
}
