import { openPointPlaceOf, openQuestionPickOf, trustOfPoint, type OpenNow, type TrustRulePoint } from "@debateai/contract";

/**
 * The open questions a debate shows, as the picks a dig may be made of, each by its suggestion id with the server's own words. A pick is
 * compared with these, so an open question sent as it stands is never taken for something the person typed, and one changed in any
 * character always is. Read from what the server holds, never from the pick.
 */
export type OpenQuestionTexts = ReadonlyMap<string, string | null>;

type PointLike = TrustRulePoint & Readonly<{ node_id: string; claim: string }>;
/** What of an answer holds its open questions; a member an older answer lacks holds none. */
export type OpenQuestionHolder = Readonly<{ residual_objections?: readonly string[]; nodes?: readonly PointLike[] | undefined; open_now?: OpenNow | undefined }>;

/** Still argued as the map says it: another AI disputed the point, or could not tell. A point any AI agreed with is no open question. */
const stillArgued = (point: PointLike): boolean => trustOfPoint(point, { free: false, fell: false }).trust === "STILL_ARGUED";

/**
 * `change`: the story's line on what would change the answer, the only one a page shows as a card (null or empty: no such card). An id
 * two different texts share names none (null): the server could not say which was picked. Of a path's narrower points the first in the
 * list is the one its place names.
 */
export function openQuestionTextsOf(holder: OpenQuestionHolder, change: string | null): OpenQuestionTexts {
  const texts = new Map<string, string | null>();
  const offer = (place: string, text: string): void => {
    const pick = openQuestionPickOf({ place, text });
    if (pick === null) return;
    const known = texts.get(pick.suggestion_id);
    texts.set(pick.suggestion_id, known === undefined || known === pick.text ? pick.text : null);
  };
  if (change !== null) offer("w", change);
  (holder.residual_objections ?? []).forEach((objection, index) => { offer(`o:${String(index)}`, objection); });
  for (const point of holder.nodes ?? []) if (stillArgued(point)) offer(`p:${point.node_id}`, point.claim);
  const under = new Set<string>();
  for (const item of holder.open_now ?? []) {
    if (item.kind !== "STILL_OPEN" || under.has(item.under)) continue;
    under.add(item.under);
    const place = openPointPlaceOf(item.under);
    if (place !== null) offer(place, item.text);
  }
  return texts;
}

/** What of a public page holds its open questions; a part the page lacks holds none. */
export type OpenQuestionPage = Readonly<{ story_short?: Readonly<{ change?: Readonly<{ text: string }> }> | undefined;
  answer?: Readonly<{ residual_objections?: readonly string[]; nodes?: readonly PointLike[] | undefined }>; open_now?: OpenNow | undefined }>;

/** The open questions the public page shows now. */
export function openQuestionTextsOfPage(page: OpenQuestionPage): OpenQuestionTexts {
  return openQuestionTextsOf({ ...page.answer, open_now: page.open_now }, page.story_short?.change?.text ?? null);
}
