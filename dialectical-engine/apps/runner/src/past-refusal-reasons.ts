/**
 * WHY PAST REPLIES WERE REFUSED: the rule codes of the refused AI replies written before the refusal record (migration 0233).
 *
 * Plain words. When a step's own check refuses an AI's reply, the ledger seals the reply and the check's whole note on why, as
 * ONE record under the debate's own key (`ledger.raw_artifact.content_ciphertext`, `{ rawText, parseErrorDetail }`). Since 0233
 * the broken rule is also kept in the clear as codes (`refusal_issues`); the refused replies before it have no such codes. This
 * file finds those replies, unseals each record under its debate's key and content lease through the same opening calls every
 * reader of sealed content uses, keeps only the check's note (`parseErrorDetail`) and drops the rest at once, and passes the note
 * through the very function that has written the codes since 0233 (`refusalIssuesOfRefusal`). It counts each rule once per reply.
 *
 * What it gives back is counts only: the kind of call (the AI problems page's step, with every id masked), the AI (its provider
 * reference), the reply's failure class, the rule code and how many replies; and how many records could not be opened, by reason
 * code. Never a word of a reply or of a note, never a field name or value, never an id, never a date finer than a day. A rule
 * code is printed only when it is in the known list (the schema library's issue codes, the step codes the short follow-up names,
 * and the two refusal statuses); any other is counted as OTHER, with how many different ones there were, never its text.
 *
 * What is the same as 0233 and what is not. For a record that holds the check's note, the codes are the ones 0233's writer stores
 * for that note. The answer form's names are not known here (they live in the sealed prompt, which this never opens), so the note
 * is read with no names: only the places in the reply would be `?`, and places are not counted. Because places then merge, a
 * reply whose note named more than eight places can show a rule 0233 would have cut at its eight entries; never fewer. A record
 * sealed WITHOUT the note (a reply kept in its own passage store, as the web readers' copying replies are, was sealed so) shows
 * only its refusal status, where 0233, which reads the note before sealing, stores real codes: such replies are counted apart,
 * by their status, and never in the table of rules.
 *
 * It reads in one read-only transaction and writes nothing. Every decision lives in the exported functions; the unit tests drive
 * them without a database (tests/unit/past-refusal-reasons.test.ts), and the real read and opening run in
 * tests/integration/past-refusal-reasons-database.test.ts.
 */
import { aiProblemStepOf } from "@debateai/budget";
import type { CryptoEnvelope } from "@debateai/crypto";
import {
  decryptLeasedContentForRun,
  prepareLeasedContentEncryptionForRun,
  type LeasedPreparedRunContentCipher,
  type Pool
} from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { CONTENT_FOLLOW_UP_SENTENCES, refusalIssuesOfRefusal } from "@debateai/providers";

/** The most records one run opens; the oldest come first, and the rest are counted as not opened (OVER_CAP). */
export const PAST_REFUSALS_MAX_RECORDS = 500 as const;
/** How long one statement may run on the command's connections. */
export const PAST_REFUSALS_STATEMENT_TIMEOUT_MS = 30_000 as const;
/** How long one record waits for its debate's content lease (only an erasure holds it against readers). */
export const PAST_REFUSALS_OPEN_WAIT_MS = 10_000 as const;

/** Why a record was not opened, besides the opening's own codes. */
export const PAST_REFUSALS_NOT_SEALED = "NOT_SEALED" as const;
export const PAST_REFUSALS_OVER_CAP = "OVER_CAP" as const;
export const PAST_REFUSALS_RECORD_SHAPE_UNKNOWN = "RECORD_SHAPE_UNKNOWN" as const;
export const PAST_REFUSALS_OPEN_FAILED = "OPEN_FAILED" as const;
/** The class column of a reply that recorded none. */
export const PAST_REFUSALS_NO_CLASS = "-" as const;

