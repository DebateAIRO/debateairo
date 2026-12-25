import { z } from "zod";
import { EndGameSchema, type CorrectedEndGame, type EndGame } from "./end-game.js";
import type { PublicDebate } from "./index.js";
import { NotebookSchema, type Notebook, type NotebookEntry } from "./notebook.js";
import { PATH_RESULT_LIMITS, SettledItemsSchema, type SettledItem } from "./path-outcome.js";
import { PathIdSchema, type PathId } from "./start-paths.js";

/**
 * What is stored beside a public page's copies (migration 0281), sealed under the page's own key: the end game of one version of its answer,
 * with the public notebook that version can be dug from. `settled`: what each path settled, by its path id, on the first version's piece; an
 * update's holds none (the page takes them from the first, and leaves out every path a contribution on it rewrote). `settled_items`: the same
 * item by item (stage 2), absent where no path has any: a piece without them is written, and reads, as before they were.
 */
export const PublicEndGamePieceSchema = z.object({
  v: z.literal(1),
  end_game: EndGameSchema,
  settled: z.record(PathIdSchema, z.string().min(1).max(PATH_RESULT_LIMITS.settledMaxChars)),
  settled_items: z.record(PathIdSchema, SettledItemsSchema).optional(),
  notebook: NotebookSchema
}).strict();
export type PublicEndGamePiece = z.infer<typeof PublicEndGamePieceSchema>;

/**
 * Ruling 37, the one thing a page keeps for good about its end game: whether the question could harm the person's health, legal position or
 * money. Written for every debate that asked for a thing; it outlives a correction and the six-month clean-up, and goes with the page's key.
 * A digit, never a word: a sealed row is as long as what it holds, so yes and no must be equally long, or its length alone would tell them apart.
 */
export const PublicAdvicePieceSchema = z.object({ v: z.literal(1), harm: z.union([z.literal(0), z.literal(1)]) }).strict();
export type PublicAdvicePiece = z.infer<typeof PublicAdvicePieceSchema>;
export const publicAdvicePieceOf = (harm: boolean): PublicAdvicePiece => ({ v: 1, harm: harm ? 1 : 0 });

/**
 * THE PUBLIC NOTEBOOK (design 2026-12-22, part 4; Ruling 36): what a public page itself holds, in the notebook's shape (./notebook.ts), so a
 * dig on the page can start from it. The debate's own notebook never goes public: it holds what the person's private digs found and what the
 * page leaves out. This one is built from three things only, each of which the page shows and the check before publishing has read: the page
 * (`body`: its paths and its points), the end game it serves, and what its paths settled.
 *
 * THE ORDER, as the debate's own notebook has it: what the person asked for; the lines each path settled; the points against a path's own
 * answer; then the end game's open list, each item the entry its mark came from. No point the page does not list, no page of its own, and
 * nothing of how the answer was written (`written` is null on every public copy). `settled` names what each path settled, by its path id;
 * `items`: the same item by item, for every path the page has it of. An item left disputed is an open entry with its other side, never a
 * settled one, and a path that settled no item says so as something missing. Why a path refused an objection is in no entry: the page's paths do
 * not hold it. The one place a page can show such a reason is the debate's own first answer, under "Set aside, and why", which is not read here.
 *
 * From an end game staff corrected nothing is taken: the page's own question stands for what the person asked for, and there is no settled
 * line and no open list. Staff's page does not show those texts, so they may repeat what staff took out.
 */
