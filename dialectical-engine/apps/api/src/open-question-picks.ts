import { openPointPlaceOf, openQuestionPickOf, trustOfPoint, type OpenNow, type TrustRulePoint } from "@debateai/contract";

/**
 * The open questions a debate shows, as the picks a dig may be made of, each by its suggestion id with the server's own words. A pick is
 * compared with these, so an open question sent as it stands is never taken for something the person typed, and one changed in any
 * character always is. Read from what the server holds, never from the pick.
 */
export type OpenQuestionTexts = ReadonlyMap<string, string | null>;

type PointLike = TrustRulePoint & Readonly<{ node_id: string; claim: string }>;
/**
 * What of an answer holds its open questions; a member an older answer lacks holds none. `one_company`: only AIs from one company took part,
 * as a public page says it; a run's own answer does not hold it, and it never changes which points are still argued.
 */
export type OpenQuestionHolder = Readonly<{ residual_objections?: readonly string[]; nodes?: readonly PointLike[] | undefined; open_now?: OpenNow | undefined;
  one_company?: true | undefined }>;

/** Still argued as the map says it: another AI disputed the point, or could not tell. A point any AI agreed with is no open question. */
const stillArgued = (point: PointLike, oneCompany: boolean): boolean => trustOfPoint(point, { free: false, fell: false, oneCompany }).trust === "STILL_ARGUED";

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
  for (const point of holder.nodes ?? []) if (stillArgued(point, holder.one_company === true)) offer(`p:${point.node_id}`, point.claim);
  const under = new Set<string>();
  for (const item of holder.open_now ?? []) {
    if (item.kind !== "STILL_OPEN" || under.has(item.under)) continue;
    under.add(item.under);
    const place = openPointPlaceOf(item.under);
    if (place !== null) offer(place, item.text);
  }
  return texts;
}

/** The ids an open question's pick carries; another suggestion's id that looks like one is only held to the stricter rule. */
const OPEN_QUESTION_ID = /^(?:w|o-\d+|p-.+|open-.+)$/u;

/**
 * The stored text of a suggestion picked on the person's own map, for a dig of theirs that goes on the public page: the words the page
 * serves now under that id. A review may have taken words out of the page which their own map, read from their own debate (`own`), still
 * shows, and those are judged as something they wrote (null). Only what the page need not hold (a chip, a path left out) is read from
 * their own debate, and only while no review has changed the page, which must have been read; an open question is always on the page itself.
 */
export async function ownSuggestionAsServed(id: string,
  page: Readonly<{ read: boolean; changedAfterReview: boolean; suggestionsById: OpenQuestionTexts }>, own: () => Promise<string | null>): Promise<string | null> {
  if (page.suggestionsById.has(id)) return page.suggestionsById.get(id) ?? null;
  return OPEN_QUESTION_ID.test(id) || page.changedAfterReview || !page.read ? null : await own();
}

/** What of a public page holds its open questions; a part the page lacks holds none. */
export type OpenQuestionPage = Readonly<{ story_short?: Readonly<{ change?: Readonly<{ text: string }> }> | undefined;
  answer?: Readonly<{ residual_objections?: readonly string[]; nodes?: readonly PointLike[] | undefined }>; open_now?: OpenNow | undefined; one_company?: true | undefined }>;

/** The open questions the public page shows now. */
export function openQuestionTextsOfPage(page: OpenQuestionPage): OpenQuestionTexts {
  return openQuestionTextsOf({ ...page.answer, open_now: page.open_now, one_company: page.one_company }, page.story_short?.change?.text ?? null);
}
