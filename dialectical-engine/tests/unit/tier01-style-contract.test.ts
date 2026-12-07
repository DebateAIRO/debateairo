import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

/*
 * S01-C4 debate tier stylesheet contract. Until the redesign this pinned the debate tiers' delimited block in
 * app/globals.css (/* === debate-tiers S01 === *\/): the classic /new page's tier cards (.ndTier, .ndTierOption,
 * .ndTierName, .ndTierPromise, .ndTierModels), their colours from tokens, and the disabled controls' cursor.
 *
 * The redesign (28 Nov 2026) removed app/globals.css, and the classic /new page is no longer served: `/new` redirects
 * to the V4 ask page (app/new/page.tsx; V4 start step, Task 78), and its client (NewDebatePageClient) stays in the tree
 * unrendered. No stylesheet of the design styles its classes, so the old contract has nothing left to hold; what is
 * pinned instead is that it stays that way: the page is not reachable, and no design sheet half-styles it.
 */
const ui = join(process.cwd(), "apps/ui");
const read = (path: string): string => readFileSync(join(ui, path), "utf8");

function sources(dir: string): string[] {
  return readdirSync(join(ui, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("S01-C4 debate tier stylesheet contract", () => {
  test("the classic /new page and its tier cards are not served: /new goes to the ask page", () => {
    const page = read("app/new/page.tsx");
    expect(page).toMatch(/redirect\(topic === "" \? "\/debates" : `\/debates\?topic=\$\{encodeURIComponent\(topic\)\}`\)/);
    expect(page).not.toMatch(/import[^;]*NewDebatePageClient/);
    const importers = [...sources("app"), ...sources("components")]
      .filter((path) => path !== "app/new/NewDebatePageClient.tsx" && /from ["'][^"']*NewDebatePageClient["']/.test(read(path)));
    expect(importers).toEqual([]);
  });

  test("no design stylesheet styles the old tier cards, so nothing half-draws them", () => {
    const design = join(ui, "app/design");
    const sheets = [...readdirSync(design).filter((name) => name.endsWith(".css")),
      ...readdirSync(join(design, "screens")).filter((name) => name.endsWith(".css")).map((name) => `screens/${name}`)];
    expect(sheets.length).toBeGreaterThan(10);
    for (const name of sheets) {
      const css = readFileSync(join(design, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(css, name).not.toMatch(/\.nd(?:Tier|Card|Legacy|Seg|Slider|Steer|Select|KeyHint)\b/);
    }
  });
});
