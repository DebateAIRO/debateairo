import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { ContractHttpError } from "@debateai/contract";
import { createServerContractClient, readSessionCookie, readTrustedClientIp, settled } from "@/lib/serverApi";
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
import { NONCE_REQUEST_HEADER } from "../../../../content-security-policy.mjs";
import { asksForMapAtFirst, firstAddressOf, MAP_AT_FIRST_SCRIPT } from "./mapAtFirst";

export const dynamic = "force-dynamic";

/**
 * The public read gives up after this long, so a hung API ends in "We couldn't load this debate just now." with Try again, instead of the grey
 * loading outline staying (Phase A click-through, 4 Nov: it stayed over 60 s).
 */
const PUBLIC_READ_TIMEOUT_MS = 15_000;

/** The signed-in reader's own read beside it gives up after this long: the page never waits longer for it, and the browser's read then decides. */
const OWN_COPY_READ_TIMEOUT_MS = 3_000;

export default async function PublicDebatePage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  /** The address's query: the place it names and the map it asks for (./mapAtFirst.ts). */
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, query = {}] = await Promise.all([params, searchParams]);
  const cookieStore = await cookies();
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  // The same test the home page makes: a visitor with no session gets the landing at "/", so a note offers them no public list.
  const session = readSessionCookie(cookieStore);
  const signedIn = session !== null;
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
  const requestHeaders = await headers();
  // A signed-in reader's private copy of this debate, only while the website offers them: asked beside the public read, with their
  // session, so the one line to it is in the page's first drawing (it came once three reads in the browser had answered, and pushed the
  // map down; flicker check, 1 Jan 2027). Only whether there is one is taken from the answer. A read that fails or is late says
  // nothing, never fails the page, and the browser's own read decides as before; a visitor's page asks nothing.
  const ownCopy = session !== null && privateCopyOnInWebsite()
    ? settled(() => createServerContractClient(
      (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(OWN_COPY_READ_TIMEOUT_MS) }),
      session, requestHeaders.get("user-agent") ?? undefined, readTrustedClientIp(requestHeaders)
    ).readPrivateCopy(id))
    : null;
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
      return <UnderReviewNote drawing={{ public_ref: id }} v4Catalog={v4Catalog} signedIn={signedIn} />;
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
  // An address that opens the page at its map: the script that brings it into view before the first paint, with the request's nonce.
  const mapNonce = asksForMapAtFirst(query) ? (await headers()).get(NONCE_REQUEST_HEADER) ?? undefined : null;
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
      firstAddress={firstAddressOf(query)}
      hasCopyAtFirst={ownCopy !== null && (await ownCopy).ok}
      // No session cookie came with the request: the page is a visitor's from its first drawing, with nothing held for a read.
      noSessionAtFirst={!signedIn}
      {...(billingOn ? { plansHref: "/pricing" } : {})}
    >
      {/* As the layout's own script: the browser blanks a nonce once read, so the two drawings are not compared on it. */}
      {mapNonce === null ? null : <script nonce={mapNonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: MAP_AT_FIRST_SCRIPT }} />}
    </PublicDebatePageClient>
  );
}
