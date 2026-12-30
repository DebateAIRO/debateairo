import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript-classic";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COUNTRY_CODES } from "../../apps/ui/lib/billing/countries.js";
import { countryName, formatMoney } from "../../apps/ui/lib/billing/format.js";
import { bookLanguageName, byCountryName, keepLanguageBook, shapeKey, writeDate } from "../../apps/ui/lib/i18n/languageBook.js";
import { DATE_SHAPES, LANGUAGES_WITHOUT_BROWSER_WORDS, languageBookFor } from "../../apps/ui/lib/i18n/languageBookMaker.js";
import { LOCALE_PREFERENCES, LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { languageNameIn } from "../../apps/ui/lib/i18n/questionLocale.js";
import { dateLocale, formatDate, formatList, formatListParts, formatNumber, numberLocale } from "../../apps/ui/lib/i18n/translate.js";

/*
 * The page's language book (apps/ui/lib/i18n/languageBook.ts): the server sends how the page's language writes dates, and the browser
 * writes them from it, so an Irish or a Maltese page never shows another language's dates in a browser that has none of its own.
 */

const Real = { DateTimeFormat: Intl.DateTimeFormat, NumberFormat: Intl.NumberFormat, ListFormat: Intl.ListFormat,
  DisplayNames: Intl.DisplayNames, Collator: Intl.Collator };

/** Chromium: no words for Irish and Maltese, which it writes in the language the browser is set to. */
function browserSetTo(own: string): void {
  const lacks = (tag: unknown): boolean => /^(?:ga|mt)(?:-|$)/u.test(String(Array.isArray(tag) ? tag[0] : tag));
  for (const name of ["DateTimeFormat", "NumberFormat", "ListFormat", "DisplayNames", "Collator"] as const) {
    const Of = Real[name] as unknown as new (tag: unknown, options: unknown) => object;
    // A class, so `new` works on it as on the real one; it returns the real formatter of the language the browser would use.
    vi.spyOn(Intl, name).mockImplementation(function (this: unknown, tag?: unknown, options?: unknown) {
      return new Of(tag === undefined || lacks(tag) ? own : tag, options);
    } as never);
  }
}

afterEach(() => { vi.restoreAllMocks(); });

/** Every day of a year with a leap day, each at another hour, so every month, weekday, padded day and hour is written. */
const MOMENTS = Array.from({ length: 366 }, (_, day) => new Date(Date.UTC(2028, 0, 1 + day, (day * 5) % 24, (day * 7) % 60, (day * 11) % 60)));

describe("the page's language book", () => {
  it.each(LOCALE_PREFERENCES.map(({ code }) => code))("writes every date shape in %s as the server's own language data does", (locale) => {
    const book = languageBookFor(locale);
    for (const options of DATE_SHAPES) {
      for (const timeZone of ["UTC", "Europe/Bucharest", "Pacific/Kiritimati"]) {
        const real = new Real.DateTimeFormat(dateLocale(locale), { ...options, timeZone });
        for (const at of MOMENTS) expect(writeDate(book, at, { ...options, timeZone })).toBe(real.format(at));
      }
    }
  });

  it("writes in the reader's own time zone when no zone is named", () => {
    const at = new Date("2026-10-27T22:30:00.000Z");
    for (const options of DATE_SHAPES) {
      expect(writeDate(languageBookFor("ga"), at, options)).toBe(new Real.DateTimeFormat("ga", options).format(at));
    }
  });

  it("holds every shape once, and says so of one it does not hold", () => {
    expect(new Set(DATE_SHAPES.map(shapeKey)).size).toBe(DATE_SHAPES.length);
    expect(writeDate(languageBookFor("ga"), new Date(0), { era: "long" })).toBeNull();
    expect(writeDate(languageBookFor("ga"), new Date(Number.NaN), { dateStyle: "long" })).toBeNull();
  });

  it("stays small: it goes with every page", () => {
    for (const { code } of LOCALES) {
      const size = Buffer.byteLength(JSON.stringify(languageBookFor(code)));
      expect(size, code).toBeLessThan(LANGUAGES_WITHOUT_BROWSER_WORDS.includes(code) ? 9_000 : 2_500);
    }
  });
});

describe("a browser with no words for the page's language", () => {
  it.each([["ga", "en"], ["ga", "de"], ["mt", "en"], ["mt", "ro"]])("a page in %s in a browser set to %s", (locale, own) => {
    keepLanguageBook(languageBookFor(locale));
    const at = "2026-10-27T14:05:09.000Z";
    const items = ["alpha", "beta", "gamma", "delta", "epsilon"];
    const dates = DATE_SHAPES.map((options) => new Real.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(new Date(at)));
    const lists = items.map((_, count) => new Real.ListFormat(locale).format(items.slice(0, count + 1)));
    const country = new Real.DisplayNames([locale], { type: "region" }), language = new Real.DisplayNames([locale], { type: "language" });
    const prices = (["EUR", "USD", "RON"] as const).map((currency) => new Real.NumberFormat(locale, { style: "currency", currency }).format(1234.5));
    const alphabet = new Real.Collator(locale);
    const countries = COUNTRY_CODES.map((code) => ({ code, label: country.of(code)! }));
    const inOrder = [...countries].sort((left, right) => alphabet.compare(left.label, right.label)).map(({ label }) => label);

    browserSetTo(own);
    // The browser the test stands for really is one that lacks the language.
    expect(new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(at)))
      .toBe(new Real.DateTimeFormat(own, { dateStyle: "long", timeZone: "UTC" }).format(new Date(at)));

    expect(DATE_SHAPES.map((options) => formatDate(locale, at, { ...options, timeZone: "UTC" }))).toEqual(dates);
    expect(items.map((_, count) => formatList(locale, items.slice(0, count + 1)))).toEqual(lists);
    expect((["EUR", "USD", "RON"] as const).map((currency) => formatMoney(locale, "1234.50", currency))).toEqual(prices);
    expect(COUNTRY_CODES.map((code) => countryName(locale, code))).toEqual(countries.map(({ label }) => label));
    expect([...countries].sort(byCountryName(locale)).map(({ label }) => label)).toEqual(inOrder);
    for (const { code } of LOCALES) expect(bookLanguageName(locale, code)).toBe(language.of(code));
    expect(languageNameIn("de", locale as "ga")).toBe(language.of("de"));
  });

  it("writes 27 October in Irish and in Maltese", () => {
    keepLanguageBook(languageBookFor("ga"));
    keepLanguageBook(languageBookFor("mt"));
    browserSetTo("en");
    expect(formatDate("ga", "2026-10-27T12:00:00Z", { dateStyle: "long", timeZone: "UTC" })).toBe("27 Deireadh Fómhair 2026");
    expect(formatDate("mt", "2026-10-27T12:00:00Z", { dateStyle: "long", timeZone: "UTC" })).toBe("27 ta’ Ottubru 2026");
    expect(formatList("ga", ["3", "5", "7"])).toBe("3, 5 agus 7");
    expect(formatListParts("ga", ["one", "two"])).toEqual([{ item: 0 }, { between: " agus " }, { item: 1 }]);
  });

  it("numbers in Irish and Maltese are written under a language tag every browser knows, to the same mark", () => {
    const options: readonly Intl.NumberFormatOptions[] = [{}, { maximumFractionDigits: 1 }, { maximumFractionDigits: 3 }, { style: "percent" },
      { style: "percent", maximumFractionDigits: 2 }, { signDisplay: "always", minimumFractionDigits: 2, maximumFractionDigits: 2 },
      { maximumFractionDigits: 1, useGrouping: false, numberingSystem: "latn" },
      ...["USD", "EUR", "RON"].flatMap((currency) => [0, 2, 4].map((digits): Intl.NumberFormatOptions =>
        ({ style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits })))];
    for (const locale of LANGUAGES_WITHOUT_BROWSER_WORDS) {
      expect(numberLocale(locale)).toMatch(/^en/u);
      for (const one of options) {
        for (const value of [0, 7, 0.31, 999, 1234.5, 1234567.891, -4.25]) {
          expect(formatNumber(locale, value, one)).toBe(new Real.NumberFormat(locale, one).format(value));
        }
      }
    }
    for (const { code } of LOCALES) if (!LANGUAGES_WITHOUT_BROWSER_WORDS.includes(code)) expect(numberLocale(code)).toBe(code);
  });
});

