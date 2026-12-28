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
/** Whether "use client" is the first thing in a file after its blank lines and comments. Each character is read once. */
function forTheBrowser(text: string): boolean {
  let at = 0;
  for (;;) {
    while (at < text.length && text[at]!.trim() === "") at += 1;
    const comment = text.startsWith("/*", at) ? "*/" : text.startsWith("//", at) ? "\n" : null;
    if (comment === null) return text.startsWith('"use client"', at) || text.startsWith("'use client'", at);
    const end = text.indexOf(comment, at + 2);
    if (end === -1) return false;
    at = end + comment.length;
  }
}
/** Whether an import names types only: `{ type A, type B }`. */
function namesOnlyTypes(what: string): boolean {
  if (!what.startsWith("{") || !what.endsWith("}")) return false;
  const names = what.slice(1, -1).split(",").map((name) => name.trim()).filter((name) => name !== "");
  return names.length > 0 && names.every((name) => /^type\s/u.test(name));
}

function fileOf(from: string, name: string): string | null {
  const base = name.startsWith("@/") ? join(UI, name.slice(2)) : name.startsWith(".") ? resolve(dirname(from), name) : null;
  if (base === null) return null;
  const bare = base.replace(/\.js$/u, "");
  return [`${bare}.ts`, `${bare}.tsx`, join(bare, "index.ts"), join(bare, "index.tsx")].find((path) => existsSync(path)) ?? null;
}
/** What a file reads when it runs; types are gone by then. */
const importsOf = (text: string): readonly Readonly<{ what: string; from: string }>[] =>
  [...text.matchAll(/^(?:import|export)\s+(?!type\b)([^;"']*?)\s*(?:from\s*)?["']([^"']+)["']/gmu)].map((found) => ({ what: found[1]!, from: found[2]! }))
    .filter(({ what }) => !namesOnlyTypes(what));

const roots: string[] = [];
const walk = (dir: string): void => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) walk(join(dir, entry.name));
    else if (/^(?:page|layout|template|not-found|route)\.tsx?$/u.test(entry.name)) roots.push(join(dir, entry.name));
  }
};
walk(join(UI, "app"));

describe("the pages drawn on the server", () => {
  it("are read past comments and type names, however long", () => {
    for (const text of ['"use client";', "\n'use client'", '/* a */ /* b\n*/\n// c\n"use client";', '/*'.concat("*//*".repeat(50_000), '*/"use client"')]) expect(forTheBrowser(text), text.slice(0, 60)).toBe(true);
    for (const text of ['import "x";\n"use client";', '/* "use client" */ import "x";', '// "use client"\nimport "x";', '/* "use client"', "/*".concat("*//*".repeat(50_000)), ""]) expect(forTheBrowser(text), text.slice(0, 60)).toBe(false);
    const read = (text: string): readonly string[] => importsOf(text).map(({ what }) => what);
    for (const text of ['import type { A } from "x";', 'import { type A, type B } from "x";', 'import {\n  type A,\n  type B,\n} from "x";']) expect(read(text), text).toEqual([]);
    for (const text of ['import { type A, b } from "x";', 'import { b, type A } from "x";', 'import { b } from "x";', 'import b, { type A } from "x";', 'export * from "x";']) expect(read(text), text).toHaveLength(1);
    expect(namesOnlyTypes(`{${"type\t".repeat(50_000)}`)).toBe(false);
  });

  /*
   * What a "use client" file exports reaches the server as a stand-in, not as its value. A component drawn from it is fine, and a
   * function called there says so with an error; a constant (NAMED_LIKE_THIS) is wrong without a word: the name of the password-reset link on /recover was put under such a stand-in, and showed in English in
   * every language. The render tests see nothing wrong, since they have no such stand-ins.
   */
  it("take no constant from a file for the browser", () => {
    const seen = new Set<string>(roots);
    const wrong: string[] = [];
    for (const path of seen) {
      const text = readFileSync(path, "utf8");
      if (forTheBrowser(text)) continue;
      for (const { what, from } of importsOf(text)) {
        const next = fileOf(path, from);
        if (next === null) continue;
        seen.add(next);
        if (!forTheBrowser(readFileSync(next, "utf8"))) continue;
        const named = /\{([^}]*)\}/u.exec(what)?.[1] ?? "";
        for (const name of named.split(",").map((part) => part.trim()).filter((part) => part !== "" && !/^type\s/u.test(part))) {
          const taken = name.split(/\s/u)[0]!;
          if (/^[A-Z][A-Z0-9_]+$/u.test(taken)) wrong.push(`${relative(UI, path)} takes ${taken} from ${relative(UI, next)}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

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
