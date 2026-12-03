import { openPointPathOf, type OpenNowItem } from "@debateai/contract";
import { cardResultOfDig, digRunOfPathRef } from "./digResult.js";
import { findOpenQuestion } from "./mapModel.js";
import { sameItemText } from "./askText.js";
import type { DigLink, DigState, DigView, V4Map, V4OpenQuestion, V4Selection } from "./types.js";

/*
 * What would change the answer NOW, as both reads give it (`open_now`, packages/contract/src/dig-result.ts): the narrower points the digs
 * left open, each naming the path it hangs under, then the cards under the main question nobody dug. The answer card lists them; this
 * says where each one is on the map, so a press opens it there.
 */

/**
 * The place on the map one item opens: a narrower point opens itself under its path (lib/v4/mapModel.ts withStillOpen), else its path; on a
 * person's own map a point under the path a card dig made (that path is not drawn there) opens that dig: the one its path names
 * ("<path id>@<dig run>"), else the one dig of the card it names. A card opens itself, a path left out at the start the "+ N more" list.
 * Null when the map has no place for it (the card then lists it as plain words).
 */
export function openNowSelection(map: V4Map, digs: readonly DigView[], item: OpenNowItem): V4Selection | null {
  if (item.kind === "CARD") {
    if (findOpenQuestion(map, item.place) !== null) return `open:${item.place}`;
    return (map.more ?? []).some((more) => more.id === item.place) ? "more" : null;
  }
  const under = stillOpenUnder(item);
  return stillOpenSelection(map, under, item.text) ?? cardDigSelection(map, digs, under);
}

/** The path a narrower point hangs under: the one the server's place names, else (a read that names no place) its `under`. */
export function stillOpenUnder(item: Readonly<{ under: string; place?: string | undefined }>): string {
  return (item.place === undefined ? null : openPointPathOf(item.place)) ?? item.under;
}

/** A narrower point under a path this map draws (the first copy of a repeated one): its own card, else the path. */
export function stillOpenSelection(map: V4Map, under: string, text: string): V4Selection | null {
  const path = map.paths.find((candidate) => (candidate.positionRef ?? candidate.id) === under);
  if (path === undefined) return null;
  const point = path.open.find((question) => question.stillOpen !== undefined && question.text === text);
  return point === undefined ? `path:${path.id}` : `open:${point.id}`;
}

/** The dig of a card under the main question whose path a reference names: by the dig run in it, else by the one dig of that card. */
function cardDigSelection(map: V4Map, digs: readonly DigView[], under: string): V4Selection | null {
  const run = digRunOfPathRef(under);
  if (run !== null) {
    const dig = digs.find((candidate) => candidate.state !== "FAILED" && candidate.link.childRunId.toLowerCase() === run);
    return dig === undefined ? null : `dig:${dig.link.childRunId}`;
  }
  const dig = digs.find((candidate) => candidate.state !== "FAILED" && candidate.link.openQuestionIds.includes(under)
    && cardResultOfDig(candidate, map, digs)?.place === under);
  return dig === undefined ? null : `dig:${dig.link.childRunId}`;
}

/**
 * A dig's link as the map reads it: a dig of a narrower point left open names the server's place for it ("open:<path ref>"), and the map
 * knows the point by its own id ("s:…"); the point's id is added, so the point shows as being dug, and dug, as any other open point does.
 * The place names whichever point is newest under that path, so a point is the dig's only when the dig asked its words; a dig whose words
 * are not known (a record read back after a reload) covers the point while it works, and not once it is done, when the point it dug has
 * given way to what it left open.
 */
export function digLinkOnMap(link: DigLink, map: V4Map | null, state: DigState): DigLink {
  if (map === null || !link.openQuestionIds.some((place) => place.startsWith("open:"))) return link;
  const points = map.paths.flatMap((path) => path.open).filter((question): question is V4OpenQuestion & { stillOpen: { place: string } } =>
    question.stillOpen?.place !== undefined);
  const covered = points.filter((question) => link.openQuestionIds.includes(question.stillOpen.place) && !link.openQuestionIds.includes(question.id)
    && (link.questions.length > 0 ? link.questions.some((asked) => sameItemText(asked, question.text)) : state !== "DONE"));
  return covered.length === 0 ? link : Object.freeze({ ...link, openQuestionIds: Object.freeze([...link.openQuestionIds, ...covered.map((question) => question.id)]) });
}
