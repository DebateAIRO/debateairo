import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Phone loading (6 Dec 2026). The website's bundler now leaves out of a page the contract files that page reads nothing
 * from (packages/contract/package.json "sideEffects": false), so a page may read any one file first. That is safe only
 * if no file depends on another having been read before it. One loop did (index.ts read staff-access.ts, which read
 * publication-review.ts, which read index.ts): it worked only when index.ts came first, and a page that reached
 * staff-access.ts first failed with "Cannot access ... before initialization".
 */

const SOURCE = resolve(import.meta.dirname, "../../packages/contract/src");
const FILES = readdirSync(SOURCE).filter((name) => name.endsWith(".ts") && name !== "generate.ts");

afterEach(() => { vi.resetModules(); });

describe("the contract's files can be read in any order", () => {
  it.each(FILES)("%s can be the first file read", async (name) => {
    vi.resetModules();
    await expect(import(/* @vite-ignore */ resolve(SOURCE, name))).resolves.toBeTypeOf("object");
  });

  it("publication-review.ts does not read index.ts", () => {
    expect(readFileSync(resolve(SOURCE, "publication-review.ts"), "utf8")).not.toMatch(/from "\.\/index\.js"/u);
  });

  it("the review snapshot still reads as before, through the package", async () => {
    vi.resetModules();
    const contract = await import("@debateai/contract");
    expect(contract.PublicationReviewSnapshotSchema.safeParse({}).success).toBe(false);
    expect(Object.keys(contract.publicationReviewSnapshotFields)).toEqual(["review_ref", "asked_at", "ask_ordinal", "categories"]);
  });
});
