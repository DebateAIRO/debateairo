import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createServerContractClient, readSessionCookie, readTrustedClientIp } from "@/lib/serverApi";
import { readCrisisCountryHint } from "@/lib/crisisLines";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { questionLocale } from "@/lib/i18n/questionLocale";
import { loadNamespace } from "@/lib/i18n/server";
import { privateCopyOnInWebsite } from "@/lib/v4/privateCopySwitch";
import { PrivateCopyPageClient } from "./PrivateCopyPageClient";

export const dynamic = "force-dynamic";

/** A private copy is never for search engines. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

/** The public read for the debate's language gives up after this long; the page then reads the story in the reader's language. */
const LANGUAGE_READ_TIMEOUT_MS = 5_000;

/*
 * A person's private copy of a public debate (`/public/debate/<id>/private-copy`), only while the website's switch is on. The server draws only the frame: the catalogues and the
 * language the debate was argued in, from the public read anyone may make. Nothing of the copy is read here: the browser reads it with the
 * person's own session (lib/v4/privateCopy.ts), so no copy of it is ever part of a page a cache could keep. The server does say whether the
 * request carried a session cookie at all: without one the page is the "sign in" note from its first drawing, with no outline before it.
 */
export default async function PrivateCopyPage({ params }: { params: Promise<{ id: string }> }) {
  // While the website does not offer private copies the address is the site's ordinary not-found page, and nothing is read.
  if (!privateCopyOnInWebsite()) notFound();
  const { id } = await params;
  const cookieStore = await cookies();
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const [publicCatalog, homeCatalog, chromeCatalog, v4Catalog, newDebateCatalog] = await Promise.all([
    loadNamespace(locale, "public"), loadNamespace(locale, "home"), loadNamespace(locale, "chrome"), loadNamespace(locale, "v4"),
    loadNamespace(locale, "newDebate")
  ]);
  const timeout = AbortSignal.timeout(LANGUAGE_READ_TIMEOUT_MS);
  const timedFetch: typeof fetch = (input, init) =>
    fetch(input, { ...init, signal: init?.signal === undefined || init.signal === null ? timeout : AbortSignal.any([init.signal, timeout]) });
  // The debate's language only; a page under review, taken down or not read reads the story in the reader's language.
  const language = await createServerContractClient(timedFetch, undefined, undefined, readTrustedClientIp(await headers())).readPublicDebate(id)
    .then((debate) => debate.language, () => undefined);
  const storyLocale = questionLocale(language, locale);
  const storyCatalog = storyLocale === locale ? publicCatalog : await loadNamespace(storyLocale, "public");
  return (
    <PrivateCopyPageClient publicRef={id} locale={locale} storyLocale={storyLocale} storyCatalog={storyCatalog} publicCatalog={publicCatalog}
      homeCatalog={homeCatalog} chromeCatalog={chromeCatalog} v4Catalog={v4Catalog} newDebateCatalog={newDebateCatalog}
      crisisCountryHint={readCrisisCountryHint(await headers())} noSessionAtFirst={readSessionCookie(cookieStore) === null} />
  );
}
