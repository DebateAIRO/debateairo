import { z } from "zod";
import { PATH_RESULT_LIMITS, type PathId } from "@debateai/kernel";
import { oneLineText, wholeText } from "./end-game.js";
import { PathIdSchema, type StartMenu } from "./start-paths.js";
import { DIG_MODEL_LIMITS, PathTextSchema, PointOfViewVerdictSchema, TrustWordSchema, type TrustWord } from "./web.js";

/**
 * V4 start step, Task 15 (spec 2026-11-03 §2.7, §4.3): a path debate's results per path. Every chosen path has its
 * answer so far (`PathOutcome`): ready, ready with a reservation, or failed (then it has nothing: no text, no changes,
 * no point-of-view line, no trust word, no evidence). The gap round lists points nobody raised yet, each for a path or
 * for the question as a whole. The trust word comes from the evidence, never from the AI: the same rule for a path
 * (from its points' words) and the main answer (from its paths' words).
 */
export { PATH_RESULT_LIMITS } from "@debateai/kernel";
export { PathIdSchema } from "./start-paths.js";

export const PATH_OUTCOME_STATES = Object.freeze(["READY", "READY_WITH_RESERVATION", "FAILED"] as const);
export type PathOutcomeState = typeof PATH_OUTCOME_STATES[number];

const R = PATH_RESULT_LIMITS;
/** A point of the debate by its id, as an outcome's `rests_on` holds it. */
const pointId = z.string().min(1).max(160);
/** `PathIdSchema`, its value typed as the path id it is. */
export const TypedPathIdSchema = PathIdSchema as unknown as z.ZodType<PathId, PathId>;

/**
 * The end game, stage 2: what a path settled for the thing the person asked for, item by item, and what it did not take.
 *  - `items`: each settled item with the points it rests on; `disputed`: the arguing left it open, and `other` is the other side's version of
 *    it, null when that side gave none;
 *  - `not_taken`: each objection the path did not take: its point, what it asks in a few words, why it was not taken, and the path it belongs
 *    to, null when it is this one's;
 *  - `nothing_settled`: in one line, why there is no item; set exactly when there is none.
 */
export type PathSettles = Readonly<{
  items: readonly Readonly<{ item: string; rests_on: readonly string[]; disputed: boolean; other: string | null }>[];
  not_taken: readonly Readonly<{ point: string; what: string; why: string; path_id: PathId | null }>[];
  nothing_settled: string | null;
}>;

/** What `settled` holds: one item to a line, a disputed one with its other side in brackets, or `(?)` when there is none; without items, `nothing_settled`. */
export function settledTextOf(settles: PathSettles): string {
  if (settles.items.length === 0) return settles.nothing_settled ?? "";
  return settles.items.map((one) => (one.disputed ? `${one.item} (${one.other ?? "?"})` : one.item)).join("\n");
}

const UTF8 = new TextEncoder();
/** The UTF-8 bytes of the whole part a path's items are stored in, `{ settled, settles }` as JSON (at most `PATH_RESULT_LIMITS.settlesMaxBytes`). */
export function settlesBytesOf(settles: PathSettles): number {
  return UTF8.encode(JSON.stringify({ settled: settledTextOf(settles), settles })).length;
}

export const PathSettlesSchema: z.ZodType<PathSettles, PathSettles> = z.object({
  items: z.array(z.object({
    item: oneLineText(R.settlesItemMaxChars),
    rests_on: z.array(pointId),
    disputed: z.boolean(),
    other: oneLineText(R.settlesItemMaxChars).nullable()
  }).strict().refine((one) => one.disputed || one.other === null, { path: ["other"], message: "only a disputed item has another side" })).max(R.settlesItemsMax),
  not_taken: z.array(z.object({
    point: pointId,
    what: oneLineText(R.settlesWhatMaxChars),
    why: wholeText.max(R.settlesWhyMaxChars),
    path_id: TypedPathIdSchema.nullable()
  }).strict()).max(R.settlesNotTakenMax),
  nothing_settled: oneLineText(R.settlesNothingMaxChars).nullable()
}).strict().superRefine((settles, context) => {
  if ((settles.items.length === 0) !== (settles.nothing_settled !== null)) {
    context.addIssue({ code: "custom", path: ["nothing_settled"], message: "a path says that it settled nothing exactly when it has no item" });
  }
  if (settledTextOf(settles).length > R.settledMaxChars) context.addIssue({ code: "custom", path: ["items"], message: "the items are too long together" });
  if (settlesBytesOf(settles) > R.settlesMaxBytes) context.addIssue({ code: "custom", message: "too large to be stored" });
});

/** One settled item as a page may show it. `open`: it is disputed; then `other` is the other side's version, null when that side gave none. */
export type SettledItem = Readonly<{ text: string; open: boolean; other: string | null }>;
export const SettledItemSchema = z.object({
  text: oneLineText(R.settlesItemMaxChars),
  open: z.boolean(),
  other: oneLineText(R.settlesItemMaxChars).nullable()
}).strict().refine((one) => one.open || one.other === null, { path: ["other"], message: "only an open item has another side" });
/** A path's items on a page (./branches.ts). */
export const SettledItemsSchema: z.ZodType<readonly SettledItem[], readonly SettledItem[]> = z.array(SettledItemSchema).max(R.settlesItemsMax);

/** What a page may show of what a path settled: never what an item rests on, nor what was not taken. None when nothing was settled. */
export function settledItemsOf(settles: PathSettles): readonly SettledItem[] {
  return settles.items.map((one) => ({ text: one.item, open: one.disputed, other: one.other }));
}

