/*
 * Keyboard audit, 12 Nov 2026: the site-wide rules that keep keyboard focus visible. jsdom computes no style, so this
 * reads the rules themselves (the bar's clearance was walked in a browser at 1024px and 375px; how the rings look is V's).
 *
 * The redesign (28 Nov 2026): app/globals.css is gone; the rules are the design's. The app's glue (app/design/base.css)
 * holds the focus guard's ring, the page's room under the cookie bar and the Help button's place above it; the cookie
 * sheet (screens/70-consent.css) scrolls a focused control clear of the bar; the kit (app.css) marks a field's focus.
 * Removed with the old look, so no longer pinned: the operator routing box (`.fieldGroup textarea`, gone with the
 * settings page's redesign), and the sign-in card's overflow for the date grid (the card no longer clips anything: the
 * age check's year grid opens from a plain panel).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "../support/contrast.js";
import { styledDocument, tokenValue } from "../support/tokenContract.js";

const sheet = (name: string): string =>
  readFileSync(resolve(process.cwd(), "apps/ui/app/design", name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const app = sheet("app.css");
const base = sheet("base.css");
const consent = sheet("screens/70-consent.css");
const map = sheet("screens/12-map.css");
const gates = sheet("screens/25-gates.css");

function declarations(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|[},])\\s*${escaped}\\s*(?:,[^{]*)?\\{([^}]*)\\}`, "m").exec(css);
  expect(match, `${selector} has a rule`).not.toBeNull();
  return match![1]!;
}

describe("the focus guard's parked place", () => {
  it("shows the design's ring inside its own edge, and leaves the main area quiet", () => {
    const rule = declarations(base, "[data-focus-parked]:not(.appMain):focus-visible");
    expect(rule).toContain("outline:2px solid var(--pro)");
    expect(rule).toContain("outline-offset:-2px");
    expect(declarations(base, ".appMain:focus")).toContain("outline:none");
  });
});

describe("the cookie bar never covers the control that has focus (WCAG 2.4.11)", () => {
  it("scrolls a focused control clear of the room the bar covers, and does nothing without the bar", () => {
    expect(declarations(consent, ":root")).toContain("scroll-padding-bottom:var(--consent-bar-room,0px)");
  });

  it("gives the page that room at its end; the map page keeps the larger of that and its own stack's", () => {
    // The V4 pages no longer keep a room of their own under the bar: their pinned parts let go while it shows
    // (12-map.css, 10-ask.css: position:static), so the page's own room serves them too.
    expect(declarations(base, ".appShell:has(> .consentBar)")).toBe("padding-bottom:var(--consent-bar-room,0px)");
    expect(declarations(map, ".appShell:has(.mp-sStackWide:not(:empty))")).toContain(
      "padding-bottom:max(var(--consent-bar-room, 0px),calc(var(--v4-stack-room, 0px) + 24px))"
    );
  });

  it("lifts the Help button, and keeps its panel inside the window, while the bar is under them", () => {
    expect(declarations(base, ".appShell:has(> .consentBar) .supportWidget")).toBe("bottom:calc(24px + var(--consent-bar-room,0px))");
    expect(declarations(base, ".appShell:has(> .consentBar) .supportWidget .sw-panel")).toContain(
      "max-height:min(710px,calc(100vh - 112px - var(--consent-bar-room,0px)))"
    );
  });
});

describe("sign-in and sign-up fields", () => {
  it("mark focus with a ring and a border of at least 3:1 against the field and the card, in both themes", () => {
    expect(declarations(app, ".input:focus-visible")).toContain("outline:2px solid var(--pro)");
    expect(app).toMatch(/\.input:focus-visible,\.select:focus-visible,\.textarea:focus-visible\{border-color:var\(--pro\);/);
    const { window } = styledDocument();
    for (const mode of ["terracotta", "chamber"] as const) {
      const ring = tokenValue(window, "--pro", mode);
      // The field is the surface; the card it sits on is the surface too, and the page's ground around a bare form.
      expect(contrastRatio(ring, tokenValue(window, "--surface", mode)), `${mode}: on the field and the card`).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(ring, tokenValue(window, "--bg", mode)), `${mode}: on the page`).toBeGreaterThanOrEqual(3);
    }
  });

  it("the age check's year grid opens over the page, clipped by nothing it sits in", () => {
    // Round 4 (D2): the date grid's last row was cut off by the card. The grid is the kit's popover (.pop, absolute,
    // raised) in a plain panel (.panel) in the page column (.main): none of them clips.
    expect(declarations(app, ".pop")).toMatch(/position:absolute;z-index:45;/);
    expect(declarations(gates, ".gt-dobPop")).toContain("top:calc(100% + 6px)");
    for (const selector of [".panel", ".main", ".main.slim"]) expect(declarations(app, selector), selector).not.toMatch(/overflow/);
    for (const selector of [".gt-dob", ".gt-dobRow"]) expect(declarations(gates, selector), selector).not.toMatch(/overflow/);
  });
});
