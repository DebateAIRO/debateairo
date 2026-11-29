import { readFileSync } from "node:fs";
import { resolve } from "node:path";
// @ts-expect-error jsdom is a runtime test dependency without root-level declarations.
import { JSDOM } from "jsdom";

/*
 * The redesign's colour tokens: app/design/tokens.css (the palette the design's hero and app share) and the few the
 * design's own app.css adds (app/design/app.css). Both are loaded by the root layout in this order.
 */
const stylesheetPaths = ["apps/ui/app/design/tokens.css", "apps/ui/app/design/app.css"].map((path) => resolve(process.cwd(), path));

function stylesheets(): readonly string[] {
  return stylesheetPaths.map((path) => readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, ""));
}

/** The body of the first block whose selector is exactly `selector`, or "" when the sheet has none. */
function declarationBlock(source: string, selector: string): string {
  const pattern = new RegExp(`(?:^|[{}\\s])${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{`);
  const found = pattern.exec(source);
  if (found === null) return "";
  const openingBrace = found.index + found[0].length - 1;
  let depth = 0;
  for (let index = openingBrace; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(openingBrace + 1, index);
    }
  }
  throw new Error(`TOKEN_BLOCK_UNCLOSED:${selector}`);
}

function tokenNames(selector: string): readonly string[] {
  const names = stylesheets().flatMap((source) => [...declarationBlock(source, selector).matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((match) => match[1]!));
  if (names.length === 0) throw new Error(`TOKEN_SELECTOR_MISSING:${selector}`);
  return names;
}

/** Loads the design's token sheets into a fresh jsdom document, in the layout's order. */
export function styledDocument(): { window: Window; document: Document } {
  const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>");
  for (const source of stylesheets()) {
    const style = dom.window.document.createElement("style");
    style.textContent = source;
    dom.window.document.head.append(style);
  }
  return {
    window: dom.window as unknown as Window,
    document: dom.window.document
  };
}

/** Reads a declared custom property off <html> for the given mode. */
export function tokenValue(
  win: Window,
  name: `--${string}`,
  mode?: "terracotta" | "chamber"
): string {
  const html = win.document.documentElement;
  if (mode === "chamber") html.dataset.mode = "chamber";
  else if (mode === "terracotta") html.dataset.mode = "terracotta";
  else html.removeAttribute("data-mode");
  return win.getComputedStyle(html).getPropertyValue(name).trim();
}

/** Every token name the light (default) :root blocks declare, in source order. */
export function declaredTokenNames(): readonly string[] {
  return tokenNames(":root");
}

/** Token names declared for the dark theme a reader chose (:root[data-mode="chamber"]). */
export function chamberTokenNames(): readonly string[] {
  return tokenNames(':root[data-mode="chamber"]');
}

/** Token names declared for the system's dark theme when no theme is kept (inside prefers-color-scheme: dark). */
export function systemDarkTokenNames(): readonly string[] {
  return tokenNames(':root:not([data-mode="terracotta"])');
}

/** The declarations of one token block, name to value, across the design's token sheets. */
export function tokenBlock(selector: string): Readonly<Record<string, string>> {
  const entries = stylesheets().flatMap((source) =>
    [...declarationBlock(source, selector).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;}]+)/gi)].map((match) => [match[1]!, match[2]!.trim()] as const));
  return Object.fromEntries(entries);
}