/** The schema library's issue codes, its whole list (the unit test pins it against the library's own). */
export const SCHEMA_ISSUE_CODES = Object.freeze([
  "invalid_type", "too_big", "too_small", "invalid_format", "not_multiple_of", "unrecognized_keys", "invalid_union", "invalid_key",
  "invalid_element", "invalid_value", "custom"
] as const);
/** What a rule code outside the known list is printed as. */
export const PAST_REFUSALS_OTHER_CODE = "OTHER" as const;
/**
 * The rule codes printed as they are: the schema library's issue codes, the step codes the short follow-up names (the codes a
 * step's own check writes, as the follow-up reads them), and the two refusal statuses. A step's check may write a code that is
 * not here; it is counted as OTHER, so no word outside this list is ever printed.
 */
export const PAST_REFUSALS_KNOWN_CODES: ReadonlySet<string> = new Set([
  ...SCHEMA_ISSUE_CODES, ...Object.keys(CONTENT_FOLLOW_UP_SENTENCES), "PARSE_FAILED", "SCHEMA_FAILED"
]);

/** The days asked for, both ends counted, in UTC; null for "from the first day" and "up to the first reply with codes". */
export type PastRefusalsSpan = Readonly<{ from: string | null; to: string | null }>;
export type PastRefusalsRequest = PastRefusalsSpan & Readonly<{ max: number; dryRun: boolean }>;

/** A refused reply's facts in the clear, and what opening its record needs. The ids stay in memory and are never printed. */
export type PastRefusalRecord = Readonly<{
  runId: string | null;
  artifactId: string;
  /** The call site's key with every id masked (`#`), as the AI problems read masks it. */
  site: string;
  providerRef: string;
  failureClass: string | null;
  parseStatus: "PARSE_FAILED" | "SCHEMA_FAILED";
  sealed: CryptoEnvelope | null;
}>;

/** Every candidate of the span, added up by masked site, AI and class, from the clear columns alone. */
export type PastRefusalsGroup = Readonly<{
  site: string; providerRef: string; failureClass: string | null; sealed: number; count: number;
}>;

/** What the read found: how many candidates, their first and last day, the first day with codes, the groups, the records to open. */
export type PastRefusalsRead = Readonly<{
  considered: number;
  firstDay: string | null;
  lastDay: string | null;
  firstCodedDay: string | null;
  groups: readonly PastRefusalsGroup[];
  records: readonly PastRefusalRecord[];
}>;

export interface PastRefusalsSource {
  /** The candidates of `span` and at most `max` records to open, oldest first; `max` 0 reads none (a dry run). */
  read(span: PastRefusalsSpan, max: number): Promise<PastRefusalsRead>;
}

/** Unseals one record and gives back only the check's note (null when it was sealed without one); throws a coded error otherwise. */
export type OpenRefusalDetail = (record: PastRefusalRecord) => Promise<string | null>;

export type PastRefusalsLine = Readonly<{ kind: string; ai: string; failureClass: string; code: string; replies: number }>;
/** Replies sealed without the check's note, by their refusal status: never a rule. */
export type PastRefusalsStatusLine = Readonly<{ kind: string; ai: string; failureClass: string; status: string; replies: number }>;
export type PastRefusalsTally = Readonly<{
  opened: number;
  /** Of those opened, the ones sealed without the check's note. */
  withoutNote: number;
  /** How many different rule codes outside the known list were counted as OTHER. */
  otherCodes: number;
  lines: readonly PastRefusalsLine[];
  byCode: readonly Readonly<{ code: string; replies: number }>[];
  statusOnly: readonly PastRefusalsStatusLine[];
  notOpened: readonly Readonly<{ reason: string; replies: number }>[];
}>;

