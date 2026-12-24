import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * A page drawn on the server cannot read a file that takes a React hook of the browser, unless that file, or one on the way to it, starts with
 * "use client": the build of the site refuses it, while the type checker and the render tests see nothing wrong. Here every page and layout is
 * followed through what it reads.
 */
const UI = resolve(import.meta.dirname, "../../apps/ui");
const HOOKS = /\buse(?:State|Effect|LayoutEffect|InsertionEffect|Ref|Reducer|SyncExternalStore|Transition|DeferredValue|ImperativeHandle|Optimistic|ActionState)\b/u;
const forTheBrowser = (text: string): boolean => /^(?:\s|\/\*[\s\S]*?\*\/|\/\/.*\n)*["']use client["']/u.test(text);

function fileOf(from: string, name: string): string | null {
  const base = name.startsWith("@/") ? join(UI, name.slice(2)) : name.startsWith(".") ? resolve(dirname(from), name) : null;
  if (base === null) return null;
  const bare = base.replace(/\.js$/u, "");
  return [`${bare}.ts`, `${bare}.tsx`, join(bare, "index.ts"), join(bare, "index.tsx")].find((path) => existsSync(path)) ?? null;
}
/** What a file reads when it runs; types are gone by then. */
const importsOf = (text: string): readonly Readonly<{ what: string; from: string }>[] =>
  [...text.matchAll(/^(?:import|export)\s+(?!type\b)([^;"']*?)\s*(?:from\s*)?["']([^"']+)["']/gmu)].map((found) => ({ what: found[1]!, from: found[2]! }))
    .filter(({ what }) => !/^\{(?:\s*type\s[^,}]*,?)+\s*\}$/u.test(what));

const roots: string[] = [];
const walk = (dir: string): void => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) walk(join(dir, entry.name));
    else if (/^(?:page|layout|template|not-found|route)\.tsx?$/u.test(entry.name)) roots.push(join(dir, entry.name));
  }
};
walk(join(UI, "app"));

describe("the pages drawn on the server", () => {
  it("read no file that takes a hook of the browser", () => {
    expect(roots.length).toBeGreaterThan(30);
    const cameFrom = new Map<string, string | null>(roots.map((root) => [root, null]));
    const wrong: string[] = [];
    for (const path of cameFrom.keys()) {
      const text = readFileSync(path, "utf8");
      if (forTheBrowser(text)) continue;
      for (const { what, from } of importsOf(text)) {
        if (from === "react" && HOOKS.test(what)) {
          const way: string[] = [];
          for (let at: string | null = path; at !== null; at = cameFrom.get(at) ?? null) way.push(relative(UI, at));
          wrong.push(way.join(" < "));
        }
        const next = fileOf(path, from);
        if (next !== null && !cameFrom.has(next)) cameFrom.set(next, path);
      }
    }
    // The one that brings most of the site's requests along is followed.
    expect([...cameFrom.keys()].map((path) => relative(UI, path))).toContain("lib/signInTrip.ts");
    expect(wrong).toEqual([]);
  });
});
