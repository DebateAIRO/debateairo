import type { Pool } from "pg";
import { TypedDomainError } from "@debateai/kernel";
import type { WebSealed } from "./web-evidence.js";

/**
 * An answer version's end game and notebook, as the two sealed parts that stand beside its text (0277's `core.path_result_part`). The first
 * answer's are written by PostgresPathResultsRepository.recordEndGame. A later version's are written by that version's own writer, in the
 * same statement (`writeAnswerVersion`), which undoes itself when a part is not kept: a version and its parts are kept together or not at
 * all, also when the parts are kept with another debate than the one the writer checks.
 *
 * Neither is ever cut, so each part's size is checked instead, before the statement that would write it. A part too large is refused by
 * name (END_GAME_PART_TOO_LARGE) and nothing is written; the log is told the sizes and the version, never a text.
 */

/** Which version of the answer: "first", or the id of the update that wrote it. */
export type AnswerVersionKey = "first" | string;

/** A version's two parts, each sealed under the debate they are kept with, for the carrier `core.path_result_part` and its own part name. */
export type EndGameParts = Readonly<{ endGame: WebSealed; notebook: WebSealed }>;

/** 0277's bound for each of the two, measured on the sealed envelope as text. */
const END_GAME_PART_MAX_BYTES = 1_048_576;

/** The part that keeps a version's end game. */
export const endGamePartOf = (version: AnswerVersionKey): string => `endgame:${version.toLowerCase()}`;
/** The part that keeps the notebook a version was written from. */
export const notebookPartOf = (version: AnswerVersionKey): string => `notebook:${version.toLowerCase()}`;

/** 0277's own size check. */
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

/** The part that keeps the end game report `reportId` was told of. */
export const reportEndGamePartOf = (reportId: string): string => `report:${reportId.toLowerCase()}`;

/** The end game a report's answer was told of, sealed under the debate it is kept with, for `core.path_result_part` and the report's part name. */
export type ReportEndGamePart = Readonly<{ runId: string; sealed: WebSealed }>;

const REPORT_PART_REFUSED = /REPORT_END_GAME_PART:([A-Z_]+)/u;

/**
 * Runs the writer of a report: one SELECT that answers one row with an `outcome`. With an end game, its part is written in the same statement,
 * only when it answers RECORDED: a report stands with the end game it was told of or not at all, and one that stands already is given none.
 * When the part answers anything else, or nothing, the statement undoes itself, as an answer version's does, and END_GAME_PARTS_NOT_KEPT is thrown.
 * Without one the statement is sent as it is.
 */
export async function writeReportWithEndGame<Row extends Readonly<{ outcome: string }>>(pool: Pick<Pool, "query">,
  writer: Readonly<{ sql: string; values: readonly unknown[] }>, reportId: string, endGame: ReportEndGamePart | null): Promise<Row["outcome"]> {
  if (endGame === null) return (await pool.query<Row>(writer.sql, [...writer.values])).rows[0]!.outcome;
  const next = writer.values.length + 1;
  const sql = `WITH written AS MATERIALIZED (${writer.sql}), kept AS MATERIALIZED (SELECT written.outcome, CASE WHEN written.outcome = 'RECORDED' `
    + `THEN core.record_path_result_part($${next},$${next + 1},$${next + 2}::jsonb,$${next + 3}) END AS end_game FROM written) SELECT kept.outcome, `
    + "CASE WHEN kept.outcome = 'RECORDED' AND kept.end_game IS DISTINCT FROM 'RECORDED' "
    + "THEN ('REPORT_END_GAME_PART:' || COALESCE(kept.end_game, 'NONE'))::integer END AS refused FROM kept";
  try {
    return (await pool.query<Row>(sql, [...writer.values, endGame.runId, reportEndGamePartOf(reportId), JSON.stringify(endGame.sealed.envelope),
      endGame.sealed.attestation])).rows[0]!.outcome;
  } catch (error) {
    const refused = (error as { readonly code?: unknown } | null)?.code === "22P02" ? REPORT_PART_REFUSED.exec(String((error as Error).message)) : null;
    if (refused === null) throw error;
    console.warn(JSON.stringify({ kind: "END_GAME_PARTS_NOT_KEPT", run_id: endGame.runId, report_id: reportId, end_game: refused[1] }));
    throw new TypedDomainError("END_GAME_PARTS_NOT_KEPT", "A report was not written: the end game it was told of could not be kept with it");
  }
}

