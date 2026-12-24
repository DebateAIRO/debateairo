import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * What the public page and the map draw, read from their stylesheets: the updated answer readable on the dark slab in both themes,
 * a dig's sources in columns where there is room, the source card's "Opens in a new tab" words out of the way on a phone, and a
 * point's greyed angle boxes drawn with the kit's switched-off look, still seen.
 */
const DESIGN = resolve(import.meta.dirname, "../../apps/ui/app/design");
const read = (file: string): string => readFileSync(resolve(DESIGN, file), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
const app = read("app.css");
const publicSheet = read("screens/18-public-help.css");
const map = read("screens/12-map.css");

/** The colour tokens of the first block that sets `--slab` after `from` (the light theme first, then the dark one). */
function slabTokens(from: number): Readonly<{ at: number; slab: string; ink: string; second: string }> {
  const at = app.indexOf("--slab:", from);
  const pick = (name: string): string => new RegExp(`--${name}:(#[0-9A-Fa-f]{6})`, "u").exec(app.slice(at - 1))![1]!;
  return { at, slab: pick("slab"), ink: pick("slab-ink"), second: pick("slab-2") };
}
/** WCAG's contrast ratio of two #rrggbb colours. */
function contrast(one: string, two: string): number {
  const light = (hex: string): number => {
    const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [high, low] = [light(one), light(two)].sort((a, b) => b - a);
  return (high! + 0.05) / (low! + 0.05);
}

describe("a page hidden as a whole", () => {
  it("shows nothing through: an open fold, and whatever else is hidden by a rule of its own, takes its page's visibility", () => {
    expect(app).toContain(".fold.open > .foldB > *{visibility:inherit;transition-delay:0s}");
    // What says "visible" for itself would be seen all the same. The landing (.de), the plans' questions, the ask page's paths and the language menu are never on a public debate.
    const elsewhere = /^(?:\.de |\.pl-faq |\.ap-list |\.languageSwitcherRow)/u;
    const loud = readdirSync(DESIGN, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".css"))
      .flatMap((file) => [...read(file).matchAll(/([^{}]+)\{[^{}]*visibility:\s*visible/gu)].map((rule) => rule[1]!.trim()));
    expect(loud.length).toBeGreaterThan(0);
    expect(loud.filter((selector) => !elsewhere.test(selector))).toEqual([]);
  });
});

describe("the updated answer on the slab", () => {
  it("draws its first part in the slab's own ink and its later parts in the slab's second ink, never the page's grey", () => {
    expect(publicSheet).toContain(".pd-ans .lead:not(.t2){color:var(--slab-ink)}");
    // The later parts are "lead t2": the slab's own rule gives .t2 its second ink.
    expect(app).toContain(".slab .t2{color:var(--slab-2)}");
  });

  it("both inks read at 4.5:1 or more on the slab, in the light theme and the dark one", () => {
    const lightTheme = slabTokens(0);
    const darkTheme = slabTokens(lightTheme.at + 1);
    for (const theme of [lightTheme, darkTheme]) {
      expect(contrast(theme.ink, theme.slab)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.second, theme.slab)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("a dig path's sources", () => {
  it("take as many columns as the well has room for, at least 280px each", () => {
    expect(publicSheet).toContain(".cards.pd-srcs{grid-template-columns:repeat(auto-fill,minmax(min(100%,280px),1fr))}");
  });

  it("on a phone the card's \"Opens in a new tab\" words are not drawn (the link's own name keeps them)", () => {
    expect(publicSheet).toContain("@media (max-width:759px){.pd-srcTop .cardMore{display:none}}");
  });
});

describe("a greyed tick box on the map", () => {
  it("keeps the kit's switched-off look alone (base.css), its edge in the muted ink so it is still seen, not faded a second time", () => {
    expect(map).not.toMatch(/\.chk:has\(> input:disabled\) \.chkBox\{[^}]*opacity/u);
    expect(map).toContain(".chk:has(> input:disabled) .chkBox{border-color:var(--muted);background:transparent}");
  });
});
