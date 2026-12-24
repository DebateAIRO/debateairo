import {
  EndGameSchema,
  INVESTIGATION_REPORT_LIMITS,
  InvestigationReportAnswerSchema,
  InvestigationReportPathSchema,
  InvestigationReportSourceSchema,
  InvestigationReportsSchema,
  InvestigationReportStorySchema,
  ReportGraphicsSchema,
  type InvestigationReports,
  type InvestigationReportVersion,
  type PublicRefusalReason,
  type PublicReportVersion,
  type EndGame,
  type ReportGraphic
} from "@debateai/contract";
import type { LateWorkOwnItem, OwnReportRefusal, ReportNotCheckedRead } from "@debateai/db";
import { reasonOfRecord } from "./refusal-reasons.js";
import { publicEndGameOf } from "./public-tree.js";
import {
  decryptLeasedContentForRun,
  INVESTIGATION_REPORT_CARRIER,
  prepareLeasedContentEncryptionForRuns,
  withRunContentLease,
  type InvestigationReportsOwnerRead,
  type Pool,
  type PublicReportState
} from "@debateai/db";
import type { CryptoEnvelope } from "@debateai/crypto";
import { exhaustive, TypedDomainError } from "@debateai/kernel";
import { tellEndGameReadFailed } from "@debateai/serve";
import { z } from "zod";

/**
 * THE FINAL REPORT OVER AN INVESTIGATION, the API's half (plan 2026-10-30 task W5-1; design W0-1, owner answers F1-F14;
 * migrations 0133 and 0136). Three owner-only routes over these functions (apps/api/src/index.ts):
 *  - GET /v1/runs/{id}/investigation: the investigation the debate is in and its report versions, oldest first. Each of
 *    0133's closings is one version; 0136's report row says what became of it. A closing with no report yet (and not
 *    reopened) is still being written, and says how many digs it waits for; a FAILED row is FAILED; a written one is the
 *    content the runner sealed under the ROOT's run key, opened here. A content that does not open into the shape below
 *    is served as FAILED (the person may write it again), never as a failed read.
 *  - POST /v1/runs/{id}/report ("Write my report"): closes the investigation (0133 also wipes its page texts) and so
 *    numbers the next version. A second press while that version is written changes nothing; a press after a FAILED
 *    version reopens and closes again (a new version); a press after a finished one is refused (INVESTIGATION_CLOSED: the
 *    page offers "Keep digging", which reopens).
 *  - POST /v1/runs/{id}/reopen ("Keep digging"): refused while the newest version is still being written.
 * Another account's debate is the closed 404 everywhere (each definer checks ownership itself; `owns` says it for a debate
 * that is in no investigation, which the reports read cannot tell apart from one that is not this account's).
 */

/** What the runner seals (the lead's runner writer, apps/runner): the report's texts, its sources and the F13 flag. */
export const InvestigationReportContentSchema = z.object({
  v: z.literal(1),
  answer: InvestigationReportAnswerSchema,
  story: InvestigationReportStorySchema.nullable(),
  sources: z.array(InvestigationReportSourceSchema).max(INVESTIGATION_REPORT_LIMITS.sourcesMax),
  paths: z.array(InvestigationReportPathSchema).max(INVESTIGATION_REPORT_LIMITS.pathsMax).optional(),
  shortened: z.boolean(),
  /** The PDF's graphics, read on their own (`graphicsOfContent`): one this API cannot read costs the graphic, never the report. */
  graphics: z.unknown().optional()
}).strict();
/** The graphics a version was sealed with, or none when there are none to read. */
function graphicsOfContent(content: InvestigationReportContent): Readonly<{ graphics?: ReportGraphic[] }> {
  const parsed = ReportGraphicsSchema.safeParse(content.graphics);
  return parsed.success ? { graphics: parsed.data } : {};
}
export type InvestigationReportContent = z.infer<typeof InvestigationReportContentSchema>;

