/*
 * A dig of a card under the main question of a person's own debate, which gave back its result (packages/contract/src/dig-result.ts).
 * Every text here is MADE UP. The debate is the paid one whose search failed (7777); the dig took its second objection ("o:1"): the
 * debate's answer names that card in `dug_cards`, so the card leaves the map and the dig's own card stands in its place with its word
 * ("Narrowed"); its main answer has one version written for that dig (PATH_ADDED), with what moved in it and what the dig gave back;
 * and `open_now` lists the narrower point the dig left (under the path the dig made, which this map does not draw), then the cards
 * nobody dug. A dig of a card writes no rewrite of its own, so the dig's own answer carries no rewrite.
 */
import type { AnswerDig, AnswerMainAnswer, MainAnswerVersion } from "../../packages/contract/src/web.js";
import { openPointPlaceOf, type DugCard, type OpenNow } from "../../packages/contract/src/dig-result.js";

export const CARD_DIG = Object.freeze({
  parentRunRef: "77777777-7777-4777-8777-777777777777",
  runRef: "d6000000-0000-4000-8000-000000000006",
  answerId: "aaaad600-0000-4000-8000-000000000006",
  seq: 16,
  place: "o:1",
  mode: "quick" as const,
  question: "Could nuclear waste storage and public acceptance block new reactors, whatever they cost?",
  askedAt: "2026-10-31T09:00:00.000Z",
  settledAt: "2026-10-31T09:20:00.000Z"
});

/** The path the dig made from the card, as the server names it (its path id at the dig's run): the place its narrower point hangs under. */
const ADDED_PATH_REF = `b1@${CARD_DIG.runRef}`;

const STILL_OPEN = Object.freeze({
  text: "Whether a country without a working deep store can win local consent for a new one within a reactor's build time.",
  would_settle: "A record of how long recent deep-store sitings took, from the first vote to the first licence."
});

/** The dig's own answer part: what it dug (the card) and no rewrite (a card dig rewrites no path). */
export const CARD_DIG_ANSWER: AnswerDig = {
  parent_run_id: CARD_DIG.parentRunRef, position_ref: null, places: [CARD_DIG.place], level: 1,
  // The card itself, as the AIs wrote it (seed.ts's second objection): the dig's title on the map.
  picks: [{ kind: "CONTRADICTING", place: CARD_DIG.place, by: "AI_SUGGESTION",
    text: "Nuclear waste storage and public acceptance were raised but not argued through; in some countries they could block new reactors whatever the cost." }],
  rewrite: null
};

const VERSION_ONE: MainAnswerVersion = {
  version: 1, updated_at: "2026-10-31T09:24:00.000Z", trigger: "PATH_ADDED", position_ref: ADDED_PATH_REF,
  segments: [{ text: "Keep the old reactors running while they stay safe; where no deep store is near, plan one before any new reactor." }],
  moved: "The answer now asks for a deep store to be planned first, because waste storage was found to hold back new reactors more than cost.",
  dig_result: {
    place: CARD_DIG.place, result: "NARROWED", basis: "SOURCES",
    settled: "Countries that sited a deep store first went on to build reactors; those that did not stalled whatever the price.",
    still_open: { ...STILL_OPEN }
  }
};

/** What the parent debate's answer carries once the dig gave back its result. */
export function cardDigParentPart(objections: readonly string[], change: string): Readonly<{
  main_answer: AnswerMainAnswer; dug_cards: DugCard[]; open_now: OpenNow;
}> {
  return {
    main_answer: { current: VERSION_ONE, history: [VERSION_ONE] },
    dug_cards: [{ place: CARD_DIG.place, result: "NARROWED" }],
    open_now: [
      { kind: "STILL_OPEN", ...STILL_OPEN, under: ADDED_PATH_REF, place: openPointPlaceOf(ADDED_PATH_REF)! },
      ...objections.flatMap((text, index) => (`o:${String(index)}` === CARD_DIG.place ? [] : [{ kind: "CARD" as const, place: `o:${String(index)}`, text }])),
      { kind: "CARD", place: "w", text: change }
    ]
  };
}
