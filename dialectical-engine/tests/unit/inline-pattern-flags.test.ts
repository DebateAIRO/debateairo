import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Node 26.8.2 compiles a pattern with the capitals switched on or off for one part of it, "(?i:...)", wrongly once the process has compiled
 * much pattern code, and then misses text the pattern should find. A server that has run for a while can reach that state, so no program
 * file may use the form; the flag of the whole pattern is right. (Python's patterns do not have this fault.)
 */
const INLINE_FLAGS = /\(\?(?=[ims-])[ims]*(?:-[ims]*)?:/u;
const comment = (line: string) => /^\s*(?:\*|\/\/|\/\*)/u.test(line);

describe("patterns with flags for one part", () => {
  it("knows the form", () => {
    for (const source of ["(?i:deep)", "(?-i:x)", "(?im-s:x)", "a|(?s:.)"]) expect(INLINE_FLAGS.test(source), source).toBe(true);
    for (const source of ["(?:deep)", "(?=i:)", "(?<i>x)", "(?!i:)", "(?<!i:)"]) expect(INLINE_FLAGS.test(source), source).toBe(false);
  });

  it("no JavaScript or TypeScript file of the repository uses the form", () => {
    const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
    const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "*.ts", "*.tsx", "*.mts", "*.cts", "*.js", "*.jsx", "*.mjs", "*.cjs"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
      .split("\0").filter((file) => file !== "" && !file.endsWith("tests/unit/inline-pattern-flags.test.ts"));
    expect(files.length).toBeGreaterThan(1_000);
    const used = files.filter((file) => existsSync(`${root}/${file}`)).flatMap((file) => {
      const text = readFileSync(`${root}/${file}`, "utf8");
      return INLINE_FLAGS.test(text) ? text.split("\n").flatMap((line, index) => INLINE_FLAGS.test(line) && !comment(line) ? [`${file}:${index + 1}`] : []) : [];
    });
    expect(used).toEqual([]);
  });
});
