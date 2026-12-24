import { createHash } from "node:crypto";
import { ContractHttpError, type ContractClient, type PublicDebate } from "@debateai/contract";
import publicEnglish from "../../messages/en/public.json" with { type: "json" };
import { AI_GENERATED_HEADER, AI_GENERATED_HEADER_VALUE } from "../aiDisclosure.js";
import type { LocaleCode } from "../i18n/locales.js";
import { questionLocale } from "../i18n/questionLocale.js";
import { loadNamespace } from "../i18n/server.js";
import { t, type MessageCatalog } from "../i18n/translate.js";
import { clientIpNetworkScope } from "../../trusted-client-ip.mjs";
import { asFinishedReport, newestPublicReport, publicReportHref, publicReportOf, publicReportWebChecked } from "../v4/publicReport.js";
import { buildInvestigationReportPdfModel } from "./investigationReportModel.js";
import { PublicReportPdfCache } from "./publicReportCache.js";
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
 * The page is public, so no session is asked for. Making a PDF is heavy, so:
 *  - a document once made is kept in memory (publicReportCache.ts: bounded by count, bytes and age) and served to everyone asking for the
 *    same report in the same words; two visitors asking at once share one drawing. The cache is looked in only after this request's own
 *    public read answered with the report, so a take-down or a hide for review applies at once;
 *  - a drawing passes a render gate of its own, keyed by network as the API counts a source (one IPv4 address, one IPv6 /64), so a holder of
 *    many addresses in one /64 holds one place, not all of them;
 *  - a request another site started is refused before any read, so another site cannot make this process draw PDFs for it; a link followed
 *    from another site (a navigation) is sent to the report's page instead, where the PDF is one press away.
 * The drawing still runs on this process's own loop. That is safe enough for now: a report is drawn once per printed words while
 * it is kept, the gate lets only a couple draw at once and turns the rest away quickly, and the public read before it is rate-limited by the
 * API. Moving it into the report worker thread, as the debate's own report is, is a later step.
 */
export type PublicReportReader = Pick<ContractClient, "readPublicDebate">;

