import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ locale: "en", billingOn: false, support: "offered" as "offered" | "unknown" }));
vi.mock("next/headers", async () => {
  const { LOCALE_COOKIE } = await import("../../apps/ui/lib/i18n/locales.js");
  return {
    cookies: async () => ({ get: (name: string) => (name === LOCALE_COOKIE ? { value: mocks.locale } : undefined) }),
    headers: async () => new Headers({ "user-agent": "contact-page-test" })
  };
});
vi.mock("@/lib/billing/footerBilling", () => ({
  siteFooterBilling: async () => ({ billingOn: mocks.billingOn, marks: { visa: false, mastercard: false } }),
  billingPageFooter: () => ({ billingOn: true, marks: { visa: false, mastercard: false } })
}));
vi.mock("../../apps/ui/components/support/availability.js", () => ({ useSupportOffered: () => mocks.support }));

import ContactPage, { generateMetadata } from "../../apps/ui/app/contact/page.js";
import { ADR_URL, COMPANY } from "../../apps/ui/lib/legal/pages.js";
import chromeEnglish from "../../apps/ui/messages/en/chrome.json" with { type: "json" };
import legalEnglish from "../../apps/ui/messages/en/legal.json" with { type: "json" };

const render = async (): Promise<Document> => new JSDOM(renderToStaticMarkup(await ContactPage())).window.document;
const catalog = (locale: string, namespace: string): Record<string, string> =>
  JSON.parse(readFileSync(resolve("apps/ui/messages", locale, `${namespace}.json`), "utf8")) as Record<string, string>;
const hrefs = (root: Element | null): string[] => [...(root?.querySelectorAll("a") ?? [])].map((link) => link.getAttribute("href") ?? "");

