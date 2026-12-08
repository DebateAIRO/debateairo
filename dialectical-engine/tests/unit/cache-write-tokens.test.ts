/**
 * Cache writes (migration 0238): what a call wrote to the vendor's prompt cache, and the one-hour part of it, made to fit the two
 * columns' type and CHECKs before the ledger writes them, so a reply the vendor already billed is never lost to a refused INSERT.
 * A count that is not a whole number from 0 to the column's largest is written as not reported; so is a one-hour part above the
 * whole or without it. The columns' behaviour on real rows is tests/integration/cache-write-tokens-0238.test.ts.
 */
import { describe, expect, it } from "vitest";
import { cacheWriteTokensColumns } from "@debateai/ledger";

describe("cache writes, made to fit their columns", () => {
  it("keeps a whole write and its one-hour part as reported, a zero included", () => {
    expect(cacheWriteTokensColumns(1_100, 440)).toEqual([1_100, 440]);
    expect(cacheWriteTokensColumns(1_100, 1_100)).toEqual([1_100, 1_100]);
    expect(cacheWriteTokensColumns(0, 0)).toEqual([0, 0]);
    expect(cacheWriteTokensColumns(2_147_483_647, null)).toEqual([2_147_483_647, null]);
  });

  it("writes not reported as null, never as 0", () => {
    expect(cacheWriteTokensColumns(null, null)).toEqual([null, null]);
    expect(cacheWriteTokensColumns(undefined, undefined)).toEqual([null, null]);
    expect(cacheWriteTokensColumns(1_100, undefined)).toEqual([1_100, null]);
  });

  it("writes a count that does not fit the column as not reported: below zero, broken, past the column's largest, not a number", () => {
    for (const value of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648, Number.MAX_SAFE_INTEGER + 2, "1100" as unknown as number]) {
      expect(cacheWriteTokensColumns(value, null), String(value)).toEqual([null, null]);
      expect(cacheWriteTokensColumns(1_100, value), String(value)).toEqual([1_100, null]);
    }
  });

  it("writes a one-hour part above the whole, or without it, as not reported, and keeps the whole", () => {
    expect(cacheWriteTokensColumns(440, 1_100)).toEqual([440, null]);
    expect(cacheWriteTokensColumns(null, 440)).toEqual([null, null]);
    expect(cacheWriteTokensColumns(-1, 440)).toEqual([null, null]);
  });
});