const UI = join(process.cwd(), "apps", "ui");
const SOURCES = ["app", "components", "lib"].flatMap((folder) =>
  readdirSync(join(UI, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/u.test(entry.name) && !/\.test\./u.test(entry.name) && !entry.parentPath.includes("node_modules"))
    .map((entry) => join(entry.parentPath, entry.name)));

const DATE_OPTIONS = new Set(["dateStyle", "timeStyle", "weekday", "era", "year", "month", "day", "hour", "minute", "second", "dayPeriod",
  "hourCycle", "hour12", "timeZoneName", "timeZone"]);

/** The date shapes a file writes: its object literals made of date options only, with the shared constants they spread in. */
function shapesIn(path: string, source: string, shared: ReadonlyMap<string, Record<string, string>>): readonly Record<string, string>[] {
  const found: Record<string, string>[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node) && node.properties.length > 0) {
      const shape: Record<string, string> = {};
      const isShape = node.properties.every((property) => {
        if (ts.isSpreadAssignment(property)) {
          const spread = ts.isIdentifier(property.expression) ? shared.get(property.expression.text) : undefined;
          Object.assign(shape, spread ?? {});
          return ts.isIdentifier(property.expression);
        }
        if (ts.isShorthandPropertyAssignment(property)) return property.name.text === "timeZone";
        if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name) || !DATE_OPTIONS.has(property.name.text)) return false;
        if (ts.isStringLiteral(property.initializer)) shape[property.name.text] = property.initializer.text;
        return ts.isStringLiteral(property.initializer) || property.name.text === "timeZone";
      });
      delete shape["timeZone"];
      if (isShape && Object.keys(shape).length > 0) found.push(shape);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return found;
}

