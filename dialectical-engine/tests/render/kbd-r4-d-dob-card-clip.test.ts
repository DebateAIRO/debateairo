/*
 * Keyboard audit round 4 (2026-11-12), D2: the old `.authCard` clipped (`overflow: hidden`), so an open date grid there cut
 * off a focused 29, 30 or 31; a rule lifted the clipping wherever a grid was open. The redesign has no such card: the
 * date-of-birth field (the sign-up form's, the one-time age check's in its lit panel, the onboarding step's) opens its grid
 * as the design's popover (.pop, absolute and above the page), and nothing that holds the field clips it. jsdom computes no
 * style, so this reads the rules.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const read = (path: string): string => readFileSync(resolve(process.cwd(), "apps/ui/app/design", path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const css = ["app.css", "screens/25-gates.css", "screens/30-auth.css"].map(read).join("\n");
const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, selector, body]) => ({ selectors: selector!.split(",").map(part => part.trim()), body: body! }));
const bodiesFor = (selector: string): string[] => rules.filter(rule => rule.selectors.includes(selector)).map(rule => rule.body);

it("an open date grid is the design's popover: placed over the page, not inside the flow", () => {
  expect(bodiesFor(".pop").some(body => /position:\s*absolute/.test(body) && /z-index:/.test(body))).toBe(true);
  expect(bodiesFor(".gt-dobPop").some(body => /top:/.test(body))).toBe(true);
});

it("nothing that holds the field clips it, on the age check's panel or in the sign-up form", () => {
  for (const holder of [".panel", ".panel.lg", ".field", ".au-in", ".au-dob", ".au-dobRow", ".gt-dob", ".gt-dobRow", ".authBody", ".authMain"]) {
    for (const body of bodiesFor(holder)) expect(body, holder).not.toMatch(/overflow(?:-[xy])?:\s*(?:hidden|clip|auto|scroll)/);
  }
});
