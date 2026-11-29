import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Keyboard audit round 3 (2026-11-12), seen in a real browser at 320 x 256 (a 1280 x 1024 screen at 400% zoom): the
 * first-visit cookie bar was taller than the window. Its title was cut off above the top edge with no way to reach it,
 * and it covered the whole page, so every control tabbed to before it (it comes 26th on the landing page) was hidden
 * behind it. The bar is now capped in a short window and scrolls inside; in a window it already fits, nothing changes.
 * jsdom lays nothing out, so the rules themselves are pinned here; the result was measured in Chrome.
 * Since the redesign (build/app/screens/70-consent.js) the bar is one surface, so the bar itself is what scrolls; its
 * rules live in the consent stylesheet.
 */
const rules = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/70-consent.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  ""
);

/** The declarations of every rule with exactly this selector, inside `@media <query>` when one is given. */
function rule(selector: string, query?: string): string {
  const scope = query === undefined ? rules : rules.slice(rules.indexOf(`@media ${query}{.consentBar`));
  const at = scope.indexOf(`${selector}{`);
  expect(at, `no rule for ${selector}${query ? ` in ${query}` : ""}`).toBeGreaterThan(-1);
  return scope.slice(at + selector.length + 1, scope.indexOf("}", at));
}

describe("the cookie bar in a window too short for it", () => {
  it("is never taller than the window, and leaves a strip of a short one to the page", () => {
    expect(rule(".consentBar.cc-bar")).toMatch(
      /max-height:\s*min\(calc\(100dvh - 32px - env\(safe-area-inset-bottom, 0px\)\), max\(calc\(100dvh - 120px\), 170px\)\)/
    );
    expect(rule(".consentBar.cc-bar", "(max-width:759px)")).toMatch(
      /max-height:\s*min\(calc\(100dvh - 24px - env\(safe-area-inset-bottom, 0px\)\), max\(calc\(100dvh - 120px\), 170px\)\)/
    );
  });

  it("scrolls its own content instead of cutting it off, and keeps the scroll inside it", () => {
    const bar = rule(".consentBar.cc-bar");
    expect(bar).toMatch(/overflow-y:\s*auto/);
    expect(bar).toMatch(/overscroll-behavior:\s*contain/);
  });
});
