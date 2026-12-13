import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { cssRules, rulesFor, stylesheet } from "./kbd-r4-e-css.js";

/*
 * What the animations cost, read from the stylesheets (2 Dec 2026: the owner found the page lagging, and the two
 * threads on a hovered card most of all). jsdom draws nothing, so these pin the rules that were measured in a painted
 * browser:
 *
 *  - No rule may follow a :has() part with a part that names nothing ("*"). The browser keeps one list, for the whole
 *    site, of what to look at again when a :has() rule may have changed; one rule ending in "*" turns that list into
 *    "everything", and then a class changing or a letter typed anywhere works out every style on the page again. One
 *    such rule (copied from the design's canvas into 30-auth.css) cost 156 whole-page passes in 9 seconds on the
 *    landing page.
 *  - A card's two threads move by transform. Their width was animated before, which laid the card out again on every
 *    frame of the hover.
 *  - The map no longer animates 120 individual marks. The beam on a running surface turns a picture already drawn.
 */
const SCREENS = readdirSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens")).filter((name) => name.endsWith(".css")).sort();
const SHEETS = ["design/tokens.css", "design/base.css", "design/shell.css", "design/app.css", ...SCREENS.map((name) => `design/screens/${name}`)];
const app = stylesheet("design/app.css");
const landing = stylesheet("design/screens/landing.css");

/** The selector with every (...) taken out, so only its own parts are left. */
function withoutBrackets(selector: string): string {
  let out = "", depth = 0;
  for (const ch of selector) {
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1); // a tail may begin inside a bracket that opened before it
    else if (depth === 0) out += ch;
  }
  return out;
}

/** What comes after a selector's last :has(...): empty when the :has() part is itself the part the rule styles. */
function afterLastHas(selector: string): string | null {
  const at = selector.lastIndexOf(":has(");
  if (at < 0) return null;
  let depth = 0;
  for (let i = at + 4; i < selector.length; i += 1) {
    if (selector[i] === "(") depth += 1;
    else if (selector[i] === ")") { depth -= 1; if (depth === 0) return selector.slice(i + 1); }
  }
  return "";
}

/** The last part of a selector's tail (the part the rule styles), with what its own brackets hold. */
function lastPart(tail: string): string {
  let depth = 0, cut = -1;
  for (let i = 0; i < tail.length; i += 1) {
    const ch = tail[i]!;
    if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    else if (depth === 0 && /[\s>+~]/u.test(ch)) cut = i;
  }
  return tail.slice(cut + 1).trim();
}

/** Whether the part a rule styles names something the browser can look for: a class, an id, an attribute or a tag. */
function namesSomething(part: string): boolean {
  const named = part.replace(/:not\([^)]*\)/gu, ""); // what a part is not narrows nothing
  if (/[.#[]/u.test(named)) return true;
  return /^[a-zA-Z]/u.test(named.replace(/::?[a-zA-Z-]+(?:\([^)]*\))?/gu, ""));
}

describe("a :has() rule never makes the whole page be worked out again", () => {
  it("no selector follows a :has() part with a part that names nothing", () => {
    const whole: string[] = [];
    for (const sheet of SHEETS) {
      for (const rule of cssRules(stylesheet(sheet))) {
        for (const selector of rule.selectors) {
          const tail = afterLastHas(selector)?.trimEnd() ?? null;
          // nothing after it, or only more of the same part (":has(...)::before"): the :has() part is what the rule styles
          if (tail === null || !/[\s>+~]/u.test(withoutBrackets(tail))) continue;
          // ":is(.a,.b)" names something through what its brackets hold
          if (!namesSomething(lastPart(tail))) whole.push(`${sheet}: ${selector}`);
        }
      }
    }
    expect(whole).toEqual([]);
  });

  it("the design's picture-only hold on the arrival is not in the app", () => {
    for (const sheet of SHEETS) expect(stylesheet(sheet)).not.toMatch(/:has\([^)]*:target[^)]*\)\s*\.rise\s*>\s*\*/u);
  });
});

describe("a card's two threads move without laying the card out", () => {
  for (const [name, css, base] of [["the app's card", app, ".card"], ["a top-five card", landing, ".de .topItem"]] as const) {
    it(`${name}: each thread is half the card long and scaled to its own length`, () => {
      const both = cssRules(css).find((rule) => rule.selectors.includes(`${base}::before`) && rule.selectors.includes(`${base}::after`) && rule.at.length === 0);
      expect(both?.body).toContain("width:max(0px,calc(50% - 26px))");
      expect(both?.body).toContain("transform:scaleX(0)");
      expect(both?.body).toMatch(/transition:transform [^;}]*,opacity /u);
      expect(both?.body).not.toMatch(/transition:[^;}]*\bwidth\b/u);
      expect(rulesFor(css, `${base}:hover::before`)[0]?.body).toContain("transform:scaleX(var(--tl))");
      expect(rulesFor(css, `${base}:hover::after`)[0]?.body).toContain("transform:scaleX(var(--tr))");
      // with no script each thread is its full half, so the two meet in the middle
      expect(rulesFor(css, base)[0]?.body).toMatch(/--tl:1;--tr:1;/u);
    });
  }

  it("no card, in any sheet, sizes a thread from the pointer's place", () => {
    const sized = SHEETS.flatMap((sheet) => cssRules(stylesheet(sheet)))
      .filter((rule) => rule.selectors.some((selector) => /(?:\.card|\.topItem)[^,]*::(?:before|after)/u.test(selector)) && /width:[^;}]*var\(--mx\)/u.test(rule.body))
      .map((rule) => rule.selectors.join(","));
    expect(sized).toEqual([]);
  });
});

