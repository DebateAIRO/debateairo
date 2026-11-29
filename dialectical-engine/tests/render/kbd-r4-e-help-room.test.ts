import { describe, expect, it } from "vitest";
import { rulesFor, stylesheet } from "./kbd-r4-e-css.js";

/*
 * Keyboard audit round 4 (12 Nov 2026), fixer E.
 * E2: on the public debate page the Help button (bottom right) and the dig Undo note (bottom left) can both show.
 *     The Help room rule, html:has(.supportWidget[data-widget-state="collapsed"]) at 0,2,1, outranks the note's own
 *     html:has(...) rule at 0,1,1, so a control tabbed to at the window's foot was scrolled clear of the Help button only,
 *     and could stay under the taller note. Where both show, the window keeps the larger of the two rooms; the same on the
 *     map page, whose bottom stack holds the notes.
 * E7: round 3 hid the whole collapsed widget (display: none) in a short window while the cookie notice shows. A panel
 *     opened before the window became short (a phone turned on its side) then closed onto a button that could not take
 *     focus, and focus was lost. It must never be display: none there.
 *
 * The redesign (28 Nov 2026): the Help button's rules are the shell's (app/design/base.css, app/design/screens/
 * 18-public-help.css), the notes' and the map page's rooms the map's (app/design/screens/12-map.css: the notes' host is
 * .mp-sHost, the map page .m4DebPage). Removed by the redesign, so no longer pinned here: the short-window rule that let
 * the note's room count while round 3's fade hid the Help button (the shell no longer fades or hides the button in a short
 * window, so the rules for both together hold at every height), and that fade itself (E7's "fades out only while it does
 * not have focus").
 */
const base = stylesheet("design/base.css");
const help = stylesheet("design/screens/18-public-help.css");
const map = stylesheet("design/screens/12-map.css");
const decl = (css: string, selector: string, at?: string): string => {
  const found = rulesFor(css, selector, at);
  expect(found, `no rule for ${selector}`).toHaveLength(1);
  return found[0]!.body;
};

const HELP = 'html:has(.supportWidget[data-widget-state="collapsed"])';

describe("E2: the Help button's room and the Undo note's room together", () => {
  it("the Help room alone is the shell's", () => {
    expect(decl(base, HELP)).toMatch(/scroll-padding-block-end:\s*calc\(var\(--consent-bar-room,\s*0px\) \+ 90px\)/);
  });

  it("where both show, the window keeps the larger room (and the rule outranks both single rules)", () => {
    expect(decl(map, `${HELP}:has(.mp-sHost)`)).toMatch(
      /scroll-padding-block-end:\s*max\(calc\(var\(--consent-bar-room, 0px\) \+ 90px\),\s*var\(--v4-note-foot, 0px\)\)/
    );
  });

  it("on the map page, whose bottom stack holds the notes, the window keeps the largest of the rooms, the cookie bar's too", () => {
    expect(decl(map, `${HELP}:has(.m4DebPage)`)).toMatch(
      /scroll-padding-block-end:\s*max\(calc\(var\(--consent-bar-room, 0px\) \+ 90px\),\s*calc\(var\(--v4-stack-room, 0px\) \+ 8px\),\s*var\(--v4-note-foot, 0px\)\)/
    );
    expect(decl(map, `${HELP}:has(.appShell .consentBar):has(.m4DebPage)`)).toMatch(
      /scroll-padding-block-end:\s*max\(188px,\s*calc\(var\(--consent-bar-room, 0px\) \+ 90px\),\s*calc\(var\(--v4-stack-room, 0px\) \+ 8px\),\s*var\(--v4-note-foot, 0px\)\)/
    );
  });

  it("the note's room is computed where the notes' host is drawn", () => {
    expect(decl(map, "html:has(.mp-sHost)")).toMatch(
      /--v4-note-foot:\s*calc\(var\(--v4-undo-room, 72px\) \+ 32px \+ var\(--safe-b, 0px\)\)/
    );
  });
});

describe("E7: the Help button in a short window with the cookie notice", () => {
  it("is never display: none or visibility: hidden while closed, at any height (it could not take focus back from its own panel)", () => {
    for (const css of [base, help]) {
      for (const rule of rulesFor(css, '.supportWidget[data-widget-state="collapsed"]')) {
        expect(rule.body).not.toMatch(/display:\s*none|visibility:\s*hidden/);
      }
      for (const rule of rulesFor(css, '.appShell:has(> .consentBar) .supportWidget')) {
        expect(rule.body).not.toMatch(/display:\s*none|visibility:\s*hidden/);
      }
    }
  });
});
