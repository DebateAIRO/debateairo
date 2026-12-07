import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Phone loading (7 Dec 2026). The website's bundler leaves out of a page the kernel files that page reads nothing from
 * (packages/kernel/package.json "sideEffects": false). Before, one name read from the package (the release key's code
 * part, read by every page) brought every file of it: the reply-language and process-talk phrase lists, the length
 * guidance and the rest, about 17 kB compressed on every page. That is safe only if no file needs another to have been
 * read before it, and worth it only if a small file does not read the package's main file.
 */

const PACKAGE = resolve(import.meta.dirname, "../../packages/kernel");
const SOURCE = resolve(PACKAGE, "src");
const FILES = readdirSync(SOURCE).filter((name) => name.endsWith(".ts"));

afterEach(() => { vi.resetModules(); });

describe("the kernel's files can be read in any order", () => {
  it("the package says its files do nothing by being read", () => {
    expect((JSON.parse(readFileSync(resolve(PACKAGE, "package.json"), "utf8")) as { sideEffects?: unknown }).sideEffects).toBe(false);
  });

  it.each(FILES)("%s can be the first file read", async (name) => {
    vi.resetModules();
    await expect(import(/* @vite-ignore */ resolve(SOURCE, name))).resolves.toBeTypeOf("object");
  });

  it("no file but the main one reads the main one", () => {
    const readers = FILES.filter((name) => name !== "index.ts"
      && /from "\.\/index\.js"/u.test(readFileSync(resolve(SOURCE, name), "utf8")));
    expect(readers).toEqual([]);
  });

  it("the house error is the same class from its own file and from the package", async () => {
    vi.resetModules();
    const kernel = await import("@debateai/kernel");
    const own = await import(/* @vite-ignore */ resolve(SOURCE, "typed-domain-error.ts")) as typeof import("@debateai/kernel");
    expect(own.TypedDomainError).toBe(kernel.TypedDomainError);
    const failure = new kernel.TypedDomainError("SOME_CODE", "what went wrong");
    expect({ name: failure.name, code: failure.code, message: failure.message, isError: failure instanceof Error })
      .toEqual({ name: "TypedDomainError", code: "SOME_CODE", message: "what went wrong", isError: true });
    expect(() => kernel.parseReleaseKey("not a key")).toThrow(kernel.TypedDomainError);
  });
});
