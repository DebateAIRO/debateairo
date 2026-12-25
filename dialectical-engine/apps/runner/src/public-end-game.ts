import { PUBLIC_OPEN_POINT_PLACE, PathSettlesSchema, isPublicAddedPathRef, publicAddedPathPlaceOf, type EndGame, type Notebook, type PublicMaterial } from "@debateai/contract";
import { PATH_RESULT_CARRIERS, PostgresPathResultsRepository, endGamePartOf, notebookPartOf, type AnswerVersionKey, type EndGameParts, type Pool, type WebSealed } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { publicOpenPointPlaceOf } from "@debateai/serve";
import type { DugOpenPoint } from "./end-game-after-dig.js";
import type { EndGameBasis } from "./investigation-close.js";
import { MAIN_ANSWER_COPY_OUTDATED } from "./dig-retry.js";
import { dossierDigResultOf, type DossierDigResult } from "./investigation-dossier.js";
import { refsOfPoint } from "./notebook.js";
import type { TreeUpdatePorts } from "./path-climb.js";
import type { ItemsBefore, PathRewriteDigPath, PathRewriteParentPath } from "./path-rewrite-material.js";

/**
 * WHAT A DIG ON A PUBLIC PAGE, OR ON A PERSON'S PRIVATE COPY OF ONE, WRITES THE WHOLE ANSWER AGAIN FROM (the end game, stage 1; the writing
 * itself is ./end-game-after-dig.ts's, as for the owner's own dig). Both lanes read it here, by one rule:
 *  - the page as the API sealed it for this dig (`end_game_base`: the answer the page serves and the page's own notebook), and the newest
 *    version of the answer written after a dig the lane may read. The debate's own notebook, what its owner answered in private and what
 *    the owner's private digs found are never read;
 *  - a version's structure and notebook go on only while the page serves a structure. Once staff changed the page, or where the page holds
 *    none for the answer it shows, a version's may repeat what staff took out or the check never read: its two texts go on alone, over the
 *    notebook the API built from the page as it read.
 */

/** A version of the answer as a lane found it: its two texts, and its two parts, read only when they are used. */
export type VersionFound = Readonly<{ key: AnswerVersionKey; version: number; segments: readonly string[];
  parts: () => Promise<Readonly<{ endGame: EndGame | null; notebook: Notebook | null }>> }>;
export type EarlierAnswer = Readonly<{ version: number; segments: readonly string[] }>;

/**
 * The basis, with the version it stands on; null when the debate never had an end game. A copy without its base, of a debate that had one,
 * is refused for good, since no later try reads another copy: the update ends as failed at once, and the answer before it stays.
 */
export async function publicEndGameBasisOf(input: Readonly<{ material: Pick<PublicMaterial, "end_game_base">; hasEndGame: () => Promise<boolean>;
  newest: () => Promise<VersionFound | null> }>): Promise<Readonly<{ basis: EndGameBasis; earlier: EarlierAnswer | null }> | null> {
  const base = input.material.end_game_base;
  if (base === undefined) {
    if (!await input.hasEndGame()) return null;
    throw new TypedDomainError(MAIN_ANSWER_COPY_OUTDATED, "The debate has an end game and this dig's copy of its page holds none of it");
  }
  const found = await input.newest();
  if (found === null) return Object.freeze({ basis: Object.freeze({ endGame: base.end_game, notebook: base.notebook, version: "first", ownersEndGame: null }), earlier: null });
  const earlier = Object.freeze({ version: found.version, segments: found.segments });
  const { endGame, notebook } = "corrected" in base.end_game ? { endGame: null, notebook: null } : await found.parts();
  return Object.freeze({ earlier, basis: endGame !== null && notebook !== null
    ? Object.freeze({ endGame, notebook, version: found.key, ownersEndGame: null })
    : Object.freeze({ endGame: null, notebook: base.notebook, version: found.key, ownersEndGame: base.end_game }) });
}

