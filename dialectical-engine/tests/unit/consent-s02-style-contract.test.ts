import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

// `.js`, not `.ts`: the root `tsconfig.json` resolves modules as `node16`, which requires an
// explicit extension on a relative ESM import. Same idiom as `tests/unit/t9-mode-tokens.test.ts:326`.
import { contrastRatio } from "../support/contrast.js";

/**
 * S02-C8 — the style contract for the legal-document dialog (slice S02 of mission `consent-ui`).
 *
 * Until the redesign the slice's rules lived in one delimited block at the end of `globals.css`, and this suite pinned
 * that block's geometry number by number. The redesign (build/app/screens/70-consent.js, LegalModal) deleted
 * `globals.css`: the dialog is now drawn by the shared kit (`app/design/app.css`: `.scrim`, `.dlg`, `.btn`, `.ibtn`,
 * `.tag`) and the consent stylesheet `app/design/screens/70-consent.css`. The old look's numbers are gone with it; what
 * this suite still holds are the guards that were never about the look:
 *   S02-S60  no colour literal and no token declared in the consent stylesheet (colours come from tokens.css);
 *   S02-S64  the locked `I have read it` keeps 4.5:1 for its label in both themes, computed here from the tokens;
 *   S02-S65  the dim is fixed to the window, and no sign-up shell ancestor becomes its containing block;
 *   S02-S65b the reason the button is locked is a visible line, never hidden from the accessibility tree;
 *   S02-S65c no consent rule takes a control's focus ring away (the kit's `:focus-visible` ring reaches all of them).
 * The reduced-motion guard is `tests/render/consent-guards.test.tsx`'s, over the same stylesheet.
 *
 * jsdom computes no layout and this suite renders nothing: every assertion is about the stylesheets' text. Whether
 * the result LOOKS right is checked in pictures, both themes, 1440 and 390.
 */

const root = process.cwd();
const read = (path: string): string => readFileSync(resolve(root, "apps/ui/app", path), "utf8");
const stripComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "");

const consent = stripComments(read("design/screens/70-consent.css"));
const kit = stripComments(read("design/app.css"));
const tokens = stripComments(read("design/tokens.css"));

type Rule = { selector: string; body: string; at: string | null };

/** A brace-walking rule reader: `@media` and `@supports` bodies are recursed into, `@keyframes` is kept whole. */
function parseRules(text: string, at: string | null = null): Rule[] {
  const rules: Rule[] = [];
  let start = 0;
  let preludeEnd = -1;
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === "{") {
      if (depth === 0) preludeEnd = i;
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        const prelude = text.slice(start, preludeEnd).trim();
        const body = text.slice(preludeEnd + 1, i);
        if (/^@(media|supports)\b/i.test(prelude)) rules.push(...parseRules(body, prelude));
        else rules.push({ selector: prelude.replace(/\s+/g, " "), body, at });
        start = i + 1;
      }
    }
  }
  return rules;
}

function declarations(body: string): Array<{ prop: string; value: string }> {
  return body
    .split(";")
    .map((piece) => piece.trim())
    .filter((piece) => piece.length > 0 && piece.includes(":"))
    .map((piece) => {
      const colon = piece.indexOf(":");
      return { prop: piece.slice(0, colon).trim(), value: piece.slice(colon + 1).trim().replace(/\s+/g, " ") };
    })
    .filter((decl) => decl.prop.length > 0);
}

const parts = (rule: Rule): string[] => rule.selector.split(",").map((piece) => piece.trim());

/** The value `prop` ends with for `selector` among the unconditional rules of `css` (the last declaration wins). */
function valueOf(css: string, selector: string, prop: string): string | undefined {
  let value: string | undefined;
  for (const rule of parseRules(css).filter((one) => one.at === null && parts(one).includes(selector))) {
    for (const decl of declarations(rule.body)) if (decl.prop === prop) value = decl.value;
  }
  return value;
}

/** One token's value in one theme block of tokens.css (`:root{` is light, `:root[data-mode="chamber"]{` is dark). */
function tokenValue(blockSelector: string, name: string): string {
  const rule = parseRules(tokens).find((one) => one.at === null && one.selector === blockSelector && one.body.includes(`${name}:`));
  if (rule === undefined) throw new Error(`\`${name}\` is not declared in \`${blockSelector}\``);
  const decl = declarations(rule.body).find((one) => one.prop === name);
  return decl!.value;
}

