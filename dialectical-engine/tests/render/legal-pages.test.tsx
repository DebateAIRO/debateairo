// @vitest-environment jsdom

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import chromeEnglish from "../../apps/ui/messages/en/chrome.json" with { type: "json" };
import legalEnglish from "../../apps/ui/messages/en/legal.json" with { type: "json" };
import { CONSENT_KEY, subscribeToPreferenceRequests } from "../../apps/ui/lib/consent.js";
import { LOCALE_COOKIE } from "../../apps/ui/lib/i18n/locales.js";
import {
  ADR_URL,
  COMPANY,
  isUnverified,
  LEGAL_BROWSER_STORAGE,
  LEGAL_COOKIES,
  LEGAL_INVENTORY,
  LEGAL_PAGES,
  MODEL_PROVIDERS,
  providerRegister,
  TERMS_VERSIONS
} from "../../apps/ui/lib/legal/pages.js";
import { archivedLegalText } from "../../apps/ui/lib/legal/archive.js";
import { PRIVACY_POLICY } from "../../apps/ui/lib/privacyPolicy.js";
import { TERMS_OF_SERVICE } from "../../apps/ui/lib/termsOfService.js";
import { LegalPageLayout } from "../../apps/ui/components/legal/LegalPageLayout.js";
import {
  LegalCookiesBody,
  LegalDocumentBody,
  LegalHealthBody,
  LegalNoticeBody,
  LegalProvidersBody,
  LegalVersionsBody
} from "../../apps/ui/components/legal/LegalBodies.js";
import { SiteFooter } from "../../apps/ui/components/SiteFooter.js";

/**
 * Turn 15 — legal pages and footer (design 15a/15b/15c).
 *
 * The pages state facts about the running product, so the facts are pinned to
 * the code that makes them true: a cookie the API stops setting, or a model
 * family the UI stops knowing, turns this suite red instead of leaving a legal
 * page that describes a different product.
 */

const source = (path: string): string => readFileSync(resolve(process.cwd(), path), "utf8");
const REPORT_CHECK_LINE = legalEnglish["legal.providers.purpose.reportCheck"];

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

function render(element: ReactElement): HTMLDivElement {
  act(() => root?.render(element));
  if (container === null) throw new Error("no container");
  return container;
}

const texts = (nodes: Iterable<Element>): string[] => [...nodes].map((node) => node.textContent?.trim() ?? "");

const catalog = (locale: string, namespace: "chrome" | "legal"): Record<string, string> =>
  JSON.parse(source(`apps/ui/messages/${locale}/${namespace}.json`));

describe("the seven legal pages share one navigation", () => {
  it("lists the seven pages, the legal notice first, with their public paths", () => {
    expect(LEGAL_PAGES.map(({ key, href }) => [key, href])).toEqual([
      ["notice", "/legal"],
      ["terms", "/terms"],
      ["versions", "/terms/versions"],
      ["privacy", "/privacy"],
      ["cookies", "/cookies"],
      ["providers", "/providers"],
      ["health", "/privacy/us-health-data"]
    ]);
  });

  it("has a page.tsx for every path, so no navigation link can 404", () => {
    for (const { href } of LEGAL_PAGES) {
      expect(() => source(`apps/ui/app${href}/page.tsx`), href).not.toThrow();
    }
  });

  it("marks the current page and renders the heading block and the full footer", () => {
    const view = render(
      <LegalPageLayout
        current="cookies"
        chromeCatalog={chromeEnglish}
        legalCatalog={legalEnglish}
        eyebrow="COOKIE POLICY"
        title="Cookies"
        meta="All first-party"
      >
        <p>body</p>
      </LegalPageLayout>
    );
    const nav = view.querySelector("nav.legalNav");
    expect(nav?.getAttribute("aria-label")).toBe(legalEnglish["legal.navLabel"]);
    // The seven pages, then "Cookies we store" (owner, 2 Dec 2026: it left the footers for this menu).
    const cookies = nav?.querySelector<HTMLAnchorElement>("a[data-cookie-preferences]");
    expect(cookies?.getAttribute("href")).toBe("/cookies");
    expect(cookies?.textContent).toBe(chromeEnglish["chrome.footer.cookiePreferences"]);
    expect(nav?.querySelector(".menu > a:last-child")).toBe(cookies);
    expect(cookies?.hasAttribute("aria-current")).toBe(false);
    const links = [...(nav?.querySelectorAll("a:not([data-cookie-preferences])") ?? [])];
    expect(links.map((link) => link.getAttribute("href"))).toEqual(LEGAL_PAGES.map(({ href }) => href));
    expect(texts(links)).toEqual([
      "Company details and contact",
      "Terms of service",
      "Terms versions",
      "Privacy policy (GDPR)",
      "Cookie policy",
      "Model providers",
      "US health data privacy"
    ]);
    expect(links.filter((link) => link.getAttribute("aria-current") === "page").map((link) => link.getAttribute("href")))
      .toEqual(["/cookies"]);
    expect(view.querySelector("h1")?.textContent).toBe("Cookies");
    // The head of the page (kit `head`): the line above the title, the title, the line under it.
    expect(view.querySelector("header.docHead .lg-headT > p.sm")?.textContent).toBe("COOKIE POLICY");
    expect(view.querySelector("header.docHead .lg-headT > .lead")?.textContent).toBe("All first-party");
    expect(view.querySelector("footer.siteFooterFull")).not.toBeNull();
  });
});