export type ReportContentItem = Readonly<{ carrier: typeof INVESTIGATION_REPORT_CARRIER; primaryKey: string; envelope: unknown }>;

export interface InvestigationReportPorts {
  /**
   * 0136's read_investigation_reports (`PostgresInvestigationReportRepository.read`); and 0260's reader of the reports whose story or answer
   * was served not checked (`readNotChecked`), absent where it is not wired: no version then says so.
   */
  readonly reports: Readonly<{
    read(ownerRef: string, runId: string): Promise<InvestigationReportsOwnerRead | null>;
    readNotChecked?(ownerRef: string, runId: string): Promise<readonly ReportNotCheckedRead[] | null>;
  }>;
  /** 0133's open, close and reopen (`PostgresInvestigationRepository`). */
  readonly investigations: Readonly<{
    open(ownerRef: string, runId: string): Promise<string | null>;
    close(ownerRef: string, investigationId: string): Promise<Readonly<{
      outcome: "CLOSED" | "ALREADY_CLOSED" | "NOT_OWNED"; reportVersion: number | null }>>;
    reopen(ownerRef: string, investigationId: string): Promise<"REOPENED" | "ALREADY_OPEN" | "NOT_OWNED">;
  }>;
  /** Whether the debate is this account's (0131's ownership rule): a debate in no investigation reads OPEN, or 404. */
  owns(ownerRef: string, runId: string): Promise<boolean>;
  /** The envelopes opened under the ROOT's run key, in order; null when its private content was erased meanwhile. */
  openRootContent(rootRunId: string, items: readonly ReportContentItem[]): Promise<readonly unknown[] | null>;
  /**
   * The end game, stage 1, and the way back (final review C-I1): the end game each version's answer was told of, by report id (lower-case),
   * kept beside the report under the ROOT's key, never in its content (0280's part, `readReportEndGames`). A read that fails is told and reads
   * as none, so a version is served without its end game, never as FAILED.
   */
  readReportEndGames(rootRunId: string): Promise<ReadonlyMap<string, EndGame>>;
  /**
   * Whether a version without an end game says that the answer is no professional advice (packages/serve `readAdviceLine`, of the ROOT):
   * null when the debate asked for no thing. Asked once, and only when a written version has none. One that fails is told, and the line is
   * then said only when another version's end game shows that the debate had one.
   */
  readAdviceLine(rootRunId: string): Promise<boolean | null>;
  /**
   * Late, not lost (0242): the root's items still late (`PostgresLateWorkOwnerRepository.readOwn`), so a version being tried again
   * and one handed to the team read so. Absent: no version reads late.
   */
  readLate?(ownerRef: string, rootRunId: string): Promise<readonly LateWorkOwnItem[]>;
}

type Target = Readonly<{ ownerRef: string; runId: string }>;

/** Postgres renders a timestamp with its offset; the contract carries the ISO form (Z). */
function iso(value: string): string {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) throw new TypeError("INVESTIGATION_REPORT_ROW_INVALID");
  return at.toISOString();
}

const finished = (version: InvestigationReportVersion): boolean =>
  version.state === "READY" || version.state === "READY_WITH_RESERVATION";

/**
 * 0242: which closings are late, by version: a closing still being tried again (RETRYING), or one whose day of tries is over and
 * which was stored FAILED for its person to write again (GIVEN_UP). A read of that state that fails reads as none late.
 */
async function lateVersionsOf(ports: InvestigationReportPorts, ownerRef: string | null, investigationId: string, rootRunId: string)
  : Promise<ReadonlyMap<number, "RETRYING" | "GIVEN_UP">> {
  if (ports.readLate === undefined || ownerRef === null) return new Map();
  const items = await ports.readLate(ownerRef, rootRunId).catch(() => []);
  return new Map(items.filter((item) => item.kind === "REPORT" && item.report_version !== null
    && item.investigation_id?.toLowerCase() === investigationId.toLowerCase()).map((item) => [item.report_version!, item.state] as const));
}

