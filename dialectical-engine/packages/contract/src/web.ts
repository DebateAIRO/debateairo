import { z } from "zod";
import { BeforeStartIdSchema } from "./before-start.js";
import { DIG_RESULT_LIMITS, DigResultFields, DigResultSchema, DugCardsSchema, OpenNowSchema } from "./dig-result.js";
import { MENU_PATH_REF_PATTERN, START_STEP_LIMITS } from "@debateai/kernel";
import { ACCOUNT_MEMORY_LIMITS, DigLinkModeSchema, DigLinkPlaceSchema, DigLinkRecordSchema } from "./account-memory.js";
import { PublicDigCallsSchema } from "./call-counts.js";
import { CatalogLocaleCodeSchema } from "./locale.js";
import { STORY_RUNAWAY_LIMITS, StoryFateSchema } from "./story.js";
import { PublicRefusalReasonSchema } from "./refusal-reason.js";

/**
 * WEB SEARCH, DIG SUGGESTIONS AND INVESTIGATIONS (plan 2026-10-30 W1-6; owner answers of 30 Oct, OWNER-ANSWERS-2026-10-29
 * "Perplexity design round" to the end): the outside shapes the API serves and the V4 pages read. Every member that rides
 * an existing answer, ask or room read is OPTIONAL there, so every answer, ask and room read made before R22 reads exactly
 * as before. Later tasks fill these shapes (serve W3-3, W4-3; the API W3-2, W4-4, W5-1); they add no new ones.
 *
 * Owner rules these shapes hold:
 *  - a quote shown to people is at most 120 characters, cut at a word edge (`cutQuoteAtWordEdge`);
 *  - each quote comes with reader 1's one line about its page, written in the language the site is shown in (Q8);
 *  - never a grade or a score: reader grades stay inside the engine;
 *  - "Sure" needs a looked-up extract the server checked (`looked_up_checked` on the point); old debates have no flag and
 *    so get the new rule too (Q17);
 *  - "Add to researched" is read at once by readers 2 and 3, and the page shows the outcome (Q7);
 *  - dig suggestions come in four kinds, are combined and edited by the person, who may add their own view at any place
 *    (at most 3 combined on Free, Q19);
 *  - earlier report versions are kept when an investigation is reopened (Q5).
 *
 * The new dig model and the money rule (plan 2026-10-30-dig-model-revision.md, task W2-7; owner answers of 30-31 Oct,
 * OWNER-ANSWERS-2026-10-29.md "Dig model revision" and "How web money is spent") are at the end of this file.
 *
 * It imports only zod and the zod-only modules beside it (never ./index.js), for the module-cycle reason map-view.ts gives.
 */
/** Decision 29: how many questions the AI may add beside the purpose question (WEB_CONTRACT_LIMITS.clarifyQuestionsMax). */
const CLARIFY_QUESTIONS_MAX = 3;
export const WEB_CONTRACT_LIMITS = Object.freeze({
  /** Owner rule: every quote shown to people is at most 120 characters. */
  quoteMaxChars: 120,
  /**
   * Runaway guards (about 5-10 times what the AIs are asked for), as STORY_RUNAWAY_LIMITS are. The explanation is reader 1's page note:
   * up to three sentences since decision 8 of 31 Oct ("what it is, what it found, and what it leaves out").
   */
  explanationMaxChars: 2500,
  reasonMaxChars: 1000,
  titleMaxChars: 500,
  siteMaxChars: 253,
  linkMaxChars: 2048,
  suggestionTextMaxChars: 1000,
  pickTextMaxChars: 2000,
  /** Counts. */
  sourcesPerPointMax: 8,
  otherPagesPerPathMax: 100,
  suggestionsPerPathMax: 20,
  /** V4 start step, Task 79a: the points of the map one suggestion names (a path debate's). */
  suggestionPointsMax: 40,
  pathsMax: 8,
  /** A dig's picks: as many as the places one dig link can name (0131). Free is capped lower (FREE_DIG_PICKS_MAX). */
  digPicksMax: ACCOUNT_MEMORY_LIMITS.digPlacesMax,
  /** Owner answer Q19: on Free, a dig combines at most 3 picks (the same cap as Free's 3 choices). */
  freeDigPicksMax: 3,
  investigationDigsMax: ACCOUNT_MEMORY_LIMITS.digChildrenMax,
  reportVersionsMax: 100,
  /** A debate's place, time and purpose lines (decision 5): each one line, the person's own words or a catalogue sentence. */
  purposeLineMaxChars: 500,
  /** Decision 29: dynamic step 2. How many questions the AI may add beside the one about what the answer is for, and how long each part may be. */
  clarifyQuestionsMax: CLARIFY_QUESTIONS_MAX,
  /**
   * Intent first (plan 2026-12-21, Task 1): how many clarifying answers one ask may carry (and how many questions an earlier reading
   * may hold): the AI's questions, the purpose question, the care question and the outcome question. Was `clarifyQuestionsMax + 2`
   * (a widening only: every stored line still parses).
   */
  clarifyAnswersGivenMax: CLARIFY_QUESTIONS_MAX + 3,
  clarifyQuestionMaxChars: 200,
  clarifyAnswersMin: 2,
  clarifyAnswersMax: 4,
  clarifyAnswerMaxChars: 120,
  /** Design Document v2 (16b): the question said back in one sentence. Its parts, and how long a stretch of plain words may be. */
  clarifyRestatementPartsMax: 24,
  clarifyRestatementTextMaxChars: 500,
  /** The person's own angles on the ask page (step 2), each one line. */
  anglesMax: 5,
  /** The main answer's automatic versions served with it, newest last (decision 3). */
  mainAnswerVersionsMax: 200,
  /** A public debate's listed contributions (decision 13). */
  publicContributionsMax: 500,
  /** The points a public contribution lists on one of its dig's paths, and how long one may be. */
  publicPointsMax: 60,
  publicPointMaxChars: 4_000,
  /** The sources listed under one of a public dig's paths: the extracts its points cite, each once. */
  publicDigPathSourcesMax: 64,
  /** A public debate's report versions served with it (decisions 13, 16). */
  publicReportsMax: 200,
  /** The public debates the list of a person's private copies names at most (0264); past it the list says there are more. */
  privateCopyListMax: 50
});

/** Owner answer Q19: Free's cap on the picks one dig combines (WEB_CONTRACT_LIMITS.freeDigPicksMax). */
export const FREE_DIG_PICKS_MAX = WEB_CONTRACT_LIMITS.freeDigPicksMax;

/**
 * R22 (owner, 31 Oct: "top 3 pages for each chosen path, truly like a first debate"): the path_ref a dig's chosen path keeps its
 * searches, pages, top pages and pack under in the web store (0132), one per pick. It names no path of the dig's own map.
 */
export function digPickPathRef(pickNo: number): string {
  return `dig-pick-${String(pickNo)}`;
}
export function isDigPickPathRef(pathRef: string): boolean {
  return /^dig-pick-[0-9]{1,3}$/u.test(pathRef);
}

/** The ellipsis that marks where a quote was cut. */
const CUT_MARK = "…";

/**
 * The quote people see: the extract with its white space made single, and, when it is longer than `maxChars` characters
 * (Unicode characters, never split), cut after its last whole word with "…" (counted in the limit). A single word longer
 * than the limit is cut hard. A quote that is already short and clean comes back unchanged, so the cut is idempotent.
 */
export function cutQuoteAtWordEdge(text: string, maxChars: number = WEB_CONTRACT_LIMITS.quoteMaxChars): string {
  if (!Number.isInteger(maxChars) || maxChars < 2) throw new RangeError("WEB_QUOTE_LIMIT_INVALID");
  const clean = text.replace(/\s+/gu, " ").trim();
  const characters = Array.from(clean);
  if (characters.length <= maxChars) return clean;
  const room = characters.slice(0, maxChars - 1);
  // Cut mid-word unless the character after the room is a space: then go back to the last space inside the room.
  const lastSpace = characters[maxChars - 1] === " " ? room.length : room.lastIndexOf(" ");
  const kept = (lastSpace > 0 ? room.slice(0, lastSpace) : room).join("").replace(/[\s,;:\-–—]+$/u, "");
  return `${kept.length > 0 ? kept : room.join("")}${CUT_MARK}`;
}

/** A shown quote: 1-120 characters, already cut (single spaces, trimmed). */
const QuoteSchema = z.string().min(1)
  .refine((quote) => cutQuoteAtWordEdge(quote) === quote, { message: "WEB_QUOTE_NOT_CUT" });

/** Extract ids as the packs name them ("S2-3": path 2, extract 3); the arguing AIs put them in a point's locator. */
export const WEB_EXTRACT_ID_PATTERN = /^S[0-9]{1,4}-[0-9]{1,4}$/u;
/** Ids of pages and suggestions the server hands out (a uuid fits). */
export const WEB_REF_PATTERN = /^[A-Za-z0-9_-]{1,64}$/u;
const WebRefSchema = z.string().regex(WEB_REF_PATTERN);
/** A path is named by the opening position (root node id) that argued it, as story paths and the map view name it. */
export const PositionRefSchema = z.string().trim().min(1).max(160);

/**
 * A path a dig added to a public debate from a card under the main question is named after that card: "would change the answer"
 * ("w"), an objection ("o:<n>", its place in the answer's list) or a path left out before Start ("more-kp<nn>"), behind this prefix.
 * The name is derived, never random, so the page ties each card to the path dug from it, and one card adds one path. No other
 * reference of a public page holds a colon (story paths are node ids or b1..b8, a repeated one "<ref>#2"; a dig's own paths are its
 * own story's), so the prefix alone tells an added path from any other. A left-out path keeps the prefix too, though a private dig
 * names its added path by the item alone ("more-kp07"): then one test tells all the kinds apart from every other path.
 *
 * The fourth kind is no card but an open point of the page's answer (its end game) that belongs to no path. A place by number would move
 * with every update of the answer, so it is named by its own words: PUBLIC_OPEN_POINT_PLACE. Reworded, it is another point.
 */
export const PUBLIC_ADDED_PATH_PREFIX = "added:";
/**
 * An open point that belongs to no path: "op:" and the first 32 hex signs of the SHA-256 of its text (packages/serve `publicOpenPointPlaceOf`).
 * The server works it out from the page; the browser never makes one, and sends the point's place in the answer it shows instead.
 */
export const PUBLIC_OPEN_POINT_PLACE = /^op:[0-9a-f]{32}$/u;
/** The four kinds of place a path can be added from: the three kinds of card, by their places on the map, and an open point. */
const PUBLIC_ADDED_PATH_PLACE = new RegExp(`^(?:w|o:(?:0|[1-9][0-9]*)|more-${MENU_PATH_REF_PATTERN.source.replace(/^\^|\$$/gu, "")}|op:[0-9a-f]{32})$`, "u");
/** What a page's rows store as a path's reference (printable characters without a quote or a backslash, at most 150). */
const PUBLIC_STORED_REF = /^[\x21\x23-\x5b\x5d-\x7e]{1,150}$/u;

/** The added path's reference for the place it is dug from; null for a place that is none of the four kinds, or whose name would not fit. */
export function publicAddedPathRefOf(place: string): string | null {
  if (!PUBLIC_ADDED_PATH_PLACE.test(place)) return null;
  const ref = `${PUBLIC_ADDED_PATH_PREFIX}${place}`;
  return PUBLIC_STORED_REF.test(ref) ? ref : null;
}

/** The place an added path was dug from, a card's or an open point's; null when the reference names no added path. */
export function publicAddedPathPlaceOf(ref: string): string | null {
  if (!ref.startsWith(PUBLIC_ADDED_PATH_PREFIX)) return null;
  const place = ref.slice(PUBLIC_ADDED_PATH_PREFIX.length);
  return publicAddedPathRefOf(place) === ref ? place : null;
}

/** True when the reference names a path added from a card under the main question or from an open point that belongs to no path. */
export function isPublicAddedPathRef(ref: string): boolean {
  return publicAddedPathPlaceOf(ref) !== null;
}

/**
 * CARDS UNDER THE MAIN QUESTION OF A PUBLIC DEBATE, as a page reads them. Only a request that says it reads them (`READS_CARDS_QUERY`) gets
 * these members: a page of a release before them parses its reads strictly, and one unknown member would make its whole read fail.
 *  - `held_cards`: the places of the cards somebody is digging now, or whose path is about to reach the page. Never who, never how many people.
 *    A card in it cannot be dug: Start refuses it, so its button rests. Absent: the states could not be read just now, and nothing is claimed.
 *  - `joined_cards`: beside what a dig on several linked cards wrote: the places of all of THAT dig's cards, the one that names its path
 *    first. On the contribution that added the path (`added_path`), and on the owner's list of added paths, it says what the path was made
 *    from; on a later contribution, which other cards that dig took. Absent: a dig on one card. Two digs can land on one path with other
 *    cards beside the first, so which cards are taken is `dug_cards`, never a path's `joined_cards` alone.
 *  - `joined_count`: how many cards that dig put together, wherever `joined_cards` would stand. It stays when the person's account is gone,
 *    and `joined_cards` does not, so a page says how many from this and names them from the other. Absent: a dig on one card.
 *  - `dug_cards` on the owner's read: every card a dig took, with the path that stands in its place, as the page's own read has always said it.
 *  - `cards_link`: true while two to `LINKED_PUBLIC_CARDS_MAX` of these cards may be linked into one dig. Absent: not offered.
 */
export const READS_CARDS_QUERY = "reads_cards" as const;
/**
 * A page that also knows the open points of the answer as places a path is dug from says so with this word beside the one above. Only then does
 * `held_cards` name such a point ("op:…", PUBLIC_OPEN_POINT_PLACE: that it is taken, never by whom or with what words), and only then does the
 * owner's read hold the paths dug from them, and does the public page's answer say of each open point where a dig on it starts and which path it
 * lands on (`dig_place` and `dig_lands_on`, end-game.ts). A page of a release before parses its reads strictly and gets them as if there were none.
 */
export const READS_OPEN_POINTS_QUERY = "reads_points" as const;
/** Two to this many cards in one dig: what one path holds of a person's picks (START_STEP_LIMITS). */
export const LINKED_PUBLIC_CARDS_MAX = START_STEP_LIMITS.ownWordsAndPicksPerPathMax;
/**
 * THE ONE SWITCH of linked cards. False: a dig that names several cards under the main question of a public debate is refused as one was
 * before they could be linked, and no page is told that they can be. A release from before linked cards does not see the second card of a
 * running linked dig: in the minutes it still serves beside this one, a page of it lets someone dig that card too, which adds a second path
 * and loses nothing. Such a release cannot finish a linked dig, so while one runs, this release is not taken back for one of those.
 */
export const LINKED_PUBLIC_CARDS_OFFERED: boolean = true;
export const PublicCardPlaceSchema = z.string().max(160).refine((place) => publicAddedPathRefOf(place) !== null, { message: "a card under the main question" });
const JoinedCardsSchema = z.array(PublicCardPlaceSchema).min(2).max(LINKED_PUBLIC_CARDS_MAX);
const JoinedCountSchema = z.number().int().min(2).max(LINKED_PUBLIC_CARDS_MAX);
export const PublicCardsFields = {
  held_cards: z.array(PublicCardPlaceSchema).max(DIG_RESULT_LIMITS.openNowMax).optional(),
  cards_link: z.literal(true).optional()
};

/** How much of a page was read: the whole text, only a preview (Perplexity's short text), or an abstract page. */
export const WEB_READ_DEPTHS = ["WHOLE", "PREVIEW_ONLY", "ABSTRACT_ONLY"] as const;
export const WebReadDepthSchema = z.enum(WEB_READ_DEPTHS);
export type WebReadDepth = z.infer<typeof WebReadDepthSchema>;

/** Reader 1's note on a page (what it is, what it found and what it leaves out), in the site's language at the time (Q8). */
export const WebExplanationSchema = z.object({
  text: z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.explanationMaxChars),
  language: CatalogLocaleCodeSchema
}).strict();
export type WebExplanation = z.infer<typeof WebExplanationSchema>;

const PageFields = {
  title: z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.titleMaxChars).nullable(),
  site: z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.siteMaxChars),
  link: z.url({ protocol: /^https?$/u }).max(WEB_CONTRACT_LIMITS.linkMaxChars),
  read_depth: WebReadDepthSchema,
  explanation: WebExplanationSchema.nullable()
};

/**
 * One source under a point: a checked extract of a page we read, as people see it. `published_on` is the page's own date
 * when it has one. `fewer_readers` (only ever true) says fewer than the planned readers read the page (a reader failed).
 */
export const WebSourceSchema = z.object({
  extract_id: z.string().regex(WEB_EXTRACT_ID_PATTERN),
  quote: QuoteSchema,
  ...PageFields,
  published_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).nullable(),
  fewer_readers: z.literal(true).optional()
}).strict();
export type WebSource = z.infer<typeof WebSourceSchema>;

/**
 * "Add to researched" (Q7): READING while readers 2 and 3 read the page; then ADDS (with the checked quotes that joined
 * the path), ADDS_NOTHING, or FAILED (the page could not be read).
 */
export const WEB_RESEARCHED_STATES = ["READING", "ADDS", "ADDS_NOTHING", "FAILED"] as const;
export const WebResearchedSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("READING") }).strict(),
  z.object({ state: z.literal("ADDS"), sources: z.array(WebSourceSchema).min(1).max(WEB_CONTRACT_LIMITS.sourcesPerPointMax) }).strict(),
  z.object({ state: z.literal("ADDS_NOTHING") }).strict(),
  z.object({ state: z.literal("FAILED") }).strict()
]);
export type WebResearched = z.infer<typeof WebResearchedSchema>;

