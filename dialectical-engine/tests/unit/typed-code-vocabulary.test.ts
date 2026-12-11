// tests/unit/typed-code-vocabulary.test.ts
// A failure says what and where (0252): the runner stores a typed error's code (core.work_item.terminal_reason, core.run_failure, the
// failure's journal line) only when it is on its runtime list (apps/runner/src/recorded-codes.ts); any other code is stored as
// UNRECOGNIZED_DOMAIN_ERROR, with a loud line naming the code's length and a short hash, never the code. So a code built from data
// (a token, an SQL fragment, a digest) is never stored, and this sweep keeps the list whole: every code the tree can throw under
// apps/runner/src, apps/api/src and packages/ must be on it. A site whose code the sweep cannot read is declared below with its codes,
// or with the constant sets of its own file it draws them from; a site neither read nor declared fails the test, never skipped.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import { RECORDED_CODES } from "../../apps/runner/src/recorded-codes.js";
import { runnerFailureCodeOf, runnerTerminalFailureReason, unlistedCodeOf } from "../../apps/runner/src/index.js";
import { sweepTypedCodes } from "../support/typed-code-sweep.js";
import { DECLARED_CODE_SITES as DECLARED } from "../support/typed-code-sites.js";

const ROOTS = ["apps/runner/src", "apps/api/src", "packages"] as const;

async function knownAlphabet(): Promise<readonly string[]> {
  const source = await readFile("apps/runner/src/index.ts", "utf8");
  const declaration = source.slice(source.indexOf("const KNOWN_DOMAIN_CODES"));
  return [...declaration.slice(declaration.indexOf("["), declaration.indexOf("]);")).matchAll(/"([A-Z][A-Z0-9_]*)"/gu)].map((match) => match[1]!);
}

describe("every typed code the tree can throw is on the runner's runtime list (0252)", () => {
  it("each site is read or declared, none is left unresolved, and every code it can throw is on the list", async () => {
    const sweep = await sweepTypedCodes(ROOTS, DECLARED);
    // The sweep must find the sites, or it is a test that cannot fail.
    expect(sweep.sites).toBeGreaterThanOrEqual(1100);
    expect(sweep.unresolved).toEqual([]);
    expect(sweep.stale).toEqual([]);
    const missing = [...sweep.codes].filter(([code]) => !RECORDED_CODES.has(code)).map(([code, file]) => `${file}: ${code}`);
    expect(missing).toEqual([]);
    // Today's failure, thrown through a named constant, is among them.
    expect(sweep.codes.get("PROVIDER_PAGE_TEXT_UNPLACED")).toBe("packages/providers/src/sent-form.ts");
    // A name two files give two values (provider-probe.ts keeps a private PREVIEW_GATE_UNREACHABLE of another value) is read in the
    // throwing file's own scope, then where it imports it from.
    expect(sweep.byFile.get("packages/providers/src/preview-remaining.ts")?.has("PREVIEW_GATE_UNREACHABLE")).toBe(true);
    expect(sweep.byFile.get("packages/providers/src/preview-gate-state.ts")?.has("PREVIEW_GATE_UNREACHABLE")).toBe(true);
    expect(RECORDED_CODES.has("PREVIEW_GATE_UNREACHABLE")).toBe(true);
  }, 120_000);

  it("the list holds the whole diagnostic alphabet, only code-shaped names, and nothing that no site throws", async () => {
    for (const code of await knownAlphabet()) expect(RECORDED_CODES.has(code), code).toBe(true);
    for (const code of RECORDED_CODES) expect(code, code).toMatch(/^[A-Z][A-Z0-9_]{0,63}$/u);
    const sweep = await sweepTypedCodes(ROOTS, DECLARED);
    const known = new Set(await knownAlphabet());
    const unthrown = [...RECORDED_CODES].filter((code) => !sweep.codes.has(code) && !known.has(code));
    expect(unthrown).toEqual([]);
  }, 120_000);

  it("a listed code is stored as it is; an unlisted one, however code-shaped, is the catch-all, named only by its length and a hash", () => {
    expect(runnerTerminalFailureReason(new TypedDomainError("PROVIDER_PAGE_TEXT_UNPLACED", "x"))).toBe("RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED");
    for (const code of ["AKIAIOSFODNN7EXAMPLE", "SELECT_PASSWORD_HASH_FROM_IDENTITY_USER", "DEADBEEFCAFEBABE0123456789ABCDEF", "DIAG_REVIEW_SENTINEL"]) {
      expect(runnerFailureCodeOf(new TypedDomainError(code, "x")), code).toBe("UNRECOGNIZED_DOMAIN_ERROR");
      const unlisted = unlistedCodeOf(new TypedDomainError(code, "x"));
      expect(unlisted?.length).toBe(code.length);
      expect(unlisted?.hash).toMatch(/^[0-9a-f]{12}$/u);
      expect(JSON.stringify(unlisted)).not.toContain(code);
    }
    expect(unlistedCodeOf(new TypedDomainError("PROVIDER_PAGE_TEXT_UNPLACED", "x"))).toBeNull();
    expect(unlistedCodeOf(new Error("not typed"))).toBeNull();
  });
});

