import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildAlgorithmRegisterRows } from "@debateai/register";

/**
 * REVIEW ITEM 6 — the owner's confirmation-run procedure names real commands.
 *
 * RUN1's report named `pnpm run acceptance:ceremony`, which does not exist: the
 * acceptance suite is a SEPARATE vitest project with no package script (the
 * S5 research note records exactly that — "`acceptance/vitest.config.ts` is a
 * separate project with no package script … the containment tests only run when
 * an operator invokes them by hand"). A procedure the owner cannot paste is a
 * procedure that fails at the worst moment, against paid models.
 *
 * Constraint 10 says a fenced block in an owner-facing document contains only
 * real commands that are safe to paste as-is. This file is what makes that
 * checkable rather than asserted: every command the procedure names is pinned
 * here, so a rename breaks a test instead of breaking the owner's run.
 */

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

function packageScripts(): Readonly<Record<string, string>> {
  const manifest = JSON.parse(readFileSync(`${ROOT}package.json`, "utf8")) as {
    scripts?: Record<string, string>;
  };
  return manifest.scripts ?? {};
}

describe("the prepared confirmation run names commands that exist", () => {
  it.each([
    "dev:auth:up",
    "generate:contract",
    "typecheck",
    "test:ci-gate"
  ])("package script %s is defined", (script) => {
    expect(Object.keys(packageScripts())).toContain(script);
  });

  it("does NOT define an acceptance ceremony script — the procedure must not claim one", () => {
    // The exact mistake this row exists for. If someone later ADDS such a
    // script, this row fails and the procedure is updated to prefer it, which
    // is the outcome we want either way.
    const scripts = Object.keys(packageScripts());
    expect(scripts.filter((name) => name.startsWith("acceptance"))).toEqual([]);
  });

  it.each([
    "acceptance/vitest.config.ts",
    "acceptance/ceremony.test.ts",
    "acceptance/seed-register.ts"
  ])("%s exists, so the documented invocation resolves", (relative) => {
    expect(existsSync(`${ROOT}${relative}`)).toBe(true);
  });

  it("the acceptance config really covers the ceremony file", () => {
    const config = readFileSync(`${ROOT}acceptance/vitest.config.ts`, "utf8");
    expect(config).toContain('include: ["acceptance/**/*.test.ts"]');
  });

  it("the decided stopping tolerances are the ones the code seals, and sit under the measured margin", () => {
    // The numbers the confirmation run is judged against, kept by value in a fixture, so the decision cannot move
    // without this test noticing, and the code's register rows must carry exactly those values.
    const decided = JSON.parse(readFileSync(`${ROOT}tests/fixtures/adaptive-stopping-tolerances.json`, "utf8")) as {
      globalStopDelta: { from: number; to: number };
      branchFreezeEpsilon: { from: number; to: number };
      winningMargin: number;
    };
    expect(decided.globalStopDelta).toEqual({ from: 0.02, to: 0.01 });
    expect(decided.branchFreezeEpsilon).toEqual({ from: 0.01, to: 0.005 });
    expect(decided.winningMargin).toBe(0.011339);
    // The stop tolerance sits just under the margin that decided the winner, and keeps delta = 2 x epsilon.
    expect(decided.globalStopDelta.to).toBeLessThan(decided.winningMargin);
    expect(decided.globalStopDelta.to).toBe(2 * decided.branchFreezeEpsilon.to);
    const rows = buildAlgorithmRegisterRows({
      deploymentSourceRef: "fixture", synthesizerRoleRef: "provider:a", evaluatorRoleRef: "provider:b",
      providerFamilies: [{ familyRef: "family:a", providerRefs: ["provider:a"] }, { familyRef: "family:b", providerRefs: ["provider:b"] }]
    });
    const valueOf = (rowKey: string) => rows.find((row) => row.rowKey === rowKey)?.value;
    expect(valueOf("globalStopDelta")).toEqual({ kind: "GLOBAL_STOP_DELTA", delta: decided.globalStopDelta.to });
    expect(valueOf("branchFreezeEpsilon")).toEqual({ kind: "BRANCH_FREEZE_EPSILON", epsilon: decided.branchFreezeEpsilon.to });
  });
});