/** A page a path's search found outside its top pages: reader 1's line, never a grade; `researched` once it was added. */
export const WebOtherPageSchema = z.object({
  page_ref: WebRefSchema,
  ...PageFields,
  researched: WebResearchedSchema.optional()
}).strict();
export type WebOtherPage = z.infer<typeof WebOtherPageSchema>;

/**
 * A path's web search: SEARCHED; NO_SEARCH_PLANNED, with the planner's reason (null if its reply lost it); FAILED (the
 * search could not run: the debate went on without the web); NOT_ON_PLAN (Free never searches); SWITCHED_OFF (the web
 * search setting was off, Q16).
 */
export const WEB_SEARCH_STATUSES = ["SEARCHED", "NO_SEARCH_PLANNED", "FAILED", "NOT_ON_PLAN", "SWITCHED_OFF"] as const;
export const WebSearchStatusSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("SEARCHED") }).strict(),
  z.object({ status: z.literal("NO_SEARCH_PLANNED"), reason: z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.reasonMaxChars).nullable() }).strict(),
  z.object({ status: z.literal("FAILED") }).strict(),
  z.object({ status: z.literal("NOT_ON_PLAN") }).strict(),
  z.object({ status: z.literal("SWITCHED_OFF") }).strict()
]);
export type WebSearchStatus = z.infer<typeof WebSearchStatusSchema>;

/**
 * The four kinds of dig suggestion (owner, 30 Oct): contradicting parts, undocumented parts, parts that need more web
 * search, and what would help the main question from this path, for or against (written by one small AI call per path,
 * Q6). Only the last names a side.
 */
export const DIG_SUGGESTION_KINDS = ["CONTRADICTING", "UNDOCUMENTED", "NEEDS_MORE_WEB", "HELPS_MAIN_QUESTION"] as const;
export const DigSuggestionKindSchema = z.enum(DIG_SUGGESTION_KINDS);
export type DigSuggestionKind = z.infer<typeof DigSuggestionKindSchema>;
export const DigSuggestionSideSchema = z.enum(["FOR", "AGAINST"]);

/**
 * One dig suggestion on a path: its text (the person may edit it before digging) and the map places it rests on.
 * V4 start step, Task 79a (owner answer Q18 A: code finds overlapping dig picks): on a path debate's suggestions only, `points`
 * names the points of the map (node ids) it rests on, so the page can see two picks resting on one point, with no AI call.
 * Absent on every R22 suggestion and on a set stored before it, which still parses.
 */
export const DigSuggestionSchema = z.object({
  suggestion_id: WebRefSchema,
  kind: DigSuggestionKindSchema,
  side: DigSuggestionSideSchema.nullable(),
  text: z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.suggestionTextMaxChars),
  places: z.array(DigLinkPlaceSchema).min(1).max(ACCOUNT_MEMORY_LIMITS.digPlacesMax),
  points: z.array(z.string().min(1).max(160)).max(WEB_CONTRACT_LIMITS.suggestionPointsMax).optional()
}).strict().superRefine((suggestion, context) => {
  if ((suggestion.kind === "HELPS_MAIN_QUESTION") !== (suggestion.side !== null)) {
    context.addIssue({ code: "custom", message: "only a 'helps the main question' suggestion names a side, and it always does" });
  }
});
export type DigSuggestion = z.infer<typeof DigSuggestionSchema>;

/** The web part of one path: its search, the other pages found, and its dig suggestions. Pages exist only if it searched. */
export const WebPathSchema = z.object({
  position_ref: PositionRefSchema,
  search: WebSearchStatusSchema,
  other_pages: z.array(WebOtherPageSchema).max(WEB_CONTRACT_LIMITS.otherPagesPerPathMax),
  suggestions: z.array(DigSuggestionSchema).max(WEB_CONTRACT_LIMITS.suggestionsPerPathMax),
  /** The AI could not make suggestions for this path this time (its call failed); absent: it offered what `suggestions` holds. */
  suggestions_failed: z.literal(true).optional()
}).strict().superRefine((path, context) => {
  // A path whose searches found pages no reader could read is FAILED (it went on without the web) and still lists them, so the
  // person may add one to be read now.
  if (path.search.status !== "SEARCHED" && path.search.status !== "FAILED" && path.other_pages.length > 0) {
    context.addIssue({ code: "custom", message: "only a path whose searches found pages lists other pages" });
  }
});
export type WebPath = z.infer<typeof WebPathSchema>;

/** `Answer.web`: one entry per path, each path once. */
export const AnswerWebSchema = z.object({
  paths: z.array(WebPathSchema).max(WEB_CONTRACT_LIMITS.pathsMax)
}).strict().superRefine((web, context) => {
  if (new Set(web.paths.map((path) => path.position_ref)).size !== web.paths.length) {
    context.addIssue({ code: "custom", message: "each path is listed once" });
  }
});
export type AnswerWeb = z.infer<typeof AnswerWebSchema>;

/** POST body of "Add to researched": the path and one of its other pages. The answer is READING. */
export const ResearchedAddRequestSchema = z.object({ position_ref: PositionRefSchema, page_ref: WebRefSchema }).strict();
export type ResearchedAddRequest = z.infer<typeof ResearchedAddRequestSchema>;
export const ResearchedAddedSchema = z.object({ state: z.literal("READING") }).strict();
export type ResearchedAdded = z.infer<typeof ResearchedAddedSchema>;
/**
 * W4-4: the 409 of "Add to researched", nothing charged and nothing kept. NOT_NOW: the debate is still running (its map is not settled).
 * WAITS_FOR_RESET: the day, week or month is full, and new starts wait for its reset (the money rule, point 4). NOT_ON_PLAN: Free reads no added page.
 */
export const RESEARCHED_REFUSALS = ["WEB_RESEARCHED_NOT_NOW", "WEB_RESEARCHED_WAITS_FOR_RESET", "WEB_RESEARCHED_NOT_ON_PLAN"] as const;
export const ResearchedRefusedSchema = z.object({ error: z.enum(RESEARCHED_REFUSALS), message: z.enum(RESEARCHED_REFUSALS) }).strict();
export type ResearchedRefused = z.infer<typeof ResearchedRefusedSchema>;

/**
 * One pick a dig is made of: a suggestion the person chose (its text as sent, edited or not; the server compares it with
 * the stored suggestion) or the person's own view (OWN_VIEW, no suggestion), each at a place on the parent's map. One
 * search is planned per pick (Q9).
 */
export const DigPickSchema = z.object({
  kind: z.enum([...DIG_SUGGESTION_KINDS, "OWN_VIEW"]),
  suggestion_id: WebRefSchema.nullable(),
  place: DigLinkPlaceSchema,
  text: z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.pickTextMaxChars)
}).strict().superRefine((pick, context) => {
  if ((pick.kind === "OWN_VIEW") !== (pick.suggestion_id === null)) {
    context.addIssue({ code: "custom", message: "a suggestion pick names its suggestion; the person's own view names none" });
  }
});
export type DigPick = z.infer<typeof DigPickSchema>;

/**
 * `AskRequest.parent`: the ask is a dig of `parent_run_id` (the server checks the person owns it), at `places` on its map,
 * a quick or thorough look (row D decision 5), made of `picks` (absent from a page that sends none). The server writes
 * the dig link (0131) at start. Free combines at most FREE_DIG_PICKS_MAX picks; the server enforces it.
 */
export const AskParentSchema = z.object({
  parent_run_id: z.uuid(),
  places: z.array(DigLinkPlaceSchema).max(ACCOUNT_MEMORY_LIMITS.digPlacesMax),
  mode: DigLinkModeSchema,
  picks: z.array(DigPickSchema).min(1).max(WEB_CONTRACT_LIMITS.digPicksMax).optional(),
  /**
   * The box "Keep this dig private" ticked on the author's own map of their own public debate: the dig goes on the author's private copy
   * of it, as a public page's `keep_private` does. Only for a parent the server itself finds is the author's own run on a public debate;
   * anywhere else it is refused as a malformed request (never ignored, never made public instead). Absent or false: today's dig.
   */
  keep_private: z.boolean().optional(),
  /**
   * The end game, stage 2: the page showed the open point this dig starts from as one only the person sees (`EndGame.open[].dig.only_you`). The
   * page only repeats it: the server works it out again at Start, and where the two differ the dig is refused as from an old page, before a
   * charge. It stands beside one such place alone; beside anything else the ask is malformed. Absent: not said.
   */
  only_you: z.literal(true).optional(),
  /**
   * The page told the person that this dig stays private, because their own page holds a private dig of theirs (`Answer.holds_private_dig`),
   * or knew that the public page is hidden or not there, and said nothing of public.
   * The server decides that itself, whatever is sent; with this it never starts the dig on the public page instead: it refuses, and nothing starts.
   */
  stays_private: z.literal(true).optional()
}).strict();
export type AskParent = z.infer<typeof AskParentSchema>;

/**
 * Room read (Q2): KEPT = one reserve is kept back so the person can always close an investigation;
 * BLOCKED = a closing found no credits left, so everything waits until the full window's reset (`resets_at`).
 */
export const RoomReserveSchema = z.enum(["KEPT", "BLOCKED"]);
export type RoomReserve = z.infer<typeof RoomReserveSchema>;

/**
 * A dig's share of today (Q14, the owner-approved exception to I6): a percentage in steps of 5, 0-100, only on a room
 * read asked for a dig. A dig that costs anything shows at least 5; one over the whole day shows 100 (the room then says
 * FULL).
 */
export const DigSharePercentSchema = z.number().int().min(0).max(100).multipleOf(5);

/**
 * The typical share shown before a new question or a dig starts: what similar finished runs usually take, and the most they
 * rarely go past, each in tenths of a percent (12 is 1.2%; 0 for nothing, otherwise 1 to 1000), of the person's month and,
 * on a plan with a day, of today. `month_high_permille` is never below `month_permille`, nor the day's high below its own.
 * From the expected figure (packages/budget expected-estimate.ts) also its low member (`month_low_permille`, and the day's with the
 * day) and its `basis`: MEASURED from five or more finished debates of its kind, or FIRST, a first estimate the page says as a range
 * ("between low and high"). An older server sends neither, and the page reads it as today's sentence.
 */
const SharePermilleSchema = z.number().int().min(0).max(1000);
export const ExpectedBasisSchema = z.enum(["MEASURED", "FIRST"]);
export const TypicalShareSchema = z.object({
  month_permille: SharePermilleSchema,
  month_high_permille: SharePermilleSchema,
  day_permille: SharePermilleSchema.optional(),
  day_high_permille: SharePermilleSchema.optional(),
  month_low_permille: SharePermilleSchema.optional(),
  day_low_permille: SharePermilleSchema.optional(),
  basis: ExpectedBasisSchema.optional()
}).strict().superRefine((share, context) => {
  if (share.month_high_permille < share.month_permille) {
    context.addIssue({ code: "custom", path: ["month_high_permille"], message: "the high share is never below the typical one" });
  }
  if ((share.day_permille === undefined) !== (share.day_high_permille === undefined)) {
    context.addIssue({ code: "custom", path: ["day_permille"], message: "a day's typical and high shares come together" });
  } else if (share.day_permille !== undefined && share.day_high_permille! < share.day_permille) {
    context.addIssue({ code: "custom", path: ["day_high_permille"], message: "the high share is never below the typical one" });
  }
  if (share.month_low_permille !== undefined && share.month_low_permille > share.month_permille) {
    context.addIssue({ code: "custom", path: ["month_low_permille"], message: "the low share is never above the typical one" });
  }
  if (share.day_low_permille !== undefined && (share.day_permille === undefined || share.day_low_permille > share.day_permille)) {
    context.addIssue({ code: "custom", path: ["day_low_permille"], message: "a day's low share comes with its day and is never above its typical one" });
  }
});

/**
 * What a debate or dig was expected to take of its owner's month, as the person was shown it before Start (stored with the run, step
 * 0243): the typical, low and high shares in tenths of a percent, and its basis. Never an amount of money.
 */
export const RunQuotaExpectedSchema = z.object({
  basis: ExpectedBasisSchema,
  month_permille: SharePermilleSchema,
  month_low_permille: SharePermilleSchema,
  month_high_permille: SharePermilleSchema
}).strict().superRefine((expected, context) => {
  if (expected.month_low_permille > expected.month_permille || expected.month_high_permille < expected.month_permille) {
    context.addIssue({ code: "custom", path: ["month_permille"], message: "low <= typical <= high" });
  }
});
export type RunQuotaExpected = z.infer<typeof RunQuotaExpectedSchema>;
export type TypicalShare = z.infer<typeof TypicalShareSchema>;

/** The share of `dayLimitMicros` that `digEstimateMicros` takes, rounded half up to the nearest 5%, within 5-100 when > 0. */
export function digSharePercent(digEstimateMicros: number, dayLimitMicros: number): number {
  if (!Number.isSafeInteger(digEstimateMicros) || digEstimateMicros < 0
    || !Number.isSafeInteger(dayLimitMicros) || dayLimitMicros <= 0) {
    throw new RangeError("DIG_SHARE_INPUT_INVALID");
  }
  if (digEstimateMicros === 0) return 0;
  // Steps of 5% are twentieths: round(estimate * 20 / limit), half up, in integers.
  const twentieths = Math.floor((digEstimateMicros * 40 + dayLimitMicros) / (dayLimitMicros * 2));
  return Math.min(100, Math.max(5, twentieths * 5));
}

/** One closing ("Write my report") of an investigation: its report version and how its report stands. */
export const InvestigationClosingSchema = z.object({
  report_version: z.number().int().positive(),
  closed_at: z.iso.datetime(),
  report: z.enum(["WRITING", "READY", "FAILED"]),
  answer_id: z.string().min(1).nullable()
}).strict();
export type InvestigationClosing = z.infer<typeof InvestigationClosingSchema>;

/**
 * An investigation: a debate and all its digs, one budget unit. OPEN until the person closes it (never automatically);
 * a dig reopens it. Every closing is kept, oldest first, versions 1, 2, 3…; the last is the current report, and only it
 * may still be writing.
 */
export const DebateInvestigationSchema = z.object({
  investigation_id: z.uuid(),
  root_run_id: z.uuid(),
  state: z.enum(["OPEN", "CLOSED"]),
  digs: z.array(DigLinkRecordSchema).max(WEB_CONTRACT_LIMITS.investigationDigsMax),
  closings: z.array(InvestigationClosingSchema).max(WEB_CONTRACT_LIMITS.reportVersionsMax)
}).strict().superRefine((investigation, context) => {
  if (investigation.state === "CLOSED" && investigation.closings.length === 0) {
    context.addIssue({ code: "custom", message: "a closed investigation has a closing" });
  }
  if (investigation.closings.some((closing, at) => closing.report_version !== at + 1)) {
    context.addIssue({ code: "custom", message: "report versions are 1, 2, 3… in order" });
  }
  if (investigation.closings.slice(0, -1).some((closing) => closing.report === "WRITING")) {
    context.addIssue({ code: "custom", message: "only the latest report may still be writing" });
  }
});
export type DebateInvestigation = z.infer<typeof DebateInvestigationSchema>;

/**
 * POST body of "Write my report": the route names the investigation. `email_report`: the person ticked "Email me the report as
 * a PDF when it is ready", so the report version this press starts or joins is mailed to them once it is ready. Absent or false:
 * no mail (a second press that ticked nothing keeps a first press's wish).
 */
export const InvestigationCloseRequestSchema = z.object({ email_report: z.boolean().optional() }).strict();

// ---------------------------------------------------------------------------------------------------------------------
// The new dig model (plan 2026-10-30-dig-model-revision.md, task W2-7; owner answers of 30 Oct, "Dig model revision").
// A dig runs a short follow-up debate and then ONE writer call rewrites the parent path (checked by a second AI): its new
// text, "What the dig changed", what became of it, the lines and fates of the dig's own paths, and, when the dig carries
// the person's own words, the verdict "Your point of view". The dig keeps its points and its answer text; only its story
// is dropped (Q-D13). The main answer is not rewritten by a dig: the map counts the paths changed since it was written.
// Digs nest: the first debate is level 0, a dig of it level 1, and so on to DIG_LEVEL_MAX. Picks stay on one path (Q-D1).
// There is no person-written search words box: what is sent to the web search stays the planner's decision.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The deepest dig level (owner Q-D12: fixed in code; moving it is a release). Level 0 is the first debate. This is how many
 * digs sit above a debate, never how far one debate's argument tree grows (a separate bound, declared once in index.ts).
 * The database check of migration 0134 uses the same literal, pinned equal to this constant by an architecture test.
 * Declared in a frozen table, as WEB_CONTRACT_LIMITS' counts are, and named once below (FREE_DIG_PICKS_MAX's pattern).
 */
const DIG_LEVELS = Object.freeze({ max: 10 });
export const DIG_LEVEL_MAX: number = DIG_LEVELS.max;
export const DigLevelSchema = z.number().int().min(0).max(DIG_LEVEL_MAX);
/** A dig's own level: 1 to DIG_LEVEL_MAX (level 0 is the first debate, which is no dig). */
const DugLevelSchema = z.number().int().min(1).max(DIG_LEVEL_MAX);

/** Whether a debate at `level` may be dug further: every level below DIG_LEVEL_MAX may; the deepest offers no "Dig here too". */
export function canDigFromLevel(level: number): boolean {
  if (!DigLevelSchema.safeParse(level).success) throw new RangeError("DIG_LEVEL_INVALID");
  return level < DIG_LEVEL_MAX;
}

/** The 409 body of an ask that would go past DIG_LEVEL_MAX (two quick clicks): nothing was started and nothing charged. */
export const DIG_TOO_DEEP = "DIG_TOO_DEEP" as const;
export const DigTooDeepSchema = z.object({
  error: z.literal(DIG_TOO_DEEP),
  message: z.literal(DIG_TOO_DEEP),
  level_max: z.literal(DIG_LEVEL_MAX)
}).strict();
export type DigTooDeep = z.infer<typeof DigTooDeepSchema>;

