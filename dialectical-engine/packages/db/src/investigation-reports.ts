import type { Pool, PoolClient } from "pg";
// The owner's changes of 31 Oct (0137 to 0141), re-exported here (the package index's bytes are pinned by the migration audit,
// NATIVE_MIGRATE_MODULE_SHA256).
export * from "./public-debates.js";
export * from "./public-tree.js";
export * from "./public-review.js";
export * from "./public-flag.js";
export * from "./tree-updates.js";
export * from "./passage-retention.js";
export * from "./team-limit.js";
// 0186: the preview's approved buyers.
export * from "./preview-buyers.js";
// 0188: the Owner's permit for a locked-out account.
export * from "./recovery-permits.js";
export * from "./path-suggestions.js";
// 0194: upvotes on public debates.
export * from "./public-debate-upvote.js";
// 0198: the report by email.
export * from "./report-mail-wish.js";
// 0250: the one check on a dig of a public debate, and its rounds.
export * from "./dig-check.js";
import { writeReportWithEndGame, type ReportEndGamePart } from "./end-game-parts.js";
// A cleaned version of a debate, kept sealed until its owner answers (0299): the site's work on it, the owner's read and answer, the page's mark.
export * from "./cleaned-version.js";
import type { InvestigationRead } from "./investigations.js";
import type { PieceSettingsVersion, WebSealed } from "./web-evidence.js";

/**
 * The final report over an investigation (migration 0136; plan task W5-1; owner answer F7 A), through 0136's definers only.
 * `PostgresInvestigationReportRunnerRepository` runs on the runner's pool (since 0171 every method but `readOfRun`, debateai_runtime's, which the
 * API's answer read calls too, needs the cross-account marker (debateai_rls_all_accounts), which the runner, the scheduler and the API's system pool
 * outside a request hold and the API's request login does not): it lists the closings still waiting for their report, reads what a report still
 * waits for (the digs still running and the path rewrites still being written; a dig paused at the month wall does not count and goes to the next
 * version), stores the report once (which also records it on 0133's closing, in the same transaction), reads the reports of an investigation and when
 * its newest closing without a report was made (the money seam sums that closing's INVESTIGATION_REPORT charges, which name the ROOT's run, from then
 * on). `PostgresInvestigationReportRepository` runs on the API's own pool (debateai_billing_runtime): the person's reports, with the investigation
 * and how many debates the report still waits for.
 *
 * Carrier (packages/crypto CONTENT_CARRIERS): `identity.investigation_report`, sealed by the caller under the
 * investigation's ROOT run key and bound to the report id (lower-case, as Postgres renders a uuid), checked on insert by
 * 0136's content trigger. A FAILED report carries no content.
 */
type Executor = Pick<Pool, "query"> | PoolClient;

export const INVESTIGATION_REPORT_CARRIER = "identity.investigation_report" as const;
export const READ_DATA_EXPORT_INVESTIGATION_REPORTS = "identity.read_data_export_investigation_reports(uuid,uuid)" as const;

export type InvestigationReportOutcome = "READY" | "READY_WITH_RESERVATION" | "FAILED";
export type UnreportedClosing = Readonly<{ investigationId: string; reportVersion: number; rootRunId: string; closedAt: string }>;
export type InvestigationWaitingRead = Readonly<{ investigation_id: string; root_run_id: string; waiting: readonly string[] }>;
export type InvestigationReportRecord = Readonly<{
  investigationId: string; reportVersion: number; reportId: string;
  outcome: InvestigationReportOutcome; storyOutcome: InvestigationReportOutcome | null; failureCode: string | null;
  /** The newest path rewrite the version covered (0134), or none. */
  coveredRewrite: Readonly<{ rewriteId: string; recordedAt: string }> | null;
  dossierFingerprint: string; ladderStep: number; leftOut: number; answerRounds: number; storyRounds: number;
  writerLineage: Readonly<Record<string, unknown>> | null; checkerLineage: Readonly<Record<string, unknown>> | null;
  artifactRefs: readonly string[]; spentMicros: number;
  /** Sealed under the ROOT's run key with INVESTIGATION_REPORT_CARRIER and the report id; null for FAILED. */
  content: WebSealed | null;
  /**
   * Migration 0259: the code that kept the story's checker from ever being asked, when the story is served not checked (then the
   * story outcome is READY_WITH_RESERVATION); null or absent: the story was checked, or there is none.
   */
  storyNotChecked?: string | null;
  /**
   * Migration 0260: the code that kept the answer's checker from ever being asked, when the answer is served not checked (then the outcome is
   * READY_WITH_RESERVATION and the row names no checker); null or absent: the answer was checked, or the report failed.
   */
  answerNotChecked?: string | null;
}>;
export type InvestigationReportEntry = Readonly<{
  report_version: number; report_id: string; outcome: InvestigationReportOutcome; story_outcome: InvestigationReportOutcome | null;
  failure_code: string | null; covered_rewrite_id: string | null; covered_rewrite_recorded_at: string | null;
  ladder_step: number; left_out: number; spent_micros: number; recorded_at: string;
  /** The stored envelope (null for FAILED): open it under the ROOT's run key. */
  content: unknown;
}>;
export type InvestigationReportsRead = Readonly<{ investigation_id: string; root_run_id: string; reports: readonly InvestigationReportEntry[] }>;
export type InvestigationReportsOwnerRead = Readonly<{ investigation: InvestigationRead; waiting: number; reports: readonly InvestigationReportEntry[] }>;
export type InvestigationReportWriteOutcome = "RECORDED" | "ALREADY" | "NO_CLOSING";
/** Migrations 0259 and 0260: a report whose story or answer was served not checked. */
export type ReportNotCheckedRead = Readonly<{ report_id: string; story_not_checked: boolean; answer_not_checked: boolean }>;

