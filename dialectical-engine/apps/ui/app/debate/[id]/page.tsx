/*
 * The older debate page. Nobody can open it: `redirects()` in next.config.mjs sends its address, and its PDF's (report/route.ts beside this
 * file), to the debate's page under /debates. This folder, and the components, words and tests that only it uses, are still here because code
 * is deleted from a list the owner approves first; the change that carries out that list deletes them together. The two redirects stay.
 */
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { ComponentProps } from "react";
import type { Answer, AnswerFloor, AnswerStory, DebateMapView } from "@debateai/contract";
import DebatePageGate from "./DebatePageGate";
import { NONCE_REQUEST_HEADER } from "../../../content-security-policy.mjs";
import {
  createServerContractClient, getDebateServer, questionLanguageTagOf, readSessionChecks, readSessionCookie, readTrustedClientIp, settled
} from "@/lib/serverApi";
import { readCrisisCountryHint } from "@/lib/crisisLines";
import { CrisisCountryHintProvider } from "@/components/CheckRemovalNotice";
import type { DebateDetail } from "@/lib/types";
import { debateDetailFromRunProjection } from "@/lib/v3/adapter";
import { dismissedOfferMarkScript } from "@/lib/i18n/languageOfferMark";
import { isLocale, LOCALE_COOKIE, type LocaleCode } from "@/lib/i18n/locales";
import { languageOfferLocale, questionLocale } from "@/lib/i18n/questionLocale";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";
import { readStoryForFirstLook } from "@/lib/v3/answerStoryRead";
import { runFailureMessage } from "@/lib/v3/runFailure";
import { signInHrefFor } from "@/lib/signInWayBack";
import { deleteEndingsOf } from "@/lib/v4/deleteEndings";

export const dynamic = "force-dynamic";

function DebatePageWithCountryHint({ countryHint, nonce, offered = null, ...gateProps }: ComponentProps<typeof DebatePageGate> & {
  countryHint: string | null;
  /** The request's script nonce (the middleware's), for the line that marks a dismissed offer. */
  nonce?: string | undefined;
  /** The language the page offers to switch to; null: no offer, and no line for it. */
  offered?: LocaleCode | null;
}) {
  return <CrisisCountryHintProvider countryHint={countryHint}>
    {/* Ahead of the page, so it has run before the offer is drawn (lib/i18n/languageOfferMark.ts). */}
    {offered === null ? null : (
      <script
        nonce={nonce}
        // Browsers blank a nonce attribute once parsed, so hydration would see nonce="" against the server's value.
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: dismissedOfferMarkScript(offered) }}
      />
    )}
    <DebatePageGate {...gateProps} />
  </CrisisCountryHintProvider>;
}

