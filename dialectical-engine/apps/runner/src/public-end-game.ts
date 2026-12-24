import { isPublicAddedPathRef, type EndGame, type Notebook, type PublicMaterial } from "@debateai/contract";
import { PATH_RESULT_CARRIERS, PostgresPathResultsRepository, endGamePartOf, notebookPartOf, type AnswerVersionKey, type EndGameParts, type Pool, type WebSealed } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import type { EndGameBasis } from "./investigation-close.js";
import { MAIN_ANSWER_COPY_OUTDATED } from "./dig-retry.js";
import { dossierDigResultOf, type DossierDigResult } from "./investigation-dossier.js";
import type { TreeUpdatePorts } from "./path-climb.js";
import type { PathRewriteDigPath } from "./path-rewrite-material.js";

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

/** A finished text of a path, as a lane read it from the paths' line. */
export type PathTextRead = Readonly<{ ref: string; line: string; summary: string }>;

/**
 * What the paths of each card's digs say beside the text of the path they made, by that path's name: this dig's own, and what the notebook
 * holds as settled from an earlier dig of the same card, which a later dig of it never takes away. A text the path itself said (`said`: every
 * text read for it, and the copy's) is not one of those: the path says something else now.
 */
export function alsoSettledOf(material: Pick<PublicMaterial, "paths" | "digs">, notebook: Notebook, said: readonly PathTextRead[],
  own: Readonly<{ positionRef: string; lines: readonly string[] }> | null): ReadonlyMap<string, readonly string[]> {
  const pathTexts = new Map<string, Set<string>>();
  for (const { ref, line, summary } of [...said, ...material.paths.flatMap((path) => [{ ref: path.ref, line: path.line, summary: path.summary ?? "" },
    { ref: path.ref, line: path.story_line, summary: "" }]), ...material.digs.map((dig) => ({ ref: dig.position_ref, line: dig.line, summary: dig.summary }))]) {
    pathTexts.set(ref, new Set([...pathTexts.get(ref) ?? [], line.trim(), summary.trim()]));
  }
  const also = new Map<string, Set<string>>();
  const add = (ref: string, text: string): void => { also.set(ref, new Set([...also.get(ref) ?? [], text])); };
  for (const entry of notebook.entries) {
    if (entry.kind === "SETTLED" && entry.path_id !== null && isPublicAddedPathRef(entry.path_id) && pathTexts.get(entry.path_id)?.has(entry.text) !== true) add(entry.path_id, entry.text);
  }
  if (own !== null && isPublicAddedPathRef(own.positionRef)) for (const line of own.lines) add(own.positionRef, line);
  return new Map([...also].map(([ref, texts]) => [ref, Object.freeze([...texts])] as const));
}
