import { readFile, readdir } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * An authority check (packages/db/src/staff-access.ts, guardedAuthorityQuery) is refused when it is not answered within
 * 750 ms on the live site. Tests run checks under a longer limit, set through setAuthorityCheckLimitForTests
 * (packages/db/src/authority-check-limit.ts). These rules keep that setter out of the site: nothing that runs on a server
 * calls it or can reach it, and in tests only the test setup and the test of the limit itself call it.
 */

const ROOT = resolve(import.meta.dirname, "../..");
const SETTER = "setAuthorityCheckLimitForTests";
const DEFINITION = "packages/db/src/authority-check-limit.ts";
const SITE_ROOTS = ["apps", "packages", "deploy", "tools"] as const;
const SKIPPED_DIRECTORIES = new Set(["node_modules", "dist", ".next", "build", "coverage", ".turbo"]);
const SOURCE = /\.(?:[cm]?[jt]sx?|sh|py)$/u;

async function sourceFiles(directory: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(join(ROOT, directory), { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) found.push(...await sourceFiles(path));
    } else if (entry.isFile() && SOURCE.test(entry.name)) {
      found.push(path);
    }
  }
  return found;
}

async function filesMentioning(roots: readonly string[], text: string | RegExp): Promise<string[]> {
  const matches: string[] = [];
  for (const root of roots) {
    for (const file of await sourceFiles(root)) {
      const content = await readFile(join(ROOT, file), "utf8");
      if (typeof text === "string" ? content.includes(text) : text.test(content)) matches.push(relative(ROOT, join(ROOT, file)));
    }
  }
  return matches.sort();
}

describe("the longer authority-check limit stays in tests", () => {
  it("is named by no file under apps/, packages/, deploy/ or tools/ but the one that defines it", async () => {
    expect(await filesMentioning(SITE_ROOTS, SETTER)).toEqual([DEFINITION]);
  });

  it("is reached on the site only through staff-access.ts, which re-exports nothing of it", async () => {
    expect(await filesMentioning(SITE_ROOTS, /authority-check-limit(?:\.js)?["']/u)).toEqual(["packages/db/src/staff-access.ts"]);
    const staffAccess = await readFile(join(ROOT, "packages/db/src/staff-access.ts"), "utf8");
    expect(staffAccess).toMatch(/^import \{ authorityCheckLimit \} from '\.\/authority-check-limit\.js';$/mu);
    expect(staffAccess).not.toMatch(/export[^;]*from '\.\/authority-check-limit\.js'/u);
    expect(await readFile(join(ROOT, "packages/db/src/index.ts"), "utf8")).not.toContain("authority-check-limit");
  });

  it("is called in tests by the test setup and by the test of the limit only", async () => {
    expect(await filesMentioning(["tests", "acceptance"], new RegExp(`\\b${SETTER}\\(`, "u"))).toEqual([
      "tests/support/authority-check-limit.ts",
      "tests/unit/authority-check-limit.test.ts"
    ]);
  });

  it("is in force for every test file: vitest runs the test setup first", async () => {
    expect(await readFile(join(ROOT, "vitest.config.ts"), "utf8")).toMatch(/setupFiles: \["tests\/support\/authority-check-limit\.ts"\]/u);
  });
});
