import { z } from "zod";
import { END_GAME_LIMITS, EndGameSourceSchema, wholeText } from "./end-game.js";

/**
 * THE NOTEBOOK (design 2026-12-22, part 4): everything a debate found, as numbered entries with a status, built by code from what the run
 * stored, with no AI call. The end game (./end-game.ts) is written and checked from it. It is never cut and never shortened: an entry's
 * text has no upper limit (the size of the whole is checked where it is stored, packages/db, 0277), and the length below, on a path's title
 * and a reason, is a guard against a runaway. It is stored with the answer version it produced and never shown.
 *
 *  - `entries`: `ref` is N1, N2, …, each used once; `path_id` and `path` name the path it comes from (its title), null when none; `attack`
 *    is how an attack ended; `page` is where an example was found; `reason` is why it was set aside; `node_ids` are the points behind it;
 *  - `rests_on`: for a line of the end game (`part` and `line` count from 0), the refs of the material it rests on: entries, but also
 *    paths, points and pages, so a ref here need not be an entry's;
 *  - `written`: the writing that was served (the reply's reference and its try, the checks' references, whether it was checked); null before
 *    the writing and on every public copy.
 */
const NotebookKindSchema = z.enum(["BRIEF", "SETTLED", "ATTACK", "EXAMPLE", "GAP", "PATH_FAILED"]);
export type NotebookKind = z.infer<typeof NotebookKindSchema>;
const NotebookStatusSchema = z.enum(["FOUND", "ARGUED", "SETTLED", "OPEN", "SET_ASIDE", "NOT_ARGUED"]);
export type NotebookStatus = z.infer<typeof NotebookStatusSchema>;

const id = z.string().min(1);
const words = wholeText.max(END_GAME_LIMITS.entryTextMaxChars);

const NotebookEntrySchema = z.object({
  ref: z.string().regex(/^N[1-9][0-9]*$/u),
  kind: NotebookKindSchema,
  status: NotebookStatusSchema,
  path_id: id.nullable(),
  path: words.nullable(),
  text: wholeText,
  attack: z.enum(["ANSWERED", "DISPUTED", "UNANSWERED"]).nullable(),
  page: EndGameSourceSchema.nullable(),
  reason: words.nullable(),
  node_ids: z.array(id)
}).strict();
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
