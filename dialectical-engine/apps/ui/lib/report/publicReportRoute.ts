import { ContractHttpError, type ContractClient, type PublicDebate } from "@debateai/contract";
import publicEnglish from "../../messages/en/public.json" with { type: "json" };
import { AI_GENERATED_HEADER, AI_GENERATED_HEADER_VALUE } from "../aiDisclosure.js";
import type { LocaleCode } from "../i18n/locales.js";
import { questionLocale } from "../i18n/questionLocale.js";
import { loadNamespace } from "../i18n/server.js";
import { t, type MessageCatalog } from "../i18n/translate.js";
import { asFinishedReport, newestPublicReport, publicReportOf } from "../v4/publicReport.js";
import { renderInvestigationReportPdf } from "./renderReport.js";
import { reportContentDisposition } from "./reportFilename.js";
import { loadReportCatalogs, reportSupportedForLocale, withTotalsWords, type ReportCatalogLoader, type ReportCatalogs } from "./reportLanguage.js";
import { REPORT_RENDER_LIMITS, ReportRenderGate } from "./reportRenderGate.js";
import { reportInitiatorAllowed, type InvestigationReportRenderer } from "./reportRoute.js";

/**
 * GET /public/debate/{public_ref}/report/pdf: a public debate's report as a PDF, for any visitor, signed in or not. It is made from the
 * public read alone (GET /v1/public/debates/{id}), the same document the owner's PDF prints from their own report version: the question,
 * the answer, what would change it, how it went, what is still open, the paths and the sources. Nothing owner-only is read, and the public
 * read is already what the publication check passed. `?version=` names an earlier report; without it, the newest.
 *
 * The page is public, so no session is asked for. Making a PDF is heavy, so it passes a render gate of its own: one PDF at a time per
 * visitor address and a few in all; a second press waits or is told to try again. A request another site started is refused before any
 * read, as the owner's report is, so another site cannot make this process draw PDFs for it. Nothing is stored.
 */
export type PublicReportReader = Pick<ContractClient, "readPublicDebate">;

export type PublicReportRequestInput = Readonly<{
  publicRef: string;
  /** The version the address names (null: the newest). */
  version: number | null;
  /** Who the render gate counts this request as: the visitor's address, or one shared place when it is not known. */
  visitor: string | null;
  interfaceLocale: LocaleCode;
  client: () => PublicReportReader;
  now: Date;
  load?: ReportCatalogLoader;
  render?: InvestigationReportRenderer;
  supported?: (locale: string) => boolean;
  gate?: ReportRenderGate;
  signal?: AbortSignal;
  /** The request's Sec-Fetch-Site, raw (null when absent). */
  fetchSite?: string | null;
}>;

function textResponse(status: number, body: string, extra: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...extra } });
}

function pdfHeaders(question: string, now: Date): Record<string, string> {
  return {
    "content-type": "application/pdf",
    "content-disposition": reportContentDisposition(question, now),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    // EU AI Act Art. 50(2): the report is AI-generated; the mark is for machines and changes nothing a reader sees.
    [AI_GENERATED_HEADER]: AI_GENERATED_HEADER_VALUE
  };
}

/** The public render gate: its own places, so visitors never take the owners' places (and the other way round). */
const publicRenderGate = new ReportRenderGate(REPORT_RENDER_LIMITS);

const notAvailable = (catalog: MessageCatalog): string => t(catalog, "public.report.error.notAvailable");
const tryAgain = (catalog: MessageCatalog): string => t(catalog, "public.report.error.tryAgain");
const unsupported = (catalog: MessageCatalog): string => t(catalog, "public.story.reportUnsupported");

async function refusalCatalog(load: ReportCatalogLoader, locale: LocaleCode): Promise<MessageCatalog> {
  try {
    return await load(locale, "public");
  } catch {
    return publicEnglish;
  }
}

type Refusal = Readonly<{ kind: "refused"; status: 403 | 404 | 502; locale: LocaleCode; line: (catalog: MessageCatalog) => string }>;
type Ready = Readonly<{ kind: "ready"; debate: PublicDebate; locale: LocaleCode; report: NonNullable<ReturnType<typeof newestPublicReport>> }>;

