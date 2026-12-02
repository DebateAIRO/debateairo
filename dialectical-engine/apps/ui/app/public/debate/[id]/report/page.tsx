import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { ContractHttpError } from "@debateai/contract";
import { SupportWidget } from "@/components/support/SupportWidget";
import { V4PublicReportPage } from "@/components/v4/V4PublicReportPage";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { questionLocale } from "@/lib/i18n/questionLocale";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";
import { reportSupportedForLocale } from "@/lib/report/reportLanguage";
import { createServerContractClient, readSessionCookie, readTrustedClientIp } from "@/lib/serverApi";
import { MADE_BY_NEWER_RELEASE } from "@/lib/v3/releaseWatch";
import { reportVersionParam } from "@/lib/v4/publicReport";
import { CouldNotLoadRetry } from "../CouldNotLoad";
import { MadeByNewerRelease } from "../MadeByNewerRelease";
import { PublicPageNote } from "../PublicPageNote";

export const dynamic = "force-dynamic";

/** As the debate's own public page: a hung API ends in the couldn't-load note with Try again. */
const PUBLIC_READ_TIMEOUT_MS = 15_000;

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
  const timeout = AbortSignal.timeout(PUBLIC_READ_TIMEOUT_MS);
  const timedFetch: typeof fetch = (input, init) =>
    fetch(input, { ...init, signal: init?.signal === undefined || init.signal === null ? timeout : AbortSignal.any([init.signal, timeout]) });
  let debate;
  try {
    debate = await createServerContractClient(timedFetch, undefined, undefined, readTrustedClientIp(await headers())).readPublicDebate(id);
  } catch (failure) {
    const couldNotLoad = (
      <PublicPageNote kind="could-not-load" v4Catalog={v4Catalog} line={t(v4Catalog, "v4.public.couldNotLoad")} signedIn={signedIn} waysOn={false}
        retry={<CouldNotLoadRetry catalog={v4Catalog} />} />
    );
    if (timeout.aborted) return couldNotLoad;
    if (failure instanceof ContractHttpError && failure.serverCode === "DEBATE_UNDER_REVIEW") {
      return <PublicPageNote kind="under-review" v4Catalog={v4Catalog} line={t(v4Catalog, "v4.public.underReview")} signedIn={signedIn} />;
    }
    if (failure instanceof ContractHttpError && (failure.serverCode === MADE_BY_NEWER_RELEASE || failure.code === "INVALID_RESPONSE")) {
      return <MadeByNewerRelease catalog={await loadNamespace(locale, "chrome")} v4Catalog={v4Catalog} signedIn={signedIn} />;
    }
    if (failure instanceof ContractHttpError && failure.status === 404) notFound();
    return couldNotLoad;
  }
  // The AI text is marked in the language the debate was argued in; the PDF is printed in it, and offered only when its fonts can print it.
  const storyLocale = questionLocale(debate.language, locale);
  return (
    <>
      <V4PublicReportPage
        debate={debate}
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