/**
 * Migrations 0259 and 0260: by report id (lower-case), whether its story and its answer were served not checked. A read that fails, or none
 * wired, says none: the versions then read as before, with no line.
 */
async function notCheckedOf(ports: InvestigationReportPorts, target: Target | null)
  : Promise<ReadonlyMap<string, Readonly<{ story: boolean; answer: boolean }>>> {
  if (ports.reports.readNotChecked === undefined || target === null) return new Map();
  const rows = await ports.reports.readNotChecked(target.ownerRef, target.runId).catch(() => null);
  return new Map((rows ?? []).map((row) => [row.report_id.toLowerCase(), { story: row.story_not_checked === true, answer: row.answer_not_checked === true }]));
}

/**
 * What each written report (`reportIds`) says of the debate's end game: the one its answer was told of, or, without one, the line that the
 * answer is no professional advice, when the debate says so. Nothing here refuses a report.
 */
async function endGameMembersOfReports(ports: InvestigationReportPorts, rootRunId: string, reportIds: readonly string[])
  : Promise<(reportId: string) => Readonly<{ end_game?: EndGame; advice_line?: true }>> {
  const failedAs = <T>(otherwise: () => T) => (error: unknown): T => {
    tellEndGameReadFailed(rootRunId, error);
    return otherwise();
  };
  const kept = reportIds.length === 0 ? new Map<string, EndGame>()
    : await ports.readReportEndGames(rootRunId).catch(failedAs(() => new Map<string, EndGame>()));
  const endGames = new Map(reportIds.flatMap((reportId) => {
    const parsed = EndGameSchema.safeParse(kept.get(reportId.toLowerCase()));
    return parsed.success ? [[reportId.toLowerCase(), parsed.data] as const] : [];
  }));
  const saysLine = endGames.size < reportIds.length
    && await ports.readAdviceLine(rootRunId).catch(failedAs(() => endGames.size > 0)) === true;
  return (reportId) => {
    const endGame = endGames.get(reportId.toLowerCase());
    return endGame !== undefined ? { end_game: publicEndGameOf(endGame) } : saysLine ? { advice_line: true } : {};
  };
}

