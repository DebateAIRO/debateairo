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
    const links = [...(nav?.querySelectorAll("a") ?? [])];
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
    expect(view.querySelector(".legalEyebrow")?.textContent).toBe("COOKIE POLICY");
    expect(view.querySelector(".legalMeta")?.textContent).toBe("All first-party");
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
    [...view.querySelectorAll(".legalFactTable tr")]
      .find((row) => row.querySelector("th")?.textContent === catalog(locale, "legal")[labelKey])
      ?.querySelector("td");

  it("has a /legal route built like the other legal pages", () => {
    const page = source("apps/ui/app/legal/page.tsx");
    expect(page).toMatch(/legalPageMetadata\("notice"\)/);
    expect(page).toMatch(/<LegalPageLayout\s+current="notice"/);
    expect(page).toMatch(/<LegalNoticeBody /);
    expect(source("apps/ui/components/TopBar.tsx")).toMatch(/"\/legal": "chrome\.legalPages"/);
  });

  it("renders /legal in the shared layout with the notice marked current", () => {
    const view = render(
      <LegalPageLayout current="notice" chromeCatalog={chromeEnglish} legalCatalog={legalEnglish} eyebrow="E" title="Legal notice" meta="M">
        <LegalNoticeBody legalCatalog={legalEnglish} chromeCatalog={chromeEnglish} locale="en" />
      </LegalPageLayout>
    );
    expect(view.querySelector("nav.legalNav a[aria-current='page']")?.getAttribute("href")).toBe("/legal");
    expect(texts(view.querySelectorAll(".legalSectionNo"))).toEqual(["01", "02", "03", "04", "05", "06", "07"]);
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
    expect(view.querySelector(".legalSection p")?.textContent).toBe(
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
    const labels = texts(view.querySelectorAll(".legalFactTable th"));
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
    const sections = [...view.querySelectorAll("section.legalSection")];
    expect(sections).toHaveLength(PRIVACY_POLICY.sections.length);
    expect(texts(view.querySelectorAll(".legalSectionNo"))).toEqual(PRIVACY_POLICY.sections.map(({ no }) => no));
    expect(texts(view.querySelectorAll(".legalSection h2"))).toEqual(PRIVACY_POLICY.sections.map(({ title }) => title));
    const listItems = PRIVACY_POLICY.sections.flatMap(({ blocks }) =>
      blocks.flatMap((block) => (block.kind === "list" ? block.items : []))
    );
    expect(view.querySelectorAll(".legalSection li")).toHaveLength(listItems.length);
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
        const written = (drawn.textContent ?? "").match(new RegExp(`${escaped}(?![A-Za-z0-9_.-])`, "g"))?.length ?? 0;
        const isolated = [...drawn.querySelectorAll("[dir='ltr']")].filter((node) => node.textContent === name).length;
        expect(written, `${edition}: ${name} is in the policy`).toBeGreaterThan(0);
        expect(isolated, `${edition}: every ${name} is its own left-to-right run`).toBe(written);
      }
      // REV-S01 p3 PT3-B1: `.legalSection li` is a flex row (legal.css), so every child node of a list line is its own
      // flex item. A line is ONE child — its text, or one wrapper holding the text and the name's <bdi> — or the name gets
      // a column of its own and breaks mid-word (`debateai.l` / `ocale`). DONE screen 15 draws each line as one run.
      for (const line of page.querySelectorAll(".legalSection li")) {
        expect(line.childNodes.length, `${edition}: one flex item in «${line.textContent?.slice(0, 40)}»`).toBe(1);
      }
    }
  });

  it("renders the terms of service from the terms document", () => {
    const view = render(<LegalDocumentBody document={TERMS_OF_SERVICE} />);
    expect(texts(view.querySelectorAll(".legalSection h2"))).toEqual(TERMS_OF_SERVICE.sections.map(({ title }) => title));
  });

  it("the footer's delivery link lands on the Terms section that holds the delivery rules", () => {
    const view = render(<LegalDocumentBody document={TERMS_OF_SERVICE} />);
    expect(view.querySelector("#legal-section-12")?.textContent).toContain("Delivery.");
  });
});