describe("the legal notice states the company and seller details from one constant", () => {
  const renderNotice = (locale: string) =>
    render(
      <LegalNoticeBody legalCatalog={catalog(locale, "legal")} chromeCatalog={catalog(locale, "chrome")} locale={locale as never} />
    );
  it("ends the seller sentence with one full stop, though the company name already ends in one", () => {
    const view = render(
      <LegalNoticeBody legalCatalog={catalog("en", "legal")} chromeCatalog={catalog("en", "chrome")} locale="en" billingOn />
    );
    expect(view.textContent).toContain("your invoices are with DMS Merchandise Shop S.R.L.");
    expect(view.textContent).not.toContain("S.R.L..");
  });
  const factCell = (view: HTMLElement, labelKey: string, locale = "en") =>
    [...view.querySelectorAll(".lg-kv tr")]
      .find((row) => row.querySelector("th")?.textContent === catalog(locale, "legal")[labelKey])
      ?.querySelector("td");

  it("has a /legal route built like the other legal pages", () => {
    const page = source("apps/ui/app/legal/page.tsx");
    expect(page).toMatch(/legalPageMetadata\("notice"\)/);
    expect(page).toMatch(/<LegalPageLayout\s+current="notice"/);
    expect(page).toMatch(/<LegalNoticeBody /);
    // The redesign's bar shows no page title (build/app/kit.js top); /legal is reached from every page through the one-line
    // footer the layout draws under it, and from the full footer (kit.footLine, kit.fullFoot: one "Legal" link).
    expect(source("apps/ui/components/TopBar.tsx")).not.toMatch(/"\/legal": "chrome\./);
    expect(source("apps/ui/components/SiteFooter.tsx").match(/<a href="\/legal">\{t\(catalog, "chrome\.legalPages"\)\}<\/a>/g)).toHaveLength(2);
  });

  it("renders /legal in the shared layout with the notice marked current", () => {
    const view = render(
      <LegalPageLayout current="notice" chromeCatalog={chromeEnglish} legalCatalog={legalEnglish} eyebrow="E" title="Legal notice" meta="M">
        <LegalNoticeBody legalCatalog={legalEnglish} chromeCatalog={chromeEnglish} locale="en" />
      </LegalPageLayout>
    );
    expect(view.querySelector("nav.legalNav a[aria-current='page']")?.getAttribute("href")).toBe("/legal");
    expect(texts(view.querySelectorAll(".secNo"))).toEqual(["01", "02", "03", "04", "05", "06", "07"]);
    expect(view.querySelector("footer.siteFooterFull a[href='/legal']")).not.toBeNull();
  });

  it("takes every company fact from COMPANY, never from a catalogue", () => {
    const view = renderNotice("en");
    expect(factCell(view, "legal.notice.company.name")?.textContent).toBe(COMPANY.legalName);
    expect(factCell(view, "legal.notice.company.tradingNames")?.textContent).toBe(COMPANY.tradingNames.join(" · "));
    expect(factCell(view, "legal.notice.company.office")?.textContent).toBe(COMPANY.registeredOffice);
    expect(factCell(view, "legal.notice.company.register")?.textContent).toBe(COMPANY.tradeRegisterNo);
    expect(factCell(view, "legal.notice.company.cui")?.textContent).toBe(COMPANY.cui);
    expect(factCell(view, "legal.notice.company.capital")?.textContent).toBe(COMPANY.shareCapital);
    expect(factCell(view, "legal.notice.company.representative")?.textContent).toBe(COMPANY.representative);
    expect(factCell(view, "legal.notice.contact.phone")?.textContent).toBe(COMPANY.phone);
    expect(view.querySelector(".sec p")?.textContent).toBe(
      `${COMPANY.tradingNames[0]} is run by ${COMPANY.legalName}, a company registered in Romania.`
    );
    for (const address of Object.values(COMPANY.emails)) expect(view.textContent).toContain(address);
    // No catalogue in any locale may carry a company fact: filling COMPANY once must update all 35.
    const facts = [COMPANY.legalName, COMPANY.tradeRegisterNo, COMPANY.phone, ...Object.values(COMPANY.emails)];
    for (const locale of readdirSync(resolve(process.cwd(), "apps/ui/messages"))) {
      const values = Object.entries(catalog(locale, "legal"))
        .filter(([key]) => key.startsWith("legal.notice."))
        .map(([, value]) => value)
        .join("\n");
      for (const fact of facts) expect(values, `${locale}/legal carries ${fact}`).not.toContain(fact);
    }
  });

  it("renders the owner's facts as written, and never links a bracketed address", () => {
    const view = renderNotice("en");
    // The owner filled the company facts on 9 October 2026 (Date-de-completat-Termeni-Confidentialitate.docx; ANAF record).
    expect(COMPANY.legalName).toBe("DMS Merchandise Shop S.R.L.");
    expect(COMPANY.tradeRegisterNo).toBe("J2022000426271");
    expect(factCell(view, "legal.notice.company.register")?.textContent).toBe("J2022000426271");
    // Paid plans (P21, R3-4): VAT-registered; the RO VAT code is RO + the CUI.
    expect(COMPANY.vat).toEqual({ kind: "registered", number: "RO45935221" });
    expect(factCell(view, "legal.notice.company.vat")?.textContent).toBe("RO45935221");
    for (const fact of [COMPANY.registeredOffice, COMPANY.cui, COMPANY.shareCapital, COMPANY.representative, COMPANY.phone]) {
      expect(isUnverified(fact), fact).toBe(false);
    }
    const mailto = [...view.querySelectorAll("a[href^='mailto:']")].map((link) => link.getAttribute("href"));
    expect([...mailto].sort()).toEqual(
      Object.values(COMPANY.emails).filter((address) => !isUnverified(address)).map((address) => `mailto:${address}`).sort()
    );
    expect(mailto).toContain("mailto:privacy@dezbatere.ro");
    expect(view.querySelector("a[href^='mailto:[']")).toBeNull();
  });

  it("names both Digital Services Act contact points and the languages we answer in", () => {
    const view = renderNotice("en");
    const labels = texts(view.querySelectorAll(".lg-kv th"));
    expect(labels).toContain("Contact point for authorities (EU Digital Services Act, Art. 11)");
    expect(labels).toContain("Contact point for users (Art. 12)");
    expect(factCell(view, "legal.notice.contact.authorities")?.textContent).toContain(COMPANY.emails.authorities);
    expect(factCell(view, "legal.notice.contact.users")?.textContent).toContain(COMPANY.emails.general);
    expect(factCell(view, "legal.notice.contact.languages")?.textContent).toBe("Romanian and English");
    expect(view.textContent).toContain("A person reads these mailboxes.");
    const ro = renderNotice("ro");
    expect(factCell(ro, "legal.notice.contact.languages", "ro")?.textContent).toBe("Română și engleză");
  });

  it("links the dispute resolution route the Terms name, the terms, AI transparency and the reading list — and not the closed EU ODR platform", () => {
    const view = renderNotice("en");
    const hrefs = [...view.querySelectorAll("a")].map((link) => link.getAttribute("href") ?? "");
    expect(hrefs).toContain(ADR_URL);
    expect(ADR_URL).toBe("https://reclamatiisal.anpc.ro/");
    expect(hrefs).toEqual(
      expect.arrayContaining(["/ai-transparency", "/terms#legal-section-13", "/terms#legal-section-18", "/terms", "/privacy", "/cookies", "/providers"])
    );
    expect(hrefs.filter((href) => /ec\.europa\.eu\/consumers\/odr|\/odr\b/i.test(href))).toEqual([]);
    expect(view.textContent).not.toMatch(/\bODR\b|online dispute resolution/i);
    // The withdrawal and disputes links point at the sections they name, in every edition.
    expect(TERMS_OF_SERVICE.sections.find(({ no }) => no === "13")?.title).toBe("Your right of withdrawal");
    expect(TERMS_OF_SERVICE.sections.find(({ no }) => no === "18")?.title).toBe("Governing law and where disputes are heard");
  });

  it("states no price: paid plans do not exist yet", () => {
    const view = renderNotice("en");
    expect(view.textContent).not.toMatch(/[€$£]|\bEUR\b|\bUSD\b|\blei\b/);
    expect(view.textContent).toContain("Paid plans are not available yet.");
  });

  it("gives everyone the 14-day withdrawal in section 05, before and after paid plans start (owner's decision of 16 November 2026)", () => {
    const before = renderNotice("en").textContent ?? "";
    expect(legalEnglish["legal.notice.s05.body"]).toBe(
      "When paid plans start, you will have a 14-day right of withdrawal wherever you live, explained in section 13 of the Terms."
        + " Annex A of the Terms says what else the law gives you where you live."
    );
    expect(before).toContain(legalEnglish["legal.notice.s05.body"]);
    const paid = render(
      <LegalNoticeBody legalCatalog={catalog("en", "legal")} chromeCatalog={catalog("en", "chrome")} locale="en" billingOn />
    ).textContent ?? "";
    // The refund is measured by the plan's credit used alone; days do not count.
    expect(legalEnglish["legal.notice.s05.bodyPaid"]).toBe(
      "Wherever you live, you can withdraw from a paid plan within 14 days of subscribing, as section 13 of the Terms explains."
        + " You get back the price minus the share of the plan's credit you have used."
        + " Annex A of the Terms says what else the law gives you where you live."
    );
    expect(paid).toContain(legalEnglish["legal.notice.s05.bodyPaid"]);
    expect(paid).not.toContain(legalEnglish["legal.notice.s05.body"]);
    // Neither text keeps the right for the EU and the EEA alone, or the earlier refund wording.
    for (const text of [before, paid]) {
      expect(text).not.toMatch(/consumers in the EU and the EEA|If you live in the EU or the EEA|For users elsewhere|the part already used|days used/u);
    }
  });

  it("gives the Japanese page its statutory title, and every locale its own title", () => {
    expect(catalog("ja", "legal")["legal.notice.title"]).toBe("特定商取引法に基づく表記");
    expect(catalog("ja", "chrome")["chrome.legal.notice"]).toBe("特定商取引法に基づく表記");
    for (const locale of readdirSync(resolve(process.cwd(), "apps/ui/messages")).filter((code) => code !== "en")) {
      expect(catalog(locale, "legal")["legal.notice.title"], locale).not.toBe(legalEnglish["legal.notice.title"]);
    }
  });

  it("renders the Arabic notice in Arabic, with the facts left as written", () => {
    // The root layout sets <html dir> from the locale; Arabic is declared right-to-left.
    expect(source("apps/ui/lib/i18n/locales.ts")).toMatch(/locale\("ar", "[^"]+", "[^"]+", "rtl"\)/);
    expect(source("apps/ui/app/layout.tsx")).toMatch(/dir=\{localeDefinition\.dir\}/);
    const view = renderNotice("ar");
    const arabic = catalog("ar", "legal");
    expect(view.querySelector("h2")?.textContent).toBe(arabic["legal.notice.s01.title"]);
    expect(factCell(view, "legal.notice.company.register", "ar")?.textContent).toBe(COMPANY.tradeRegisterNo);
    // Left-to-right facts are isolated, so right-to-left text cannot reorder them into "[…/…/J40]".
    expect(factCell(view, "legal.notice.company.register", "ar")?.querySelector("bdi")?.textContent).toBe(COMPANY.tradeRegisterNo);
    const isolated = texts(view.querySelectorAll("bdi"));
    for (const fact of [COMPANY.legalName, COMPANY.phone, ...Object.values(COMPANY.emails)]) expect(isolated).toContain(fact);
    expect(factCell(view, "legal.notice.contact.languages", "ar")?.textContent).toMatch(/[\u0600-\u06FF]/);
  });
});

describe("the text pages render the same documents as the sign-up modals", () => {
  it("renders every section of the privacy policy with its number, title and blocks", async () => {
    const view = render(<LegalDocumentBody document={PRIVACY_POLICY} />);
    const sections = [...view.querySelectorAll("section.sec")];
    expect(sections).toHaveLength(PRIVACY_POLICY.sections.length);
    expect(texts(view.querySelectorAll(".secNo"))).toEqual(PRIVACY_POLICY.sections.map(({ no }) => no));
    expect(texts(view.querySelectorAll(".sec h2"))).toEqual(PRIVACY_POLICY.sections.map(({ title }) => title));
    // Every line of the text is drawn: a plain list's items as list items, a table's rows as table rows (the design
    // draws the tables as tables; tests/render/a11y-legal-table-headers.test.tsx checks each row's cells).
    const listItems = PRIVACY_POLICY.sections.flatMap(({ blocks }) =>
      blocks.flatMap((block) => (block.kind === "list" && block.table === undefined ? block.items : []))
    );
    const tableRows = PRIVACY_POLICY.sections.flatMap(({ blocks }) =>
      blocks.flatMap((block) => (block.kind === "list" && block.table !== undefined ? block.table.rows : []))
    );
    expect(view.querySelectorAll(".sec ul.list > li")).toHaveLength(listItems.length);
    expect(view.querySelectorAll(".sec tbody tr")).toHaveLength(tableRows.length);
    // Ids are page-owned so they can never collide with the modal's `policy-section-*` ids.
    expect(sections[0]?.id).toBe(`legal-section-${PRIVACY_POLICY.sections[0]?.no}`);
    expect(view.querySelector("[id^='policy-section-']")).toBeNull();
    // REV-S01 p2 PT2-N2: every stored-item name the policy text carries (the §13 lines) is drawn as its own
    // left-to-right run, in every edition — on a right-to-left page a bare `__Host-…` line shows as `Host-…__`.
    const editions = readdirSync(resolve(process.cwd(), "apps/ui/lib/legal"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(editions).toEqual(expect.arrayContaining(["ar", "he", "ja"]));
    for (const edition of ["en", ...editions]) {
      const document = edition === "en"
        ? PRIVACY_POLICY
        : ((await import(resolve(process.cwd(), "apps/ui/lib/legal", edition, "privacyPolicy.ts"))) as {
            PRIVACY_POLICY: typeof PRIVACY_POLICY;
          }).PRIVACY_POLICY;
      const page = render(<LegalDocumentBody document={document} />);
      // S03 owns the Policy §13 row for this new key and merges it before GATE(S05).
      // Its cross-slice privacy-policy-cookie-table suite checks that row then.
      for (const { name } of LEGAL_INVENTORY.filter(({ name }) => name !== "debateai.support.offered.v1")) {
        // A bearer name is a prefix of its CSRF companion; count complete stored-name tokens.
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        // Counted on what is drawn: a table row's sr-only spoken copy (`.srOnly`) repeats its names for screen readers.
        const drawn = page.cloneNode(true) as Element;
        drawn.querySelectorAll(".srOnly").forEach((copy) => copy.remove());
        // A table's cells sit side by side with no space between their texts: end each with one, as the eye reads them.
        drawn.querySelectorAll("th, td").forEach((cell) => cell.append(" "));
        const written = (drawn.textContent ?? "").match(new RegExp(`${escaped}(?![A-Za-z0-9_.-])`, "g"))?.length ?? 0;
        const isolated = [...drawn.querySelectorAll("[dir='ltr']")].filter((node) => node.textContent === name).length;
        expect(written, `${edition}: ${name} is in the policy`).toBeGreaterThan(0);
        expect(isolated, `${edition}: every ${name} is its own left-to-right run`).toBe(written);
      }
    }
  });

  // a11y repair (2026-11-19) and the redesign: the policy's tables are real tables again (kit `cols`, `inv`), so a
  // screen reader names every value by its column header.
  it("on the page, every table of the policy is a real table: each column named, each row headed, the cells' own words", () => {
    const host = render(<LegalDocumentBody document={PRIVACY_POLICY} />);
    for (const section of PRIVACY_POLICY.sections) {
      const blocks = section.blocks.filter((block) => block.kind === "list" && block.table !== undefined);
      if (blocks.length === 0) continue;
      const first = blocks[0];
      if (first === undefined || first.kind !== "list" || first.table === undefined) throw new Error("unreachable");
      const tables = host.querySelectorAll(`#legal-section-${section.no.replace(".", "\\.")} table`);
      // A table the draft broke with blank lines (§07) is still one table.
      expect(tables, `§${section.no}`).toHaveLength(1);
      const table = tables[0]!;
      expect(table.getAttribute("role")).toBe("table");
      const head = [...table.querySelectorAll("thead th")];
      expect(head.map((cell) => cell.textContent), `§${section.no} column names`).toEqual([...first.table.head]);
      for (const cell of head) expect([cell.getAttribute("scope"), cell.getAttribute("role")]).toEqual(["col", "columnheader"]);
      const rows = [...table.querySelectorAll("tbody tr")];
      const cells = blocks.flatMap((block) => (block.kind === "list" && block.table !== undefined ? block.table.rows : []));
      expect(rows, `§${section.no} rows`).toHaveLength(cells.length);
      rows.forEach((row, index) => {
        const drawn = [...row.children].map((cell) => {
          const copy = cell.cloneNode(true) as Element;
          copy.querySelectorAll("[aria-hidden='true']").forEach((label) => label.remove());
          return copy.textContent;
        });
        expect(drawn, `§${section.no} row ${index}`).toEqual([...cells[index]!]);
        expect(row.children[0]?.getAttribute("role"), `§${section.no} row ${index} head`).toMatch(/^(rowheader|cell)$/);
      });
    }
  });

  it("renders the terms of service from the terms document", () => {
    const view = render(<LegalDocumentBody document={TERMS_OF_SERVICE} />);
    expect(texts(view.querySelectorAll(".sec h2"))).toEqual(TERMS_OF_SERVICE.sections.map(({ title }) => title));
  });

  it("the footer's delivery link lands on the Terms section that holds the delivery rules", () => {
    const view = render(<LegalDocumentBody document={TERMS_OF_SERVICE} />);
    expect(view.querySelector("#legal-section-12")?.textContent).toContain("Delivery.");
  });
});

describe("the terms versions page lists only versions that exist", () => {
  const minor = (version: string): number => Number(version.split(".")[1]);

  // Version 1.0 is the first published text: the pre-launch drafts were never offered to the public and are not kept.
  // Version 1.1 replaced it, version 1.2 replaced 1.1, version 1.3 replaced 1.2 and version 1.4 replaced 1.3, so the
  // page lists 1.4, in force, and 1.3, 1.2, 1.1 and 1.0, each linked to its archived text.
  // Version 1.0 is the first published text (owner's decision of 4 December 2026: the drafts numbered up to 1.5 were
  // never offered to the public and are not kept), so the page lists it alone and says no earlier version exists.
  it("names the current version, linked to its text, and says no earlier version has been published", () => {
    expect(TERMS_OF_SERVICE.eyebrow).toContain(`v${TERMS_VERSIONS[0]?.version}`);
    const view = render(<LegalVersionsBody legalCatalog={legalEnglish} />);
    const rows = view.querySelectorAll("ol.lg-vers > li");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.querySelector("a")?.getAttribute("href")).toBe("/terms");
    expect(rows[0]?.querySelector(".tag.tell")?.textContent).toBe(legalEnglish["legal.versions.current"]);
    expect(TERMS_VERSIONS.map(({ version }) => version)).toEqual(["1.0"]);
    expect(view.querySelector(".lg-none")?.textContent).toBe(legalEnglish["legal.versions.none"]);
  });

  it("has a row for every version from 1.0 to the current one, newest first, so a skipped number shows up here", () => {
    const current = minor(TERMS_VERSIONS[0]?.version ?? "1.0");
    expect(TERMS_VERSIONS.map(({ version }) => version))
      .toEqual(Array.from({ length: current + 1 }, (_, index) => `1.${current - index}`));
  });

  it("has a row for every version the Terms' own change history names", () => {
    const history = source("apps/ui/legal/en/terms-of-service.md");
    const named = new Set([...history.matchAll(/Version (\d+\.\d+) replaced version (\d+\.\d+)/g)].flatMap(([, newer, older]) => [newer, older]));
    const listed = TERMS_VERSIONS.map(({ version }) => version);
    for (const version of named) expect(listed, `Terms ${version}`).toContain(version);
  });

  it("shows no effective date, and no unfilled [placeholder], on any row in any language (no dates until go-live)", () => {
    for (const locale of readdirSync(resolve(process.cwd(), "apps/ui/messages"))) {
      const view = render(<LegalVersionsBody legalCatalog={catalog(locale, "legal")} />);
      for (const row of view.querySelectorAll("ol.lg-vers > li")) {
        expect(row.textContent, `${locale}: «${row.textContent}»`).not.toMatch(/[[\]［］【】]/u);
      }
      expect(catalog(locale, "legal")["legal.versions.v2.date"], `${locale} still carries the date placeholder`).toBeUndefined();
    }
  });
});

describe("the cookie policy describes the cookies the product really sets", () => {
  // SPEC-v2 §2, in order: INV 1-4 are cookies, INV 5-8 live in the browser's storage.
  const INV_COOKIES = ["__Host-debateai-session", "__Host-debateai-csrf", "debateai.locale",
    "__Host-debateai-staff", "__Host-debateai-staff-csrf", "__Host-debateai-password-reset", "__Host-debateai-password-reset-csrf",
    "__Host-debateai-mfa-recovery", "__Host-debateai-mfa-recovery-csrf", "__Host-debateai-social-flow", "__Host-debateai-social-browser",
    "__Host-debateai-device", "debateai.debateLanguages"];
  const INV_STORAGE = ["debateai.consent", "debateai.mode", "debateai.languageOffer.dismissed", "debateai.support.conversation.v2", "debateai.support.offered.v1", "debateai.phone-completion-draft.v1", "debateai.exportPending", "debateai.exportLinkOutcome", "debateai.v4.kept"];
  const EN_KIND = ["Cookie (HttpOnly)", "Cookie", "Cookie", "Cookie (HttpOnly)", "Cookie", "Cookie (HttpOnly)", "Cookie", "Cookie (HttpOnly)", "Cookie", "Cookie (HttpOnly)", "Cookie (HttpOnly)", "Cookie (HttpOnly)", "Cookie", "Local storage", "Local storage", "Session storage", "Session storage", "Session storage", "Session storage", "Session storage", "Session storage", "Session storage"];
  const EN_LIFE = ["14 days", "14 days", "1 year", "Up to 8 hours; 15-minute idle expiry", "Up to 8 hours; 15-minute idle expiry", "Up to 30 minutes", "Up to 30 minutes", "Up to 299 seconds", "Up to 299 seconds", "Up to 5 minutes", "Up to 5 minutes", "30 days", "1 year", "Until you clear it", "Until you clear it", "Until you close the tab", "Until you close the tab", "Until you close the tab", "15 minutes or until earlier clearing", "Until tab close, sign-out, a new link, the first successful download, or an invalid or wrong-account result", "Until tab close, sign-out, or a new link", "Until you close the tab or sign out"];
  const EN_RECIPIENT = [...Array(13).fill("Dialectical Engine's server only"), ...Array(6).fill("stays in your browser"), "Dialectical Engine's server only", ...Array(2).fill("stays in your browser")];
  const english = legalEnglish as Record<string, string>;
  const INV_IDS = ["session", "csrf", "locale", "staff", "staff", "passwordReset", "passwordReset", "mfaRecovery", "mfaRecovery", "social", "social", "rememberedDevice", "locale", "consent", "mode", "languageOffer", "supportConversation", "supportConversation", "phoneDraft", "exportPending", "exportLinkOutcome", "v4Kept"];

  it("lists the current cookies and browser storage in inventory order", () => {
    expect(LEGAL_COOKIES.map(({ name }) => name)).toEqual(INV_COOKIES);
    expect(LEGAL_BROWSER_STORAGE.map(({ name }) => name)).toEqual(INV_STORAGE);
    expect(LEGAL_INVENTORY).toEqual([...LEGAL_COOKIES, ...LEGAL_BROWSER_STORAGE]);
    expect(LEGAL_COOKIES.map(({ name }) => name)).toContain(LOCALE_COOKIE);
    expect(LEGAL_BROWSER_STORAGE.map(({ name }) => name)).toContain(CONSENT_KEY);
  });

  it("states lifetimes that match the Max-Age the code sets", () => {
    expect(source("apps/api/src/index.ts")).toMatch(/const SESSION_IDLE_MAX_AGE_SECONDS = 14 \* 24 \* 60 \* 60;/);
    expect(source("apps/ui/lib/i18n/localeChoice.ts")).toMatch(/Max-Age=31536000/);
    // The Debates library's languages (11 Dec 2026): a year, as the locale cookie.
    expect(source("apps/ui/lib/i18n/debateLanguages.ts")).toMatch(/Max-Age=31536000/);
    // 0208: the remembered browser lasts 30 days, the same 30 days the database caps it at.
    expect(source("apps/api/src/index.ts")).toMatch(/DEVICE_COOKIE_MAX_AGE_SECONDS = 2_592_000 as const;/);
    expect(30 * 24 * 60 * 60).toBe(2_592_000);
    expect(INV_IDS.map((id) => english[`legal.cookies.${id}.life`])).toEqual(EN_LIFE);
    expect(LEGAL_INVENTORY.map(({ lifeKey }) => lifeKey)).toEqual(INV_IDS.map((id) => `legal.cookies.${id}.life`));
    expect(english["legal.cookies.exportPending.purpose"]).toBe("Keeps the emailed export link in this tab for sign-in and retry.");
    expect(english["legal.cookies.exportLinkOutcome.purpose"]).toBe("Remembers which download-link message to show in this tab.");
    // REV-S01 p1 SD-B1: the help-chat row says when its transcript ends besides the tab closing; each event it names is
    // one the code runs. The stored value carries no person id (conversation.ts), so the row names the two events in
    // this tab that clear it: a sign-in (LoginFlow, once completeLogin succeeds) and a sign-out (SessionControls).
    expect(english["legal.cookies.supportConversation.purpose"]).toMatch(/erased when someone signs in or signs out in this tab/);
    expect(source("apps/ui/components/LoginFlow.tsx")).toMatch(/function finish\(result: AuthenticationResponse, proof: SignInProof\) \{[\s\S]*?clearStoredSupportConversation\(\);/);
    expect(source("apps/ui/components/auth/signInSteps.ts")).toMatch(/await client\.completeLogin\(continuation\.challenge_token, value\.trim\(\)\);[\s\S]*?finish\(result, \{ kind: 'code'/);
    // REV-S01 p2 SD-N2: a completeLogin that throws after the server set the cookie is a sign-in too; only a 4xx refusal
    // keeps the transcript (behaviour: auth-flow-integration.test.tsx, "erases the help transcript whenever …").
    expect(source("apps/ui/components/auth/signInSteps.ts")).toMatch(/const credentialRefused = failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500;\s*if \(!credentialRefused\) clearStoredSupportConversation\(\);/);
    expect(source("apps/ui/components/SessionControls.tsx")).toMatch(/await endSession\(client, \{ all: true/);
    expect(source("apps/ui/components/SessionControls.tsx")).toMatch(/await endSession\(client, \{ redirectTo:/);
    expect(source("apps/ui/lib/endSession.ts")).toMatch(/await client\.logout\(\);\s*finishSessionCleanup\(redirectTo\);/);
    expect(source("apps/ui/lib/endSession.ts")).toMatch(/function finishSessionCleanup[\s\S]*?clearStoredSupportConversation\(\);/);
  });

  it("renders every row's name, kind, purpose, sent-to and lifetime from SPEC-v2 §2", () => {
    const view = render(<LegalCookiesBody legalCatalog={legalEnglish} />);
    const tables = [...view.querySelectorAll("table.lg-inv")];
    expect(tables).toHaveLength(2);
    for (const table of tables) {
      expect(texts(table.querySelectorAll("thead th"))).toEqual(
        ["colName", "colType", "colPurpose", "colRecipient", "colLasts"].map((key) => english[`legal.cookies.${key}`])
      );
    }
    const rows = tables.flatMap((table) => [...table.querySelectorAll("tbody tr")]);
    expect(rows.map((row) => tables.indexOf(row.closest("table") as Element))).toEqual([...Array(13).fill(0), ...Array(9).fill(1)]);
    // What each cell says, without the small column label the design draws beside "Sent to" and "Lasts" (aria-hidden:
    // a screen reader hears the column header instead).
    const cells = rows.map((row) => [...row.querySelectorAll("th, td")].map((cell) => {
      const copy = cell.cloneNode(true) as Element;
      copy.querySelectorAll("[aria-hidden='true']").forEach((label) => label.remove());
      return copy.textContent?.trim() ?? "";
    }));
    expect(rows.map((row) => row.querySelector("th code")?.textContent)).toEqual([...INV_COOKIES, ...INV_STORAGE]);
    // DONE.md default 8 (REV-S01 p1 PT-B1): a long name breaks only after a dot. A <wbr> follows every dot and sits
    // nowhere else (the design's `name`), and the name is never split by anything else.
    for (const code of rows.map((row) => row.querySelector("th code")!)) {
      const name = code.textContent ?? "";
      expect(code.innerHTML, name).toBe(name.split(/(?<=\.)/).join("<wbr>"));
      // DONE screen 18 (REV-S01 p2 PT2-N2): on a right-to-left page the leading `__` of a `__Host-` name is neutral and
      // would be drawn at the name's right end; the name is its own left-to-right run, as the card draws it.
      expect(code.getAttribute("dir"), name).toBe("ltr");
    }
    // The design lays every row out as the name and its kind beside what it is for, at every width (kit `inv`): the
    // name keeps its runs together, the cells are blocks of the row's grid, and the header row hides from sight only
    // (a11y 2026-11-19): clipped, never display:none, so a screen reader still names each cell by its column.
    const css = source("apps/ui/app/design/screens/50-legal.css");
    expect(css).toMatch(/\.lg-name\{white-space:nowrap\}/);
    expect(css).toMatch(/\.lg-inv thead\{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect\(0 0 0 0\)\}/);
    expect(css).toMatch(/\.lg-inv tbody th,\.lg-inv td\{display:block;/);
    expect(css).not.toMatch(/\.lg-inv thead\{[^}]*display:\s*none/);
    expect(cells.map((row) => row.length)).toEqual(Array(22).fill(5));
    expect(cells.map((row) => row[1])).toEqual(EN_KIND);
    expect(cells.map((row) => row[3])).toEqual(EN_RECIPIENT);
    expect(cells.map((row) => row[4])).toEqual(EN_LIFE);
    for (const [index, row] of cells.entries()) {
      expect(row[2], `purpose of ${row[0]}`).toBe(english[LEGAL_INVENTORY[index]!.purposeKey]);
      expect(row[2]?.trim(), `purpose of ${row[0]}`).not.toBe("");
    }
  });

  it("says no longer \"Two choices\", and states how to refuse and what stops working", () => {
    const view = render(<LegalCookiesBody legalCatalog={legalEnglish} />);
    const refuse = english["legal.cookies.refuse"];
    const effect = english["legal.cookies.refuseEffect"];
    expect(typeof refuse).toBe("string");
    expect(typeof effect).toBe("string");
    expect(view.textContent).not.toMatch(/two choices/i);
    // REV-S01 p1 SD-N1: help-chat text is posted to Dialectical Engine's help (Assistant.tsx sendMessage), so the storage intro
    // makes no claim that nothing in the browser's storage was ever sent.
    expect(english["legal.cookies.storageIntro"]).not.toMatch(/none of them is sent/i);
    expect(view.textContent).toContain(refuse);
    expect(view.textContent).toContain(effect);
    for (const phrase of ["block or delete", "browser settings"]) expect(refuse?.toLowerCase(), phrase).toContain(phrase);
    for (const phrase of ["stops working", "signing in", "language", "display"]) expect(effect?.toLowerCase(), phrase).toContain(phrase);
    // With site data blocked, `debateai.consent` cannot be kept, so the notice opens again (Privacy Policy §13 says the same).
    expect(effect?.toLowerCase(), "the notice comes back").toContain("cookie notice");
  });

  it("names the bot check, the one piece of code another company runs on our pages", () => {
    const view = render(<LegalCookiesBody legalCatalog={legalEnglish} />);
    const title = english["legal.cookies.botCheckTitle"];
    const body = english["legal.cookies.botCheck"];
    expect(view.textContent).toContain(title);
    expect(view.textContent).toContain(body);
    // Who runs it, what it reads, and that it is not one of the stored items: a reader of the cookie notice ("none of
    // them is shared with anyone else") must find here the one outside party the pages do involve.
    for (const phrase of ["Cloudflare", "IP address", "details of your browser", "no cookie", "not optional", "Privacy Policy"]) {
      expect(body, phrase).toContain(phrase);
    }
    // The steps are the ones the Privacy Policy's bot-check row names (section 2).
    const policyRow = source("apps/ui/legal/en/privacy-policy.md").split("\n").find((line) => line.startsWith("| **Bot check** |"));
    expect(policyRow, "the Privacy Policy's bot-check row").toBeDefined();
    for (const step of ["create an account", "sign in", "reset your password", "recover your account", "new verification email"]) {
      expect(body, step).toContain(step);
      expect(policyRow, step).toContain(step);
    }
  });

  it("makes only claims the inventory bears out: export link sent on download, no third-party cookies", () => {
    // `debateai.exportPending` is a /cookies row whose "Sent to" is the server (ExportDownloadClient posts its token
    // to download the export), so the storage intro may not say the items are never sent.
    const exportRow = LEGAL_INVENTORY.find((item) => item.name === "debateai.exportPending");
    expect(exportRow?.recipientKey).toBe("legal.cookies.recipient.server");
    expect(english["legal.cookies.storageIntro"]).toMatch(/export-link item is sent to Dialectical Engine/);
    // The meta line promises what holds for every cookie, that it is first-party; it makes no promise about cross-site
    // sending.
    expect(english["legal.cookies.meta"]).not.toMatch(/cross-site/i);
    expect(english["legal.cookies.meta"]).toMatch(/first-party/i);
    expect(english["legal.cookies.meta"]).toMatch(/third-party/i);
  });

  it("renders both tables with no switch or checkbox, and a control that reopens the card", () => {
    const requests: Array<HTMLElement | null> = [];
    const unsubscribe = subscribeToPreferenceRequests((opener) => requests.push(opener));
    try {
      const view = render(<LegalCookiesBody legalCatalog={legalEnglish} />);
      expect(texts(view.querySelectorAll(".lg-inv code"))).toEqual([
        ...LEGAL_COOKIES.map(({ name }) => name),
        ...LEGAL_BROWSER_STORAGE.map(({ name }) => name)
      ]);
      expect(view.querySelectorAll("[role=switch],[role=checkbox],input[type=checkbox]")).toHaveLength(0);
      const button = [...view.querySelectorAll("button")].find(
        (candidate) => candidate.textContent === legalEnglish["legal.cookies.change"]
      );
      expect(button).toBeDefined();
      act(() => button?.click());
      expect(requests).toEqual([button]);
    } finally {
      unsubscribe();
    }
  });
});

describe("the model providers page lists the companies the API's targets reach (addition D24)", () => {
  /** With no answer from the API the page lists the whole reviewed catalogue (owner 2026-10-22: providers, not models). */
  const PROVIDER_REGISTER = providerRegister(null);
  /** A register with an unchecked row (ruling R20: a host no catalogue row knows yet). */
  const WITH_UNCHECKED = providerRegister(["deepinfra", "host:api.acme.example"]);

  it("has one row per family the model registry knows", () => {
    const registry = source("apps/ui/lib/models.ts");
    const families = [...(registry.match(/const NAMES[^}]+}/)?.[0] ?? "").matchAll(/^\s+(\w+):/gm)].map((match) => match[1]);
    expect(MODEL_PROVIDERS.map(({ key }) => key)).toEqual(families);
  });

  it("renders one register entry per provider, the support chat's model last", () => {
    // No answer from the API: every reviewed company the site uses for one of its models (Anthropic, DeepInfra and
    // OpenAI), not the hosted cloud rows. Amazon and NanoGPT are left out: Amazon refuses OpenAI's models for our account,
    // and the site calls OpenAI's model at OpenAI itself instead of through NanoGPT, so no new debate's text goes to either
    // (COMPANIES_NOT_SERVING_US in pages.ts). No row for a partner of DeepInfra: no model DeepInfra forwards to one
    // is seated (tests/unit/partner-served-line-up.test.ts).
    const view = render(<LegalProvidersBody legalCatalog={legalEnglish} entries={PROVIDER_REGISTER} />);
    const headings = texts(view.querySelectorAll(".lg-prov h2"));
    expect(headings).toEqual(["Anthropic", "DeepInfra", "OpenAI", "Perplexity", "Support chat model"]);
    expect(PROVIDER_REGISTER.at(-1)?.key).toBe("support");
  });

  it("names Claude Haiku 5.5 as the support chat's model, with Anthropic's checked facts and no brackets", () => {
    // Owner, 12 October 2026: the support chat runs on Claude Haiku 5.5 on Anthropic's API.
    const view = render(<LegalProvidersBody legalCatalog={legalEnglish} entries={PROVIDER_REGISTER} />);
    const support = [...view.querySelectorAll(".lg-prov")].at(-1);
    expect(support?.querySelector("h2")?.textContent).toBe("Support chat model");
    const cells = Object.fromEntries([...(support?.querySelectorAll("tbody tr") ?? [])].map((row) => [
      row.querySelector("th")?.textContent, row.querySelector("td")?.textContent?.trim()
    ]));
    // Addition D24: no models line; the support chat's model is named by its row heading's job, not a model name.
    expect(cells).toEqual({
      "Company": "Anthropic Ireland, Limited",
      "Home country": "Ireland",
      "What it receives, and why": "What you type in the support chat: to answer you",
      "Where it processes": legalEnglish["legal.providers.locationAnthropic"],
      "How long it keeps data": legalEnglish["legal.providers.retentionAnthropic"],
      "Zero data retention": "No",
      "May it train on your data?": "No",
      "Transfer basis": legalEnglish["legal.providers.sccBasis"],
      "Contact": "privacy@anthropic.com",
      "Last checked": "2026-10-10"
    });
    expect(support?.textContent).not.toMatch(/\[/u);
  });

  it("when the API's targets reach DeepInfra alone (the GLM-only set), lists DeepInfra, then Perplexity, then the support chat's model, and no hosted cloud row", () => {
    const view = render(<LegalProvidersBody legalCatalog={legalEnglish} entries={providerRegister(["deepinfra"])} />);
    const headings = texts(view.querySelectorAll(".lg-prov h2"));
    // Owner, 10 October 2026: the page names only the companies that receive text; addition D24: no own-servers Qwen row.
    expect(headings).toEqual(["DeepInfra", "Perplexity", "Support chat model"]);
  });

  it("states the Privacy Policy's Register facts for every provider (PP §5, Japan and Korea)", () => {
    const view = render(<LegalProvidersBody legalCatalog={legalEnglish} entries={WITH_UNCHECKED} />);
    const entries = [...view.querySelectorAll(".lg-prov")];
    expect(entries).toHaveLength(WITH_UNCHECKED.length);
    for (const entry of entries) {
      // Addition D24 (owner 2026-10-22): providers only, so no models line.
      expect(texts(entry.querySelectorAll("tbody th"))).toEqual([
        "Company",
        "Home country",
        "What it receives, and why",
        "Where it processes",
        "How long it keeps data",
        "Zero data retention",
        "May it train on your data?",
        "Transfer basis",
        "Contact",
        "Last checked"
      ]);
      for (const cell of entry.querySelectorAll("tbody td")) expect(cell.textContent?.trim()).not.toBe("");
    }
  });

  // Privacy 3.12 (V4 start step): two jobs before a debate starts join the eight. Privacy 1.6: reading the web pages a
  // search found makes twelve.
  it("names the twelve jobs a provider can be given, and brackets every job nobody has confirmed", () => {
    const view = render(<LegalProvidersBody legalCatalog={legalEnglish} entries={WITH_UNCHECKED} />);
    const jobs = new Set(texts(view.querySelectorAll(".lg-prov td li")));
    expect([...jobs].sort()).toEqual(
      [
        "Debate text: to write the arguments and the answer",
        "Debate text: to judge and check the arguments and the answer",
        "The finished debate: to write the verdict story",
        "Search questions the models write from the debate: to find evidence on the web",
        "The text of the web pages a search found, with the question and the answer being examined: to read them for evidence",
        "The synthesis of a finished debate: to check it for four categories",
        "A debate's public text before it goes public, and what is added to a public debate: to check it against our rule on content and for personal details of a private person",
        "A question before a debate starts: to check whether the debate may start",
        REPORT_CHECK_LINE,
        "Before a debate starts: suggesting clarifying questions",
        "Before a debate starts: suggesting what to look into",
        "What you type in the support chat: to answer you"
      ].sort()
    );
    WITH_UNCHECKED.forEach((entry, index) => {
      const note = view.querySelectorAll(".lg-prov")[index]?.querySelector("td .lg-sub");
      expect(note === null).toBe(entry.purposesConfirmed);
    });
    expect(WITH_UNCHECKED.some((entry) => !entry.purposesConfirmed)).toBe(true);
  });

  // The check on a report asks one model only, so its line stands on one row: Anthropic's, else the support chat's. The synthesis
  // check and the check of a debate's public text stand there too, and on the rows of the companies whose models back them up.
  it.each([
    ["no answer from the API (the whole reviewed catalogue)", null],
    ["targets on DeepInfra only", ["deepinfra"]],
    ["targets on Anthropic and DeepInfra", ["anthropic", "deepinfra"]]
  ] as const)("shows the report check's line on one row, and the synthesis and publication checks' on it and on their backups' rows: %s", (_build, companies) => {
    const register = providerRegister(companies);
    const view = render(<LegalProvidersBody legalCatalog={legalEnglish} entries={register} />);
    const entries = [...view.querySelectorAll(".lg-prov")];
    const showing = (line: string) => entries.flatMap((entry, index) => texts(entry.querySelectorAll("td li")).includes(line) ? [register[index]!.key] : []);
    const first = register.some((entry) => entry.key === "claude") ? "claude" : "support";
    expect(showing(REPORT_CHECK_LINE)).toEqual([first]);
    expect(register.filter((entry) => entry.purposes.includes("reportCheck")).map((entry) => entry.key)).toEqual([first]);
    const synthesisRows = register.map((entry) => entry.key).filter((key) => key === first || key === "deepinfra" || key === "openai");
    expect(showing(legalEnglish["legal.providers.purpose.synthesisCheck"])).toEqual(synthesisRows);
    expect(showing(legalEnglish["legal.providers.purpose.publicationCheck"])).toEqual(synthesisRows);
    expect(register.filter((entry) => entry.purposes.includes("publicationCheck")).map((entry) => entry.key)).toEqual(synthesisRows);
  });

  // Every check first asks Claude Haiku 5.5 on Anthropic, so every Register names that recipient for each of them, whichever
  // companies the API's targets reach, on one row. Three of them have backups, on DeepInfra's and OpenAI's rows. The clarifying
  // questions before a debate starts and the check on a report run on that model alone.
  it.each([
    ["no answer from the API (the whole reviewed catalogue)", null],
    ["targets on DeepInfra only", ["deepinfra"]],
    ["targets on Anthropic and DeepInfra", ["anthropic", "deepinfra"]],
    ["a target on a host no catalogue row knows", ["host:api.acme.example"]]
  ] as const)("names Anthropic's Claude Haiku 5.5 for every check on one row, and only the backups beside it: %s", (_build, companies) => {
    const register = providerRegister(companies);
    for (const purpose of ["synthesisCheck", "publicationCheck", "questionCheck", "reportCheck", "clarifyQuestions"] as const) {
      const rows = register.filter((entry) => entry.purposes.includes(purpose));
      const backups = rows.filter((entry) => entry.key === "deepinfra" || entry.key === "openai");
      const listed = register.filter((entry) => entry.key === "deepinfra" || entry.key === "openai");
      expect(backups, purpose).toEqual(purpose === "reportCheck" || purpose === "clarifyQuestions" ? [] : listed);
      const first = rows.filter((entry) => !backups.includes(entry));
      expect(first.map((entry) => entry.key), purpose).toHaveLength(1);
      expect(first[0]).toMatchObject({ models: "Claude Haiku 5.5", entity: "Anthropic Ireland, Limited" });
    }
  });

  it("claims nothing unverified: a cloud provider's contract facts stay bracketed until someone checks the row", () => {
    const uncheckedRows = WITH_UNCHECKED.filter(({ checkedOn }) => checkedOn === null);
    // A host no catalogue row knows.
    expect(uncheckedRows.map(({ key }) => key)).toEqual(["host:api.acme.example"]);
    for (const entry of uncheckedRows) {
      expect(isUnverified(entry.entity)).toBe(true);
      expect(isUnverified(entry.contact)).toBe(true);
      expect(entry.training).toBe("unconfirmed");
      expect(entry.zeroRetention).toBe("unconfirmed");
      expect(entry.retentionKey).toBe("legal.providers.unconfirmed");
      expect(entry.locationKey).toBe("legal.providers.unconfirmed");
      expect(entry.basisKey).toBe("legal.providers.unconfirmed");
    }
    // A row is filled and dated in the same change: no checked row keeps a bracketed contract fact.
    for (const entry of WITH_UNCHECKED.filter(({ checkedOn }) => checkedOn !== null)) {
      expect(isUnverified(entry.entity), entry.key).toBe(false);
      expect(isUnverified(entry.contact), entry.key).toBe(false);
      // Every checked model provider's terms forbid training; Perplexity's search terms let it use the search phrases.
      expect(entry.training, entry.key).toBe(entry.key === "perplexity" ? "yes" : "no");
      expect(entry.zeroRetention, entry.key).not.toBe("unconfirmed");
      for (const key of [entry.retentionKey, entry.locationKey, entry.basisKey]) expect(isUnverified(legalEnglish[key as keyof typeof legalEnglish]), `${entry.key} ${key}`).toBe(false);
    }
    // Every unchecked row says so; once every row the page shows is checked, none does.
    for (const register of [PROVIDER_REGISTER, WITH_UNCHECKED]) {
      const view = render(<LegalProvidersBody legalCatalog={legalEnglish} entries={register} />);
      const unchecked = register.some(({ checkedOn }) => checkedOn === null);
      expect(view.textContent.includes("[not checked yet]")).toBe(unchecked);
    }
    // Every row of the whole reviewed catalogue is checked against its provider's terms.
    expect(PROVIDER_REGISTER.filter(({ checkedOn }) => checkedOn === null).map(({ key }) => key)).toEqual([]);
  });

  it("shows every register label in every locale's catalogue", () => {
    const englishKeys = Object.keys(legalEnglish).filter((key) => key.startsWith("legal.providers."));
    expect(englishKeys).not.toContain("legal.providers.colProvider");
    for (const locale of readdirSync(resolve(process.cwd(), "apps/ui/messages"))) {
      expect(Object.keys(catalog(locale, "legal")).filter((key) => key.startsWith("legal.providers.")).sort(), locale).toEqual([...englishKeys].sort());
    }
  });
});

describe("the US consumer health data page", () => {
  it("renders six numbered sections and the rights list", () => {
    const view = render(<LegalHealthBody legalCatalog={legalEnglish} />);
    expect(texts(view.querySelectorAll(".secNo"))).toEqual(["01", "02", "03", "04", "05", "06"]);
    // The three rights are three fact cards (kit `facts`).
    expect(texts(view.querySelectorAll(".sec .facts > li"))).toEqual(
      ["legal.health.s05.item1", "legal.health.s05.item2", "legal.health.s05.item3"].map((key) => (legalEnglish as Record<string, string>)[key])
    );
  });
});

describe("the footers (15a full, 15b one line)", () => {
  // The redesign (build/app/kit.js footLine, fullFoot): both footers reach the seven legal pages through one "Legal" link to
  // /legal, the first of them, whose own menu lists all seven ("lists the seven pages" above).
  it("the one-line footer carries the Contact and legal pages' links, the report link and ANPC's SAL badge", () => {
    const view = render(<SiteFooter variant="line" />);
    const footer = view.querySelector("footer.siteFooterLine");
    expect(footer).not.toBeNull();
    const links = [...(footer?.querySelectorAll("a") ?? [])];
    expect(links.filter((link) => !link.hasAttribute("data-report-problem")).map((link) => link.getAttribute("href")))
      .toEqual(["/contact", LEGAL_PAGES[0]!.href, "https://reclamatiisal.anpc.ro/"]);
    expect(LEGAL_PAGES[0]!.href).toBe("/legal");
    // While the site is in Beta: one "Report a problem" link.
    expect(links.filter((link) => link.hasAttribute("data-report-problem")).map((link) => link.textContent)).toEqual(["Report a problem"]);
    // Owner, 2 Dec 2026: "Cookies we store" is in the Legal pages' menu, not in the footer.
    expect(footer?.querySelector(".footlIn > button"), "no button in the line").toBeNull();
    expect(footer?.textContent).not.toContain(chromeEnglish["chrome.footer.cookiePreferences"]);
    expect(footer?.textContent).toContain(`© ${new Date().getFullYear()} ${COMPANY.legalName}`);
    expect(footer?.querySelector("a[href='/legal']")?.textContent).toBe(chromeEnglish["chrome.legalPages"]);
    expect(footer?.querySelector("a[href='/contact']")?.textContent).toBe(chromeEnglish["chrome.footer.contact"]);
  });

  it("the Legal pages' menu ends with \"Cookies we store\": a link to /cookies that opens the cookie card once the page is live", () => {
    const requests: Array<HTMLElement | null> = [];
    const unsubscribe = subscribeToPreferenceRequests((opener) => requests.push(opener));
    try {
      const view = render(
        <LegalPageLayout current="terms" chromeCatalog={chromeEnglish} legalCatalog={legalEnglish} eyebrow="E" title="T" meta="M">
          <p>body</p>
        </LegalPageLayout>
      );
      const cookies = view.querySelector<HTMLAnchorElement>("nav.legalNav a[data-cookie-preferences]");
      expect(cookies?.getAttribute("href")).toBe("/cookies");
      // A plain click asks for the card, lending the link as its opener, and does not leave the page.
      let followed = true;
      const watch = (event: Event): void => { followed = !event.defaultPrevented; event.preventDefault(); };
      document.addEventListener("click", watch);
      act(() => cookies?.click());
      expect(requests).toEqual([cookies]);
      expect(followed).toBe(false);
      // A click meant for a new tab follows the link and asks for no card.
      act(() => { cookies?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true })); });
      expect(requests).toEqual([cookies]);
      expect(followed).toBe(true);
      document.removeEventListener("click", watch);
      expect(view.querySelector("footer.siteFooterFull")?.textContent).not.toContain(chromeEnglish["chrome.footer.cookiePreferences"]);
    } finally {
      unsubscribe();
    }
  });

  it("the full footer holds its product links, with no wordmark, no closing line and no language or theme switch", () => {
    sessionStorage.setItem("debateai.support.offered.v1", "true");
    const view = render(<SiteFooter variant="full" />);
    const footer = view.querySelector("footer.siteFooterFull");
    const hrefs = [...(footer?.querySelectorAll("a") ?? [])].map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual(expect.arrayContaining(["/help", "/contact", "/legal"]));
    // Owner, 29 Nov 2026: the wordmark left the footer (the top bar carries the name); its home link went with it.
    expect(hrefs).not.toContain("/");
    expect(footer?.querySelector(".fWord")).toBeNull();
    expect(footer?.textContent).not.toContain("Dialectical Engine");
    // The design's PRODUCT column (kit.fullFoot): Help, Contact, Pricing (while billing is on), Report a problem; no Settings.
    // Owner, 4 Dec 2026: About us leads it.
    expect(hrefs).not.toContain("/settings");
    const product = [...(footer?.querySelector(".fNav > .fList")?.children ?? [])].map((item) => item.textContent);
    expect(product).toEqual([chromeEnglish["chrome.footer.about"], chromeEnglish["chrome.help"], chromeEnglish["chrome.footer.contact"], chromeEnglish["chrome.beta.report"]]);
    // Owner, 29 Nov 2026: the landing page's closing line left the footer too, and its catalogue line with it.
    expect(footer?.querySelector(".fBrand, .fSay")).toBeNull();
    expect(footer?.textContent).not.toContain("Good questions deserve more than one answer.");
    expect(chromeEnglish).not.toHaveProperty(["chrome.footer.say"]);
    // Owner, 28 Nov 2026: the language and the theme are the sticky top bar's at every width; no footer holds them.
    expect(footer?.querySelector(".languageSwitcher")).toBeNull();
    expect(footer?.querySelector("[data-mode-toggle]")).toBeNull();
  });

  // Owner, 29 Nov 2026: the company's facts left the footer for /contact (contact-page.test.tsx), which both footers list.
  it("the full footer holds no company block: the seller's facts are on /contact, and no other town", () => {
    const view = render(<SiteFooter variant="full" />);
    const footer = view.querySelector("footer.siteFooterFull");
    const text = footer?.textContent ?? "";
    expect(footer?.querySelector("address, .fCo, a[href^='tel:'], a[href^='mailto:privacy']")).toBeNull();
    for (const fact of [COMPANY.registeredOffice, COMPANY.cui, COMPANY.tradeRegisterNo, COMPANY.phone, COMPANY.emails.privacy]) {
      expect(text, fact).not.toContain(fact);
    }
    // The copyright line still names the seller.
    expect(text).toContain(`© ${new Date().getFullYear()} ${COMPANY.legalName}`);
    expect(text).not.toMatch(/Bucharest|București/u);
    // The footer's own lines for the facts are gone from every catalogue, as the town line was before them.
    for (const locale of readdirSync(resolve("apps/ui/messages"))) {
      const chrome = JSON.parse(source(`apps/ui/messages/${locale}/chrome.json`)) as Record<string, string>;
      for (const key of ["chrome.footer.location", "chrome.footer.office", "chrome.footer.codes", "chrome.footer.phone", "chrome.footer.email", "chrome.footer.say"]) {
        expect(chrome[key], `${locale} ${key}`).toBeUndefined();
      }
    }
  });

  it("keeps the footer very small, and on a phone shows everything: the badge, then the PRODUCT and LEGAL links as 44px targets", () => {
    const css = source("apps/ui/app/design/app.css").replace(/\/\*[\s\S]*?\*\//g, "");
    // Every phone block (the design's 759px), each from its opening brace to the matching close.
    const phoneBlocks: string[] = [];
    for (let at = css.indexOf("@media (max-width:759px){"); at >= 0; at = css.indexOf("@media (max-width:759px){", at + 1)) {
      let depth = 0;
      for (let index = css.indexOf("{", at); index < css.length; index += 1) {
        if (css[index] === "{") depth += 1;
        if (css[index] === "}") depth -= 1;
        if (depth === 0) { phoneBlocks.push(css.slice(at, index + 1)); break; }
      }
    }
    expect(phoneBlocks.length).toBeGreaterThan(0);
    for (const block of phoneBlocks) {
      // Nothing of the footer's band or links is hidden there.
      for (const rule of block.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (/display:\s*none/.test(rule[2]!)) expect(rule[1], rule[1]).not.toMatch(/\.(?:foot|fTop|fNav|fList|fTrust|fGroup|footLine|footMeta)\b/);
      }
    }
    const phone = phoneBlocks.join("\n");
    // Owner, 29 Nov 2026, "the footer should be very small": a short band (24px above, 20px below), the links 13px (set on
    // the list, so the cookie button follows them), the copyright line 12px.
    expect(css).toMatch(/\n\.foot\{[^}]*padding:24px 0 20px;/);
    expect(css).toMatch(/\n\.fList\{[^}]*font-size:\.8125rem;line-height:1\.5\}/);
    expect(css).toMatch(/\n\.footLine\{[^}]*font-size:\.75rem\}/);
    // A phone stacks the badge over the links; each link stays a 44px target however small its words.
    expect(phone).toMatch(/\.fTop\{flex-direction:column;/);
    expect(phone).toMatch(/\.fList a,\.fLink\{display:inline-flex;align-items:center;min-height:44px\}/);
  });

  it("names the /legal link for what the page holds, and labels the privacy policy as the GDPR text, in English and Romanian", () => {
    const ro = JSON.parse(source("apps/ui/messages/ro/chrome.json")) as Record<string, string>;
    expect(chromeEnglish["chrome.legal.notice"]).toBe("Company details and contact");
    expect(ro["chrome.legal.notice"]).toBe("Datele firmei și contact");
    expect(chromeEnglish["chrome.legal.notice"]).toContain("contact");
    expect(ro["chrome.legal.notice"]).toContain("contact");
    expect(chromeEnglish["chrome.legal.privacy"]).toBe("Privacy policy (GDPR)");
    expect(ro["chrome.legal.privacy"]).toBe("Politica de confidențialitate (GDPR)");
  });

  it("the layout renders the one-line footer on every page and CSS hides it under a full footer", () => {
    const layout = source("apps/ui/app/layout.tsx");
    expect(layout).toMatch(/\{children\}<\/AuthCatalogProvider>\s*<\/main>\s*<CookieConsent \/>\s*<SiteFooter variant="line" billing=\{await lineBilling\} \/>/);
    expect(layout).toContain("const lineBilling = lineFooterBilling();");
    // A page with the full footer (the design's .foot) has no one-line footer under it (app/design/shell.css).
    const css = source("apps/ui/app/design/shell.css");
    expect(css).toMatch(/\.appShell:has\(\.foot\) > \.footl\{display:none\}/);
    expect(source("apps/ui/components/SiteFooter.tsx")).toContain('<footer className="foot siteFooterFull"');
    expect(source("apps/ui/components/SiteFooter.tsx")).toContain('<footer className="footl siteFooterLine"');
  });

  it("the landing renders the full footer", () => {
    // Owner, 28 Nov 2026: with no theme switch on its last line (the landing's top bar holds it at every width).
    expect(source("apps/ui/components/landing/LandingPage.tsx")).toMatch(/<SiteFooter variant="full" billing=\{footerBilling\} \/>/);
  });
});
