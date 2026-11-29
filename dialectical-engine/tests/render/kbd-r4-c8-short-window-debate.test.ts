import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Keyboard audit round 4 (2026-11-13), seen in a painted browser on the real classic debate page with made-up data.
 *
 * 1. Phone (390 x 844, 320 x 256): the owner's Visibility card stuck to the foot of the window over the reading views,
 *    and a control tabbed to under it stayed wholly hidden (10 of the Tree's 67 controls, 3 of the Thread's 99).
 * 2. A short window wider than a phone (844 x 390, a phone on its side): the column was one 100dvh box and the header,
 *    the notices and the card took all of it: the reading views were 0px tall.
 *
 * The redesign (build/app/screens/15-classic.js) takes both causes away rather than working round them: the debate is
 * an ordinary page that scrolls as one, the Visibility card is the last thing on it (not pinned), the head row is not
 * pinned either (the layout's top bar is the page's one bar), and no part of the page is a window-high box. What stays
 * fixed are the overlays a person opens (the drawers, their dim, the Challenge popover), which hold the keyboard while
 * they are open. This pins that, so a focused control can never again sit under something the page keeps on screen.
 */
const css = readFileSync(`${process.cwd()}/apps/ui/app/design/screens/15-classic.css`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Every innermost rule as [selector, declarations] (the bodies of @media blocks included). */
const rules: ReadonlyArray<readonly [string, string]> = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map((match) => [match[1]!.trim(), match[2]!] as const);

/** The overlays a person opens: fixed on purpose, and each holds focus while it is open. */
const OVERLAY = /\.(scrim|drawer|cl-popCatch|cl-pop|cl-popAt|cl-delScrim|cl-delDlg)\b/;

describe("nothing on the classic debate page covers a focused control", () => {
  it("reads the page's stylesheet", () => {
    expect(rules.length).toBeGreaterThan(50);
    expect(rules.some(([selector]) => selector.includes(".cl-vis"))).toBe(true);
  });

  it("pins nothing to the window but the overlays a person opens", () => {
    const pinned = rules.filter(([, body]) => /position\s*:\s*(sticky|fixed)/.test(body));
    expect(pinned.length).toBeGreaterThan(0);
    for (const [selector] of pinned) {
      for (const part of selector.split(",")) expect(part.trim(), "a pinned rule that is not an overlay").toMatch(OVERLAY);
    }
  });

  it("keeps the Visibility card, the head row and the view bar in the page's flow", () => {
    for (const [selector, body] of rules) {
      if (!/\.(cl-vis|cl-head|cl-bar|publicationControl)\b/.test(selector)) continue;
      expect(body, selector).not.toMatch(/position\s*:\s*(sticky|fixed)/);
      expect(body, selector).not.toMatch(/max-height\s*:/);
    }
  });

  it("makes no part of the page a window-high box that its content cannot grow out of", () => {
    for (const [selector, body] of rules) {
      if (OVERLAY.test(selector)) continue;
      expect(body, selector).not.toMatch(/(^|;)\s*height\s*:[^;]*(100dvh|100vh)/);
    }
  });
});