/** The words the statement refuses with when a version would stand without both its parts: the outcome each part answered. */
const PARTS_REFUSED = /END_GAME_PARTS:([A-Z_]+),([A-Z_]+)/u;
/** What each part answered, when `error` is that refusal (a cast made to fail, 22P02); null for every other error. */
function refusedParts(error: unknown): Readonly<{ endGame: string; notebook: string }> | null {
  if (typeof error !== "object" || error === null || (error as { readonly code?: unknown }).code !== "22P02") return null;
  const found = PARTS_REFUSED.exec(String((error as { readonly message?: unknown }).message));
  return found === null ? null : { endGame: found[1]!, notebook: found[2]! };
}

/**
 * Runs the writer of an answer version: one SELECT that answers one row with an `outcome`. With parts, both are written in the same
 * statement, only when it answers RECORDED, and kept with `runId`: the debate whose key they are sealed under, which need not be the one
 * the writer checks. Without parts the statement is sent as it is. The row is the writer's own.
 *
 * A version is never RECORDED without both its parts. When one answers anything else (RUN_ERASED: `runId` was erased; ALREADY: it holds
 * such a part), the statement ends in a cast made to fail, so Postgres undoes all of it, the version included. That is thrown as
 * END_GAME_PARTS_NOT_KEPT, and the log is told the ids and the two outcomes. In a transaction of the caller's own, the caller rolls back.
 */
export async function writeAnswerVersion<Row extends Readonly<{ outcome: string }>>(pool: Pick<Pool, "query">,
  writer: Readonly<{ sql: string; values: readonly unknown[] }>,
  kept: Readonly<{ runId: string; version: AnswerVersionKey }> & EndGameParts | null): Promise<Row> {
  if (kept === null) return (await pool.query<Row>(writer.sql, [...writer.values])).rows[0]!;
  const next = writer.values.length + 1;
  const partWhenRecorded = (at: number): string =>
    `CASE WHEN written.outcome = 'RECORDED' THEN core.record_path_result_part($${next},$${at},$${at + 1}::jsonb,$${at + 2}) END`;
  const sql = `WITH written AS MATERIALIZED (${writer.sql}), kept AS MATERIALIZED (SELECT written.*, `
    + `${partWhenRecorded(next + 1)} AS end_game, ${partWhenRecorded(next + 4)} AS notebook FROM written) SELECT kept.*, `
    + "CASE WHEN kept.outcome = 'RECORDED' AND (kept.end_game IS DISTINCT FROM 'RECORDED' OR kept.notebook IS DISTINCT FROM 'RECORDED') "
    + "THEN ('END_GAME_PARTS:' || COALESCE(kept.end_game, 'NONE') || ',' || COALESCE(kept.notebook, 'NONE'))::integer END AS refused FROM kept";
  try {
    return await withinPartSize(kept.version, kept, async () => (await pool.query<Row>(sql, [...writer.values, kept.runId,
      endGamePartOf(kept.version), JSON.stringify(kept.endGame.envelope), kept.endGame.attestation,
      notebookPartOf(kept.version), JSON.stringify(kept.notebook.envelope), kept.notebook.attestation])).rows[0]!);
  } catch (error) {
    const refused = refusedParts(error);
    if (refused === null) throw error;
    console.warn(JSON.stringify({ kind: "END_GAME_PARTS_NOT_KEPT", run_id: kept.runId, version: kept.version,
      end_game: refused.endGame, notebook: refused.notebook }));
    throw new TypedDomainError("END_GAME_PARTS_NOT_KEPT", "An answer's version was not written: its end game and notebook could not both be kept");
  }
}
