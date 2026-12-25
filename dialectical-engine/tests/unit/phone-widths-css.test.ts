import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * What keeps the phone's pages from running over themselves in the languages with long words. A test here has no browser that lays a page
 * out, so it holds the rules that do it; the widths themselves were measured in a browser, in every language.
 */

type Rule = Readonly<{ media: string | null; selector: string; body: string }>;

/** A sheet's rules in order, each with the media query it stands in. */
function rulesOf(name: string): readonly Rule[] {
  const css = readFileSync(resolve("apps/ui/app/design", name), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
  const rules: Rule[] = [];
  const read = (text: string, media: string | null): void => {
    for (let at = 0; at < text.length;) {
      const open = text.indexOf("{", at);
      if (open < 0) return;
      let depth = 1, end = open + 1;
      for (; depth > 0; end += 1) { if (text[end] === "{") depth += 1; if (text[end] === "}") depth -= 1; }
      const selector = text.slice(at, open).trim(), body = text.slice(open + 1, end - 1);
      if (selector.startsWith("@media")) read(body, selector); else rules.push({ media, selector, body: body.trim() });
      at = end;
    }
  };
  read(css, null);
  return rules;
}

const PHONE = "@media (max-width:759px)";
const SMALL = "@media (max-width:419px)";

/** What the sheet's rules for exactly this selector say under a media query, all together. */
function said(sheet: string, media: string | null, selector: string): string {
  const found = rulesOf(sheet).filter((rule) => rule.media === media && rule.selector === selector);
  expect(found.length, `${sheet} ${media ?? ""} ${selector}`).toBeGreaterThan(0);
  return found.map(({ body }) => body).join(";");
}

describe("the phone's top bar", () => {
  it("gives way in order: the wordmark first, then the Ask button's words; the marks, the ring and the account button never", () => {
    expect(said("shell.css", PHONE, ".topIn > .topHome")).toContain("flex:0 10000 auto;gap:0");
    expect(said("shell.css", PHONE, ".topbar .topHome > .brand")).toMatch(/display:block;min-width:0;.*white-space:normal/u);
    expect(said("shell.css", PHONE, ".topIn > .topNav")).toContain("flex:0 1 auto;min-width:min-content");
    expect(said("shell.css", PHONE, ".topNav > *")).toBe("flex:none");
    expect(said("shell.css", PHONE, ".topNav > .btn.sm")).toMatch(/flex:0 1 auto;height:auto;min-height:36px;.*white-space:normal;word-break:keep-all/u);
  });

  it("never lets the wordmark be squeezed under \"Engine\" with Beta beside it, at both of its sizes", () => {
    expect(said("shell.css", PHONE, ".topIn > .topHome")).toContain("min-width:calc(5.75rem + 16px)");
    expect(said("shell.css", SMALL, ".topIn > .topHome")).toBe("min-width:calc(5.25rem + 16px)");
    // The space before Beta belongs to the name's end, so Beta alone on a line starts at the line's edge.
    expect(said("shell.css", PHONE, ".topbar .topHome .wm")).toContain("margin-inline-end:6px");
  });

  it("keeps the place of the sign of a page on its way, 16px, as the whole space between the wordmark and the controls", () => {
    expect(said("shell.css", PHONE, ".topIn")).toBe("gap:0");
    expect(said("shell.css", PHONE, ".topHome > .topWait")).toBe("flex:none");
    expect(said("shell.css", null, ".topWait")).toContain("width:16px;height:16px");
  });
});

describe("a legal page on a phone", () => {
  const LEGAL = "screens/50-legal.css";

  it("holds a title of one very long word: a smaller step, a hyphen where the browser knows the language, a break anywhere else", () => {
    expect(said(LEGAL, PHONE, ".doc")).toContain("overflow-wrap:anywhere");
    expect(said(LEGAL, PHONE, ".lg-head .h-page")).toContain("font-size:1.75rem;line-height:1.15;text-wrap:wrap");
    const words = said(LEGAL, PHONE, ":is(.lg-head,.doc) :is(.h-page,.lead,.h-sec)");
    expect(words).toContain("hyphens:auto");
    // Shorter words are never cut.
    expect(words).toContain("hyphenate-limit-chars:18 8 8");
    expect(said("screens/45-plans.css", null, ".wd-wayH > .h-sec")).toContain("min-width:0;overflow-wrap:anywhere");
  });

  it("lets the lines that were held in one piece take two: the menu, a version's card, the ways on, a cookie's name, a button", () => {
    expect(said(LEGAL, PHONE, ".legalNav .menu a")).toContain("white-space:normal");
    expect(said(LEGAL, PHONE, ".lg-more .row > .cardLink")).toBe("white-space:normal");
    expect(said(LEGAL, PHONE, ".lg-verC")).toBe("flex-wrap:wrap");
    expect(said(LEGAL, PHONE, ".lg-verT > .row")).toContain("flex-wrap:wrap");
    expect(said(LEGAL, PHONE, ".doc .lg-name")).toContain("white-space:normal");
    expect(said(LEGAL, PHONE, ".doc .btn")).toMatch(/height:auto;min-height:44px;.*white-space:normal/u);
  });
});

describe("a path's card on the map", () => {
  it("keeps a long trust word inside the card, on two lines", () => {
    expect(said("screens/12-map.css", null, ".mp-cWords > .tw")).toContain("white-space:normal");
  });
});
