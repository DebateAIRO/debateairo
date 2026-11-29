/*
 * Keyboard-only audit (2026-10-22): controls that draw no ring of their own still show where the
 * keyboard is. jsdom computes no style, so this reads the rules themselves; how they look is V's.
 * The redesign (build/app/app.css): one ring for every control, `:focus-visible` in the focus colour (--pro), and the
 * few parts that draw their own (the ask box's field, the cookie card's list) keep one.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sheet = (name: string): string =>
  readFileSync(resolve(process.cwd(), "apps/ui/app/design", name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function declarations(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|[},])\\s*${escaped}\\s*(?:,[^{]*)?\\{([^}]*)\\}`, "m").exec(css);
  expect(match, `${selector} has a rule`).not.toBeNull();
  return match![1]!;
}

describe("focus rings for controls that draw none of their own", () => {
  it("rings every control the keyboard reaches, in the focus colour, by default", () => {
    const app = sheet("app.css");
    expect(declarations(app, ":focus-visible")).toContain("outline:2px solid var(--pro)");
    // The fields keep the ring too, closer in.
    expect(declarations(app, ".input:focus-visible")).toContain("outline:2px solid var(--pro)");
  });

  it("rings the ask page's question box while its field has keyboard focus (the composer's bezel, in the redesign)", () => {
    // The field fills the box and has no border of its own: its ring is drawn inset, on the box's own curve.
    const ask = declarations(sheet("screens/10-ask.css"), ".ak-ta:focus-visible");
    expect(ask).toContain("outline:2px solid var(--pro)");
    expect(ask).toContain("outline-offset:-2px");
  });

  it("rings the cookie card's item list, a Tab stop that scrolls", () => {
    const consent = sheet("screens/70-consent.css");
    // The design's own ring, inset so the list's edge does not clip it.
    expect(declarations(consent, ".cc-list:focus-visible")).toContain("outline-offset:-2px");
    expect(consent).not.toMatch(/\.cc-list:focus(?:-visible)?[^{]*\{[^}]*outline:\s*(?:none|0)\b/);
    // The list is a Tab stop in the card (components/consent/CookiePreferencesCard.tsx), so the ring has a target.
    const card = readFileSync(resolve(process.cwd(), "apps/ui/components/consent/CookiePreferencesCard.tsx"), "utf8");
    expect(card).toMatch(/className="cc-list" tabIndex=\{0\}/);
  });
});