export default async function DebatePage({
  params,
  searchParams = Promise.resolve({})
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ starting?: string }>;
}) {
  const { id } = await params;
  const starting = (await searchParams).starting === "1";
  const cookieStore = await cookies();
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const [
    timeCatalog,
    debateChromeCatalog,
    debateDrawersCatalog,
    miscCatalog,
    publicCatalog,
    composeCatalog,
    homeCatalog,
    newDebateCatalog,
    v4Catalog
  ] = await Promise.all([
    loadNamespace(locale, "time"),
    loadNamespace(locale, "debateChrome"),
    loadNamespace(locale, "debateDrawers"),
    loadNamespace(locale, "misc"),
    loadNamespace(locale, "public"),
    loadNamespace(locale, "compose"),
    loadNamespace(locale, "home"),
    loadNamespace(locale, "newDebate"),
    loadNamespace(locale, "v4")
  ]);
  // The Delete's own sentences: only these lines of the debate page's catalogue go to the browser.
  const deleteEndings = deleteEndingsOf(v4Catalog);
  const headerStore = await headers();
  const countryHint = readCrisisCountryHint(headerStore);
  const token = readSessionCookie(cookieStore);
  const userAgent = headerStore.get("user-agent") ?? undefined;
  const clientIp = readTrustedClientIp(await headers());

  // The accepted ask already owns a durable run id. Do not make the client
  // transition wait behind the runner's private-content lease: mount the
  // authenticated coordinator shell immediately and let its event stream and
  // bounded projection retry populate the debate. Direct visits and reloads
  // retain the full asker-scoped SSR read below.
  if (starting) {
    // The gates' checks do not wait on the run: read here, the waiting card is the first look, with no "One moment…"
    // line before it. A failed read hands over nothing and the gate checks in the browser, as before.
    const startingChecks = token === null
      ? null
      : await settled(() => readSessionChecks(createServerContractClient(fetch, token, userAgent, clientIp), locale));
    return (
      <DebatePageWithCountryHint
        countryHint={countryHint}
        id={id}
        initialDebate={null}
        initialAnswer={null}
        initialError={null}
        initialPending
        timeCatalog={timeCatalog}
        debateChromeCatalog={debateChromeCatalog}
        debateDrawersCatalog={debateDrawersCatalog}
        miscCatalog={miscCatalog}
        publicCatalog={publicCatalog}
        composeCatalog={composeCatalog}
        homeCatalog={homeCatalog}
        newDebateCatalog={newDebateCatalog}
        deleteEndings={deleteEndings}
        storyLocale={locale}
        storyCatalog={publicCatalog}
        initialFloor={null}
        initialMapView={null}
        starting
        serverChecks={startingChecks !== null && startingChecks.ok ? startingChecks.value ?? undefined : undefined}
      />
    );
  }

  // SSR reads the asker-scoped projection with the identity cookie (S05).
  // If no answer has been served, the typed run projection distinguishes a
  // real generating/failed run from an honestly nonexistent id.
  let initialDebate: DebateDetail | null = null;
  let initialAnswer: Answer | null = null;
  let initialPending = true;
  let initialError: string | null = null;
  // A components-only answer's floor (spec 2026-09-26 §14.4.4), read beside
  // the answer; null when there is none or it could not be read.
  let initialFloor: AnswerFloor | null = null;
  let initialMapView: DebateMapView | null = null;
  // The language the debate was argued in (spec 2026-09-26 §14.3); the page
  // offers to switch to it when it differs from the reader's.
  let questionLanguage: LocaleCode | null = null;
  // The answer's story, read beside the answer so the answer slab is drawn once, as the story; null when there is no
  // answer or the read failed: the browser then reads it, as before.
  let initialStory: AnswerStory | null = null;

  // The gates' checks (session, age, legal), read beside the debate so the browser does not ask them again in a row.
  let sessionChecks: Readonly<{ legalClear: boolean }> | null = null;

  if (token !== null) {
    // The story needs the answer's own id, so it is read as soon as the answer is in, while the session checks run.
    const debateWithStory = async () => {
      const result = await getDebateServer(id, token, undefined, userAgent, clientIp, composeCatalog);
      if (!result.ok) return { result, story: null };
      const story = await settled(() => readStoryForFirstLook(
        createServerContractClient(fetch, token, userAgent, clientIp), result.answer.answer_id, result.answer.answer_version
      ));
      return { result, story: story.ok ? story.value : null };
    };
    const [{ result, story }, checks] = await Promise.all([
      debateWithStory(),
      settled(() => readSessionChecks(createServerContractClient(fetch, token, userAgent, clientIp), locale))
    ]);
    // The session ended (the cookie is still there): the server knows it, so the browser goes to sign in at once,
    // without the gate's waiting line and its "Taking you to log in…" card first.
    if (!result.ok && result.kind === "pending" && result.message === "SESSION_REQUIRED") redirect(signInHrefFor(`/debate/${id}`));
    sessionChecks = checks.ok ? checks.value : null;
    initialStory = story;
    const questionTag = questionLanguageTagOf(result);
    questionLanguage = questionTag === null ? null : questionLocale(questionTag, locale);
    if (result.ok) {
      initialDebate = result.debate;
      initialAnswer = result.answer;
      initialFloor = result.floor;
      initialMapView = result.mapView ?? null;
      initialPending = false;
    } else if (result.kind === "loading") {
      initialDebate = debateDetailFromRunProjection(result.run, composeCatalog, locale);
      initialPending = true;
    } else if (result.kind === "failed") {
      initialDebate = debateDetailFromRunProjection(result.run, composeCatalog, locale);
      initialError = runFailureMessage(result.reason, debateChromeCatalog);
      initialPending = false;
    } else if (result.kind === "not_found") {
      // S01-R39: a deleted debate's notice is taken by this segment's not-found page, from the browser.
      notFound();
    }
  }
  // The verdict story strip speaks the question's language (spec 2026-09-26
  // §14.3): its fixed words come from that locale's `public` catalogue. With no
  // language learned (no read, or none recorded) it keeps the reader's; `und`
  // and unknown tags already name the reader's locale.
  const storyLocale = questionLanguage ?? locale;
  const storyCatalog = storyLocale === locale ? publicCatalog : await loadNamespace(storyLocale, "public");
  const offered = languageOfferLocale(questionLanguage, locale);

  return (
    <DebatePageWithCountryHint
      countryHint={countryHint}
      nonce={headerStore.get(NONCE_REQUEST_HEADER) ?? undefined}
      offered={offered === null ? null : offered.code as LocaleCode}
      id={id}
      initialDebate={initialDebate}
      initialAnswer={initialAnswer}
      initialError={initialError}
      initialPending={initialPending}
      timeCatalog={timeCatalog}
      debateChromeCatalog={debateChromeCatalog}
      debateDrawersCatalog={debateDrawersCatalog}
      miscCatalog={miscCatalog}
      publicCatalog={publicCatalog}
      composeCatalog={composeCatalog}
      homeCatalog={homeCatalog}
      newDebateCatalog={newDebateCatalog}
      deleteEndings={deleteEndings}
      questionLocale={questionLanguage}
      storyLocale={storyLocale}
      storyCatalog={storyCatalog}
      initialFloor={initialFloor}
      initialMapView={initialMapView}
      initialStory={initialStory}
      serverChecks={sessionChecks ?? undefined}
    />
  );
}
