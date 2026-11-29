import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { cssRules, rulesFor, stylesheet } from "./kbd-r4-e-css.js";

/*
 * Keyboard audit round 4 (E3, 12 Nov 2026): on the classic debate page the one-line footer was one row that scrolled
 * sideways (about 1,270px of links). Its padding-right kept the Help button's and the token dock's corner empty only
 * when the row was scrolled to its end, so between 761px and about 1,270px of window a footer link Tab reached could sit
 * inside the row yet under the Help button. The row then scrolled a focused link clear of that corner.
 *
 * The redesign (28 Nov 2026): the one-line footer (kit.footLine, app/design/app.css .footl) wraps onto more lines on
 * every page, the classic debate page too, so it never scrolls sideways and no link can sit inside a scrolled row
 * under the corner; the token dock is gone. What stays pinned: the row wraps and nothing makes it scroll, and while the
 * Help button shows the line stops short of the button's corner (physical right, where the button is pinned in both
 * directions of writing), and on a phone the footer ends above it.
 */
const app = stylesheet("design/app.css");
const shell = stylesheet("design/shell.css");
const screens = readdirSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens")).filter((name) => name.endsWith(".css"))
  .map((name) => stylesheet(`design/screens/${name}`));

describe("the one-line footer keeps a focused link out of the bottom-right corner", () => {
  it("wraps instead of scrolling sideways, on every page", () => {
    expect(rulesFor(app, ".footlIn")[0]?.body).toMatch(/display:flex;[^}]*flex-wrap:wrap/);
    const scrolling = [app, stylesheet("design/base.css"), shell, ...screens].flatMap((css) => cssRules(css))
      .filter((rule) => rule.selectors.some((selector) => /\.(?:footl|footlIn|siteFooterLine)\b/.test(selector)) && /overflow(?:-x)?\s*:\s*(?:auto|scroll)/.test(rule.body))
      .map((rule) => rule.selectors.join(","));
    expect(scrolling).toEqual([]);
  });

  it("stops short of the Help button's corner, on its physical right, by what the button really covers", () => {
    // Each line's right end is min(half the window + half its column, the window less the gutter); the button covers the
    // last 170px of the window (24px inset, the pill, a gap). The room is the overlap, never less than 0, so a wide window
    // keeps the design's full line (nothing wraps) and a narrow one keeps the corner clear.
    for (const [selector, half] of [[".appShell:has(.supportWidget) .footlIn", 640], [".appShell:has(.supportWidget) .footLine", 560]] as const) {
      const found = rulesFor(shell, selector);
      expect(found.length, selector).toBeGreaterThan(0);
      expect(found[0]!.at).toEqual([]);
      expect(found[0]!.body).toBe(`padding-right:max(0px,calc(min(${half}px - 50vw,0px - var(--gut)) + 170px))`);
      expect(found[0]!.body, "physical, not logical: the corner is physical right in right-to-left too").not.toMatch(/inline-end/);
    }
  });

  it("on a phone ends above the Help button instead", () => {
    const phone = rulesFor(shell, ".appShell:has(.supportWidget) .footl", "max-width:759px");
    expect(phone).toHaveLength(1);
    expect(phone[0]!.at).toEqual(["@media (max-width:759px)"]);
    expect(phone[0]!.selectors).toEqual([".appShell:has(.supportWidget) .footl", ".appShell:has(.supportWidget) .foot"]);
    expect(phone[0]!.body).toBe("padding-bottom:calc(16px + 56px + 16px)");
  });
});