/**
 * R22 W3-8: the 400 body of a dig whose places and picks are not all on ONE path of the parent's map (owner Q-D1): a dig
 * only combines picks from the same path. Nothing was started and nothing charged.
 */
export const DIG_PICKS_ONE_PATH = "DIG_PICKS_ONE_PATH" as const;
export const DigPicksOnePathSchema = z.object({
  error: z.literal(DIG_PICKS_ONE_PATH),
  message: z.literal(DIG_PICKS_ONE_PATH)
}).strict();
export type DigPicksOnePath = z.infer<typeof DigPicksOnePathSchema>;

/**
 * The end game, stage 2: the 400 body of a dig, or of its brief, from an open point of the answer (`EndGamePlace`) that is not there any more: the
 * page is older than the answer. Nothing was started and nothing charged.
 */
export const DIG_OPEN_POINT_GONE = "DIG_OPEN_POINT_GONE" as const;
export const DigOpenPointGoneSchema = z.object({
  error: z.literal(DIG_OPEN_POINT_GONE),
  message: z.literal(DIG_OPEN_POINT_GONE)
}).strict();
export type DigOpenPointGone = z.infer<typeof DigOpenPointGoneSchema>;

/** R22 W3-8: the 400 body of a Free dig combining more than FREE_DIG_PICKS_MAX picks (owner Q19): nothing started or charged. */
export const DIG_FREE_PICKS_MAX = "DIG_FREE_PICKS_MAX" as const;
export const DigFreePicksMaxSchema = z.object({
  error: z.literal(DIG_FREE_PICKS_MAX),
  message: z.literal(DIG_FREE_PICKS_MAX),
  picks_max: z.literal(FREE_DIG_PICKS_MAX)
}).strict();
export type DigFreePicksMax = z.infer<typeof DigFreePicksMaxSchema>;

/** Runaway guards for the rewrite's texts (about 5-10 times what the writer is asked for), as STORY_RUNAWAY_LIMITS are. */
export const DIG_MODEL_LIMITS = Object.freeze({
  lineMaxChars: STORY_RUNAWAY_LIMITS.positionLineMaxChars,
  summaryMaxChars: 4000,
  /** Draft 5.1 (approved): "What the dig changed" is one to three plain sentences. */
  whatChangedSentencesMax: 3,
  sentenceMaxChars: 1000,
  reasonMaxChars: WEB_CONTRACT_LIMITS.reasonMaxChars,
  /** A path's rewrites: at most one per dig of the investigation. */
  rewritesPerPathMax: WEB_CONTRACT_LIMITS.investigationDigsMax
});

const LineSchema = z.string().trim().min(1).max(DIG_MODEL_LIMITS.lineMaxChars);
const SentenceSchema = z.string().trim().min(1).max(DIG_MODEL_LIMITS.sentenceMaxChars);

/** A path's text as people see it: its line, a short summary, and what became of it (the story's four fates). */
export const PathTextSchema = z.object({
  line: LineSchema,
  summary: z.string().trim().min(1).max(DIG_MODEL_LIMITS.summaryMaxChars),
  fate: StoryFateSchema
}).strict();
export type PathText = z.infer<typeof PathTextSchema>;

/** One of the dig's own paths, as the rewrite call wrote it (owner Q-D2): its line and what became of it. */
export const DigPathLineSchema = z.object({
  position_ref: PositionRefSchema,
  line: LineSchema,
  fate: StoryFateSchema
}).strict();
export type DigPathLine = z.infer<typeof DigPathLineSchema>;

/**
 * "Your point of view" (draft 5.3, approved): whether the person's own words helped this path (or also the main question),
 * did not help, or could not be settled by the dig, with the AI's one-sentence reason. `own_words` are the person's own
 * texts the dig carried (their own view, their edit of a suggestion), quoted above the line. The page picks the line from
 * the outcome and scope; an AI never writes the line itself.
 */
export const POINT_OF_VIEW_OUTCOMES = ["HELPED", "DID_NOT_HELP", "NOT_SETTLED"] as const;
export const POINT_OF_VIEW_SCOPES = ["PATH", "MAIN_QUESTION"] as const;
export const PointOfViewVerdictSchema = z.object({
  outcome: z.enum(POINT_OF_VIEW_OUTCOMES),
  scope: z.enum(POINT_OF_VIEW_SCOPES),
  reason: z.string().trim().min(1).max(DIG_MODEL_LIMITS.reasonMaxChars),
  own_words: z.array(z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.pickTextMaxChars)).min(1).max(WEB_CONTRACT_LIMITS.digPicksMax)
}).strict();
export type PointOfViewVerdict = z.infer<typeof PointOfViewVerdictSchema>;

/**
 * W4-8 (owner Q-D3): the four trust words, the V4 page's codes (row D decision 2) in the order its bar shows them, and the
 * ONE rule that gives a point its word. The page places every point with it (apps/ui/lib/v4/trust.ts) and the server works
 * out a rewritten path's words with it (packages/serve/src/path-rewrites.ts), so the two never differ:
 *   the position of a path whose fate is FELL    → DIDNT_HOLD / FELL
 *   no second-AI review                          → no word yet (counted apart)
 *   dispute                                      → STILL_ARGUED / DISPUTED
 *   cannot-assess                                → STILL_ARGUED / COULD_NOT_CHECK
 *   agree, by the writer's own company           → no word; the grey mark SAME_COMPANY_AGREED (counted apart)
 *   agree, not FRESH                             → SURE_FOR_CASE / AGREED_BUT_DATED
 *   agree, REASONING                             → SURE_FOR_CASE / ARGUED_AND_AGREED
 *   agree, LOOKED_UP, the server's checked flag  → SURE / WEB_CHECKED_AND_AGREED (never on Free)
 *   agree, otherwise                             → SURE_FOR_CASE / LOOKED_UP_AND_AGREED
 * The flag (`looked_up_checked`) is the server's: true only when the point's locator is a checked extract of the debate
 * that holds the point. The rule reads no number of the engine.
 */
export const TRUST_WORDS = ["SURE", "SURE_FOR_CASE", "STILL_ARGUED", "DIDNT_HOLD"] as const;
export type TrustWord = (typeof TRUST_WORDS)[number];
export const TrustWordSchema = z.enum(TRUST_WORDS);
/** Why the rule gave a point its word (each has its own plain line on the page). */
export const TRUST_RULE_BASES = [
  "WEB_CHECKED_AND_AGREED", "LOOKED_UP_AND_AGREED", "ARGUED_AND_AGREED", "AGREED_BUT_DATED", "DISPUTED", "COULD_NOT_CHECK", "FELL"
] as const;
export type TrustRuleBasis = (typeof TRUST_RULE_BASES)[number];
/**
 * The grey marks: what a point with no trust word may still say. SAME_COMPANY_AGREED: an AI checked it and agreed, but that AI is of
 * the company whose AI wrote it, so the point is neither "Sure" nor "Still argued", and it is not a point nobody checked either. Never
 * a trust word: it is no part of the bar, and no path or answer takes its word from it.
 */
export const TRUST_MARKS = ["SAME_COMPANY_AGREED"] as const;
export type TrustMark = (typeof TRUST_MARKS)[number];
export const TrustMarkSchema = z.enum(TRUST_MARKS);
/** The company whose AI wrote or checked a point, as its lineage names it; null or absent: it cannot be read. */
type PointCompany = Readonly<{ maker: string }> | null | undefined;
/**
 * A point as the rule reads it: the second AI's review, how fresh it is, how it is known and the server's checked flag, with the
 * company of the AI that wrote it and of the AI that checked it (a served point carries both).
 */
export type TrustRulePoint = Readonly<{
  review: Readonly<{ outcome: string; reviewer_lineage?: PointCompany }> | null;
  staleness_state: string;
  way_of_knowing: string;
  looked_up_checked?: boolean | undefined;
  maker_lineage?: PointCompany;
}>;
/** `mark` is there only on a point with no trust word that carries a grey mark. */
export type TrustPlaced = Readonly<{ trust: TrustWord | null; basis: TrustRuleBasis | null; mark?: TrustMark }>;

/**
 * Whether the company whose AI wrote the point also checked it; false for a point nobody checked. Two companies that can be read answer
 * it by themselves, in every debate: the database takes a check by the writer's own company only in a debate whose receipt says one
 * company, so a debate of several companies has none, and a one-company dig's points are told apart wherever they are shown. A company
 * that cannot be read counts as the writer's own when the point's debate ran on one company (`oneCompany`, its receipt's fact).
 */
export function checkedBySameCompany(point: Pick<TrustRulePoint, "review" | "maker_lineage">, oneCompany: boolean): boolean {
  if (point.review === null) return false;
  const writer = point.maker_lineage?.maker ?? "";
  const checker = point.review.reviewer_lineage?.maker ?? "";
  return writer === "" || checker === "" ? oneCompany : writer === checker;
}

/**
 * A point's trust word. `free`: its debate ran on Free (never "Sure"); `fell`: it is the position of a path that FELL;
 * `oneCompany`: its debate ran on the AIs of one company. What decides is who checked THIS point (`checkedBySameCompany`): a point the
 * writer's own company agreed with has no word and the grey mark, never "Sure", "Sure, for the case named" or "Still argued"; a point
 * another company checked follows the rule as always, in a one-company debate too. A dispute or a check that could not tell leaves the
 * point still argued, whoever checked.
 */
export function trustOfPoint(point: TrustRulePoint, where: Readonly<{ free: boolean; fell: boolean; oneCompany?: boolean }>): TrustPlaced {
  if (where.fell) return { trust: "DIDNT_HOLD", basis: "FELL" };
  const review = point.review;
  if (review === null) return { trust: null, basis: null };
  if (review.outcome === "dispute") return { trust: "STILL_ARGUED", basis: "DISPUTED" };
  if (review.outcome === "cannot-assess") return { trust: "STILL_ARGUED", basis: "COULD_NOT_CHECK" };
  if (checkedBySameCompany(point, where.oneCompany === true)) return { trust: null, basis: null, mark: "SAME_COMPANY_AGREED" };
  if (point.staleness_state !== "FRESH") return { trust: "SURE_FOR_CASE", basis: "AGREED_BUT_DATED" };
  if (point.way_of_knowing === "REASONING") return { trust: "SURE_FOR_CASE", basis: "ARGUED_AND_AGREED" };
  if (point.way_of_knowing === "LOOKED_UP" && point.looked_up_checked === true && !where.free) {
    return { trust: "SURE", basis: "WEB_CHECKED_AND_AGREED" };
  }
  return { trust: "SURE_FOR_CASE", basis: "LOOKED_UP_AND_AGREED" };
}

/**
 * What AIs of another company checked in a debate one company's AIs wrote, once one could be reached again and took over the checks still
 * to come. ANSWER: the main answer as it was served, whatever else; SOME: something else of it (a point, a path's answer, the story),
 * while the answer's own check is not made yet or was made by the writers' own company. Read from the recorded checks at each read.
 */
export const OtherCompanyCheckedSchema = z.enum(["SOME", "ANSWER"]);
export type OtherCompanyChecked = z.infer<typeof OtherCompanyCheckedSchema>;

/** A debate ran on Free when its web part has a path NOT_ON_PLAN (Free never searches): its points are never "Sure". */
export function webRanOnFree(web: Readonly<{ paths: readonly Readonly<{ search: Readonly<{ status: string }> }>[] }> | null | undefined): boolean {
  return (web?.paths ?? []).some((path) => path.search.status === "NOT_ON_PLAN");
}

/**
 * A public debate's "how sure" mix (design frames LibraryPublic and PublicDebate; owner, 30 Nov 2026): how many of its published
 * points carry each trust word, and how many no second AI checked (counted apart, never drawn in the bar). `same_company_agreed`: how
 * many only an AI of the writer's own company checked, and agreed with (the grey mark SAME_COMPANY_AGREED); they are in no other count,
 * and the member is absent when there is none. The public list's row
 * (`PublicDebateSummary.trust_counts`, apps/api/src/publications.ts) and the debate's own page (apps/ui/lib/v4/publicMap.ts) both
 * take it from `publicTrustCounts` below, so a row and the page it opens never show two mixes. Counts only: never a point, a
 * score or a model.
 */
export const PublicTrustCountsSchema = z.object({
  sure: z.number().int().nonnegative(),
  sure_for_case: z.number().int().nonnegative(),
  still_argued: z.number().int().nonnegative(),
  didnt_hold: z.number().int().nonnegative(),
  unchecked: z.number().int().nonnegative(),
  same_company_agreed: z.number().int().positive().optional()
}).strict();
export type PublicTrustCounts = z.infer<typeof PublicTrustCountsSchema>;

/** A story path, a contribution's path or a dig's own path, as the public rule reads it: which position, and what became of it. */
type PublicFatedPath = Readonly<{ position_ref: string; fate: string }>;
/**
 * What the public rule reads of a public debate (PublicDebate carries all of it; this file never imports ./index.js): the
 * published tree, the short story's paths and the contributions made since, oldest first (as the API serves them).
 */
export type PublicTrustSource = Readonly<{
  answer: Readonly<{ tree_included?: boolean | undefined; nodes?: readonly (TrustRulePoint & Readonly<{ node_id: string }>)[] | undefined }>;
  story_short?: Readonly<{ paths: readonly PublicFatedPath[] }> | undefined;
  contributions?: readonly (PublicFatedPath & Readonly<{
    update_ref?: string | undefined;
    own_rewrite?: boolean | undefined;
    on_ref?: string | null | undefined;
    dig_paths?: readonly PublicFatedPath[] | undefined;
    added_path?: boolean | undefined;
  }>)[] | undefined;
  /** The debate ran on the AIs of one company (added by the API at each read, from its receipt): read only for a point whose companies cannot be. */
  one_company?: true | undefined;
}>;

/**
 * The positions of a public debate's story paths whose newest fate is FELL: each path at its newest text, the contributions read
 * oldest first, a contribution landing on the dig it names (`on_ref`) before the debate's own paths, as the public page lays them
 * out (apps/ui/lib/v4/publicPage.ts publicPathViews). Only the debate's own paths count: a dig's path is not a published point, nor is a
 * path a dig added from a card under the main question, though it is laid out as the page does, so the digs on it land under it.
 */
export function publicFellPositions(debate: PublicTrustSource): ReadonlySet<string> {
  type Fated = { ref: string; fate: string };
  const paths: Fated[] = (debate.story_short?.paths ?? []).map((path) => ({ ref: path.position_ref, fate: path.fate }));
  const added: Fated[] = [];
  const digs: { ref: string | null; paths: Fated[] }[] = [];
  for (const contribution of debate.contributions ?? []) {
    const ref = contribution.position_ref;
    if (contribution.added_path === true && ![...paths, ...added].some((own) => own.ref === ref)) added.push({ ref, fate: contribution.fate });
    const path = digs.find((dig) => dig.ref === contribution.on_ref)?.paths.find((own) => own.ref === ref)
      ?? paths.find((own) => own.ref === ref) ?? added.find((own) => own.ref === ref) ?? digs.flatMap((dig) => dig.paths).find((own) => own.ref === ref);
    if (path === undefined) continue;
    // A dig's own rewrite opens a dig (its own paths), under which a later contribution may land.
    if (contribution.own_rewrite === true || (contribution.dig_paths?.length ?? 0) > 0) {
      digs.push({ ref: contribution.update_ref ?? null, paths: (contribution.dig_paths ?? []).map((own) => ({ ref: own.position_ref, fate: own.fate })) });
    }
    path.fate = contribution.fate;
  }
  return new Set(paths.filter((path) => path.fate === "FELL").map((path) => path.ref));
}

const PUBLIC_TRUST_KEYS: Readonly<Record<TrustWord, Exclude<keyof PublicTrustCounts, "unchecked" | "same_company_agreed">>> = {
  SURE: "sure", SURE_FOR_CASE: "sure_for_case", STILL_ARGUED: "still_argued", DIDNT_HOLD: "didnt_hold"
};

/**
 * The ONE counting rule of a public debate's mix: every published point once (the first copy of a node id), worded by
 * `trustOfPoint`; a point no second AI checked is counted apart, and so is one only the writer's own company agreed with. A public snapshot carries no web part, so whether its debate
 * ran on Free cannot be read: "Sure" rests on the server's own checked flag, which a Free debate never has, so the rule counts
 * it as not Free. A point is "fell" when it is the position of a path whose newest fate is FELL (publicFellPositions). A debate the
 * read marks one-company (`one_company`) counts "Sure" only a point another company checked (`trustOfPoint`'s limit). Null
 * when the debate was published without its tree: nothing was published to count.
 */
export function publicTrustCounts(debate: PublicTrustSource): PublicTrustCounts | null {
  if (debate.answer.tree_included !== true) return null;
  const fell = publicFellPositions(debate);
  const counts = { sure: 0, sure_for_case: 0, still_argued: 0, didnt_hold: 0, unchecked: 0 };
  let sameCompanyAgreed = 0;
  const seen = new Set<string>();
  for (const node of debate.answer.nodes ?? []) {
    if (seen.has(node.node_id)) continue;
    seen.add(node.node_id);
    const { trust, mark } = trustOfPoint(node, { free: false, fell: fell.has(node.node_id), oneCompany: debate.one_company === true });
    if (mark === "SAME_COMPANY_AGREED") sameCompanyAgreed += 1;
    else if (trust === null) counts.unchecked += 1;
    else counts[PUBLIC_TRUST_KEYS[trust]] += 1;
  }
  return sameCompanyAgreed === 0 ? counts : { ...counts, same_company_agreed: sameCompanyAgreed };
}

/** A point named by the rewrite (a node id, as the answer's points are named). */
const RewritePointRefSchema = z.string().trim().min(1).max(160);
/**
 * W4-8: the points a rewrite rests on, at most: "What the dig changed" has at most three sentences, each resting on at most
 * 40 points (the writer's answer form); and the points a rewritten path counts: its own (a story path names at most 40)
 * plus those.
 */
