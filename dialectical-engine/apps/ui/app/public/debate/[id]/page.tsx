import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { ContractHttpError } from "@debateai/contract";
import { createServerContractClient, readSessionCookie, readTrustedClientIp } from "@/lib/serverApi";
import { MADE_BY_NEWER_RELEASE } from "@/lib/v3/releaseWatch";
import { lineFooterBilling } from "@/lib/billing/footerBilling";
import { readCrisisCountryHint } from "@/lib/crisisLines";
import { CouldNotLoadRetry } from "./CouldNotLoad";
import { MadeByNewerRelease } from "./MadeByNewerRelease";
import { PublicDebatePageClient } from "./PublicDebatePageClient";
import { PublicPageNote } from "./PublicPageNote";
import { UnderReviewNote } from "./UnderReviewNote";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { questionLocale } from "@/lib/i18n/questionLocale";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";
import { LIVE_TOKEN_HEADER } from "@/lib/v4/liveTokenHeader";
import { privateCopyOnInWebsite } from "@/lib/v4/privateCopySwitch";

export const dynamic = "force-dynamic";

/**
 * The public read gives up after this long, so a hung API ends in "We couldn't load this debate just now." with Try again, instead of the grey
 * loading outline staying (Phase A click-through, 4 Nov: it stayed over 60 s).
 */
const PUBLIC_READ_TIMEOUT_MS = 15_000;

export default async function PublicDebatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const cookieStore = await cookies();
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  // The same test the home page makes: a visitor with no session gets the landing at "/", so a note offers them no public list.
  const signedIn = readSessionCookie(cookieStore) !== null;
  // public-d1 A: the page is V4's now; the classic workspace's catalogues (time, debateChrome, debateDrawers, misc, compose) are no longer read.
  // home and chrome: the site's AI notice.
  const [publicCatalog, homeCatalog, chromeCatalog, v4Catalog, newDebateCatalog] = await Promise.all([
    loadNamespace(locale, "public"),
    loadNamespace(locale, "home"),
    loadNamespace(locale, "chrome"),
    // The page's contributions, reports and dig box, and what the ask reads: Romanian has its own V4 catalogue, the other languages read English.
    loadNamespace(locale, "v4"),
    loadNamespace(locale, "newDebate")
  ]);
  let debate;
  const timeout = AbortSignal.timeout(PUBLIC_READ_TIMEOUT_MS);
  // What the read stands for: the open page's live line starts from it, so a change made while the page travels is not missed.
  let liveToken: string | null = null;
  const timedFetch: typeof fetch = async (input, init) => {
    const response = await fetch(input, { ...init, signal: init?.signal === undefined || init.signal === null ? timeout : AbortSignal.any([init.signal, timeout]) });
    liveToken = response.headers.get(LIVE_TOKEN_HEADER);
    return response;
  };
  try {
    // DL3-F1: the public-read budget is per visitor; without the stamped address every
    // server-rendered read would count against one bucket shared by all visitors.
    debate = await createServerContractClient(timedFetch, undefined, undefined, readTrustedClientIp(await headers())).readPublicDebate(id);
  } catch (failure) {
    // A read that ran out of time (even while its body was arriving, which the client calls an invalid answer) is a passing fault, never "newer".
    if (timeout.aborted) {
      return (
        <PublicPageNote kind="could-not-load" v4Catalog={v4Catalog} line={t(v4Catalog, "v4.public.couldNotLoad")} signedIn={signedIn} waysOn={false}
          retry={<CouldNotLoadRetry catalog={v4Catalog} />} />
      );
    }
    // Side-by-side spec §7 (plan C13): a debate a newer version made (the server says so, or its answer does not
    // parse here) is told so plainly.
    // Decision 33: hidden while it is reviewed. One plain line, nothing of the debate, and no search engine keeps it.
    // public-f8: both inside the normal header, with the ways on.
    if (failure instanceof ContractHttpError && failure.serverCode === "DEBATE_UNDER_REVIEW") {
      return <UnderReviewNote drawing={{ public_ref: id }} v4Catalog={v4Catalog} signedIn={signedIn} notPublicLine={t(v4Catalog, "v4.public.refusal.notPublic")} />;
    }
    if (failure instanceof ContractHttpError
      && (failure.serverCode === MADE_BY_NEWER_RELEASE || failure.code === "INVALID_RESPONSE")) {
      return <MadeByNewerRelease catalog={await loadNamespace(locale, "chrome")} v4Catalog={v4Catalog} signedIn={signedIn} />;
    }
    // public-f7: "not found" only for a debate that does not exist. A passing fault, the read limit or a lost connection
    // says so, with Try again.
    if (failure instanceof ContractHttpError && failure.status === 404) notFound();
    return (
      <PublicPageNote kind="could-not-load" v4Catalog={v4Catalog} line={t(v4Catalog, "v4.public.couldNotLoad")} signedIn={signedIn} waysOn={false}
        retry={<CouldNotLoadRetry catalog={v4Catalog} />} />
    );
  }
  // The language the debate was argued in, as the snapshot recorded it (spec
  // 2026-09-26 §14.3); an older snapshot without one keeps the reader's.
  const storyLocale = questionLocale(debate.language, locale);
  // The short story's fixed words are read in that language, whatever the interface's.
  const storyCatalog = storyLocale === locale ? publicCatalog : await loadNamespace(storyLocale, "public");
  // The same remembered plans read as the footer's: while paid plans are sold, a debate that looked nothing up links to them.
  const { billingOn } = await lineFooterBilling();
  return (
    <PublicDebatePageClient
      debate={debate}
      liveToken={liveToken}
      locale={locale}
      storyLocale={storyLocale}
      storyCatalog={storyCatalog}
      publicCatalog={publicCatalog}
      homeCatalog={homeCatalog}
      chromeCatalog={chromeCatalog}
      v4Catalog={v4Catalog}
      newDebateCatalog={newDebateCatalog}
      crisisCountryHint={readCrisisCountryHint(await headers())}
      privateCopyOn={privateCopyOnInWebsite()}
      {...(billingOn ? { plansHref: "/pricing" } : {})}
    />
  );
}
