import type { Pool } from "pg";
import { TypedDomainError } from "@debateai/kernel";
import type { WebSealed } from "./web-evidence.js";

/**
 * An answer version's end game and notebook, as the two sealed parts that stand beside its text (0275's `core.path_result_part`). The first
 * answer's are written by PostgresPathResultsRepository.recordEndGame. A later version's are written by that version's own writer, in the
 * same statement (`writeAnswerVersion`), so a version and its parts are kept together or not at all.
 *
 * Neither is ever cut, so each part's size is checked instead, before the statement that would write it. A part too large is refused by
 * name (END_GAME_PART_TOO_LARGE) and nothing is written; the log is told the sizes and the version, never a text.
 */

/** Which version of the answer: "first", or the id of the update that wrote it. */
export type AnswerVersionKey = "first" | string;

/** A version's two parts, each sealed under the debate they are kept with, for the carrier `core.path_result_part` and its own part name. */
export type EndGameParts = Readonly<{ endGame: WebSealed; notebook: WebSealed }>;

/** 0275's bound for each of the two, measured on the sealed envelope as text. */
const END_GAME_PART_MAX_BYTES = 1_048_576;

/** The part that keeps a version's end game. */
export const endGamePartOf = (version: AnswerVersionKey): string => `endgame:${version.toLowerCase()}`;
/** The part that keeps the notebook a version was written from. */
export const notebookPartOf = (version: AnswerVersionKey): string => `notebook:${version.toLowerCase()}`;

/** 0275's own size check. */
const SIZE_CHECK = "path_result_part_content_size";
const refusedBySize = (error: unknown): boolean => typeof error === "object" && error !== null
  && (error as { readonly code?: unknown }).code === "23514" && (error as { readonly constraint?: unknown }).constraint === SIZE_CHECK;

/**
 * Runs `write`, the statement that writes both parts, holding each to the size line: before it, by measuring, and after it, should the
 * table's own check refuse (it stores a few spaces more than is measured here).
 */
export async function withinPartSize<T>(version: AnswerVersionKey, parts: EndGameParts, write: () => Promise<T>): Promise<T> {
  const bytesOf = (part: WebSealed): number => Buffer.byteLength(JSON.stringify(part.envelope), "utf8");
  const [endGame, notebook] = [bytesOf(parts.endGame), bytesOf(parts.notebook)];
  const tooLarge = (): TypedDomainError => {
    console.warn(JSON.stringify({ kind: "END_GAME_PART_TOO_LARGE", version, end_game_bytes: endGame, notebook_bytes: notebook }));
    return new TypedDomainError("END_GAME_PART_TOO_LARGE", "An answer's end game or its notebook is too large to be kept");
  };
  if (Math.max(endGame, notebook) > END_GAME_PART_MAX_BYTES) throw tooLarge();
  try {
    return await write();
  } catch (error) {
    if (refusedBySize(error)) throw tooLarge();
    throw error;
  }
}

/**
 * Runs the writer of an answer version: one SELECT that answers one row with an `outcome`. With parts, both are written in the same
 * statement, only when it answers RECORDED, and kept with `runId`: the debate whose key they are sealed under. Without parts the statement
 * is sent as it is. The row is the writer's own.
 */
export async function writeAnswerVersion<Row extends Readonly<{ outcome: string }>>(pool: Pick<Pool, "query">,
  writer: Readonly<{ sql: string; values: readonly unknown[] }>,
  kept: Readonly<{ runId: string; version: AnswerVersionKey }> & EndGameParts | null): Promise<Row> {
  if (kept === null) return (await pool.query<Row>(writer.sql, [...writer.values])).rows[0]!;
  const next = writer.values.length + 1;
  const partWhenRecorded = (at: number): string =>
    `CASE WHEN written.outcome = 'RECORDED' THEN core.record_path_result_part($${next},$${at},$${at + 1}::jsonb,$${at + 2}) END`;
  const sql = `WITH written AS MATERIALIZED (${writer.sql}) SELECT written.*, `
    + `${partWhenRecorded(next + 1)} AS end_game, ${partWhenRecorded(next + 4)} AS notebook FROM written`;
  return withinPartSize(kept.version, kept, async () => (await pool.query<Row>(sql, [...writer.values, kept.runId,
    endGamePartOf(kept.version), JSON.stringify(kept.endGame.envelope), kept.endGame.attestation,
    notebookPartOf(kept.version), JSON.stringify(kept.notebook.envelope), kept.notebook.attestation])).rows[0]!);
}