export type PublicReportRequestInput = Readonly<{
  publicRef: string;
  /** The version the address names (null: the newest). */
  version: number | null;
  /** The visitor's canonical address (the render gate counts its network), or null when it is not known (one shared place). */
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
  /** The request's Sec-Fetch-Mode, raw (null when absent): a cross-site navigation is sent to the report's page. */
  fetchMode?: string | null;
  /** The kept documents; the process's own unless a test brings a fresh one. */
  cache?: PublicReportPdfCache;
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
/** The process's kept documents. */
const publicPdfCache = new PublicReportPdfCache();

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

type Refusal = Readonly<{
  kind: "refused"; status: 403 | 404 | 429 | 502; locale: LocaleCode; line: (catalog: MessageCatalog) => string; retryAfterSeconds?: number;
}>;
/** A link to the PDF followed from another site: the report's own page, where the PDF is one press away. */
type Elsewhere = Readonly<{ kind: "elsewhere"; location: string }>;
type Ready = Readonly<{ kind: "ready"; debate: PublicDebate; locale: LocaleCode; report: NonNullable<ReturnType<typeof newestPublicReport>> }>;

/**
 * What GET and HEAD share: the initiator check, the public read, the report asked for, and whether its language can be printed. A debate
 * that is not there, is hidden while it is reviewed, or shows no such report is "not available"; any other failed read is "try again",
 * logged as a fixed tag and the typed code only.
 */
async function preparePublicReport(input: PublicReportRequestInput): Promise<Refusal | Elsewhere | Ready> {
  if (!reportInitiatorAllowed(input.fetchSite)) {
    // A link followed from another site lands on the report's page (nothing is read or drawn for it); any other request is refused.
    if (input.fetchMode === "navigate") return { kind: "elsewhere", location: publicReportHref(input.publicRef, input.version) };
    return { kind: "refused", status: 403, locale: input.interfaceLocale, line: notAvailable };
  }
  let debate: PublicDebate;
  try {
    debate = await input.client().readPublicDebate(input.publicRef);
  } catch (failure) {
    if (failure instanceof ContractHttpError && (failure.status === 404 || failure.serverCode === "DEBATE_UNDER_REVIEW")) {
      return { kind: "refused", status: 404, locale: input.interfaceLocale, line: notAvailable };
    }
    // The API's own public-read limit: said as it is, with its wait, never as a failure.
    if (failure instanceof ContractHttpError && failure.status === 429) {
      return { kind: "refused", status: 429, locale: input.interfaceLocale, line: tryAgain,
        ...(failure.retryAfterMs === null ? {} : { retryAfterSeconds: Math.max(1, Math.ceil(failure.retryAfterMs / 1000)) }) };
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
  if (prepared.kind === "elsewhere") return seeOther(prepared.location);
  if (prepared.kind === "refused") return refusalResponse(prepared, await refusalCatalog(load, prepared.locale));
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
  // The same report in the same words is the same document for everyone: served from what was kept, or from a drawing under way.
  const cache = input.cache ?? publicPdfCache;
  // The key follows what is printed: the digest of the PDF's own model, built here from what the drawing is given. So anything a read changes in
  // it (its state, what could not be checked, the thing the person asked for as a dig rewrote it or as the team corrected it, the warning line,
  // the totals, one company) is a new document at the next request, and anything it does not print is not.
  const document = {
    question: debate.question, version: asFinishedReport(report), catalogs,
    // "Not checked on the web." when the debate rests on no page looked up (the copy says it, or the page's own counts do).
    free: !publicReportWebChecked(debate, report), totals,
    // Only AIs from one company took part (the public read's `one_company`), or wrote it while another's joined in to check it
    // (`other_company_checked`): each with its line.
    ...(debate.one_company === true ? { oneCompany: true, otherChecked: debate.other_company_checked } : {}),
    // No AI could check the page's answer, which the report opens with: its line, also where the thing asked for may not be served.
    ...(debate.answer_unchecked === true ? { answerUnchecked: true } : {})
  };
  let printed: string;
  try {
    printed = createHash("sha256").update(JSON.stringify(buildInvestigationReportPdfModel(document)), "utf8").digest("hex");
  } catch {
    console.error("[PUBLIC_REPORT_RENDER_FAILED]");
    return textResponse(500, tryAgain(catalogs.publicCatalog));
  }
  const key = JSON.stringify([input.publicRef.toLowerCase(), report.report_version, prepared.locale, input.interfaceLocale, printed]);
  const pdfResponse = (pdf: Buffer): Response =>
    new Response(new Uint8Array(pdf.buffer as ArrayBuffer, pdf.byteOffset, pdf.byteLength), { status: 200, headers: pdfHeaders(debate.question, input.now) });
  const kept = cache.get(key);
  if (kept !== null) return pdfResponse(kept);
  const gate = input.gate ?? publicRenderGate;
  const busy = (status: 429 | 503): Response => textResponse(status, tryAgain(catalogs.publicCatalog), { "retry-after": String(gate.retryAfterSeconds) });
  try {
    const under = cache.inFlight(key);
    if (under !== null) return pdfResponse(await under);
  } catch {
    // The drawing this request waited on failed: this request may draw it itself.
  }
  // One place per network, as the API counts a source: an IPv6 holder of a whole /64 is one visitor.
  const admission = await gate.admit(`visitor:${input.visitor === null ? "unknown" : clientIpNetworkScope(input.visitor)}`, input.signal);
  if (admission.kind !== "admitted") return busy(admission.kind === "busy" ? 429 : 503);
  try {
    if (input.signal?.aborted === true) return busy(503);
    const render = input.render ?? renderInvestigationReportPdf;
    return pdfResponse(await cache.draw(key, () => render(document)));
  } catch {
    console.error("[PUBLIC_REPORT_RENDER_FAILED]");
    return textResponse(500, tryAgain(catalogs.publicCatalog));
  } finally {
    admission.release();
  }
}

/** A refusal: its plain line, and the wait the API named when it asked for one. */
function refusalResponse(refusal: Refusal, catalog: MessageCatalog): Response {
  return textResponse(refusal.status, refusal.line(catalog), refusal.retryAfterSeconds === undefined ? {} : { "retry-after": String(refusal.retryAfterSeconds) });
}

function seeOther(location: string): Response {
  return new Response(null, { status: 303, headers: { location, "cache-control": "no-store" } });
}

/** HEAD: GET's status and headers, the PDF never made. */
export async function handlePublicReportHeadRequest(input: PublicReportRequestInput): Promise<Response> {
  const prepared = await preparePublicReport(input);
  if (prepared.kind === "elsewhere") return seeOther(prepared.location);
  if (prepared.kind === "refused") {
    return new Response(null, { status: prepared.status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store",
      ...(prepared.retryAfterSeconds === undefined ? {} : { "retry-after": String(prepared.retryAfterSeconds) }) } });
  }
  return new Response(null, { status: 200, headers: pdfHeaders(prepared.debate.question, input.now) });
}
