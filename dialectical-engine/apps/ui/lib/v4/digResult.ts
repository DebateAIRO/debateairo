import type { DigResult, DigResultBasis, DigStillOpen, DugCard, OpenNow, OpenNowItem, PathRewrite } from "@debateai/contract";
import type { DigView, V4Map } from "./types.js";

/*
 * What a dig gave back, as both debate pages show it (packages/contract/src/dig-result.ts): its result word (Settled, Narrowed, Nothing
 * moved; "Settled by reasoning" when nothing it rests on was looked up), what it settled, and the narrower point it left open with what
 * would settle it. The server decides all of it; the pages only read it. A dig stored before these were kept carries none of them, and
 * every page then shows it exactly as before.
 */

/** One dig's result as a page shows it. `basis` null: the read did not say what it rests on. */
export type V4DigResultView = Readonly<{
  result: DigResult;
  basis: DigResultBasis | null;
  settled: string | null;
  stillOpen: DigStillOpen | null;
}>;

/** The result members a read may carry (a rewrite, a contribution, an added path, a main-answer version's `dig_result`). */
type ResultCarrier = Readonly<{ result?: DigResult | undefined; basis?: DigResultBasis | undefined; settled?: string | undefined;
  still_open?: DigStillOpen | undefined }>;

/** The result of what carries one; null when it carries no result word (an older dig). */
export function digResultViewOf(carrier: ResultCarrier | null | undefined): V4DigResultView | null {
  if (carrier === null || carrier === undefined || carrier.result === undefined) return null;
  const settled = carrier.settled?.trim() ?? "";
  return {
    result: carrier.result,
    basis: carrier.basis ?? null,
    settled: settled.length > 0 ? settled : null,
    stillOpen: carrier.still_open ?? null
  };
}

/** A rewrite that carries the path's new text (its checker passed it, or left a reservation). */
function finished(rewrite: PathRewrite): rewrite is Extract<PathRewrite, { state: "READY" | "READY_WITH_RESERVATION" }> {
  return rewrite.state === "READY" || rewrite.state === "READY_WITH_RESERVATION";
}

/** The result of one rewrite: only a finished rewrite of a dig's own carries one. */
export function rewriteResultOf(rewrite: PathRewrite | null | undefined): V4DigResultView | null {
  return rewrite === null || rewrite === undefined || !finished(rewrite) ? null : digResultViewOf(rewrite);
}

/**
 * A path's result now: the newest finished rewrite that carries one, as the server reads what is open there (a rewrite with no result, an
 * older dig's or a change that climbed up from below, decides nothing). Null when none does.
 */
export function newestRewriteResult(history: readonly PathRewrite[] | undefined): V4DigResultView | null {
  for (const rewrite of [...(history ?? [])].reverse()) {
    const view = rewriteResultOf(rewrite);
    if (view !== null) return view;
  }
  return null;
}

/** The result word's catalogue key: "Settled by reasoning" when a settled result rests on the AIs' reasoning alone. */
export function resultWordKey(view: Pick<V4DigResultView, "result" | "basis">): string {
  return settledByReasoning(view) ? "v4.digResult.word.SETTLED_BY_REASONING" : `v4.digResult.word.${view.result}`;
}

/** A settled result that rests on nothing looked up on the web: the panel says so in one line. */
export function settledByReasoning(view: Pick<V4DigResultView, "result" | "basis">): boolean {
  return view.result === "SETTLED" && view.basis === "REASONING";
}

/**
 * The open point a dig left under a path, on the map: its id there ("s:" and the path's id; a second one under the same path "#2"). It is
 * never a place a dig can name: the server admits a dig of it only as a dig of its path.
 */
export const STILL_OPEN_PREFIX = "s:";
export function stillOpenId(pathId: string, at = 0): string {
  return at === 0 ? `${STILL_OPEN_PREFIX}${pathId}` : `${STILL_OPEN_PREFIX}${pathId}#${String(at + 1)}`;
}

/** The places of the cards under the main question a dig took (the read's `dug_cards`); empty when none. */
export function dugCardPlaces(cards: readonly DugCard[] | null | undefined): ReadonlySet<string> {
  return new Set((cards ?? []).map((card) => card.place));
}

/** The narrower points of a read's `open_now`, each with the path reference it hangs under. */
export function stillOpenItems(openNow: OpenNow | null | undefined): readonly Extract<OpenNowItem, { kind: "STILL_OPEN" }>[] {
  return (openNow ?? []).filter((item): item is Extract<OpenNowItem, { kind: "STILL_OPEN" }> => item.kind === "STILL_OPEN");
}

/** How many items of "What would change it now" the answer card lists; the rest are one "and N more" that opens the map. */
export const OPEN_NOW_SHOWN = 5;

/**
 * What one dig on a person's own map gave back: its finished rewrite's result, or for a dig of a card under the main question (which writes
 * no rewrite of its own) the result the map keeps for that card. Null while it works, when it failed, and for a dig with no result.
 */
export function digViewResult(dig: Pick<DigView, "state" | "rewrite" | "link">, map?: Pick<V4Map, "cardResults"> | null): V4DigResultView | null {
  if (dig.state !== "DONE") return null;
  const rewrite = dig.rewrite ?? null;
  if (rewrite !== null) return rewriteResultOf(rewrite);
  for (const place of dig.link.openQuestionIds) {
    const found = map?.cardResults?.get(place);
    if (found !== undefined) return found.view;
  }
  return null;
}
