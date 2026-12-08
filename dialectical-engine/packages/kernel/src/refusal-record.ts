/**
 * THE REFUSAL RECORD. When a step's own check refuses a model's reply, the reply and the refusal's full detail are sealed with the
 * run (a refusal's detail can quote the reply). What is kept in the clear beside them is this record: at most eight entries, each
 * the machine code of the rule the reply broke and where in the reply it broke it, so a refused call can be understood without
 * opening the reply.
 *  - `code`: the schema library's issue code (`invalid_type`, `unrecognized_keys`, `too_big`, …) or the step's own code
 *    (`TEXT_NOT_IN_QUESTION_LANGUAGE`, …): letters, digits and underscore, at most 64 characters.
 *  - `path`: field names joined by dots, list positions as numbers, `?` for a name the step's answer form does not state (a key
 *    the AI invented), at most 96 characters; null when the refusal names no place in the reply (a reply that could not be
 *    read at all, or a refusal of the whole reply).
 * Which names may stand in a path is decided where the record is made (packages/providers refusal-record.ts: only the names the
 * step's own answer form states). This file holds the record's shape, which the ledger's writer and the database's CHECK on
 * `ledger.raw_artifact.refusal_issues` (migration 0233) hold too: an entry that does not fit is left out, never stored.
 *
 * The column stores each entry as `code` or `code@path`; `refusalIssuesColumn` writes it and `refusalIssuesOf` reads it back.
 */
export const REFUSAL_RECORD_LIMITS = Object.freeze({ entries: 8, codeChars: 64, pathChars: 96, positionDigits: 6 } as const);

export type RefusalIssue = Readonly<{ code: string; path: string | null }>;

const CODE = /^[A-Za-z0-9_]{1,64}$/u;
/** One path segment: a list position (at most six digits), a name, or `?`. A name is the answer form's; this is only its shape. */
const SEGMENT = /^(?:\?|[0-9]{1,6}|[A-Za-z_][A-Za-z0-9_]{0,63})$/u;

/** Whether a code fits the record. */
export function isRefusalCode(code: unknown): code is string {
  return typeof code === "string" && CODE.test(code);
}

/** Whether a path fits the record: 1 to 96 characters of segments joined by dots. */
export function isRefusalPath(path: unknown): path is string {
  return typeof path === "string" && path.length >= 1 && path.length <= REFUSAL_RECORD_LIMITS.pathChars
    && path.split(".").every((segment) => SEGMENT.test(segment));
}

/** Whether an entry fits the record. */
export function isRefusalIssue(issue: unknown): issue is RefusalIssue {
  if (typeof issue !== "object" || issue === null) return false;
  const { code, path } = issue as { code?: unknown; path?: unknown };
  return isRefusalCode(code) && (path === null || isRefusalPath(path));
}

/**
 * A path made to fit: whole segments from the start while the path stays within 96 characters. A segment that does not fit the
 * record's shape is written as `?`. Null when not even the first segment fits.
 */
export function fittedRefusalPath(segments: readonly string[]): string | null {
  let path = "";
  for (const raw of segments) {
    const segment = SEGMENT.test(raw) ? raw : "?";
    const next = path === "" ? segment : `${path}.${segment}`;
    if (next.length > REFUSAL_RECORD_LIMITS.pathChars) break;
    path = next;
  }
  return path === "" ? null : path;
}

/**
 * The column's value: each entry that fits the record as `code` or `code@path`, an entry given twice once (its first place), at
 * most the first eight, in order; null when none fits. It never throws: the row it rides on holds a reply already billed.
 */
export function refusalIssuesColumn(issues: readonly RefusalIssue[] | null | undefined): string[] | null {
  if (!Array.isArray(issues)) return null;
  const entries: string[] = [];
  for (const issue of issues) {
    if (!isRefusalIssue(issue)) continue;
    const entry = issue.path === null ? issue.code : `${issue.code}@${issue.path}`;
    if (!entries.includes(entry)) entries.push(entry);
    if (entries.length === REFUSAL_RECORD_LIMITS.entries) break;
  }
  return entries.length === 0 ? null : entries;
}

/** The record read back from the column: its entries, or null when the column is empty or holds anything else. */
export function refusalIssuesOf(column: unknown): readonly RefusalIssue[] | null {
  if (!Array.isArray(column) || column.length === 0 || column.length > REFUSAL_RECORD_LIMITS.entries) return null;
  const issues: RefusalIssue[] = [];
  for (const entry of column) {
    if (typeof entry !== "string") return null;
    const at = entry.indexOf("@");
    const issue = Object.freeze({ code: at < 0 ? entry : entry.slice(0, at), path: at < 0 ? null : entry.slice(at + 1) });
    if (!isRefusalIssue(issue)) return null;
    issues.push(issue);
  }
  return Object.freeze(issues);
}
