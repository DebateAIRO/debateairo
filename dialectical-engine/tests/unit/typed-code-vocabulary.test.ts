// tests/unit/typed-code-vocabulary.test.ts
// A failure says what and where (0252): a work item records a typed error's own code when it is well formed (capitals, digits and
// underscores, at most 64), so a new code of ours is never stored as UNRECOGNIZED_DOMAIN_ERROR by accident. This sweep reads every
// typed code thrown under apps/runner/src and packages/ in the shapes the existing vocabulary sweeps read
// (tests/unit/api-operational-error.test.ts: `new TypedDomainError("CODE"…)` literals, the provider subclasses' `super("CODE"…)`),
// plus a code thrown through a named constant (`new TypedDomainError(PROVIDER_PAGE_TEXT_UNPLACED, …)`, resolved to its
// `const NAME = "VALUE"`) and a template whose placeholders are filled in, and fails on any the record would not keep as it is.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import { runnerFailureCodeOf, runnerTerminalFailureReason } from "../../apps/runner/src/index.js";
import { FAILURE_CODE_PATTERN } from "../../apps/runner/src/failure-site.js";

/**
 * Codes the record keeps as the bounded diagnostic on purpose, each with its reason. A new entry needs one too.
 * - NETOPIA_IPN_KEYS_INVALID:<why>: the payment notice's own refusal names which key check failed after a colon; it is thrown in
 *   the API's payment notice path, which no runner task reaches, and the API's log already bounds it.
 */
const KEPT_AS_DIAGNOSTIC: ReadonlySet<string> = new Set(["NETOPIA_IPN_KEYS_INVALID:X"]);

async function sources(directory: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "tests" || entry.name === "dist") continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await sources(path));
    else if (/\.(?:ts|tsx|mts)$/u.test(entry.name) && !/\.(?:test|spec)\.tsx?$/u.test(entry.name)) found.push(path);
  }
  return found;
}

async function sweptCodes(): Promise<Readonly<{ codes: Map<string, string>; unresolved: Set<string> }>> {
  const files = [...await sources("apps/runner/src"), ...await sources("packages")].sort();
  const bodies = new Map(await Promise.all(files.map(async (file) => [file, await readFile(file, "utf8")] as const)));
  const constants = new Map<string, string>();
  for (const body of bodies.values()) {
    for (const match of body.matchAll(/\bconst ([A-Z][A-Z0-9_]*)(?:\s*:\s*[^=\n]+)?\s*=\s*"([^"\n]*)"/gu)) constants.set(match[1]!, match[2]!);
  }
  const codes = new Map<string, string>();
  const unresolved = new Set<string>();
  for (const [file, body] of bodies) {
    for (const match of body.matchAll(/new TypedDomainError\(\s*"([^"\n]*)"/gu)) codes.set(match[1]!, file);
    for (const match of body.matchAll(/new TypedDomainError\(\s*`([^`\n]*)`/gu)) codes.set(match[1]!.replace(/\$\{[^}]*\}/gu, "X"), file);
    for (const match of body.matchAll(/new TypedDomainError\(\s*([A-Z][A-Z0-9_]*)\s*[,)]/gu)) {
      const value = constants.get(match[1]!);
      if (value === undefined) unresolved.add(`${file}: ${match[1]!}`);
      else codes.set(value, file);
    }
    // A class extending TypedDomainError itself passes its code to super() first (packages/providers ProviderCallFailedError).
    for (const declared of body.matchAll(/class \w+ extends TypedDomainError\b/gu)) {
      const rest = body.slice(declared.index!);
      const next = rest.slice(1).search(/\n(?:export )?(?:abstract )?class /u);
      const code = /\bsuper\(\s*"([^"\n]*)"/u.exec(next < 0 ? rest : rest.slice(0, next + 1))?.[1];
      if (code !== undefined) codes.set(code, file);
    }
  }
  return Object.freeze({ codes, unresolved });
}

describe("every typed code we throw is recorded by its own name (0252)", () => {
  it("each code thrown under apps/runner/src and packages/ is accepted by the pattern, so the record keeps it as it is", async () => {
    const { codes, unresolved } = await sweptCodes();
    // The sweep must find the codes, or it is a test that cannot fail: about 440 literals alone today.
    expect(codes.size).toBeGreaterThanOrEqual(400);
    // Today's failure, thrown through a named constant, is among them.
    expect(codes.get("PROVIDER_PAGE_TEXT_UNPLACED")).toBe(join("packages", "providers", "src", "sent-form.ts"));
    const refused = [...codes].filter(([code]) => !FAILURE_CODE_PATTERN.test(code) && !KEPT_AS_DIAGNOSTIC.has(code))
      .map(([code, file]) => `${file}: ${code}`);
    expect(refused).toEqual([]);
    // Each code kept as the diagnostic on purpose is still thrown, so the list never outlives its reason.
    for (const code of KEPT_AS_DIAGNOSTIC) expect(codes.has(code), code).toBe(true);
    for (const [code] of codes) {
      if (KEPT_AS_DIAGNOSTIC.has(code)) continue;
      expect(runnerFailureCodeOf(new TypedDomainError(code, "swept")), code).toBe(code);
      expect(runnerTerminalFailureReason(new TypedDomainError(code, "swept")), code).toBe(`RUNNER_EXECUTION_FAILED:${code}`);
    }
    // A constant the sweep cannot read (a member of an object, an import renamed) is not a failure here; the count stays visible.
    expect(unresolved.size).toBeLessThan(50);
  });

  it("the pattern is what the record keeps: a code it refuses is recorded as the bounded diagnostic", () => {
    for (const code of ["lowercase_code", "HAS BLANK", "WITH:COLON", "Ä_CODE", "A".repeat(65)]) {
      expect(FAILURE_CODE_PATTERN.test(code), code).toBe(false);
      expect(runnerFailureCodeOf(new TypedDomainError(code, "x")), code).toBe("UNRECOGNIZED_DOMAIN_ERROR");
    }
    expect(FAILURE_CODE_PATTERN.test("A".repeat(64))).toBe(true);
  });
});
