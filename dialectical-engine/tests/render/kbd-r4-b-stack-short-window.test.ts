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
 * while the box shows a later rule drops the 192 px term and keeps the window's other promises, and the notes above the bar
 * keep their old budget (the usual cap less the bar), so the notes add nothing to the taller stack.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sheet = (file: string): string =>
  readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design", file), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
const map = sheet("screens/12-map.css");
const app = sheet("app.css");

function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const found = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, "mu").exec(css);
  expect(found, `${selector} has a rule`).not.toBeNull();
  return found![1]!;
}

function body(selector: string): string {
  return rule(map, selector);
}

/** A rule's `max-height` written with dvh (the one a current phone uses; the vh line before it is the fallback). */
function dvhLine(declarations: string): string {
  const found = /max-height:([^;]*dvh[^;]*)/u.exec(declarations);
  expect(found, "a max-height in dvh").not.toBeNull();
  return found![1]!;
}

/** Works out a max-height written with max(), min(), calc(), px, dvh and the where-bar's room, for one window. */
function evaluate(expression: string, height: number, whereBar: number): number {
  const plain = expression
    .replaceAll("var(--v4-where-room, 0px)", String(whereBar))
    .replace(/([\d.]+)dvh/gu, (_whole, n: string) => String((Number(n) * height) / 100))
    .replace(/([\d.]+)px/gu, "$1")
    .replaceAll("calc(", "(")
    .replaceAll("max(", "Math.max(")
    .replaceAll("min(", "Math.min(");
  expect(plain, expression).toMatch(/^(?:Math\.max|Math\.min|[\d\s.+\-*/(),])*$/u);
  return Number(new Function(`return ${plain};`)());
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

  describe("the box \"Keep this dig private\" over the bar (the author's map of a public debate)", () => {
    const stackBox = ".mp-sStackPhone:has(.mp-sKeep)";
    const topBox = ".mp-sStackPhone:has(.mp-sKeep):not(:has(.m4RepStrip-bottom,.m4OneCompany)) > .mp-sStackTop";
    const cookieTop = ".appShell:has(.consentBar) .mp-sStackPhone > .mp-sStackTop";

    it("lets the stack grow by what the box needs, and keeps the notes above the bar on their old budget", () => {
      expect(body(stackBox)).toBe(
        "max-height:max(25vh,min(75vh,calc(100vh - var(--v4-where-room, 0px) - 64px)));"
        + "max-height:max(25dvh,min(75dvh,calc(100dvh - var(--v4-where-room, 0px) - 64px)))"
      );
      expect(body(topBox)).toBe(
        "max-height:calc(max(25vh,min(75vh,192px,calc(100vh - var(--v4-where-room, 0px) - 64px))) - 67px);"
        + "max-height:calc(max(25dvh,min(75dvh,192px,calc(100dvh - var(--v4-where-room, 0px) - 64px))) - 67px)"
      );
      // The stack without the box keeps its cap (pinned above). The report strip's 85% still wins over the box's rule (the
      // same weight, written later), and the strip, which sits in the top part, is never held to the notes' budget.
      expect(map.indexOf(`${stackBox}{`)).toBeGreaterThan(map.indexOf(".mp-sStackPhone{"));
      expect(map.indexOf(`${stackBox}{`)).toBeLessThan(map.indexOf(".mp-sStackPhone:has(.m4RepStrip-bottom){"));
      // While the cookie bar shows, the stack and its top part sit in the page with no cap at all: heavier or later selectors.
      expect(map).toMatch(/\.appShell:has\(\.consentBar\) \.mp-sStackPhone\{position:static;max-height:none\}/u);
      expect(body(cookieTop)).toBe("max-height:none");
      expect(map.indexOf(`${cookieTop}{`)).toBeGreaterThan(map.indexOf(`${topBox}{`));
    });

    it("the 67 px the notes' budget leaves for the bar is the bar's padding, its buttons' height and the stack's line", () => {
      const pad = /padding:(\d+)px var\(--gut\) (\d+)px/u.exec(body(".mp-sBar"));
      expect(pad, ".mp-sBar padding").not.toBeNull();
      const button = /(?:^|;)height:(\d+)px/u.exec(rule(app, ".btn"));
      expect(button, ".btn height").not.toBeNull();
      const line = /border-top:(\d+)px solid/u.exec(body(".mp-sStackPhone"));
      expect(line, ".mp-sStackPhone border-top").not.toBeNull();
      const bar = Number(pad![1]) + Number(button![1]) + Number(pad![2]) + Number(line![1]);
      expect(body(topBox)).toContain(` - ${bar}px)`);
    });

    it("the numbers, from the rules: Start shows whole at 375 x 812, 375 x 667 and 320 x 568, the notes add nothing to the taller stack, and the window's promises stay", () => {
      const at = (selector: string, height: number, whereBar: number): number => evaluate(dvhLine(body(selector)), height, whereBar);
      const capOf = (height: number, whereBar: number): number => at(".mp-sStackPhone", height, whereBar);
      const boxCap = (height: number, whereBar: number): number => at(stackBox, height, whereBar);
      const notesBudget = (height: number, whereBar: number): number => at(topBox, height, whereBar);
      // The parts' heights from their rules: the notes' floor, the bar, and the box (its padding, its 44 px row, the 4 px
      // gap and the explanation's lines at the small text's line height).
      const notesFloor = Number(/min-height:(\d+)px/u.exec(body(".mp-sStackPhone > .mp-sStackTop:not(:empty)"))![1]);
      const bar = capOf(812, 0) - notesBudget(812, 0);
      const keepPad = Number(/padding:(\d+)px/u.exec(body(".mp-sKeep"))![1]);
      const keepRow = Number(/min-height:(\d+)px/u.exec(body(".mp-sKeep label"))![1]);
      const gap = Number(/gap:(\d+)px/u.exec(rule(app, ".stack.g4"))![1]);
      const small = rule(app, ".sm");
      const lineHeight = 16 * Number(/font-size:([\d.]+)rem/u.exec(small)![1]) * Number(/line-height:([\d.]+)/u.exec(small)![1]);
      // How many lines the explanation takes is layout, which jsdom does not do: three at all three sizes in a browser.
      const box = (lines: number): number => keepPad + keepRow + gap + lines * lineHeight;
      const where = 77;
      for (const height of [812, 667, 568]) {
        for (const whereBar of [0, where]) {
          const name = `${height} px, where-bar ${whereBar} px`;
          // "Your picks" alone, the box ticked, the bar: about 240 px, and it fits.
          expect(boxCap(height, whereBar), name).toBeGreaterThanOrEqual(notesFloor + box(3) + bar);
          // With more notes than their budget (Good time, Undo), they scroll inside the top part, the box and the bar
          // still fit whole: the notes, the box and the bar together stay within the usual cap plus the box. The tour's
          // bar and the reason line are not counted here.
          expect(notesBudget(height, whereBar) + box(3) + bar, name).toBeLessThanOrEqual(boxCap(height, whereBar));
          expect(notesBudget(height, whereBar) + bar, name).toBeCloseTo(capOf(height, whereBar), 5);
          expect(notesBudget(height, whereBar), name).toBeGreaterThanOrEqual(notesFloor);
          // The page keeps 64 px under the pinned where-bar, and the stack never passes three quarters of the window.
          expect(height - whereBar - boxCap(height, whereBar), name).toBeGreaterThanOrEqual(64);
          expect(boxCap(height, whereBar), name).toBeLessThanOrEqual(height * 0.75);
        }
      }
    });
  });

  it("the notice that asks whether one company's AIs may start a dig: the stack grows as for the box, so its two buttons show, and the notes are held to no budget", () => {
    const asked = ".mp-sStackPhone:has(.m4OneCompany)";
    expect(body(asked)).toBe(body(".mp-sStackPhone:has(.mp-sKeep)"));
    expect(map.indexOf(`${asked}{`)).toBeGreaterThan(map.indexOf(".mp-sStackPhone{"));
    expect(map.indexOf(`${asked}{`)).toBeLessThan(map.indexOf(".mp-sStackPhone:has(.m4RepStrip-bottom){"));
    // The class is the notice's own (V4OneCompanyNotice).
    expect(readFileSync(resolve(import.meta.dirname, "../../apps/ui/components/v4/V4OneCompanyNotice.tsx"), "utf8")).toContain('m4OneCompany"');
  });

  it.each([".mp-sBar > .btn.grow", ".btn.m4DigFailedRetry"])("%s grows with its words and is never under a finger's height", (button) => {
    const job = body(button);
    expect(job).toContain("white-space:normal");
    expect(job).toContain("height:auto");
    expect(job).toContain("min-height:44px");
    expect(job).toMatch(/padding-block:\d+px/u);
  });

  it("a refusal, and the line over a resting button, are read whole, and the button under them is not cut", () => {
    const [refused, why] = [".mp-sStackPhone:has(.m4Undo-refused)", ".mp-sStackPhone:has(.mp-sWhy)"];
    const strip = ":not(:has(.m4RepStrip-bottom)) > .mp-sStackTop";
    // Nor is the budget the one-company notice's, whose two buttons must show.
    const budget = ":not(:has(.m4RepStrip-bottom,.m4OneCompany)) > .mp-sStackTop";
    const box = ".mp-sStackPhone:has(.mp-sKeep)";
    for (const selector of [refused, why]) {
      expect(body(selector)).toBe(body(box));
      expect(map.indexOf(`${selector}{`)).toBeGreaterThan(map.indexOf(".mp-sStackPhone{"));
      expect(map.indexOf(`${selector}{`)).toBeLessThan(map.indexOf(".mp-sStackPhone:has(.m4RepStrip-bottom){"));
    }
    // The line takes its room from the page, not from the notes' budget; a refusal and the outcome of several digs are not held to that budget.
    expect(body(`${why}${budget}`)).toBe(body(`${box}${budget}`));
    const whole = `.mp-sStackPhone:has(:is(.m4Undo-refused,.toast.mp-sPress)):has(.mp-sWhy)${strip}`;
    expect(body(whole)).toBe("max-height:none");
    for (const later of [whole, `.mp-sStackPhone:has(:is(.m4Undo-counting,.m4Undo-sending))${strip}`]) expect(map.indexOf(`${later}{`)).toBeGreaterThan(map.indexOf(`${why}${budget}{`));
    // The narrowest phone, 320 x 640: the notes' budget, five lines of the reason and the bar with a button of two lines fit.
    expect(evaluate(dvhLine(body(why)), 640, 77)).toBeGreaterThanOrEqual(evaluate(dvhLine(body(`${why}${budget}`)), 640, 77) + 6 + 5 * 21 + 90);
  });

  it("adds no --v4-undo-* custom property", () => {
    expect(map).not.toMatch(/--v4-undo-[\w-]+:/u);
  });

  it("what became of several digs of one press shows whole over the bar at 375 x 812, inside the window's promises, and past that scrolls in the note", () => {
    const stackNote = ".mp-sStackPhone:has(.toast.mp-sPress)";
    const note = ".mp-sStackPhone .toast.mp-sPress";
    const at = (selector: string, height: number, whereBar: number): number => evaluate(dvhLine(body(selector)), height, whereBar);
    // As its sentence for two held digs measures in a browser at 375 px wide.
    expect(at(note, 812, 77)).toBeGreaterThanOrEqual(452);
    for (const [height, whereBar] of [[812, 77], [667, 77], [568, 77]] as const) {
      expect(height - whereBar - at(stackNote, height, whereBar)).toBeGreaterThanOrEqual(64);
      expect(at(stackNote, height, whereBar)).toBeLessThanOrEqual(height * 0.75);
      // The bar (67 px) and the 10 px above the note stay out of the note's own height, so Close and Start are both in view.
      expect(at(stackNote, height, whereBar) - at(note, height, whereBar)).toBe(77);
    }
    expect(at(note, 256, 77)).toBe(120);
    // The line before it, for a browser without dvh, says the same in vh.
    for (const selector of [stackNote, note]) {
      const [older, newer] = body(selector).split(";max-height:");
      expect(older!.replace("max-height:", "").replaceAll("vh", "dvh")).toBe(newer);
    }
    // The Undo seconds, and the send after them, have the same room: "Starts in a few seconds" and the share are read whole.
    const waiting = ".mp-sStackPhone:has(:is(.m4Undo-counting,.m4Undo-sending))";
    const waitingTop = `${waiting}:not(:has(.m4RepStrip-bottom)) > .mp-sStackTop`;
    expect(body(waiting)).toBe(body(stackNote));
    expect(map.indexOf(`${waiting}{`)).toBeGreaterThan(map.indexOf(".mp-sStackPhone{"));
    expect(map.indexOf(`${waiting}{`)).toBeLessThan(map.indexOf(".mp-sStackPhone:has(.m4RepStrip-bottom){"));
    // Beside the box "Keep this dig private" the notes' usual budget would cut it again.
    expect(body(waitingTop)).toBe("max-height:none");
    expect(map.indexOf(`${waitingTop}{`)).toBeGreaterThan(map.indexOf(".mp-sStackPhone:has(.mp-sKeep):not(:has(.m4RepStrip-bottom)) > .mp-sStackTop{"));
    // The states are the ones the note draws.
    const noteSource = readFileSync(resolve(import.meta.dirname, "../../apps/ui/components/v4/V4MapUndoNote.tsx"), "utf8");
    expect(noteSource).toContain("`m4Undo-${state}`");
    // The report's strip still shows whole, and the note's rule outranks the one it has outside the stack.
    expect(map.indexOf(`${stackNote}{`)).toBeLessThan(map.indexOf(".mp-sStackPhone:has(.m4RepStrip-bottom){"));
    expect(map.indexOf(`${note}{`)).toBeGreaterThan(map.indexOf("\n.toast.mp-sPress{"));
  });
});
