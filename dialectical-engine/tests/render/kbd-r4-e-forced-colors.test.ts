import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { cssRules, stylesheet } from "./kbd-r4-e-css.js";

/*
 * Keyboard audit round 4 (E6, 12 Nov 2026): fields and buttons that showed focus only with `outline: none` plus a border
 * colour and a box-shadow lost it in forced colours: Windows High Contrast drops the shadow and paints every border the
 * same. The redesign (build/app/app.css) draws every control's focus as an outline (`:focus-visible`, and the fields'
 * own ring), which forced colours keep, painted in a system colour. So:
 *  - no design rule draws a control's focus with a shadow alone;
 *  - every rule under app/ that takes the outline away is not a control's only focus mark: a region or heading focus is
 *    moved to, or a part ringed elsewhere (on :focus-visible, or on a drawn part);
 *  - the old V4 stylesheets (app/v4/*.css), which could take the ring away from live markup, are gone from the tree.
 */
const APP = resolve(import.meta.dirname, "../../apps/ui/app");
const DESIGN = ["design/tokens.css", "design/app.css", "design/base.css", "design/shell.css",
  ...readdirSync(resolve(APP, "design/screens")).filter((name) => name.endsWith(".css")).map((name) => `design/screens/${name}`)];
const TAKES_OUTLINE = /(?:^|;)\s*outline\s*:\s*(?:none|0)\b/;

describe("a focus mark that survives forced colours", () => {
  it("the design draws focus as an outline: the default ring and the fields' own", () => {
    const app = stylesheet("design/app.css");
    const ring = cssRules(app).find((rule) => rule.at.length === 0 && rule.selectors.includes(":focus-visible"))!;
    expect(ring.body).toMatch(/outline:\s*2px solid var\(--pro\)/);
    const field = cssRules(app).find((rule) => rule.at.length === 0 && rule.selectors.includes(".input:focus-visible") && /outline:/.test(rule.body))!;
    expect(field.body).toMatch(/outline:\s*2px solid var\(--pro\)/);
    expect(field.selectors).toEqual([".input:focus-visible", ".select:focus-visible", ".textarea:focus-visible"]);
  });

  it("no design rule swaps a control's outline for a shadow (the pattern forced colours erase)", () => {
    // A shadow under the pointer or on focus (a card lifting) is fine: the default ring still draws. What forced colours
    // erase is a rule that takes the outline away and leaves a shadow as the only mark.
    const swapped = DESIGN.flatMap((file) => cssRules(stylesheet(file))
      .filter((rule) => TAKES_OUTLINE.test(rule.body) && /box-shadow\s*:/.test(rule.body))
      .map((rule) => `${file}: ${rule.selectors.join(",")}`));
    expect(swapped).toEqual([]);
  });

  it("every design rule that takes the outline away is not a control's only focus mark", () => {
    // Not controls (the whole page, a region focus is moved to, headings focus is moved to), or a ring elsewhere.
    const known = new Set([
      // the main area and the skip link's mark (app/design/base.css)
      ".appMain:focus", "#page-content:focus:not([data-focus-parked])",
      // the ask page's columns and its drawer, regions focus is parked on; its suggestion keeps the ring for the keyboard
      ".ak-in:focus", ".ap-wrap:focus", ".ap-drawer:focus", ".ap-suggest:focus:not(:focus-visible)",
      // the map panel's headings focus is moved to (the keyboard still sees the ring)
      // (the sweep splits the selector list at its commas, :is() too)
      ".mp-panel :is(h2", 'h3)[tabindex="-1"]:focus:not(:focus-visible)',
      // the classic page's head, its delete dialog and its security step, regions focus is moved to
      ".cl-head:focus", ".cl-delDlg:focus", ".cl-step .authSecurityConfirmation:focus",
      // a public path's heading button: its ring is drawn round the whole card (.pd-pathH:focus-visible::after)
      ".pd-pathH:focus-visible",
      // an answer teaser's button: its ring is drawn round the whole paragraph (.m4Tz:has(button.m4TzHead:focus-visible))
      "button.m4TzHead:focus-visible",
      // a point teaser's ring (V 2026-12-13): its ring is drawn round the whole point (.m4Tz:has(> .m4TzHead > .m4TzGo:focus-visible))
      ".m4TzGo:focus-visible",
      // a path card's fold line (V 2026-12-14): its ring is drawn round its words (.m4LineToggle:focus-visible .m4LineTab)
      // (split at the comma in :is(), as above)
      ":is(.card.mp-cb", ".m4PathCardHost) > .m4LineToggle:focus-visible",
      // the report's status line and cover, regions focus is moved to
      ".rp-status:focus", ".rp-cov:focus",
      // a gate dialog's heading
      ".gt-dlg .h-sec:focus",
      // the sign-in pages' alert and the parts focus is moved to (the keyboard still sees the ring)
      '.au-flow .note.bad[tabindex="-1"]:focus:not([data-focus-parked])', '.au-flow [tabindex="-1"]:focus:not(:focus-visible)',
      // what a stopped report's dialog says, a region focus is moved to
      ".pdT-words:focus",
      // the staff ask line: ringed on :focus-visible
      ".sf-askLine:focus",
      // the help widget's message field: ringed on its rounded line round it and Send (.sw-send:focus-within)
      ".sw-input:focus-visible"
    ]);
    const unknown = DESIGN.flatMap((file) => cssRules(stylesheet(file))
      .filter((rule) => TAKES_OUTLINE.test(rule.body))
      .flatMap((rule) => rule.selectors.filter((selector) => !known.has(selector)).map((selector) => `${file}: ${selector}`)));
    expect(unknown).toEqual([]);
    // The ones ringed elsewhere are: on :focus-visible, or on the drawn part.
    const all = DESIGN.map((file) => stylesheet(file)).join("\n");
    expect(all).toMatch(/\.sf-askLine:focus-visible\{outline:2px solid var\(--pro\)/);
    expect(all).toMatch(/\.pd-pathH:focus-visible::after\{outline:2px solid var\(--pro\)/);
    expect(all).toMatch(/\.m4Tz:has\(button\.m4TzHead:focus-visible\)\{outline:2px solid var\(--pro\)/);
    expect(all).toMatch(/\.m4Tz:has\(> \.m4TzHead > \.m4TzGo:focus-visible\)\{outline:2px solid var\(--pro\)/);
    expect(all).toMatch(/\.m4LineToggle:focus-visible \.m4LineTab\{outline:2px solid var\(--pro\)/);
    expect(all).toMatch(/:is\(\.m4MapCanvas,\.m4OutTree\) \.m4LineToggle:focus-visible \.m4LineTab\{outline:3px solid var\(--ink\)/);
    expect(all).toMatch(/\.sw-send:focus-within\{[^}]*outline:2px solid var\(--pro\)/);
  });

  it("the old V4 stylesheets are gone, so none of their rules can take the ring away from live markup", () => {
    // app/v4/*.css: the V4 pages' stylesheets from before the redesign, retired on 28 Nov 2026 (the V4 pages draw the
    // design's parts, styled by app/design alone). A sheet that came back there would sit outside the checks above. The
    // V4 pages moved to app/debates on 6 Dec 2026, so that is the folder a sheet would come back to.
    expect(readdirSync(resolve(APP, "debates"), { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".css"))).toEqual([]);
  });
});
