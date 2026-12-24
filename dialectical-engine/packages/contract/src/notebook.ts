import { z } from "zod";
import { PATH_RESULT_LIMITS } from "@debateai/kernel";
import { END_GAME_LIMITS, EndGameSourceSchema, NotebookEntryRefSchema, oneLineText, wholeText } from "./end-game.js";
import { TypedPathIdSchema } from "./path-outcome.js";

/**
 * THE NOTEBOOK (design 2026-12-22, part 4): everything a debate found, as numbered entries with a status, built by code from what the run
 * stored, with no AI call. The end game (./end-game.ts) is written and checked from it. It is never cut and never shortened: an entry's
 * text has no upper limit (the size of the whole is checked where it is stored, packages/db, 0280), and the length below, on a path's title
 * and a reason, is a guard against a runaway. It is stored with the answer version it produced and never shown.
 *
 *  - `entries`: `ref` is N1, N2, …, each used once; `path_id` and `path` name the path it comes from (its title), null when none; `attack`
 *    is how an attack ended; `page` is where an example was found; `reason` is why it was set aside; `node_ids` are the points behind it;
 *  - `rests_on`: for a line of the end game (`part` and `line` count from 0), the refs of the material it rests on: entries, but also
 *    paths, points and pages, so a ref here need not be an entry's;
 *  - `written`: the writing that was served (the reply's reference and its try, the checks' references, whether it was checked); null before
 *    the writing and on every public copy.
 *
 * Stage 2, each absent where there is nothing to say:
 *  - the kind CONFLICT: two paths settled the same thing differently;
 *  - `other`: the other side of a disputed item, or of a leftover the two AIs did not agree on;
 *  - `leftover`: what the arguing left over, by its kind; `argument` and `reply`: what the extra step's two AIs said of it; `about`: the two
 *    entries of a CONFLICT, by ref; `belongs_to`: the path a MISPLACED entry belongs to;
 *  - `what`: an objection the path did not take, in a few words, beside its `reason`;
 *  - `extract`: where an EXAMPLE stands in the pages' packs: the run of the dig that read it (null: the first debate), the path and its label.
 *    It may name a run because the notebook is private: no AI and no public copy gets it.
 */
const NotebookKindSchema = z.enum(["BRIEF", "SETTLED", "ATTACK", "EXAMPLE", "GAP", "PATH_FAILED", "CONFLICT"]);
export type NotebookKind = z.infer<typeof NotebookKindSchema>;
const NotebookStatusSchema = z.enum(["FOUND", "ARGUED", "SETTLED", "OPEN", "SET_ASIDE", "NOT_ARGUED"]);
export type NotebookStatus = z.infer<typeof NotebookStatusSchema>;

/** What a debate leaves over, in the order the leftovers are argued. */
export const NOTEBOOK_LEFTOVER_ORDER = Object.freeze(["CONFLICT", "MISSING_PART", "UNTAKEN_FIX", "UNUSED_EXAMPLE", "MISPLACED"] as const);
export type NotebookLeftover = typeof NOTEBOOK_LEFTOVER_ORDER[number];
export const NOTEBOOK_LIMITS = Object.freeze({ otherMaxChars: 1_000,
  /** What each of the extra step's two AIs said. */
  argumentMaxChars: 3_100 });

const id = z.string().min(1);
const words = wholeText.max(END_GAME_LIMITS.entryTextMaxChars);

const NotebookEntrySchema = z.object({
  ref: NotebookEntryRefSchema,
  kind: NotebookKindSchema,
  status: NotebookStatusSchema,
  path_id: id.nullable(),
  path: words.nullable(),
  text: wholeText,
  attack: z.enum(["ANSWERED", "DISPUTED", "UNANSWERED"]).nullable(),
  page: EndGameSourceSchema.nullable(),
  reason: words.nullable(),
  node_ids: z.array(id),
  other: wholeText.max(NOTEBOOK_LIMITS.otherMaxChars).optional(),
  leftover: z.enum(NOTEBOOK_LEFTOVER_ORDER).optional(),
  argument: wholeText.max(NOTEBOOK_LIMITS.argumentMaxChars).optional(),
  reply: wholeText.max(NOTEBOOK_LIMITS.argumentMaxChars).optional(),
  about: z.array(NotebookEntryRefSchema).length(2).optional(),
  belongs_to: TypedPathIdSchema.optional(),
  what: oneLineText(PATH_RESULT_LIMITS.settlesWhatMaxChars).optional(),
  extract: z.object({ dig: id.nullable(), path_id: id, label: id }).strict().optional()
}).strict().superRefine((entry, context) => {
  const refuse = (path: string, message: string): void => context.addIssue({ code: "custom", path: [path], message });
  if (entry.argument !== undefined && entry.leftover === undefined) refuse("argument", "only a leftover is argued");
  if (entry.reply !== undefined && entry.argument === undefined) refuse("reply", "a reply answers an argument");
  if (entry.about !== undefined && (entry.leftover !== "CONFLICT" || entry.about[0] === entry.about[1])) {
    refuse("about", "only a conflict is about two entries, and they are two");
  }
  if (entry.belongs_to !== undefined && (entry.leftover !== "MISPLACED" || entry.belongs_to === entry.path_id)) {
    refuse("belongs_to", "only a misplaced entry belongs to another path than its own");
  }
  if (entry.what !== undefined && entry.reason === null) refuse("what", "an objection not taken has its reason");
  if (entry.extract !== undefined && entry.kind !== "EXAMPLE") refuse("extract", "only an example has an extract");
});
export type NotebookEntry = z.infer<typeof NotebookEntrySchema>;

export const NotebookSchema = z.object({
  v: z.literal(1),
  entries: z.array(NotebookEntrySchema).superRefine((entries, context) => {
    if (new Set(entries.map((entry) => entry.ref)).size !== entries.length) {
      context.addIssue({ code: "custom", message: "an entry's ref is used once" });
    }
  }),
  rests_on: z.array(z.object({
    part: z.number().int().nonnegative(),
    line: z.number().int().nonnegative(),
    refs: z.array(id)
  }).strict()),
  written: z.object({
    artifact_ref: id,
    attempt: z.number().int().nonnegative(),
    check_refs: z.array(id),
    checked: z.boolean()
  }).strict().nullable()
}).strict();
export type Notebook = z.infer<typeof NotebookSchema>;