/** Runner pool (the cross-account marker since 0171, but `readOfRun`: debateai_runtime). */
export class PostgresInvestigationReportRunnerRepository {
  constructor(private readonly pool: Executor) {}

  /**
   * The closings still waiting for their report (none recorded, not reopened), oldest first, at most `limit` (1..100). A late one
   * (0242) is not here: it is tried from its own due time, so it never takes the place of a newer one.
   */
  async readUnreported(limit = 20): Promise<readonly UnreportedClosing[]> {
    const rows = (await this.pool.query<{ closings: Array<{ investigation_id: string; report_version: number; root_run_id: string;
      closed_at: string }> }>("SELECT identity.read_unreported_closings_v2($1) AS closings", [limit])).rows[0]!.closings;
    return Object.freeze(rows.map((row) => Object.freeze({ investigationId: row.investigation_id, reportVersion: row.report_version,
      rootRunId: row.root_run_id, closedAt: row.closed_at })));
  }

  /** What the report of the debate's investigation still waits for; null when it is not live or in no investigation. */
  async readWaiting(runId: string): Promise<InvestigationWaitingRead | null> {
    return (await this.pool.query<{ waiting: InvestigationWaitingRead | null }>(
      "SELECT identity.read_investigation_waiting_of_run($1) AS waiting", [runId])).rows[0]?.waiting ?? null;
  }

  /**
   * The report of one closing, set once; it is also recorded on the closing (0133's report_ref) in the same transaction. Task 57p: 0169's
   * writer, the report's settings version (the root's, whose run its calls were charged to) after the content. Migrations 0259 and 0260:
   * through 0260's writer, 0169's word for word with two more values, the code of a story served not checked (its mark kept in 0259's table
   * in the same transaction) and the code of an answer served not checked (on the row). `endGame`: the one its answer was told of, kept beside
   * it in the same statement (`writeReportWithEndGame`).
   */
  async record(record: InvestigationReportRecord & PieceSettingsVersion, endGame: ReportEndGamePart | null = null): Promise<InvestigationReportWriteOutcome> {
    return writeReportWithEndGame<{ outcome: InvestigationReportWriteOutcome }>(this.pool, {
      sql: `SELECT identity.record_investigation_report_with_checks($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,
        $16::jsonb,$17,$18::jsonb,$19,$20,$21,$22) AS outcome`,
      values: [record.investigationId, record.reportVersion, record.reportId, record.outcome, record.storyOutcome, record.failureCode,
        record.coveredRewrite?.rewriteId ?? null, record.coveredRewrite?.recordedAt ?? null, record.dossierFingerprint,
        record.ladderStep, record.leftOut, record.answerRounds, record.storyRounds,
        record.writerLineage === null ? null : JSON.stringify(record.writerLineage),
        record.checkerLineage === null ? null : JSON.stringify(record.checkerLineage),
        JSON.stringify(record.artifactRefs), record.spentMicros,
        record.content === null ? null : JSON.stringify(record.content.envelope), record.content?.attestation ?? null, record.settingsVersion,
        record.storyNotChecked ?? null, record.answerNotChecked ?? null]
    }, record.reportId, endGame);
  }

  /** The reports of the debate's investigation, oldest version first; null when it is not live, in no investigation or, in a request, not the connection's own (0171). */
  async readOfRun(runId: string): Promise<InvestigationReportsRead | null> {
    return (await this.pool.query<{ reports: InvestigationReportsRead | null }>(
      "SELECT identity.read_investigation_reports_of_run($1) AS reports", [runId])).rows[0]?.reports ?? null;
  }

  /** When the newest closing without a report of the investigation whose ROOT is `rootRunId` was made; null when none. */
  async readClosingSince(rootRunId: string): Promise<Date | null> {
    return (await this.pool.query<{ since: Date | null }>(
      "SELECT identity.read_closing_since_of_root($1) AS since", [rootRunId])).rows[0]?.since ?? null;
  }
}

/** The API's pool (debateai_billing_runtime). */
export class PostgresInvestigationReportRepository {
  constructor(private readonly pool: Executor) {}

  /** The person's reports of the debate's investigation; null when the debate is not theirs or in no investigation. */
  async read(ownerRef: string, runId: string): Promise<InvestigationReportsOwnerRead | null> {
    return (await this.pool.query<{ reports: InvestigationReportsOwnerRead | null }>(
      "SELECT identity.read_investigation_reports($1,$2) AS reports", [ownerRef, runId])).rows[0]?.reports ?? null;
  }

  /**
   * Migration 0260: the person's reports of the debate's investigation whose story (0259's mark) or answer (0260's) was served not checked
   * (its checker could never be asked); null when the debate is not theirs or in no investigation.
   */
  async readNotChecked(ownerRef: string, runId: string): Promise<readonly ReportNotCheckedRead[] | null> {
    return (await this.pool.query<{ reports: ReportNotCheckedRead[] | null }>(
      "SELECT identity.read_report_checks($1,$2) AS reports", [ownerRef, runId])).rows[0]?.reports ?? null;
  }
}
