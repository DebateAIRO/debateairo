/*
 * Keyboard audit 2026-11-12 on the map page's stylesheets (V4B-V1, V4B-V2, V4B-V3, V4C-12, CSS-1, CSS-2, CSS-5, CSS-8).
 * jsdom computes no style, so this reads the rules themselves (as kbd-focus-rings.test.ts does) and works the contrast out
 * from the design's tokens (app/design/tokens.css: light on :root, dark on :root[data-mode="chamber"]); how it looks is V's.
 *
 * The redesign (28 Nov 2026): the map draws the design's parts (build/app/screens/12-map.js), and the map's own rules are in
 * app/design/screens/12-map.css, keyed to the components' m4* hooks and the design's classes. Each guard below pins what the
 * map draws now. Removed by the redesign, so no longer pinned here:
 *   - the panel column's 72 px room for the pinned tour bar (V4B-V1): the tour bar is no longer pinned in the panel (it sits
 *     under the panel's crumbs on a computer and in the phone's bottom stack), and the panel column no longer scrolls;
 *   - the map scroller's 56 px stop clear of its right-edge fade (V4B-V3): the design draws no fade; the scroller keeps only
 *     the room the keyboard's ring needs (below);
 *   - the selected outline and the LOOKING ring the keyboard's ring had to differ from (V4B-V2): the selected card is the
 *     design's ink border (app.css .card.on), and a path being looked into has no ring (its state line and its dots);
 *   - the where-bar crumbs' inset ring (CSS-1): the crumbs no longer sit in list items that clip; they wrap, and nothing
 *     around them clips, so the design's ring shows whole (pinned below);
 *   - the report page's busy press buttons (V4C-10): the report page's own sheet, not the map's (the report group's).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string): string => readFileSync(resolve(import.meta.dirname, "../../apps/ui/app", file), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "");
const map = read("design/screens/12-map.css");
const ask = read("design/screens/10-ask.css");
const base = read("design/base.css");
const app = read("design/app.css");
const tokens = read("design/tokens.css");

/** The declarations of the (first) rule whose selector list holds `selector` exactly. */
function declarations(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|[},])\\s*${escaped}\\s*(?:,[^{]*)?\\{([^}]*)\\}`, "m").exec(css);
  expect(match, `${selector} has a rule`).not.toBeNull();
  return match![1]!;
}

/** A token's value in one block of tokens.css (`--name:#hex` inside the block that starts with the selector). */
function token(block: string, name: string): string {
  const at = tokens.indexOf(`${block}{`);
  expect(at, block).toBeGreaterThanOrEqual(0);
  const body = tokens.slice(at, tokens.indexOf("}", at));
  const found = new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`).exec(body);
  expect(found, `${block} --${name}`).not.toBeNull();
  return found![1]!;
}
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
/** The light theme and the dark one (the system's dark mode repeats the dark block's values). */
const THEMES = [":root", ":root[data-mode=\"chamber\"]"] as const;

describe("V4B-V1 / CSS-2 / V4C-12: a focused control is never scrolled under a fixed or pinned bar", () => {
  it("the map page's window keeps the bottom stack's and the phone where-bar's measured height free", () => {
    const rule = declarations(map, "html:has(.m4DebPage)");
    expect(rule).toContain("scroll-padding-block-start:calc(var(--v4-where-room, 0px) + 8px)");
    expect(rule).toContain("scroll-padding-block-end:max(calc(var(--v4-stack-room, 0px) + 8px),var(--v4-note-foot, 0px))");
    // The cookie bar's own room still wins while it shows (more specific, block-end only): never less than the 188 px
    // checked in a browser on 4 Nov, and the bar's measured height where that is more (a phone).
    expect(declarations(map, "html:has(.appShell .consentBar):has(.m4DebPage)"))
      .toBe("scroll-padding-block-end:max(188px,var(--consent-bar-room, 0px),calc(var(--v4-stack-room, 0px) + 8px),var(--v4-note-foot, 0px))");
  });

  it("the rooms are the parts' own measured heights, set where the parts are drawn", () => {
    const source = (file: string): string => readFileSync(resolve(import.meta.dirname, "../../apps/ui/components/v4", file), "utf8");
    expect(source("V4BottomStack.tsx")).toContain('"--v4-stack-room"');
    expect(source("V4MapPlace.tsx")).toContain('"--v4-where-room"');
    expect(source("V4DigUndo.tsx")).toContain('"--v4-undo-room"');
    // The hooks the rules key on are the ones the components draw.
    expect(source("V4DebateClient.tsx")).toContain("mp-stage m4DebPage");
    expect(source("V4DigUndo.tsx")).toContain('className={`mp-sHost m4UndoHost');
  });

  it("the report and public pages keep the site-wide dig note's height free at the window's foot", () => {
    expect(declarations(map, "html:has(.mp-sHost)"))
      .toContain("scroll-padding-block-end:max(var(--consent-bar-room, 0px),var(--v4-note-foot))");
  });

  it("the note's room is kept wherever another rule sets the window's foot (review, 12 Nov: that rule wins the cascade)", () => {
    // The note follows the person to a map that is still loading, or to the ask page, where a later or more specific
    // html rule decides the foot. Each of those reads the note's room, which the note's own rule publishes.
    expect(declarations(map, "html:has(.mp-sHost)")).toContain("--v4-note-foot:calc(var(--v4-undo-room, 72px) + 32px + var(--safe-b, 0px))");
    const footRules = (css: string): string[] => [...css.matchAll(/(?:^|\})\s*(html[^{]*)\{([^}]*scroll-padding-block-end[^}]*)\}/gmu)]
      .map((found) => found[1]!.trim());
    for (const [css, selector] of [
      ...footRules(map).map((selector) => [map, selector] as const),
      ...footRules(ask).map((selector) => [ask, selector] as const)
    ]) {
      expect(declarations(css, selector), selector).toMatch(/scroll-padding-block-end:max\([^;]*var\(--v4-note-foot(?:,\s*0px)?\)\)/u);
    }
    // Every html rule that sets the foot is one of those, the note's own, or the Help button's (base.css); the Help
    // button's own rule does not read the note's room, so the map's sheet adds the rules for both together (E2).
    expect([...footRules(map), ...footRules(ask)].sort()).toEqual([
      'html:has(.ap-start:not([data-aside])):not(:has(.appShell .consentBar))',
      "html:has(.appShell .consentBar):has(.m4DebPage)",
      "html:has(.m4DebPage)",
      "html:has(.mp-sHost)",
      'html:has(.supportWidget[data-widget-state="collapsed"]):has(.appShell .consentBar):has(.m4DebPage)',
      'html:has(.supportWidget[data-widget-state="collapsed"]):has(.m4DebPage)',
      'html:has(.supportWidget[data-widget-state="collapsed"]):has(.mp-sHost)'
    ]);
    expect(footRules(base)).toEqual(['html:has(.supportWidget[data-widget-state="collapsed"])']);
  });

  it("V4B-V3: the map scroller stops a card with room for the keyboard's whole ring (3 px, 2 px out)", () => {
    const scroller = declarations(map, ".mp-scroll");
    expect(scroller).toContain("overflow-x:auto");
    const room = Number(/scroll-padding-inline:(\d+)px/u.exec(scroller)?.[1]);
    expect(room).toBeGreaterThanOrEqual(3 + 2);
  });
});

