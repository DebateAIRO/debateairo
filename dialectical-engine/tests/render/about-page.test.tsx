import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ locale: "en", support: "offered" as "offered" | "unknown" }));
vi.mock("next/headers", async () => {
  const { LOCALE_COOKIE } = await import("../../apps/ui/lib/i18n/locales.js");
  return {
    cookies: async () => ({ get: (name: string) => (name === LOCALE_COOKIE ? { value: mocks.locale } : undefined) }),
    headers: async () => new Headers({ "user-agent": "about-page-test" })
  };
});
vi.mock("@/lib/billing/footerBilling", () => ({
  siteFooterBilling: async () => ({ billingOn: false, marks: { visa: false, mastercard: false } }),
  billingPageFooter: () => ({ billingOn: true, marks: { visa: false, mastercard: false } })
}));
vi.mock("../../apps/ui/components/support/availability.js", () => ({ useSupportOffered: () => mocks.support }));

import AboutPage, { generateMetadata } from "../../apps/ui/app/about/page.js";
import { ABOUT_PLACEHOLDER } from "../../apps/ui/lib/about/placeholder.js";
import { COMPANY } from "../../apps/ui/lib/legal/pages.js";
import chromeEnglish from "../../apps/ui/messages/en/chrome.json" with { type: "json" };
import homeEnglish from "../../apps/ui/messages/en/home.json" with { type: "json" };
import legalEnglish from "../../apps/ui/messages/en/legal.json" with { type: "json" };

const render = async (): Promise<Document> => new JSDOM(renderToStaticMarkup(await AboutPage())).window.document;
const catalog = (locale: string, namespace: string): Record<string, string> =>
  JSON.parse(readFileSync(resolve("apps/ui/messages", locale, `${namespace}.json`), "utf8")) as Record<string, string>;
const hrefs = (root: Element | null): string[] => [...(root?.querySelectorAll("a") ?? [])].map((link) => link.getAttribute("href") ?? "");
const texts = (nodes: Iterable<Element>): (string | null)[] => [...nodes].map((node) => node.textContent);
const ABOUT_KEYS = ["legal.about.title", "legal.about.letter", "legal.about.story", "legal.about.team"] as const;

/** Every string of the placeholder file, however deep. */
function slotStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(slotStrings);
  return [];
}