describe("the terms versions page lists only versions that exist", () => {
  const minor = (version: string): number => Number(version.split(".")[1]);

  // Version 1.0 is the first published text: the pre-launch drafts were never offered to the public and are not kept.
  // Version 1.1 replaced it, version 1.2 replaced 1.1 and version 1.3 replaced 1.2, so the page lists 1.3, in force,
  // and 1.2, 1.1 and 1.0, each linked to its archived text.
  it("names the current version, linked to its text, and the version it replaced, linked to its archived text", () => {
    expect(TERMS_OF_SERVICE.eyebrow).toContain(`v${TERMS_VERSIONS[0]?.version}`);
    const view = render(<LegalVersionsBody legalCatalog={legalEnglish} />);
    const rows = view.querySelectorAll(".legalVersionRow");
    expect(rows).toHaveLength(TERMS_VERSIONS.length);
    expect(rows[0]?.querySelector("a")?.getAttribute("href")).toBe("/terms");
    expect(rows[0]?.querySelector(".legalVersionTag")?.textContent).toBe(legalEnglish["legal.versions.current"]);
    expect(TERMS_VERSIONS.map(({ version }) => version)).toEqual(["1.3", "1.2", "1.1", "1.0"]);
    // Each earlier version's row links to its archived English text.
    for (const [index, version] of [[1, "1.2"], [2, "1.1"], [3, "1.0"]] as const) {
      const older = rows[index]?.querySelector("a")?.getAttribute("href") ?? "";
      expect(rows[index]?.querySelector(".legalVersionTag")).toBeNull();
      expect(rows[index]?.textContent).toContain(legalEnglish["legal.archive.meta"]);
      const archived = archivedLegalText("TERMS", older.replace("/terms/versions/", ""), "en");
      expect(archived?.version, older).toBe(version);
      expect(archived?.text).toMatch(new RegExp(`^\\*\\*Version ${version.replace(".", "\\.")} · Effective `, "mu"));
    }
    expect(view.querySelector(".legalVersionsNone")).toBeNull();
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
      expect(view.querySelector(".legalVersionDate"), locale).toBeNull();
      for (const row of view.querySelectorAll(".legalVersionRow")) {
        expect(row.textContent, `${locale}: «${row.textContent}»`).not.toMatch(/[[\]［］【】]/u);
      }
      expect(catalog(locale, "legal")["legal.versions.v2.date"], `${locale} still carries the date placeholder`).toBeUndefined();
    }
  });
});