const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const WHOLE_NUMBER = /^[1-9]\d{0,5}$/u;
/** A code a reason may print as it is. */
const CODE = /^[A-Z][A-Z0-9_]{2,63}$/u;
/** What a cell of the tables may hold: codes, provider references and masked sites. Anything else is printed as `?`. */
const PRINTABLE = /^[A-Za-z0-9_.:#@/+-]{1,96}$/u;
/** The answer form's names are not known here: every name in a place becomes `?`, and places are not counted. */
const NO_FORM_NAMES: ReadonlySet<string> = new Set<string>();

function isDay(text: string): boolean {
  if (!DAY.test(text)) return false;
  const at = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === text;
}

/**
 * The arguments as a request, or null when they cannot be read. `--from` and `--to` are UTC days (both ends counted, the end not
 * before the start), `--max` a whole number up to the cap, `--dry-run` a flag; each may be given once.
 */
export function parsePastRefusalsArgs(args: readonly string[]): PastRefusalsRequest | null {
  const values = new Map<string, string>();
  let dryRun = false;
  for (let index = 0; index < args.length; index += 1) {
    const option = args[index]!;
    if (option === "--dry-run") {
      if (dryRun) return null;
      dryRun = true;
      continue;
    }
    const value = args[index + 1];
    if (!["--from", "--to", "--max"].includes(option) || value === undefined || values.has(option)) return null;
    values.set(option, value);
    index += 1;
  }
  const from = values.get("--from") ?? null, to = values.get("--to") ?? null, maxText = values.get("--max");
  if ((from !== null && !isDay(from)) || (to !== null && !isDay(to)) || (from !== null && to !== null && from > to)) return null;
  if (maxText !== undefined && (!WHOLE_NUMBER.test(maxText) || Number(maxText) > PAST_REFUSALS_MAX_RECORDS)) return null;
  return Object.freeze({ from, to, max: maxText === undefined ? PAST_REFUSALS_MAX_RECORDS : Number(maxText), dryRun });
}

const printable = (value: string): string => PRINTABLE.test(value) ? value : "?";

/** The kind of a call: the AI problems page's step for the masked site (the cost read-out's family of the key). */
export function pastRefusalKindOf(site: string): string {
  return printable(aiProblemStepOf(site).step);
}

/**
 * The note an opened record holds, and nothing else of it: the record is `{ rawText, parseErrorDetail }`, and only
 * `parseErrorDetail` is read. A record of any other shape is refused by its code.
 */
export function refusalDetailOf(opened: unknown): string | null {
  if (typeof opened !== "object" || opened === null || Array.isArray(opened) || !Object.hasOwn(opened, "parseErrorDetail")) {
    throw new TypedDomainError(PAST_REFUSALS_RECORD_SHAPE_UNKNOWN, "The opened record is not a refused reply's record");
  }
  const detail: unknown = (opened as { parseErrorDetail: unknown }).parseErrorDetail;
  if (detail !== null && typeof detail !== "string") {
    throw new TypedDomainError(PAST_REFUSALS_RECORD_SHAPE_UNKNOWN, "The opened record is not a refused reply's record");
  }
  return detail;
}

/**
 * The rule codes 0233's function writes for this note, each once. With no note it gives the refusal's status alone, which is not a
 * rule: the tally keeps such replies apart.
 */
export function pastRefusalCodesOf(parseStatus: string, detail: string | null): readonly string[] {
  const issues = refusalIssuesOfRefusal({ parseStatus, parseError: detail, names: NO_FORM_NAMES }) ?? [];
  return Object.freeze([...new Set(issues.map((issue) => issue.code))]);
}

/** A failed opening as one printable code, never its message. */
export function pastRefusalOpenFailureCode(error: unknown): string {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  if (typeof code === "string" && CODE.test(code)) return code;
  if (error instanceof Error && CODE.test(error.message)) return error.message;
  return PAST_REFUSALS_OPEN_FAILED;
}

const byText = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;
const add = (counts: Map<string, number>, key: string, by = 1): void => {
  counts.set(key, (counts.get(key) ?? 0) + by);
};

/** Four cells and a count, sorted by the cells. */
function fourCellLines(counts: Map<string, number>): readonly (readonly [string, string, string, string, number])[] {
  return [...counts].map(([key, replies]) => [...JSON.parse(key) as [string, string, string, string], replies] as const)
    .sort((left, right) => byText(left[0], right[0]) || byText(left[1], right[1]) || byText(left[2], right[2]) || byText(left[3], right[3]));
}

/**
 * Opens each record in turn and counts its rules. A record sealed without the check's note is counted by its status alone, never
 * as a rule; a rule code outside the known list is counted as OTHER. A record that cannot be opened is counted by its reason and
 * the run goes on; a record past the cap is counted as OVER_CAP and never opened.
 */
export async function tallyPastRefusals(read: PastRefusalsRead, openDetail: OpenRefusalDetail): Promise<PastRefusalsTally> {
  const lines = new Map<string, number>(), codes = new Map<string, number>(), statuses = new Map<string, number>();
  const reasons = new Map<string, number>(), unknownCodes = new Set<string>();
  let opened = 0, withoutNote = 0;
  for (const record of read.records) {
    if (record.sealed === null) {
      add(reasons, PAST_REFUSALS_NOT_SEALED);
      continue;
    }
    let note: string | null;
    try {
      note = await openDetail(record);
    } catch (error) {
      add(reasons, pastRefusalOpenFailureCode(error));
      continue;
    }
    opened += 1;
    const kind = pastRefusalKindOf(record.site), ai = printable(record.providerRef);
    const failureClass = printable(record.failureClass ?? PAST_REFUSALS_NO_CLASS);
    if (note === null) {
      withoutNote += 1;
      add(statuses, JSON.stringify([kind, ai, failureClass, record.parseStatus]));
      continue;
    }
    const ruleCodes = new Set(pastRefusalCodesOf(record.parseStatus, note).map((code) => {
      if (PAST_REFUSALS_KNOWN_CODES.has(code)) return code;
      unknownCodes.add(code);
      return PAST_REFUSALS_OTHER_CODE;
    }));
    for (const code of ruleCodes) {
      add(lines, JSON.stringify([kind, ai, failureClass, code]));
      add(codes, code);
    }
  }
  const overCap = read.considered - read.records.length;
  if (overCap > 0) add(reasons, PAST_REFUSALS_OVER_CAP, overCap);
  return Object.freeze({
    opened,
    withoutNote,
    otherCodes: unknownCodes.size,
    lines: Object.freeze(fourCellLines(lines).map(([kind, ai, failureClass, code, replies]) =>
      Object.freeze({ kind, ai, failureClass, code, replies }))),
    byCode: Object.freeze([...codes].map(([code, replies]) => Object.freeze({ code, replies }))
      .sort((left, right) => right.replies - left.replies || byText(left.code, right.code))),
    statusOnly: Object.freeze(fourCellLines(statuses).map(([kind, ai, failureClass, status, replies]) =>
      Object.freeze({ kind, ai, failureClass, status, replies }))),
    notOpened: Object.freeze([...reasons].map(([reason, replies]) => Object.freeze({ reason, replies }))
      .sort((left, right) => byText(left.reason, right.reason)))
  });
}

/** A plain table: columns padded with spaces, two between them, the last (a count) aligned right. */
function table(header: readonly string[], rows: readonly (readonly string[])[]): readonly string[] {
  const widths = header.map((title, column) => Math.max(title.length, ...rows.map((row) => row[column]!.length)));
  const last = header.length - 1;
  const line = (cells: readonly string[]) => cells.map((cell, column) =>
    column === last ? cell.padStart(widths[column]!) : cell.padEnd(widths[column]!)).join("  ").trimEnd();
  return [line(header), ...rows.map(line)];
}

/** What the span asked for, in words: its first day, and its end or the first day with codes. */
function askedWords(request: PastRefusalsSpan, read: PastRefusalsRead): string {
  const from = request.from ?? "the first day";
  if (request.to !== null) return `${from} to ${request.to}`;
  return read.firstCodedDay === null
    ? `${from} to today (no reply has rule codes in the clear yet)`
    : `${from} to before the first reply with rule codes in the clear (${read.firstCodedDay})`;
}

function coveredLine(request: PastRefusalsSpan, read: PastRefusalsRead, counts: readonly string[]): string {
  const days = read.firstDay === null || read.lastDay === null
    ? "no refused reply without rule codes in this span"
    : `${read.firstDay} to ${read.lastDay} (UTC days)`;
  return [`Covered: ${days}; asked: ${askedWords(request, read)}`, `considered ${String(read.considered)}`, ...counts].join(" | ");
}

const replies = (count: number): string => `${String(count)} ${count === 1 ? "reply" : "replies"}`;

/**
 * The report of a real run: the header line, the replies sealed without the check's note and the codes outside the known list,
 * then the rules by kind, AI and class, the rules alone, the replies shown by status only, what was not opened, and the totals.
 */
export function renderPastRefusals(request: PastRefusalsSpan, read: PastRefusalsRead, tally: PastRefusalsTally): string {
  const notOpened = tally.notOpened.reduce((sum, line) => sum + line.replies, 0);
  const mentions = tally.lines.reduce((sum, line) => sum + line.replies, 0);
  const out = [
    "Past refusal reasons: why AI replies were refused before the rule codes were kept in the clear. Counts only.",
    coveredLine(request, read, [`opened ${String(tally.opened)}`, `not opened ${String(notOpened)}`]),
    `Sealed without the check's note: ${replies(tally.withoutNote)}, shown by ${tally.withoutNote === 1 ? "its" : "their"} status only, never as a rule.`,
    `Rule codes outside the known list: ${String(tally.otherCodes)} different, counted as ${PAST_REFUSALS_OTHER_CODE}.`
  ];
  if (tally.lines.length > 0) {
    out.push("", "By kind of call, AI, failure class and rule (replies with the check's note; each rule counted once per reply)",
      ...table(["Kind", "AI", "Class", "Rule", "Replies"],
        tally.lines.map((line) => [line.kind, line.ai, line.failureClass, line.code, String(line.replies)])),
      "", "By rule", ...table(["Rule", "Replies"], tally.byCode.map((line) => [line.code, String(line.replies)])));
  }
  if (tally.statusOnly.length > 0) {
    out.push("", "Sealed without the check's note, by kind of call, AI, failure class and status (no rule can be read)",
      ...table(["Kind", "AI", "Class", "Status", "Replies"],
        tally.statusOnly.map((line) => [line.kind, line.ai, line.failureClass, line.status, String(line.replies)])));
  }
  if (tally.notOpened.length > 0) {
    out.push("", "Not opened, by reason", ...table(["Reason", "Replies"], tally.notOpened.map((line) => [line.reason, String(line.replies)])));
  }
  out.push("", `Totals: ${replies(tally.opened)} opened, ${String(tally.opened - tally.withoutNote)} with the check's note, `
    + `${String(mentions)} rule mentions (one reply can break more than one rule).`);
  return `${out.join("\n")}\n`;
}

/** The report of a dry run: the header line and the candidates by kind, AI and class, from the clear columns alone. */
export function renderPastRefusalsDryRun(request: PastRefusalsRequest, read: PastRefusalsRead): string {
  const sealed = read.groups.reduce((sum, group) => sum + group.sealed, 0);
  const counts = new Map<string, number>();
  for (const group of read.groups) {
    add(counts, JSON.stringify([pastRefusalKindOf(group.site), printable(group.providerRef),
      printable(group.failureClass ?? PAST_REFUSALS_NO_CLASS)]), group.count);
  }
  const rows = [...counts].map(([key, replies]) => [...JSON.parse(key) as [string, string, string], String(replies)])
    .sort((left, right) => byText(left[0]!, right[0]!) || byText(left[1]!, right[1]!) || byText(left[2]!, right[2]!));
  const out = [
    "Past refusal reasons, dry run: nothing was opened. Counts only.",
    coveredLine(request, read, [`sealed ${String(sealed)}`, `not sealed ${String(read.considered - sealed)}`,
      `a real run opens at most ${String(Math.min(request.max, read.considered))}`])
  ];
  if (rows.length > 0) out.push("", "By kind of call, AI and failure class", ...table(["Kind", "AI", "Class", "Replies"], rows));
  return `${out.join("\n")}\n`;
}

const ID_MASK = "'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '#', 'gi'";

/**
 * The candidates: each refused reply (a stored reply its check refused) with no rule codes in the clear, by the newest model-call
 * entry of the ledger that names it, in the span. With no last day asked, the span ends just before the first reply whose codes are
 * in the clear. Only clear columns are read, and the sealed record itself; the reply's clear column and the prompt never are.
 */
const CANDIDATES = `WITH boundary AS (
    SELECT pg_catalog.min(entry.finished_at) AS first_coded
    FROM ledger.ledger_entry AS entry
    JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref
    WHERE entry.action_kind = 'MODEL_CALL' AND artifact.refusal_issues IS NOT NULL
  ), refused AS (
    SELECT DISTINCT ON (artifact.raw_artifact_id)
      artifact.raw_artifact_id, artifact.run_id, entry.sequence, entry.finished_at,
      pg_catalog.regexp_replace(entry.call_site_key, ${ID_MASK}) AS site,
      entry.actor_ref, artifact.reply_failure_class, artifact.parse_status, artifact.content_ciphertext
    FROM ledger.ledger_entry AS entry
    JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref
    CROSS JOIN boundary
    WHERE entry.action_kind = 'MODEL_CALL'
      AND artifact.parse_status IN ('PARSE_FAILED', 'SCHEMA_FAILED')
      AND artifact.refusal_issues IS NULL
      AND ($1::date IS NULL OR entry.finished_at >= ($1::date::timestamp AT TIME ZONE 'UTC'))
      AND CASE WHEN $2::date IS NOT NULL THEN entry.finished_at < (($2::date + 1)::timestamp AT TIME ZONE 'UTC')
        ELSE boundary.first_coded IS NULL OR entry.finished_at < boundary.first_coded END
    ORDER BY artifact.raw_artifact_id, entry.sequence DESC
  )`;

const UTC_DAY = (column: string) => `pg_catalog.to_char((${column} AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD')`;

function count(value: unknown): number {
  const number = typeof value === "string" && /^\d{1,12}$/u.test(value) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(number)) throw new TypedDomainError("PAST_REFUSALS_ROW_INVALID", "A count is not a whole number");
  return number;
}
const dayOrNull = (value: unknown): string | null => typeof value === "string" && isDay(value) ? value : null;
const textOf = (value: unknown): string => typeof value === "string" ? value : "";