// Owner, 3 Dec 2026: an About page that presents the business, the team and "us" (build/app/screens/53-about.js,
// AboutLetter with the "How we got here" story). Its words are filler for now.
describe("/about: a letter from us, how we got here, the team and the company", () => {
  beforeEach(() => { mocks.locale = "en"; mocks.support = "offered"; });

  it("is titled About us, holds one title, and carries the full footer", async () => {
    const view = await render();
    expect(view.querySelector("header.ab-aHead h1.h-big")?.textContent).toBe("About us");
    expect(view.querySelectorAll("h1")).toHaveLength(1);
    expect(view.querySelector("footer.siteFooterFull")).not.toBeNull();
    expect((await generateMetadata()).title).toBe("About us · Dialectical Engine");
  });

  it("draws the design's four parts in order: the letter, how we got here, the team, the way on", async () => {
    const view = await render();
    expect(texts(view.querySelectorAll(".main h2"))).toEqual([
      legalEnglish["legal.about.letter"],
      legalEnglish["legal.contact.company"],
      legalEnglish["legal.about.story"],
      legalEnglish["legal.about.team"],
      homeEnglish["home.closingTitle"]
    ]);
    // The letter: four paragraphs around the one sentence pulled out, signed by two people.
    const letter = view.querySelector("article.ab-letter")!;
    expect(letter.querySelectorAll(":scope > p")).toHaveLength(4);
    expect(letter.querySelector("blockquote.ab-quote.q.big")?.textContent).toBe(ABOUT_PLACEHOLDER.letter.quote);
    expect(letter.querySelectorAll(".ab-sign .ab-av")).toHaveLength(2);
    // How we got here is a sequence, so the list is ordered: four steps, each with its time, its name and a line.
    const steps = [...view.querySelectorAll("ol.ab-line > li")];
    expect(steps.map((step) => step.querySelector(".b")?.textContent)).toEqual(ABOUT_PLACEHOLDER.story.map((step) => step.title));
    expect(steps.map((step) => step.querySelectorAll("p").length)).toEqual([3, 3, 3, 3]);
    // The team: one row a person, with a stand-in for the picture that a screen reader skips.
    const people = [...view.querySelectorAll("ul.ab-people > li.ab-person")];
    expect(people).toHaveLength(ABOUT_PLACEHOLDER.team.length);
    expect(people.map((row) => row.querySelector(".ab-av")?.getAttribute("aria-hidden"))).toEqual(people.map(() => "true"));
    expect(people.map((row) => row.querySelector("p.sm")?.textContent)).toEqual(ABOUT_PLACEHOLDER.team.map((member) => member.role));
  });

  it("states the company's facts from COMPANY, under the legal notice's labels, and links Contact, the legal notice and the Privacy policy", async () => {
    const view = await render();
    const panel = view.querySelector("aside.ab-aSide section.panel.ab-short")!;
    const pairs = [...panel.querySelectorAll("dl.ab-facts > dt")].filter((term) => term.querySelector("[data-placeholder]") === null)
      .map((term) => [term.textContent, term.nextElementSibling?.textContent]);
    expect(pairs).toEqual([
      [legalEnglish["legal.notice.company.name"], COMPANY.legalName],
      [legalEnglish["legal.notice.company.tradingNames"], COMPANY.tradingNames.join(", ")],
      [legalEnglish["legal.notice.company.office"], COMPANY.registeredOffice],
      [legalEnglish["legal.notice.company.cui"], COMPANY.cui]
    ]);
    // The registration code reads left to right in every language.
    expect(panel.querySelector("dl.ab-facts > dd[dir='ltr']")?.textContent).toBe(COMPANY.cui);
    expect(hrefs(panel.querySelector(".ab-links"))).toEqual(["/contact", "/legal", "/privacy"]);
    expect(texts(panel.querySelectorAll(".ab-links a"))).toEqual([
      chromeEnglish["chrome.footer.contact"], legalEnglish["legal.contact.legalNotice"], chromeEnglish["chrome.legal.privacy"]
    ]);
  });

  it("ends on the page's one lit card: the brand's own sentence, the orange button that asks a question, and Contact", async () => {
    const view = await render();
    expect(view.querySelectorAll(".main .lit, .main .crest")).toHaveLength(1);
    const card = view.querySelector(".ab-end section.says.mid")!;
    expect(card.querySelector("h2.h-page")?.textContent).toBe(homeEnglish["home.closingTitle"]);
    expect(card.querySelector(".saysT > p.t2")?.textContent).toBe(homeEnglish["home.closingLede"]);
    const actions = [...card.querySelectorAll(".saysA > a")];
    expect(actions.map((link) => [link.className, link.getAttribute("href"), link.textContent])).toEqual([
      ["btn cta lg", "/login?next=%2Fdebates", chromeEnglish["chrome.startRound"]],
      ["btn out lg", "/contact", chromeEnglish["chrome.footer.contact"]]
    ]);
    // The orange button asks a question and nothing else on the page is orange-buttoned.
    expect(view.querySelectorAll(".main .btn.cta")).toHaveLength(1);
  });

  it("marks every word that is not written yet as an English slot, and shows each slot of the placeholder file", async () => {
    const view = await render();
    const marked = [...view.querySelectorAll(".main [data-placeholder]")];
    expect(marked.length).toBeGreaterThan(15);
    // Each slot is English inside a <bdi>, so a right-to-left page keeps its punctuation at its end.
    for (const slot of marked) expect([slot.tagName, slot.getAttribute("lang")]).toEqual(["BDI", "en"]);
    const shown = marked.map((slot) => slot.textContent ?? "").join("\n");
    for (const words of new Set(slotStrings(ABOUT_PLACEHOLDER))) expect(shown, words).toContain(words);
    // Nothing that starts "Filler" stands outside a marked slot, and no name or year is passed off as written.
    for (const unmarked of view.querySelectorAll(".main p, .main blockquote, .main dt, .main dd, .main li")) {
      if (unmarked.closest("[data-placeholder]") !== null || unmarked.querySelector("[data-placeholder]") !== null) continue;
      expect(unmarked.textContent, unmarked.outerHTML).not.toMatch(/Filler|Name Surname/u);
    }
  });

  it("while words are still slots, asks search engines not to list the page", async () => {
    expect(slotStrings(ABOUT_PLACEHOLDER).length).toBeGreaterThan(0);
    expect((await generateMetadata()).robots).toEqual({ index: false, follow: false });
  });

  it("is linked from the full footer, first in its product list, under the page's own title in every language", async () => {
    // Owner, 4 Dec 2026: "Link it now", with the slots still in the page.
    const link = (await render()).querySelector("footer.siteFooterFull .fNav > .fList > li:first-child > a");
    expect([link?.getAttribute("href"), link?.textContent]).toEqual(["/about", chromeEnglish["chrome.footer.about"]]);
    expect(chromeEnglish["chrome.footer.about"]).toBe(legalEnglish["legal.about.title"]);
    for (const locale of readdirSync(resolve("apps/ui/messages"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)) {
      expect(catalog(locale, "chrome")["chrome.footer.about"], locale).toBe(catalog(locale, "legal")["legal.about.title"]);
    }
    // The one-line footer and the sign-in screens' footers have no room for it and do not hold it.
    const source = readFileSync(resolve("apps/ui/components/SiteFooter.tsx"), "utf8");
    expect(source.match(/"\/about"/gu)).toHaveLength(1);
    for (const file of ["apps/ui/components/AuthShell.tsx", "apps/ui/components/auth/AuthParts.tsx", "apps/ui/components/AgeRefusal.tsx"]) {
      expect(readFileSync(resolve(file), "utf8"), file).not.toContain('"/about"');
    }
  });

  it("speaks the reader's language: Romanian headings and the Romanian legal notice's labels", async () => {
    mocks.locale = "ro";
    const view = await render();
    const ro = catalog("ro", "legal");
    expect(view.querySelector("h1")?.textContent).toBe(ro["legal.about.title"]);
    expect(texts(view.querySelectorAll(".main h2.ab-h2"))).toEqual([ro["legal.about.letter"], ro["legal.about.story"], ro["legal.about.team"]]);
    expect(view.querySelector("dl.ab-facts > dt")?.textContent).toBe(ro["legal.notice.company.name"]);
    expect(view.querySelector(".ab-end h2")?.textContent).toBe(catalog("ro", "home")["home.closingTitle"]);
    expect((await generateMetadata()).title).toBe(`${ro["legal.about.title"]} · Dialectical Engine`);
  });

  it("has every heading in all 35 languages, and no catalogue carries a slot or a company fact", () => {
    const locales = readdirSync(resolve("apps/ui/messages"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    expect(locales).toHaveLength(35);
    expect(Object.keys(legalEnglish).filter((key) => key.startsWith("legal.about."))).toEqual([...ABOUT_KEYS]);
    const facts = [COMPANY.legalName, COMPANY.registeredOffice, COMPANY.cui];
    for (const locale of locales) {
      const legal = catalog(locale, "legal");
      for (const key of ABOUT_KEYS) {
        expect(legal[key], `${locale} ${key}`).toMatch(/\S/);
        expect(legal[key], `${locale} ${key}`).not.toMatch(/Filler|Name Surname/u);
        for (const fact of facts) expect(legal[key], `${locale} ${key}`).not.toContain(fact);
      }
      // A language that left the title in English was not translated.
      if (locale !== "en") expect(legal["legal.about.title"], locale).not.toBe(legalEnglish["legal.about.title"]);
    }
  });
});
