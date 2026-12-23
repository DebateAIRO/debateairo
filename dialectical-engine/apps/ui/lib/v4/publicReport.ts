import type { InvestigationReportVersion, PublicDebate, PublicReportVersion } from "@debateai/contract";
import { callsWithoutWeb } from "./callCounts.js";

/*
 * public-f9 (owner review, 3 Nov): what the public page knows about a report being written. A finished version is in the debate's `reports`. Whether one
 * is being written, or could not be written, only the server can say: the page reads an OPTIONAL `report_writing` beside the reports.
 * Server need: PublicDebateSchema gains `report_writing?: { report_version, state: "WRITING" | "FAILED", started_at }` (started_at: when the writing
 * started, ISO). Today's contract does not carry it, and PublicDebateSchema is strict, so neither the API nor the stand-in can send it yet: the page then
 * knows of a report only from its own press, and a report that could not be written is not said (after 10 minutes the card says it is taking longer than
 * usual and offers "Check again").
 */

/** A report version being written on a public debate, or one that could not be written, as the server would say it. */
export type PublicReportWriting =
  | Readonly<{ report_version: number; state: "WRITING"; started_at: string }>
  | Readonly<{ report_version: number; state: "FAILED" }>;

/** The server's optional word on a report being written (absent today: null). Anything without the shape is ignored. */
export function publicReportWriting(debate: PublicDebate): PublicReportWriting | null {
  const field = (debate as PublicDebate & Readonly<{ report_writing?: unknown }>).report_writing;
  if (field === null || typeof field !== "object") return null;
  const { report_version: version, state, started_at: startedAt } = field as Record<string, unknown>;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return null;
  if (state === "FAILED") return { report_version: version, state };
  if (state === "WRITING" && typeof startedAt === "string" && !Number.isNaN(Date.parse(startedAt))) {
    return { report_version: version, state, started_at: startedAt };
  }
  return null;
}

/** True once the debate shows this report version (or a newer one). */
export function reportShown(debate: PublicDebate, version: number): boolean {
  return (debate.reports ?? []).some((report) => report.report_version >= version);
}

/*
 * The report is one button near the top of a debate's page, and the full report has a public page of its own with its PDF, for every
 * visitor. Only the newest report is offered from the debate's page; the earlier ones are listed on the report page.
 */

/** Where the report button of a public debate stands: no report yet, a current one, or one older than the debate's latest change. */
export type PublicReportButtonState = "NONE" | "CURRENT" | "OLDER";

export function publicReportButtonState(debate: Pick<PublicDebate, "reports" | "report_older">): PublicReportButtonState {
  if ((debate.reports ?? []).length === 0) return "NONE";
  return debate.report_older === true ? "OLDER" : "CURRENT";
}

/** The newest report a public debate shows (the API serves them oldest first), or null before any. */
export function newestPublicReport(debate: Pick<PublicDebate, "reports">): PublicReportVersion | null {
  return (debate.reports ?? []).reduce<PublicReportVersion | null>(
    (newest, report) => (newest === null || report.report_version > newest.report_version ? report : newest), null);
}

/** The report of this version, or null when the debate shows none by that number. */
export function publicReportOf(debate: Pick<PublicDebate, "reports">, version: number): PublicReportVersion | null {
  return (debate.reports ?? []).find((report) => report.report_version === version) ?? null;
}

/** A report version from an address (`?version=3`): a whole number from 1, else null (the newest is meant). */
export function reportVersionParam(value: string | string[] | null | undefined): number | null {
  const one = Array.isArray(value) ? value[0] : value;
  if (one === undefined || one === null || !/^[1-9]\d{0,5}$/u.test(one)) return null;
  return Number(one);
}

const versionQuery = (version: number | null | undefined): string => (version === null || version === undefined ? "" : `?version=${version}`);

/** The full report page of a public debate, for everyone; with a version, that earlier report. */
export function publicReportHref(publicRef: string, version?: number | null): string {
  return `/public/debate/${encodeURIComponent(publicRef)}/report${versionQuery(version)}`;
}

/** The PDF of a public debate's report (the newest, or the version named), made for any visitor. */
export function publicReportPdfHref(publicRef: string, version?: number | null): string {
  return `/public/debate/${encodeURIComponent(publicRef)}/report/pdf${versionQuery(version)}`;
}

/** A finished report, as the owner's report page and the PDF draw one. */
export type PublicFinishedReport = Extract<InvestigationReportVersion, { state: "READY" | "READY_WITH_RESERVATION" }>;

/**
 * Whether the debate a public report was written over looked anything up on the web, for its "Not checked on the web." line and the legend
 * of the four words. A copy written since the copy says it (`web_checked`); an earlier copy does not, so the page's own counts decide: no
 * web call, no looked-up page and no search in the totals (`callsWithoutWeb`), and the report itself lists no source. Without counts it
 * cannot be told, and the line is left out rather than guessed.
 */
export function publicReportWebChecked(debate: Pick<PublicDebate, "calls" | "answer">, report: Pick<PublicReportVersion, "web_checked" | "sources">): boolean {
  if (report.web_checked !== undefined) return report.web_checked;
  return !(callsWithoutWeb(debate.calls, (debate.answer.nodes ?? []).map((node) => ({ sources: node.sources ?? [] }))) !== null && report.sources.length === 0);
}

/**
 * A public report in the shape the owner's report page and the PDF are drawn from. A copy written since the copy keeps its state says
 * whether its last check left a reservation; an earlier copy does not, and reads as READY (no reservation line: unknown is not said). It
 * closed when it was written (the copy keeps no other time). What the read gives this version is
 * carried with it, so the page and the PDF open with it: the thing the person asked for (as the team corrected it, once they did), or else the
 * line that the answer is no professional advice; never both, since the thing carries its own warning.
 */
export function asFinishedReport(report: PublicReportVersion): PublicFinishedReport {
  return {
    report_version: report.report_version,
    closed_at: report.written_at,
    state: report.state ?? "READY",
    written_at: report.written_at,
    answer: report.answer,
    story: report.story,
    sources: report.sources,
    ...(report.paths === undefined ? {} : { paths: report.paths }),
    shortened: report.shortened,
    // A story served with no check says so, as the owner's own report does (migration 0259).
    ...(report.story_not_checked === true && report.story !== null ? { story_not_checked: true as const } : {}),
    // And an answer served with no check (migration 0260), which is kept with a reservation.
    ...(report.answer_not_checked === true && report.state === "READY_WITH_RESERVATION" ? { answer_not_checked: true as const } : {}),
    ...(report.end_game !== undefined ? { end_game: report.end_game } : report.advice_line === true ? { advice_line: true as const } : {})
  };
}
