/*
 * Keyboard audit 2026-11-12 (V4A-16, V4A-17, V4A-19, V4A-20): the ask page's rules that keep the keyboard's place in sight.
 * jsdom computes no style, so this reads the rules themselves (as kbd-focus-rings.test.ts does); how they look is V's.
 * The redesign (2026-11-28): the ask page is drawn by app/design/screens/10-ask.css (the design's own rules, then what the app
 * needs), so the same guards are read there.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/10-ask.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function declarations(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|[},\\n])\\s*${escaped}\\s*(?:,[^{]*)?\\{([^}]*)\\}`, "m").exec(css);
  expect(match, `${selector} has a rule`).not.toBeNull();
  return match![1]!;
}

describe("the ask page keeps the keyboard's place in sight", () => {
  it("V4A-16: while the start bar is pinned, the window keeps its measured height free at the foot (not while it sits in the page)", () => {
    const rule = declarations("html:has(.ap-start:not([data-aside])):not(:has(.appShell .consentBar))");
    expect(rule).toContain("scroll-padding-block-end:max(calc(var(--v4-start-bar-room,0px) + 8px),var(--v4-note-foot,0px))");
    // No other rule gives the window a foot room of its own on this page.
    expect(css.match(/scroll-padding/gu)).toHaveLength(1);
    // The states that put the bar in the page: a text box with focus, and the cookie bar at the window's foot.
    expect(declarations(".ap-start[data-aside]")).toContain("position:static");
    expect(declarations(".appShell:has(.consentBar) .ap-start")).toContain("position:static");
  });

  it("V4A-17: the suggestions' list draws no ring for a pointer only; a keyboard press keeps the ring", () => {
    expect(css).not.toMatch(/\.ap-suggest:focus\s*\{/u);
    expect(declarations(".ap-suggest:focus:not(:focus-visible)")).toContain("outline:none");
  });

  it("V4A-20: the phone's cards row, a Tab stop, keeps the pages' ring (nothing here takes it away)", () => {
    const app = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/app.css"), "utf8");
    expect(app).toContain(":focus-visible{outline:2px solid var(--pro);outline-offset:3px;border-radius:4px}");
    expect(css).not.toMatch(/\.ap-alt[^{,]*:focus[^{]*\{[^}]*outline:\s*(none|0)/u);
  });

  it("V4A-19: a saved question (and a question on the shelf) wraps to two lines at most instead of one cut line", () => {
    // V 2026-12-14 (UX review, finding 26, "two lines that fade"): the two lines are held by the title's own part (V4TitleFade,
    // app.css .tf), which every question on the page is drawn with: whole lines, the second fading out, no dots. Nothing on the
    // question itself brings the one cut line back.
    const app = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/app.css"), "utf8");
    expect(app).toMatch(/\n\.tf\{--tf-n:2;[^}]*overflow:hidden;overflow:clip;max-height:calc\(var\(--tf-n\) \* var\(--tf-l\)\)/);
    for (const file of ["V4NotStarted.tsx", "V4MapShelf.tsx"]) {
      const source = readFileSync(resolve(import.meta.dirname, "../../apps/ui/components/v4", file), "utf8");
      expect(source, file).toMatch(/className="q grow ak-q2 [^>]*>\s*<V4TitleFade text=\{[^}]+\} lines=\{2\}/);
    }
    const rule = declarations(".ak-q2");
    expect(rule).not.toContain("white-space:nowrap");
    expect(rule).not.toContain("text-overflow:ellipsis");
    expect(css).not.toMatch(/\.ak-q2[^{]*\{[^}]*(?:white-space:\s*nowrap|text-overflow|line-clamp)/u);
  });

  it("the real controls drawn as the design's parts keep a visible ring: the level tabs, the path ticks, the carry-on box", () => {
    expect(declarations(".ak-level .tab:has(input:focus-visible)")).toContain("outline:2px solid var(--pro)");
    expect(declarations(".ap-tick:has(input:focus-visible) .chkBox")).toContain("outline:2px solid var(--pro)");
    expect(declarations(".slab .chk:has(input:focus-visible) .chkBox")).toContain("outline:2px solid");
  });

  it("everything that moves has a still twin for people who asked for less motion", () => {
    const still = /@media \(prefers-reduced-motion: reduce\)\{([^@]*)\}/gu;
    const blocks = [...css.matchAll(still)].map((match) => match[1]!).join("\n");
    for (const part of [".card.ak-ns", ".ap-pill", ".ap-arrive", ".ap-snap", ".ap-roll"]) expect(blocks, part).toContain(part);
  });
});