const REWRITE_RESTS_ON_MAX = DIG_MODEL_LIMITS.whatChangedSentencesMax * 40;
const REWRITE_TRUST_POINTS_MAX = REWRITE_RESTS_ON_MAX + 40;
/**
 * One point a rewritten path counts, with its trust word (null: no second AI checked it, counted apart). `mark`: on a point with no word
 * that an AI of its writer's own company agreed with, so it is counted apart from the unchecked ones too; absent on every other point.
 */
export const RewritePointTrustSchema = z.object({
  node_id: RewritePointRefSchema,
  word: TrustWordSchema.nullable(),
  mark: TrustMarkSchema.optional()
}).strict().refine((point) => point.mark === undefined || point.word === null, { message: "a grey mark is on a point with no trust word" });
export type RewritePointTrust = z.infer<typeof RewritePointTrustSchema>;

/**
 * A rewrite's states: WRITING (the dig is done, the path is being rewritten), READY or READY_WITH_RESERVATION (the checker
 * passed it, or the last round left a reservation), FAILED (the path keeps its text; the report reads the dig directly).
 */
export const PATH_REWRITE_STATES = ["WRITING", "READY", "READY_WITH_RESERVATION", "FAILED"] as const;
export type PathRewriteState = (typeof PATH_REWRITE_STATES)[number];

/** Every rewrite names the dig that made it, its level, and when the dig finished (rewrites follow that order). */
const RewriteBase = {
  rewrite_id: WebRefSchema,
  dig_run_id: z.uuid(),
  dig_level: DugLevelSchema,
  dig_finished_at: z.iso.datetime(),
  /**
   * Decision 2 of 31 Oct: DIG, a dig of this path; CHILD_PATH, a path below really changed, so this one was rewritten too (paid by the
   * person who dug). Absent: a rewrite from before the tree climbed, always a dig's. The contributor names a public debate's digger
   * (`contributor` null: "a contributor", the name went).
   */
  cause: z.enum(["DIG", "CHILD_PATH"]).optional(),
  contributor: z.string().trim().min(1).nullable().optional()
};

/** A finished rewrite: the new text, what the dig changed, the fate it had before, the verdict (or none), the dig's paths. */
function finishedRewrite<S extends "READY" | "READY_WITH_RESERVATION">(state: S) {
  return z.object({
    ...RewriteBase,
    state: z.literal(state),
    rewritten_at: z.iso.datetime(),
    /** False: "The dig didn't change this path." (its "what the dig changed" is still shown). Worked out by code. */
    changed: z.boolean(),
    text: PathTextSchema,
    what_changed: z.array(SentenceSchema).min(1).max(DIG_MODEL_LIMITS.whatChangedSentencesMax),
    fate_before: StoryFateSchema,
    view: PointOfViewVerdictSchema.nullable(),
    dig_paths: z.array(DigPathLineSchema).max(WEB_CONTRACT_LIMITS.pathsMax),
    /**
     * W4-8 (Q-D3): the points "What the dig changed" rests on, by node id: the path's own and the dig's. Absent on a
     * rewrite served before W4-8; a rewrite stored before it rests on none.
     */
    rests_on: z.array(RewritePointRefSchema).max(REWRITE_RESTS_ON_MAX).optional(),
    /**
     * W4-8 (Q-D3): every point the rewritten path now counts, with its trust word, worked out by code (`trustOfPoint`):
     * its own points first, each "Sure" only by a checked extract of the debate the path is on, then the dig's points the
     * rewrite rests on, each "Sure" only by a checked extract of the dig. Words only, never a number. Absent: the page
     * places the path's own points itself, as for a path no dig rewrote.
     */
    trust: z.array(RewritePointTrustSchema).max(REWRITE_TRUST_POINTS_MAX).optional(),
    /**
     * What the dig gave back, on a dig's own rewrite stored with them (./dig-result.ts): its result word (code's), what it settled and the
     * narrower point it left open. Absent on a rewrite stored before them and on a row a change climbed up from below.
     */
    ...DigResultFields,
    /**
     * Migration 0260: the rewrite was served with no check, because the second AI that checks it could never be asked (our own size line kept
     * the call from being sent): the page says "A second AI could not check this answer." Absent: checked, or a server older than it.
     */
    not_checked: z.literal(true).optional(),
    /**
     * The dig that rewrote it ran on the AIs of one company (its own receipt's `one_company` member, read at each read), so nothing calls what
     * it found confirmed. Last and optional: absent on every other rewrite, and from a server older than it.
     */
    one_company: z.literal(true).optional()
  }).strict();
}

/** One rewrite of a path by one dig. Only a finished rewrite carries text; a writing or failed one leaves the path's. */
/**
 * 0197: what a dig's rewrite that has not finished means to the person: DELAYED (a failure on our side, kept for a later try or another
 * attempt: nothing is lost) or NOT_FINISHED (no attempt is left, or none can help). Absent: writing as usual, or a rewrite served before 0197.
 */
export const PATH_REWRITE_RETRY = ["DELAYED", "NOT_FINISHED"] as const;
export const PathRewriteSchema = z.discriminatedUnion("state", [
  z.object({ ...RewriteBase, state: z.literal("WRITING"), retry: z.literal("DELAYED").optional() }).strict(),
  finishedRewrite("READY"),
  finishedRewrite("READY_WITH_RESERVATION"),
  z.object({ ...RewriteBase, state: z.literal("FAILED"), failed_at: z.iso.datetime(), retry: z.enum(PATH_REWRITE_RETRY).optional() }).strict()
]).superRefine((rewrite, context) => {
  const settledAt = rewrite.state === "WRITING" ? null : rewrite.state === "FAILED" ? rewrite.failed_at : rewrite.rewritten_at;
  if (settledAt !== null && Date.parse(settledAt) < Date.parse(rewrite.dig_finished_at)) {
    context.addIssue({ code: "custom", message: "a rewrite settles after its dig finished" });
  }
  if (rewrite.state !== "READY" && rewrite.state !== "READY_WITH_RESERVATION") return;
  if (!rewrite.changed && rewrite.fate_before !== rewrite.text.fate) {
    context.addIssue({ code: "custom", message: "a rewrite that changed nothing keeps the path's fate" });
  }
  if (new Set(rewrite.dig_paths.map((path) => path.position_ref)).size !== rewrite.dig_paths.length) {
    context.addIssue({ code: "custom", message: "each of the dig's paths is listed once" });
  }
  if (rewrite.rests_on !== undefined && new Set(rewrite.rests_on).size !== rewrite.rests_on.length) {
    context.addIssue({ code: "custom", message: "each point a rewrite rests on is named once" });
  }
  if (rewrite.trust !== undefined && new Set(rewrite.trust.map((point) => point.node_id)).size !== rewrite.trust.length) {
    context.addIssue({ code: "custom", message: "each point a rewritten path counts is counted once" });
  }
});
export type PathRewrite = z.infer<typeof PathRewriteSchema>;

const isFinished = (rewrite: PathRewrite): rewrite is Extract<PathRewrite, { state: "READY" | "READY_WITH_RESERVATION" }> =>
  rewrite.state === "READY" || rewrite.state === "READY_WITH_RESERVATION";

/**
 * One path of an answer and its rewrites, newest last (in the order their digs finished; each based on the one before).
 * `current` is the newest finished rewrite's text, or null while no dig has rewritten the path (the story's line stands).
 * `changed_below` (only ever true): a deeper dig changed a path inside this path's dig (owner Q-D5: marked, not rewritten).
 */
export const PathRewritesSchema = z.object({
  position_ref: PositionRefSchema,
  current: PathTextSchema.nullable(),
  history: z.array(PathRewriteSchema).max(DIG_MODEL_LIMITS.rewritesPerPathMax),
  changed_below: z.literal(true).optional()
}).strict().superRefine((path, context) => {
  if (path.history.length === 0 && path.changed_below !== true) {
    context.addIssue({ code: "custom", message: "a path is listed when a dig rewrote it or changed something below it" });
  }
  if (path.history.some((rewrite, at) => at > 0 && Date.parse(rewrite.dig_finished_at) < Date.parse(path.history[at - 1]!.dig_finished_at))) {
    context.addIssue({ code: "custom", message: "rewrites go in the order their digs finished" });
  }
  if (new Set(path.history.map((rewrite) => rewrite.rewrite_id)).size !== path.history.length
    || new Set(path.history.map((rewrite) => rewrite.dig_run_id)).size !== path.history.length) {
    context.addIssue({ code: "custom", message: "each rewrite and each dig appears once in a path's history" });
  }
  const finished = path.history.filter(isFinished);
  if (finished.some((rewrite, at) => at > 0 && rewrite.fate_before !== finished[at - 1]!.text.fate)) {
    context.addIssue({ code: "custom", message: "each rewrite is based on the one before it" });
  }
  const newest = finished.at(-1);
  const current = path.current;
  const matches = newest === undefined ? current === null
    : current !== null && current.line === newest.text.line && current.summary === newest.text.summary && current.fate === newest.text.fate;
  if (!matches) context.addIssue({ code: "custom", message: "the current text is the newest finished rewrite's, or null when none" });
});
export type PathRewrites = z.infer<typeof PathRewritesSchema>;

/**
 * "Paths changed since the answer was written" (owner Q-D11): how many paths have a finished rewrite newer than the first
 * answer (`since_report_version` null) or than the latest report (its version).
 */
export const PathsChangedSinceSchema = z.object({
  count: z.number().int().min(0).max(WEB_CONTRACT_LIMITS.pathsMax),
  since_report_version: z.number().int().positive().nullable()
}).strict();
export type PathsChangedSince = z.infer<typeof PathsChangedSinceSchema>;

/** `Answer.path_rewrites`: each rewritten (or changed-below) path once, and the "changed since" count. */
export const AnswerPathRewritesSchema = z.object({
  paths: z.array(PathRewritesSchema).max(WEB_CONTRACT_LIMITS.pathsMax),
  changed_since: PathsChangedSinceSchema
}).strict().superRefine((rewrites, context) => {
  if (new Set(rewrites.paths.map((path) => path.position_ref)).size !== rewrites.paths.length) {
    context.addIssue({ code: "custom", message: "each path is listed once" });
  }
  if (rewrites.changed_since.count > rewrites.paths.filter((path) => path.history.some(isFinished)).length) {
    context.addIssue({ code: "custom", message: "only a path with a finished rewrite counts as changed" });
  }
});
export type AnswerPathRewrites = z.infer<typeof AnswerPathRewritesSchema>;

/**
 * Who wrote a pick the dig carried: an AI suggestion chosen as it was, the person's edit of one, or the person's own view.
 * The verdict shows when the dig carries the person's own words (owner Q-D4): their own view or their edited suggestion.
 */
export const DIG_PICK_AUTHORS = ["AI_SUGGESTION", "PERSON_EDITED", "PERSON_OWN_VIEW"] as const;
export const DugPickSchema = z.object({
  kind: z.enum([...DIG_SUGGESTION_KINDS, "OWN_VIEW"]),
  place: DigLinkPlaceSchema,
  text: z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.pickTextMaxChars),
  by: z.enum(DIG_PICK_AUTHORS)
}).strict().superRefine((pick, context) => {
  if ((pick.kind === "OWN_VIEW") !== (pick.by === "PERSON_OWN_VIEW")) {
    context.addIssue({ code: "custom", message: "the person's own view, and only it, is a pick of kind OWN_VIEW" });
  }
});
export type DugPick = z.infer<typeof DugPickSchema>;

/**
 * How long after a dig's rewrite is written its page keeps reading the answer for the AI's suggestions on the dig's own paths.
 * They are asked once the rewrite is stored, one call per path, all at once; each call makes at most 3 tries of at most 240 s
 * (the rewrite writer's bound), so by 12 minutes every path has its set, or its call failed and the path keeps an empty set. The
 * extra minute covers the reads and writes around the calls and the page's own 15-second reading pace. A test holds this at or
 * above the writer's bound.
 */
export const DIG_SUGGESTIONS_WATCH_MS = 13 * 60_000;

/**
 * `Answer.dig`, on a dig's own answer: what it dug (its parent, the path it rewrites, the places, its level, its picks)
 * and its rewrite of that path (whose `dig_paths` are the dig's own paths with their lines and fates). A dig of an open
 * question hanging under the main question rewrites no path (`position_ref` and `rewrite` null).
 * `suggestions_pending`: present (true) while the AI's suggestions for the dig's own paths may still arrive: its rewrite is
 * finished and was written less than DIG_SUGGESTIONS_WATCH_MS ago, it is on a paid plan below the deepest level, and one of the
 * paths its rewrite names has no set of suggestions yet (an empty set counts as a set). The page reads the answer again while it
 * is there.
 */
export const AnswerDigSchema = z.object({
  parent_run_id: z.uuid(),
  position_ref: PositionRefSchema.nullable(),
  places: z.array(DigLinkPlaceSchema).max(ACCOUNT_MEMORY_LIMITS.digPlacesMax),
  level: DugLevelSchema,
  picks: z.array(DugPickSchema).max(WEB_CONTRACT_LIMITS.digPicksMax),
  rewrite: PathRewriteSchema.nullable(),
  suggestions_pending: z.literal(true).optional()
}).strict().superRefine((dig, context) => {
  const rewrite = dig.rewrite;
  if (dig.suggestions_pending === true && (rewrite === null || !isFinished(rewrite))) {
    context.addIssue({ code: "custom", message: "suggestions are pending only after a finished rewrite" });
  }
  if (rewrite === null) return;
  if (dig.position_ref === null) context.addIssue({ code: "custom", message: "only a dig of a path rewrites it" });
  if (rewrite.dig_level !== dig.level) context.addIssue({ code: "custom", message: "a dig's rewrite is of the dig's own level" });
  if (!isFinished(rewrite)) return;
  const ownWords = dig.picks.filter((pick) => pick.by !== "AI_SUGGESTION").map((pick) => pick.text);
  const view = rewrite.view;
  if ((view !== null) !== (ownWords.length > 0)
    || (view !== null && JSON.stringify(view.own_words) !== JSON.stringify(ownWords))) {
    context.addIssue({ code: "custom", message: "the verdict is there exactly when a pick carries the person's own words, quoting them in order" });
  }
});
export type AnswerDig = z.infer<typeof AnswerDigSchema>;

// ---------------------------------------------------------------------------------------------------------------------
// The money rule (owner, 31 Oct, "How web money is spent"): no worst-case hold before a start; the estimate is shown as a
// share of today; running work is never stopped by the day or week, and what it uses past them is borrowed from the next
// day or week (the page says so); new starts wait for the day or week reset; the month is the wall: the running debate's
// planned calls and searches pause, and the person presses Continue once the month resets (true resume, nothing paid twice).
// ---------------------------------------------------------------------------------------------------------------------

/** Room read: new questions and digs wait for `resets_at` (a full person day, week or month); running work goes on. */
export const RoomNewStartsSchema = z.enum(["BLOCKED_UNTIL_RESET"]);
export type RoomNewStarts = z.infer<typeof RoomNewStartsSchema>;

/**
 * Usage read: running work went past a day or week window, so part of the NEXT window's allowance was used to finish it.
 * `percent` is that part, a whole share of the next window; `next_window_starts_at` is when that lower window starts. The
 * month is never borrowed from.
 */
export const UsageBorrowSchema = z.object({
  scope: z.enum(["PERSON_DAY", "PERSON_WEEK"]),
  run_ref: z.string().min(1),
  percent: z.number().int().min(1).max(100),
  next_window_starts_at: z.iso.datetime()
}).strict();
export type UsageBorrow = z.infer<typeof UsageBorrowSchema>;

/** The usage read's borrow notices: each (window, run) once. */
export const UsageBorrowsSchema = z.array(UsageBorrowSchema).max(20)
  .refine((borrows) => new Set(borrows.map((borrow) => `${borrow.scope} ${borrow.run_ref}`)).size === borrows.length,
    { message: "each window and run is named once" });

/**
 * Run read: the running debate reached the month wall, so its remaining planned AI calls and searches are paused.
 * `until` is that month's reset. `can_continue` is true whenever the person's month has room, which is at the reset at
 * the latest and before it when the month gained room (a larger plan): the page then offers Continue.
 */
export const MonthPauseSchema = z.object({
  until: z.iso.datetime(),
  can_continue: z.boolean()
}).strict();
export type MonthPause = z.infer<typeof MonthPauseSchema>;

/** POST body of Continue on a month-paused debate; the route names the run. Finished work is never paid again. */
export const RunContinueRequestSchema = z.object({}).strict();
export const RunContinuedSchema = z.object({ state: z.literal("CONTINUING") }).strict();
export type RunContinued = z.infer<typeof RunContinuedSchema>;
/** Continue pressed while the month has no room: refused, nothing changed; `until` is the month's reset. */
export const RUN_PAUSED_UNTIL_RESET = "RUN_PAUSED_UNTIL_RESET" as const;
export const RunContinueRefusedSchema = z.object({
  error: z.literal(RUN_PAUSED_UNTIL_RESET),
  message: z.literal(RUN_PAUSED_UNTIL_RESET),
  until: z.iso.datetime()
}).strict();
export type RunContinueRefused = z.infer<typeof RunContinueRefusedSchema>;
/**
 * V4 start step, Task 57f (the owner's 7 Nov answers): the same Continue on the person's own FAILED debate. A failed debate it cannot continue
 * (erased, a stop the person caused, a spending wall, set aside by an upload, a step's tries used up) is refused with RUN_NOT_CONTINUABLE; a
 * continuable one with no room left for the rest (the person's quota or the site's day) with RUN_CONTINUE_NO_ROOM. Nothing changed either way.
 */
