import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ billingOn: true }));
// footerBilling.ts reaches P19's billingIsOn() through its relative import; the one plans read is answered here.
vi.mock("../../apps/ui/lib/billing/serverBilling.js", () => ({ billingIsOn: async () => mocks.billingOn }));

import { SiteFooter } from "../../apps/ui/components/SiteFooter.js";
import {
  billingPageFooter, LINE_FOOTER_BILLING_MS, rememberedLineFooterBilling, siteFooterBilling, type SiteFooterBilling
} from "../../apps/ui/lib/billing/footerBilling.js";
import { COMPANY, LEGAL_PAGES } from "../../apps/ui/lib/legal/pages.js";
import chromeEnglish from "../../apps/ui/messages/en/chrome.json" with { type: "json" };

const markup = (element: JSX.Element): Document => new JSDOM(renderToStaticMarkup(element)).window.document;
const full = (billing: SiteFooterBilling | null): Element =>
  markup(<SiteFooter variant="full" billing={billing} />).querySelector("footer.siteFooterFull")!;
const fullWithoutProp = (): Element => markup(<SiteFooter variant="full" />).querySelector("footer.siteFooterFull")!;
const hrefs = (root: Element): string[] => [...root.querySelectorAll("a")].map((link) => link.getAttribute("href") ?? "");
/** While the site is in Beta the footer also holds "Report a problem", a mail to the support address and not a page. */
const isReport = (href: string): boolean => href.startsWith("mailto:support@dezbatere.ro?subject=");
const reportHrefs = (root: Element): string[] => hrefs(root).filter(isReport);
const pageHrefs = (root: Element): string[] => hrefs(root).filter((href) => !isReport(href));
const on = (visa: boolean, mastercard: boolean, netopia = false): SiteFooterBilling =>
  ({ billingOn: true, marks: { netopia, visa, mastercard }, netopiaLogo: null });
const OFF_WITH_MARKS: SiteFooterBilling = { billingOn: false, marks: { netopia: true, visa: true, mastercard: true }, netopiaLogo: null };
const NO_MARKS = { netopia: false, visa: false, mastercard: false };
const ALL_MARKS = { netopia: true, visa: true, mastercard: true };
/** NETOPIA's hosted logo for a made-up shop id (the real one is never in the repository). */
const LOGO = "https://mny.ro/np-black-0.svg?id=123456";
/** The same logo in NETOPIA's version for a dark background. */
const LOGO_ON_DARK = "https://mny.ro/np-white-0.svg?id=123456";
const BILLING_LINKS = ["/pricing", "/terms#legal-section-12", "/cancel", "/withdraw"];
const line = (billing?: { billingOn: boolean } | null): Element =>
  markup(billing === undefined ? <SiteFooter variant="line" /> : <SiteFooter variant="line" billing={billing} />)
    .querySelector("footer.siteFooterLine")!;

