import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "../support/contrast.js";
import { styledDocument, tokenValue } from "../support/tokenContract.js";
import { cssRules, rulesFor, stylesheet, type CssRule } from "./kbd-r4-e-css.js";

/*
 * Public debate upvotes (design 2026-11-26, section 4 and decision 3): the vote box's rules and its colours. jsdom does
 * no layout and no cascade, so this reads the rules themselves and measures the token pairs; how the box looks is the
 * owner's.
 *
 * The redesign (28 Nov 2026): the box is the design kit's (build/app/kit.js vote, app/design/app.css `.vote`), in the
 * approved shape and drawn in the design's ink, not green: on 27 Nov the owner said the green does not hold with this
 * design, and ink is what the design uses for "chosen". So the two green tokens (--vote, --on-vote) and the green pairs
 * are gone; the shape, the states, the ring, the pairs that carry the box and the reduced motion are pinned on the kit's
 * rules, and the line under the card on the library's sheet (app/design/screens/20-lists-report.css). The card keeps
 * room for the box by laying it beside its words (`.card.side`), not by padding.
 */
const app = stylesheet("design/app.css");
const lists = stylesheet("design/screens/20-lists-report.css");
const component = readFileSync(resolve(import.meta.dirname, "../../apps/ui/components/LibraryVote.tsx"), "utf8");

/** The one rule whose selector list is exactly `selectors`: top-level, or inside an at-rule whose head contains `at`. */
function one(css: string, selectors: string, at?: string): CssRule {
  const found = cssRules(css).filter((rule) => rule.selectors.join(",") === selectors
    && (at === undefined ? rule.at.length === 0 : rule.at.some((head) => head.includes(at))));
  expect(found, `${selectors}${at === undefined ? "" : ` inside ${at}`}: exactly one rule`).toHaveLength(1);
  return found[0]!;
}

/** That rule's declarations, as a property-to-value map. */
function declared(css: string, selectors: string, at?: string): Readonly<Record<string, string>> {
  return Object.fromEntries(one(css, selectors, at).body.split(";")
    .map((line) => line.trim()).filter((line) => line.length > 0)
    .map((line) => [line.slice(0, line.indexOf(":")).trim(), line.slice(line.indexOf(":") + 1).trim()]));
}

const voteRules = cssRules(app).filter((rule) => rule.selectors.some((selector) => /\.vote(?:N)?\b/.test(selector) && !selector.includes(".voteMark")));
const MODES = ["terracotta", "chamber"] as const;

describe("the vote box's colours", () => {
  // [what, foreground token, background token, floor]: 3 for a graphic or an edge, 4.5 for the number and the lines.
  const PAIRS = [
    ["the box's edge on the card", "--ink", "--surface", 3],
    ["the arrow's outline on the box", "--ink", "--surface", 3],
    ["the arrow's outline on the hover tint", "--ink", "--raised", 3],
    ["the number on the box", "--ink", "--surface", 4.5],
    ["the number on the hover tint", "--ink", "--raised", 4.5],
    ["upvoted: the fill against the card", "--ink", "--surface", 3],
    ["upvoted: the arrow and the number on the fill", "--surface", "--ink", 4.5],
    ["the focus ring on the card", "--pro", "--surface", 3],
    ["the sign-in line on the page", "--text-2", "--bg", 4.5],
    ["the sign-in line's link on the page", "--ink", "--bg", 4.5],
    ["the could-not-save line on the page", "--bad", "--bg", 4.5]
  ] as const;

  it.each(MODES)("every pair clears its floor in %s", (mode) => {
    const { window } = styledDocument();
    for (const [what, foreground, background, floor] of PAIRS) {
      const ratio = contrastRatio(tokenValue(window, foreground, mode), tokenValue(window, background, mode));
      const label = `${mode}: ${what} (${foreground} on ${background}) = ${ratio.toFixed(2)}`;
      expect(ratio, label).toBeGreaterThanOrEqual(floor);
    }
  });
});