/** The read as the contract serves it: every closing a version, the written ones opened. */
async function shapeReports(read: InvestigationReportsOwnerRead, ports: InvestigationReportPorts, ownerRef: string | null = null,
  target: Target | null = null): Promise<InvestigationReports> {
  const { investigation } = read;
  const rootRunId = investigation.root_run_id;
  const late = await lateVersionsOf(ports, ownerRef, investigation.investigation_id, rootRunId);
  const notChecked = await notCheckedOf(ports, target);
  const closings = [...investigation.closings].sort((a, b) => a.report_version - b.report_version);
  const reportOf = new Map(read.reports.map((report) => [report.report_version, report]));
  const written = closings.flatMap((closing) => {
    const report = reportOf.get(closing.report_version);
    return report !== undefined && report.outcome !== "FAILED" && report.content !== null && report.content !== undefined
      ? [report] : [];
  });
  const opened = written.length === 0 ? [] : await ports.openRootContent(rootRunId, written.map((report) => Object.freeze({
    carrier: INVESTIGATION_REPORT_CARRIER, primaryKey: report.report_id.toLowerCase(), envelope: report.content })));
  const contentOf = new Map<number, InvestigationReportContent>();
  written.forEach((report, at) => {
    const parsed = InvestigationReportContentSchema.safeParse(opened?.[at]);
    if (parsed.success) contentOf.set(report.report_version, parsed.data);
  });
  const endGameMembersOf = await endGameMembersOfReports(ports, rootRunId,
    written.filter((report) => contentOf.has(report.report_version)).map((report) => report.report_id));
  const waiting = Math.min(Math.max(0, Math.trunc(read.waiting)), INVESTIGATION_REPORT_LIMITS.digsMax);
  const versions = closings.map((closing, at): InvestigationReportVersion => {
    const base = { report_version: closing.report_version, closed_at: iso(closing.closed_at) };
    const report = reportOf.get(closing.report_version);
    if (report === undefined) {
      // Not written yet: only the newest closing, still closed, is being written. One reopened before its report (a dig
      // started meanwhile) is never written: it reads as FAILED from when it was reopened.
      if (closing.reopened_at === null && at === closings.length - 1) {
        return { ...base, state: "WRITING", waiting_for_digs: waiting, ...(late.has(closing.report_version) ? { late: "RETRYING" as const } : {}) };
      }
      return { ...base, state: "FAILED", written_at: iso(closing.reopened_at ?? closing.closed_at) };
    }
    const content = contentOf.get(closing.report_version);
    if (report.outcome === "FAILED" || content === undefined) {
      return { ...base, state: "FAILED", written_at: iso(report.recorded_at),
        ...(report.outcome === "FAILED" && late.get(closing.report_version) === "GIVEN_UP" ? { late: "WITH_THE_TEAM" as const } : {}) };
    }
    // 0259, 0260: a story or an answer served with no check (its checker could never be asked) says so on the page and the PDF; an answer
    // so served is READY_WITH_RESERVATION.
    const marks = notChecked.get(report.report_id.toLowerCase());
    const storyNotChecked = content.story !== null && marks?.story === true ? { story_not_checked: true as const } : {};
    const answerNotChecked = report.outcome === "READY_WITH_RESERVATION" && marks?.answer === true ? { answer_not_checked: true as const } : {};
    return { ...base, state: report.outcome, written_at: iso(report.recorded_at), answer: content.answer, story: content.story,
      sources: content.sources, ...(content.paths === undefined ? {} : { paths: content.paths }), shortened: content.shortened, ...storyNotChecked,
      ...answerNotChecked, ...graphicsOfContent(content), ...endGameMembersOf(report.report_id) };
  });
  const { versions: served, current } = servedVersions(versions);
  const digs = investigation.members.filter((member) => member.run_id.toLowerCase() !== rootRunId.toLowerCase()).length;
  return InvestigationReportsSchema.parse({
    investigation_id: investigation.investigation_id,
    root_run_id: rootRunId,
    state: investigation.state === "closed" ? "CLOSED" : "OPEN",
    digs: Math.min(digs, INVESTIGATION_REPORT_LIMITS.digsMax),
    versions: served,
    current
  });
}

/**
 * The versions as the read serves them, with `current`, the newest finished one's number.
 * Decision 27: a path's points and what a dig changed are for the PDF, which prints only the current version; earlier versions stay
 * as written in the store and light here. V4 start step, review of Task 55b (spec §4.6, report-f4): a path debate's path id, trust word
 * and the person's own words with their verdict are light, and the page shows "Your point of view" on every version: earlier ones keep them.
 * Task 55f: so does the mark of a dig on the main question, which the page folds under the question on every version.
 */
function servedVersions(versions: readonly InvestigationReportVersion[]): Readonly<{ versions: InvestigationReportVersion[]; current: number | null }> {
  const current = versions.filter(finished).at(-1)?.report_version ?? null;
  const light = versions.map((version) => {
    // The graphics are the PDF's, so only the current version serves them.
    if (version.report_version === current || !("graphics" in version)) return version;
    const { graphics: _graphics, ...rest } = version;
    return rest;
  });
  const served = light.map((version) => version.report_version === current || !finished(version) || !("paths" in version) || version.paths === undefined ? version
    : { ...version, paths: version.paths.map(({ line, summary, fate, level, path_id, trust, own, under }) => ({ line, summary, fate, level,
      ...(path_id === undefined ? {} : { path_id }), ...(trust === undefined ? {} : { trust }), ...(own === undefined ? {} : { own }),
      ...(under === undefined ? {} : { under }) })) });
  return { versions: served, current };
}

