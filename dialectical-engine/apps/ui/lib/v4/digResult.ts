import type { DigResult, DigResultBasis, DigStillOpen, DugCard, OpenNow, OpenNowItem, PathRewrite } from "@debateai/contract";
import { isSameCompanyDig, isSameCompanyRewrite, restsOnSameCompanyOnly } from "./sameCompanyDig.js";
import type { DigView, V4Map, V4Path } from "./types.js";

/*
 * What a dig gave back, as both debate pages show it (packages/contract/src/dig-result.ts): its result word (Settled, Narrowed, Nothing
 * moved; "Settled by reasoning" when nothing it rests on was looked up), what it settled, and the narrower point it left open with what
 * would settle it. The server decides all of it; the pages only read it. A dig stored before these were kept carries none of them, and
 * every page then shows it exactly as before.
 */

/**
 * One dig's result as a page shows it. `basis` null: the read did not say what it rests on. `unchanged`: the dig's rewrite left the path's
 * text as it was; absent when it changed it, and when the read does not say. `sameCompany`: only the writer's own company stands behind the
 * dig (lib/v4/sameCompanyDig.ts); absent when another company does, and when the read does not say.
 */
export type V4DigResultView = Readonly<{
  unchanged?: true;
  sameCompany?: true;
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

/** A result with the word that only the writer's own company stands behind its dig, when it does. */
export function withSameCompany(view: V4DigResultView, sameCompany: boolean): V4DigResultView {
  return sameCompany ? { ...view, sameCompany: true } : view;
}

/** What a path says of the digs that rewrote it, when the page has the path. */
type OfPath = Pick<V4Path, "sameCompanyDigs">;

/** The result of one rewrite: only a finished rewrite of a dig's own carries one. `path`: the path it rewrote. */
export function rewriteResultOf(rewrite: PathRewrite | null | undefined, path?: OfPath): V4DigResultView | null {
  if (rewrite === null || rewrite === undefined || !finished(rewrite)) return null;
  const view = digResultViewOf(rewrite);
  if (view === null) return null;
  return withSameCompany(rewrite.changed ? view : { ...view, unchanged: true },
    restsOnSameCompanyOnly(rewrite) || (path !== undefined && isSameCompanyRewrite(path, rewrite)));
}

/**
 * A path's result word now: the result of its newest finished rewrite, and only when that rewrite carries one. A newer change with none (a
 * climb from below, an older writer's row) is what the path says now, so an older dig's word never outlives it: that word stays with its
 * own dig (`earlierRewriteResults`, the dig's own card and panel). Null otherwise.
 */
export function newestRewriteResult(history: readonly PathRewrite[] | undefined, path?: OfPath): V4DigResultView | null {
  const newest = (history ?? []).filter(finished).at(-1);
  return newest === undefined ? null : rewriteResultOf(newest, path);
}

/** The finished rewrites before the newest one that kept their dig's result, oldest first: the path's history of what its digs gave back. */
export function earlierRewriteResults(history: readonly PathRewrite[] | undefined, path?: OfPath):
  readonly Readonly<{ rewrite: Extract<PathRewrite, { state: "READY" | "READY_WITH_RESERVATION" }>; view: V4DigResultView }>[] {
  const done = (history ?? []).filter(finished);
  return done.slice(0, -1).flatMap((rewrite) => {
    const view = rewriteResultOf(rewrite, path);
    return view === null ? [] : [{ rewrite, view }];
  });
}

/**
 * Whether a page keeps a dig's result word to itself: in a debate one company wrote (`oneCompany`), and in any debate for a dig only the
 * writer's own company stands behind (the result's `sameCompany`), "Settled" and "Settled by reasoning" would call the path sure on that
 * company's word. This is the one place that decides it, for the cards, the panels and the public page; "Narrowed" and "Nothing moved"
 * claim nothing sure and always stand.
 */
export function resultWordWithheld(view: Pick<V4DigResultView, "result" | "sameCompany">, oneCompany: boolean): boolean {
  return (oneCompany || view.sameCompany === true) && view.result === "SETTLED";
}

/** The result word's catalogue key: "Settled by reasoning" when a settled result rests on the AIs' reasoning alone; null: withheld. */
export function resultWordKey(view: Pick<V4DigResultView, "result" | "basis" | "sameCompany">, oneCompany: boolean): string | null {
  if (resultWordWithheld(view, oneCompany)) return null;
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
 * What a dig of a card under the main question gave back, on a person's own map (such a dig writes no rewrite of its own): the main answer's
 * version written for it, named by its dig (`digRunId`), or a dug card the versions do not name, by the card's place alone (`digRunId` null).
 * `moved`: what that version says moved in the answer because of it (absent: not said).
 */
export type V4CardResult = Readonly<{ place: string; digRunId: string | null; view: V4DigResultView; moved: string | null }>;

/** The dig run a main-answer version's path names: "<path id>@<dig run id>" (the runner's name for a path a card dig added); else null. */
export function digRunOfPathRef(positionRef: string): string | null {
  const at = positionRef.lastIndexOf("@");
  if (at < 0) return null;
  const run = positionRef.slice(at + 1).toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(run) ? run : null;
}

/**
 * The card result that is this dig's: the one named by its run; else, for a result named only by its card, the card's when this dig is the
 * one dig there that did not fail (two digs of one card cannot be told apart by the card). Null otherwise.
 */
export function cardResultOfDig(dig: Pick<DigView, "link">, map: Pick<V4Map, "cardResults"> | null | undefined,
  digs: readonly Pick<DigView, "link" | "state">[]): V4CardResult | null {
  const results = map?.cardResults ?? [];
  const run = dig.link.childRunId.toLowerCase();
  const own = results.find((card) => card.digRunId === run);
  if (own !== undefined) return own;
  for (const card of results) {
    if (card.digRunId !== null || !dig.link.openQuestionIds.includes(card.place)) continue;
    const there = digs.filter((other) => other.state !== "FAILED" && other.link.openQuestionIds.includes(card.place));
    if (there.length === 1 && there[0]!.link.childRunId === dig.link.childRunId) return card;
  }
  return null;
}

/**
 * What one dig on a person's own map gave back: its finished rewrite's result, or for a dig of a card under the main question (which writes
 * no rewrite of its own) its card result (`cardResultOfDig`). Null while it works, when it failed, and for a dig with no result. Whether only
 * the writer's own company stands behind it: as the dig's own read says.
 */
export function digViewResult(dig: DigView, map?: Pick<V4Map, "cardResults"> | null,
  digs: readonly Pick<DigView, "link" | "state">[] = [dig]): V4DigResultView | null {
  if (dig.state !== "DONE") return null;
  const rewrite = dig.rewrite ?? null;
  const view = rewrite !== null ? rewriteResultOf(rewrite) : cardResultOfDig(dig, map, digs)?.view ?? null;
  return view === null ? null : withSameCompany(view, isSameCompanyDig(dig));
}
