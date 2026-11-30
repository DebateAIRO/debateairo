import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Keyboard audit round 3 (2026-11-12), seen in a painted browser: the Help button is fixed in the bottom right corner
 * of the window, and a control tabbed to at the foot of the window sat under it. Measured: 82% of the landing page's
 * footer language button at 1280 x 800, 81% at 375 x 667, 93% at 320 x 256, and up to 70% of other right-hand controls
 * on a narrow window. A browser counts a control at the bottom edge as in view and does not scroll it clear.
 * - A focused control is now scrolled clear of the Help button, as it already was of the cookie notice.
 * - Both footers keep the corner empty while the Help button shows.
 * jsdom lays nothing out, so the rules themselves are pinned here; the result was measured in Chrome.
 *
 * The redesign (28 Nov 2026): the rules are the design's (app/design/base.css for the Help button's room and its place
 * above the cookie notice, app/design/shell.css for the footers, app/design/screens/70-consent.css for the notice's own
 * room, app/design/screens/18-public-help.css for the button). Round 3's short-window rule, which hid the Help button
 * while the notice showed, is gone with it: the button now sits above the notice at every height
 * (kbd-r4-e-help-room.test.ts pins that it is never display: none).
 */
const strip = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");
const sheet = (name: string): string => strip(readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design", name), "utf8"));
const base = sheet("base.css");
const shell = sheet("shell.css");
const consent = sheet("screens/70-consent.css");
const help = sheet("screens/95-help-widget.css");

/** The declarations of the first rule with exactly this selector at or after `from`. */
function rule(css: string, selector: string, from = 0): string {
  const at = css.indexOf(`${selector}{`, from);
  expect(at, `no rule for ${selector}`).toBeGreaterThan(-1);
  return css.slice(at + selector.length + 1, css.indexOf("}", at));
}

describe("the Help button never covers the control that has the keyboard", () => {
  it("the Help button sits 24px in from the corner (16px above the foot and 12px from the sides on a phone, as the design draws it), a 56px pill: the room below counts on that", () => {
    expect(rule(help, ".supportWidget.sw-dock")).toBe("position:fixed");
    expect(rule(help, ".sw-dock")).toMatch(/right:24px;bottom:24px;/);
    expect(rule(help, ".sw-launch")).toMatch(/height:56px;/);
    expect(help).toContain("@media (max-width:759px){.supportWidget.sw-dock{right:12px;bottom:16px}}");
  });

  it("a focused control is scrolled clear of the Help button as well as the cookie notice", () => {
    expect(rule(base, 'html:has(.supportWidget[data-widget-state="collapsed"])')).toBe(
      "scroll-padding-block-end:calc(var(--consent-bar-room,0px) + 90px)"
    );
  });

  it("the cookie notice's own room is still there for pages without the Help button", () => {
    expect(rule(consent, ":root")).toMatch(/scroll-padding-bottom:var\(--consent-bar-room,0px\)/);
  });

  it("while the cookie notice shows, the Help button and its panel sit above it", () => {
    expect(rule(base, ".appShell:has(> .consentBar) .supportWidget")).toBe("bottom:calc(24px + var(--consent-bar-room,0px))");
    expect(rule(base, ".appShell:has(> .consentBar) .supportWidget .sw-panel")).toMatch(/max-height:min\(710px,calc\(100vh - 112px - var\(--consent-bar-room,0px\)\)\)/);
  });

  it("both footers keep the Help button's corner empty", () => {
    // the room is the part of the line the button really covers (shell.css), never less than nothing
    expect(rule(shell, ".appShell:has(.supportWidget) .footlIn")).toBe("padding-right:max(0px,calc(min(640px - 50vw,0px - var(--gut)) + 170px))");
    expect(rule(shell, ".appShell:has(.supportWidget) .footLine")).toBe("padding-right:max(0px,calc(min(560px - 50vw,0px - var(--gut)) + 170px))");
  });

  it("on a phone the footers end above the Help button instead", () => {
    const at = shell.indexOf("@media (max-width:759px){\n  .appShell:has(.supportWidget)");
    expect(at).toBeGreaterThan(-1);
    expect(rule(shell, ".appShell:has(.supportWidget) .footlIn,.appShell:has(.supportWidget) .footLine", at)).toBe("padding-right:0");
    expect(rule(shell, ".appShell:has(.supportWidget) .footl,.appShell:has(.supportWidget) .foot", at)).toBe("padding-bottom:calc(16px + 56px + 16px)");
  });
});
