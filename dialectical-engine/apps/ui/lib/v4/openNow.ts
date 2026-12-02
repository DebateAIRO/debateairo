import type { OpenNowItem } from "@debateai/contract";
import { findOpenQuestion } from "./mapModel.js";
import type { DigView, V4Map, V4Selection } from "./types.js";

/*
 * What would change the answer NOW, as both reads give it (`open_now`, packages/contract/src/dig-result.ts): the narrower points the digs
 * left open, each naming the path it hangs under, then the cards under the main question nobody dug. The answer card lists them; this
 * says where each one is on the map, so a press opens it there.
 */

/**
 * The place on the map one item opens: a narrower point opens itself under its path (lib/v4/mapModel.ts withStillOpen), else its path; on a
 * person's own map a point under the path a card dig made (that path is not drawn there) opens the dig of that card. A card opens itself,
 * a path left out at the start the "+ N more" list. Null when the map has no place for it.
 */
export function openNowSelection(map: V4Map, digs: readonly DigView[], item: OpenNowItem): V4Selection | null {
  if (item.kind === "CARD") {
    if (findOpenQuestion(map, item.place) !== null) return `open:${item.place}`;
    return (map.more ?? []).some((more) => more.id === item.place) ? "more" : null;
  }
  const path = map.paths.find((candidate) => (candidate.positionRef ?? candidate.id) === item.under);
  if (path !== undefined) {
    const point = path.open.find((question) => question.stillOpen !== undefined && question.text === item.text);
    return point === undefined ? `path:${path.id}` : `open:${point.id}`;
  }
  for (const [place, card] of map.cardResults ?? []) {
    if (card.positionRef !== item.under) continue;
    const dig = digs.find((candidate) => candidate.state !== "FAILED" && candidate.link.openQuestionIds.includes(place));
    if (dig !== undefined) return `dig:${dig.link.childRunId}`;
  }
  return null;
}
