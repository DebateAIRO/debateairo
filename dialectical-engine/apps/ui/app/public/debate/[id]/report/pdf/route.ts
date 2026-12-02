import { interfaceLocaleFromCookieHeader } from "@/lib/report/reportRoute";
import {
  handlePublicReportHeadRequest, handlePublicReportRequest, type PublicReportRequestInput
} from "@/lib/report/publicReportRoute";
import { createServerContractClient, readTrustedClientIp } from "@/lib/serverApi";
import { reportVersionParam } from "@/lib/v4/publicReport";

// @react-pdf/renderer and the vendored fonts need Node, as the owner's report PDF does.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * A visitor's request, read with no session at all: the public read needs none, and nothing of the visitor's account is sent on. The
 * visitor's address stamps the read (the public-read budget is per visitor), and its network names their place in the render gate.
 */
async function reportInput(request: Request, context: RouteContext): Promise<PublicReportRequestInput> {
  const { id } = await context.params;
  const userAgent = request.headers.get("user-agent") ?? undefined;
  const clientIp = readTrustedClientIp(request.headers) ?? null;
  return {
    publicRef: id,
    version: reportVersionParam(new URL(request.url).searchParams.get("version")),
    visitor: clientIp,
    interfaceLocale: interfaceLocaleFromCookieHeader(request.headers.get("cookie")),
    now: new Date(),
    signal: request.signal,
    fetchSite: request.headers.get("sec-fetch-site"),
    fetchMode: request.headers.get("sec-fetch-mode"),
    client: () => createServerContractClient(fetch, undefined, userAgent, clientIp ?? undefined)
  };
}

/** The public debate's report as a PDF attachment, for any visitor. */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return handlePublicReportRequest(await reportInput(request, context));
}

/** GET's status and headers without making the PDF. */
export async function HEAD(request: Request, context: RouteContext): Promise<Response> {
  return handlePublicReportHeadRequest(await reportInput(request, context));
}