describe("the vote box's rules", () => {
  it("the box: 54 x 58 at the card's start, ink edge, the card's fill", () => {
    expect(declared(app, ".vote")).toMatchObject({
      flex: "none",
      width: "54px",
      height: "58px",
      margin: "0",
      padding: "0",
      border: "1.5px solid var(--ink)",
      "border-radius": "11px",
      "background-color": "var(--surface)",
      color: "var(--ink)"
    });
    // It sits at the card's start by order, not by a physical side (Arabic, Hebrew): the card lays it beside its words.
    expect(declared(app, ".card.side")).toMatchObject({ "flex-direction": "row" });
    expect(component).toMatch(/<article className="card side lb-pub"[^>]*>\s*<button type="button" className="vote"/);
    for (const property of ["left", "right", "position"]) expect(declared(app, ".vote"), property).not.toHaveProperty(property);
  });

  it("the arrow and the number", () => {
    expect(declared(app, ".vote svg")).toMatchObject({
      width: "24px", height: "24px", fill: "transparent", stroke: "currentColor", "stroke-width": "1.75"
    });
    expect(declared(app, ".voteN")).toMatchObject({ "font-size": ".875rem", "font-weight": "700", "font-variant-numeric": "tabular-nums" });
  });

  it("hover: the raised tint, and the arrow lifts 2px", () => {
    expect(declared(app, ".vote:hover,.vote.is-hot")).toEqual({ "background-color": "var(--raised)" });
    expect(declared(app, ".vote:hover svg,.vote.is-hot svg")).toMatchObject({ transform: "translateY(-2px)" });
  });

  it("upvoted: the ink fill, the arrow filled and the number in the card's colour, under the pointer too", () => {
    expect(declared(app, '.vote[aria-pressed="true"],.vote[aria-pressed="true"]:hover,.vote[aria-pressed="true"].is-hot')).toEqual({
      "background-color": "var(--ink)", color: "var(--surface)"
    });
    expect(declared(app, '.vote[aria-pressed="true"] svg,.vote[aria-pressed="true"]:hover svg,.vote[aria-pressed="true"].is-hot svg')).toMatchObject({
      fill: "currentColor"
    });
    // The number takes the button's colour, so it sets none of its own.
    expect(declared(app, ".voteN")).not.toHaveProperty("color");
    // The upvoted rule names its own hover, so an upvoted box keeps its fill under the pointer whatever the order.
    expect(one(app, '.vote[aria-pressed="true"],.vote[aria-pressed="true"]:hover,.vote[aria-pressed="true"].is-hot').index)
      .toBeGreaterThan(one(app, ".vote:hover,.vote.is-hot").index);
    // Whether it is upvoted shows in forced colours too, where fills give way: the arrow is outlined, or filled.
    expect(component).toContain("aria-pressed={voted}");
  });

  it("keyboard focus: the design's 2px ring, never taken away", () => {
    expect(declared(app, ":focus-visible")).toMatchObject({ outline: "2px solid var(--pro)" });
    expect(declared(app, ".vote:focus-visible")).toEqual({ "border-radius": "11px" });
    for (const rule of voteRules) {
      expect(rule.body, rule.selectors.join(", ")).not.toMatch(/(?:^|;)\s*outline\s*:\s*(?:none|0)\b/);
    }
  });

  it("the line under the card: indented from the card's start, the sign-in line muted, the could-not-save line red", () => {
    expect(declared(lists, ".lb-voteNote")).toEqual({ "margin-top": "-4px", padding: "0 4px 12px 23px" });
    expect(declared(lists, ".lb-voteNote", "max-width:759px")).toEqual({ "padding-left": "19px" });
    // The indent is drawn on the left; a right-to-left page mirrors it (app/design/base.css).
    const base = stylesheet("design/base.css");
    expect(rulesFor(base, '[dir="rtl"] .lb-voteNote')[0]?.body).toBe("padding-left:4px;padding-right:23px");
    expect(rulesFor(base, '[dir="rtl"] .lb-voteNote', "max-width:759px")[0]?.body).toBe("padding-right:19px");
    expect(declared(lists, ".lb-voteSign")).toMatchObject({ color: "var(--text-2)" });
    expect(component).toContain('<p className="lb-voteNote lb-voteSign" role="status"><I.info /><Link className="link" href={signInHref}>');
    expect(component).toContain('<p className="lb-voteNote err" role="status"><I.warn />');
    expect(declared(app, ".err")).toMatchObject({ color: "var(--bad)" });
  });

  it("less motion: no lift, no spring and no pop", () => {
    const at = "prefers-reduced-motion: reduce";
    const still = cssRules(app).filter((rule) => rule.at.some((head) => head.includes(at)));
    const named = (selector: string, property: RegExp) => still.some((rule) => rule.selectors.includes(selector) && property.test(rule.body));
    for (const selector of [".vote", ".vote svg", ".voteN > span"]) expect(named(selector, /transition:none/), selector).toBe(true);
    expect(named(".vote:hover svg", /transform:none/)).toBe(true);
    expect(named('.vote[aria-pressed="true"] svg', /animation:none/)).toBe(true);
  });

  it("no colour literal in the box's rules, and no forced-colours rule", () => {
    expect(voteRules.length).toBeGreaterThanOrEqual(10);
    for (const rule of voteRules) {
      const where = rule.selectors.join(", ");
      expect(rule.body, where).not.toMatch(/oklch\(|#[0-9a-f]{3,8}\b|\brgba?\(/i);
      expect(rule.at.join(" "), where).not.toContain("forced-colors");
    }
  });
});
