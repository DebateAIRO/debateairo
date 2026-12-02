import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

import { SiteFooter } from "../../apps/ui/components/SiteFooter.js";
import type { SiteFooterBilling } from "../../apps/ui/lib/billing/footerBilling.js";
import chromeEnglish from "../../apps/ui/messages/en/chrome.json" with { type: "json" };

const ANPC_SAL_URL = "https://reclamatiisal.anpc.ro/";
const ANPC_SAL_SRC = "/consumer-protection/anpc-sal.png";
const ANPC_SAL_TITLE = "ANPC – Soluționarea alternativă a litigiilor";
const ANPC_SAL_ALT = "ANPC – Soluționarea alternativă a litigiilor. Detalii";

const markup = (element: JSX.Element): Document => new JSDOM(renderToStaticMarkup(element)).window.document;
const full = (billing?: SiteFooterBilling | null): Element =>
  markup(<SiteFooter variant="full" billing={billing} />).querySelector("footer.siteFooterFull")!;
const line = (): Element => markup(<SiteFooter variant="line" />).querySelector("footer.siteFooterLine")!;
const ALL_MARKS = { netopia: true, visa: true, mastercard: true };

/** The badge, in the design's placeholder box: full size in the full footer (`.ph.anpc`), small on the one line. */
const expectBadge = (root: Element, size: "full" | "line"): void => {
  const badges = root.querySelectorAll(`a[href="${ANPC_SAL_URL}"]`);
  expect(badges).toHaveLength(1);
  const badge = badges[0]!;
  expect(badge.className).toBe(size === "full" ? "ph anpc anpcLg" : "anpcSm");
  expect(badge.getAttribute("target")).toBe("_blank");
  expect(badge.getAttribute("rel")?.split(" ")).toContain("noopener");
  expect(badge.getAttribute("title")).toBe(ANPC_SAL_TITLE);
  expect(badge.getAttribute("lang")).toBe("ro");
  const images = badge.querySelectorAll("img");
  expect(images).toHaveLength(1);
  expect(images[0]!.getAttribute("src")).toBe(ANPC_SAL_SRC);
  expect(images[0]!.getAttribute("alt")).toBe(ANPC_SAL_ALT);
};

describe("ANPC's SAL badge in the site footer (design 15a full, 15b one line, 15c phone)", () => {
  it("the full footer shows it in every billing state, under a CONSUMER PROTECTION head that is read out, not drawn", () => {
    const off: SiteFooterBilling = { billingOn: false, marks: ALL_MARKS, netopiaLogo: null };
    const on: SiteFooterBilling = { billingOn: true, marks: ALL_MARKS, netopiaLogo: null };
    for (const root of [full(), full(null), full(off), full(on)]) {
      expectBadge(root, "full");
      // kit.fullFoot: the trust group's last part, its head first and the badge after it. Owner, 29 Nov 2026 ("the
      // footer should be very small"): the head is for a screen reader only.
      const row = root.querySelector(".fTrust > .fGroup:last-child")!;
      expect(row.querySelector(".fLbl.sr")?.textContent).toBe(chromeEnglish["chrome.footer.consumerProtection"]);
      expect(row.lastElementChild?.matches("a.anpc")).toBe(true);
    }
    expect(chromeEnglish["chrome.footer.consumerProtection"]).toBe("Consumer protection");
  });

  it("the full footer is one band: the card marks and the badge on the left of the links, the copyright line under them (kit.fullFoot)", () => {
    for (const netopiaLogo of [null, "https://mny.ro/np-black-0.svg?id=123456"]) {
      const root = full({ billingOn: true, marks: ALL_MARKS, netopiaLogo });
      expect([...root.querySelector(".footIn")!.children].map((child) => child.className)).toEqual(["fTop", "footLine"]);
      expect([...root.querySelector(".fTop")!.children].map((child) => child.className)).toEqual(["fTrust", "fNav"]);
      expect([...root.querySelectorAll(".fTrust > .fGroup > .fLbl.sr")].map((head) => head.textContent))
        .toEqual([chromeEnglish["chrome.footer.paymentMarks"], chromeEnglish["chrome.footer.consumerProtection"]]);
    }
  });

  it("the one-line footer ends with it, after the report link (kit.footLine)", () => {
    const root = line();
    expectBadge(root, "line");
    const end = root.querySelector(".footlIn")!.lastElementChild!;
    expect(end.className).toBe("footlEnd");
    expect(end.lastElementChild?.matches("a.anpcSm")).toBe(true);
    // Owner, 2 Dec 2026: "Cookies we store" left the footer for the Legal pages' menu, so the report link comes last.
    expect(end.previousElementSibling?.hasAttribute("data-report-problem")).toBe(true);
  });

  it("the artwork is in the repository, and its size matches the image's width and height attributes", () => {
    const png = readFileSync(resolve("apps/ui/public", ANPC_SAL_SRC.slice(1)));
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    const image = line().querySelector("a.anpcSm img")!;
    expect([width, height]).toEqual([Number(image.getAttribute("width")), Number(image.getAttribute("height"))]);
    // The CSS draws it at most 50px tall; 88px keeps it close to sharp on a 2x screen.
    expect(height).toBeGreaterThanOrEqual(88);
  });

  it("names the head in every locale, translated everywhere but English", () => {
    for (const locale of readdirSync(resolve("apps/ui/messages"))) {
      const chrome = JSON.parse(readFileSync(resolve("apps/ui/messages", locale, "chrome.json"), "utf8")) as Record<string, string>;
      const head = chrome["chrome.footer.consumerProtection"];
      expect(head?.trim(), locale).toBeTruthy();
      if (locale !== "en") expect(head, locale).not.toBe(chromeEnglish["chrome.footer.consumerProtection"]);
    }
  });

  it("the design draws it in a 250 x 50 box in the full footer at every width, and 22px high on the line", () => {
    const sheet = (name: string): string => readFileSync(resolve("apps/ui/app/design", name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const app = sheet("app.css");
    const shell = sheet("shell.css");
    // ANPC's order: 250 (wide) x 50 (high) pixels on the home page. The artwork keeps its proportions inside the box.
    expect(app).toMatch(/\n\.ph\.anpc\{width:250px;height:50px;max-width:100%\}/);
    expect(shell).toMatch(/\n\.ph\.anpc img\{width:100%;height:100%;object-fit:contain\}/);
    // The one line keeps the small badge, on a white chip as ANPC's artwork needs.
    expect(shell).toMatch(/\n\.anpcSm img\{display:block;height:22px;width:auto\}/);
    expect(shell).toMatch(/\n\.anpcSm\{[^}]*height:22px;[^}]*background:#fff/);
    // No other rule sizes the badge: no phone rule, and nothing else sets the full footer's box.
    for (const css of [app, shell]) expect(css.match(/\.anpc(?:Lg)?\b[^{]*\{[^}]*(?:width|height)/g) ?? []).toHaveLength(1);
  });
});
