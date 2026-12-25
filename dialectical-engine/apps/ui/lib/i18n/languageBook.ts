/*
 * How the page's language writes a date, a list and a few names, sent with the page by the server (languageBookMaker.ts).
 *
 * A browser is not asked for these. Chromium (Chrome, Edge, Android) carries no words for Irish and Maltese and writes both in
 * the language the browser itself is set to, so an Irish page read "October 27, 2026", or "27. Oktober 2026" in a German Chrome.
 * Safari knows every site language but words some of them its own way (Arabic, Hindi and Vietnamese long dates). In both cases
 * the browser's text was not the server's, so React threw the server's page away and drew it again (its error 418). Now both
 * sides write from this one book, and only the clock and the time zone are the browser's.
 */

/** The names a pattern may ask for, each a list by month (12), weekday (7, Sunday first) or half of the day (2, or 24 by hour). */
export type LanguageBook = Readonly<{
  /** The language tag it writes, as `dateLocale` gives it. */
  tag: string;
  names: readonly (readonly string[])[];
  /** A pattern for each date shape the site uses, by `shapeKey`: "{d} {M0} {y}" is "27 Deireadh Fómhair 2026" with names[0] the months. */
  dates: Readonly<Record<string, string>>;
  /** Only for a language Chromium has no words for (`LANGUAGES_WITHOUT_BROWSER_WORDS`). */
  words?: LanguageWords;
}>;

export type LanguageWords = Readonly<{
  /** What stands between the items of "a, b and c": between two items alone, after the first, between middle ones, before the last. */
  and: readonly [two: string, first: string, middle: string, last: string];
  /** The countries by code, in the language's alphabetical order. */
  countries: Readonly<Record<string, string>>;
  /** The site's languages by code. */
  languages: Readonly<Record<string, string>>;
}>;

const books = new Map<string, LanguageBook>();

/** Kept once for the page (components may be drawn before or after each other, so it is no context). Giving it again changes nothing. */
export function keepLanguageBook(book: LanguageBook): void {
  books.set(book.tag, book);
}

export function languageBookOf(tag: string): LanguageBook | null {
  return books.get(tag) ?? null;
}

/** A date shape's name: its options without the time zone, in one order. The plain date ("27/10/2026") is "". */
export function shapeKey(options: Intl.DateTimeFormatOptions = {}): string {
  return Object.entries(options)
    .filter(([name, value]) => name !== "timeZone" && value !== undefined)
    .map(([name, value]) => `${name}:${String(value)}`)
    .sort()
    .join(",");
}

type Moment = Readonly<{ year: number; month: number; day: number; weekday: number; hour: number; minute: number; second: number }>;

const zoned = new Map<string, Intl.DateTimeFormat>();

/** The calendar day and the clock of `at` in a time zone; without one, in the reader's own. The numbers only, so any browser can tell them. */
function momentIn(at: Date, timeZone: string | undefined): Moment {
  if (timeZone === undefined) {
    return { year: at.getFullYear(), month: at.getMonth(), day: at.getDate(), weekday: at.getDay(),
      hour: at.getHours(), minute: at.getMinutes(), second: at.getSeconds() };
  }
  let format = zoned.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-US", { timeZone, calendar: "gregory", numberingSystem: "latn", hourCycle: "h23",
      year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    zoned.set(timeZone, format);
  }
  const parts = format.formatToParts(at);
  const of = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((part) => part.type === type)?.value);
  const [year, month, day] = [of("year"), of("month") - 1, of("day")];
  return { year, month, day, weekday: new Date(Date.UTC(year, month, day)).getUTCDay(), hour: of("hour"), minute: of("minute"), second: of("second") };
}

const two = (value: number): string => String(value).padStart(2, "0");
const twelve = (hour: number): number => hour % 12 === 0 ? 12 : hour % 12;

/** Every number a pattern can ask for, by its token. The maker picks among these, so both sides mean the same by each. */
export const NUMBER_TOKENS: Readonly<Record<string, (moment: Moment) => string>> = Object.freeze({
  y: ({ year }) => String(year), yy: ({ year }) => two(year % 100),
  n: ({ month }) => String(month + 1), nn: ({ month }) => two(month + 1),
  d: ({ day }) => String(day), dd: ({ day }) => two(day),
  H: ({ hour }) => String(hour), HH: ({ hour }) => two(hour),
  h: ({ hour }) => String(twelve(hour)), hh: ({ hour }) => two(twelve(hour)),
  i: ({ minute }) => String(minute), ii: ({ minute }) => two(minute),
  s: ({ second }) => String(second), ss: ({ second }) => two(second)
});

/** The names a pattern can ask for: M month, W weekday, P half of the day; the digits after the letter say which list of names. */
const NAME_TOKENS: Readonly<Record<string, (moment: Moment, names: readonly string[]) => string | undefined>> = Object.freeze({
  M: ({ month }, names) => names[month],
  W: ({ weekday }, names) => names[weekday],
  P: ({ hour }, names) => names.length === 2 ? names[hour < 12 ? 0 : 1] : names[hour]
});

/** `at` as the book writes it, or null when the book has no such shape or `at` is no date. */
export function writeDate(book: LanguageBook, at: Date, options?: Intl.DateTimeFormatOptions): string | null {
  const pattern = book.dates[shapeKey(options)];
  if (pattern === undefined || Number.isNaN(at.getTime())) return null;
  const moment = momentIn(at, options?.timeZone);
  return pattern.replace(/\{([A-Za-z]+)(\d*)\}/gu, (token, name: string, list: string) =>
    (list === "" ? NUMBER_TOKENS[name]?.(moment) : NAME_TOKENS[name]?.(moment, book.names[Number(list)] ?? [])) ?? token);
}

/** "a, b and c" as its items and what stands between them, or null for a language whose lists any browser can write. */
export function listParts(tag: string, count: number): readonly string[] | null {
  const and = languageBookOf(tag)?.words?.and;
  if (and === undefined) return null;
  if (count === 2) return [and[0]];
  return Array.from({ length: Math.max(0, count - 1) }, (_, at) => at === count - 2 ? and[3] : at === 0 ? and[1] : and[2]);
}

/** A country's name from the book, or null for a language whose names the browser has. */
export function bookCountryName(tag: string, code: string): string | null {
  return languageBookOf(tag)?.words?.countries[code] ?? null;
}

/** One of the site's languages named from the book, or null as above. */
export function bookLanguageName(tag: string, code: string): string | null {
  return languageBookOf(tag)?.words?.languages[code] ?? null;
}

/** Puts countries in the order of their names in the page's language: the book's order where it has one, else the browser's. */
export function byCountryName(tag: string): (left: Readonly<{ code: string; label: string }>, right: Readonly<{ code: string; label: string }>) => number {
  const countries = languageBookOf(tag)?.words?.countries;
  if (countries === undefined) {
    let alphabet: Intl.Collator;
    try { alphabet = new Intl.Collator(tag); } catch { alphabet = new Intl.Collator("en"); }
    return (left, right) => alphabet.compare(left.label, right.label);
  }
  const place = new Map(Object.keys(countries).map((code, at) => [code, at]));
  return (left, right) => (place.get(left.code) ?? place.size) - (place.get(right.code) ?? place.size);
}