export const PathOutcomeSchema = z.object({
  state: z.enum(PATH_OUTCOME_STATES),
  text: PathTextSchema.nullable(),
  what_changed: z.array(z.string().trim().min(1).max(DIG_MODEL_LIMITS.sentenceMaxChars)).max(PATH_RESULT_LIMITS.whatChangedMax),
  view: PointOfViewVerdictSchema.nullable(),
  trust: TrustWordSchema.nullable(),
  rests_on: z.array(z.string().min(1).max(160)).max(PATH_RESULT_LIMITS.restsOnMax),
  /**
   * Intent first, part 2, Task 4 (spec 2026-12-21 §7 wording H): in a result debate, what the path settles for the result, one item
   * to a line, as the writer wrote it (line breaks kept). Absent in every other debate and in every row written before it.
   */
  settled: z.string().min(1).max(PATH_RESULT_LIMITS.settledMaxChars).optional(),
  /** The end game, stage 2: the same item by item, `settled` being its text (`settledTextOf`). Absent where the path was not written in items. */
  settles: PathSettlesSchema.optional()
}).strict().superRefine((outcome, context) => {
  if (outcome.state === "FAILED") {
    if (outcome.text !== null || outcome.what_changed.length > 0 || outcome.view !== null || outcome.trust !== null || outcome.rests_on.length > 0
      || outcome.settled !== undefined || outcome.settles !== undefined) {
      context.addIssue({ code: "custom", message: "a failed path has no text, no changes, no view, no trust word, no evidence and nothing settled" });
    }
  } else if (outcome.text === null) {
    context.addIssue({ code: "custom", path: ["text"], message: "a ready path has its text" });
  } else if (outcome.settles !== undefined && outcome.settled === undefined) {
    context.addIssue({ code: "custom", path: ["settles"], message: "what a path settled in items has its text beside it" });
  }
});
export type PathOutcome = z.infer<typeof PathOutcomeSchema>;

export const PathGapRoundSchema = z.object({
  points: z.array(z.object({
    text: z.string().trim().min(1).max(PATH_RESULT_LIMITS.gapPointMaxChars),
    path_id: PathIdSchema.nullable()
  }).strict()).max(PATH_RESULT_LIMITS.gapPointsMax)
}).strict();
export type PathGapRound = z.infer<typeof PathGapRoundSchema>;

/** Strongest first: the weakest of these that a path's (or the answer's) evidence holds is its word. */
const HELD_ORDER: readonly TrustWord[] = Object.freeze(["SURE", "SURE_FOR_CASE", "STILL_ARGUED"]);
function trustWordOf(words: readonly (TrustWord | null)[]): TrustWord | null {
  const given = words.filter((word): word is TrustWord => word !== null);
  if (given.length === 0) return null;
  const held = given.filter((word) => word !== "DIDNT_HOLD");
  if (held.length === 0) return "DIDNT_HOLD";
  return held.reduce((weakest, word) => HELD_ORDER.indexOf(word) > HELD_ORDER.indexOf(weakest) ? word : weakest);
}
/** A path's word from its points' words: none → none; nothing held → DIDNT_HOLD; else the weakest that held. */
export function pathTrustWordOf(pointWords: readonly (TrustWord | null)[]): TrustWord | null {
  return trustWordOf(pointWords);
}
/** The main answer's word from its paths' words, by the same rule. */
export function mainAnswerTrustWordOf(pathWords: readonly (TrustWord | null)[]): TrustWord | null {
  return trustWordOf(pathWords);
}

/**
 * The limit on the word of a path or of the main answer in a debate one company wrote: never "Sure" nor "Sure, for the case named",
 * whoever checked its points. Such a word is withheld (null), never turned into "Still argued", which would say that somebody argued
 * against points all agreed with. Every other word, and every word of a debate of several companies, as it is.
 */
export function oneCompanyTrustWord(word: TrustWord | null, oneCompany: boolean): TrustWord | null {
  return oneCompany && (word === "SURE" || word === "SURE_FOR_CASE") ? null : word;
}

/**
 * The main answer's word in a debate one company wrote whose points were checked (`pointsChecked`: at least one landed check). A path
 * with an answer so far and no word may be one whose word is withheld (`oneCompanyTrustWord`): it stands, so the answer is not "Didn't
 * hold" because another path fell. With no check at all no word is withheld, and the paths' words alone decide, as in every debate.
 */
export function oneCompanyMainTrustWordOf(paths: readonly (Pick<PathOutcome, "state" | "trust"> | null)[], pointsChecked: boolean): TrustWord | null {
  const word = oneCompanyTrustWord(mainAnswerTrustWordOf(paths.map((path) => path?.trust ?? null)), true);
  const stands = pointsChecked && paths.some((path) => path !== null && path.state !== "FAILED" && path.trust === null);
  return word === "DIDNT_HOLD" && stands ? null : word;
}

/** One "+ N more to explore" item: a menu path the person did not choose. */
export type StartMoreItem = Readonly<{ more_id: string; title: string; question: string; is_new: boolean }>;
/** THE "+ N more" builder: the menu paths none of whose viewpoints was chosen, in menu order (`more-<path_ref>`). */
export function startMoreOf(menu: StartMenu, chosenViewpointIds: ReadonlySet<string>): readonly StartMoreItem[] {
  return Object.freeze(menu.paths
    .filter((path) => !path.viewpoint_ids.some((id) => chosenViewpointIds.has(id)))
    .map((path) => Object.freeze({ more_id: `more-${path.path_ref}`, title: path.title, question: path.question, is_new: path.is_new })));
}