export const RUN_NOT_CONTINUABLE = "RUN_NOT_CONTINUABLE" as const;
export const RUN_CONTINUE_NO_ROOM = "RUN_CONTINUE_NO_ROOM" as const;
export const RunNotContinuedSchema = z.object({
  error: z.enum([RUN_NOT_CONTINUABLE, RUN_CONTINUE_NO_ROOM]),
  message: z.enum([RUN_NOT_CONTINUABLE, RUN_CONTINUE_NO_ROOM])
}).strict().refine((refused) => refused.error === refused.message, { message: "the message names the refusal" });
export type RunNotContinued = z.infer<typeof RunNotContinuedSchema>;

/**
 * POST /v1/runs/{id}/cancel: the person takes back their own debate or dig while it waits for its turn. It never starts, and nothing is taken
 * for it. `question_kept`: the question it was started from is back under "Not started yet", with its answers. A second press answers the same.
 */
export const RunCancelRequestSchema = z.object({}).strict();
export const RunCancelledSchema = z.object({ state: z.literal("CANCELLED"), question_kept: z.boolean() }).strict();
export type RunCancelled = z.infer<typeof RunCancelledSchema>;
/** Refused, nothing changed: it had started (STARTED: it goes on), or it was closed for another reason, which its own page says (CLOSED). */
export const RUN_NOT_WAITING = "RUN_NOT_WAITING" as const;
export const RunNotCancelledSchema = z.object({
  error: z.literal(RUN_NOT_WAITING), message: z.literal(RUN_NOT_WAITING), state: z.enum(["STARTED", "CLOSED"])
}).strict();
export type RunNotCancelled = z.infer<typeof RunNotCancelledSchema>;

// ---------------------------------------------------------------------------------------------------------------------
// The owner's changes of 31 Oct 2026 (plan 2026-10-31-r22-owner-changes.md): the shapes the lanes fill. Every member that rides an ask,
// an answer or a public snapshot is OPTIONAL there, so everything made before reads exactly as before.
// ---------------------------------------------------------------------------------------------------------------------

const PurposeLineSchema = z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.purposeLineMaxChars);

/**
 * Decision 29: one clarifying question the person answered, as asked and as answered.
 * V4 start step, Task 50b (owner answer Q4; "Goal in answer": "Always say it"): `cares`, on the answer to "What do you care about most?"
 * (the clarifying call's `cares` question, an offered or a typed answer), set by the page at Start; the run reads a stated goal from it,
 * never from the words. Absent on every other answer, and on every line stored before (a widening only).
 * Design Document v2 (16b; owner answer of 17 Nov 2026: "apply them"): `assumed`, on an answer the person did not give: the answer the
 * reading assumed for a question they left as it was, sent by the page at Start while the sentence that shows it is on screen. The
 * question's own text never says it (the page writes only the person's answers into the question), so the investigation reads it as a
 * line of its own (`purposeLinesUnsaid`). An assumed answer is never a stated goal: it never carries `cares`. Absent on every answer
 * the person gave, and on every line stored before (a widening only).
 * Intent first (plan 2026-12-21, Task 1): `result`, on an answer to the outcome question ("What should the answer give you?") that asks
 * for a usable thing (a recipe, a plan), and `brief`, the one sentence saying what must be written out for that thing to be complete
 * (the outcome question's brief for the answer, or the person's own words for a typed one). A brief only rides a result answer, and a
 * result answer is never the care question's stated goal. Neither is ever written into the question (`purposeAnswerSentence` reads the
 * question and the answer only). Absent on every other answer, and on every line stored before (a widening only).
 */
export const PurposeAnswerSchema = z.object({ question: PurposeLineSchema, answer: PurposeLineSchema, cares: z.literal(true).optional(),
  assumed: z.literal(true).optional(), result: z.literal(true).optional(), brief: PurposeLineSchema.optional() }).strict()
  .refine((answer) => answer.assumed !== true || answer.cares !== true, { message: "an assumed answer is not a stated goal", path: ["cares"] })
  .refine((answer) => answer.brief === undefined || answer.result === true,
    { message: "a brief belongs to an answer that asks for a result", path: ["brief"] })
  .refine((answer) => answer.result !== true || answer.cares !== true, { message: "a stated goal is not a result", path: ["result"] });
export type PurposeAnswer = z.infer<typeof PurposeAnswerSchema>;

/**
 * Decision 5 and decision 29: what the person said about their question at step 2. New debates carry `answers` (the AI's clarifying questions
 * and the person's answers, the one about what the answer is for among them), `matters` and `angles` (the person's own words: an angle stays a
 * thing to investigate). `place`, `time` and `purpose` are the first shape: nothing writes them any more, and what was stored that way stays
 * readable. Stored encrypted, written at the ask, passed to every rewrite, answer update and report. An old debate has none.
 * V4 start step, Task 76d (owner answer Q4): `answers` has room for the answer to "What do you care about most?" too (a widening only:
 * every stored line still parses).
 * Intent first (plan 2026-12-21, Task 1): `answers` has room for the outcome question's answer too (`clarifyAnswersGivenMax`), and
 * `harm` is the clarifying call's mark that acting on a wrong answer could harm the person's health, legal position or money, carried
 * to the stored run. It is a mark on the lines, not a line: alone it does not make lines. Absent on every line stored before.
 */
export const PurposeLinesSchema = z.object({
  place: PurposeLineSchema.optional(),
  time: PurposeLineSchema.optional(),
  purpose: PurposeLineSchema.optional(),
  answers: z.array(PurposeAnswerSchema).min(1).max(WEB_CONTRACT_LIMITS.clarifyAnswersGivenMax).optional(),
  matters: PurposeLineSchema.optional(),
  angles: z.array(PurposeLineSchema).min(1).max(WEB_CONTRACT_LIMITS.anglesMax).optional(),
  harm: z.literal(true).optional()
}).strict().refine((lines) => lines.place !== undefined || lines.time !== undefined || lines.purpose !== undefined
  || lines.answers !== undefined || lines.matters !== undefined || lines.angles !== undefined,
{ message: "at least one line" });
export type PurposeLines = z.infer<typeof PurposeLinesSchema>;

/** Intent first (Task 1): whether the clarifying call marked the question as one where a wrong answer could harm the person. */
export function purposeLinesHarm(lines: PurposeLines | null | undefined): boolean {
  return lines?.harm === true;
}

/** Intent first (Task 1): whether the person's answers ask for a usable thing (an answer carries `result`). */
export function purposeLinesAskForResult(lines: PurposeLines | null | undefined): boolean {
  return (lines?.answers ?? []).some((answer) => answer.result === true);
}

/** Intent first (Task 1): what the result must hold: the brief of the first answer with `result`, else that answer's own words; null without one. */
export function resultBriefOf(lines: PurposeLines | null | undefined): string | null {
  const asked = (lines?.answers ?? []).find((answer) => answer.result === true);
  return asked === undefined ? null : asked.brief ?? asked.answer;
}

/**
 * Intent first (plan 2026-12-21, Task 10): the answers a clarifying reply assumed, as Start sends them for a person who answered none of
 * its questions ("Just answer it", where the server itself asks the clarifying call). First the outcome question's own assumed answer
 * (its `assumed`, counted from 1), with `result` and its brief when that brief is not null; then, in the sentence's order, the answer
 * each part of the sentence assumes for its question (the purpose, the care question, the AI's own), once per question; the part for
 * the outcome question is that question's answer already. Each marked `assumed`, never `cares`; each text one line within a purpose
 * line's length. None for a NONE reply, an outcome question with no assumed answer (the harm rule may leave it none) or no sentence.
 * They are the answers the page's Start sends for a person who changes nothing on step 2 (apps/ui/lib/v4/readRestatement.ts).
 */
export function assumedPurposeAnswersOf(reply: AskClarifyResponse): PurposeAnswer[] {
  if (reply.source !== "AI") return [];
  const line = (text: string): string => text.replace(/\s+/gu, " ").trim().slice(0, WEB_CONTRACT_LIMITS.purposeLineMaxChars).trim();
  const assumed: PurposeAnswer[] = [];
  const seen = new Set<string>();
  const add = (questionText: string, answerText: string | undefined, brief: string | null): void => {
    const question = line(questionText);
    const answer = line(answerText ?? "");
    if (question.length === 0 || answer.length === 0 || seen.has(question)) return;
    seen.add(question);
    const briefLine = brief === null ? "" : line(brief);
    assumed.push({ question, answer, assumed: true, ...(briefLine.length === 0 ? {} : { result: true as const, brief: briefLine }) });
  };
  const outcome = reply.outcome;
  if (outcome?.assumed !== undefined) add(outcome.text, outcome.answers[outcome.assumed - 1], outcome.briefs[outcome.assumed - 1] ?? null);
  for (const part of reply.restatement?.parts ?? []) {
    if (!("about" in part) || part.about === "outcome") continue;
    const asked = part.about === "purpose" ? reply.purpose : part.about === "cares" ? reply.cares : reply.questions[part.about];
    if (asked !== undefined) add(asked.text, asked.answers[part.assumed], null);
  }
  return assumed.slice(0, WEB_CONTRACT_LIMITS.clarifyAnswersGivenMax);
}

/** One answered question as the AIs and the person read it, added to the question: "Where? Bucharest." Its ending fits the script it is in. */
export function purposeAnswerSentence(answer: PurposeAnswer): string {
  const said = answer.answer.trim();
  const closed = /[.!?…。！？؟।]$/u.test(said) ? said : `${said}${/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(said) ? "。" : "."}`;
  return `${answer.question.trim()} ${closed}`;
}

/**
 * The stored lines the question's own text does not already say, in the order they were added. New debates say every one of them in
 * `question_line`, so this is empty for them unless the words were changed after step 2 (the language pop-up's rewrite); the question check
 * and the later AIs read whatever is left here, so nothing the person said is lost and nothing is read twice.
 *
 * V4 start step, Task 36 (read-d3): with `answersSaid`, the line already says every answer (the v2 page writes each one into the
 * question as a sentence, which the person may then reword or take out), so `answers` are left out as said; the other lines are read
 * as before. Without it, today's lines, byte for byte.
 * Design Document v2 (16b): an `assumed` answer is one the page never wrote into the question, so it is read as a line of its own
 * even with `answersSaid`; that is how an assumption the person left unchanged reaches the question check and the investigation.
 */
export function purposeLinesUnsaid(questionLine: string, lines: PurposeLines | null | undefined,
  options?: Readonly<{ answersSaid?: true }>): readonly string[] {
  if (lines === null || lines === undefined) return Object.freeze([]);
  const answers = (lines.answers ?? []).filter((answer) => options?.answersSaid !== true || answer.assumed === true).map(purposeAnswerSentence);
  const all = [lines.place, lines.time, lines.purpose, ...answers, lines.matters, ...(lines.angles ?? [])];
  return Object.freeze(all.filter((line): line is string => line !== undefined && !questionLine.includes(line)));
}

/**
 * The text the question check reads: the question, then each stored line it does not already say. The question alone when there are none.
 * V4 start step, Task 36 (read-d3): `answersSaid` is passed on to `purposeLinesUnsaid` (the answers count as said); without it, today's bytes.
 * Task 48: here beside `purposeLinesUnsaid` (apps/api/src/purpose-lines.ts re-exports it), so a path debate's web planners read the very
 * text the question check reads.
 */
export function questionWithPurposeLines(questionLine: string, lines: PurposeLines | null | undefined,
  options?: Readonly<{ answersSaid?: true }>): string {
  const added = purposeLinesUnsaid(questionLine, lines, options);
  return added.length === 0 ? questionLine : `${questionLine}\n\n${added.join("\n")}`;
}

/**
 * The stored lines in the later AIs' three material fields (`place`, `time`, `purpose`; field names are code's vocabulary, outside every
 * contract's seal, and no sealed instruction names them, so no new version is needed). First-shape lines stay in their own fields as they
 * always were. Decision 29's lines the question does not already say go in `purpose`, one per line, after a first-shape purpose.
 */
export function purposeLinesMaterial(questionLine: string, lines: PurposeLines | null | undefined):
Readonly<{ place: string | null; time: string | null; purpose: string | null }> {
  if (lines === null || lines === undefined) return Object.freeze({ place: null, time: null, purpose: null });
  const later = purposeLinesUnsaid(questionLine, { ...(lines.answers === undefined ? {} : { answers: lines.answers }),
    ...(lines.matters === undefined ? {} : { matters: lines.matters }), ...(lines.angles === undefined ? {} : { angles: lines.angles }) });
  const purpose = [...(lines.purpose === undefined ? [] : [lines.purpose]), ...later];
  return Object.freeze({ place: lines.place ?? null, time: lines.time ?? null, purpose: purpose.length === 0 ? null : purpose.join("\n") });
}

const ClarifyTextSchema = z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.clarifyQuestionMaxChars);
const ClarifyAnswerSchema = z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.clarifyAnswerMaxChars);

/**
 * Decision 29: one question to the person, with the answers to choose from. "Other" is the page's own, never the AI's.
 * V4 start step, Task 76d (owner answer Q5; version 2 of the call, asked since 17 Nov inside the sealed version 3): `sentences`, the small AI's own sentence
 * for each answer, in the person's voice ("I mean the next 25 years."), exactly one per answer and in the same order; `about_place`, on
 * the one question that asks where (the page puts the site's country first among its answers). Both are absent from a version 1 reply.
 */
const ClarifyQuestionShape = {
  text: ClarifyTextSchema,
  answers: z.array(ClarifyAnswerSchema).min(WEB_CONTRACT_LIMITS.clarifyAnswersMin).max(WEB_CONTRACT_LIMITS.clarifyAnswersMax),
  sentences: z.array(ClarifyTextSchema).min(WEB_CONTRACT_LIMITS.clarifyAnswersMin).max(WEB_CONTRACT_LIMITS.clarifyAnswersMax).optional(),
  about_place: z.literal(true).optional()
};
const oneSentencePerAnswer = (question: Readonly<{ answers: readonly string[]; sentences?: readonly string[] | undefined }>): boolean =>
  question.sentences === undefined || question.sentences.length === question.answers.length;
export const ClarifyQuestionSchema = z.object(ClarifyQuestionShape).strict().refine(oneSentencePerAnswer,
  { message: "one sentence per answer", path: ["sentences"] });
export type ClarifyQuestion = z.infer<typeof ClarifyQuestionSchema>;

/**
 * Intent first (plan 2026-12-21, Task 1): the outcome question, "What should the answer give you?" in the AI's words. A clarifying
 * question with, for each answer and in the same order, its brief: the one sentence saying what must be written out for the thing that
 * answer asks for to be complete, or null when the answer asks for a judgement rather than a thing. `assumed` is the place of the answer
 * the AI assumed, counted from 1 (left out when it assumes none). The page sends the chosen answer with `result` and its brief
 * (`PurposeAnswerSchema`) when that brief is not null.
 */
export const ClarifyOutcomeQuestionSchema = z.object({
  ...ClarifyQuestionShape,
  briefs: z.array(PurposeLineSchema.nullable()).min(WEB_CONTRACT_LIMITS.clarifyAnswersMin).max(WEB_CONTRACT_LIMITS.clarifyAnswersMax),
  assumed: z.number().int().min(1).max(WEB_CONTRACT_LIMITS.clarifyAnswersMax).optional()
}).strict()
  .refine(oneSentencePerAnswer, { message: "one sentence per answer", path: ["sentences"] })
  .refine((question) => question.briefs.length === question.answers.length, { message: "one brief per answer", path: ["briefs"] })
  .refine((question) => question.assumed === undefined || question.assumed <= question.answers.length,
    { message: "the assumed answer is one of the answers", path: ["assumed"] });
export type ClarifyOutcomeQuestion = z.infer<typeof ClarifyOutcomeQuestionSchema>;

/**
 * read-f1 (Task 76d): the questions the page showed for an earlier wording of the question (the AI's, the purpose question and the care
 * question) and the answers the person gave them. The API reads it under version 2's words, which the sealed version 3 holds.
 * Intent first (Task 1): room for the outcome question and its answer too (`clarifyAnswersGivenMax`).
 */
export const AskClarifyEarlierSchema = z.object({
  questions: z.array(ClarifyQuestionSchema).max(WEB_CONTRACT_LIMITS.clarifyAnswersGivenMax),
  answers: z.array(PurposeAnswerSchema).max(WEB_CONTRACT_LIMITS.clarifyAnswersGivenMax)
}).strict();
export type AskClarifyEarlier = z.infer<typeof AskClarifyEarlierSchema>;

/**
 * POST /v1/asks/clarify: the question as typed. Nothing else; the person is the session's. Task 76d (read-f1): and, after a new wording, `earlier`.
 * Intent first (Task 1): `with_outcome`, sent by a page that shows the outcome question; the API writes the outcome block only then, so an
 * older page keeps today's reply.
 */
export const AskClarifyRequestSchema = z.object({ question_line: z.string().trim().min(1), earlier: AskClarifyEarlierSchema.optional(),
  with_outcome: z.literal(true).optional(),
  /** Only what is still being written, or was just written, for this line (as StartListsRequestSchema's): no AI is asked for it. */
  join_only: z.literal(true).optional(),
  before_start_id: BeforeStartIdSchema.optional() }).strict();
export type AskClarifyRequest = z.infer<typeof AskClarifyRequestSchema>;

/**
 * Design Document v2 (16b), "How we read your question": the question said back in one sentence, in parts. A part is plain words
 * (`text`, kept as sent: its spaces join the parts, so nothing here is trimmed), or the words that stand for one clarifying
 * question's answer: `about` names the question (its place in `questions`, or the purpose or the care question), `phrases` holds the
 * words for each of that question's answers, one per answer and in the same order, and `assumed` is the place of the answer the AI
 * assumed, whose phrase the page shows until the person chooses an answer.
 */