describe("P21 the site footer, extended for paid plans (R3-4; the card processor's website rules, DB-IP's licence)", () => {
  it("credits DB-IP on every full footer, billing on or off, in exactly those words in every locale", () => {
    for (const root of [fullWithoutProp(), full(null), full(OFF_WITH_MARKS), full(on(false, false))]) {
      expect(root.querySelector('a[href="https://db-ip.com"]')?.textContent).toBe("IP Geolocation by DB-IP");
    }
    expect(chromeEnglish["chrome.footer.dbipCredit"]).toBe("IP Geolocation by DB-IP");
    for (const locale of readdirSync(resolve("apps/ui/messages"))) {
      const chrome = JSON.parse(readFileSync(resolve("apps/ui/messages", locale, "chrome.json"), "utf8")) as Record<string, string>;
      expect(chrome["chrome.footer.dbipCredit"], locale).toBe("IP Geolocation by DB-IP");
    }
  });

  // The redesign (build/app/kit.js fullFoot, footLine): both footers reach the seven legal pages through one "Legal" link to
  // /legal, the first of them, whose own menu lists all seven (legal-pages.test.tsx).
  it("with billing on: links pricing, delivery, cancel and withdraw, and keeps the Contact and legal pages' links", () => {
    expect(LEGAL_PAGES[0]!.href).toBe("/legal");
    const root = full(on(false, false));
    expect(hrefs(root)).toEqual(expect.arrayContaining([...BILLING_LINKS, "/legal"]));
    expect(root.querySelector('a[href="/pricing"]')?.textContent).toBe("Pricing");
    expect(root.querySelector('a[href="/terms#legal-section-12"]')?.textContent).toBe("Delivery");
    expect(root.querySelector('a[href="/cancel"]')?.textContent).toBe("Cancel a plan");
    expect(root.querySelector('a[href="/withdraw"]')?.textContent).toBe("Withdraw from contract");
    // Owner, 29 Nov 2026: the company's facts are on /contact, not in the footer; the copyright line still names the company.
    expect(root.querySelector('a[href="/contact"]')?.textContent).toBe("Contact");
    // Owner, 29 Nov 2026: the landing page's closing line left the footer as well.
    expect(root.querySelector(".fSay")).toBeNull();
    expect(root.querySelector("address, .fCo, a[href^='tel:']")).toBeNull();
    for (const fact of [COMPANY.registeredOffice, COMPANY.cui, COMPANY.tradeRegisterNo, COMPANY.phone, COMPANY.emails.privacy]) {
      expect(root.textContent, fact).not.toContain(fact);
    }
    expect(root.textContent).toContain(COMPANY.legalName);
    // Delivery, cancel and withdraw are consumer information: the LEGAL column, after the legal pages' link, in that order,
    // and cookie preferences closes it.
    const legalColumn = root.querySelectorAll(".fNav > .fList")[1]!;
    const legal = [...legalColumn.querySelectorAll("a")].map((link) => link.getAttribute("href"));
    expect(legal).toEqual(["/legal", "/terms#legal-section-12", "/cancel", "/withdraw", "/cookies"]);
    // Owner, 1 Dec 2026: "Cookies we store" is a real link to /cookies, not a button.
    expect(legalColumn.querySelector("li:last-child > a")?.textContent).toBe("Cookies we store");
  });

  it("gives the withdrawal page one name: the footer link, the page title and the Terms' name for it", () => {
    const en = (namespace: string) => JSON.parse(readFileSync(resolve("apps/ui/messages/en", `${namespace}.json`), "utf8")) as Record<string, string>;
    const ro = (namespace: string) => JSON.parse(readFileSync(resolve("apps/ui/messages/ro", `${namespace}.json`), "utf8")) as Record<string, string>;
    expect(en("chrome")["chrome.footer.withdraw"]).toBe("Withdraw from contract");
    expect(en("billing")["billing.withdrawPage.title"]).toBe("Withdraw from contract");
    expect(ro("chrome")["chrome.footer.withdraw"]).toBe("Retragere din contract");
    expect(ro("billing")["billing.withdrawPage.title"]).toBe("Retragere din contract");
    expect(readFileSync(resolve("apps/ui/legal/en/terms-of-service.md"), "utf8")).toContain("Withdraw from contract");
    expect(readFileSync(resolve("apps/ui/legal/ro/terms-of-service.md"), "utf8")).toContain("Retragere din contract");
    expect(en("chrome")["chrome.footer.delivery"]).toBe("Delivery");
    expect(ro("chrome")["chrome.footer.delivery"]).toBe("Livrarea serviciului");
  });

  it("with billing off, or with no billing facts at all (local mode alike): no pricing, delivery, cancel or withdraw link and no card mark", () => {
    for (const root of [fullWithoutProp(), full(null), full(OFF_WITH_MARKS)]) {
      for (const href of BILLING_LINKS) expect(root.querySelector(`a[href="${href}"]`), href).toBeNull();
      expect(root.querySelectorAll(".marks img")).toHaveLength(0);
      expect(hrefs(root)).toContain("/legal");
    }
  });

  it("shows exactly the card marks that the setting names", () => {
    expect(full(on(false, false)).querySelectorAll(".marks img")).toHaveLength(0);
    expect([...full(on(true, false)).querySelectorAll(".marks img")].map((image) => image.getAttribute("src"))).toEqual(["/payment-marks/visa.svg"]);
    const both = full(on(true, true));
    expect([...both.querySelectorAll(".marks img")].map((image) => image.getAttribute("alt"))).toEqual(["Visa", "Mastercard"]);
    // Each mark file in the design's placeholder box, under the group's head (kit.fullFoot: "Cards we accept"), which a
    // screen reader reads and the small footer does not draw (owner, 29 Nov 2026).
    expect([...both.querySelectorAll(".marks > .ph > img")]).toHaveLength(2);
    expect(both.querySelector(".fTrust .fGroup .fLbl.sr")?.textContent).toBe("Cards we accept");
    // With no mark to show, the band has no part for them: no head naming absent cards, no gap before ANPC's badge.
    const none = full(on(false, false));
    expect([...none.querySelectorAll(".fTrust > .fGroup")].map((part) => part.textContent)).toEqual(["Consumer protection"]);
    expect(both.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe("Cards we accept");
  });

  it("puts NETOPIA's mark first, before Visa and Mastercard, and shows no group when none of the three is there (spec §2.18)", () => {
    const netopiaOnly = full(on(false, false, true));
    expect([...netopiaOnly.querySelectorAll('[role="group"] img')].map((image) => [image.getAttribute("src"), image.getAttribute("alt")]))
      .toEqual([["/payment-marks/netopia.svg", "NETOPIA Payments"]]);
    const all = full(on(true, true, true));
    expect([...all.querySelectorAll('[role="group"] img')].map((image) => image.getAttribute("src")))
      .toEqual(["/payment-marks/netopia.svg", "/payment-marks/visa.svg", "/payment-marks/mastercard.svg"]);
    expect([...all.querySelectorAll('[role="group"] img')].map((image) => image.getAttribute("alt")))
      .toEqual(["NETOPIA Payments", "Visa", "Mastercard"]);
    expect(full(on(false, false, false)).querySelector('[role="group"]')).toBeNull();
  });

  it("names NETOPIA Payments untranslated in every locale, as Visa and Mastercard are", () => {
    expect(chromeEnglish["chrome.footer.netopia"]).toBe("NETOPIA Payments");
    for (const locale of readdirSync(resolve("apps/ui/messages"))) {
      const chrome = JSON.parse(readFileSync(resolve("apps/ui/messages", locale, "chrome.json"), "utf8")) as Record<string, string>;
      expect(chrome["chrome.footer.netopia"], locale).toBe("NETOPIA Payments");
    }
  });

  it("leaves the one-line footer to the Contact and legal pages' links, the report link and ANPC's SAL badge (15b) while billing is off or unknown", () => {
    for (const root of [line(), line(null), line({ billingOn: false })]) {
      expect(pageHrefs(root)).toEqual(["/contact", "/legal", "/cookies", "https://reclamatiisal.anpc.ro/"]);
      expect(reportHrefs(root)).toHaveLength(1);
    }
  });

  it("adds cancel and withdraw to the one-line footer while billing is on, after the legal links; never delivery, a mark or the logo", () => {
    const root = line({ billingOn: true });
    expect(pageHrefs(root)).toEqual(["/contact", "/legal", "/cancel", "/withdraw", "/cookies", "https://reclamatiisal.anpc.ro/"]);
    // The report link (a mail to the support address) follows the page links.
    expect(reportHrefs(root)).toHaveLength(1);
    expect(hrefs(root).indexOf(reportHrefs(root)[0]!)).toBe(hrefs(root).indexOf("/withdraw") + 1);
    expect(root.querySelector('a[href="/cancel"]')?.textContent).toBe("Cancel a plan");
    expect(root.querySelector('a[href="/withdraw"]')?.textContent).toBe("Withdraw from contract");
    // "Cookies we store" still closes the list of links (the language and ANPC's badge sit at its end); since
    // 1 Dec 2026 it is a real link to /cookies, not a button.
    const report = root.querySelector("a[data-report-problem]")!;
    expect(report.nextElementSibling?.matches('a[href="/cookies"]')).toBe(true);
    expect(report.nextElementSibling?.nextElementSibling?.className).toBe("footlEnd");
    expect(root.querySelector('[role="group"]')).toBeNull();
  });

  it("takes billing's state from the one plans read, the marks from PAYMENT_MARKS_AVAILABLE and the logo from NETOPIA_LOGO_ID", async () => {
    const before = { marks: process.env.PAYMENT_MARKS_AVAILABLE, logo: process.env.NETOPIA_LOGO_ID };
    try {
      delete process.env.PAYMENT_MARKS_AVAILABLE;
      delete process.env.NETOPIA_LOGO_ID;
      mocks.billingOn = false;
      expect(await siteFooterBilling()).toEqual({ billingOn: false, marks: NO_MARKS, netopiaLogo: null });
      mocks.billingOn = true;
      expect(await siteFooterBilling()).toEqual({ billingOn: true, marks: NO_MARKS, netopiaLogo: null });
      expect(billingPageFooter()).toEqual({ billingOn: true, marks: NO_MARKS, netopiaLogo: null });
      process.env.PAYMENT_MARKS_AVAILABLE = "netopia,mastercard";
      expect(billingPageFooter().marks).toEqual({ netopia: true, visa: false, mastercard: true });
      process.env.NETOPIA_LOGO_ID = "123456";
      expect(billingPageFooter().netopiaLogo).toBe(LOGO);
      expect((await siteFooterBilling()).netopiaLogo).toBe(LOGO);
      process.env.NETOPIA_LOGO_ID = "12a";
      expect(billingPageFooter().netopiaLogo).toBeNull();
    } finally {
      if (before.marks === undefined) delete process.env.PAYMENT_MARKS_AVAILABLE;
      else process.env.PAYMENT_MARKS_AVAILABLE = before.marks;
      if (before.logo === undefined) delete process.env.NETOPIA_LOGO_ID;
      else process.env.NETOPIA_LOGO_ID = before.logo;
    }
  });
});

describe("NETOPIA's hosted logo in the full footer", () => {
  const withLogo = (billingOn: boolean): SiteFooterBilling => ({ billingOn, marks: ALL_MARKS, netopiaLogo: LOGO });

  it("while billing is on: one picture, linked to NETOPIA's site in a new tab, instead of every mark file", () => {
    const root = full(withLogo(true));
    const groups = root.querySelectorAll('[role="group"]');
    expect(groups).toHaveLength(1);
    expect(groups[0]!.getAttribute("aria-label")).toBe("Cards we accept");
    expect(groups[0]!.className).toBe("marks");
    const links = groups[0]!.querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(links[0]!.getAttribute("href")).toBe("https://netopia-payments.com/");
    expect(links[0]!.getAttribute("target")).toBe("_blank");
    expect(links[0]!.getAttribute("rel")).toBe("noopener noreferrer");
    expect(links[0]!.getAttribute("title")).toBe("NETOPIA Payments");
    // Two versions of the one picture, both inside the link: the style sheet shows the one for the theme.
    const images = [...root.querySelectorAll("img")].filter((image) => image.closest(".anpc") === null);
    expect(images.map((image) => [image.className, image.getAttribute("src")])).toEqual([
      ["siteFooterNetopiaOnLight", LOGO],
      ["siteFooterNetopiaOnDark", LOGO_ON_DARK]
    ]);
    for (const image of images) {
      expect(image.parentElement).toBe(links[0]);
      expect(image.getAttribute("alt")).toBe("NETOPIA Payments, Visa, Mastercard");
      // Lazy is also what keeps the version that is not displayed from being asked for.
      expect(image.getAttribute("loading")).toBe("lazy");
      expect(image.getAttribute("referrerpolicy")).toBe("no-referrer");
      expect(image.hasAttribute("crossorigin")).toBe(false);
    }
    expect(root.querySelector('img[src^="/payment-marks/"]')).toBeNull();
  });

  it("while billing is off, or without billing facts: no logo and nothing from NETOPIA's server", () => {
    for (const root of [full(withLogo(false)), full(null), fullWithoutProp()]) {
      expect(root.querySelector('[role="group"]')).toBeNull();
      expect(root.innerHTML).not.toContain("mny.ro");
    }
  });

  /** The design's shell glue (app/design/shell.css) and the design's own stylesheet, comments taken out. */
  const sheet = (name: string): string => readFileSync(resolve("apps/ui/app/design", name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  /** The body of the rule whose selector list is exactly `selector`, inside `at` when given (an at-rule's head). */
  const ruleOf = (css: string, selector: string, at?: string): string => {
    const scope = at === undefined ? css : css.slice(css.indexOf(at));
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const found = new RegExp(`(?:^|[{}\\s])${escaped}\\{([^}]*)\\}`).exec(scope);
    expect(found, `${at ?? ""} ${selector}`).not.toBeNull();
    return found![1]!;
  };

  it("sits on a white chip in the light theme, inside NETOPIA's 250 x 50 box; each mark file has its own white chip in both themes", () => {
    const shell = sheet("shell.css");
    // The design's placeholder box (.ph) is the chip: the surface colour, white in the light theme.
    expect(sheet("tokens.css")).toMatch(/:root\{[^}]*--surface:#FFFFFF;/);
    expect(ruleOf(sheet("app.css"), ".ph")).toContain("background:var(--surface)");
    // 24px tall at NETOPIA's 418 x 75: 134 x 24, inside 250 x 50.
    const image = ruleOf(shell, ".markNetopia img");
    for (const part of ["height:24px", "aspect-ratio:418 / 75", "object-fit:contain"]) expect(image).toContain(part);
    expect(418 * 24 / 75).toBeLessThanOrEqual(250);
    // A mark file is drawn for a white ground: a white chip in both themes, kept white in a high-contrast mode too.
    const chip = ruleOf(shell, ".marks > .ph:not(.markNetopia)");
    expect(chip).toContain("background:#fff");
    expect(chip).toContain("forced-color-adjust:none");
    // An image that did not load shows its alt text on the chip, never a broken-image icon.
    expect(ruleOf(shell, ".markNetopia img::after")).toContain("content:attr(alt)");
  });

  it("shows the white version in the dark theme, and the blue one on its chip everywhere else", () => {
    const shell = sheet("shell.css");
    // Outside the dark theme's rules the white version is never displayed.
    expect(ruleOf(shell, ".markNetopia .siteFooterNetopiaOnDark")).toBe("display:none");
    // The dark theme (chosen, or the system's with no choice kept) shows the white version, only on a screen in normal
    // colours: paper and a high-contrast mode keep the blue version, on a white chip.
    const chosen = "@media screen and (forced-colors: none){";
    const system = "@media screen and (forced-colors: none) and (prefers-color-scheme: dark){";
    expect(ruleOf(shell, ':root[data-mode="chamber"] .markNetopia .siteFooterNetopiaOnLight', chosen)).toBe("display:none");
    expect(ruleOf(shell, ':root[data-mode="chamber"] .markNetopia .siteFooterNetopiaOnDark', chosen)).toBe("display:block");
    expect(ruleOf(shell, ':root:not([data-mode="terracotta"]) .markNetopia .siteFooterNetopiaOnLight', system)).toBe("display:none");
    expect(ruleOf(shell, ':root:not([data-mode="terracotta"]) .markNetopia .siteFooterNetopiaOnDark', system)).toBe("display:block");
    const keep = ruleOf(shell, ".markNetopia", "@media print, (forced-colors: active){");
    expect(keep).toContain("background:#fff");
    expect(keep).toContain("forced-color-adjust:none");
    // No other rule names a theme for the logo: four rules, each inside one of the two screen-only blocks.
    expect(shell.split(".markNetopia .siteFooterNetopiaOn").length - 1).toBe(5);
    for (const match of shell.matchAll(/data-mode="(?:chamber|terracotta)"\][^{]*markNetopia/g)) {
      const before = shell.slice(0, match.index);
      expect(before.lastIndexOf("@media screen and (forced-colors: none)")).toBeGreaterThan(before.lastIndexOf("}}"));
    }
  });

  it("builds its alt text from the brand keys, the same in every locale", () => {
    for (const locale of readdirSync(resolve("apps/ui/messages"))) {
      const chrome = JSON.parse(readFileSync(resolve("apps/ui/messages", locale, "chrome.json"), "utf8")) as Record<string, string>;
      expect([chrome["chrome.footer.netopia"], chrome["chrome.footer.visa"], chrome["chrome.footer.mastercard"]].join(", "), locale)
        .toBe("NETOPIA Payments, Visa, Mastercard");
    }
  });
});

describe("the one-line footer's billing read", () => {
  it("reads the plans route at most once a minute, shares one read between pages, and reads again after a minute", async () => {
    let clock = 1_000_000;
    let reads = 0;
    let answer = true;
    const read = async (): Promise<boolean> => { reads += 1; return answer; };
    const lineBilling = rememberedLineFooterBilling(read, () => clock);
    expect(await Promise.all([lineBilling(), lineBilling()])).toEqual([{ billingOn: true }, { billingOn: true }]);
    expect(reads).toBe(1);
    answer = false;
    clock += LINE_FOOTER_BILLING_MS - 1;
    expect(await lineBilling()).toEqual({ billingOn: true });
    expect(reads).toBe(1);
    clock += 1;
    expect(await lineBilling()).toEqual({ billingOn: false });
    expect(reads).toBe(2);
    // A clock that went back reads again rather than keep an answer longer than a minute.
    clock -= 10;
    expect(await lineBilling()).toEqual({ billingOn: false });
    expect(reads).toBe(3);
    expect(LINE_FOOTER_BILLING_MS).toBe(60_000);
  });

  it("uses billingIsOn's rule (only the plans route's 404 is off), and a read that fails outright shows nothing and is not kept", async () => {
    let clock = 0;
    let fail = true;
    let reads = 0;
    const lineBilling = rememberedLineFooterBilling(async () => { reads += 1; if (fail) throw new Error("boom"); return true; }, () => clock);
    expect(await lineBilling()).toEqual({ billingOn: false });
    fail = false;
    expect(await lineBilling()).toEqual({ billingOn: true });
    expect(reads).toBe(2);
    expect(await lineBilling()).toEqual({ billingOn: true });
    expect(reads).toBe(2);
    // The root layout's read is billingIsOn itself (mocked here): its answer is the footer's.
    const source = readFileSync(resolve("apps/ui/lib/billing/footerBilling.ts"), "utf8");
    expect(source).toContain("export const lineFooterBilling = rememberedLineFooterBilling(billingIsOn);");
  });
});