describe("the landing's map and the beam", () => {
  it("keeps the answer visible at startup and removes the animated sorting field", () => {
    expect(landing).not.toMatch(/\.sfMarks?\b|\.sfm\b/u);
    const map = stylesheet("design/screens/argument-map.css");
    expect(rulesFor(map, ".de .mapAnswer")[0]?.body).toContain("background:var(--map-card)");
    expect(cssRules(landing).filter(rule => rule.selectors.some(selector => selector.includes(".boot")))
      .flatMap(rule => rule.selectors)).toEqual([".de.boot .hv .c"]);
  });

  it("the beam turns a picture: its cone is drawn once, on a part of its own that turns", () => {
    expect(app).not.toContain("@property --beam");
    expect(app).not.toMatch(/@keyframes beam\b/u);
    const beam = rulesFor(app, ".beam")[0]?.body ?? "";
    expect(beam).toContain("overflow:hidden");
    expect(beam).toContain("container-type:size");
    expect(beam).not.toContain("animation:");
    const cone = rulesFor(app, ".beam::before")[0]?.body ?? "";
    expect(cone).toContain("conic-gradient(transparent 0 68%,var(--pro) 80%,var(--con) 93%,transparent 100%)");
    expect(cone).toContain("animation:turn 5s linear infinite");
    // a browser without container units: a square of three widths, centred, in a rule a shortened sheet keeps apart
    expect(rulesFor(app, ".beam::before", "@supports not (width:1cqw)")[0]?.body).toBe("width:300%;margin:-150% 0 0 -150%");
    // still for a reader who asked for less motion
    expect(rulesFor(app, ".beam::before", "prefers-reduced-motion")[0]?.body).toContain("animation:none");
  });
});

/*
 * The plans' quota ring and Max's gold (owner, 2 Dec 2026: "we do not want these animations to lag in any way"), as
 * measured in a painted Chrome on 2 Dec 2026: picking Max cost at most 12 ms of script in one task and no frame over
 * 34 ms, also with the processor slowed four times. These pin what that rests on.
 */
const MOTION = readFileSync(resolve(import.meta.dirname, "../../apps/ui/components/landing/motion.mjs"), "utf8");
/** startPlanSizes' own source, from its line to the next export. */
const planSizes = MOTION.slice(MOTION.indexOf("export function startPlanSizes"), MOTION.indexOf("export function", MOTION.indexOf("export function startPlanSizes") + 10));

describe("the plans' quota ring and the gold that answers picking Max", () => {
  it("the fifteen bars are gone with their fifteen staggered transitions", () => {
    expect(landing).not.toMatch(/\.de \.(?:meter|qc)\b/u);
  });

  it("what picking Max plays is played by script on transform and opacity only, so the compositor runs it", () => {
    // the ripple, the light and the sparks have no animation or transition of their own in the sheet
    for (const part of [".de .tileRip", ".de .qrShine", ".de .qrSparks i"]) {
      const body = rulesFor(landing, part)[0]?.body ?? "";
      expect(body, part).toContain("opacity:0");
      expect(body, part).not.toMatch(/(?:^|;)(?:animation|transition):/u);
    }
    const frames = [...planSizes.matchAll(/\.animate\(\[([\s\S]*?)\]\s*,/gu)].map((match) => match[1]!);
    expect(frames.length).toBeGreaterThanOrEqual(4);
    for (const list of frames) {
      const keys = new Set([...list.matchAll(/([a-zA-Z]+):/gu)].map((match) => match[1]));
      expect([...keys].filter((key) => !["transform", "opacity", "offset"].includes(key!)), list).toEqual([]);
    }
  });

  it("reads sizes only on the press, before the pick changes a style, and adds nothing to the page", () => {
    expect(planSizes).not.toMatch(/createElement|append\(|insertAdjacent|innerHTML/u);
    // getAnimations() would work out the page's styles on the spot, in the middle of the pick
    expect(planSizes).not.toContain("getAnimations(");
    // the one read after a change is the fallback for a press too old to trust; the change reads before it writes
    const change = planSizes.slice(planSizes.indexOf('k.on(inp, "change"'));
    expect(change.indexOf("measure(null)")).toBeLessThan(change.indexOf("plans.dataset.plan = inp.value"));
  });

  it("nothing of it plays for a reader who asked for less motion", () => {
    expect(planSizes).toMatch(/if \(reduced\(\)\) return;/u);
    const still = rulesFor(landing, ".de .qrArc", "prefers-reduced-motion")[0]?.body ?? "";
    expect(still).toContain("transition:none");
    expect(rulesFor(landing, ".de .qrX .pv", "prefers-reduced-motion")[0]?.body).toContain("transition:none");
    expect(rulesFor(landing, ".de .tile-max:hover::after", "prefers-reduced-motion")[0]?.body).toContain("animation:none");
  });

  it("Max glints as the Choose button does, with the same sweep", () => {
    expect(rulesFor(landing, ".de .tile-max:hover::after")[0]?.body).toBe("animation:sheen .7s linear");
    expect(rulesFor(landing, ".de .go:hover::after")[0]?.body).toBe("animation:sheen .7s linear");
  });
});
