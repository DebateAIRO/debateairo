import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * V4 review map-f13 and the wave-2 review (4 Nov): long words were cut off at the edge of map cards, and every line and
 * side mark of the map was placed from the left, so a right-to-left page (Arabic, Hebrew) drew a broken map; then the
 * wave-2 layout rules (the panel column's scroll room, the phone's stack, a press on its way).
 *
 * The redesign (28 Nov 2026): the map draws the design's parts (build/app/screens/12-map.js), styled by
 * app/design/screens/12-map.css and the shared app/design sheets; the old app/v4/*.css sheets these guards read are retired.
 * Each guard below reads the design rule that now carries it. Gone with the old look, so no longer pinned here:
 *   - the old tree's trunk, branches and stubs placed from the start side, its column floors and caps, its subgrid and the
 *     laptop's folded columns (v4-map.css, v4-map-looks.css): the design draws its own tree (.mp-tree, .mp-br, .mp-leaf);
 *     note that the design places the tree's hairlines by `left`, with no right-to-left counterpart (the map group's);
 *   - "places nothing by left or right" over whole sheets: the design's sheets place by left and right and turn the parts
 *     that need it under [dir="rtl"]; the parts that do are pinned below;
 *   - the fold arrows drawn as CSS text: the design draws every chevron as an icon (pinned below: no CSS arrow is left);
 *   - ACCESS-7's 10 px ringed knot (v4-debate.css): the design's steps tell the current one by its weight and its ink
 *     (pinned below);
 *   - W2L-5 (a phone's panel kept the greyed button's reason for screen readers only while the bar showed it): the design's
 *     sheet carries no such rule; the map group's to settle;
 *   - P4's own wait cursor on the map's report button and strip (v4-report-map.css): they take the design's switched-off
 *     look (base.css, pinned below); the report page's V4C-10 rule is in 22-report.css (tests/render/v4-report-versions.test.tsx).
 */
const DESIGN = resolve(import.meta.dirname, "../../apps/ui/app/design");
const read = (file: string): string => readFileSync(resolve(DESIGN, file), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
const map = read("screens/12-map.css");
const app = read("app.css");
const base = read("base.css");

/** Every stylesheet of the app (app/design and its screens). */
const SHEETS = [
  ...readdirSync(DESIGN).filter((name) => name.endsWith(".css")),
  ...readdirSync(resolve(DESIGN, "screens")).filter((name) => name.endsWith(".css")).map((name) => `screens/${name}`)
];

/** The declarations of the first rule whose selector list is exactly `selector`. */
function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const found = new RegExp(`(?:^|[}\\n])[ \\t]*${escaped}\\{([^}]*)\\}`, "u").exec(css);
  expect(found, selector).not.toBeNull();
  return found![1]!;
}

describe("the map follows the reading direction (map-f13)", () => {
  it("turns its one-sided marks on a right-to-left page: chevrons, the Undo line, the quoted words' side line", () => {
    for (const selector of ['[dir="rtl"] .mp-pCrumbs svg', '[dir="rtl"] .mp-pRow > svg', '[dir="rtl"] .mp-pSelf svg']) {
      expect(rule(map, selector), selector).toBe("transform:scaleX(-1)");
    }
    expect(rule(map, '[dir="rtl"] .mp-undo > .mp-sLine')).toBe("transform-origin:right center");
    expect(rule(map, '[dir="rtl"] .mp-sQuote')).toContain("border-right:1px solid var(--line-strong)");
    // The panel's lists and quotes hang from the start side by logical properties.
    expect(rule(map, ".mp-pQuotes > li")).toBe("padding-inline-start:12px;border-inline-start:2px solid var(--line-strong)");
    expect(rule(map, ".mp-pList")).toContain("padding-inline-start:18px");
  });

  it("draws no arrow as CSS text anywhere (a screen reader would read it): every chevron is an icon", () => {
    for (const sheet of SHEETS) {
      const arrows = [...read(sheet).matchAll(/content:\s*"([▸◂▾›‹→←])"(?!\s*\/\s*"")/gu)].map((match) => match[0]);
      expect({ sheet, arrows }).toEqual({ sheet, arrows: [] });
    }
  });

  it("wraps a long word inside the map's notes and the panel's parts, in place of cutting it at the edge", () => {
    expect(rule(map, ".mp-sToast .row > .mp-sToastText")).toContain("overflow-wrap:anywhere");
    for (const selector of [".mp-pSug", ".mp-pSrc", ".mp-pMeta", ".mp-pRewrite", ".mp-sWhy"]) {
      expect(rule(map, selector), selector).toContain("overflow-wrap:anywhere");
    }
  });
});