/** A version's two parts, kept with the run whose key its text is under; null, each, when it is not there or does not read. */
export async function versionPartsOf(pool: Pool, runId: string, key: AnswerVersionKey): Promise<Readonly<{ endGame: EndGame | null; notebook: Notebook | null }>> {
  const results = new PostgresPathResultsRepository(pool);
  return Object.freeze({ endGame: await results.readEndGame(runId, key), notebook: await results.readNotebook(runId, key) });
}

/** A version's two parts, each sealed by `seal` (under the run whose key the version's text is under). */
export async function sealedPartsOf(updateId: AnswerVersionKey, parts: Readonly<{ endGame: EndGame; notebook: Notebook }>,
  seal: (carrier: typeof PATH_RESULT_CARRIERS.part, id: string, content: unknown) => Promise<WebSealed>): Promise<EndGameParts> {
  return Object.freeze({ endGame: await seal(PATH_RESULT_CARRIERS.part, endGamePartOf(updateId), parts.endGame),
    notebook: await seal(PATH_RESULT_CARRIERS.part, notebookPartOf(updateId), parts.notebook) });
}

/** The first debate's own pages are its person's: neither lane opens them. A page the public one lists carries its own link. */
export const noOwnPages: NonNullable<TreeUpdatePorts["pagesOf"]> = async () => Object.freeze({ packs: null, pageLinkOf: async () => null });

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
const linesOf = (value: unknown): readonly Readonly<{ ref: string; line: string }>[] => (isRecord(value) && Array.isArray(value.dig_paths) ? value.dig_paths : [])
  .flatMap((path: unknown) => (isRecord(path) && typeof path.position_ref === "string" && typeof path.line === "string" ? [{ ref: path.position_ref, line: path.line }] : []));

/**
 * What this dig's own rewrite gave back, from its sealed row as its check left it: its result, and, when it argued several paths, what each of
 * them says. A path with no answer says nothing (`digPaths`: a path debate's paths carry a verdict each, one without an answer none).
 */
export function ownFindingsOf(content: unknown, digPaths: readonly PathRewriteDigPath[]): Readonly<{ result: DossierDigResult | null; lines: readonly string[] }> {
  const judged = digPaths.some((path) => path.verdict !== undefined);
  const answered = new Set(digPaths.filter((path) => !judged || path.verdict !== undefined).map((path) => path.positionRef));
  const lines = linesOf(content).filter((path) => answered.has(path.ref)).map((path) => path.line);
  return Object.freeze({ result: dossierDigResultOf(content), lines: Object.freeze(digPaths.length > 1 ? lines : []) });
}

/**
 * The open point of the page's answer this dig was started from, as its own sealed copy says it, in the page's words: a point of no path (`card`), one of a
 * path (`open_point`), or, for a dig on the whole of the path an earlier dig on a point added, the point that path is named after, while the copy's
 * answer still lists it. With picks such a dig is on something the path says, not on the point. Null: from no such point.
 */
function openPointTextOf(material: Pick<PublicMaterial, "card" | "open_point" | "end_game_base">, own: Readonly<{ rootPath: string | null; onRoot: boolean; picks: readonly unknown[] }>): string | null {
  if (material.card !== undefined) return PUBLIC_OPEN_POINT_PLACE.test(material.card.place) ? material.card.text : null;
  if (material.open_point !== undefined) return material.open_point.text;
  const place = own.onRoot && own.picks.length === 0 && own.rootPath !== null ? publicAddedPathPlaceOf(own.rootPath) : null;
  const endGame = material.end_game_base?.end_game;
  if (place === null || !PUBLIC_OPEN_POINT_PLACE.test(place) || endGame === undefined || "corrected" in endGame) return null;
  return endGame.open.find((item) => publicOpenPointPlaceOf(item.text) === place)?.text ?? null;
}
/**
 * That point as this dig's version closes it (Ruling 132), for both lanes: by what the dig's own text settled (`settled`), which its check has read, and never
 * by what the reply says of the answer. Its entries in the basis's notebook: the one the list of the answer this is written from names for those words, and
 * every open one with those words. Only that notebook and that list are looked in, both the page's (or the copy's) own.
 */
