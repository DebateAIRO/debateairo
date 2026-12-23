import type { Pool } from "@debateai/db";
import { openPublicMaterial } from "./path-rewrite-sources.js";
import { wishOf, type DigWish } from "./result-debate.js";

/**
 * The end game, stage 2, Task 20: the wish of the public page this dig was started on, from the copy of it sealed for the dig at its start
 * (0147). `keptPrivate`: the look for a dig its owner keeps on their private copy of the page, handed over by the composition while the
 * server offers such copies (path-rewrite-composition.ts), and asked only when the dig is no contribution. Reads only; a read that fails throws.
 */
export async function publicDigWish(pool: Pool, digRunId: string, keptPrivate?: (digRunId: string) => Promise<DigWish>): Promise<DigWish> {
  const own = await openPublicMaterial(pool, digRunId);
  if (own !== null) return Object.freeze({ wish: wishOf(own) });
  return keptPrivate === undefined ? "NOT_JOINED_YET" : keptPrivate(digRunId);
}