export const ClarifyRestatementPartSchema = z.union([
  z.object({ text: z.string().min(1).max(WEB_CONTRACT_LIMITS.clarifyRestatementTextMaxChars) }).strict(),
  z.object({
    about: z.union([z.number().int().min(0).max(WEB_CONTRACT_LIMITS.clarifyQuestionsMax - 1), z.literal("purpose"), z.literal("cares"),
      z.literal("outcome")]),
    phrases: z.array(ClarifyTextSchema).min(WEB_CONTRACT_LIMITS.clarifyAnswersMin).max(WEB_CONTRACT_LIMITS.clarifyAnswersMax),
    assumed: z.number().int().min(0).max(WEB_CONTRACT_LIMITS.clarifyAnswersMax - 1)
  }).strict()
]);
export type ClarifyRestatementPart = z.infer<typeof ClarifyRestatementPartSchema>;
/** A part of the sentence that stands for one question's answer. */
export type ClarifyRestatementSlot = Extract<ClarifyRestatementPart, { about: unknown }>;
export const ClarifyRestatementSchema = z.object({
  parts: z.array(ClarifyRestatementPartSchema).min(1).max(WEB_CONTRACT_LIMITS.clarifyRestatementPartsMax)
}).strict();
export type ClarifyRestatement = z.infer<typeof ClarifyRestatementSchema>;

/**
 * The questions for step 2. `AI`: up to three questions and the one about what the answer is for (absent only when the AI would not write it, even
 * asked twice). `NONE`: no AI read the question (it failed, it was too slow, the person's pool or limit is spent, or this deployment has no paid AI):
 * the page shows no questions, only the person's own-words boxes, and they carry on.
 * V4 start step, Task 76d (owner answer Q4): version 2's `cares`, the question "What do you care about most?" with 2 to 4 answers; the page
 * shows it last. It counts as a question of its own.
 * Design Document v2 (16b): `restatement`, the question said back in one sentence. Each of its answer parts names a question this reply
 * has, with one phrase per answer of that question and an assumed answer among them, and a question has at most one part. The page
 * shows the assumptions and, at Start, sends each one the person left unchanged as an answer marked `assumed` (`PurposeAnswerSchema`),
 * while the sentence is on screen; with the person's own words in its place it sends none. A reply without it is whole, and the page
 * then shows step 2 as it did before.
 * Intent first (plan 2026-12-21, Task 1): `outcome`, the outcome question (`ClarifyOutcomeQuestionSchema`), written only when the
 * request asked `with_outcome`; it counts as a question of its own, and a restatement part may stand for its answer (`about: "outcome"`).
 * `harm`, the call's mark that acting on a wrong answer to this question could harm the person's health, legal position or money; the
 * page carries it into the purpose lines. Both are absent from a version 4 reply, which reads as before.
 */
export const AskClarifyResponseSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("AI"), questions: z.array(ClarifyQuestionSchema).max(WEB_CONTRACT_LIMITS.clarifyQuestionsMax), purpose: ClarifyQuestionSchema.optional(),
    cares: ClarifyQuestionSchema.optional(), restatement: ClarifyRestatementSchema.optional(), outcome: ClarifyOutcomeQuestionSchema.optional(),
    harm: z.literal(true).optional() }).strict()
    .refine((reply) => reply.questions.length > 0 || reply.purpose !== undefined || reply.cares !== undefined || reply.outcome !== undefined,
      { message: "at least one question" })
    .superRefine((reply, context) => {
      const seen = new Set<number | "purpose" | "cares" | "outcome">();
      (reply.restatement?.parts ?? []).forEach((part, at) => {
        if (!("about" in part)) return;
        const path = ["restatement", "parts", at];
        const question = part.about === "purpose" ? reply.purpose : part.about === "cares" ? reply.cares
          : part.about === "outcome" ? reply.outcome : reply.questions[part.about];
        if (question === undefined) {
          context.addIssue({ code: "custom", message: "a part names a question of this reply", path: [...path, "about"] });
          return;
        }
        if (seen.has(part.about)) context.addIssue({ code: "custom", message: "one part per question", path: [...path, "about"] });
        seen.add(part.about);
        if (part.phrases.length !== question.answers.length) context.addIssue({ code: "custom", message: "one phrase per answer", path: [...path, "phrases"] });
        if (part.assumed >= part.phrases.length) context.addIssue({ code: "custom", message: "the assumed answer is one of the answers", path: [...path, "assumed"] });
      });
    }),
  z.object({ source: z.literal("NONE") }).strict()
]);
export type AskClarifyResponse = z.infer<typeof AskClarifyResponseSchema>;

/**
 * Decision 3: what made the main answer change: a first-debate path a dig rewrote, or one a deeper dig's change climbed to. V4 start step,
 * Task 55e (spec §4.4): PATH_ADDED, a dig under the main question of a path debate (a path left out before Start, "+ N more") added a
 * first-level path; its `position_ref` names that path as the investigation does (the item its pick named, such as "more-kp07").
 */
export const MAIN_ANSWER_TRIGGERS = ["PATH_REWRITE", "CHILD_PATH", "PATH_ADDED"] as const;
const MainAnswerSegmentSchema = z.object({ text: z.string().trim().min(1).max(12_000) }).strict();

/** One automatic version of the main answer. Never a score, a price or who paid. */
export const MainAnswerVersionSchema = z.object({
  version: z.number().int().positive(),
  updated_at: z.iso.datetime(),
  trigger: z.enum(MAIN_ANSWER_TRIGGERS),
  /** The path whose change made it. */
  position_ref: PositionRefSchema,
  segments: z.array(MainAnswerSegmentSchema).min(1).max(2),
  /** The check left a reservation, as on a rewrite. */
  with_reservation: z.literal(true).optional(),
  /** What moved in the answer because of the dig this version was written for, or that it did not move (answer-update v1). */
  moved: z.string().trim().min(1).max(DIG_RESULT_LIMITS.movedMaxChars).optional(),
  /**
   * A version written for a dig under the main question that added a path (PATH_ADDED), which writes no rewrite of its own: what that dig
   * gave back, and the card it took (`place`, "w", "o:<n>" or a left-out path's id; null when not read).
   */
  dig_result: z.object({ place: z.string().trim().min(1).max(160).nullable(), result: DigResultSchema, basis: DigResultFields.basis,
    settled: DigResultFields.settled, still_open: DigResultFields.still_open }).strict().optional(),
  /**
   * This version was written and checked by the AIs of one company: the dig whose change made it ran on one company (its own receipt's
   * `one_company` member, read at each read). Last and optional: absent on every other version, and on an answer read before it.
   */
  one_company: z.literal(true).optional(),
  /**
   * Beside `one_company`: an AI of another company, reachable again when this version was written, checked it (the last answered check of
   * it, read at each read). Absent: the writers' own company checked it, or a server older than it.
   */
  other_company_checked: z.literal(true).optional(),
  /**
   * Whose dig this version was written after, to the debate's own reader: their own, or a visitor's on its public page. Read at each read,
   * never stored. Last and optional: absent when it cannot be told (the digger's account is gone, or the read failed), and then nobody is named.
   */
  dug_by: z.enum(["OWNER", "VISITOR"]).optional()
}).strict();
export type MainAnswerVersion = z.infer<typeof MainAnswerVersionSchema>;

/**
 * `Answer.main_answer`: the main answer as it stands now and its history, newest last. `current` is the newest version, or null while no
 * path has changed it (the first answer stands). `writing` (only ever true): a change is being written into it.
 */
export const AnswerMainAnswerSchema = z.object({
  current: MainAnswerVersionSchema.nullable(),
  history: z.array(MainAnswerVersionSchema).max(WEB_CONTRACT_LIMITS.mainAnswerVersionsMax),
  writing: z.literal(true).optional()
}).strict().superRefine((answer, context) => {
  const versions = answer.history.map((entry) => entry.version);
  if (versions.some((version, at) => at > 0 && version <= versions[at - 1]!)) {
    context.addIssue({ code: "custom", message: "the history goes oldest first" });
  }
  if ((answer.current?.version ?? null) !== (versions.at(-1) ?? null)) {
    context.addIssue({ code: "custom", message: "the current version is the newest of the history, or null when none" });
  }
});
export type AnswerMainAnswer = z.infer<typeof AnswerMainAnswerSchema>;

/**
 * Decision 13: a dig on a public debate, named by the page it was started from: `public_ref` is all a stranger knows of the debate (never
 * its run id), `dig_ref` the contribution they dig under (the update's random public reference, 0149's, from which no run id can be told; absent: the first debate).
 */
export const PublicDigParentSchema = z.object({
  public_ref: z.uuid(),
  dig_ref: z.uuid().optional(),
  places: z.array(DigLinkPlaceSchema).max(ACCOUNT_MEMORY_LIMITS.digPlacesMax),
  mode: DigLinkModeSchema,
  picks: z.array(DigPickSchema).min(1).max(WEB_CONTRACT_LIMITS.digPicksMax).optional(),
  /**
   * The box "Keep this dig private" ticked (it starts unticked every time the dig box opens): true sends the dig to the person's private
   * copy of this debate instead of its page (paid plans only, decided by the server at Start). Absent or false: the dig is public, as a
   * page from before the box sends it.
   */
  keep_private: z.boolean().optional()
}).strict();
export type PublicDigParent = z.infer<typeof PublicDigParentSchema>;

/**
 * Why Start refused a dig asked to be kept private (`keep_private`). Nothing was started and nothing charged, and the dig was never made
 * public instead. KEEP_PRIVATE_NEEDS_PAID_PLAN: keeping a dig private is for paid plans. KEEP_PRIVATE_PLACE_NEWER: the place changed on
 * the public page after the person's private copy was made, so it can be dug publicly but not on the copy. KEEP_PRIVATE_DEBATE_HIDDEN: the
 * public debate is hidden for a review, and its private copies are closed until the review ends. KEEP_PRIVATE_TOO_DEEP: the dig would go
 * past DIG_LEVEL_MAX. KEEP_PRIVATE_NOT_OFFERED: the site does not offer private copies yet (its switch is off). KEEP_PRIVATE_PLACE_INVALID
 * (400): `keep_private` on an own debate's dig (AskParent) whose parent is not the person's own published debate on a public page, so there
 * is no private copy for it to go on. PRIVATE_COPY_UNAVAILABLE (503): whether the dig's parent is a dig on the person's private copy, whether
 * the parent run is the person's own, or the dig's place on the copy, could not be decided just now, so nothing started; the page may try again.
 */
export const PRIVATE_COPY_START_REFUSALS = ["KEEP_PRIVATE_NEEDS_PAID_PLAN", "KEEP_PRIVATE_PLACE_NEWER", "KEEP_PRIVATE_DEBATE_HIDDEN",
  "KEEP_PRIVATE_TOO_DEEP", "KEEP_PRIVATE_NOT_OFFERED", "KEEP_PRIVATE_PLACE_INVALID", "PRIVATE_COPY_UNAVAILABLE"] as const;
export const PrivateCopyStartRefusedSchema = z.object({
  error: z.enum(PRIVATE_COPY_START_REFUSALS),
  message: z.string()
}).strict();
export type PrivateCopyStartRefused = z.infer<typeof PrivateCopyStartRefusedSchema>;

/**
 * What a team review did to a person's private copy, for its owner only, with no word of what was removed. `hidden_by_review`: how many of
 * their digs on it are hidden now because each was made on a part a review removed (or on one of their own digs so hidden); a hidden dig
 * comes back by itself if the team puts the part back. `changed_by_review`: a review that changed the public debate's text ended after the
 * oldest of their digs on it was made. For a public debate closed for good: `closed_at`, when its closure began, and, once the person was
 * told of it, `delete_on`, the day the copy and every dig on it are deleted (YYYY-MM-DD, counted from the moment she was told: the UTC day
 * of that moment plus 30 days and 12 hours; deleted at 12:00 UTC that day). Absent: a server from before, or nothing to say.
 */
export const PrivateCopyReviewFacts = {
  hidden_by_review: z.number().int().min(0).max(100000).optional(),
  changed_by_review: z.boolean().optional(),
  closed_at: z.iso.datetime().optional(),
  delete_on: z.iso.date().optional()
} as const;

/**
 * For its owner only: this debate is their private copy of a public debate, as the public page was at `as_of`, with their own digs on it.
 * `state` OPEN, or UNDER_REVIEW while the public debate is hidden for a review (the copy is closed: no new dig, nothing shown).
 * `dig_count`: the digs made on the copy. Never a run id, and nothing of another person. `as_of`, `state` and `dig_count` are only what the
 * copy's own read said: absent when it could not be read (Start's answer still says the dig is on the copy), never made up.
 */
export const OwnPrivateCopySchema = z.object({
  private_copy: z.literal(true),
  public_ref: z.uuid(),
  as_of: z.iso.datetime().optional(),
  state: z.enum(["OPEN", "UNDER_REVIEW"]).optional(),
  dig_count: z.number().int().min(1).max(100000).optional(),
  ...PrivateCopyReviewFacts
}).strict();
export type OwnPrivateCopy = z.infer<typeof OwnPrivateCopySchema>;

/**
 * The one Delete of a private copy: the whole copy with every dig on it, the dig debates too, under one confirmation. The owner is the
 * session's; `step_up_grant` is the confirmation for deleting a private debate (DELETE_PRIVATE_DEBATE) given for the debate
 * `PrivateCopyPageSchema.delete_target` names.
 */
export const PrivateCopyDeleteRequestSchema = z.object({
  step_up_grant: z.string().regex(/^[A-Za-z0-9_-]{43}$/u)
}).strict();
/**
 * DELETED: the copy and every dig debate on it are gone. DELETING: they are all marked and some are still being finished; nothing of them can
 * be read any more, and the deletion ends by itself. WAIT_RUNNING: a dig on the copy is still running (or one is just starting); nothing was
 * deleted and the confirmation was not used, and the person may press again once it ends. WAIT_REVIEW: the public debate is hidden while our
 * team reviews it; nothing was deleted and the confirmation was not used, and the person may delete once the review ends. NOT_CONFIRMED: the deletion could not be confirmed
 * just now; nothing was deleted, and the person may try again. NOT_FOUND: nothing of this debate is kept private for them. `dig_count`: the
 * dig debates deleted (0 when nothing was).
 */
export const PrivateCopyDeleteAnswerSchema = z.object({
  state: z.enum(["DELETED", "DELETING", "WAIT_RUNNING", "WAIT_REVIEW", "NOT_CONFIRMED", "NOT_FOUND"]),
  dig_count: z.number().int().min(0).max(100000)
}).strict();
export type PrivateCopyDeleteAnswer = z.infer<typeof PrivateCopyDeleteAnswerSchema>;

/**
 * One dig of the person's private copy, for its owner only: its own debate (`run_ref`, one of theirs, listed in My questions) and how its
 * work on the copy stands. RUNNING: still being written. WRITTEN: its rewrite and everything above it are on the copy. PARTLY: its rewrite
 * is there and a step above it is not. NOT_WRITTEN: nothing of it is on the copy. `code`: what stopped it (PARTLY, NOT_WRITTEN). `can_retry`:
 * the person may try it again (POST .../retry), which goes on from what is already written and paid for.
 * Where the dig sits on the copy's debate, only while the copy is open, so the page can show its state where the dig shows and dig on under
 * a place it found: `position_ref`, the path or card it was dug on; `under_ref`, the reference (`PublicContribution.update_ref`) of the dig
 * whose path that is, a public dig's or one of the person's private digs', null on the debate's own paths, absent when it cannot be told yet;
 * `dig_ref`, its own rewrite's reference on the copy's debate, once written (a dig under a place it found names it as its parent).
 */
export const PrivateCopyDigStateSchema = z.object({
  run_ref: z.uuid(),
  state: z.enum(["RUNNING", "WRITTEN", "PARTLY", "NOT_WRITTEN"]),
  code: z.string().regex(/^[A-Z][A-Z0-9_]{0,95}$/u).optional(),
  can_retry: z.boolean(),
  position_ref: PositionRefSchema.optional(),
  under_ref: z.uuid().nullable().optional(),
  dig_ref: z.uuid().optional()
}).strict();
export type PrivateCopyDigState = z.infer<typeof PrivateCopyDigStateSchema>;

/**
 * Everything the signed-in person keeps private on one public debate, for them only (GET /v1/account/private-copies/{id}): the public
 * debate's state (`page_state`: TAKEN_DOWN once it is no longer public, when nothing of the copy is shown but it can still be deleted), their
 * copy (`copy`, null when they have none live or the page is taken down), each dig on it in order, the digs that could not join their copy
 * (`strays`, their own debates, deleted with the copy's Delete), whether a dig is just starting (`waiting`), and the debate the Delete's one
 * confirmation names (`delete_target`). A dig a team review hid is not in `digs` (it is counted in `hidden_by_review`). Nothing of anyone else, and nothing that says whether anyone else keeps a copy.
 */
export const PrivateCopyPageSchema = z.object({
  page_state: z.enum(["OPEN", "UNDER_REVIEW", "TAKEN_DOWN"]),
  copy: OwnPrivateCopySchema.nullable(),
  digs: z.array(PrivateCopyDigStateSchema).max(100000),
  strays: z.array(z.object({ run_ref: z.uuid() }).strict()).max(100000),
  waiting: z.boolean(),
  delete_target: z.uuid().nullable(),
  ...PrivateCopyReviewFacts
}).strict();
export type PrivateCopyPage = z.infer<typeof PrivateCopyPageSchema>;

/** Whether the signed-in person may keep a dig on a public debate private: the site offers it and their plan is paid, as the server decides. */
export const PrivateCopyOfferSchema = z.object({ offered: z.boolean() }).strict();
export type PrivateCopyOffer = z.infer<typeof PrivateCopyOfferSchema>;

