import { READING_LEVELS } from "@debateai/kernel";
import { z } from "zod";
import { CorrectedEndGameSchema, EndGameSchema } from "./end-game.js";
import { NotebookSchema } from "./notebook.js";
import { SettledItemsSchema } from "./path-outcome.js";
import { StoryFateSchema } from "./story.js";
import { DIG_LEVEL_MAX, LINKED_PUBLIC_CARDS_MAX, PositionRefSchema } from "./web.js";

/**
 * Decision 13: what the runner may read of a public debate: the page and nothing else, sealed for it by the API under a live run's key
 * (0147's identity.public_material), because the runner holds no publication key and a stranger's AI work must read nothing private. Ids
 * here are the page's own: never a run id.
 */
const MaterialTextSchema = z.string().min(1).max(40_000);
/** Whether the copy can hold `text` as one of its texts. A dig on an open point whose words it cannot hold is refused before anything is charged. */
export const fitsPublicMaterialText = (text: string): boolean => MaterialTextSchema.safeParse(text).success;
export const PublicMaterialPointSchema = z.object({
  id: z.string().min(1).max(200),
  text: MaterialTextSchema,
  on_id: z.string().min(1).max(200).nullable(),
  side: z.enum(["for", "against"]).nullable(),
  disputed: z.boolean()
}).strict();
export const PublicMaterialExtractSchema = z.object({
  point_id: z.string().min(1).max(200),
  label: z.string().min(1).max(32),
  site: z.string().min(1).max(500),
  title: z.string().max(2_000).nullable(),
  link: z.string().max(4_000).nullable(),
  quote: z.string().min(1).max(4_000),
  note: z.string().max(4_000).nullable()
}).strict();
export const PublicMaterialPathSchema = z.object({
  ref: PositionRefSchema,
  story_line: MaterialTextSchema,
  story_fate: StoryFateSchema,
  /** Its newest text on the page, when a contribution changed it. */
  line: MaterialTextSchema,
  summary: MaterialTextSchema.nullable(),
  fate: StoryFateSchema,
  /** When that text was written (the source's time); null: the first snapshot's. */
  written_at: z.iso.datetime().nullable(),
  points: z.array(PublicMaterialPointSchema),
  extracts: z.array(PublicMaterialExtractSchema)
}).strict();
export const PublicMaterialDigSchema = z.object({
  ref: z.uuid(),
  /** The dig it was dug from (its reference), or null: the first debate. */
  parent_ref: z.uuid().nullable(),
  position_ref: PositionRefSchema,
  level: z.number().int().min(1).max(DIG_LEVEL_MAX),
  contributed_at: z.iso.datetime(),
  line: MaterialTextSchema,
  summary: MaterialTextSchema,
  fate: StoryFateSchema,
  what_changed: z.array(MaterialTextSchema),
  paths: z.array(PublicMaterialPathSchema)
}).strict();
/**
 * What a dig writes the whole answer again from (the end game, stage 1): the answer as the page serves it and the page's own notebook. Once
 * staff changed the page, or where the page holds no structure of the answer it shows, `end_game` is that answer's two plain texts with its
 * advice mark (`CorrectedEndGameSchema`), and `notebook` is built afresh from the page as it reads now.
 *
 * `page_items`: of each path of the debate that a contribution rewrote, by its reference, when the text the page shows was written, to the
 * instant, and the items the page shows there (null: none). So a dig starts from what the page shows also when that contribution's own row is
 * gone, its person having deleted their account, and never from an older one. Absent: no path was rewritten. A runner of a release before this
 * member cannot read such a copy and leaves the dig for a runner that can.
 */
export const PublicEndGameBaseSchema = z.object({
  end_game: z.union([EndGameSchema, CorrectedEndGameSchema]),
  notebook: NotebookSchema,
  page_items: z.record(PositionRefSchema, z.object({ written_at: z.iso.datetime(), items: SettledItemsSchema.nullable() }).strict()).optional()
}).strict();
export type PublicEndGameBase = z.infer<typeof PublicEndGameBaseSchema>;

export const PublicMaterialSchema = z.object({
  v: z.literal(1),
  publication_ref: z.uuid(),
  as_of: z.iso.datetime(),
  question: MaterialTextSchema,
  language: z.string().max(64).nullable(),
  answer: z.object({ headline: MaterialTextSchema, summary: MaterialTextSchema, change: MaterialTextSchema, confidence: MaterialTextSchema.nullable() }).strict().nullable(),
  /** The main answer as the page shows it now, with how many versions led to it; null: the first snapshot's still stands. */
  main_answer: z.object({ version: z.number().int().min(1), segments: z.array(MaterialTextSchema).min(1) }).strict().nullable(),
  paths: z.array(PublicMaterialPathSchema),
  digs: z.array(PublicMaterialDigSchema),
  /** The newest report's answer on the page, for a later version's writer (decision 26's "earlier" line). */
  earlier_report: z.object({ version: z.number().int().min(1), segments: z.array(MaterialTextSchema).min(1) }).strict().nullable(),
  /** The reading level the debate was asked at, as its page carries it, for the public report's writer. Last and optional: a copy kept before it parses. */
  reading_level: z.enum(READING_LEVELS).optional(),
  /**
   * Only on the copy of a dig on a card under the main question (its reference names the card, PUBLIC_ADDED_PATH_PREFIX): the card's place and
   * its text, as the API read it when it admitted the dig, from the page (what would change the answer, an objection) or from the debate's
   * owner's own list (a path left out before Start), never from what the dig sent. The new path is written from it. An open point of the
   * page's answer that belongs to no path is such a card too: its place is its own words' name (PUBLIC_OPEN_POINT_PLACE). A runner of a release
   * before this member cannot read such a copy and leaves the dig for a runner that can.
   */
  card: z.object({ place: z.string().min(1).max(160), text: MaterialTextSchema,
    /** Only on a dig of several linked cards: the others, in their fixed order. The new path is written from all of them. */
    linked: z.array(z.object({ place: z.string().min(1).max(160), text: MaterialTextSchema }).strict()).min(1).max(LINKED_PUBLIC_CARDS_MAX - 1).optional()
  }).strict().optional(),
  /**
   * Only on the copy of a dig on an open point of the page's answer that belongs to a path: the point's words, read from the page, and its path,
   * the one the dig is on. A point of no path is `card` above, and a dig on the path such a dig added finds the point by the name in the path's
   * reference. Absent: no such point, or the page no longer showed it when the dig joined. A runner of a release before this member cannot read
   * such a copy.
   */
  open_point: z.object({ text: MaterialTextSchema, path_id: PositionRefSchema }).strict().optional(),
  /** Only on the copy of a dig on a page whose first debate had an end game; a report's copy never has it. Absent: every byte as before. */
  end_game_base: PublicEndGameBaseSchema.optional()
}).strict();
export type PublicMaterial = z.infer<typeof PublicMaterialSchema>;
export type PublicMaterialPath = z.infer<typeof PublicMaterialPathSchema>;
export type PublicMaterialDig = z.infer<typeof PublicMaterialDigSchema>;
export type PublicMaterialPoint = z.infer<typeof PublicMaterialPointSchema>;
