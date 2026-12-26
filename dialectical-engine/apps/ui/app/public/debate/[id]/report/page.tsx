import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ContractHttpError, type PublicDebate } from "@debateai/contract";
import { SupportWidget } from "@/components/support/SupportWidget";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { questionLocale } from "@/lib/i18n/questionLocale";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";
import { reportSupportedForLocale } from "@/lib/report/reportLanguage";
import { createServerContractClient, readSessionCookie, readTrustedClientIp } from "@/lib/serverApi";
import { MADE_BY_NEWER_RELEASE } from "@/lib/v3/releaseWatch";
import { LIVE_TOKEN_HEADER } from "@/lib/v4/liveTokenHeader";
import { newestPublicReport, publicReportHref, publicReportOf, reportVersionParam } from "@/lib/v4/publicReport";
import { CouldNotLoadRetry } from "../CouldNotLoad";
import { MadeByNewerRelease } from "../MadeByNewerRelease";
import { PublicPageNote } from "../PublicPageNote";
import { UnderReviewNote } from "../UnderReviewNote";
import { PublicReportPageClient } from "./PublicReportPageClient";

export const dynamic = "force-dynamic";

/** As the debate's own public page: a hung API ends in the couldn't-load note with Try again. */
const PUBLIC_READ_TIMEOUT_MS = 15_000;

type PublicRead = Readonly<{ kind: "read"; debate: PublicDebate; /** What the read stands for, as on the debate's own page. */ liveToken: string | null }> | Readonly<{ kind: "failed"; failure: unknown; timedOut: boolean }>;

/**
 * The public read, once per request: the page and its metadata share it (React's request cache), so a visitor's one page view costs one
 * read of their public-read budget.
 */
const readPublicReport = cache(async (id: string): Promise<PublicRead> => {
  const timeout = AbortSignal.timeout(PUBLIC_READ_TIMEOUT_MS);
  let liveToken: string | null = null;
  const timedFetch: typeof fetch = async (input, init) => {
    const response = await fetch(input, { ...init, signal: init?.signal === undefined || init.signal === null ? timeout : AbortSignal.any([init.signal, timeout]) });
    liveToken = response.headers.get(LIVE_TOKEN_HEADER);
    return response;
  };
  try {
    const debate = await createServerContractClient(timedFetch, undefined, undefined, readTrustedClientIp(await headers())).readPublicDebate(id);
    return { kind: "read", debate, liveToken };
  } catch (failure) {
    return { kind: "failed", failure, timedOut: timeout.aborted };
  }
});

/** The site's own address as this request reached it, for the canonical link (the site sets no fixed one); null when it cannot be told. */
async function requestOrigin(): Promise<URL | null> {
  const store = await headers();
  const host = store.get("host") ?? "";
  if (!/^[a-z0-9.-]+(?::\d{1,5})?$/iu.test(host)) return null;
  const forwarded = store.get("x-forwarded-proto");
  const local = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/iu.test(host);
  const proto = forwarded === "http" || forwarded === "https" ? forwarded : local ? "http" : "https";
  return new URL(`${proto}://${host}`);
}

/**
 * Search engines: the newest report at its plain address is the one to index (its canonical link names it); an earlier report (a version in
 * the address), a version the debate does not show, and a debate with no report yet are kept out, as the under-review note is.
 */
export async function generateMetadata({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const read = await readPublicReport(id);
  const origin = await requestOrigin();
  const canonical = { ...(origin === null ? {} : { metadataBase: origin }), alternates: { canonical: publicReportHref(id) } };
  if (read.kind !== "read") return { ...canonical, robots: { index: false } };
  const version = reportVersionParam(query.version);
  const named = query.version !== undefined;
  const none = newestPublicReport(read.debate) === null || (version !== null && publicReportOf(read.debate, version) === null);
  return named || none ? { ...canonical, robots: { index: false } } : canonical;
}

/**
 * The full report of a public debate, for everyone, signed in or not: the newest report, or an earlier one named by `?version=`. It is drawn
 * from the public read alone, as the debate's page is, with the PDF for every visitor (./pdf).
 */
export default async function PublicReportPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const cookieStore = await cookies();
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const signedIn = readSessionCookie(cookieStore) !== null;
  const [publicCatalog, v4Catalog] = await Promise.all([loadNamespace(locale, "public"), loadNamespace(locale, "v4")]);
  const read = await readPublicReport(id);
  if (read.kind === "failed") {
    const { failure } = read;
    const couldNotLoad = (
      <PublicPageNote kind="could-not-load" v4Catalog={v4Catalog} line={t(v4Catalog, "v4.public.couldNotLoad")} signedIn={signedIn} waysOn={false}
        retry={<CouldNotLoadRetry catalog={v4Catalog} />} />
    );
    if (read.timedOut) return couldNotLoad;
    if (failure instanceof ContractHttpError && failure.serverCode === "DEBATE_UNDER_REVIEW") {
      return <UnderReviewNote drawing={{ public_ref: id }} v4Catalog={v4Catalog} signedIn={signedIn} notPublicLine={t(v4Catalog, "v4.publicReport.notPublic")} />;
    }
    if (failure instanceof ContractHttpError && (failure.serverCode === MADE_BY_NEWER_RELEASE || failure.code === "INVALID_RESPONSE")) {
      return <MadeByNewerRelease catalog={await loadNamespace(locale, "chrome")} v4Catalog={v4Catalog} signedIn={signedIn} />;
    }
    if (failure instanceof ContractHttpError && failure.status === 404) notFound();
    return couldNotLoad;
  }
  const { debate, liveToken } = read;
  // The AI text is marked in the language the debate was argued in; the PDF is printed in it, and offered only when its fonts can print it.
  const storyLocale = questionLocale(debate.language, locale);
  return (
    <>
      <PublicReportPageClient
        debate={debate}
        liveToken={liveToken}
        signedIn={signedIn}
        version={reportVersionParam(query.version)}
        pdfOffered={reportSupportedForLocale(storyLocale)}
        catalog={v4Catalog}
        publicCatalog={publicCatalog}
        storyLocale={storyLocale}
        locale={locale}
      />
      <SupportWidget />
    </>
  );
}
