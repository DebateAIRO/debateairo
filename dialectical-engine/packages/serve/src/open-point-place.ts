import { createHash } from "node:crypto";

/**
 * The place of an open point of a public page's answer that belongs to no path (the contract's PUBLIC_OPEN_POINT_PLACE): "op:" and the first
 * 32 hex signs of the SHA-256 of its text's UTF-8 bytes, trimmed as the page's own reading of a card's text is (apps/api `cardTextOf`). So one
 * point has one place whatever version of the answer lists it, and wherever it stands in that list; a point worded differently is another one.
 *
 * Here, for the API and the runner, and not in the contract: this package is not in the browser's bundle, and a browser never makes such a place.
 */
export function publicOpenPointPlaceOf(text: string): string {
  return `op:${createHash("sha256").update(text.trim(), "utf8").digest("hex").slice(0, 32)}`;
}