export function publicPointDugOf(material: Parameters<typeof openPointTextOf>[0], basis: Pick<EndGameBasis, "endGame" | "notebook">, own: Parameters<typeof openPointTextOf>[1], settled: string | null): DugOpenPoint | null {
  const text = openPointTextOf(material, own);
  if (text === null) return null;
  const listed = basis.endGame === null || "corrected" in basis.endGame ? [] : basis.endGame.open.filter((item) => item.text.trim() === text.trim());
  const refs = [...new Set([...listed.flatMap((item) => item.dig?.ref ?? []), ...refsOfPoint(basis.notebook, { text })])];
  return Object.freeze({ refs: Object.freeze(refs), settled, open: listed.length > 0 || refs.length > 0 });
}

/** A finished text of a path, as a lane read it from the paths' line, with the items it settles. */
export type PathTextRead = Readonly<{ ref: string; line: string; summary: string; items?: readonly Readonly<{ item: string }>[] }>;

/**
 * What the paths of each card's digs say beside the text of the path they made, by that path's name: this dig's own, and what the notebook
 * holds as settled from an earlier dig of the same card, which a later dig of it never takes away. A text the path itself said (`said`: every
 * text read for it with its items, and the copy's) is not one of those: the path says something else now. Nor is an open entry, or one with
 * another side: only a path's own items are ever so.
 */
export function alsoSettledOf(material: Pick<PublicMaterial, "paths" | "digs">, notebook: Notebook, said: readonly PathTextRead[],
  own: Readonly<{ positionRef: string; lines: readonly string[] }> | null): ReadonlyMap<string, readonly string[]> {
  const pathTexts = new Map<string, Set<string>>();
  for (const { ref, line, summary, items } of [...said, ...material.paths.flatMap((path) => [{ ref: path.ref, line: path.line, summary: path.summary ?? "" },
    { ref: path.ref, line: path.story_line, summary: "" }]), ...material.digs.map((dig) => ({ ref: dig.position_ref, line: dig.line, summary: dig.summary }))] as readonly PathTextRead[]) {
    pathTexts.set(ref, new Set([...pathTexts.get(ref) ?? [], line.trim(), summary.trim(), ...(items ?? []).map((one) => one.item.trim())]));
  }
  const also = new Map<string, Set<string>>();
  const add = (ref: string, text: string): void => { also.set(ref, new Set([...also.get(ref) ?? [], text])); };
  for (const entry of notebook.entries) {
    if (entry.kind === "SETTLED" && entry.status === "SETTLED" && entry.other === undefined && entry.path_id !== null && isPublicAddedPathRef(entry.path_id) && pathTexts.get(entry.path_id)?.has(entry.text) !== true) add(entry.path_id, entry.text);
  }
  if (own !== null && isPublicAddedPathRef(own.positionRef)) for (const line of own.lines) add(own.positionRef, line);
  return new Map([...also].map(([ref, texts]) => [ref, Object.freeze([...texts])] as const));
}

/**
 * A rewrite of a path as a lane's own rows hold it: its sealed content, opened. LATER: a newer text is there that this lane may not read yet. PAGE:
 * the page's own text is there and its row is gone, so the items the page shows count, and no older row.
 */
export type StoredPathRewriteText = Readonly<Record<string, unknown>> | "LATER" | "PAGE";

/** When the text the page shows on a path of the debate was written, as the dig's copy names the instant; null where it names none. */
export function pageTextTimeOf(material: Pick<PublicMaterial, "end_game_base">, positionRef: string): number | null {
  const shown = material.end_game_base?.page_items?.[positionRef.toLowerCase()] ?? material.end_game_base?.page_items?.[positionRef];
  return shown === undefined ? null : Date.parse(shown.written_at);
}
const isMark = /^(?<item>.*\S) \(\?\)$/u;

