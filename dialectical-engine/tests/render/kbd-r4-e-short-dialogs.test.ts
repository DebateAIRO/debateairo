import { describe, expect, it } from "vitest";
import { rulesFor, stylesheet } from "./kbd-r4-e-css.js";

/*
 * Keyboard audit round 4 (E4, 12 Nov 2026): in a 320 x 256 window (400% zoom) the cookie storage card and the legal
 * document modal are 92vh tall with a fixed head and foot, and only the middle may shrink: the storage card's list (a
 * Tab stop) got about 0px, and the Privacy modal's text got about 0px with its "Close" foot cut off. Now the middle
 * keeps a height, and in a short window the dim behind the dialog scrolls instead: Tab brings the head, the list or the
 * text, and the foot into view. In a window they already fit, nothing changes (the dim has nothing to scroll).
 * Since the redesign (build/app/screens/70-consent.js) both dialogs sit in the shared `.scrim`; the app's rules for a
 * real window live at the end of the consent stylesheet.
 */
const css = stylesheet("design/screens/70-consent.css");

/** The body of the LAST rule for this selector (the one that wins the cascade), inside an at-rule containing `at`. */
const one = (selector: string, at?: string): string => {
  const found = rulesFor(css, selector, at);
  expect(found.length, `no rule for ${selector}${at ? ` in ${at}` : ""}`).toBeGreaterThan(0);
  return found.at(-1)!.body;
};
/** Every rule's body for this selector, joined (for a property only one of them sets). */
const all = (selector: string): string => rulesFor(css, selector).map((rule) => rule.body).join(";");

describe("the consent dialogs in a short window", () => {
  it("the dim behind either dialog is fixed to the window and scrolls when the dialog is taller than it", () => {
    const dim = one(".scrim.cc-in");
    expect(dim).toMatch(/position:\s*fixed/);
    expect(dim).toMatch(/overflow-y:\s*auto/);
    // `safe center`: a dialog taller than the window starts at its top, so its head can be reached.
    expect(dim).toMatch(/place-items:\s*safe center/);
  });

  it("the storage card's list keeps a height", () => {
    expect(one(".cc-list")).toMatch(/height:\s*min\(400px,\s*max\(180px,\s*calc\(100dvh - 340px\)\)\)/);
    expect(one(".cc-list", "max-width:759px")).toMatch(/height:\s*min\(330px,\s*max\(160px,\s*calc\(100dvh - 320px\)\)\)/);
  });

  it("the legal document modal's text keeps a height (its read-to-the-end check still measures the text)", () => {
    expect(one(".lm-body")).toMatch(/height:\s*min\(400px,\s*max\(180px,\s*calc\(100dvh - 380px\)\)\)/);
    expect(one(".lm-body", "max-width:759px")).toMatch(/height:\s*min\(244px,\s*max\(160px,\s*calc\(100dvh - 440px\)\)\)/);
    expect(all(".lm-body")).toMatch(/overflow-y:\s*auto/);
  });
});