// Owner, 29 Nov 2026: the company's address, phone and codes left the footer for this page (build/app/screens/52-contact.js).
describe("/contact: every way to reach us and the company's details", () => {
  beforeEach(() => { mocks.locale = "en"; mocks.billingOn = false; mocks.support = "offered"; });

  it("is titled Contact, with the lead line, and carries the full footer", async () => {
    const view = await render();
    expect(view.querySelector("header.ct-head h1.h-page")?.textContent).toBe("Contact");
    expect(view.querySelector("header.ct-head .lead")?.textContent).toBe("A person reads every email, and we answer in Romanian and English.");
    expect(view.querySelectorAll("h1")).toHaveLength(1);
    expect(view.querySelector("footer.siteFooterFull a[href=\"/contact\"]")?.textContent).toBe("Contact");
    expect((await generateMetadata()).title).toBe("Contact · Dialectical Engine");
  });

  it("offers three ways as living cards: an email, a call, and the help page while the help chat is offered", async () => {
    const view = await render();
    const cards = [...view.querySelectorAll("ul.ct-cards > li.card.ct-way")];
    expect(cards.map((card) => card.querySelector("a.cardLink")?.getAttribute("href"))).toEqual([
      `mailto:${COMPANY.emails.general}`,
      `tel:${COMPANY.phone.replace(/\s/g, "")}`,
      "/help"
    ]);
    expect(cards.map((card) => card.querySelector(".ct-val")?.textContent)).toEqual([COMPANY.emails.general, COMPANY.phone, "On the Help page"]);
    expect(cards[0]!.textContent).toContain(legalEnglish["legal.notice.contact.usersFor"]);
    // The address and the number read left to right in every language; the assistant's line follows the page's direction.
    expect(cards.map((card) => card.querySelector(".ct-val")?.getAttribute("dir"))).toEqual(["ltr", "ltr", null]);
    mocks.support = "unknown";
    expect((await render()).querySelectorAll("ul.ct-cards > li")).toHaveLength(2);
  });

  it("lists the mailboxes with the legal notice's own labels and lines, and its complaints route", async () => {
    const view = await render();
    const rows = [...view.querySelectorAll("ul.rows > li > a.rowLink.ct-box")];
    expect(rows.map((row) => row.getAttribute("href"))).toEqual(
      [COMPANY.emails.privacy, COMPANY.emails.legal, COMPANY.emails.reports, COMPANY.emails.authorities].map((address) => `mailto:${address}`)
    );
    expect(rows.map((row) => row.querySelector(".ct-txt .b")?.textContent)).toEqual([
      legalEnglish["legal.notice.contact.privacy"],
      legalEnglish["legal.notice.contact.legal"],
      legalEnglish["legal.notice.contact.reports"],
      "Public authorities"
    ]);
    expect(rows[3]!.textContent).toContain(legalEnglish["legal.notice.contact.authoritiesFor"]);
    const complaints = view.querySelector(".say.tell.ct-sal")!;
    expect(complaints.querySelector(".b")?.textContent).toBe(legalEnglish["legal.notice.s06.title"]);
    expect(hrefs(complaints)).toEqual([`mailto:${COMPANY.emails.reports}`, `mailto:${COMPANY.emails.legal}`, ADR_URL]);
    expect(complaints.textContent).toContain(legalEnglish["legal.notice.s06.adr"]);
  });

  it("states the company's details from COMPANY, under the legal notice's labels, and links the legal notice, Terms and Privacy policy", async () => {
    const view = await render();
    const panel = view.querySelector("section.panel.ct-co")!;
    const pairs = [...panel.querySelectorAll("dl.ct-facts > dt")].map((term) => [term.textContent, term.nextElementSibling?.textContent]);
    expect(pairs).toEqual([
      [legalEnglish["legal.notice.company.name"], COMPANY.legalName],
      [legalEnglish["legal.notice.company.tradingNames"], COMPANY.tradingNames.join(", ")],
      [legalEnglish["legal.notice.company.office"], COMPANY.registeredOffice],
      [legalEnglish["legal.notice.company.register"], COMPANY.tradeRegisterNo],
      [legalEnglish["legal.notice.company.cui"], COMPANY.cui],
      [legalEnglish["legal.notice.company.vat"], COMPANY.vat.kind === "registered" ? COMPANY.vat.number : expect.any(String)],
      [legalEnglish["legal.notice.company.capital"], COMPANY.shareCapital]
    ]);
    expect(hrefs(panel.querySelector(".ct-more"))).toEqual(["/legal", "/terms", "/privacy"]);
    expect(panel.querySelector('.ct-more a[href="/privacy"]')?.textContent).toBe(chromeEnglish["chrome.legal.privacy"]);
  });

  it("speaks the reader's language: Romanian labels are the Romanian legal notice's", async () => {
    mocks.locale = "ro";
    const view = await render();
    const ro = catalog("ro", "legal");
    expect(view.querySelector("h1")?.textContent).toBe(catalog("ro", "chrome")["chrome.footer.contact"]);
    expect(view.querySelector("ul.rows .ct-txt .b")?.textContent).toBe(ro["legal.notice.contact.privacy"]);
    expect(view.querySelector("dl.ct-facts > dt")?.textContent).toBe(ro["legal.notice.company.name"]);
  });

  it("has every new word in all 35 languages, and no catalogue carries a company fact", () => {
    const locales = readdirSync(resolve("apps/ui/messages"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    expect(locales).toHaveLength(35);
    const legalKeys = Object.keys(legalEnglish).filter((key) => key.startsWith("legal.contact."));
    expect(legalKeys.length).toBeGreaterThan(10);
    const facts = [COMPANY.legalName, COMPANY.registeredOffice, COMPANY.tradeRegisterNo, COMPANY.cui, COMPANY.phone, ...Object.values(COMPANY.emails)];
    for (const locale of locales) {
      const legal = catalog(locale, "legal");
      const chrome = catalog(locale, "chrome");
      for (const key of legalKeys) expect(legal[key], `${locale} ${key}`).toMatch(/\S/);
      expect(chrome["chrome.footer.contact"], locale).toMatch(/\S/);
      // Owner, 29 Nov 2026: the landing page's closing line left the footer, so no catalogue keeps a copy of it.
      expect(chrome["chrome.footer.say"], locale).toBeUndefined();
      for (const key of [...legalKeys, "chrome.footer.contact"]) {
        const value = legal[key] ?? chrome[key]!;
        for (const fact of facts) expect(value, `${locale} ${key}`).not.toContain(fact);
      }
    }
  });
});
