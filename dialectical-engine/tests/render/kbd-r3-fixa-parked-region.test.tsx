// @vitest-environment jsdom

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOCUS_GUARD_SETTLE_MS, FOCUS_PARKED_ATTRIBUTE, installFocusGuard } from "../../apps/ui/lib/focusGuard.js";
import { installFocusFixup } from "./kbd-focus-fixup.js";

/*
 * Keyboard audit 2026-11-12, wave 3 fix round (A1). The skip link's landing (`#page-content`) shows no ring, but the focus
 * guard can also park focus there (the part a keyboard user pressed is gone and that region is what survives). A parked
 * part must show the guard's ring, so the quiet rule must leave parked parts alone. Made-up words only.
 */

// The redesign's stylesheets, in the layout's order (app/layout.tsx): the design's sheets, then every screen's.
const DESIGN = resolve(import.meta.dirname, "../../apps/ui/app/design");
const css = [...["tokens", "app", "base", "shell"].map((name) => `${name}.css`),
  ...readdirSync(resolve(DESIGN, "screens")).filter((name) => name.endsWith(".css")).sort().map((name) => `screens/${name}`)]
  .map((name) => readFileSync(resolve(DESIGN, name), "utf8")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");

let stopGuard: () => void;
let stopFixup: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  stopFixup = installFocusFixup();
  stopGuard = installFocusGuard();
});
afterEach(() => {
  stopGuard();
  stopFixup();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a parked #page-content shows the ring (A1)", () => {
  it("guard parks on #page-content", async () => {
    document.body.innerHTML = '<main id="main-content" tabindex="-1"><header><a href="/">Home</a></header>'
      + '<div id="page-content" tabindex="-1"><h1>My questions</h1><p id="failed">Could not load <button id="retry">Retry</button></p></div></main>';
    const retry = document.getElementById("retry") as HTMLButtonElement;
    retry.focus();
    retry.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    document.getElementById("failed")!.remove();
    await vi.advanceTimersByTimeAsync(FOCUS_GUARD_SETTLE_MS + 20);
    const parked = document.activeElement as HTMLElement;
    expect(parked.id).toBe("page-content");
    expect(parked.hasAttribute(FOCUS_PARKED_ATTRIBUTE)).toBe(true);
  });

  it("the rule that hides the ring on the skip link's landing does not apply to a parked part", () => {
    const quiet = [...css.matchAll(/([^{}]*#page-content[^{}]*)\{([^}]*)\}/g)]
      .filter(([, , body]) => /outline:\s*none/.test(body));
    expect(quiet.length).toBe(1);
    expect(quiet[0][1].trim()).toBe("#page-content:focus:not([data-focus-parked])");
    // And the ring rule for parked parts is still there, in the design's focus colour.
    expect(css).toMatch(/\[data-focus-parked\]:not\(\.appMain\):focus-visible\s*\{\s*outline:\s*2px solid var\(--pro\);/);
  });

  it("a parked #page-content shows the ring whatever region carries it", () => {
    // The redesign hands #page-content to many parts; two of them take the outline away with a rule of their own
    // (the classic page's head .cl-head, the ask page's column .ak-in), so the parked ring must outweigh every such rule
    // that reaches a carrier. jsdom cannot match :focus-visible, so this weighs the selectors (CSS specificity) instead.
    const specificity = (selector: string): number => {
      const ids = (selector.match(/#[\w-]+/g) ?? []).length;
      const classes = (selector.match(/\.[\w-]+|\[[^\]]+\]|:(?!not\(|is\(|where\()[\w-]+(?:\([^)]*\))?/g) ?? []).length;
      const types = (selector.replace(/\([^)]*\)|\[[^\]]+\]|[.#:][\w-]+/g, " ").match(/[a-z][\w-]*/gi) ?? []).length;
      return ids * 10000 + classes * 100 + types;
    };
    // The brace before a rule is looked behind, not taken, so a rule right after another is read too.
    const rules = [...css.matchAll(/(?<=^|[{}])\s*([^{}@]+)\{([^{}]*)\}/g)].map((match) => ({ selectors: match[1]!.split(",").map((part) => part.trim()), body: match[2]! }));
    const ring = rules.find((rule) => rule.selectors.includes("[data-focus-parked]:not(.appMain):focus-visible") && /outline:2px solid/.test(rule.body))!;
    expect(ring).toBeDefined();
    const ringWeight = specificity("[data-focus-parked]:not(.appMain):focus-visible");
    const quiet = rules.filter((rule) => /(?:^|;)\s*outline\s*:\s*(?:none|0)\b/.test(rule.body)).flatMap((rule) => rule.selectors)
      // a rule that leaves parked parts alone, or that holds only while the keyboard's ring is not shown, cannot hide it
      .filter((selector) => /:focus\b|:focus-visible/.test(selector) && !selector.includes(":not([data-focus-parked])") && !selector.includes(":not(:focus-visible)"));
    const carriers = [["header", "cl-head"], ["div", "ak-in a4AskMain"], ["div", "main narrow cl-page"], ["article", "rp-doc"], ["div", "mp-main m4DebMain"], ["div", "hp-grid"], ["div", "pd-msg"]] as const;
    let reached = 0;
    for (const [tag, className] of carriers) {
      const region = document.createElement(tag);
      region.className = className;
      region.id = "page-content";
      region.setAttribute("data-focus-parked", "");
      document.body.append(region);
      for (const selector of quiet) {
        const unfocused = selector.replace(/:focus(?:-visible|-within)?/g, "");
        let matches = false;
        try { matches = unfocused.trim() !== "" && region.matches(unfocused); } catch { matches = false; }
        if (!matches) continue;
        reached += 1;
        expect(specificity(selector), `${selector} would hide the ring on a parked .${className}`).toBeLessThan(ringWeight);
      }
      region.remove();
    }
    // The two regions with a quiet rule of their own are among them.
    expect(reached).toBeGreaterThanOrEqual(2);
  });
});