export function publicNotebookOf(body: PublicDebate, endGame: EndGame | CorrectedEndGame, settled: Readonly<Partial<Record<PathId, string>>>,
  items: Readonly<Partial<Record<PathId, readonly SettledItem[]>>>): Notebook {
  const paths = body.branches?.paths ?? [];
  const corrected = "corrected" in endGame;
  const settledLines = corrected ? [] : paths.flatMap((path) => {
    const from = { path_id: path.path_id, path: path.title };
    const lines = (settled[path.path_id as PathId] ?? "").split(LINE_BREAKS).map((line) => line.trim()).filter((line) => line !== "");
    const ofPath = items[path.path_id as PathId];
    if (ofPath === undefined) return lines.map((text) => entryOf({ ...from, kind: "SETTLED", status: "SETTLED", text }));
    return ofPath.length === 0 ? lines.map((text) => entryOf({ ...from, kind: "GAP", status: "NOT_ARGUED", text }))
      : ofPath.map((one) => entryOf({ ...from, kind: "SETTLED", status: one.open ? "OPEN" : "SETTLED", text: one.text, ...(one.other === null ? {} : { other: one.other }) }));
  });
  // The open list names a disputed item with its other side after it: it is that item's entry, not one more.
  const known = new Set(settledLines.map((entry) => (entry.other === undefined ? entry.text : `${entry.text} (${entry.other})`)));
  const settledTexts = new Set(settledLines.filter((entry) => entry.kind === "SETTLED" && entry.status === "SETTLED").map((entry) => entry.text));
  const open = corrected ? [] : endGame.open.flatMap((item): NewEntry[] => {
    const text = item.text.trim();
    if (known.has(text) && (item.mark === "SETTLED_LEFT_OUT" || !settledTexts.has(text))) return [];
    return [item.mark === "SETTLED_LEFT_OUT" ? entryOf({ kind: "SETTLED", status: "SETTLED", text }) : entryOf({ kind: "GAP", status: GAP_STATUS[item.mark], text })];
  });
  return {
    v: 1,
    entries: [entryOf({ kind: "BRIEF", status: "FOUND", text: corrected ? body.question : endGame.asked_for }), ...settledLines, ...attacksOf(body), ...open]
      .map((entry, at) => ({ ref: `N${String(at + 1)}`, ...entry })),
    rests_on: [],
    written: null
  };
}

type NewEntry = Omit<NotebookEntry, "ref">;
/** An entry with the members given; the others are the empty ones. */
const entryOf = (entry: Pick<NewEntry, "kind" | "status" | "text"> & Partial<NewEntry>): NewEntry =>
  ({ path_id: null, path: null, attack: null, page: null, reason: null, node_ids: [], ...entry });

/** Every character that ends a line (./end-game.ts's one-line rule names the same ones). */
const LINE_BREAKS = /[\n\r\u000B\u000C\u0085\u2028\u2029]+/u;

/** The way back of the open list's marks: the status of the gap each came from. */
const GAP_STATUS = Object.freeze({ STILL_OPEN: "OPEN", NOT_CHECKED: "NOT_ARGUED", FOUND_LEFT_OUT: "FOUND" } as const);

/** The page's points against a path's own answer, each with the points that answer it; the path is the one whose story lists the point. */
function attacksOf(body: PublicDebate): NewEntry[] {
  const nodes = body.answer.nodes ?? [];
  const here = new Set(nodes.map((node) => node.node_id));
  const edges = (body.answer.edges ?? []).filter((edge) => edge.target_kind === "NODE" && here.has(edge.from_node_ref) && here.has(edge.target_ref));
  const stands = new Set(edges.map((edge) => edge.from_node_ref));
  const titleOf = new Map<string, string>((body.branches?.paths ?? []).map((path) => [path.path_id, path.title]));
  return nodes.flatMap((node): NewEntry[] => {
    if (!edges.some((edge) => edge.from_node_ref === node.node_id && edge.relation !== "support" && !stands.has(edge.target_ref))) return [];
    const answers = [...new Set(edges.filter((edge) => edge.target_ref === node.node_id).map((edge) => edge.from_node_ref))];
    const pathId = body.story_short?.paths.find((path) => titleOf.has(path.position_ref) && path.node_refs.includes(node.node_id))?.position_ref ?? null;
    return [entryOf({ kind: "ATTACK", path_id: pathId, path: pathId === null ? null : titleOf.get(pathId) ?? null, text: node.claim, node_ids: [node.node_id, ...answers],
      ...(node.review?.outcome === "dispute" ? { attack: "DISPUTED", status: "OPEN" }
        : answers.length > 0 ? { attack: "ANSWERED", status: "ARGUED" } : { attack: "UNANSWERED", status: "NOT_ARGUED" }) })];
  });
}