/**
 * The owner's read of a public debate (or of an allowed dig on one). There "Write my report" writes the report on the public page
 * (decision 13: a public debate never closes), so the read the owner's map and report page watch carries the public reports too, from
 * 0195's identity.read_public_report_states (`states`, oldest first) and the reports the public page shows (`reports`, their content):
 *  - a report on the page is written (READY), whoever wrote it: it is what the page shows, and the next report waits for the reset after a
 *    visitor's report all the same;
 *  - a report being written, or written and still checked before the page shows it, is WRITING, whoever pressed (only one is written at a
 *    time, and the owner's own press meanwhile answers that same report); its start is when it was asked for;
 *  - the asking account's own report that failed, that the page's check kept off the page, or that a review took off is FAILED, as a
 *    private version that could not be written is, so the pages offer "Write it again". Another writer's such report is left out: it is
 *    not on the page and was never the owner's to write again. A version never started (its press answered that nothing could carry it)
 *    is left out too.
 * They come after any version written while the debate was private and are numbered on from it, so the numbers can differ from the public
 * page's. The read is CLOSED once any of them is here, as a private investigation is while its report is written and once it stands: the
 * map then says "See my report" (or "Write it again" after a failure), and a new report is asked for on purpose from the report page
 * ("Update my report"), never by a second press of the map's button.
 * A private version still being written (asked before the debate went public) stays the newest: the read is then served as it was.
 */
export function withPublicReports(read: InvestigationReports, input: Readonly<{
  publicationRef: string; states: readonly PublicReportState[]; reports: readonly PublicReportVersion[];
  /**
   * Migration 0206: the asking account's own reports the page's check refused (0206's identity.read_own_public_report_refusals). Such a
   * report reads FAILED, as before, and also says that the check kept it off the page, with why when its codes are known.
   */
  refusals?: readonly OwnReportRefusal[];
}>): InvestigationReports {
  if (read.versions.at(-1)?.state === "WRITING") return InvestigationReportsSchema.parse({ ...read, public_debate: true });
  const pageReport = new Map(input.reports.map((report) => [report.report_version, report]));
  const ordered = [...input.states].sort((a, b) => a.report_version - b.report_version);
  type Refused = Readonly<{ refusal?: PublicRefusalReason }>;
  type Added = Readonly<{ askedAt: string } & ({ kind: "WRITING" } | { kind: "FAILED"; writtenAt: string; refused?: Refused } | { kind: "READY"; report: PublicReportVersion })>;
  const refusedOf = new Map((input.refusals ?? []).map((row) => [row.report_version, row] as const));
  const added: Added[] = ordered.flatMap((entry, at): Added[] => {
    const askedAt = iso(entry.requested_at);
    const refusal = entry.own && entry.state === "KEPT_OFF" ? refusedOf.get(entry.report_version) : undefined;
    const reason = refusal === undefined ? undefined : reasonOfRecord(refusal);
    const refused: Refused | undefined = refusal === undefined ? undefined : reason === undefined ? {} : { refusal: reason };
    const failed: Added[] = entry.own ? [{ kind: "FAILED", askedAt, writtenAt: iso(entry.recorded_at ?? entry.requested_at), ...(refused === undefined ? {} : { refused }) }] : [];
    switch (entry.state) {
      case "NOT_STARTED": return [];
      // Only the newest may be in progress (0147 opens no report while one is); an older one in that state is no report the page will show.
      case "WRITING":
      case "CHECKING": return at === ordered.length - 1 ? [{ kind: "WRITING", askedAt }] : failed;
      case "ON_PAGE": {
        const report = pageReport.get(entry.report_version);
        return report === undefined ? failed : [{ kind: "READY", askedAt, report }];
      }
      case "FAILED":
      case "KEPT_OFF":
      case "TAKEN_OFF": return failed;
      default: return exhaustive(entry.state);
    }
  });
  if (added.length === 0) return InvestigationReportsSchema.parse({ ...read, public_debate: true });
  const kept = added.slice(Math.max(0, added.length - Math.max(0, INVESTIGATION_REPORT_LIMITS.versionsMax - read.versions.length)));
  const after = read.versions.length;
  const published = kept.map((entry, at): InvestigationReportVersion => {
    const base = { report_version: after + at + 1, closed_at: entry.askedAt };
    switch (entry.kind) {
      case "WRITING": return { ...base, state: "WRITING", waiting_for_digs: 0 };
      case "FAILED": return { ...base, state: "FAILED", written_at: entry.writtenAt,
        ...(entry.refused === undefined ? {} : { kept_off: true as const, ...entry.refused }) };
      case "READY": {
        const { report } = entry;
        // A report that says its last check left a reservation is served so, as the owner's own report is. The page's stored copy keeps
        // no such word (public-tree.ts publicReportCopyOf), so a report read from it says nothing of a reservation.
        return { ...base, state: report.state ?? "READY", written_at: report.written_at, answer: report.answer, story: report.story, sources: report.sources,
          ...(report.paths === undefined ? {} : { paths: report.paths }), shortened: report.shortened,
          // 0259, 0260: a story or an answer served not checked, as the page read it beside the report's copy.
          ...(report.story_not_checked === true && report.story !== null ? { story_not_checked: true as const } : {}),
          ...(report.answer_not_checked === true && report.state === "READY_WITH_RESERVATION" ? { answer_not_checked: true as const } : {}),
          // The page's end game, or its advice line, never both: only what the page's report carries already, so nothing is served
          // here that the page itself holds back once staff changed it. Nothing is read for it.
          ...(report.end_game !== undefined ? { end_game: report.end_game } : report.advice_line === true ? { advice_line: true as const } : {}) };
      }
      default: return exhaustive(entry);
    }
  });
  const { versions, current } = servedVersions([...read.versions, ...published]);
  return InvestigationReportsSchema.parse({
    ...read,
    investigation_id: read.investigation_id ?? input.publicationRef,
    state: "CLOSED",
    versions,
    current,
    public_debate: true
  });
}