describe("the website's source", () => {
  it("writes no date shape the book does not hold", () => {
    const shared = new Map([["CLOCK_24H", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }]]);
    const held = new Set(DATE_SHAPES.map(shapeKey));
    // The report file is made on the server alone, and `en-CA` numbers are sums, never shown; the maker's own list is the book itself.
    const never = new Set(["lib/report/reportModel.ts", "lib/i18n/languageBookMaker.ts", "lib/i18n/languageBook.ts"]);
    const sums = shapeKey({ year: "numeric", month: "2-digit", day: "2-digit" });
    const missing: string[] = [];
    let seen = 0;
    for (const path of SOURCES) {
      const name = relative(UI, path);
      if (never.has(name)) continue;
      for (const shape of shapesIn(path, readFileSync(path, "utf8"), shared)) {
        seen += 1;
        const key = shapeKey(shape as Intl.DateTimeFormatOptions);
        if (!held.has(key) && !(name === "lib/billing/formatReset.ts" && key === sums)) missing.push(`${name}: ${key}`);
      }
    }
    expect(missing).toEqual([]);
    expect(seen).toBeGreaterThan(80);
  });

  it("asks a browser for a language's words only where the book or a tag every browser knows stands before it", () => {
    const allowed: Readonly<Record<string, readonly string[]>> = {
      DateTimeFormat: [
        "lib/i18n/translate.ts", "lib/i18n/languageBook.ts", "lib/i18n/languageBookMaker.ts",
        // Numbers for a sum, in a tag every browser has.
        "lib/billing/formatReset.ts"
      ],
      NumberFormat: ["lib/i18n/translate.ts", "app/new/defaults.tsx"],
      // The two report models run on the server only; the home page and the legal page are drawn there.
      ListFormat: ["lib/i18n/translate.ts", "lib/i18n/languageBookMaker.ts", "lib/report/reportModel.ts", "lib/report/investigationReportModel.ts",
        "app/page.tsx", "components/legal/LegalBodies.tsx"],
      // Each asks the book first (`bookCountryName`, `bookLanguageName`), asks for English, or names a language in its own words.
      DisplayNames: ["lib/i18n/languageBookMaker.ts", "lib/billing/format.ts", "lib/i18n/questionLocale.ts", "lib/v4/clarifyPlace.ts",
        "components/QuestionLanguageChoice.tsx", "components/DebateLanguages.tsx", "lib/i18n/debateLanguages.ts", "lib/i18n/locales.ts", "components/legal/LegalBodies.tsx"]
    };
    for (const [name, files] of Object.entries(allowed)) {
      const users = SOURCES.filter((path) => new RegExp(`new Intl\\.${name}\\(|new displayNames\\(`, "u").test(readFileSync(path, "utf8"))
        && (name === "DisplayNames" || new RegExp(`new Intl\\.${name}\\(`, "u").test(readFileSync(path, "utf8"))))
        .map((path) => relative(UI, path)).sort();
      expect(users, name).toEqual([...files].sort());
    }
    for (const path of SOURCES) expect(readFileSync(path, "utf8"), relative(UI, path)).not.toMatch(/\.toLocale(?:Date|Time)?String\(/u);
  });

  it("keeps the maker on the server: the root layout alone imports it and gives its book to the provider", () => {
    const users = SOURCES.filter((path) => /languageBookMaker/u.test(readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gmu, "")))
      .map((path) => relative(UI, path));
    expect(users).toEqual(["app/layout.tsx"]);
    expect(readFileSync(join(UI, "app/layout.tsx"), "utf8")).toContain("<I18nProvider locale={locale} catalog={sharedCatalog} book={languageBookFor(locale)}>");
  });
});
