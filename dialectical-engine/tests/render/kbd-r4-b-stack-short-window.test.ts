/*
 * Keyboard audit round 4 (2026-11-12), B5: the phone's bottom stack in a short window (320 x 256 = 400% zoom; a phone on
 * its side, about 667 x 375). A quarter of the window (64 / 94 px) was less than the pinned bar alone (64 px), so the notes
 * above it (Undo, the ready note, the Good time line, "Your picks") shrank to nothing and the tour's bar pushed the pinned
 * bar below the window. Now the stack may grow to its content up to 192 px (plus the safe area) or three quarters of the
 * window, whichever is less, and always leaves 64 px of page under the pinned where-bar (round 4 review); never below the
 * old quarter; the notes keep room for one control; and the stack itself scrolls
 * if it still must, so nothing focused in it is pushed out of the window. jsdom does no layout: this reads the rules, and
 * a painted browser is measured as the report says.
 * The redesign (28 Nov 2026): the stack is the design's phone bar (12-map.js MapPhone), and its rules moved from the retired
 * app/v4/v4-undo.css to app/design/screens/12-map.css (.mp-sStackPhone, .mp-sStackTop), as one rule that holds the floor and
 * the cap together. The bar now sits in the page at its end (sticky) rather than over it; the cap counts 192 px without the
 * safe area.
 * The box "Keep this dig private" over the bar (the author's map of a public debate) does not fit that cap once ticked, so
 * while the box shows a later rule drops the 192 px term and keeps the window's other promises.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const map = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");

function body(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const found = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, "mu").exec(map);
  expect(found, `${selector} has a rule`).not.toBeNull();
  return found![1]!;
}

describe("B5: the phone's stack in a short window", () => {
  it("never goes under a quarter of the screen, and may grow to 192 px (or 75% of a shorter window); then it scrolls", () => {
    const room = body(".mp-sStackPhone");
    expect(room).toContain("max-height:max(25vh,min(75vh,192px,calc(100vh - var(--v4-where-room, 0px) - 64px)))");
    expect(room).toContain("max-height:max(25dvh,min(75dvh,192px,calc(100dvh - var(--v4-where-room, 0px) - 64px)))");
    expect(room).toContain("overflow-y:auto");
  });

  it("the notes above the bar keep room for one control (44 px and its 8 px margin)", () => {
    expect(body(".mp-sStackPhone > .mp-sStackTop:not(:empty)")).toContain("min-height:56px");
  });

  it("the numbers: the page always keeps 64 px under the pinned where-bar; at 375 px and more the cap holds the tour's bar, the pinned bar and one note", () => {
    // The phone's pinned where-bar is about 77 px (12 padding + 32 crumbs + 4 gap + 28 row + 1 border).
    const where = 77;
    const cap = (height: number): number =>
      Math.max(height * 0.25, Math.min(height * 0.75, 192, height - where - 64));
    const needed = 60 + 64 + 56;
    // Round 4 review: at 320 x 256 a 192 px stack under a 77 px where-bar left no page at all. The stack now leaves 64 px
    // of page (it scrolls inside for the rest), and never goes below the old quarter.
    expect(256 - where - cap(256)).toBeGreaterThanOrEqual(64);
    expect(cap(256)).toBeGreaterThan(256 * 0.25);
    expect(cap(375)).toBeGreaterThanOrEqual(needed);
    expect(375 - where - cap(375)).toBeGreaterThanOrEqual(64);
    expect(cap(667)).toBeGreaterThanOrEqual(needed);
    // A tall window keeps its quarter (900 px: 225 px).
    expect(cap(900)).toBe(225);
  });

  it("the report strip's 85% and the cookie bar's static stack still win (more specific)", () => {
    expect(map).toMatch(/\.mp-sStackPhone:has\(\.m4RepStrip-bottom\)\{max-height:85vh;max-height:85dvh\}/u);
    expect(map).toMatch(/\.appShell:has\(\.consentBar\) \.mp-sStackPhone\{position:static;max-height:none\}/u);
  });

  it("with the box \"Keep this dig private\" over the bar, the stack grows to what it holds, so Start shows whole; the window's promises stay", () => {
    // The author's map of a public debate, a point picked: "Your picks" (56 px), the box (52 px; 117 px ticked, with its
    // three-line explanation), the bar with Map and Start (66 px) and the 1 px line on top. Measured in a browser at 375 x 812,
    // 375 x 667 and 320 x 568: 175 px unticked, 240 px ticked. Under 192 px or a quarter of the window Start was cut.
    const keep = body(".mp-sStackPhone:has(.mp-sKeep)");
    expect(keep).toBe(
      "max-height:max(25vh,min(75vh,calc(100vh - var(--v4-where-room, 0px) - 64px)));"
      + "max-height:max(25dvh,min(75dvh,calc(100dvh - var(--v4-where-room, 0px) - 64px)))"
    );
    // The stack without the box keeps its cap (pinned above), and the report strip's 85% still wins when both show: the
    // same weight, written later.
    expect(map.indexOf(".mp-sStackPhone:has(.mp-sKeep){")).toBeGreaterThan(map.indexOf(".mp-sStackPhone{"));
    expect(map.indexOf(".mp-sStackPhone:has(.mp-sKeep){")).toBeLessThan(map.indexOf(".mp-sStackPhone:has(.m4RepStrip-bottom){"));
    // While the cookie bar shows, the stack sits in the page with no cap at all (a heavier selector).
    expect(map).toMatch(/\.appShell:has\(\.consentBar\) \.mp-sStackPhone\{position:static;max-height:none\}/u);

    const where = 77;
    const ticked = 240;
    const withBox = (height: number, whereBar: number): number =>
      Math.max(height * 0.25, Math.min(height * 0.75, height - whereBar - 64));
    for (const height of [812, 667, 568]) {
      for (const whereBar of [0, where]) {
        expect(withBox(height, whereBar), `${height} px, where-bar ${whereBar} px`).toBeGreaterThanOrEqual(ticked);
        // The page still keeps 64 px under the pinned where-bar, and the stack never passes three quarters of the window.
        expect(height - whereBar - withBox(height, whereBar)).toBeGreaterThanOrEqual(64);
        expect(withBox(height, whereBar)).toBeLessThanOrEqual(height * 0.75);
      }
    }
  });

  it("adds no --v4-undo-* custom property", () => {
    expect(map).not.toMatch(/--v4-undo-[\w-]+:/u);
  });
});