/** GET /v1/runs/{id}/investigation; null: not this account's debate (the closed 404). */
export async function readInvestigationReports(target: Target, ports: InvestigationReportPorts): Promise<InvestigationReports | null> {
  const read = await ports.reports.read(target.ownerRef, target.runId);
  if (read !== null) return shapeReports(read, ports, target.ownerRef, target);
  if (!(await ports.owns(target.ownerRef, target.runId))) return null;
  // In no investigation yet: open, with nothing written (the debate is its own root until a dig or a report opens one).
  return InvestigationReportsSchema.parse({ investigation_id: null, root_run_id: target.runId, state: "OPEN", digs: 0, versions: [],
    current: null });
}

export type WriteReportOutcome =
  | Readonly<{ kind: "WRITING"; reportVersion: number; waitingForDigs: number }>
  | Readonly<{ kind: "CLOSED" }>
  | Readonly<{ kind: "NOT_FOUND" }>;

const NOT_FOUND = Object.freeze({ kind: "NOT_FOUND" as const });

/**
 * POST /v1/runs/{id}/report ("Write my report"). The debate's investigation is opened first (one with this debate as its
 * root when it is in none; a dig answers its own investigation), then closed, which numbers the version the runner writes.
 */
export async function writeInvestigationReport(target: Target, ports: InvestigationReportPorts): Promise<WriteReportOutcome> {
  const investigationId = await ports.investigations.open(target.ownerRef, target.runId);
  if (investigationId === null) return NOT_FOUND;
  // Two rounds at most: a press that loses the race to close (ALREADY_CLOSED) reads what the other press numbered.
  for (let round = 0; round < 2; round += 1) {
    const read = await ports.reports.read(target.ownerRef, target.runId);
    if (read === null) return NOT_FOUND;
    if (read.investigation.state === "closed") {
      const newest = (await shapeReports(read, ports)).versions.at(-1);
      if (newest?.state === "WRITING") return writing(newest.report_version, newest.waiting_for_digs);
      if (newest !== undefined && newest.state !== "FAILED") return Object.freeze({ kind: "CLOSED" as const });
      // The newest version failed: writing it again is a new version (reopen, then close).
      const reopened = await ports.investigations.reopen(target.ownerRef, read.investigation.investigation_id);
      if (reopened === "NOT_OWNED") return NOT_FOUND;
    }
    const closed = await ports.investigations.close(target.ownerRef, read.investigation.investigation_id);
    switch (closed.outcome) {
      case "CLOSED": {
        if (closed.reportVersion === null) throw new TypeError("INVESTIGATION_CLOSE_ROW_INVALID");
        // What the new version waits for (digs still running, rewrites still being written), read after the close.
        const after = await ports.reports.read(target.ownerRef, target.runId);
        return writing(closed.reportVersion, after?.waiting ?? 0);
      }
      case "ALREADY_CLOSED": continue;
      case "NOT_OWNED": return NOT_FOUND;
      default: return exhaustive(closed.outcome);
    }
  }
  throw new TypedDomainError("INVESTIGATION_CLOSE_RACE", "The investigation changed twice while it was being closed");
}

