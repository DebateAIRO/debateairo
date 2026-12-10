import type { Row } from "./types.js";

/** The export's one build failure: the database's rows had an unexpected shape, or a sealed value that must open did not. */
export class DataExportBuildError extends Error {
  constructor(readonly code: "DATA_EXPORT_DECRYPT_FAILED" | "DATA_EXPORT_SOURCE_FAILED", cause?: unknown) {
    super(code, { cause });
    this.name = "DataExportBuildError";
  }
}

export type RawRow = Record<string, unknown>;

export function row(value: unknown): RawRow {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new DataExportBuildError("DATA_EXPORT_SOURCE_FAILED");
  return value as RawRow;
}

export function rows(value: unknown): RawRow[] {
  if (!Array.isArray(value)) throw new DataExportBuildError("DATA_EXPORT_SOURCE_FAILED");
  return value.map(row);
}

/** Exactly the listed columns of one raw row; a listed column the row lacks fails the export rather than leave it out. */
export function project(source: RawRow, columns: readonly string[]): Row {
  const output: Record<string, unknown> = {};
  for (const name of columns) {
    if (!Object.hasOwn(source, name)) throw new DataExportBuildError("DATA_EXPORT_SOURCE_FAILED");
    output[name] = source[name];
  }
  return output;
}

export function string(value: unknown): string {
  if (typeof value !== "string") throw new DataExportBuildError("DATA_EXPORT_SOURCE_FAILED");
  return value;
}
