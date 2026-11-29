/*
 * Keyboard audit round 2 (2026-11-12), the debate page's style rules. jsdom computes no style, so
 * this reads the rules themselves, as kbd-focus-rings does.
 *
 * The redesign (28 Nov 2026, build/app/screens/15-classic.js): app/globals.css is gone; the classic debate page is drawn
 * by the design kit (app/design/app.css) and its own sheet (app/design/screens/15-classic.css), with the app's glue in
 * app/design/base.css. Each guard is pinned where it now lives:
 *  - the scroll boxes that are Tab stops are the drawers' bodies (.cl-dBody) and the Challenge popover (.cl-pop);
 *  - the Tree no longer zooms (a static tree), so no zoom band can hide the focused card's controls;
 *  - nothing is pinned at the top of the page (the bar and the head scroll away); a page that sticks the bar has the
 *    window scroll a focused control clear of it;
 *  - the Challenge popover still opens below its anchor when there is no room above.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sheet = (name: string): string =>
  readFileSync(resolve(process.cwd(), "apps/ui/app/design", name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const app = sheet("app.css");
const base = sheet("base.css");
const classic = sheet("screens/15-classic.css");
const source = (path: string): string => readFileSync(resolve(process.cwd(), "apps/ui", path), "utf8");

function declarations(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const match = new RegExp(`(?:^|[},{])\\s*${escaped}\\s*(?:,[^{]*)?\\{([^}]*)\\}`, "m").exec(css);
  expect(match, `${selector} has a rule`).not.toBeNull();
  return match![1]!;
}

describe("the scroll boxes that became Tab stops show an inset ring", () => {
  it("the design's ring, in the focus colour", () => {
    expect(declarations(app, ":focus-visible")).toContain("outline:2px solid var(--pro)");
  });

  it.each([
    ["the drawers' bodies", ".cl-dBody", ["components/NodeDetailDrawer.tsx", "components/AnswerHonestyDrawer.tsx", "components/DebateWorkspaceDrawer.tsx", "components/InvestigationDrawer.tsx"]],
    ["the Challenge popover", ".pop.cl-pop", ["components/ChallengePopover.tsx"]]
  ] as const)("%s", (_what, scroller, files) => {
    expect(declarations(classic, `${scroller}:focus-visible`)).toContain("outline-offset:-2px");
    // Every character a pattern reads specially is escaped (backslash too), not only the dots of the class names.
    expect(classic).toMatch(new RegExp(`${scroller.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\.cl-popAt)?\\{[^}]*overflow-y:auto`));
    for (const file of files) expect(source(file), file).toMatch(/tabIndex=\{(?:0|-1)\}/);
  });
});

describe("DEB1-3: zooming the Tree out never hides the controls of the card that holds focus", () => {
  it("the Tree no longer zooms, and no rule hides a card's controls", () => {
    const canvas = source("components/DebateCanvas.tsx").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(canvas).not.toMatch(/zoom|CanvasViewport/i);
    expect(classic).not.toMatch(/data-zoom-band/);
    for (const [, selector, body] of classic.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
      if (!/\.cl-acts\b|\.cl-a\b/.test(selector!)) continue;
      expect(body, selector!.trim()).not.toMatch(/visibility:\s*hidden|display:\s*none/);
    }
  });
});

describe("DEB1-8: on a phone the pinned debate header never covers the control focus moves to", () => {
  it("nothing is pinned at the top of the classic page", () => {
    expect(source("components/TopBar.tsx")).not.toMatch(/\bstick\b/);
    expect(declarations(classic, ".cl-head")).not.toMatch(/position:\s*(?:sticky|fixed)/);
  });

  it("and where a page sticks the bar, the window scrolls a focused control clear of it", () => {
    expect(declarations(base, ".topbar.stick")).toContain("position:sticky;top:0");
    expect(declarations(base, "html:has(.topbar.stick)")).toBe("scroll-padding-block-start:72px");
    expect(declarations(app, ".topbar")).toMatch(/height:64px/);
  });
});

describe("DEB2-14: the Challenge popover can open below its anchor", () => {
  it("drops the upward shift when it is placed below", () => {
    expect(declarations(classic, ".pop.cl-pop.cl-popAt")).toContain("transform:translate(-50%,-100%)");
    expect(declarations(classic, '.pop.cl-popAt[data-placement="below"]')).toBe("transform:translate(-50%,0)");
    expect(source("components/ChallengePopover.tsx")).toContain('data-placement={place?.below ? "below" : "above"}');
  });
});
