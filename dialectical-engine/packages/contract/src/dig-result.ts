import { z } from "zod";

/**
 * WHAT A DIG GAVE BACK. Every dig ends with one of three words, decided by code from what the path writer wrote and from code's own
 * measure of whether the path's text really moved; never chosen by an AI:
 *  - SETTLED: the dig settled something and left nothing narrower open;
 *  - NARROWED: a narrower point is still open after it, or the path really changed though nothing was settled outright;
 *  - UNMOVED: nothing was settled, nothing narrower is open, and code finds the path's text did not really change.
 * Beside the word the writer's two parts: `settled`, at most two sentences on what the dig settled (absent when it settled nothing),
 * and `still_open`, the narrower point it left open with what would settle it (absent when none). A dig stored before these were
 * kept has none of the three, and reads as it always did.
 */
export const DIG_RESULTS = ["SETTLED", "NARROWED", "UNMOVED"] as const;
export const DigResultSchema = z.enum(DIG_RESULTS);
export type DigResult = z.infer<typeof DigResultSchema>;

export const DIG_RESULT_LIMITS = Object.freeze({
  /** "What this dig settled": at most two sentences. */
  settledSentencesMax: 2,
  settledMaxChars: 2_000,
  stillOpenMaxChars: 1_000,
  wouldSettleMaxChars: 1_000,
  /** "What moved in the main answer": one sentence. */
  movedMaxChars: 1_000,
  /** What is open now under one debate: the narrower points its digs left and the cards nobody dug yet. */
  openNowMax: 40
});

/** The narrower point a dig left open, and what evidence or argument would settle it. */
export const DigStillOpenSchema = z.object({
  text: z.string().trim().min(1).max(DIG_RESULT_LIMITS.stillOpenMaxChars),
  would_settle: z.string().trim().min(1).max(DIG_RESULT_LIMITS.wouldSettleMaxChars)
}).strict();
export type DigStillOpen = z.infer<typeof DigStillOpenSchema>;

/**
 * What a dig's result rests on, worked out by code: SOURCES when at least one point it rests on was looked up (it cites a checked source),
 * REASONING otherwise. A page says "settled by reasoning, not checked on the web" from REASONING.
 */
export const DIG_RESULT_BASES = ["SOURCES", "REASONING"] as const;
export const DigResultBasisSchema = z.enum(DIG_RESULT_BASES);
export type DigResultBasis = z.infer<typeof DigResultBasisSchema>;

/** The optional members a read of a dig's result carries; a dig stored before them carries none. */
export const DigResultFields = {
  result: DigResultSchema.optional(),
  basis: DigResultBasisSchema.optional(),
  settled: z.string().trim().min(1).max(DIG_RESULT_LIMITS.settledMaxChars).optional(),
  still_open: DigStillOpenSchema.optional()
};

/** A fate that decides a path one way: it held up, or it fell. PARTLY_HELD and SET_ASIDE decide nothing. */
export const isDecisiveFate = (fate: string): boolean => fate === "HELD_UP" || fate === "FELL";

/**
 * THE RULE OF THE RESULT WORD, in this one place (the runner stores what it returns; nothing else decides it). In order, the first that
 * holds gives the word:
 *  1. a narrower point still open (kept after code's checks) → NARROWED;
 *  2. something settled (kept after code's checks) → SETTLED: the writer's checked sentence wins over code's "did not really change",
 *     since a dig that confirms what a path already said settles something without moving its words;
 *  3. a path the dig made from a card, whose fate decides it (HELD_UP or FELL) → SETTLED: the card was weighed and came out one way;
 *  4. the path really changed → NARROWED;
 *  5. otherwise → UNMOVED.
 * `reallyChanged` is code's measure (`pathReallyChanged`: a figure that appeared or went, or a fifth of the words): of the path's text
 * against the text it was written on; for a path made from a card, of its line and summary against the card's words, a decisive fate
 * counting as a change too. So a new path that only says the card again reads UNMOVED.
 */
export function digResultOf(input: Readonly<{ settled: string | null; stillOpen: DigStillOpen | null; reallyChanged: boolean;
  /** A path made from a card whose fate decides it (rule 3); absent: false. */
  newPathDecided?: boolean }>): DigResult {
  if (input.stillOpen !== null) return "NARROWED";
  if (input.settled !== null && input.settled.trim() !== "") return "SETTLED";
  if (input.newPathDecided === true) return "SETTLED";
  return input.reallyChanged ? "NARROWED" : "UNMOVED";
}