function recordOf(row: Record<string, unknown>): PastRefusalRecord {
  const parseStatus = row.parse_status;
  if (parseStatus !== "PARSE_FAILED" && parseStatus !== "SCHEMA_FAILED" || typeof row.raw_artifact_id !== "string") {
    throw new TypedDomainError("PAST_REFUSALS_ROW_INVALID", "A candidate row is not a refused reply");
  }
  const sealed = row.content_ciphertext;
  return Object.freeze({
    runId: typeof row.run_id === "string" ? row.run_id : null,
    artifactId: row.raw_artifact_id,
    site: textOf(row.site),
    providerRef: textOf(row.actor_ref),
    failureClass: typeof row.reply_failure_class === "string" ? row.reply_failure_class : null,
    parseStatus,
    sealed: typeof sealed === "object" && sealed !== null ? sealed as CryptoEnvelope : null
  });
}

/**
 * The read, on one connection in one read-only transaction that sees one moment (repeatable read), refused before any row is read
 * when the transaction is not read-only.
 */
export class PostgresPastRefusalsSource implements PastRefusalsSource {
  constructor(private readonly pool: Pool) {}

  async read(span: PastRefusalsSpan, max: number): Promise<PastRefusalsRead> {
    if (!Number.isSafeInteger(max) || max < 0 || max > PAST_REFUSALS_MAX_RECORDS) throw new TypeError("PAST_REFUSALS_USAGE");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      try {
        const mode = await client.query<{ read_only: string }>("SELECT pg_catalog.current_setting('transaction_read_only') AS read_only");
        if (mode.rows[0]?.read_only !== "on") throw new TypeError("PAST_REFUSALS_CONNECTION_NOT_READ_ONLY");
        const days = [span.from, span.to];
        const totals = await client.query(`${CANDIDATES}
          SELECT pg_catalog.count(*)::text AS considered, ${UTC_DAY("pg_catalog.min(refused.finished_at)")} AS first_day,
            ${UTC_DAY("pg_catalog.max(refused.finished_at)")} AS last_day,
            (SELECT ${UTC_DAY("boundary.first_coded")} FROM boundary) AS first_coded_day
          FROM refused`, days);
        const groups = await client.query(`${CANDIDATES}
          SELECT refused.site, refused.actor_ref, refused.reply_failure_class, pg_catalog.count(*)::text AS count,
            pg_catalog.count(refused.content_ciphertext)::text AS sealed
          FROM refused GROUP BY refused.site, refused.actor_ref, refused.reply_failure_class`, days);
        const records = max === 0 ? { rows: [] } : await client.query(`${CANDIDATES}
          SELECT refused.raw_artifact_id::text, refused.run_id::text, refused.site, refused.actor_ref, refused.reply_failure_class,
            refused.parse_status, refused.content_ciphertext
          FROM refused ORDER BY refused.sequence LIMIT $3`, [...days, max]);
        await client.query("COMMIT");
        const total = totals.rows[0] as Record<string, unknown> | undefined;
        return Object.freeze({
          considered: count(total?.considered),
          firstDay: dayOrNull(total?.first_day),
          lastDay: dayOrNull(total?.last_day),
          firstCodedDay: dayOrNull(total?.first_coded_day),
          groups: Object.freeze((groups.rows as Record<string, unknown>[]).map((row) => Object.freeze({
            site: textOf(row.site), providerRef: textOf(row.actor_ref),
            failureClass: typeof row.reply_failure_class === "string" ? row.reply_failure_class : null,
            sealed: count(row.sealed), count: count(row.count)
          }))),
          records: Object.freeze((records.rows as Record<string, unknown>[]).map(recordOf))
        });
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
    } finally {
      client.release();
    }
  }
}

/**
 * Opens one record under its debate's own key, inside that debate's content lease, through the opening calls every reader of
 * sealed content uses (the tag is checked; a debate erased meanwhile refuses). The wait for the lease is bounded. Only the note
 * leaves this function; the reply goes out of scope with the opened record.
 */
export function openRefusalDetailOn(pool: Pool): OpenRefusalDetail {
  return async (record) => {
    if (record.runId === null || record.sealed === null) {
      throw new TypedDomainError(PAST_REFUSALS_NOT_SEALED, "The record holds no sealed content");
    }
    const waited = new AbortController();
    const timer = setTimeout(() => { waited.abort(); }, PAST_REFUSALS_OPEN_WAIT_MS);
    let leased: LeasedPreparedRunContentCipher;
    try {
      leased = await prepareLeasedContentEncryptionForRun(pool, record.runId, waited.signal);
    } finally {
      clearTimeout(timer);
    }
    try {
      const detail = refusalDetailOf(decryptLeasedContentForRun<unknown>(leased, "ledger.raw_artifact", record.artifactId, record.sealed, null));
      await leased.assertLive();
      return detail;
    } finally {
      await leased.close();
    }
  };
}
