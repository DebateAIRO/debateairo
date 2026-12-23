import { readFile } from "node:fs/promises";
import type { InvestigationReportVersion, OtherCompanyChecked, RunTotals } from "@debateai/contract";
import { catalogLocale, isLocale, type LocaleCode } from "../i18n/locales.js";
import { questionLocale } from "../i18n/questionLocale.js";
import type { MessageCatalog } from "../i18n/translate.js";
import { ownWords } from "../v4/askText.js";
import type { FinishedInvestigationReport } from "./investigationReportModel.js";
import { renderInvestigationReportPdf } from "./renderReport.js";
import { reportFilename } from "./reportFilename.js";
import { loadReportCatalogs, reportSupportedForLocale, withTotalsWords, type ReportCatalogLoader } from "./reportLanguage.js";

/**
 * THE REPORT BY EMAIL, the PDF. The API's mail sweep asks for it through the report worker (report-worker.mjs), so the mailed
 * file is made by this release's own report code, exactly as the owner's download (reportRoute.ts) makes it: the current
 * finished version, the first question's own words, the note that a Free debate was not looked up on the web, the totals line of
 * the debate and its digs, the question's language (or, when the question's language is not known, the person's own), the AI-content marking, and the
 * same file name. A language the report cannot print answers UNSUPPORTED (the mail then carries the link alone), as the
 * download answers 404. Nothing is written to disk.
 */
export type MailReportPdfInput = Readonly<{
  /** The first question as it was sent (its own words come before the first blank line). */
  question: string;
  version: InvestigationReportVersion;
  free: boolean;
  /** The first question's language tag (the run's), or null. */
  questionTag: string | null;
  /** The language the person last chose on the site: the report's language when the question's is not known. */
  interfaceLocale: string;
  /** When the file is made: its name's date. */
  now: Date;
  /**
   * The totals of the debate and its digs, counted by the mail sweep just before it asks for the file, so the mailed PDF carries
   * them as they stood when it was made. Absent or null (an older sweep, a read that failed): the file has no totals line.
   */
  totals?: RunTotals | null;
  /**
   * Only AIs from one company took part in the debate (the first debate's run read's `one_company`), so the file's meta lines say so.
   * Absent or false: no line, as before.
   */
  oneCompany?: boolean;
  /** Only beside it: what AIs of another company checked in the debate since (the same read's `other_company_checked`). */
  otherCompanyChecked?: OtherCompanyChecked | undefined;
}>;

export type MailReportPdf =
  | Readonly<{ kind: "PDF"; filename: string; bytes: Buffer }>
  | Readonly<{ kind: "UNSUPPORTED" }>;

/** The catalogue files as they sit in the release (messages/<locale>/<namespace>.json), read as the sample-PDF script reads them. */
const fileCatalogs: ReportCatalogLoader = async (locale, namespace) =>
  JSON.parse(await readFile(new URL(`../../messages/${locale}/${namespace}.json`, import.meta.url), "utf8")) as MessageCatalog;

const finished = (version: InvestigationReportVersion): version is FinishedInvestigationReport =>
  version.state === "READY" || version.state === "READY_WITH_RESERVATION";

export async function makeMailReportPdf(input: MailReportPdfInput, load: ReportCatalogLoader = fileCatalogs): Promise<MailReportPdf> {
  if (!finished(input.version)) throw new TypeError("MAIL_REPORT_NOT_FINISHED");
  const interfaceLocale: LocaleCode = isLocale(input.interfaceLocale) ? catalogLocale(input.interfaceLocale) : "en";
  if (!reportSupportedForLocale(questionLocale(input.questionTag, interfaceLocale))) return Object.freeze({ kind: "UNSUPPORTED" });
  const question = ownWords(input.question);
  const totals = input.totals ?? null;
  const loaded = await loadReportCatalogs({ questionTag: input.questionTag, interfaceLocale, load });
  const catalogs = totals === null ? loaded : await withTotalsWords(loaded, load);
  const bytes = await renderInvestigationReportPdf({ question, version: input.version, catalogs, free: input.free, totals,
    ...(input.oneCompany === true ? { oneCompany: true, otherChecked: input.otherCompanyChecked } : {}) });
  return Object.freeze({ kind: "PDF", filename: reportFilename(question, input.now), bytes });
}