describe("the cookie policy describes the cookies the product really sets", () => {
  // SPEC-v2 §2, in order: INV 1-4 are cookies, INV 5-8 live in the browser's storage.
  const INV_COOKIES = ["__Host-debateai-session", "__Host-debateai-csrf", "__Host-debateai-age-refusal", "debateai.locale",
    "__Host-debateai-staff", "__Host-debateai-staff-csrf", "__Host-debateai-password-reset", "__Host-debateai-password-reset-csrf",
    "__Host-debateai-mfa-recovery", "__Host-debateai-mfa-recovery-csrf", "__Host-debateai-social-flow", "__Host-debateai-social-apple", "__Host-debateai-social-browser"];
  const INV_STORAGE = ["debateai.consent", "debateai.mode", "debateai.languageOffer.dismissed", "debateai.support.conversation.v2", "debateai.support.offered.v1", "debateai.phone-completion-draft.v1", "debateai.exportPending", "debateai.exportLinkOutcome"];
  const EN_KIND = ["Cookie (HttpOnly)", "Cookie", "Cookie (HttpOnly)", "Cookie", "Cookie (HttpOnly)", "Cookie", "Cookie (HttpOnly)", "Cookie", "Cookie (HttpOnly)", "Cookie", "Cookie (HttpOnly)", "Cookie (HttpOnly)", "Cookie (HttpOnly)", "Local storage", "Local storage", "Session storage", "Session storage", "Session storage", "Session storage", "Session storage", "Session storage"];
  const EN_LIFE = ["14 days", "14 days", "30 days", "1 year", "Up to 8 hours; 15-minute idle expiry", "Up to 8 hours; 15-minute idle expiry", "Up to 30 minutes", "Up to 30 minutes", "Up to 299 seconds", "Up to 299 seconds", "Up to 5 minutes", "Up to 5 minutes", "Up to 5 minutes", "Until you clear it", "Until you clear it", "Until you close the tab", "Until you close the tab", "Until you close the tab", "15 minutes or until earlier clearing", "Until tab close, sign-out, a new link, the first successful download, or an invalid or wrong-account result", "Until tab close, sign-out, or a new link"];
  const EN_RECIPIENT = [...Array(13).fill("Dialectical Engine's server only"), ...Array(6).fill("stays in your browser"), "Dialectical Engine's server only", "stays in your browser"];
  const english = legalEnglish as Record<string, string>;
  const INV_IDS = ["session", "csrf", "ageRefusal", "locale", "staff", "staff", "passwordReset", "passwordReset", "mfaRecovery", "mfaRecovery", "social", "social", "social", "consent", "mode", "languageOffer", "supportConversation", "supportConversation", "phoneDraft", "exportPending", "exportLinkOutcome"];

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
    expect(source("packages/contract/src/index.ts")).toMatch(/AGE_REFUSAL_COOKIE_MAX_AGE_SECONDS = 30 \* 24 \* 60 \* 60;/);
    expect(INV_IDS.map((id) => english[`legal.cookies.${id}.life`])).toEqual(EN_LIFE);
    expect(LEGAL_INVENTORY.map(({ lifeKey }) => lifeKey)).toEqual(INV_IDS.map((id) => `legal.cookies.${id}.life`));
    expect(english["legal.cookies.exportPending.purpose"]).toBe("Keeps the emailed export link in this tab for sign-in and retry.");
    expect(english["legal.cookies.exportLinkOutcome.purpose"]).toBe("Remembers which download-link message to show in this tab.");
    // REV-S01 p1 SD-B1: the help-chat row says when its transcript ends besides the tab closing; each event it names is
    // one the code runs. The stored value carries no person id (conversation.ts), so the row names the two events in
    // this tab that clear it: a sign-in (LoginFlow, once completeLogin succeeds) and a sign-out (SessionControls).
    expect(english["legal.cookies.supportConversation.purpose"]).toMatch(/erased when someone signs in or signs out in this tab/);
    expect(source("apps/ui/components/LoginFlow.tsx")).toMatch(/function finish\(result: AuthenticationResponse\) \{[\s\S]*?clearStoredSupportConversation\(\);/);
    expect(source("apps/ui/components/LoginFlow.tsx")).toMatch(/await client\.completeLogin\(continuation\.challenge_token, value\.trim\(\)\);[\s\S]*?finish\(result\);/);
    // REV-S01 p2 SD-N2: a completeLogin that throws after the server set the cookie is a sign-in too; only a 4xx refusal
    // keeps the transcript (behaviour: auth-flow-integration.test.tsx, "erases the help transcript whenever …").
    expect(source("apps/ui/components/LoginFlow.tsx")).toMatch(/const credentialRefused = failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500;\s*if \(!credentialRefused\) clearStoredSupportConversation\(\);/);
    expect(source("apps/ui/components/SessionControls.tsx")).toMatch(/await endSession\(client, \{ all: true/);
    expect(source("apps/ui/components/SessionControls.tsx")).toMatch(/await endSession\(client, \{ redirectTo:/);
    expect(source("apps/ui/lib/endSession.ts")).toMatch(/await client\.logout\(\);\s*finishSessionCleanup\(redirectTo\);/);
    expect(source("apps/ui/lib/endSession.ts")).toMatch(/function finishSessionCleanup[\s\S]*?clearStoredSupportConversation\(\);/);
  });

  it("renders every row's name, kind, purpose, sent-to and lifetime from SPEC-v2 §2", () => {
    const view = render(<LegalCookiesBody legalCatalog={legalEnglish} />);
    const tables = [...view.querySelectorAll("table.legalTable")];
    expect(tables).toHaveLength(2);
    for (const table of tables) {
      expect(texts(table.querySelectorAll("thead th"))).toEqual(
        ["colName", "colType", "colPurpose", "colRecipient", "colLasts"].map((key) => english[`legal.cookies.${key}`])
      );
    }
    const rows = tables.flatMap((table) => [...table.querySelectorAll("tbody tr")]);
    expect(rows.map((row) => tables.indexOf(row.closest("table") as Element))).toEqual([...Array(13).fill(0), ...Array(8).fill(1)]);
    const cells = rows.map((row) => texts(row.querySelectorAll("th, td")));
    expect(rows.map((row) => row.querySelector("th code")?.textContent)).toEqual([...INV_COOKIES, ...INV_STORAGE]);
    // DONE.md default 8 (REV-S01 p1 PT-B1): a long name breaks only after a dot. Each dot-separated part is one unbreakable
    // run, a <wbr> follows every dot and sits nowhere else, and legal.css keeps the runs from wrapping.
    for (const code of rows.map((row) => row.querySelector("th code")!)) {
      const name = code.textContent ?? "";
      const parts = [...code.children].filter((child) => child.tagName !== "WBR");
      expect(parts.map((part) => part.className), name).toEqual(Array(parts.length).fill("legalNamePart"));
      expect(parts.map((part) => part.textContent), name).toEqual(name.split(/(?<=\.)/));
      expect([...code.children].map((child) => child.tagName), name).toEqual(
        parts.flatMap((_, index) => (index === parts.length - 1 ? ["SPAN"] : ["SPAN", "WBR"]))
      );
      // DONE screen 18 (REV-S01 p2 PT2-N2): on a right-to-left page the leading `__` of a `__Host-` name is neutral and
      // would be drawn at the name's right end; the name is its own left-to-right run, as the card draws it.
      expect(code.getAttribute("dir"), name).toBe("ltr");
    }
    expect(source("apps/ui/app/legal.css")).toMatch(/\.legalNamePart \{ white-space: nowrap; \}/);
    // V-10 (REV-S01 p2 PT2-N3): the four fixed columns take 192.2+86+104+90 = 472.2px (the name column is 192.2, V-9) of a
    // .legalMain that is the viewport minus 372px (48+48 padding, 220 nav, 56 gap), so below 995px the Purpose column gets
    // under 150px. At every width up to 994px the cookie tables stack one card per row, as they do at 375: no header row,
    // every cell a block of its own.
    const style = document.createElement("style");
    style.textContent = source("apps/ui/app/legal.css");
    document.head.append(style);
    const selectors = (rule: CSSRule): string[] =>
      ((rule as CSSStyleRule).selectorText ?? "").split(",").map((part) => part.trim());
    const stackedUpTo = [...style.sheet!.cssRules]
      .filter((rule) => (rule as CSSMediaRule).media !== undefined)
      .filter((rule) => {
        const inner = [...(rule as CSSMediaRule).cssRules] as CSSStyleRule[];
        // Both cells — the name is a `<th scope="row">`, the rest are `<td>` — become full-width blocks: `display: block`
        // and `width: auto !important` over the fixed column widths (REV-S01 p3 CT3-N2).
        const blockCell = (r: CSSStyleRule, cell: "th" | "td"): boolean =>
          selectors(r).includes(`.legalCookieTable ${cell}`)
          && r.style.display === "block"
          && r.style.getPropertyValue("width") === "auto"
          && r.style.getPropertyPriority("width") === "important";
        // The header row hides from sight only (a11y 2026-11-19): clipped, never display:none, so a screen reader still
        // names each stacked cell by its column.
        const hiddenFromSightOnly = (r: CSSStyleRule): boolean =>
          selectors(r).includes(".legalCookieTable thead")
          && r.style.position === "absolute"
          && r.style.width === "1px"
          && r.style.height === "1px"
          && r.style.overflow === "hidden"
          && r.style.display !== "none";
        return inner.some(hiddenFromSightOnly)
          && inner.some((r) => blockCell(r, "th"))
          && inner.some((r) => blockCell(r, "td"));
      })
      .map((rule) => Number(/max-width:\s*(\d+)px/.exec((rule as CSSMediaRule).media.mediaText)?.[1] ?? 0));
    style.remove();
    expect(Math.max(0, ...stackedUpTo), "the cookie tables stack at every width below 995px").toBeGreaterThanOrEqual(994);
    expect(cells.map((row) => row.length)).toEqual(Array(21).fill(5));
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

  it("makes only claims the inventory bears out: export link sent on download, no third-party cookies", () => {
    // `debateai.exportPending` is a /cookies row whose "Sent to" is the server (ExportDownloadClient posts its token
    // to download the export), so the storage intro may not say the items are never sent.
    const exportRow = LEGAL_INVENTORY.find((item) => item.name === "debateai.exportPending");
    expect(exportRow?.recipientKey).toBe("legal.cookies.recipient.server");
    expect(english["legal.cookies.storageIntro"]).toMatch(/export-link item is sent to Dialectical Engine/);
    // `__Host-debateai-social-apple` is SameSite=None (Apple's form_post callback), so the page cannot promise
    // "no cross-site cookies"; every cookie is still first-party, which is what the meta line now says.
    expect(english["legal.cookies.meta"]).not.toMatch(/cross-site/i);
    expect(english["legal.cookies.meta"]).toMatch(/first-party/i);
    expect(english["legal.cookies.meta"]).toMatch(/third-party/i);
  });

  it("renders both tables with no switch or checkbox, and a control that reopens the card", () => {
    const requests: Array<HTMLElement | null> = [];
    const unsubscribe = subscribeToPreferenceRequests((opener) => requests.push(opener));
    try {
      const view = render(<LegalCookiesBody legalCatalog={legalEnglish} />);
      expect(texts(view.querySelectorAll(".legalTable code"))).toEqual([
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
    // No answer from the API: every reviewed company that serves one of the site's models to us (Anthropic, DeepInfra and
    // NanoGPT), not the hosted cloud rows. Amazon is left out: it refuses OpenAI's models for our account, so no text goes
    // to it (COMPANIES_NOT_SERVING_US in pages.ts). No row for a partner of DeepInfra: no model DeepInfra forwards to one
    // is seated (tests/unit/partner-served-line-up.test.ts).
    const view = render(<LegalProvidersBody legalCatalog={legalEnglish} entries={PROVIDER_REGISTER} />);
    const headings = texts(view.querySelectorAll(".legalProviderEntry h2"));
    expect(headings).toEqual(["Anthropic", "DeepInfra", "NanoGPT (OpenAI models)", "Perplexity", "Support chat model"]);
    expect(PROVIDER_REGISTER.at(-1)?.key).toBe("support");
  });

  it("names Claude Haiku 5.5 as the support chat's model, with Anthropic's checked facts and no brackets", () => {
    // Owner, 12 October 2026: the support chat runs on Claude Haiku 5.5 on Anthropic's API.
    const view = render(<LegalProvidersBody legalCatalog={legalEnglish} entries={PROVIDER_REGISTER} />);
    const support = [...view.querySelectorAll(".legalProviderEntry")].at(-1);
    expect(support?.querySelector("h2")?.textContent).toBe("Support chat model");
    const cells = Object.fromEntries([...(support?.querySelectorAll("tbody tr") ?? [])].map((row) => [
      row.querySelector("th")?.textContent, row.querySelector("td")?.textContent?.trim()
    ]));
    // Addition D24: no models line; the support chat's model is named by its row heading's job, not a model name.
    expect(cells).toEqual({
      "Company": "Anthropic Ireland, Limited",
      "Home country": "Ireland",
      "What it receives, and why": "What you type in the support chat — to answer you",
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
    const headings = texts(view.querySelectorAll(".legalProviderEntry h2"));
    // Owner, 10 October 2026: the page names only the companies that receive text; addition D24: no own-servers Qwen row.
    expect(headings).toEqual(["DeepInfra", "Perplexity", "Support chat model"]);
  });

  it("states the Privacy Policy's Register facts for every provider (PP §5, Japan and Korea)", () => {
    const view = render(<LegalProvidersBody legalCatalog={legalEnglish} entries={WITH_UNCHECKED} />);
    const entries = [...view.querySelectorAll(".legalProviderEntry")];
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

  // Privacy 3.12 (V4 start step): two jobs before a debate starts join the eight.
  it("names the eleven jobs a provider can be given, and brackets every job nobody has confirmed", () => {
    const view = render(<LegalProvidersBody legalCatalog={legalEnglish} entries={WITH_UNCHECKED} />);
    const jobs = new Set(texts(view.querySelectorAll(".legalProviderPurposes li")));
    expect([...jobs].sort()).toEqual(
      [
        "Debate text — to write the arguments",
        "Debate text — to judge and check the arguments",
        "The finished debate — to write the verdict story",
        "Search questions the models write from the debate — to find evidence on the web",
        "The synthesis of a finished debate — to check it for four categories",
        "A debate's public text before it goes public, and what is added to a public debate — to check it against our rule on content",
        "A question before a debate starts — to check whether the debate may start",
        REPORT_CHECK_LINE,
        "Before a debate starts: suggesting clarifying questions",
        "Before a debate starts: suggesting what to look into",
        "What you type in the support chat — to answer you"
      ].sort()
    );
    WITH_UNCHECKED.forEach((entry, index) => {
      const note = view.querySelectorAll(".legalProviderEntry")[index]?.querySelector(".legalProviderPurposes .legalFactNote");
      expect(note === null).toBe(entry.purposesConfirmed);
    });
    expect(WITH_UNCHECKED.some((entry) => !entry.purposesConfirmed)).toBe(true);
  });

  // R22 decision 35: the check on a report runs on the same judge as the synthesis check, so its line stands on the same row.
  it.each([
    ["no answer from the API (the whole reviewed catalogue)", null],
    ["targets on DeepInfra only", ["deepinfra"]],
    ["targets on Anthropic and DeepInfra", ["anthropic", "deepinfra"]]
  ] as const)("shows the report check's line on the row that shows the synthesis check's: %s", (_build, companies) => {
    const register = providerRegister(companies);
    const view = render(<LegalProvidersBody legalCatalog={legalEnglish} entries={register} />);
    const entries = [...view.querySelectorAll(".legalProviderEntry")];
    const showing = (line: string) => entries.flatMap((entry, index) => texts(entry.querySelectorAll(".legalProviderPurposes li")).includes(line) ? [register[index]!.key] : []);
    const synthesisRows = showing(legalEnglish["legal.providers.purpose.synthesisCheck"]);
    expect(synthesisRows).toHaveLength(1);
    expect(showing(REPORT_CHECK_LINE)).toEqual(synthesisRows);
    expect(register.filter((entry) => entry.purposes.includes("reportCheck")).map((entry) => entry.key)).toEqual(synthesisRows);
    // The check of a debate's public text before it goes public runs on that judge too.
    expect(showing(legalEnglish["legal.providers.purpose.publicationCheck"])).toEqual(synthesisRows);
    expect(register.filter((entry) => entry.purposes.includes("publicationCheck")).map((entry) => entry.key)).toEqual(synthesisRows);
  });

  // FIX-SF-S03-p1 (t_566873aa): both checks always call Claude Haiku 5.5 on Anthropic (S01-R9, S04-R5), so every
  // Register names that recipient for both purposes, whichever companies the API's targets reach. Privacy 3.12 (V4
  // start step, Task 83): the clarifying questions before a debate starts run on the same model, so they too stand on
  // exactly one row.
  it.each([
    ["no answer from the API (the whole reviewed catalogue)", null],
    ["targets on DeepInfra only", ["deepinfra"]],
    ["targets on Anthropic and DeepInfra", ["anthropic", "deepinfra"]],
    ["a target on a host no catalogue row knows", ["host:api.acme.example"]]
  ] as const)("names Anthropic's Claude Haiku 5.5 for both checks on exactly one row: %s", (_build, companies) => {
    const register = providerRegister(companies);
    for (const purpose of ["synthesisCheck", "publicationCheck", "questionCheck", "reportCheck", "clarifyQuestions"] as const) {
      const rows = register.filter((entry) => entry.purposes.includes(purpose));
      expect(rows.map((entry) => entry.key), purpose).toHaveLength(1);
      expect(rows[0]).toMatchObject({ models: "Claude Haiku 5.5", entity: "Anthropic Ireland, Limited" });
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
    expect(texts(view.querySelectorAll(".legalSectionNo"))).toEqual(["01", "02", "03", "04", "05", "06"]);
    expect(view.querySelectorAll(".legalSection li")).toHaveLength(3);
  });
});

describe("the footers (15a full, 15b one line)", () => {
  it("the one-line footer carries the seven legal links, cookie preferences, the report link and ANPC's SAL badge", () => {
    const requests: Array<HTMLElement | null> = [];
    const unsubscribe = subscribeToPreferenceRequests((opener) => requests.push(opener));
    try {
      const view = render(<SiteFooter variant="line" />);
      const footer = view.querySelector("footer.siteFooterLine");
      expect(footer).not.toBeNull();
      const links = [...(footer?.querySelectorAll("a") ?? [])];
      expect(links.filter((link) => !link.hasAttribute("data-report-problem")).map((link) => link.getAttribute("href")))
        .toEqual([...LEGAL_PAGES.map(({ href }) => href), "https://reclamatiisal.anpc.ro/"]);
      // While the site is in Beta: one "Report a problem" link, before cookie preferences.
      expect(links.filter((link) => link.hasAttribute("data-report-problem")).map((link) => link.textContent)).toEqual(["Report a problem"]);
      const button = footer?.querySelector("button");
      expect(button?.textContent).toBe(chromeEnglish["chrome.footer.cookiePreferences"]);
      act(() => button?.click());
      expect(requests).toEqual([button]);
      expect(footer?.textContent).toContain(`© ${new Date().getFullYear()} ${COMPANY.legalName}`);
      expect(footer?.querySelector("a[href='/legal']")?.textContent).toBe("Company details and contact");
    } finally {
      unsubscribe();
    }
  });

  it("the full footer adds the company block, product links and the language switcher", () => {
    sessionStorage.setItem("debateai.support.offered.v1", "true");
    const view = render(<SiteFooter variant="full" />);
    const footer = view.querySelector("footer.siteFooterFull");
    expect(footer?.textContent).toContain("privacy@dezbatere.ro");
    expect(footer?.querySelector("a[href='mailto:privacy@dezbatere.ro']")).not.toBeNull();
    const hrefs = [...(footer?.querySelectorAll("a") ?? [])].map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual(expect.arrayContaining(["/", "/help", "/settings", "/legal", ...LEGAL_PAGES.map(({ href }) => href)]));
    expect(footer?.querySelector(".languageSwitcher")).not.toBeNull();
  });

  it("the full footer's company block states the seller's facts from COMPANY, as /legal does, and no other town", () => {
    const view = render(<SiteFooter variant="full" />);
    const company = view.querySelector("footer.siteFooterFull .siteFooterCompany");
    const text = company?.textContent ?? "";
    expect(text).toContain(COMPANY.legalName);
    expect(text).toContain(`Registered office: ${COMPANY.registeredOffice}`);
    expect(text).toContain(`CUI ${COMPANY.cui} · Trade Register no. ${COMPANY.tradeRegisterNo}`);
    expect(COMPANY.cui).toBe("45935221");
    expect(COMPANY.tradeRegisterNo).toBe("J2022000426271");
    expect(company?.querySelector('a[href="tel:+40748793490"]')?.textContent).toBe(COMPANY.phone);
    expect(company?.querySelector('a[href="mailto:support@dezbatere.ro"]')?.textContent).toBe(COMPANY.emails.general);
    expect(company?.querySelector('a[href="mailto:privacy@dezbatere.ro"]')?.textContent).toBe(COMPANY.emails.privacy);
    expect(text).not.toMatch(/Bucharest|București/u);
    // The town line is gone from every catalogue: nothing draws it any more.
    for (const locale of readdirSync(resolve("apps/ui/messages"))) {
      const chrome = JSON.parse(source(`apps/ui/messages/${locale}/chrome.json`)) as Record<string, string>;
      expect(chrome["chrome.footer.location"], locale).toBeUndefined();
    }
  });

  it("on a phone the full footer shows everything: the company's facts, the PRODUCT column with Pricing, every legal link, as 44px targets", () => {
    const css = source("apps/ui/app/legal.css");
    // Every 760px block, each from its opening brace to the matching close.
    const phoneBlocks: string[] = [];
    for (let at = css.indexOf("@media (max-width: 760px) {"); at >= 0; at = css.indexOf("@media (max-width: 760px) {", at + 1)) {
      let depth = 0;
      for (let index = css.indexOf("{", at); index < css.length; index += 1) {
        if (css[index] === "{") depth += 1;
        if (css[index] === "}") depth -= 1;
        if (depth === 0) { phoneBlocks.push(css.slice(at, index + 1)); break; }
      }
    }
    expect(phoneBlocks.length).toBeGreaterThan(0);
    for (const block of phoneBlocks) {
      // Nothing of the footer's company block or columns is hidden there.
      for (const rule of block.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (/display:\s*none/.test(rule[2]!)) expect(rule[1], rule[1]).not.toMatch(/siteFooterCompany|siteFooterColumn/);
      }
    }
    const phone = phoneBlocks.join("\n");
    expect(phone).toMatch(/\.siteFooterColumn \.siteFooterLink \{[^}]*display: flex;[^}]*min-height: 44px;/);
    expect(phone).toMatch(/\.siteFooterCompany \.siteFooterLink \{[^}]*display: inline-flex;[^}]*min-height: 44px;/);
    expect(phone).toMatch(/\.siteFooterColumn ul:not\(\.siteFooterLegalGrid\) \{ display: grid; grid-template-columns: 1fr 1fr;/);
  });

  it("names the /legal link for what the page holds, and labels the privacy policy as the GDPR text, in English and Romanian", () => {
    const ro = JSON.parse(source("apps/ui/messages/ro/chrome.json")) as Record<string, string>;
    expect(chromeEnglish["chrome.legal.notice"]).toBe("Company details and contact");
    expect(ro["chrome.legal.notice"]).toBe("Datele firmei și contact");
    expect(chromeEnglish["chrome.legal.notice"]).toContain("contact");
    expect(ro["chrome.legal.notice"]).toContain("contact");
    expect(chromeEnglish["chrome.legal.privacy"]).toBe("Privacy policy (GDPR)");
    expect(ro["chrome.legal.privacy"]).toBe("Politica de confidențialitate (GDPR)");
    expect(ro["chrome.footer.office"]).toBe("Sediul social: {office}");
    expect(ro["chrome.footer.codes"]).toBe("CUI {cui} · Nr. Reg. Com. {register}");
  });

  it("the layout renders the one-line footer on every page and CSS hides it under a full footer", () => {
    const layout = source("apps/ui/app/layout.tsx");
    expect(layout).toMatch(/\{children\}<\/AuthCatalogProvider>\s*<\/main>\s*<CookieConsent \/>\s*<SiteFooter variant="line" billing=\{await lineBilling\} \/>/);
    expect(layout).toContain("const lineBilling = lineFooterBilling();");
    const css = source("apps/ui/app/legal.css");
    expect(css).toMatch(/\.appShell:has\(\.siteFooterFull\) > \.siteFooterLine\s*\{\s*display: none;/);
  });

  it("the landing renders the full footer", () => {
    expect(source("apps/ui/components/landing/LandingPage.tsx")).toMatch(/<SiteFooter variant="full" billing=\{footerBilling\} \/>/);
  });
});