/** Runs the sweep over made-up files written to a fresh folder, and removes the folder after. */
async function sweepOf(files: Readonly<Record<string, string>>): Promise<Readonly<{ root: string; sweep: Awaited<ReturnType<typeof sweepTypedCodes>> }>> {
  const root = await mkdtemp(join(tmpdir(), "typed-code-sweep-"));
  try {
    for (const [name, body] of Object.entries(files)) {
      await mkdir(dirname(join(root, name)), { recursive: true });
      await writeFile(join(root, name), body);
    }
    return { root, sweep: await sweepTypedCodes([root], []) };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe("the sweep reads a constant where the throwing file reads it (made-up files)", () => {
  it("one name with two values in two files: each throw takes its own file's value, or the value of the file it imports from", async () => {
    const kernel = "import { TypedDomainError } from \"@made/kernel\";\n";
    const { root, sweep } = await sweepOf({
      "a.ts": `${kernel}export const SAME_NAME = "VALUE_OF_A";\nexport function a(): never { throw new TypedDomainError(SAME_NAME, "a"); }\n`,
      "b.ts": `${kernel}export const SAME_NAME = "VALUE_OF_B";\nexport function b(): never { throw new TypedDomainError(SAME_NAME, "b"); }\n`,
      "c.ts": `${kernel}import { SAME_NAME } from "./a.js";\nexport function c(): never { throw new TypedDomainError(SAME_NAME, "c"); }\n`,
      "d.ts": `${kernel}import { SAME_NAME as FROM_B } from "./b.js";\nexport function d(): never { throw new TypedDomainError(FROM_B, "d"); }\n`,
      "e.ts": `${kernel}export { SAME_NAME } from "./a.js";\n`,
      "f.ts": `${kernel}import { SAME_NAME } from "./e.js";\nexport function f(): never { throw new TypedDomainError(SAME_NAME, "f"); }\n`,
      "pkg/package.json": JSON.stringify({ name: "@made/pkg", exports: { ".": "./src/index.ts" } }),
      "pkg/src/index.ts": "export * from \"../../b.js\";\n",
      "g.ts": `${kernel}import { SAME_NAME } from "@made/pkg";\nexport function g(): never { throw new TypedDomainError(SAME_NAME, "g"); }\n`
    });
    expect(sweep.unresolved).toEqual([]);
    const thrown = (name: string): string[] => [...sweep.byFile.get(join(root, name)) ?? []];
    expect(thrown("a.ts")).toEqual(["VALUE_OF_A"]);
    expect(thrown("b.ts")).toEqual(["VALUE_OF_B"]);
    expect(thrown("c.ts")).toEqual(["VALUE_OF_A"]);
    expect(thrown("d.ts")).toEqual(["VALUE_OF_B"]);
    expect(thrown("f.ts")).toEqual(["VALUE_OF_A"]);
    expect(thrown("g.ts")).toEqual(["VALUE_OF_B"]);
    expect(sweep.sites).toBe(6);
  });

  it("a name the throwing file neither declares nor imports, or declares twice with two values, is unresolved, never taken from elsewhere", async () => {
    const kernel = "import { TypedDomainError } from \"@made/kernel\";\n";
    const { root, sweep } = await sweepOf({
      "a.ts": `${kernel}export const ONLY_IN_A = "VALUE_OF_A";\n`,
      "b.ts": `${kernel}export function b(): never { throw new TypedDomainError(ONLY_IN_A, "b"); }\n`,
      "c.ts": `${kernel}import { ONLY_IN_A } from "./nowhere.js";\nexport function c(): never { throw new TypedDomainError(ONLY_IN_A, "c"); }\n`,
      "d.ts": `${kernel}function one(): never { const TWICE = "FIRST"; throw new TypedDomainError(TWICE, "one"); }\n`
        + "function two(): never { const TWICE = \"SECOND\"; throw new TypedDomainError(TWICE, \"two\"); }\nexport { one, two };\n"
    });
    expect(sweep.unresolved).toEqual([
      `${join(root, "b.ts")}: new TypedDomainError(ONLY_IN_A) is neither resolved nor declared`,
      `${join(root, "c.ts")}: new TypedDomainError(ONLY_IN_A) is neither resolved nor declared`,
      `${join(root, "d.ts")}: new TypedDomainError(TWICE) is neither resolved nor declared`,
      `${join(root, "d.ts")}: new TypedDomainError(TWICE) is neither resolved nor declared`
    ]);
    expect(sweep.codes.size).toBe(0);
  });
});
