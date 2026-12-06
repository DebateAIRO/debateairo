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
import { ABOUT_FOUNDERS, ABOUT_PEOPLE } from "../../apps/ui/lib/about/people.js";
import { COMPANY } from "../../apps/ui/lib/legal/pages.js";
import chromeEnglish from "../../apps/ui/messages/en/chrome.json" with { type: "json" };
import homeEnglish from "../../apps/ui/messages/en/home.json" with { type: "json" };
import legalEnglish from "../../apps/ui/messages/en/legal.json" with { type: "json" };

type LegalKey = keyof typeof legalEnglish;
const render = async (): Promise<Document> => new JSDOM(renderToStaticMarkup(await AboutPage())).window.document;
const catalog = (locale: string, namespace: string): Record<string, string> =>
  JSON.parse(readFileSync(resolve("apps/ui/messages", locale, `${namespace}.json`), "utf8")) as Record<string, string>;
const locales = (): string[] =>
  readdirSync(resolve("apps/ui/messages"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
const hrefs = (root: Element | null): string[] => [...(root?.querySelectorAll("a") ?? [])].map((link) => link.getAttribute("href") ?? "");
const texts = (nodes: Iterable<Element>): (string | null)[] => [...nodes].map((node) => node.textContent);
const en = (key: LegalKey): string => legalEnglish[key];
const ABOUT_KEYS = [
  "legal.about.title", "legal.about.letter", "legal.about.story", "legal.about.team",
  "legal.about.lead", "legal.about.letterOpening", "legal.about.letterIdea", "legal.about.letterQuote",
  "legal.about.letterPeople", "legal.about.letterPromise", "legal.about.signedBy", "legal.about.signedAs",
  "legal.about.promiseTitle", "legal.about.promiseText", "legal.about.storyLead",
  "legal.about.step1.when", "legal.about.step1.title", "legal.about.step1.text",
  "legal.about.step2.when", "legal.about.step2.title", "legal.about.step2.text",
  "legal.about.step3.when", "legal.about.step3.title", "legal.about.step3.text",
  "legal.about.teamLead", "legal.about.role.founder", "legal.about.role.engineer"
] as const satisfies readonly LegalKey[];
const STEPS = [1, 2, 3].map((step) => ({
  when: en(`legal.about.step${step}.when` as LegalKey), title: en(`legal.about.step${step}.title` as LegalKey), text: en(`legal.about.step${step}.text` as LegalKey)
}));

/** A name, or a word of it, standing alone in a text (not as part of a longer word). */
const holdsName = (text: string, name: string): boolean => new RegExp(`(?<!\\p{L})${name}(?!\\p{L})`, "u").test(text);

// The About page presents the business, the team and the people behind it (build/app/screens/53-about.js, AboutLetter
// with the "How we got here" story).
describe("/about: a letter from us, how we got here, the team and the company", () => {
  beforeEach(() => { mocks.locale = "en"; mocks.support = "offered"; });

  it("is titled About us under its lead, holds one title, and carries the full footer", async () => {
    const view = await render();
    expect(view.querySelector("header.ab-aHead h1.h-big")?.textContent).toBe("About us");
    expect(view.querySelector("header.ab-aHead p.lead")?.textContent).toBe(en("legal.about.lead"));
    expect(view.querySelectorAll("h1")).toHaveLength(1);
    expect(view.querySelector("footer.siteFooterFull")).not.toBeNull();
    expect((await generateMetadata()).title).toBe("About us · Dialectical Engine");
  });

  it("draws the design's four parts in order: the letter, how we got here, the team, the way on", async () => {
    const view = await render();
    expect(texts(view.querySelectorAll(".main h2"))).toEqual([
      en("legal.about.letter"),
      en("legal.contact.company"),
      en("legal.about.story"),
      en("legal.about.team"),
      homeEnglish["home.closingTitle"]
    ]);
    expect(view.querySelector("#ab-story")?.parentElement?.querySelector("p.t2")?.textContent).toBe(en("legal.about.storyLead"));
    expect(view.querySelector("#ab-team")?.parentElement?.querySelector("p.t2")?.textContent).toBe(en("legal.about.teamLead"));
  });

  it("writes the letter as four paragraphs around the one sentence pulled out, signed by the two founders", async () => {
    const letter = (await render()).querySelector("article.ab-letter")!;
    expect(texts(letter.querySelectorAll(":scope > p"))).toEqual([
      en("legal.about.letterOpening"), en("legal.about.letterIdea"), en("legal.about.letterPeople"), en("legal.about.letterPromise")
    ]);
    expect(letter.querySelector("blockquote.ab-quote.q.big")?.textContent).toBe(en("legal.about.letterQuote"));
    // The quote stands between the second and the third paragraph.
    expect([...letter.children].map((child) => child.tagName)).toEqual(["H2", "P", "P", "BLOCKQUOTE", "P", "P", "DIV"]);
    const sign = letter.querySelector(".ab-sign")!;
    expect(sign.querySelectorAll(".ab-av")).toHaveLength(2);
    expect(ABOUT_FOUNDERS.map((founder) => founder.name)).toEqual(["Ștefan Nour", "Ciprian Dediță"]);
    expect(sign.querySelector("p.b")?.textContent).toBe("Ștefan Nour and Ciprian Dediță");
    // Each name stands in its own <bdi>, so it keeps its letter order on a right-to-left page.
    expect(texts(sign.querySelectorAll("p.b > bdi"))).toEqual(["Ștefan Nour", "Ciprian Dediță"]);
    expect(sign.querySelector("p.sm.t2")?.textContent).toBe("Founders, Dialectical Engine");
  });

  it("tells how we got here in three ordered steps, each with its time, its name and a line", async () => {
    const steps = [...(await render()).querySelectorAll("ol.ab-line > li")];
    expect(steps.map((step) => texts(step.querySelectorAll("p")))).toEqual(STEPS.map((step) => [step.when, step.title, step.text]));
    expect(STEPS.map((step) => step.when)).toEqual(["May 2026", "December 2026", "Today"]);
  });

  it("lists the three people of the team, each with a picture stand-in a screen reader skips, a name and a role", async () => {
    const people = [...(await render()).querySelectorAll("ul.ab-people > li.ab-person")];
    expect(people).toHaveLength(3);
    expect(people.map((row) => row.querySelector(".ab-av")?.getAttribute("aria-hidden"))).toEqual(["true", "true", "true"]);
    expect(people.map((row) => texts(row.querySelectorAll("p")))).toEqual([
      ["Ștefan Nour", en("legal.about.role.founder")],
      ["Ciprian Dediță", en("legal.about.role.founder")],
      ["Vlad Miron", en("legal.about.role.engineer")]
    ]);
    expect(people.map((row) => row.querySelector("p.b > bdi")?.textContent)).toEqual(ABOUT_PEOPLE.map((person) => person.name));
    expect([en("legal.about.role.founder"), en("legal.about.role.engineer")]).toEqual(["Founder", "Engineer"]);
  });

  it("states the company's four facts from COMPANY, under the legal notice's labels, and links Contact, the legal notice and the Privacy policy", async () => {
    const view = await render();
    const panel = view.querySelector("aside.ab-aSide section.panel.ab-short")!;
    const pairs = [...panel.querySelectorAll("dl.ab-facts > dt")].map((term) => [term.textContent, term.nextElementSibling?.textContent]);
    expect(pairs).toEqual([
      [en("legal.notice.company.name"), COMPANY.legalName],
      [en("legal.notice.company.tradingNames"), COMPANY.tradingNames.join(", ")],
      [en("legal.notice.company.office"), COMPANY.registeredOffice],
      [en("legal.notice.company.cui"), COMPANY.cui]
    ]);
    // The registration code reads left to right in every language.
    expect(panel.querySelector("dl.ab-facts > dd[dir='ltr']")?.textContent).toBe(COMPANY.cui);
    expect(hrefs(panel.querySelector(".ab-links"))).toEqual(["/contact", "/legal", "/privacy"]);
    expect(texts(panel.querySelectorAll(".ab-links a"))).toEqual([
      chromeEnglish["chrome.footer.contact"], en("legal.contact.legalNotice"), chromeEnglish["chrome.legal.privacy"]
    ]);
    // Under the facts, the one promise, plainly.
    expect(texts(view.querySelectorAll("aside.ab-aSide .say.tell > p"))).toEqual([en("legal.about.promiseTitle"), en("legal.about.promiseText")]);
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

  it("holds no filler: nothing is marked as unwritten, and no text says Filler or Name Surname", async () => {
    const view = await render();
    expect(view.querySelectorAll("[data-placeholder]")).toHaveLength(0);
    expect(view.querySelectorAll(".main [lang]")).toHaveLength(0);
    expect(view.body.textContent).not.toMatch(/Filler|Name Surname/u);
  });

  it("lets search engines list the page", async () => {
    expect((await generateMetadata()).robots).toBeUndefined();
  });

  it("is linked from the full footer, first in its product list, under the page's own title in every language", async () => {
    const link = (await render()).querySelector("footer.siteFooterFull .fNav > .fList > li:first-child > a");
    expect([link?.getAttribute("href"), link?.textContent]).toEqual(["/about", chromeEnglish["chrome.footer.about"]]);
    expect(chromeEnglish["chrome.footer.about"]).toBe(en("legal.about.title"));
    for (const locale of locales()) {
      expect(catalog(locale, "chrome")["chrome.footer.about"], locale).toBe(catalog(locale, "legal")["legal.about.title"]);
    }
    // The one-line footer and the sign-in screens' footers have no room for it and do not hold it.
    const source = readFileSync(resolve("apps/ui/components/SiteFooter.tsx"), "utf8");
    expect(source.match(/"\/about"/gu)).toHaveLength(1);
    for (const file of ["apps/ui/components/AuthShell.tsx", "apps/ui/components/auth/AuthParts.tsx", "apps/ui/components/AgeRefusal.tsx"]) {
      expect(readFileSync(resolve(file), "utf8"), file).not.toContain('"/about"');
    }
  });

  it("speaks the reader's language: Romanian headings, the Romanian legal notice's labels, and the same names", async () => {
    mocks.locale = "ro";
    const view = await render();
    const ro = catalog("ro", "legal");
    expect(view.querySelector("h1")?.textContent).toBe(ro["legal.about.title"]);
    expect(texts(view.querySelectorAll(".main h2.ab-h2"))).toEqual([ro["legal.about.letter"], ro["legal.about.story"], ro["legal.about.team"]]);
    expect(view.querySelector("dl.ab-facts > dt")?.textContent).toBe(ro["legal.notice.company.name"]);
    expect(view.querySelector(".ab-end h2")?.textContent).toBe(catalog("ro", "home")["home.closingTitle"]);
    expect(texts(view.querySelectorAll("ul.ab-people p.b"))).toEqual(ABOUT_PEOPLE.map((person) => person.name));
    expect((await generateMetadata()).title).toBe(`${ro["legal.about.title"]} · Dialectical Engine`);
  });

  it("has every About key, and nothing else under legal.about, in all 35 languages, with no filler and no company fact", () => {
    const all = locales();
    expect(all).toHaveLength(35);
    expect(Object.keys(legalEnglish).filter((key) => key.startsWith("legal.about."))).toEqual([...ABOUT_KEYS]);
    const facts = [COMPANY.legalName, COMPANY.registeredOffice, COMPANY.cui];
    for (const locale of all) {
      const legal = catalog(locale, "legal");
      expect(Object.keys(legal).filter((key) => key.startsWith("legal.about.")).sort(), locale).toEqual([...ABOUT_KEYS].sort());
      for (const key of ABOUT_KEYS) {
        expect(legal[key], `${locale} ${key}`).toMatch(/\S/);
        expect(legal[key], `${locale} ${key}`).not.toMatch(/Filler|Name Surname/u);
        for (const fact of facts) expect(legal[key], `${locale} ${key}`).not.toContain(fact);
      }
      // The signature puts both founders' names in, and the line under it the product's name.
      expect(legal["legal.about.signedBy"], locale).toMatch(/\{first\}[^]*\{second\}|\{second\}[^]*\{first\}/u);
      expect(legal["legal.about.signedAs"], locale).toContain("{product}");
      // A language that left the title in English was not translated.
      if (locale !== "en") expect(legal["legal.about.title"], locale).not.toBe(en("legal.about.title"));
    }
  });

  it("keeps people's names out of every catalogue: they live in lib/about/people.ts", () => {
    expect(ABOUT_PEOPLE.map((person) => person.name)).toEqual(["Ștefan Nour", "Ciprian Dediță", "Vlad Miron"]);
    const words = [...new Set(ABOUT_PEOPLE.flatMap((person) => [person.name, ...person.name.split(" ")]))];
    for (const locale of locales()) {
      for (const file of readdirSync(resolve("apps/ui/messages", locale)).filter((name) => name.endsWith(".json"))) {
        const text = readFileSync(resolve("apps/ui/messages", locale, file), "utf8");
        for (const word of words) expect(holdsName(text, word), `${locale}/${file} holds ${word}`).toBe(false);
      }
    }
  });
});
