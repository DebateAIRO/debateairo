// Every typed code the runtime list holds is placed on purpose by the own-error rule: kept on its own path, or skipping one AI.
import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { TypedDomainError } from "@debateai/kernel";
import { RECORDED_CODES } from "../../apps/runner/src/recorded-codes.js";
import { ownErrorSkipsOneAi } from "../../apps/runner/src/own-error-skip.js";

const KEPT_LIST = "tests/fixtures/own-error-kept-codes.txt";
const SKIPPING_LIST = "tests/fixtures/own-error-skipping-codes.txt";

/** A checked-in list: one code per line, comments and blank lines left out. */
async function listOf(file: string): Promise<readonly string[]> {
  const text = await readFile(new URL(`../../${file}`, import.meta.url), "utf8");
  return text.split("\n").map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#"));
}

/** Code-unit order, as `LC_ALL=C sort` writes it. */
const sorted = (codes: Iterable<string>): string[] => [...codes].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));

const WHAT_TO_DO = [
  `Every code on the runtime list (apps/runner/src/recorded-codes.ts) must stand in exactly one of ${KEPT_LIST} and ${SKIPPING_LIST},`,
  `as the own-error rule (apps/runner/src/own-error-skip.ts) decides it. Place each code named here on purpose: a stop, a money or`,
  `quota refusal, a lease, database or release failure, or a setting that is the same for every AI must keep its path: add it to`,
  `the rule's lists and to ${KEPT_LIST}. Any other error of ours in one AI's turn skips that AI: add it to ${SKIPPING_LIST}.`,
  `A code no longer on the runtime list leaves both files.`
].join(" ");

describe("the own-error rule places every code on the runtime list (apps/runner/src/own-error-skip.ts)", () => {
  it("every code stands in exactly one of the two lists, the one the rule decides; no list names a code the runtime list lacks", async () => {
    const kept = new Set(await listOf(KEPT_LIST));
    const skipping = new Set(await listOf(SKIPPING_LIST));
    const codes = sorted(RECORDED_CODES);
    const inNeither = codes.filter((code) => !kept.has(code) && !skipping.has(code));
    const inBoth = codes.filter((code) => kept.has(code) && skipping.has(code));
    const notOnTheRuntimeList = sorted([...kept, ...skipping].filter((code) => !RECORDED_CODES.has(code)));
    const listedKeptButSkips = codes.filter((code) => kept.has(code) && !skipping.has(code)
      && ownErrorSkipsOneAi(new TypedDomainError(code, "test-layer")));
    const listedSkippingButKept = codes.filter((code) => skipping.has(code) && !kept.has(code)
      && !ownErrorSkipsOneAi(new TypedDomainError(code, "test-layer")));
    expect({ inNeither, inBoth, notOnTheRuntimeList, listedKeptButSkips, listedSkippingButKept }, WHAT_TO_DO)
      .toEqual({ inNeither: [], inBoth: [], notOnTheRuntimeList: [], listedKeptButSkips: [], listedSkippingButKept: [] });
  });

  it("each list is sorted, without repeats", async () => {
    for (const file of [KEPT_LIST, SKIPPING_LIST]) {
      const listed = await listOf(file);
      expect(listed, file).toEqual(sorted(new Set(listed)));
    }
  });
});
