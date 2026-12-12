// Every typed code the runtime list holds is placed on purpose by the own-error rule: kept on its own path, or skipping one AI.
import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { TypedDomainError } from "@debateai/kernel";
import { RECORDED_CODES } from "../../apps/runner/src/recorded-codes.js";
import { ownErrorSkipsOneAi } from "../../apps/runner/src/own-error-skip.js";

const KEPT_LIST = "tests/fixtures/own-error-kept-codes.txt";

/** The checked-in list: one code per line, comments and blank lines left out. */
async function keptList(): Promise<readonly string[]> {
  const text = await readFile(new URL(`../../${KEPT_LIST}`, import.meta.url), "utf8");
  return text.split("\n").map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#"));
}

/** Code-unit order, as `LC_ALL=C sort` writes it. */
const sorted = (codes: Iterable<string>): string[] => [...codes].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));

describe("the own-error rule places every code on the runtime list (apps/runner/src/own-error-skip.ts)", () => {
  it(`keeps on its own path exactly the codes ${KEPT_LIST} names; every other code skips one AI`, async () => {
    const listed = await keptList();
    const kept = sorted([...RECORDED_CODES].filter((code) => !ownErrorSkipsOneAi(new TypedDomainError(code, "test-layer"))));
    const listedSet = new Set(listed);
    const keptSet = new Set(kept);
    const newlyKept = kept.filter((code) => !listedSet.has(code));
    const newlySkipping = listed.filter((code) => !keptSet.has(code));
    expect({ newlyKept, newlySkipping }, [
      `A code's place under the own-error rule changed, or a new code was added to apps/runner/src/recorded-codes.ts.`,
      `Decide each one: a stop, a money or quota refusal, a lease, database or release failure, or a setting that is the`,
      `same for every AI must keep its path: add it to the lists in apps/runner/src/own-error-skip.ts and to ${KEPT_LIST}.`,
      `Any other error of ours in one AI's turn skips that AI: leave it out of ${KEPT_LIST} (remove it if it is listed).`
    ].join(" ")).toEqual({ newlyKept: [], newlySkipping: [] });
  });

  it("the list is sorted, without repeats, and names only codes on the runtime list", async () => {
    const listed = await keptList();
    expect(listed).toEqual(sorted(new Set(listed)));
    expect(listed.filter((code) => !RECORDED_CODES.has(code))).toEqual([]);
  });
});