/**
 * The person's "try again" for a dig of their copy (POST .../digs/{run_id}/retry). REOPENED: it is taken up again from what is already
 * written and paid for. NOT_ENDED: it is still being written. WRITTEN: nothing is missing. NOT_REOPENABLE: a later try cannot get past what
 * stopped it. NO_MORE: it was tried again twice already. RUNNING: its own debate is running again; try once it ends. HIDDEN: the public
 * debate is under review and the copy is closed until the review ends. HIDDEN_BY_REVIEW: a team review hid this dig (it was made on a part
 * the review removed); nothing was re-opened or used.
 */
export const PrivateCopyRetryAnswerSchema = z.object({
  state: z.enum(["REOPENED", "NOT_ENDED", "WRITTEN", "NOT_REOPENABLE", "NO_MORE", "RUNNING", "HIDDEN", "HIDDEN_BY_REVIEW"])
}).strict();
export type PrivateCopyRetryAnswer = z.infer<typeof PrivateCopyRetryAnswerSchema>;

/**
 * One public debate the signed-in person keeps something private on, for their list in "My questions"
 * (GET /v1/account/private-copies). `page_state`: the public debate's state now (TAKEN_DOWN once it is no longer public). `copy`: LIVE, their
 * copy is there; GONE, no copy is left and only debates to delete remain (`stray_count`, `left_count`; GET …/{id} names the one Delete).
 * `made_at`: when the copy was made from the public debate; `as_of`: the moment of the public page it rests on (both only while LIVE).
 * `dig_count`: the digs on the copy. `running`: a dig of it (or a stray) is being worked on now. `waiting`: a dig is just starting.
 * `stray_count`: the digs that could not join the copy. `left_count`: other debates the Delete would also take. `last_activity_at`: the
 * newest of these. `question`: the public debate's question, only while anyone can read the public page right now (never under review
 * or taken down) and only when it could be read in time. Never a text of the copy, a run id or anything of another person.
 */
export const PrivateCopyListEntrySchema = z.object({
  public_ref: z.uuid(),
  page_state: z.enum(["OPEN", "UNDER_REVIEW", "TAKEN_DOWN"]),
  copy: z.enum(["LIVE", "GONE"]),
  made_at: z.iso.datetime().optional(),
  as_of: z.iso.datetime().optional(),
  dig_count: z.number().int().min(0).max(100000),
  running: z.boolean(),
  waiting: z.boolean(),
  stray_count: z.number().int().min(0).max(100000),
  left_count: z.number().int().min(0).max(100000),
  last_activity_at: z.iso.datetime(),
  question: z.string().trim().min(1).optional(),
  ...PrivateCopyReviewFacts
}).strict();
export type PrivateCopyListEntry = z.infer<typeof PrivateCopyListEntrySchema>;

/**
 * The signed-in person's private copies (GET /v1/account/private-copies): newest activity first, at most WEB_CONTRACT_LIMITS.privateCopyListMax. `more`:
 * there are older ones this list does not name (each is still read and deleted from its own public debate).
 */
export const PrivateCopyListSchema = z.object({
  copies: z.array(PrivateCopyListEntrySchema).max(WEB_CONTRACT_LIMITS.privateCopyListMax),
  more: z.boolean()
}).strict();
export type PrivateCopyList = z.infer<typeof PrivateCopyListSchema>;

/**
 * `Answer.contribution`, on a dig made on a public debate, for the digger: CHECKING (the AI check on it is running), ON_THE_PAGE (it changed
 * the public page) or KEPT_PRIVATE (the check refused it or could not run: the dig stays theirs, and the page is unchanged). REMOVED_AFTER_REVIEW: it was on the page and was taken off after a review (decision 33); no reason and no staff name.
 * 0157 (gap 5): KEPT_PRIVATE_BY_REVIEW, it was still running when its debate was hidden, so the review kept it private, not its check; OFF_THE_PAGE_FOR_REVIEW, it
 * passed the check but is off the page while a review runs (its debate is hidden, or an earlier dig was taken out), and was not found to break any rule.
 * DELAYED: finishing it failed on our side and is being tried again (its rewrite or its check is late: nothing is lost). NOT_FINISHED: it could finally not be finished
 * because of a problem on our side, so the page is unchanged (no rewrite of it was stored, or none could be checked).
 */
export const AnswerContributionSchema = z.object({
  public_ref: z.uuid(),
  state: z.enum(["CHECKING", "ON_THE_PAGE", "KEPT_PRIVATE", "REMOVED_AFTER_REVIEW", "KEPT_PRIVATE_BY_REVIEW", "OFF_THE_PAGE_FOR_REVIEW", "DELAYED", "NOT_FINISHED"]),
  /**
   * The digger's own rewrite of the path, for the digger only. Null: not written (yet), or closed by a review. Never a run id, and nothing of
   * the debate above it. With what the dig gave back when its rewrite stored it (./dig-result.ts).
   */
  rewrite: z.object({ line: z.string(), summary: z.string(), fate: StoryFateSchema, what_changed: z.array(z.string()), ...DigResultFields,
    // Migration 0260: the rewrite was served with no check, its second AI never asked (as `PublicContributionSchema.not_checked`).
    not_checked: z.literal(true).optional() }).strict().nullable().optional(),
  /**
   * Migration 0206, for the digger only: beside KEPT_PRIVATE, why the check kept it private (absent when its codes are not known, as for a
   * refusal recorded by a release that kept none).
   */
  refusal: PublicRefusalReasonSchema.optional(),
  /**
   * Migration 0206, for the digger only: what an allowed dig changed above its own path that the page's check kept off the page, once per
   * part (the paths above it; the main answer), with why. The page keeps its older text there.
   */
  kept_off: z.array(z.object({ part: z.enum(["PATH", "MAIN_ANSWER"]), refusal: PublicRefusalReasonSchema.optional() }).strict()).min(1).max(2).optional()
}).strict().refine((contribution) => contribution.refusal === undefined || contribution.state === "KEPT_PRIVATE",
  { message: "a refusal's reason goes only with KEPT_PRIVATE" })
  .refine((contribution) => new Set((contribution.kept_off ?? []).map((entry) => entry.part)).size === (contribution.kept_off ?? []).length,
    { message: "each part kept off once" });
export type AnswerContribution = z.infer<typeof AnswerContributionSchema>;

/**
 * Migration 0250: THE ONE CHECK ON A DIG OF A PUBLIC DEBATE, AND ITS ROUNDS, for the person who dug it alone. When the check does not
 * allow the dig's texts it names which ones cannot be public and, unless the dig is off topic, offers a version of exactly those: a text
 * rewritten, a text taken out where the page can do without it, or a web source dropped whole (a source's quote is never changed). The
 * person may send a version: each named text as offered, in their own words, or taken out where that is allowed; the same check judges it
 * again, fresh. Three versions with their own words may be refused; after that only the offer as it was may be sent. Pointers name the
 * dig's texts as `PUBLIC_DIG_TEXT_POINTER` does, and a source as `dig_paths/<i>/sources/<k>`.
 */
export const DIG_CHECK_POINTER = /^(?:line|summary|settled|items\/\d{1,3}\/(?:item|other)|not_taken\/\d{1,3}\/(?:what|why)|nothing_settled|still_open\/(?:text|would_settle)|what_changed\/\d{1,3}|dig_paths\/\d{1,3}\/(?:line|points\/\d{1,3}|sources\/\d{1,3}))$/u;
/**
 * `textsMax`: the most texts one version sends; `namedMax`: the most texts and sources one refusal names; `editedMax`: the most marks of who changed a text one row keeps;
 * `textMaxChars`: the longest text at any pointer (each pointer's own limit is the page's, held by the server); `requestTextChars`: the
 * most characters of the person's own words one version carries, so every version the contract takes fits `requestMaxBytes`, the route's
 * body limit, at four bytes a character.
 */
export const DIG_CHECK_LIMITS = Object.freeze({ textsMax: 64, namedMax: 400, editedMax: 400, textMaxChars: 4000, requestTextChars: 12_000, requestMaxBytes: 65_536,
  roundMax: 9999, ownEditsMax: 3 });
const DigCheckPointerSchema = z.string().regex(DIG_CHECK_POINTER);
export const DigCheckReasonSchema = z.enum(["CONTENT", "PERSONAL", "OFF_TOPIC", "UNSURE"]);
/**
 * One round: the version it judged was ALLOWED, REFUSED (with its reason), went public with NOTHING_NEW to check, or was the check's own
 * offer of the round before sent as it was on a path that had not moved, allowed by the small check that reads only what it changed
 * (OFFER_CHECKED).
 */
export const DigCheckRoundSchema = z.object({
  round: z.number().int().min(1).max(DIG_CHECK_LIMITS.roundMax),
  verdict: z.enum(["ALLOWED", "REFUSED", "NOTHING_NEW", "OFFER_CHECKED"]),
  reason: DigCheckReasonSchema.nullable(),
  recorded_at: z.iso.datetime()
}).strict().refine((round) => (round.verdict === "REFUSED") === (round.reason !== null), { message: "a refusal, and only one, has a reason" });
/**
 * The newest refusal's offer. `texts`: each named text as the dig had it (`before`), the check's version of it (`after`, null when the check
 * offered none: the person writes it), whether the check offers to take it out (`remove_offered`), and whether the page can do without it
 * (`removable`) and how long it may be (`max_chars`). `drop_sources`: each named source, dropped whole (named by its page, never quoted).
 */
export const DigCheckProposalSchema = z.object({
  texts: z.array(z.object({
    pointer: DigCheckPointerSchema,
    before: z.string().max(DIG_CHECK_LIMITS.textMaxChars),
    after: z.string().min(1).max(DIG_CHECK_LIMITS.textMaxChars).nullable(),
    remove_offered: z.boolean(),
    removable: z.boolean(),
    max_chars: z.number().int().min(1).max(DIG_CHECK_LIMITS.textMaxChars)
  }).strict()).max(DIG_CHECK_LIMITS.namedMax),
  drop_sources: z.array(z.object({
    pointer: DigCheckPointerSchema,
    title: z.string().nullable(),
    site: z.string()
  }).strict()).max(DIG_CHECK_LIMITS.namedMax)
}).strict().refine((proposal) => proposal.texts.length + proposal.drop_sources.length > 0, { message: "a refusal names something" })
  .refine((proposal) => proposal.texts.every((text) => !text.remove_offered || (text.removable && text.after === null)), { message: "only a removable text is offered out" });
/**
 * GET /v1/runs/{id}/dig-check, on the person's own dig of a public debate. `state`: CHECKING (a round is being written or judged),
 * ON_THE_PAGE, KEPT_PRIVATE (refused: private, the path free for others), UNAVAILABLE (the check could not run: private), WAITING_FOR_ROOM
 * (a version was sent and waits for room in the person's month before its re-check), or CANNOT_SEND (a version was sent and waits, but
 * the dig can no longer take it: the debate is no longer public, or the dig was taken out). `proposal`: the newest refusal's offer, only
 * while a version may be sent for it (`may_send`); null for an off-topic refusal. `own_edits_left`: how many more versions with the person's
 * own words may be sent (0: only the offer as it was). `recheck_month_basis_points`: what one re-check of a version with the person's own
 * words is expected to take of the person's month (320 is 3.2%), from what this dig's own checks took, and more when the path moved
 * (`recheck_rewrites`); `offer_check_month_basis_points`: what the offer as it was is expected to take, read by the small check alone (as many
 * calls as it makes for this offer: one for each kind of text the offer rewrote, a kind something was taken out of or a source dropped
 * from read whole, or the full check's calls when the offer cannot be placed; each at what one call of this dig's checks took on
 * average) while the path has not moved (with the path moved it is a re-check like
 * any other); absent when the server cannot say. Never an amount of money.
 */
export const OwnDigCheckSchema = z.object({
  state: z.enum(["CHECKING", "ON_THE_PAGE", "KEPT_PRIVATE", "UNAVAILABLE", "WAITING_FOR_ROOM", "CANNOT_SEND"]),
  round: z.number().int().min(1).max(DIG_CHECK_LIMITS.roundMax),
  rounds: z.array(DigCheckRoundSchema).max(DIG_CHECK_LIMITS.roundMax),
  proposal: DigCheckProposalSchema.nullable(),
  may_send: z.boolean(),
  own_edits_left: z.number().int().min(0).max(DIG_CHECK_LIMITS.ownEditsMax),
  recheck_month_basis_points: z.number().int().min(0).max(100_000_000).optional(),
  recheck_rewrites: z.boolean().optional(),
  offer_check_month_basis_points: z.number().int().min(0).max(100_000_000).optional()
}).strict().refine((read) => read.proposal === null || read.may_send, { message: "a proposal is offered only while a version may be sent" });
export type OwnDigCheck = z.infer<typeof OwnDigCheckSchema>;
/**
 * POST /v1/runs/{id}/dig-check: the person's version for the round after the newest refusal: for each named text, their own words
 * (`texts`), or taken out (`remove`, where the page can do without it); a named text in neither is the offer's. Anything else, a text in
 * neither with no offer, or own words when none are left, is refused (400 DIG_CHECK_VERSION_INVALID, 409 DIG_CHECK_NO_OWN_EDITS_LEFT).
 */
export const DigCheckVersionRequestSchema = z.object({
  round: z.number().int().min(2).max(DIG_CHECK_LIMITS.roundMax),
  texts: z.array(z.object({ pointer: DigCheckPointerSchema, text: z.string().max(DIG_CHECK_LIMITS.textMaxChars) }).strict()).max(DIG_CHECK_LIMITS.textsMax),
  remove: z.array(DigCheckPointerSchema).max(DIG_CHECK_LIMITS.textsMax).optional()
}).strict().refine((request) => request.texts.reduce((sum, entry) => sum + entry.text.length, 0) <= DIG_CHECK_LIMITS.requestTextChars,
  { message: "a version carries at most requestTextChars of the person's own words" });
export type DigCheckVersionRequest = z.infer<typeof DigCheckVersionRequestSchema>;
/**
 * The 400 of POST /v1/runs/{id}/dig-check when a text of the person's own does not pass code's guards: which text (`pointer`) and which
 * guard (`guard`), so the page can say it beside that text. TOO_LONG: longer than the page takes there; HIDDEN_CHARACTERS: a character no
 * reader sees; NEW_DETAIL: a number, a link or an email the text it replaces did not have; EMPTY_TEXT; ALREADY_REFUSED: a text the check
 * already refused at that place.
 */
export const DigCheckVersionRefusedSchema = z.object({
  error: z.literal("DIG_CHECK_VERSION_INVALID"), message: z.string().max(200),
  pointer: DigCheckPointerSchema.optional(),
  guard: z.enum(["TOO_LONG", "HIDDEN_CHARACTERS", "NEW_DETAIL", "EMPTY_TEXT", "ALREADY_REFUSED"]).optional()
}).strict();
export type DigCheckVersionRefused = z.infer<typeof DigCheckVersionRefusedSchema>;
/** The 202 of POST /v1/runs/{id}/dig-check: the re-check starts (CHECKING) or waits for room in the person's month (WAITING_FOR_ROOM). */
export const DigCheckVersionAcceptedSchema = z.object({
  state: z.enum(["CHECKING", "WAITING_FOR_ROOM"]),
  round: z.number().int().min(2).max(DIG_CHECK_LIMITS.roundMax)
}).strict();
export type DigCheckVersionAccepted = z.infer<typeof DigCheckVersionAcceptedSchema>;

/**
 * One source under a public dig's path: a checked extract of the dig's, exactly as a first debate's point shows it (`WebSourceSchema`; `extract_id`
 * is the code the points write, "S1-22"), and `cited_by`, the places (from 1) of the path's points that cite it, so a later dig and the report
 * know which point rests on it.
 */
export const PublicDigSourceSchema = z.object({
  ...WebSourceSchema.shape,
  cited_by: z.array(z.number().int().min(1).max(WEB_CONTRACT_LIMITS.publicPointsMax)).min(1).max(WEB_CONTRACT_LIMITS.publicPointsMax)
}).strict();
export type PublicDigSource = z.infer<typeof PublicDigSourceSchema>;

/** One checked point of a public dig's path: its place on the path (from 1) and the code of the page its locator names ("S1-22"). */
export const PublicDigCheckedPointSchema = z.object({
  place: z.number().int().min(1).max(WEB_CONTRACT_LIMITS.publicPointsMax),
  extract_id: z.string().regex(WEB_EXTRACT_ID_PATTERN)
}).strict();
export type PublicDigCheckedPoint = z.infer<typeof PublicDigCheckedPointSchema>;

/**
 * One text of a dig on a public debate that is not the AIs' word for word (migration 0250): the check refused the dig's first version and
 * proposed one, and its owner sent that version, as it was (`CHECK`: the check's proposed wording) or with their own words (`AUTHOR`:
 * edited by the person who dug it). `pointer` names the text in the contribution: `line`, `summary`, `settled`, `still_open/text`,
 * `still_open/would_settle`, `what_changed/<i>`, and on the dig's own path `<i>` (as `dig_paths` lists them) its `line` or its point
 * `<j>` (`dig_paths/<i>/line`, `dig_paths/<i>/points/<j>`), each counted from 0. Stage 2 of the end game: of a dig whose path is written in items
 * (./path-outcome.ts `PathSettles`), an item's own text or its other side (`items/<i>/item`, `items/<i>/other`), what was not taken and why
 * (`not_taken/<i>/what`, `not_taken/<i>/why`), or `nothing_settled`.
 */
export const PUBLIC_DIG_TEXT_POINTER = /^(?:line|summary|settled|items\/\d{1,3}\/(?:item|other)|not_taken\/\d{1,3}\/(?:what|why)|nothing_settled|still_open\/(?:text|would_settle)|what_changed\/\d{1,3}|dig_paths\/\d{1,3}\/(?:line|points\/\d{1,3}))$/u;
export const PublicDigTextEditSchema = z.object({
  pointer: z.string().regex(PUBLIC_DIG_TEXT_POINTER),
  by: z.enum(["AUTHOR", "CHECK"])
}).strict();
export type PublicDigTextEdit = z.infer<typeof PublicDigTextEditSchema>;