/** `α·fg + (1-α)·bg` per channel. */
function composite(fg: string, bg: string, alpha: number): string {
  const channels = (hex: string): number[] => [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
  const front = channels(fg);
  const back = channels(bg);
  return `#${front.map((value, index) => Math.round(alpha * value + (1 - alpha) * back[index]!).toString(16).padStart(2, "0")).join("")}`;
}

/** The locked button's label-on-face ratio at one alpha, in both themes, over the dialog's own surface. */
function ratiosAt(alpha: number): Array<[string, number]> {
  return (
    [
      ["Light", ":root"],
      ["Dark", ':root[data-mode="chamber"]']
    ] as const
  ).map(([mode, blockSelector]) => {
    const ground = tokenValue(blockSelector, "--surface");
    const face = tokenValue(blockSelector, "--ink");
    const label = tokenValue(blockSelector, "--surface");
    const ratio = contrastRatio(composite(label, ground, alpha), composite(face, ground, alpha));
    return [`${mode} ${ratio.toFixed(2)}`, ratio];
  });
}

describe("S02-C8 consent-ui style contract (the redesign's legal-document dialog)", () => {
  it("S02-S60 · writes no colour literal and declares no token in the consent stylesheet", () => {
    const literal = /oklch\(|#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i;
    expect(consent.split("\n").filter((line) => literal.test(line))).toEqual([]);
    const declared = parseRules(consent).flatMap((rule) =>
      declarations(rule.body).filter((decl) => decl.prop.startsWith("--")).map((decl) => `${rule.selector} { ${decl.prop} }`)
    );
    expect(declared, "tokens are tokens.css's").toEqual([]);
  });

  it("S02-S64 · the locked `I have read it` keeps 4.5:1 for its label in both themes, computed here", () => {
    // The locked button is the kit's ink button (`.btn`: ink face, surface-coloured label) with the design's `.off`
    // dimming; it stays focusable and pressable (a press re-says why it is locked), so its label must stay readable.
    expect(valueOf(kit, ".btn", "background")).toBe("var(--ink)");
    expect(valueOf(kit, ".btn", "color")).toBe("var(--surface)");
    expect(valueOf(kit, ".dlg", "background")).toBe("var(--surface)");

    const alpha = Number.parseFloat(valueOf(consent, '.lm-go .btn.off[aria-disabled="true"]', "opacity") ?? "NaN");
    expect(Number.isFinite(alpha), "the locked button declares its own dimming").toBe(true);
    expect(ratiosAt(alpha).filter(([, ratio]) => ratio < 4.5).map(([label]) => label)).toEqual([]);

    // The ladder: the kit's own .42 fails in both themes, which is why the dialog declares its own value, and .55 still
    // fails in the light theme, so .6 is the most dimmed 0.05 step that passes in both.
    expect(ratiosAt(0.42).map(([label]) => label)).toEqual(["Light 2.69", "Dark 3.71"]);
    expect(ratiosAt(0.55).map(([label]) => label)).toEqual(["Light 3.95", "Dark 5.40"]);
    expect(ratiosAt(0.6).map(([label]) => label)).toEqual(["Light 4.67", "Dark 6.13"]);
  });

  it("S02-S65 · the dim is fixed to the window, and no sign-up shell ancestor becomes its containing block", () => {
    // The sign-up and checkout render the dialog INLINE inside their shells and rely on `position: fixed` escaping its
    // ancestors, so no shell rule may declare a property that makes it the containing block for a fixed descendant.
    expect(valueOf(consent, ".scrim.cc-in", "position")).toBe("fixed");

    const shellClasses = [".appShell", ".auth", ".authMain", ".authBody", ".au-flow", ".authForm"];
    const banned = ["transform", "filter", "perspective", "will-change", "contain", "backdrop-filter", "-webkit-backdrop-filter"];
    const shellRules = ["design/base.css", "design/shell.css", "design/app.css", "design/screens/30-auth.css"].flatMap((path) =>
      parseRules(stripComments(read(path))).map((rule) => ({ ...rule, path }))
    );
    // Only a rule whose LAST compound names the shell class styles the shell element itself (`.au-flow .btn` styles a
    // button inside it, which is not an ancestor of the dialog).
    const stylesShell = (selector: string): boolean =>
      shellClasses.some((name) => new RegExp(`${name.replace(".", "\\.")}(?![\\w-])[^\\s>+~]*$`).test(selector));
    const offenders = shellRules.flatMap((rule) =>
      parts(rule)
        .filter(stylesShell)
        .flatMap((selector) =>
          declarations(rule.body)
            .filter((decl) => banned.includes(decl.prop) && decl.value !== "none")
            .map((decl) => `${rule.path}: ${selector} { ${decl.prop}: ${decl.value} }`)
        )
    );
    expect(offenders).toEqual([]);
  });

  it("S02-S65b · the reason the button is locked is a visible line, never display:none or visibility:hidden", () => {
    // The line under the button is the `aria-describedby` target of the locked `I have read it`; hiding it would take
    // the description out of the accessibility tree with it.
    const why = parseRules(consent).filter((rule) => parts(rule).some((selector) => selector.startsWith(".lm-why")));
    expect(why.length).toBeGreaterThan(0);
    for (const rule of why) {
      for (const decl of declarations(rule.body)) {
        expect(`${rule.selector} { ${decl.prop}: ${decl.value} }`).not.toMatch(/display: none|visibility: hidden/);
      }
    }
  });

  it("S02-S65c · no consent rule takes a control's focus ring away, and the kit rings every control", () => {
    expect(valueOf(kit, ":focus-visible", "outline")).toBe("2px solid var(--pro)");
    const removed = parseRules(consent).flatMap((rule) =>
      declarations(rule.body)
        .filter((decl) => (decl.prop === "outline" || decl.prop === "outline-width") && /^(none|0)\b/.test(decl.value))
        .map(() => rule.selector)
    );
    expect(removed).toEqual([]);
    // The two scrolling parts are Tab stops; their ring is drawn inside them, where the dialog does not clip it.
    expect(valueOf(consent, ".lm-body:focus-visible", "outline-offset")).toBe("-2px");
    expect(valueOf(consent, ".cc-list:focus-visible", "outline-offset")).toBe("-2px");
  });
});
