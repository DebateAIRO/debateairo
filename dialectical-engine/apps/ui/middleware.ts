import { NextResponse, type NextRequest } from "next/server";
import { createNonce, NONCE_REQUEST_HEADER, nonceContentSecurityPolicy } from "./content-security-policy.mjs";
import { requestFirstVisitLocale } from "./lib/i18n/acceptLanguage.js";
import { LOCALE_COOKIE } from "./lib/i18n/locales.js";
import { namesNoPublishedVersion } from "./lib/legal/versionAddresses.js";

/** An address no route can have: Next keeps a folder whose name starts with "_" out of the routes. */
const NO_SUCH_PAGE = "/_no-such-page";

/**
 * F-08 / L3-F3: every document gets a per-request nonce policy, the checkout and card pages included (spec 2026-10-05
 * §2.18: NETOPIA's page is its own site, reached by a top-level navigation). Next reads the nonce from the REQUEST
 * `content-security-policy` header and stamps it on its scripts; the root layout reads `x-nonce`. The RESPONSE header is
 * the policy the browser enforces; server.mjs strips caller-supplied copies and pre-sets the fallback this replaces.
 */
export function middleware(request: NextRequest) {
  const nonce = createNonce();
  const policy = nonceContentSecurityPolicy(nonce, process.env.NODE_ENV === "development");
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(NONCE_REQUEST_HEADER, nonce);
  requestHeaders.set("content-security-policy", policy);
  // A visitor who has not picked a language in the language list sees the one the browser prefers: Romanian for a
  // browser that ranks Romanian above English, English otherwise. Every page reads the language from the locale cookie,
  // so this request alone carries it as that cookie, added last because Next's cookie store keeps the last of two.
  // Nothing is stored and no cookie is set: the language list's own cookie, once written, always wins. The raw header is
  // read, not Next's cookie store, which keeps only the last of two copies; the /api proxy asks the same question.
  const cookie = request.headers.get("cookie")?.trim() ?? "";
  const browserLocale = requestFirstVisitLocale(cookie, request.headers.get("accept-language"));
  if (browserLocale !== null) {
    requestHeaders.set("cookie", `${cookie === "" ? "" : `${cookie}; `}${LOCALE_COOKIE}=${browserLocale}`);
  }
  // An unknown version of the Terms or of the Privacy Policy is answered as any unknown address is: the whole "not found"
  // page, with its 404. Left to the version's own page, its notFound() fails the server's render, and Next then sends an
  // empty document: a white screen until the scripts run, and without the layout's script that sets the chosen theme. The
  // address bar keeps what was asked for.
  const response = namesNoPublishedVersion(request.nextUrl.pathname)
    ? NextResponse.rewrite(new URL(NO_SUCH_PAGE, request.url), { request: { headers: requestHeaders } })
    : NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("content-security-policy", policy);
  // The same address answers in either language, so the answer says it varies with Accept-Language. Next keeps this on
  // the answers it does not render as pages, such as the report downloads, and on the files in public/, which do not
  // need it but are never stored either; a rendered page gets Next's own Vary, and the edge (server.mjs) adds the name.
  response.headers.append("vary", "Accept-Language");
  return response;
}

export const config = {
  // /api/* carries the static API policy from next.config.mjs; static chunks,
  // the (disabled) image optimizer and the icon are not documents.
  matcher: [{ source: "/((?!api/|_next/static|_next/image|icon.svg).*)" }]
};
