import { previewModelRow } from "@debateai/providers";

/**
 * THE ORDER A RESCUE IS TRIED IN: CHEAPEST FIRST.
 *
 * When an AI's call ends badly and another AI is asked in its place, the eligible AIs are asked cheapest first. Each is priced at
 * its model's reviewed row (packages/providers preview-models.ts), the price the estimate before Start already knows for it: one
 * token in and one token out together. The rows are shipped with the release, never read from a server's settings or a price list
 * of the day, so the same candidates come out in the same order every time: a resumed copy of a debate and a replay of it choose as
 * its first run did.
 *
 * Ties keep the order given (the debate's stored panel order, where the caller passes that), and so does every candidate whose model
 * has no reviewed row, after all the priced ones: off the preview (local and hosted runs) nothing is priced here, and the order is
 * the one given, as before.
 */
export function cheapestFirst<T>(candidates: readonly T[], modelOf: (candidate: T) => string | null | undefined): readonly T[] {
  const priced = candidates.map((candidate, index) => {
    const model = modelOf(candidate);
    const row = model === null || model === undefined ? undefined : previewModelRow(model);
    return Object.freeze({ candidate, index, price: row === undefined ? null : row.inputNanoUsdPerToken + row.outputNanoUsdPerToken });
  });
  return Object.freeze([...priced].sort((left, right) => {
    if (left.price === null || right.price === null) {
      if (left.price !== right.price) return left.price === null ? 1 : -1;
      return left.index - right.index;
    }
    if (left.price !== right.price) return left.price < right.price ? -1 : 1;
    return left.index - right.index;
  }).map((entry) => entry.candidate));
}
