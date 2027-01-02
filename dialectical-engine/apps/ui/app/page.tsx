import Link from "next/link";
import { AiNotice } from "@/components/AiNotice";
import { cookies, headers } from "next/headers";
import { AgeConfirmationFlow } from "@/components/AgeConfirmationFlow";
import { createServerContractClient, HOME_PAGE_SIZE, listDebatesPageServer, readSessionCookie, readTrustedClientIp } from "@/lib/serverApi";
import { LibraryComposer } from "@/components/LibraryComposerLazy";
import { readCrisisCountryHint } from "@/lib/crisisLines";
import { LegalAcceptGate } from "@/components/billing/LegalAcceptGate";
import { DebatesBuffer, PublicDebatesBuffer } from "@/components/DebatesBuffer";
import { LibraryLists } from "@/components/LibraryLists";
import { DebateLanguages } from "@/components/DebateLanguages";
import { RemovalNoticeTake } from "@/components/CheckRemovalNotice";
import { OwnHomeCount, OwnHomeList, OwnHomeSession } from "@/components/OwnHomeLiveLazy";
import { SynthesisHoldRefresher } from "@/components/SynthesisHoldRefresher";
import { LandingPage } from "@/components/landing/LandingPage";
import type { LandingPlanCards } from "@/components/landing/LandingPricing";
import { topDebates } from "@/components/landing/cards";
import type { PricingPlan } from "@/components/billing/PricingCards";
import { SupportWidget } from "@/components/support/SupportWidget";
import { ContractHttpError } from "@debateai/contract";
import type { BillingPlansPlace, ContractClient } from "@debateai/contract";
import type { DebateSummary } from "@/lib/types";
import { catalogLocale, isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import {
  DEBATE_LANGUAGES_COOKIE, debateLanguageName, parseDebateLanguageTakenOff, parseDebateLanguages, readerDebateLanguages
} from "@/lib/i18n/debateLanguages";
import { loadNamespace } from "@/lib/i18n/server";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { isBillingPlanId } from "@/lib/billing/plans";
import { dailyLimitMessageCatalog, legalGateMessageCatalog } from "@/lib/v3/requestFailure";
import { composerRoomCatalog } from "@/lib/billing/roomCatalog";
import { formatMoney, placeClosedForPayment, pricedTax, type PricedTax } from "@/lib/billing/format";
import { availablePaymentMarks, netopiaLogoAddress } from "@/lib/billing/paymentMarks";
import type { SiteFooterBilling } from "@/lib/billing/footerBilling";
import { signInHref } from "@/lib/returnPath";
import { DIG_FAILURE_KEYS } from "@/lib/v4/failedRun";
import { homeCardsOf, homeIndexMark, homeSessionMark, type HomeDrawing } from "@/lib/v4/homeList";
import { I } from "@/components/ui/kit";

const WarnIcon = I.warn;
const GlobeIcon = I.globe;

/** The words the library's cards share with the V4 pages (v4 catalogue), handed to the lists. */
// "v4.failure.oneCompanyAtPickup": a debate stopped at its first pickup because only one company's AIs could be reached says so on its card
// (lib/v4/failedRun.ts). DIG_FAILURE_KEYS: a dig on someone else's public page that did not start or finish says why, about the dig.
const LIST_CARD_KEYS: ReadonlySet<string> = new Set(["v4.phone.openMap", "v4.publicMark.seePage", "v4.wait.leave", "v4.failure.oneCompanyAtPickup",
  ...DIG_FAILURE_KEYS, "v4.panel.confidence"]);

export const dynamic = "force-dynamic";

type LandingPlans = Readonly<{
  lowestPaidPrice: string | null; tax: PricedTax; footer: SiteFooterBilling; testModeNote: string | null;
  cards: LandingPlanCards | null;
}>;

/** The place a visitor chose in the landing's place form (the pricing page's own form, sent back to the landing). */
type PlaceParams = Readonly<{ country?: string | string[] }>;

/** One value of a search parameter, or nothing: a repeated or empty one is no choice (as on the pricing page). */
function single(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/** As on the pricing page: an answer without a place (only a hand-made one) is priced nowhere, so it shows no price. */
const NO_PLACE: BillingPlansPlace = Object.freeze({ country: null, status: "TAX_UNAVAILABLE" });

function pickMessages(catalog: MessageCatalog, keep: (key: string) => boolean): MessageCatalog {
  return Object.freeze(Object.fromEntries(Object.entries(catalog).filter(([key]) => keep(key))));
}

/**
 * The landing's one plans read: the lowest paid price for the price line (the total with the connection country's tax
 * in it, Terms §12; in the US and Canada our price before tax, the tax added at checkout; with no priced place, no
 * price at all), and whether billing is on for the footer. Only the route's
 * 404 means off (local mode, or hosted before the switch), exactly as billingIsOn() decides. The same answer says
 * whether card payments run on NETOPIA's sandbox: then the price line carries the test-mode note, which goes away by
 * itself once the server is switched to live payments. The same answer also fills the landing's plans, for the
 * connection's country or, once the visitor chose one in the plans' place form, for that place (`params`).
 * The plans show our price and the tax apart; the sentence names only the total, so it reads plainly in every language.
 */
async function landingPlans(locale: string, headerStore: Headers, params: PlaceParams = {}): Promise<LandingPlans> {
  const footer = (billingOn: boolean): SiteFooterBilling =>
    Object.freeze({ billingOn, marks: availablePaymentMarks(), netopiaLogo: netopiaLogoAddress() });
  const country = single(params.country);
  try {
    const client = createServerContractClient(
      fetch, undefined, headerStore.get("user-agent") ?? undefined, readTrustedClientIp(headerStore)
    );
    const answer = await (country !== undefined ? client.getBillingPlans({ country }) : client.getBillingPlans());
    const paid = answer.plans.filter((plan) => plan.plan_id !== "FREE");
    // `!= null`: an answer without the fields (only a hand-made one: the contract client requires them) is UNPRICED. A
    // place closed for payment is given no price either: the plans say it is closed instead. Where the tax is added at
    // checkout (the US and Canada) the line names our price before tax and says so.
    const told = pricedTax(answer);
    const tax = !placeClosedForPayment(answer.purchase)
      && (told === "AT_PAYMENT" || paid.every((plan) => plan.total_price != null)) ? told : "UNPRICED";
    const lowest = tax === "UNPRICED" ? undefined : paid
      // Spec 2026-10-05 §2.16.1: in the currency the visitor's connection pays in.
      .flatMap((plan) => (tax === "AT_PAYMENT" ? plan.net_prices[answer.currency] : plan.total_price) ?? [])
      .sort((left, right) => Number(left) - Number(right))[0];
    const billingCatalog = await loadNamespace(locale, "billing");
    const testModeNote = answer.environment === "sandbox" ? t(billingCatalog, "billing.testMode.notice") : null;
    const place = answer.place ?? NO_PLACE;
    return Object.freeze({
      lowestPaidPrice: lowest === undefined ? null : formatMoney(locale, lowest, answer.currency),
      tax: paid.length === 0 ? "UNPRICED" : tax, footer: footer(true), testModeNote,
      cards: Object.freeze({
        catalog: billingCatalog, locale, currency: answer.currency, place,
        tax: answer.place == null ? null : answer.tax ?? null,
        plans: answer.plans.filter((plan): plan is PricingPlan => isBillingPlanId(plan.plan_id)),
        purchase: answer.purchase
      })
    });
  } catch (failure) {
    return Object.freeze({
      lowestPaidPrice: null, tax: "UNPRICED",
      footer: footer(!(failure instanceof ContractHttpError && failure.status === 404)), testModeNote: null, cards: null
    });
  }
}

/**
 * The landing's closing list: the five public debates readers upvoted most, from the public list the library's second
 * tab reads, read the same way and without a session (cards.ts topDebates ranks it). A failed read shows no list.
 */
async function landingTop(headerStore: Headers): Promise<ReturnType<typeof topDebates>> {
  try {
    const client = createServerContractClient(
      fetch, undefined, headerStore.get("user-agent") ?? undefined, readTrustedClientIp(headerStore)
    );
    return topDebates((await client.readPublicDebates(50, 0)).items);
  } catch {
    return [];
  }
}

/**
 * The landing's words: home and chrome, the map's own words (v4) its hero shows and the question asked twice borrows
 * ("How sure:", a point's two basis lines) and its closing list's totals lines say, and the plans section's and that question's
 * own (billing).
 */
const LANDING_KEYS: readonly string[] = [
  "v4.trust.", "v4.map.col", "v4.map.openKind.", "v4.map.starHint", "v4.map.legendStar", "v4.ground.open", "v4.paths.",
  "v4.public.side.", "v4.digLive.step.CHECKING", "v4.state.READY", "v4.panel.confidence", "v4.web.ownKnowledge", "v4.web.sureBasis", "v4.totals.",
  "billing.pricing.", "billing.twice."
];
const landingCatalog = (catalog: MessageCatalog, ...more: MessageCatalog[]): MessageCatalog => Object.freeze({
  ...Object.assign({}, ...more.map((words) => pickMessages(words, (key) => LANDING_KEYS.some((prefix) => key.startsWith(prefix))))),
  ...catalog
});

export default async function HomePage({
  searchParams = Promise.resolve({})
}: {
  searchParams?: Promise<{ tab?: string } & PlaceParams>;
}) {
  // UI-01 (S05): the V3 answer index is asker-scoped; without a server session
  // cookie the list honestly stays empty with a sign-in hint — never an
  // anonymous global listing.
  const cookieStore = await cookies();
  const token = readSessionCookie(cookieStore);
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const [homeCatalog, timeCatalog, chromeCatalog, publicCatalog] = await Promise.all([
    loadNamespace(locale, "home"),
    loadNamespace(locale, "time"),
    loadNamespace(locale, "chrome"),
    loadNamespace(locale, "public")
  ]);
  const catalog = Object.freeze({ ...homeCatalog, ...chromeCatalog });
  // Signed out: the landing alone. The design draws no help widget there (95-help-widget.js: only over the product's pages).
  if (token === null) {
    const [plans, top, v4Catalog, billingCatalog] = await Promise.all([
      landingPlans(locale, await headers(), await searchParams), landingTop(await headers()),
      loadNamespace(locale, "v4"), loadNamespace(locale, "billing")
    ]);
    return <LandingPage
      catalog={landingCatalog(catalog, v4Catalog, billingCatalog)} locale={locale} lowestPaidPrice={plans.lowestPaidPrice} tax={plans.tax}
      footerBilling={plans.footer} testModeNote={plans.testModeNote} plans={plans.cards} top={top}
    />;
  }
  // The public debates are the tab a page with no `?tab=` opens on, for everyone; "Your debates" is one press away.
  const requestedTab = (await searchParams).tab;
  const tab: "yours" | "public" = requestedTab === "yours" ? "yours" : "public";
  const userAgent = (await headers()).get("user-agent") ?? undefined;
  const clientIp = readTrustedClientIp(await headers());
  // Crisis check (V, 2026-09-30): the edge's country, so help numbers show that country first.
  const crisisCountryHint = readCrisisCountryHint(await headers());
  // Task M8 (spec 2026-09-26 §14.4.7): the composer says today's limit for new
  // debates in the words /new uses, so it reads that catalogue too — only the
  // two values that message prints, as the composer's props ship to the browser.
  const newDebateCatalog = dailyLimitMessageCatalog(await loadNamespace(locale, "newDebate"));
  const roomCatalog = composerRoomCatalog(await loadNamespace(locale, "newDebate"),await loadNamespace(locale,"billing"));
  // The page's first reads go side by side, none waiting for another: the tab's list, the session's own list (which also
  // confirms the session) and the age check. Each tab reads its own list only. On the public tab the person's list is
  // asked for one row, since there it only confirms the session.
  // The Debates library's languages (V's design of 11 Dec 2026): the public tab lists the debates in the reader's site language and
  // in the languages they added (their own cookie), by the language saved with each debate. Each language has its own debates.
  // V, 30 Dec 2026: the reader's own language is on at first and can be taken off like any other, so the list may be asked for
  // other languages alone, or for none. With none on, the list is still read once, in the reader's own language, for the chips'
  // counts: its rows are shown only to a session that could not be confirmed, which has no chips to put a language back with.
  const ownLanguage = catalogLocale(locale);
  const languagesCookie = cookieStore.get(DEBATE_LANGUAGES_COOKIE)?.value;
  const ownLanguageOn = parseDebateLanguageTakenOff(languagesCookie) !== ownLanguage;
  const addedLanguages = parseDebateLanguages(languagesCookie).filter((code) => code !== ownLanguage);
  const chosenLanguages = readerDebateLanguages(ownLanguage, addedLanguages, ownLanguageOn);
  const settled = async <T,>(read: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> => {
    try {
      return { ok: true, value: await read() };
    } catch {
      return { ok: false };
    }
  };
  const [publishedRead, ownRead, ageRead] = await Promise.all([
    tab === "public"
      ? settled(() => createServerContractClient(fetch, undefined, userAgent, clientIp).readPublicDebates(50, 0, chosenLanguages.length > 0 ? chosenLanguages : [ownLanguage])) : null,
    settled(() => tab === "yours"
      ? listDebatesPageServer(token, undefined, userAgent, clientIp)
      : listDebatesPageServer(token, undefined, userAgent, clientIp, 1)),
    // Age gate: a signed-in account created before sign-up asked about age answers its
    // one-time check here, before anything else. A failed read falls through to the home page.
    settled(() => createServerContractClient(fetch, token, userAgent, clientIp).readAgeConfirmation())
  ]);
  const sessionConfirmed = ownRead.ok;
  // No language on: a signed-in reader, who has the chips, sees no debates until they choose one.
  const noLanguageOn = chosenLanguages.length === 0 && sessionConfirmed;
  const languages = chosenLanguages.length > 0 || noLanguageOn ? chosenLanguages : [ownLanguage];
  const publishedValue: Awaited<ReturnType<ContractClient["readPublicDebates"]>> =
    publishedRead !== null && publishedRead.ok ? publishedRead.value : { items: [], total: 0 };
  const published: typeof publishedValue = noLanguageOn ? { ...publishedValue, items: [], total: 0 } : publishedValue;
  const publishedError = publishedRead !== null && !publishedRead.ok ? t(catalog, "home.publishedUnavailable") : null;
  const error = sessionConfirmed ? null : t(catalog, "home.sessionUnconfirmed");
  // Laid out as "My questions" is: digs under their question's card, a dig on someone else's public page a card of its own.
  // The digs of a private copy have no card here (the copy is listed in My questions): a page of only those reads on to the next one, and a
  // person whose rows are only those is not told they have no questions.
  const own = !ownRead.ok || tab !== "yours" ? null
    : await homeCardsOf(ownRead.value, (offset) => listDebatesPageServer(token, undefined, userAgent, clientIp, HOME_PAGE_SIZE, offset),
      await loadNamespace(locale, "v4"));
  const debates: DebateSummary[] = own === null ? [] : own.cards;
  const onlyCopyDigs = own?.onlyCopyDigs === true;
  if (sessionConfirmed && ageRead.ok && ageRead.value.status === "required") {
    const authCatalog = await loadNamespace(locale, "auth");
    return <AgeConfirmationFlow catalog={authCatalog} />;
  }
  // Upvotes (design of 26 Nov 2026, section 7.4): which rows of this page the account upvoted, asked once for the page of
  // rows, with the session; the list itself stays anonymous above. A row without a count comes from an API without the
  // vote routes, so nothing is asked about it. A failed read leaves every box unpressed.
  const refs = tab === "public" && sessionConfirmed
    ? published.items.filter((debate) => debate.vote_count !== undefined).map((debate) => debate.public_ref)
    : [];
  // Paid plans L4 (spec 2026-09-29 §2.3.2, R3-2): sign-in lands here, so the blocking accept
  // screen covers this page too — read only once the age check above is not owed. Ruling Q-10:
  // a failed read counts as nothing owed, and the page renders exactly as it did before.
  // The legal status and the votes are asked side by side.
  const [legalRead, votedRead] = await Promise.all([
    sessionConfirmed ? settled(() => createServerContractClient(fetch, token, userAgent, clientIp).getLegalStatus(locale)) : null,
    refs.length > 0 ? settled(() => createServerContractClient(fetch, token, userAgent, clientIp).readOwnPublicVotes(refs)) : null
  ]);
  const legalGateCatalog = legalRead !== null && legalRead.ok && legalRead.value.must_accept.length > 0
    ? legalGateMessageCatalog(await loadNamespace(locale, "newDebate")) : null;
  const voted: ReadonlySet<string> = new Set(votedRead !== null && votedRead.ok ? votedRead.value.voted : []);

  // V's ruling of 2026-09-20: the chip counts what is on screen. It used to
  // show the account-wide or corpus-wide aggregate, so a reader saw "41 TOTAL"
  // standing over four rows and "37 TOTAL" over three. fd82d84e had already
  // derived it from the rendered rows; the 690ebe14 merge kept that slice's
  // test and dropped the change.
  const count = tab === "yours" ? debates.length : published.items.length;

  // The redesign (build/app/screens/20-lists-report.js, Library, LibraryPublic, LibraryEmpty; 28 Nov 2026): what the page asks
  // on one side, the box that takes the question on the other, then the two tabs and the list as living cards. The few words
  // the cards share with the V4 pages ("Open the map", "See its page", "You can leave this page. It keeps going.") are read
  // from that catalogue, so they are the same words everywhere.
  // The public rows' "How sure" sentence is the page's own: its label and the v4.sure.* sentences. So is a row's totals line: the
  // v4.totals.* words the debate page says it in. A dig under a card says its pick and state as "My questions" does (v4.maps.dig*,
  // v4.state.*).
  // The languages' words, the names of the languages on the page's rows, and what an empty list says (the languages it looked in).
  const languageWords = pickMessages(catalog, (key) => key.startsWith("home.languages."));
  const unknownLanguage = t(catalog, "home.languages.unknown");
  const languageNames: Readonly<Record<string, string>> = Object.fromEntries([...new Set(published.items.flatMap((debate) =>
    debate.language === undefined ? [] : [debate.language]))].map((code) => [code, debateLanguageName(code, unknownLanguage)]));
  const languagesEmpty = noLanguageOn ? t(catalog, "home.languages.none") : t(catalog, "home.languages.empty", {
    languages: new Intl.ListFormat(locale, { type: "disjunction" }).format(languages.map((code) => debateLanguageName(code, unknownLanguage)))
  });
  const v4Catalog = await loadNamespace(locale, "v4");
  const cardWords = pickMessages(v4Catalog, (key) => LIST_CARD_KEYS.has(key) || key.startsWith("v4.sure.")
    || key.startsWith("v4.totals.") || key.startsWith("v4.maps.dig") || key.startsWith("v4.state.") || key.startsWith("v4.listPublish."));

  const home = (
    <div className="main lb-page">
      <div className="lb-top">
        <div className="pageHead">
          <h1 className="h-page">{t(catalog, "home.title")}</h1>
          <p className="lead">{t(catalog, "home.lede")}</p>
        </div>
        <div className="lb-ask">
          {error ? (
            <div className="note bad lb-err">
              <WarnIcon />
              <div>
                <p className="t2">{error}</p>
                <div className="row g8" style={{ marginTop: 10 }}>
                  <Link className="btn sm" href="/login">{t(catalog, token === null ? "home.logIn" : "home.signInAgain")}</Link>
                  {token === null ? (
                    <Link className="btn out sm" href="/sign-up">{t(catalog, "home.createAccount")}</Link>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
          {/* The composer is the workspace and renders only for a confirmed session; an unconfirmed one gets the notice
              above instead. It is the region named "Start a debate" (the support widget finds it). */}
          {sessionConfirmed ? (
            <LibraryComposer catalog={catalog} newDebateCatalog={newDebateCatalog} roomCatalog={roomCatalog} locale={locale} crisisCountryHint={crisisCountryHint} />
          ) : null}
          <AiNotice catalog={catalog} />
        </div>
      </div>

      {/* The tabs, the count and the list: a press on a tab answers at once, with the cards' outline until the list is there. */}
      <LibraryLists tab={tab} label={t(catalog, "chrome.debateLibrary")} yoursLabel={t(catalog, "home.yourDebates")}
        publicLabel={t(catalog, "home.publicDebates")}
        count={tab === "yours" ? <OwnHomeCount>{t(catalog, "home.totalCount", { count })}</OwnHomeCount> : t(catalog, "home.totalCount", { count })}
        loadingLabel={t(v4Catalog, "v4.common.loading")}
        tools={tab === "public" && sessionConfirmed
          ? <DebateLanguages own={ownLanguage} ownOn={ownLanguageOn} added={addedLanguages} counts={published.languages ?? []} catalog={languageWords} locale={locale} />
          : null}>
        {tab === "yours" ? (
          sessionConfirmed ? (
            <OwnHomeList mark={ownRead.ok && ownRead.value.index !== undefined ? homeIndexMark(ownRead.value.index) : null}
              signedOutText={t(catalog, "home.signInHint")} loadingText={t(v4Catalog, "v4.common.loading")} rows={debates.length}>
              {/* A finished answer's last check may end only because its time ran out, which no other sign tells. */}
              <SynthesisHoldRefresher active={debates.some((debate) => debate.synthesis_check === "CHECKING")} />
              <DebatesBuffer debates={debates} catalog={catalog} timeCatalog={timeCatalog} locale={locale} cardWords={cardWords}
                checkingLabel={t(publicCatalog, "public.publication.checkingDebate")}
                {...(onlyCopyDigs ? { emptyText: t(v4Catalog, "v4.home.onlyCopyDigs") } : {})} />
            </OwnHomeList>
          ) : (
            <p className="t2">{t(catalog, "home.signInHint")}</p>
          )
        ) : (
          <>
            {publishedError ? <div className="note bad lb-err"><WarnIcon /><div><p className="t2">{publishedError}</p></div></div> : null}
            <PublicDebatesBuffer debates={published.items} catalog={catalog} timeCatalog={timeCatalog} locale={locale}
              cardWords={cardWords} votes={{ signedIn: sessionConfirmed, voted, signInHref: signInHref("/?tab=public") }}
              languageNames={languageNames} emptyText={publishedError === null ? languagesEmpty : undefined} />
            <div className="note tell lb-under">
              <GlobeIcon />
              <div><p className="t2">{t(catalog, "home.publicIndexingNotice")}</p></div>
            </div>
          </>
        )}
      </LibraryLists>
      {/* S01-R39: the notice is taken from the browser, which sends the CSRF pair a signed-in POST needs. It is taken on either tab:
          a signed-in person lands on the public debates, and a notice about their own debate must not wait for the other tab. */}
      {sessionConfirmed
        ? <RemovalNoticeTake catalog={catalog} locale={locale} countryHint={crisisCountryHint} /> : null}
      <SupportWidget />
    </div>
  );
  // While documents are owed the accept screen shows first; the composer and the library only after acceptance.
  const page = legalGateCatalog === null ? home : <LegalAcceptGate catalog={legalGateCatalog}>{home}</LegalAcceptGate>;
  const drawing: HomeDrawing = {
    name: crypto.randomUUID(), session: homeSessionMark(cookieStore.get("__Host-debateai-csrf")?.value ?? null), confirmed: sessionConfirmed
  };
  return <OwnHomeSession drawing={drawing} loadingText={t(v4Catalog, "v4.common.loading")}>{page}</OwnHomeSession>;
}