/**
 * What a path of a public page settles before a dig, for both lanes, by the three cases of a private dig (`ItemsBefore`). `rewrites`: the rewrites of
 * that path the lane may read, newest first. The newest that says it in items counts, one without items is passed over; LATER before it: a text only,
 * so the path keeps what that later text settles; PAGE before it: the items the page shows there, a text only where it shows none. None in items, on
 * a path of the first debate (`first`): the items the page shows of a rewrite of it, else the page's own notebook, as the API sealed
 * it for this dig, each settled entry of the path an item that rests on no point named here. A notebook that holds the path's own text there, since a
 * dig changed it without items, is a text only; so is a page staff corrected, whatever else it holds, and a list over the limits of what is stored.
 */
export function publicItemsBeforeOf(material: Pick<PublicMaterial, "end_game_base" | "paths" | "digs">, positionRef: string,
  rewrites: readonly StoredPathRewriteText[], first: boolean): ItemsBefore {
  const TEXT_ONLY: ItemsBefore = Object.freeze({ kind: "TEXT_ONLY" });
  const asItems = (value: unknown): ItemsBefore => {
    const read = PathSettlesSchema.safeParse(value);
    return read.success ? Object.freeze({ kind: "ITEMS", settles: read.data }) : TEXT_ONLY;
  };
  const base = material.end_game_base;
  if (base === undefined || "corrected" in base.end_game) return TEXT_ONLY;
  const ref = positionRef.toLowerCase();
  const shown = (base.page_items?.[ref] ?? base.page_items?.[positionRef])?.items ?? null;
  const ofThePage = (items: NonNullable<typeof shown>): ItemsBefore => (items.length === 0 ? Object.freeze({ kind: "NONE" })
    : asItems({ items: items.map((one) => ({ item: one.text, rests_on: [], disputed: one.open, other: one.other })), not_taken: [], nothing_settled: null }));
  for (const rewrite of rewrites) {
    if (rewrite === "LATER") return TEXT_ONLY;
    if (rewrite === "PAGE") return shown === null ? TEXT_ONLY : ofThePage(shown);
    if (rewrite.settles !== undefined) return asItems(rewrite.settles);
  }
  if (first && shown !== null) return ofThePage(shown);
  const settled = first ? base.notebook.entries.filter((entry) => entry.kind === "SETTLED" && entry.path_id?.toLowerCase() === ref) : [];
  if (settled.length === 0) return Object.freeze({ kind: "NONE" });
  const said = new Set([...material.paths.filter((path) => path.ref.toLowerCase() === ref), ...material.digs.filter((dig) => dig.position_ref.toLowerCase() === ref),
    ...rewrites.flatMap((rewrite) => (typeof rewrite !== "string" && isRecord(rewrite.text) ? [rewrite.text] : []))]
    .flatMap(({ line, summary }) => [line, summary]).flatMap((text) => (typeof text === "string" && text.trim() !== "" ? [text.trim()] : [])));
  if (settled.some((entry) => said.has(entry.text.trim()))) return TEXT_ONLY;
  // A disputed item is never handed on as settled: the notebook names its other side, or ends its text with the mark `settledTextOf` gives one with none.
  return asItems({ items: settled.map(({ text, other, status }) => {
    const item = isMark.exec(text)?.groups?.item;
    return { item: item ?? text, rests_on: [], disputed: item !== undefined || other !== undefined || status === "OPEN", other: other ?? null };
  }), not_taken: [], nothing_settled: null });
}
/** The same as a lane's path holds it (`PathRewriteParentPath.settles`). The page's copy names no question of the debate's other paths, so none is listed. */
export function settlesMemberOf(before: ItemsBefore): Pick<PathRewriteParentPath, "settles"> {
  return before.kind === "TEXT_ONLY" ? {} : { settles: before.kind === "NONE" ? null : before.settles };
}