function writing(reportVersion: number, waiting: number): WriteReportOutcome {
  return Object.freeze({ kind: "WRITING" as const, reportVersion,
    waitingForDigs: Math.min(Math.max(0, Math.trunc(waiting)), INVESTIGATION_REPORT_LIMITS.digsMax) });
}

export type ReopenOutcome =
  | Readonly<{ kind: "OPEN" }>
  | Readonly<{ kind: "WRITING"; reportVersion: number }>
  | Readonly<{ kind: "NOT_FOUND" }>;

/**
 * POST /v1/runs/{id}/reopen ("Keep digging"): refused while the newest version is still being written (nothing changes);
 * an investigation already open answers OPEN too. A debate in no investigation has nothing to reopen (the closed 404).
 */
export async function reopenInvestigation(target: Target, ports: InvestigationReportPorts): Promise<ReopenOutcome> {
  const read = await ports.reports.read(target.ownerRef, target.runId);
  if (read === null) return NOT_FOUND;
  const closings = read.investigation.closings;
  const newest = closings.reduce<(typeof closings)[number] | undefined>(
    (latest, closing) => latest === undefined || closing.report_version > latest.report_version ? closing : latest, undefined);
  if (read.investigation.state === "closed" && newest !== undefined && newest.reopened_at === null
    && !read.reports.some((report) => report.report_version === newest.report_version)) {
    return Object.freeze({ kind: "WRITING" as const, reportVersion: newest.report_version });
  }
  const outcome = await ports.investigations.reopen(target.ownerRef, read.investigation.investigation_id);
  switch (outcome) {
    case "REOPENED":
    case "ALREADY_OPEN": return Object.freeze({ kind: "OPEN" as const });
    case "NOT_OWNED": return NOT_FOUND;
    default: return exhaustive(outcome);
  }
}

/**
 * The opener over the API's own pool (main.ts `pool`, which carries the content cipher): every envelope under the ROOT's
 * run key inside one private-content lease, as #readPathRewrites opens the path rewrites. A root whose private content
 * was erased meanwhile answers null (its versions read as FAILED); any other failure fails the read.
 */
export function investigationReportContentOpener(pool: Pool): InvestigationReportPorts["openRootContent"] {
  return async (rootRunId, items) => {
    const scope = [rootRunId.toLowerCase()];
    try {
      return await withRunContentLease(pool, scope, async () => {
        const ciphers = await prepareLeasedContentEncryptionForRuns(pool, scope);
        const cipher = ciphers.get(scope[0]!)!;
        try {
          const values = items.map((item) =>
            decryptLeasedContentForRun<unknown>(cipher, item.carrier, item.primaryKey, item.envelope as CryptoEnvelope, null));
          await cipher.assertLive();
          return values;
        } finally {
          await cipher.close();
        }
      });
    } catch (error) {
      if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return null;
      throw error;
    }
  };
}
