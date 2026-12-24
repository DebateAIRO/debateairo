import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import en from "../../apps/ui/messages/en/legal.json";
import ro from "../../apps/ui/messages/ro/legal.json";
import type { LocaleCode } from "../../apps/ui/lib/i18n/locales.js";
import { LegalProvidersBody } from "../../apps/ui/components/legal/LegalBodies.js";
import { legalRegister } from "../../apps/ui/lib/legal/pages.js";
import { REGISTER_CHANGES, type RegisterChange } from "../../apps/ui/lib/legal/registerChanges.js";
import { englishVersionAndDay, legalDayIso, redateRegisterChanges } from "../../apps/ui/scripts/legal-redate.mjs";

/**
 * The dated list at the bottom of the Provider Register: the Privacy Policy promises that each company added or removed is noted with its
 * date. The list is written by hand with the release that changes the companies, so these tests refuse a release that forgets it.
 */
const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

/** The companies the list says are on the Register after its last line. Throws on a line that cannot be true. */
function replay(changes: readonly RegisterChange[]): readonly string[] {
  const listed = new Set<string>();
  changes.forEach(({ date, kind, companies }, index) => {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new Error(`no such day: ${date}`);
    if ((kind === "started") !== (index === 0)) throw new Error("the list starts once, with its first line");
    if (index > 0 && date < changes[index - 1]!.date) throw new Error(`dates go backwards at ${date}`);
    if (companies.length === 0) throw new Error(`a line with no company: ${date}`);
    for (const company of companies) {
      if (kind === "removed") {
        if (!listed.delete(company)) throw new Error(`removed but never there: ${company}`);
      } else if (listed.has(company)) throw new Error(`added twice: ${company}`);
      else listed.add(company);
    }
  });
  return [...listed].sort();
}
const onThePage = () => legalRegister(null).map((entry) => entry.provider).sort();

describe("the dated list of changes to the Provider Register", () => {
  it("replayed, gives exactly the companies the page lists: a company added or removed without its line is refused", () => {
    expect(replay(REGISTER_CHANGES)).toEqual(onThePage());
  });

  it("the check sees a company without its line, a line without its company, and dates that go backwards", () => {
    const start = REGISTER_CHANGES[0]!;
    expect(replay([{ ...start, companies: start.companies.slice(1) }])).not.toEqual(onThePage());
    expect(replay([...REGISTER_CHANGES, { date: "2099-01-01", kind: "added", companies: ["Acme"] }])).not.toEqual(onThePage());
    expect(() => replay([...REGISTER_CHANGES, { date: "2026-01-01", kind: "added", companies: ["Acme"] }])).toThrow("dates go backwards");
    expect(() => replay([...REGISTER_CHANGES, { date: "2099-01-01", kind: "added", companies: [start.companies[0]!] }])).toThrow("added twice");
    expect(() => replay([...REGISTER_CHANGES, { date: "2099-01-01", kind: "removed", companies: ["Acme"] }])).toThrow("never there");
    expect(() => replay([{ ...start, date: "2026-02-31" }])).toThrow("no such day");
  });

  it("its last line carries the day the Privacy Policy that promises it takes effect, until a later policy takes a later day", () => {
    const policy = legalDayIso(englishVersionAndDay(read("apps/ui/legal/en/privacy-policy.md")).day);
    const archived = Object.values((JSON.parse(read("packages/legal-manifest/src/manifest.json")) as { archive: { PRIVACY: { en?: Record<string, { path: string }> } } })
      .archive.PRIVACY.en ?? {}).map(({ path }) => legalDayIso(englishVersionAndDay(read(path)).day));
    for (const { date } of REGISTER_CHANGES) expect([policy, ...archived], date).toContain(date);
  });

  it("the re-dating command moves the lines of the release being dated, and no other release's", () => {
    const source = '  { date: "2026-12-25", kind: "started", companies: [] },\n  { date: "2027-01-14", kind: "added", companies: [] }\n';
    const day = (year: number, month: number, of: number) => ({ year, month, day: of });
    expect(redateRegisterChanges(source, day(2027, 1, 14), day(2027, 1, 15))).toBe(source.replace("2027-01-14", "2027-01-15"));
    expect(redateRegisterChanges(source, day(2027, 2, 1), day(2027, 2, 2))).toBe(source);
    const real = read("apps/ui/lib/legal/registerChanges.ts");
    const last = REGISTER_CHANGES.at(-1)!.date.split("-").map(Number) as [number, number, number];
    expect(redateRegisterChanges(real, day(...last), day(2099, 1, 1))).toContain('{ date: "2099-01-01", kind: "');
  });

  it("shows the latest change first, each with its day in the reader's language", () => {
    const changes: readonly RegisterChange[] = [
      { date: "2026-12-25", kind: "started", companies: ["One", "Two"] },
      { date: "2027-01-14", kind: "added", companies: ["Three"] },
      { date: "2027-02-01", kind: "removed", companies: ["One"] }
    ];
    const rows = (catalog: Record<string, string>, locale: "en" | "ro", shown?: readonly RegisterChange[]) => {
      const html = renderToStaticMarkup(<LegalProvidersBody legalCatalog={catalog} locale={locale} entries={[]} changes={shown} />);
      return [...html.slice(html.indexOf('id="legal-provider-changes"')).matchAll(/<tr[\s\S]*?<\/tr>/gu)].map(([row]) => row.replace(/<\/th>/u, " | ").replace(/<[^>]+>/gu, ""));
    };
    expect(rows(en, "en", changes)).toEqual(["1 February 2027 | Removed: One", "14 January 2027 | Added: Three", "25 December 2026 | The list starts: One, Two"]);
    expect(rows(ro, "ro", changes)).toEqual(["1 februarie 2027 | Eliminate: One", "14 ianuarie 2027 | Adăugate: Three", "25 decembrie 2026 | Începutul listei: One, Two"]);
    expect(rows(en, "en").at(-1)).toMatch(/ \| The list starts: Anthropic, DeepInfra, OpenAI, Perplexity, NETOPIA Payments$/u);
  });

  it.each(readdirSync(resolve(process.cwd(), "apps/ui/messages")).map((locale) => [locale as LocaleCode]))("%s: a comma stands between every two companies, never nothing and never a space alone", (locale) => {
    const catalog = JSON.parse(read(`apps/ui/messages/${locale}/legal.json`)) as Record<string, string>;
    const companies = ["Anthropic", "OpenAI", "NETOPIA Payments"];
    const html = renderToStaticMarkup(<LegalProvidersBody legalCatalog={catalog} locale={locale} entries={[]} changes={[{ date: "2026-12-25", kind: "started", companies }]} />);
    const cell = /<td[^>]*>([\s\S]*?)<\/td>/u.exec(html.slice(html.indexOf('id="legal-provider-changes"')))![1]!;
    const text = cell.replace(/<[^>]+>/gu, "");
    const [, ...gaps] = companies.map((name, index) => (index === 0 ? "" : text.slice(text.indexOf(companies[index - 1]!) + companies[index - 1]!.length, text.indexOf(name))));
    for (const gap of gaps) expect(gap).toMatch(/^(?:, |، |、)$/u);
    // Each name is isolated, so a right-to-left sentence keeps their order.
    for (const name of companies) expect(cell, name).toContain(`<bdi>${name}</bdi>`);
  });
});
