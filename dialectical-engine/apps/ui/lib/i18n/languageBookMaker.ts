import { COUNTRY_CODES } from "../billing/countries.js";
import { NUMBER_TOKENS, shapeKey, type LanguageBook, type LanguageWords } from "./languageBook.js";
import { LOCALES } from "./locales.js";
import { dateLocale } from "./translate.js";

/*
 * Makes the page's language book from the server's own language data (Node carries every language's). Only the server imports this
 * file (app/layout.tsx): the browser gets the book, never the maker.
 */

/**
 * Every way the site writes a date or a time, the time zone aside. A new one is added here: without its line a browser would fall back
 * to its own words for it (tests/unit/language-book.test.ts reads the source and names a shape that is missing).
 */
export const DATE_SHAPES: readonly Intl.DateTimeFormatOptions[] = Object.freeze([
  {},
  { dateStyle: "long" },
  { dateStyle: "medium" },
  { timeStyle: "short" },
  { timeStyle: "short", hourCycle: "h23" },
  { dateStyle: "long", timeStyle: "short", hourCycle: "h23" },
  { dateStyle: "medium", timeStyle: "short" },
  { dateStyle: "medium", timeStyle: "medium" },
  { day: "numeric", month: "long", year: "numeric" },
  { month: "long", year: "numeric" },
  { day: "numeric", month: "long" },
  { day: "numeric", month: "short" },
  { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" },
  { weekday: "long" },
  { weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  { weekday: "short", hour: "2-digit", minute: "2-digit" },
  { hour: "2-digit", minute: "2-digit" },
  { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
]);

/**
 * The site's languages Chromium ships no words for (its own list of kept languages, for computers and for Android, leaves these two out of
 * the 35). Their lists, countries and language names go with the page too; the other languages' browsers write those themselves.
 */
export const LANGUAGES_WITHOUT_BROWSER_WORDS: readonly string[] = Object.freeze(["ga", "mt"]);

const YEAR = 2026;
/** The fifth of a month at 09:07:08, so a padded number shows itself. 2026 begins on a Thursday. */
const at = (month: number, day: number, hour: number): Date => new Date(Date.UTC(YEAR, month, day, hour, 7, 8));
const MONTHS = Array.from({ length: 12 }, (_, month) => at(month, 5, 9));
/** 4 January 2026 is a Sunday. */
const WEEKDAYS = Array.from({ length: 7 }, (_, day) => at(0, 4 + day, 9));
const HOURS = Array.from({ length: 24 }, (_, hour) => at(2, 5, hour));

const momentOf = (date: Date) => ({ year: date.getUTCFullYear(), month: date.getUTCMonth(), day: date.getUTCDate(), weekday: date.getUTCDay(),
  hour: date.getUTCHours(), minute: date.getUTCMinutes(), second: date.getUTCSeconds() });

function patternOf(language: string, options: Intl.DateTimeFormatOptions, listOf: (names: readonly string[]) => number): string {
  const format = new Intl.DateTimeFormat(language, { ...options, timeZone: "UTC" });
  const all = (type: Intl.DateTimeFormatPartTypes, dates: readonly Date[]): readonly string[] =>
    dates.map((date) => format.formatToParts(date).find((part) => part.type === type)?.value ?? "");
  const number = (type: Intl.DateTimeFormatPartTypes, tokens: readonly string[], dates: readonly Date[]): string | null => {
    const written = all(type, dates);
    const token = tokens.find((name) => dates.every((date, index) => NUMBER_TOKENS[name]!(momentOf(date)) === written[index]));
    return token === undefined ? null : `{${token}}`;
  };
  return format.formatToParts(MONTHS[2]!).map((part) => {
    const token = ((): string | null => {
      switch (part.type) {
        case "literal": return /[{}]/u.test(part.value) ? null : part.value;
        case "year": return number("year", ["y", "yy"], MONTHS);
        case "month": return number("month", ["n", "nn"], MONTHS) ?? `{M${listOf(all("month", MONTHS))}}`;
        case "day": return number("day", ["d", "dd"], MONTHS);
        case "weekday": return `{W${listOf(all("weekday", WEEKDAYS))}}`;
        case "hour": return number("hour", ["HH", "H", "hh", "h"], HOURS);
        case "minute": return number("minute", ["ii", "i"], HOURS);
        case "second": return number("second", ["ss", "s"], HOURS);
        case "dayPeriod": {
          const names = all("dayPeriod", HOURS);
          const halves = names.every((name, hour) => name === names[hour < 12 ? 0 : 12]);
          return `{P${listOf(halves ? [names[0]!, names[12]!] : names)}}`;
        }
        default: return null;
      }
    })();
    if (token === null) throw new Error(`LANGUAGE_BOOK_SHAPE_UNREADABLE: ${language} ${shapeKey(options)} ${part.type}`);
    return token;
  }).join("");
}

function wordsOf(language: string): LanguageWords {
  const list = new Intl.ListFormat(language, { type: "conjunction" });
  const between = (items: readonly string[]): readonly string[] =>
    list.formatToParts(items).filter((part) => part.type === "literal").map((part) => part.value);
  const [first, middle, last] = between(["a", "b", "c", "d"]);
  const regions = new Intl.DisplayNames([language], { type: "region" });
  const languages = new Intl.DisplayNames([language], { type: "language" });
  const alphabet = new Intl.Collator(language);
  return Object.freeze({
    and: [between(["a", "b"])[0]!, first!, middle!, last!] as const,
    countries: Object.freeze(Object.fromEntries(COUNTRY_CODES.map((code) => [code, regions.of(code) ?? code] as const)
      .sort((left, right) => alphabet.compare(left[1], right[1])))),
    languages: Object.freeze(Object.fromEntries(LOCALES.map(({ code }) => [code, languages.of(code) ?? code])))
  });
}

const made = new Map<string, LanguageBook>();

/** The book of a site language, made once and kept. */
export function languageBookFor(locale: string): LanguageBook {
  const tag = dateLocale(locale);
  const kept = made.get(tag);
  if (kept !== undefined) return kept;
  const names: (readonly string[])[] = [];
  const listOf = (list: readonly string[]): number => {
    const known = names.findIndex((other) => other.length === list.length && other.every((name, index) => name === list[index]));
    return known === -1 ? names.push(Object.freeze(list)) - 1 : known;
  };
  const dates = Object.fromEntries(DATE_SHAPES.map((options) => [shapeKey(options), patternOf(tag, options, listOf)]));
  const book: LanguageBook = Object.freeze({
    tag, names: Object.freeze(names), dates: Object.freeze(dates),
    ...(LANGUAGES_WITHOUT_BROWSER_WORDS.includes(tag) ? { words: wordsOf(tag) } : {})
  });
  made.set(tag, book);
  return book;
}