describe("V4B-V2: the keyboard's ring on the map and the outline differs from the selected card", () => {
  it("a 3 px ink ring with a surface gap on the rows; the selected card is an ink border, not an outline", () => {
    const ring = declarations(map, ".m4MapCanvas [data-rove]:focus-visible");
    expect(map).toMatch(/\.m4MapCanvas \[data-rove\]:focus-visible,\.m4OutTree \[data-rove\]:focus-visible\{/u);
    expect(ring).toContain("outline:3px solid var(--ink)");
    expect(ring).toContain("outline-offset:2px");
    expect(ring).toContain("box-shadow:0 0 0 2px var(--surface)");
    const selected = declarations(app, ".card.on");
    expect(selected).toContain("border-color:var(--ink)");
    expect(selected).not.toMatch(/outline/u);
  });

  it("the ink ring is at least 3:1 against every surface it sits on, in both themes", () => {
    for (const theme of THEMES) {
      const ink = token(theme, "ink");
      for (const surface of ["bg", "surface", "raised", "con-bg", "pro-bg"]) {
        expect(contrast(ink, token(theme, surface)), `${theme} --ink on --${surface}`).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

describe("CSS-1 / CSS-5 / CSS-8", () => {
  it("CSS-1: nothing around the phone where-bar's crumbs clips, so their ring shows whole", () => {
    for (const selector of [".mp-where", ".mp-where ol", ".mp-whereLink", ".mp-crumb"]) {
      expect(declarations(map, selector), selector).not.toMatch(/overflow|clip/u);
    }
  });

  it("CSS-5: the notes' ring is the surface colour, at least 3:1 on their ink ground in both themes", () => {
    expect(declarations(app, ".toast")).toContain("background:var(--ink)");
    expect(declarations(map, ".mp-sToast :focus-visible")).toContain("outline-color:var(--surface)");
    for (const theme of THEMES) expect(contrast(token(theme, "surface"), token(theme, "ink")), theme).toBeGreaterThanOrEqual(3);
    // The design's blue ring it replaces is under 3:1 on the ink in both themes.
    expect(declarations(app, ":focus-visible")).toContain("outline:2px solid var(--pro)");
    for (const theme of THEMES) expect(contrast(token(theme, "pro"), token(theme, "ink")), theme).toBeLessThan(3);
  });

  it("CSS-8: the \"good time\" line's × and report button are in the order they are seen (no CSS order)", () => {
    for (const selector of [".mp-sGood > .mp-sGoodReport", ".mp-sGoodClose"]) {
      expect(declarations(map, selector), selector).not.toMatch(/(^|[;\s])order:/u);
    }
    // The report button takes the next row (its grid column only), after the × on the first: the order it is read in.
    expect(declarations(map, ".mp-sGood > .mp-sGoodReport")).toContain("grid-column:2 / -1");
    const stack = readFileSync(resolve(import.meta.dirname, "../../apps/ui/components/v4/V4BottomStack.tsx"), "utf8");
    expect(stack.indexOf("m4StackGoodClose")).toBeGreaterThan(0);
    expect(stack.indexOf("m4StackGoodClose")).toBeLessThan(stack.indexOf("m4StackGoodReport"));
  });
});

describe("the strip \"Write my report\" opens under the head's report button", () => {
  /** The body of the first `@media (<query>)` block that holds `selector`. */
  function mediaBlock(css: string, query: string, selector: string): string {
    let from = 0;
    for (;;) {
      const at = css.indexOf(`@media (${query}){`, from);
      expect(at, `@media (${query}) holding ${selector}`).toBeGreaterThanOrEqual(0);
      let depth = 0, end = at;
      for (let i = css.indexOf("{", at); i < css.length; i += 1) {
        if (css[i] === "{") depth += 1;
        if (css[i] === "}" && --depth === 0) { end = i; break; }
      }
      const body = css.slice(css.indexOf("{", at) + 1, end);
      if (body.includes(selector)) return body;
      from = end;
    }
  }

  // The head (V4DebateHead) is the same at both addresses of a debate; its rules are the public page's sheet.
  const head = read("design/screens/18-public-help.css");

  it("on a computer it hangs under the button, out of the head, so the head keeps its height and nothing under it moves", () => {
    const desk = mediaBlock(head, "min-width:760px", ".m4RepStrip-top");
    expect(declarations(desk, ".v4HeadReport .m4RepStrip-top")).toMatch(/position:absolute;top:calc\(100% \+ 8px\);left:0;z-index:6/u);
    expect(declarations(head, ".v4HeadReport")).toContain("position:relative");
    // No rule of the old head row places it any more.
    expect(map).not.toMatch(/m4RepStrip-top\s*\{[^}]*position:absolute/u);
  });

  it("on a phone it stays in the head's flow, never wider than the head", () => {
    // The rule that takes it out of the flow is for a computer only.
    expect(head.replace(mediaBlock(head, "min-width:760px", ".m4RepStrip-top"), "")).not.toMatch(/m4RepStrip-top\s*\{[^}]*position:absolute/u);
    expect(declarations(head, ".v4HeadReport")).toContain("min-width:0");
    expect(declarations(map, ".mp-strip")).toContain("max-width:100%");
  });
});
