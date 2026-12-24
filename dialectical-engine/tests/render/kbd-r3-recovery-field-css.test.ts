/*
 * Keyboard audit round 3 (2026-11-12): the recovery-code box (sign-in, account recovery, social sign-up) took the focus
 * outline away and marked focus with its border. That border was the plain gold: 2.94:1 on the box's own fill in
 * Terracotta, under the 3:1 a focus indicator needs. It became the deeper gold the other sign-in fields use.
 * jsdom computes no style, so this reads the rules and the theme tokens.
 *
 * The redesign (28 Nov 2026): the box is the kit's field (`input authRecoveryInput`, app/design/app.css .input). It keeps
 * the kit's focus ring (an outline) and its border turns the focus colour too; both must clear 3:1 against the box's own
 * fill and the card around it, in both themes, and no rule may take the ring away from the box.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "../support/contrast.js";
import { styledDocument, tokenValue } from "../support/tokenContract.js";

const DESIGN = resolve(process.cwd(), "apps/ui/app/design");
const strip = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");
const app = strip(readFileSync(resolve(DESIGN, "app.css"), "utf8"));
const all = [...readdirSync(DESIGN).filter((name) => name.endsWith(".css")),
  ...readdirSync(resolve(DESIGN, "screens")).filter((name) => name.endsWith(".css")).map((name) => `screens/${name}`)]
  .map((name) => strip(readFileSync(resolve(DESIGN, name), "utf8"))).join("\n");

function declarations(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|[},])\\s*${escaped}\\s*(?:,[^{]*)?\\{([^}]*)\\}`, "m").exec(app);
  expect(match, `${selector} has a rule`).not.toBeNull();
  return match![1]!;
}

describe("the recovery-code box", () => {
  it("is the kit's field in every flow that shows it", () => {
    for (const file of ["components/auth/SignInStepParts.tsx", "components/auth/RecoveryFlow.tsx"]) {
      const source = readFileSync(resolve(process.cwd(), "apps/ui", file), "utf8");
      expect(source, file).toMatch(/'input authRecoveryInput'|"input authRecoveryInput"/);
    }
    expect(declarations(".input")).toContain("background:var(--surface)");
  });

  it("marks focus with a ring and a border of at least 3:1 against its own fill and the card, in both themes", () => {
    expect(declarations(".input:focus-visible")).toContain("outline:2px solid var(--pro)");
    expect(app).toMatch(/\.input:focus-visible,\.select:focus-visible,\.textarea:focus-visible\{border-color:var\(--pro\);/);
    const { window } = styledDocument();
    for (const mode of ["terracotta", "chamber"] as const) {
      const ring = tokenValue(window, "--pro", mode);
      expect(contrastRatio(ring, tokenValue(window, "--surface", mode)), `${mode}: on the box and the card`).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(ring, tokenValue(window, "--bg", mode)), `${mode}: on the page`).toBeGreaterThanOrEqual(3);
    }
  });

  it("keeps the ring: no rule takes the outline away from the box", () => {
    const quiet = [...all.matchAll(/([^{}@]+)\{([^{}]*)\}/g)]
      .filter((match) => /authRecoveryInput|\.input\b/.test(match[1]!) && /(?:^|;)\s*outline\s*:\s*(?:none|0)\b/.test(match[2]!))
      .map((match) => match[1]!.trim());
    expect(quiet).toEqual([]);
  });
});
