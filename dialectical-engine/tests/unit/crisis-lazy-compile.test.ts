import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Phone loading (6 Dec 2026). The contract's script is read by every page, and reading it used to build all of the crisis
 * check's patterns (about 1,570) whether or not the page ever checks a question. They are now built by the first check
 * or the first warm-up, and reading the file builds none.
 */

const NativeRegExp = globalThis.RegExp;

afterEach(() => {
  globalThis.RegExp = NativeRegExp;
  vi.resetModules();
});

/** Counts the patterns built with `new RegExp(...)` while it is installed. */
function countBuiltPatterns(): () => number {
  let built = 0;
  globalThis.RegExp = new Proxy(NativeRegExp, {
    construct(target, args: [string | RegExp, string?]) {
      built += 1;
      return new target(...args);
    }
  });
  return () => built;
}

describe("the crisis check builds its patterns on first use", () => {
  it("builds none when the file is read", async () => {
    vi.resetModules();
    const built = countBuiltPatterns();
    await import("../../packages/contract/src/crisis.js");
    expect(built()).toBeLessThan(50);
  });

  it("builds them all at the first check, once", async () => {
    vi.resetModules();
    const built = countBuiltPatterns();
    const crisis = await import("../../packages/contract/src/crisis.js");
    const before = built();
    expect(crisis.detectCrisis("Should my city build a new metro line?").crisis).toBe(false);
    const first = built() - before;
    expect(first).toBeGreaterThan(1000);
    expect(crisis.detectCrisis("I want to kill myself").crisis).toBe(true);
    expect(built() - before).toBe(first);
  });

  it("builds them all at the first warm-up, and a warm-up asked not to go on still builds none", async () => {
    vi.resetModules();
    const built = countBuiltPatterns();
    const crisis = await import("../../packages/contract/src/crisis.js");
    const before = built();
    expect(crisis.warmCrisisCheck(() => false)).toBe(false);
    expect(built() - before).toBe(0);
    expect(crisis.warmCrisisCheck()).toBe(true);
    expect(built() - before).toBeGreaterThan(1000);
    expect(crisis.warmCrisisCheck(() => false)).toBe(true);
  });
});