/**
 * What GET and HEAD share: the initiator check, the public read, the report asked for, and whether its language can be printed. A debate
 * that is not there, is hidden while it is reviewed, or shows no such report is "not available"; any other failed read is "try again",
 * logged as a fixed tag and the typed code only.
 */
async function preparePublicReport(input: PublicReportRequestInput): Promise<Refusal | Ready> {
  if (!reportInitiatorAllowed(input.fetchSite)) return { kind: "refused", status: 403, locale: input.interfaceLocale, line: notAvailable };
  let debate: PublicDebate;
  try {
    debate = await input.client().readPublicDebate(input.publicRef);
  } catch (failure) {
    if (failure instanceof ContractHttpError && (failure.status === 404 || failure.serverCode === "DEBATE_UNDER_REVIEW")) {
      return { kind: "refused", status: 404, locale: input.interfaceLocale, line: notAvailable };
    }
    console.error("[PUBLIC_REPORT_UPSTREAM_FAILED]", failure instanceof ContractHttpError ? failure.code : "UNKNOWN");
    return { kind: "refused", status: 502, locale: input.interfaceLocale, line: tryAgain };
  }
  const locale = questionLocale(debate.language, input.interfaceLocale);
  const report = input.version === null ? newestPublicReport(debate) : publicReportOf(debate, input.version);
  if (report === null) return { kind: "refused", status: 404, locale, line: notAvailable };
  if (!(input.supported ?? reportSupportedForLocale)(locale)) return { kind: "refused", status: 404, locale, line: unsupported };
  return { kind: "ready", debate, locale, report };
}

/** GET: the PDF, made in memory in the question's language; a refusal is one plain catalogue line. */
export async function handlePublicReportRequest(input: PublicReportRequestInput): Promise<Response> {
  const load = input.load ?? loadNamespace;
  const prepared = await preparePublicReport(input);
  if (prepared.kind === "refused") return textResponse(prepared.status, prepared.line(await refusalCatalog(load, prepared.locale)));
  const { debate, report } = prepared;
  let catalogs: ReportCatalogs;
  try {
    catalogs = await loadReportCatalogs({ questionTag: debate.language ?? null, interfaceLocale: input.interfaceLocale, load });
  } catch {
    console.error("[PUBLIC_REPORT_CATALOGS_FAILED]");
    return textResponse(500, tryAgain(await refusalCatalog(load, prepared.locale)));
  }
  // The totals line counts what the page counts now (the debate as published and every dig it shows), and only for the newest report:
  // an earlier one was written with fewer digs.
  const newest = newestPublicReport(debate);
  const totals = newest !== null && newest.report_version === report.report_version ? debate.calls?.totals ?? null : null;
  if (totals !== null) catalogs = await withTotalsWords(catalogs, load);
  const gate = input.gate ?? publicRenderGate;
  const admission = await gate.admit(`visitor:${input.visitor ?? "unknown"}`, input.signal);
  if (admission.kind !== "admitted") {
    return textResponse(admission.kind === "busy" ? 429 : 503, tryAgain(catalogs.publicCatalog), { "retry-after": String(gate.retryAfterSeconds) });
  }
  let pdf: Buffer;
  try {
    if (input.signal?.aborted === true) return textResponse(503, tryAgain(catalogs.publicCatalog), { "retry-after": String(gate.retryAfterSeconds) });
    // The public copy does not say whether the debate looked anything up, so the PDF prints no web line (`free` false).
    pdf = await (input.render ?? renderInvestigationReportPdf)({ question: debate.question, version: asFinishedReport(report), catalogs, free: false, totals });
  } catch {
    console.error("[PUBLIC_REPORT_RENDER_FAILED]");
    return textResponse(500, tryAgain(catalogs.publicCatalog));
  } finally {
    admission.release();
  }
  return new Response(new Uint8Array(pdf.buffer as ArrayBuffer, pdf.byteOffset, pdf.byteLength), { status: 200, headers: pdfHeaders(debate.question, input.now) });
}

/** HEAD: GET's status and headers, the PDF never made. */
export async function handlePublicReportHeadRequest(input: PublicReportRequestInput): Promise<Response> {
  const prepared = await preparePublicReport(input);
  if (prepared.kind === "refused") return new Response(null, { status: prepared.status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  return new Response(null, { status: 200, headers: pdfHeaders(prepared.debate.question, input.now) });
}