/**
 * A contribution as the public page shows it, on its path, with the date. `contributor` is a pseudonym, or null once the name went (the page
 * says "a contributor"). Every string the public sees is in the HS-S02 lists (apps/api/src/publication-check/material.ts).
 */
export const PublicContributionSchema = z.object({
  position_ref: PositionRefSchema,
  contributor: z.string().trim().min(1).nullable(),
  contributed_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  line: z.string().trim().min(1).max(STORY_RUNAWAY_LIMITS.positionLineMaxChars),
  summary: z.string().trim().min(1).max(DIG_MODEL_LIMITS.summaryMaxChars),
  fate: StoryFateSchema,
  what_changed: z.array(z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.reasonMaxChars)).max(DIG_MODEL_LIMITS.whatChangedSentencesMax),
  // The random reference a later dig names (`PublicDigParent.dig_ref`), never derived from a run id, the dig this came from and whether it is that dig's own rewrite (false: a path above it that changed).
  update_ref: z.uuid().optional(),
  own_rewrite: z.boolean().optional(),
  on_ref: z.uuid().nullable().optional(),
  // The dig's own paths, for a later dig on one of them: their lines and the points argued on them, all checked before they got here.
  dig_paths: z.array(z.object({
    position_ref: PositionRefSchema,
    line: z.string().trim().min(1).max(STORY_RUNAWAY_LIMITS.positionLineMaxChars),
    fate: StoryFateSchema,
    points: z.array(z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.publicPointMaxChars)).max(WEB_CONTRACT_LIMITS.publicPointsMax),
    // The checked extracts these points cite, by the code the points' text uses ("S1-22"). Codes start again at S1-1 in every dig, so this
    // list belongs to this path of this dig only. Absent on a dig stored before the list was kept.
    sources: z.array(PublicDigSourceSchema).max(WEB_CONTRACT_LIMITS.publicDigPathSourcesMax).optional(),
    // The points checked against the page their own locator names: each by its place (from 1) and that page's code. By the contract's
    // one rule (`trustOfPoint`) each is "Sure": the code is one of the dig's served extracts, a second AI agreed and it is fresh. A place
    // and a code only, never a word or a score; the page marks only those whose code is listed here and cites the point
    // (`publicDigCheckedPoints`). Absent: none, or a dig stored before marks were kept.
    checked: z.array(PublicDigCheckedPointSchema).min(1).max(WEB_CONTRACT_LIMITS.publicPointsMax).optional()
  }).strict()).max(WEB_CONTRACT_LIMITS.pathsMax).optional(),
  // The texts of this dig that are not the AIs' word for word (`PublicDigTextEditSchema`), on a dig's own rewrite that went public after
  // its owner sent a version the check passed. Absent: every text is as the AIs wrote it.
  edited: z.array(PublicDigTextEditSchema).min(1).max(DIG_CHECK_LIMITS.editedMax).optional(),
  // Migration 0260: a dig's own rewrite whose second AI could never be asked (our own size line kept the call from being sent), served
  // with no check and then passed by the publication check: the page says "A second AI could not check this answer." Absent: checked.
  not_checked: z.literal(true).optional(),
  // The cards under the main question the dig that wrote this put together (`joined_cards`, above).
  joined_cards: JoinedCardsSchema.optional(),
  joined_count: JoinedCountSchema.optional(),
  // This contribution added its path to the page: a dig on a card under the main question, the first on that card (its reference names
  // the card, PUBLIC_ADDED_PATH_PREFIX). Later contributions on the same path change it as on any other. Absent: an existing path.
  added_path: z.literal(true).optional(),
  // The AI calls of the dig this came from (./call-counts.ts), as the newest copy of that dig the page shows counted them: counts only.
  // Last and optional: a page read before it, and a dig whose copies kept no counts, parse without it.
  calls: PublicDigCallsSchema.optional(),
  // What the dig gave back, on a dig's own rewrite whose copy carries them (./dig-result.ts): the result word code decided, what it
  // settled and the narrower point it left open, an open point under this path that can be dug in turn. Absent: a copy written before
  // them, or a climb's row.
  ...DigResultFields,
  // The dig this came from ran on the AIs of one company (its own receipt's `one_company` member, kept with its copy), so its texts were
  // written and checked within that company. Absent: a dig of several companies, or a copy written before it.
  one_company: z.literal(true).optional()
}).strict();
export type PublicContribution = z.infer<typeof PublicContributionSchema>;

/**
 * The checked points of a public dig's path the page marks, in the order of their places, one per place: a mark whose place names one of
 * the path's points and whose code names a listed source that cites that point, so every marked point shows the page it was checked
 * against, and only that one. None on a contribution whose result rests on reasoning alone (`basis` REASONING): its result word says
 * nothing was checked, and the marks never say otherwise. The runner seals only these, the API copies only these and the page draws
 * only these.
 */
export function publicDigCheckedPoints(path: Readonly<{ points: readonly unknown[]; sources?: readonly Pick<PublicDigSource, "extract_id" | "cited_by">[] | undefined;
  checked?: readonly unknown[] | undefined }>, basis: PublicContribution["basis"]): readonly PublicDigCheckedPoint[] {
  if (basis === "REASONING") return [];
  const sources = path.sources ?? [];
  const kept = new Map<number, PublicDigCheckedPoint>();
  for (const mark of path.checked ?? []) {
    const parsed = PublicDigCheckedPointSchema.safeParse(mark);
    if (!parsed.success || kept.has(parsed.data.place) || parsed.data.place > path.points.length) continue;
    const { place, extract_id } = parsed.data;
    if (sources.some((source) => source.extract_id === extract_id && source.cited_by.includes(place))) kept.set(place, { place, extract_id });
  }
  return [...kept.values()].sort((a, b) => a.place - b.place);
}

/**
 * GET /v1/runs/{id}/public-changes: for the owner of a public debate, what its public page shows that the debate's own answer does not.
 * Read from the page itself, so nothing here is new to anyone: each path a dig added from a card under the main question (its
 * reference names the card), at its newest text on the page, the day it was added and who added it (null: "a contributor", the name
 * went), and `report_older` when a change reached the page after the newest report was asked for.
 */
export const OwnerPublicChangesSchema = z.object({
  public_ref: z.uuid(),
  added_paths: z.array(z.object({
    position_ref: PositionRefSchema.refine((ref) => isPublicAddedPathRef(ref), { message: "an added path's reference names a card" }),
    line: z.string().trim().min(1).max(STORY_RUNAWAY_LIMITS.positionLineMaxChars),
    summary: z.string().trim().min(1).max(DIG_MODEL_LIMITS.summaryMaxChars),
    fate: StoryFateSchema,
    added_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
    added_by: z.string().trim().min(1).nullable(),
    joined_cards: JoinedCardsSchema.optional(),
    joined_count: JoinedCountSchema.optional(),
    // What the dig that added it gave back (./dig-result.ts): the word that stands where the card stood, what it settled and the
    // narrower point it left open. Absent: added before these were kept.
    ...DigResultFields,
    // The dig whose result stands here ran on the AIs of one company, as on its contribution on the page. Absent: a dig of several.
    one_company: z.literal(true).optional()
  }).strict()).max(WEB_CONTRACT_LIMITS.pathsMax),
  report_older: z.literal(true).optional(),
  // What would change the answer now on the page (./dig-result.ts `openNowOf`): the narrower points the digs left open and the cards no
  // dig took. Absent: nothing to say beyond the first answer (no dig gave back anything yet).
  open_now: OpenNowSchema.optional(),
  // Every card a dig took, with the path that stands in its place (./dig-result.ts), sent only to a page that reads the cards.
  dug_cards: DugCardsSchema.optional(),
  ...PublicCardsFields
}).strict();
export type OwnerPublicChanges = z.infer<typeof OwnerPublicChangesSchema>;

/** The public page's main answer once a contribution changed it (the first snapshot stays sealed as it was). */
export const PublicMainAnswerSchema = z.object({
  updated_at: z.iso.datetime(),
  segments: z.array(MainAnswerSegmentSchema).min(1).max(2),
  /** What moved in the answer because of the dig that wrote this version (answer-update v1); absent on a version written before it. */
  moved: z.string().trim().min(1).max(DIG_RESULT_LIMITS.movedMaxChars).optional(),
  /**
   * This version was written and checked by the AIs of one company: the dig whose change made it ran on one company (its own receipt's
   * `one_company` member, kept with its copy). Last and optional: absent on every other version, and on a page read before it.
   */
  one_company: z.literal(true).optional(),
  /** Beside `one_company`: an AI of another company, reachable again when this version was written, checked it (kept with its copy). */
  other_company_checked: z.literal(true).optional()
}).strict();
export type PublicMainAnswer = z.infer<typeof PublicMainAnswerSchema>;

/**
 * GET /v1/account/moderation-statements (migration 0157; DSA Art 17; the owner's D1 of 6 November 2026): the signed-in person's own statements of reasons,
 * newest first. Each says what was done to which item (its debate's public reference, and the kind of piece), when, where the facts came from, how automated
 * means were used and the ground (fixed codes; `recorded` false for a step from before grounds were kept), and, here only, the facts a person typed, the
 * automatic hide's quote (to the debate's owner) and the places a correction changed. Never a staff id or the reporter's identity.
 */
export const ModerationStatementGroundCodeSchema = z.enum(["REVIEW_HOLD", "UNLAWFUL", "HATE_SPEECH", "WEAPONS_OR_DRUGS", "SUICIDE_OR_HARM", "RELIGIOUS_INSULT", "PERSONAL_DATA", "ILLEGAL"]);
export const ModerationStatementSchema = z.object({
  statement_id: z.uuid(),
  kind: z.enum(["DEBATE_HIDDEN", "DEBATE_DECIDED", "CONTRIBUTION_REMOVED", "REPORT_REMOVED", "CORRECTED", "CONTRIBUTION_AFFECTED", "REPORT_AFFECTED", "CONTRIBUTION_DECIDED", "REPORT_DECIDED",
    // 0176: how a re-publish ended a review for a person whose content left with other content.
    "CONTRIBUTION_KEPT_OFF", "REPORT_KEPT_OFF", "CONTRIBUTION_BACK", "REPORT_BACK"]),
  public_ref: z.uuid(),
  happened_at: z.iso.datetime({ offset: true }),
  piece_kind: z.enum(["DIG", "REPORT"]).nullable(),
  hidden_now: z.boolean(),
  ground: z.object({
    recorded: z.boolean(), interim: z.boolean(), grounds: z.array(ModerationStatementGroundCodeSchema).max(8), suspected: z.array(ModerationStatementGroundCodeSchema).max(8),
    sources: z.array(z.enum(["REPORT_BUTTON", "EMAIL_NOTICE", "OWN_INITIATIVE", "AUTHORITY_ORDER"])).max(4), automated_detection: z.boolean(), automated_decision: z.boolean(),
    /** 0172 (M7): the law an ILLEGAL ground relies on, as staff typed it (several, "; "-joined, only for a correction's places); null for none. */
    law: z.string().min(3).max(10_000).nullable()
  }).strict(),
  facts: z.array(z.string().max(4000)).max(50),
  facts_deleted: z.boolean(),
  quote: z.string().max(4000).nullable(),
  places: z.array(z.object({ piece_kind: z.enum(["SNAPSHOT", "UPDATE", "REPORT"]), pointer: z.string().regex(/^(\/[A-Za-z0-9_]{1,64}){1,12}$/u) }).strict()).max(200)
}).strict();
export type ModerationStatement = z.infer<typeof ModerationStatementSchema>;
export const ModerationStatementsSchema = z.object({ statements: z.array(ModerationStatementSchema).max(500) }).strict();
export type ModerationStatements = z.infer<typeof ModerationStatementsSchema>;

/** POST /v1/public/debates/{id}/report (decision 13): nothing but the press; the writer is the session's. */
/** Decision 35: "Report" on a public debate: what is wrong, and where. Bound in length: it goes to an AI the site pays for, and is kept. `good_faith`: the reporter's
 * statement that the report is accurate and complete (DSA Art 16(2)(d); Terms §10), which a notice must carry; a press without it is not a notice. */
export const PublicFlagRequestSchema = z.object({ where: z.string().trim().min(1).max(300), claim: z.string().trim().min(10).max(2000), good_faith: z.literal(true) }).strict();
export type PublicFlagRequest = z.infer<typeof PublicFlagRequestSchema>;
/** NOT_FOUND is every refusal alike. No more than these three leave the server. */
export const PublicFlagAnswerSchema = z.object({ state: z.enum(["NOT_FOUND", "HIDDEN", "WITH_A_PERSON"]) }).strict();
export type PublicFlagAnswer = z.infer<typeof PublicFlagAnswerSchema>;
export const PublicReportRequestSchema = z.object({}).strict();
export const PublicReportAcceptedSchema = z.object({ state: z.literal("WRITING"), report_version: z.number().int().min(1) }).strict();
export type PublicReportAccepted = z.infer<typeof PublicReportAcceptedSchema>;
export const PublicDebateRefusedSchema = z.object({
  // PUBLIC_DIG_CARD_DIGGING / PUBLIC_DIG_CARD_DUG: a card under the main question adds one path; someone is digging it now, or its path is on
  // the page (or about to be), so the path is what can be dug.
  error: z.enum(["PUBLIC_DEBATE_ONGOING", "PUBLIC_DEBATE_NO_CARRIER", "PUBLIC_DEBATE_WAITS_FOR_RESET", "PUBLIC_DEBATE_REPORT_WRITING", "PUBLIC_DIG_NEEDS_A_PATH",
    "PUBLIC_DIG_CARD_DIGGING", "PUBLIC_DIG_CARD_DUG"]),
  message: z.string(),
  /** Which of the linked cards is not free, by its place. Only on the refusal of a dig that named several, which no older page sends. */
  card: PublicCardPlaceSchema.optional()
}).strict();
export type PublicDebateRefused = z.infer<typeof PublicDebateRefusedSchema>;
/**
 * Why a dig on a public debate cannot start, when the server knows it. The cause travels as the refusal's `message`, beside the `error` and
 * the status the refusal always had (404 RUN_NOT_FOUND, 400 PUBLIC_DIG_NEEDS_A_PATH): a page from before the causes reads only those two and
 * says its general sentence, and a page that knows the causes says that same general sentence when a server from before them names none.
 * PUBLIC_DIG_PLACE_GONE says only that the path or the card is not on the page now, never why it went.
 */
export const PUBLIC_DIG_REFUSAL_CAUSES = ["PUBLIC_DIG_UNDER_REVIEW", "PUBLIC_DIG_NOT_PUBLIC", "PUBLIC_DIG_PARENT_GONE", "PUBLIC_DIG_PLACE_GONE",
  "PUBLIC_DIG_QUESTION_CHANGED"] as const;
export const PublicDigRefusalCauseSchema = z.enum(PUBLIC_DIG_REFUSAL_CAUSES);
export type PublicDigRefusalCause = z.infer<typeof PublicDigRefusalCauseSchema>;
/** The 404 of a dig on a public debate that names its cause. */
export const PublicDigNotFoundSchema = z.object({ error: z.literal("RUN_NOT_FOUND"), message: PublicDigRefusalCauseSchema }).strict();
export type PublicDigNotFound = z.infer<typeof PublicDigNotFoundSchema>;

/**
 * Upvotes on public debates (spec 2026-11-26). PUT and DELETE /v1/public/debates/{id}/vote: nothing but the press; the voter is
 * the session's. Both answer where the account stands now and the debate's count now. No shape here names a voter.
 */
export const PublicVoteRequestSchema = z.object({}).strict();
export const PublicVoteAnswerSchema = z.object({ voted: z.boolean(), vote_count: z.number().int().nonnegative() }).strict();
export type PublicVoteAnswer = z.infer<typeof PublicVoteAnswerSchema>;
/** GET /v1/account/public-debate-votes?refs=<uuid,uuid,...>: which of the asked public debates the signed-in account upvotes now. */
export const OwnPublicVotesSchema = z.object({ voted: z.array(z.uuid()).max(100) }).strict();
export type OwnPublicVotes = z.infer<typeof OwnPublicVotesSchema>;
/**
 * GET /v1/account/own-public-debates/{id}: whether the public debate at this reference is the signed-in person's own, and then which of
 * their debates it is (`run_id`), so its public page can show them their owner's controls. Null for a page that does not exist, is not
 * public now, or is anyone else's: the answer is the same for all three, so it tells nobody who owns a page. The public read's own
 * body never carries it (that body is the same for every reader).
 */
export const OwnPublicDebateSchema = z.object({
  run_id: z.uuid().nullable(),
  /**
   * Migration 0206: the signed-in person's own reports on this page (they pressed for them) that the page's check kept off it, oldest first,
   * each with why (absent when its codes are not known). Absent when there are none; nobody else's report is ever here.
   */
  kept_off_reports: z.array(z.object({ report_version: z.number().int().min(1), refusal: PublicRefusalReasonSchema.optional() }).strict())
    .min(1).max(WEB_CONTRACT_LIMITS.reportVersionsMax).optional(),
  /**
   * Migration 0242: the signed-in person's own reports on this page whose writers all failed on our side, newest first: RETRYING while the
   * site tries again, WITH_THE_TEAM once its day of tries is over (it was stored FAILED and may be written again). Absent when none; never
   * anyone else's, and the public read never carries it.
   */
  late_reports: z.array(z.object({ report_version: z.number().int().min(1), late: z.enum(["RETRYING", "WITH_THE_TEAM"]) }).strict())
    .min(1).max(WEB_CONTRACT_LIMITS.reportVersionsMax).optional()
}).strict();
export type OwnPublicDebate = z.infer<typeof OwnPublicDebateSchema>;