describe("the wave-2 review's layout rules (4 Nov), in the design's sheets", () => {
  it("ACCESS-7: the current step is told apart from a done one by more than colour (its weight; on a phone, its name)", () => {
    expect(rule(app, ".steps li.on")).toContain("font-weight:600");
    expect(app).toMatch(/\.steps li:not\(\.on\) \.stepT\{display:none\}/u);
  });

  it("ACCESS-2: a control the keyboard reaches in the panel column scrolls clear of the pinned dig block and the docked tray", () => {
    expect(rule(map, ":is(.m4DebLayout-desktop,.m4DebLayout-laptop,.m4DebLayout-mid) .m4DebPanelCol"))
      .toBe("scroll-padding-block-end:calc(var(--v4-pin-room,0px) + var(--v4-dock-room,0px) + 8px)");
  });

  it("the wave-2 checks: focus inside the pinned dig block or the docked tray uses no scroll padding (they are in view), before the cookie-bar rule", () => {
    const inside = ":is(.m4DebLayout-desktop,.m4DebLayout-laptop,.m4DebLayout-mid) .m4DebPanelCol:has(.mp-pFoot :focus,> .mp-pTray :focus)";
    expect(rule(map, inside)).toBe("scroll-padding-block-end:0");
    expect(map.indexOf(inside)).toBeLessThan(map.indexOf(".appShell:has(.consentBar) :is(.m4DebLayout-desktop,.m4DebLayout-laptop,.m4DebLayout-mid) .m4DebPanelCol"));
  });

  it("the second browser check (WCAG 2.4.11): while the cookie bar shows on a map page, the panel column keeps room at its end", () => {
    expect(rule(map, ".appShell:has(.consentBar) :is(.m4DebLayout-desktop,.m4DebLayout-laptop,.m4DebLayout-mid) .m4DebPanelCol"))
      .toBe("padding-bottom:calc(180px + var(--v4-stack-room,0px));scroll-padding-block-end:188px");
  });

  it("the wave-2 checks (P4): a report press on its way looks switched off while it keeps its focus (never natively disabled)", () => {
    // The map's report button and strip carry aria-disabled with aria-busy (useMapReport, V4ReportStrip): the design's
    // switched-off look, which keeps the element in the page's focus order.
    const greyed = [...base.matchAll(/(?:^|\})\s*([^{}]*)\{([^}]*)\}/gmu)]
      .find((found) => found[1]!.split(",").map((selector) => selector.trim()).includes('.btn[aria-disabled="true"]'));
    expect(greyed, '.btn[aria-disabled="true"] has a rule').toBeDefined();
    expect(Number(/opacity:([\d.]+)/u.exec(greyed![2]!)?.[1])).toBeLessThan(1);
    const source = (file: string): string => readFileSync(resolve(import.meta.dirname, "../../apps/ui/components/v4", file), "utf8");
    for (const file of ["useMapReport.tsx", "V4ReportStrip.tsx"]) {
      expect(source(file), file).toMatch(/aria-busy=/u);
      expect(source(file), file).not.toMatch(/(?<![-\w])disabled=\{(?:start|props)\.busy/u);
    }
  });

  it("ACCESS-1: the phone's stack grows while the report's strip is open in it, so its lines show before Write it", () => {
    expect(rule(map, ".mp-sStackPhone:has(.m4RepStrip-bottom)")).toBe("max-height:85vh;max-height:85dvh");
  });

  it("the browser check: the report strip in the debate's head moves none of the head's other items, and nothing reorders them", () => {
    // The strip hangs under its button out of the head's flow on a computer (18-public-help.css .v4HeadReport), so no rule of the head
    // row has to realign it any more.
    expect(map).not.toMatch(/\.mp-head\.mp-headStrip/u);
    // The wave-2 checks (WCAG 2.4.3): the keyboard meets the strip where it is seen, never moved by `order`.
    expect(map).not.toMatch(/(?:mp-head|mp-strip|m4RepStrip)[^{]*\{[^}]*\border\s*:/u);
    const head = read("screens/18-public-help.css");
    expect(head).not.toMatch(/(?:v4HeadReport|m4RepStrip)[^{]*\{[^}]*\border\s*:/u);
  });
});
