import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

import { SiteFooter } from "../../apps/ui/components/SiteFooter.js";
import chromeEnglish from "../../apps/ui/messages/en/chrome.json" with { type: "json" };

const markup = (element: JSX.Element): Document => new JSDOM(renderToStaticMarkup(element)).window.document;
const full = (): Element => markup(<SiteFooter variant="full" />).querySelector("footer.siteFooterFull")!;
const line = (): Element => markup(<SiteFooter variant="line" />).querySelector("footer.siteFooterLine")!;

const MESSAGES = resolve(process.cwd(), "apps/ui/messages");
const COPYRIGHT = `© ${new Date().getFullYear()} DMS Merchandise Shop S.R.L.`;

/*
 * The redesign (build/app/kit.js madeIn): "Made with", a drawn heart, "in Romania", a drawn flag, then the sentence a screen
 * reader hears; in both footers, right after the copyright.
 */
describe("the made-in sentence in the site footer", () => {
  it("both footer shapes show it once, right after the copyright", () => {
    for (const root of [full(), line()]) {
      const sentences = root.querySelectorAll(".madeIn");
      expect(sentences).toHaveLength(1);
      expect(sentences[0]!.previousElementSibling?.textContent).toBe(COPYRIGHT);
    }
  });

  it("a reader sees the words with a drawn heart and a drawn flag where the sentence puts them", () => {
    expect(chromeEnglish["chrome.footer.madeIn"]).toBe("Made with {heart} in Romania {flag}");
    const sentence = line().querySelector(".madeIn")!;
    expect([...sentence.children].map((node) => (node.getAttribute("aria-hidden") === "true" && node.tagName === "SPAN" ? node.textContent : node.getAttribute("class")))).toEqual([
      "Made with",
      "heart",
      "in Romania",
      "flag",
      "sr"
    ]);
  });

  it("the flag is Romania's: blue, yellow, red, in equal upright bands", () => {
    const bands = [...line().querySelectorAll(".madeIn .flag rect")];
    expect(bands.map((band) => band.getAttribute("fill"))).toEqual(["#002B7F", "#FCD116", "#CE1126"]);
    expect(bands.map((band) => band.getAttribute("width"))).toEqual(["6", "6", "6"]);
  });

  it("a screen reader hears the plain sentence and none of the pictures", () => {
    for (const root of [full(), line()]) {
      const sentence = root.querySelector(".madeIn")!;
      expect(sentence.querySelector(".sr")?.textContent).toBe("Made with love in Romania");
      expect(sentence.querySelectorAll("svg")).toHaveLength(2);
      for (const picture of sentence.querySelectorAll("svg")) expect(picture.closest("[aria-hidden]")).not.toBeNull();
      // What is seen is hidden from a screen reader, so it hears the sentence once.
      for (const words of sentence.querySelectorAll(":scope > span:not(.sr)")) expect(words.getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("every language's sentence names the heart and the flag exactly once", () => {
    const locales = readdirSync(MESSAGES, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    expect(locales).toHaveLength(35);
    for (const locale of locales) {
      const catalog = JSON.parse(readFileSync(resolve(MESSAGES, locale, "chrome.json"), "utf8")) as Record<string, string>;
      const sentence = catalog["chrome.footer.madeIn"]!;
      expect(sentence.split("{heart}"), locale).toHaveLength(2);
      expect(sentence.split("{flag}"), locale).toHaveLength(2);
      expect(catalog["chrome.footer.madeInSpoken"]?.trim(), locale).not.toBe("");
    }
  });

  it("the sentence keeps its heart and flag with its words, and the footer rows wrap instead of running off a phone", () => {
    const app = readFileSync(resolve(process.cwd(), "apps/ui/app/design/app.css"), "utf8");
    // One unit: the words, the heart and the flag never part (an inline flex row).
    expect(app).toContain(".madeIn{display:inline-flex;align-items:center;gap:6px}");
    expect(app).toContain(".madeIn .heart{width:14px;height:14px;color:var(--con)}");
    expect(app).toContain(".madeIn .flag{width:18px;height:12px;border-radius:2px}");
    // The one line and the full footer's copyright line wrap whole items onto a new row on a narrow screen.
    expect(app).toMatch(/\.footlIn\{[^}]*flex-wrap:wrap/);
    expect(app).toMatch(/\.footMeta\{[^}]*flex-wrap:wrap/);
    // The words a screen reader hears are the design's visually hidden text.
    expect(app).toContain(".sr{position:absolute;width:1px;height:1px;");
  });
});
