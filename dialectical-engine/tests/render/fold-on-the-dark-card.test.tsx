// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRoot } from "react-dom/client";
import { act, type ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";

/*
 * A fold's heading on the dark answer card. The public page folds "What the four words mean" under the answer, on the card that is dark in
 * the light theme too; the heading was drawn in the page's own ink there, the card's very colour, so nobody could read it. The page's
 * sheets are read as the browser reads them, in their order and with each theme's colours in place of the tokens, and the heading's colour
 * is measured against the card's.
 */

import { Fold } from "../../apps/ui/components/ui/live.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const DESIGN = resolve(import.meta.dirname, "../../apps/ui/app/design");
const read = (file: string): string => readFileSync(resolve(DESIGN, file), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
/** The sheets of the public page and the map, in the order the site loads them (app/layout.tsx). */
const SHEETS = ["tokens.css", "app.css", "base.css", "screens/12-map.css", "screens/18-public-help.css", "screens/22-report.css"].map(read);

/** Each colour token's value in the light theme (its first one) and in the dark one (its first inside a dark block, else the light one). */
function tokens(theme: "light" | "dark"): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  for (const sheet of SHEETS.slice(0, 2)) {
    const dark = sheet.indexOf("@media (prefers-color-scheme: dark)");
    expect(dark, "the dark theme's block").toBeGreaterThan(0);
    const take = (css: string, over: boolean): void => {
      const seen = new Set<string>();
      for (const [, name, value] of css.matchAll(/--([a-z0-9-]+):(#[0-9A-Fa-f]{6}|rgba\([^)]*\))/gu)) {
        if (seen.has(name!)) continue;
        seen.add(name!);
        if (over || !found.has(name!)) found.set(name!, value!);
      }
    };
    take(sheet.slice(0, dark), false);
    if (theme === "dark") take(sheet.slice(dark), true);
  }
  return found;
}
/** WCAG's contrast ratio of two "rgb(r, g, b)" colours. */
function contrast(one: string, two: string): number {
  const light = (colour: string): number => {
    const parts = /^rgb\((\d+), (\d+), (\d+)\)$/u.exec(colour);
    expect(parts, colour).not.toBeNull();
    const [r, g, b] = parts!.slice(1).map((part) => Number(part) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [high, low] = [light(one), light(two)].sort((a, b) => b - a);
  return (high! + 0.05) / (low! + 0.05);
}

let clean: (() => void) | null = null;
afterEach(() => { clean?.(); clean = null; });
/** The fold drawn inside `card`, with the sheets in `theme`: its heading, its arrow and the card. */
function drawn(theme: "light" | "dark", card: string, fold: ReactNode): Readonly<{ heading: string; arrow: string; card: string }> {
  const values = tokens(theme);
  const style = document.createElement("style");
  style.textContent = SHEETS.join("\n").replace(/var\(--([a-z0-9-]+)\)/gu, (whole, name: string) => values.get(name) ?? whole);
  document.head.append(style);
  const host = document.createElement("div");
  host.className = card;
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(fold));
  clean = () => { act(() => root.unmount()); host.remove(); style.remove(); };
  const heading = host.querySelector(".foldH")!;
  const said = { heading: getComputedStyle(heading).color, arrow: getComputedStyle(heading.querySelector("svg")!).color, card: getComputedStyle(host).backgroundColor };
  clean();
  clean = null;
  return said;
}

describe("a fold's heading can be read on the card it stands on", () => {
  for (const theme of ["light", "dark"] as const) {
    it(`"What the four words mean" on the public page's answer card, ${theme}`, () => {
      const { heading, arrow, card } = drawn(theme, "slab pd-ans", <Fold head="What the four words mean" className="pd-words"><p>Text.</p></Fold>);
      expect(contrast(heading, card)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(arrow, card)).toBeGreaterThanOrEqual(3);
    });

    it(`the same fold on a white panel keeps the page's ink, ${theme}`, () => {
      const { heading, arrow, card } = drawn(theme, "panel", <Fold head="Details"><p>Text.</p></Fold>);
      expect(contrast(heading, card)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(arrow, card)).toBeGreaterThanOrEqual(3);
    });

    it(`a fold drawn as a line of words keeps the colour of the words around it on that card, ${theme}`, () => {
      const { heading, arrow, card } = drawn(theme, "slab pd-ans", <Fold head="1 source" className="pd-mini"><p>Text.</p></Fold>);
      expect(contrast(heading, card)).toBeGreaterThanOrEqual(4.5);
      expect(arrow).toBe(heading);
    });
  }
});
