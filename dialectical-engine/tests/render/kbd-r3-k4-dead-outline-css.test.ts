import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Keyboard audit round 3 (2026-11-12), K4 / CSS-10: classes that no component renders any more still had rules
 * that took the focus outline away (`outline: none`). A rule like that is harmless while dead, and silently strips the
 * ring from whatever control is next given the old name. They were removed; this keeps them out.
 *
 * The redesign (28 Nov 2026): app/globals.css is gone; the stylesheets are the design's (app/design/*.css and every
 * screen's sheet). `.input` is the design's own field class again (app.css), live and ringed on :focus-visible, so for
 * it what stays pinned is that no rule takes its outline away; the other names have no rule at all.
 */
const DESIGN = resolve(import.meta.dirname, "../../apps/ui/app/design");
const css = [...readdirSync(DESIGN).filter((name) => name.endsWith(".css")),
  ...readdirSync(resolve(DESIGN, "screens")).filter((name) => name.endsWith(".css")).map((name) => `screens/${name}`)]
  // Rules only: a comment may still name an old class.
  .map((name) => readFileSync(resolve(DESIGN, name), "utf8")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
const DEAD = [
  "authCodeCapture", "mfaTypeback", "mfaCodeInput", "tokenInput", "capInput",
  // Found dead in the same sweep: the six-slot code boxes that went with authCodeCapture, and an old field class that
  // removed the outline (`.textareaSerif`).
  "authCodeField", "authCodeBoxes", "authCodeBox", "textareaSerif"
];
const names = (name: string) => new RegExp(`\\.${name}(?![\\w-])`);
const rules = [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((match) => ({ selector: match[1]!.trim(), body: match[2]! }));

describe("CSS-10: the dead outline-removing rules stay gone", () => {
  it.each(DEAD)("the design's stylesheets have no rule for .%s", (name) => {
    expect(names(name).test(css)).toBe(false);
  });

  it("no rule takes the outline away from the design's field class .input, which keeps its ring", () => {
    const quiet = rules.filter((rule) => names("input").test(rule.selector) && /(?:^|;)\s*outline\s*:\s*(?:none|0)\b/.test(rule.body));
    expect(quiet.map((rule) => rule.selector)).toEqual([]);
    expect(css).toMatch(/\.input:focus-visible,\.select:focus-visible,\.textarea:focus-visible\{outline:2px solid var\(--pro\)/);
  });
});