/**
 * A narrower point a dig left open is a place of its own: "open:<path ref>", the newest still-open point of that path. A dig of it
 * lands as a dig on that path (its rewrite, result and newer still-open point replace this one, the newest result deciding), and
 * its brief reads the point, what would settle it, and the path it hangs under.
 */
export const OPEN_POINT_PLACE_PREFIX = "open:";
const OPEN_POINT_PATH_REF = /^[\x21\x23-\x5b\x5d-\x7e]{1,150}$/u;
/** A still-open point's place, as `openPointPlaceOf` writes it. */
const OPEN_POINT_PLACE = /^open:[\x21\x23-\x5b\x5d-\x7e]{1,150}$/u;

/** The place of the newest still-open point under the path `under`; null when the reference cannot be a path's. */
export function openPointPlaceOf(under: string): string | null {
  return OPEN_POINT_PATH_REF.test(under) ? `${OPEN_POINT_PLACE_PREFIX}${under}` : null;
}

/** The path a still-open point's place names; null when the place names no still-open point. */
export function openPointPathOf(place: string): string | null {
  if (!place.startsWith(OPEN_POINT_PLACE_PREFIX)) return null;
  const ref = place.slice(OPEN_POINT_PLACE_PREFIX.length);
  return OPEN_POINT_PATH_REF.test(ref) ? ref : null;
}

/**
 * One thing that would change the answer NOW, as a read gives it: a narrower point a dig left open (`STILL_OPEN`, under the path the
 * dig wrote, `under` its reference, and `place` the place a dig of it sends, "open:<under>") or a card under the main question nobody
 * has dug yet (`CARD`, `place` its place on the map: "w" for what would change the answer, "o:<n>" for an objection). `place` on a
 * still-open point is absent only on an item a read wrote before it was kept.
 */
export const OpenNowItemSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("STILL_OPEN"), text: DigStillOpenSchema.shape.text, would_settle: DigStillOpenSchema.shape.would_settle,
    under: z.string().trim().min(1).max(160), place: z.string().regex(OPEN_POINT_PLACE).optional() }).strict(),
  z.object({ kind: z.literal("CARD"), place: z.string().trim().min(1).max(160), text: z.string().trim().min(1).max(4_000) }).strict()
]);
export type OpenNowItem = z.infer<typeof OpenNowItemSchema>;
export const OpenNowSchema = z.array(OpenNowItemSchema).max(DIG_RESULT_LIMITS.openNowMax);
export type OpenNow = z.infer<typeof OpenNowSchema>;

/**
 * What would change the answer now, worked out from what is stored, never by rewriting the first answer: every narrower point the digs
 * left open (the newest result of each path first, in the order given), then each card under the main question that no dig took, in
 * the order given. A card a dig took is gone: in its place stands the narrower point that dig left, if any. Pure.
 */
export function openNowOf(input: Readonly<{
  stillOpen: readonly Readonly<{ under: string; still_open: DigStillOpen }>[];
  cards: readonly Readonly<{ place: string; text: string }>[];
  dugPlaces: ReadonlySet<string>;
}>): OpenNow {
  const seen = new Set<string>();
  const items: OpenNowItem[] = [];
  for (const entry of input.stillOpen) {
    const key = `${entry.under.toLowerCase()}\u0000${entry.still_open.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const place = openPointPlaceOf(entry.under);
    items.push({ kind: "STILL_OPEN", text: entry.still_open.text, would_settle: entry.still_open.would_settle, under: entry.under,
      ...(place === null ? {} : { place }) });
  }
  for (const card of input.cards) {
    if (input.dugPlaces.has(card.place) || card.text.trim() === "") continue;
    items.push({ kind: "CARD", place: card.place, text: Array.from(card.text.trim()).slice(0, 4_000).join("") });
  }
  return items.slice(0, DIG_RESULT_LIMITS.openNowMax);
}

/**
 * A card under the main question a dig took (`place`: "w", "o:<n>" or a left-out path's id), the path it became (`position_ref`; absent
 * on a person's own debate, whose added path is named by the dig) and the word the dig's result gave it. The card itself is gone from
 * where it stood: the path stands in its place, and its narrower open point, if any, is in `open_now`.
 */
export const DugCardSchema = z.object({
  place: z.string().trim().min(1).max(160),
  position_ref: z.string().trim().min(1).max(160).optional(),
  result: DigResultSchema.optional()
}).strict();
export type DugCard = z.infer<typeof DugCardSchema>;
export const DugCardsSchema = z.array(DugCardSchema).max(DIG_RESULT_LIMITS.openNowMax);
