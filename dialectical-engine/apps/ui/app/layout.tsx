import { AuthCatalogProvider } from '@/components/AuthCatalogProvider';
import type { Metadata } from "next";
import { headers } from "next/headers";
import { Fira_Sans, Piazzolla } from "next/font/google";
import { AppShell } from "@/components/AppShell";
import { SiteFooter } from "@/components/SiteFooter";
import { TopBar } from "@/components/TopBar";
import { ModeKept } from "@/components/ModeKept";
import { NewVersionNote } from "@/components/NewVersionNote";
import { NewPasskeyNotice } from "@/components/NewPasskeyNotice";
import { SignInAgainHost } from "@/components/SignInAgainHost";
import { StaySignedIn } from "@/components/StaySignedIn";
import { CodesCardLater } from "@/components/auth/CodesCardLater";
import { PasskeyFirstSignIn } from "@/components/auth/PasskeyFirstSignIn";
import { CookieConsent } from "@/components/consent/CookieConsent";
import { LegalDocumentsProvider } from "@/components/consent/LegalDocumentsProvider";
import { SupportConversationGuard } from "@/components/support/SupportConversationGuard";
import { SupportOfferedFirst } from "@/components/support/SupportOfferedFirst";
import { ConsentCatalogProvider } from "@/components/consent/useConsentCatalog";
import { cookies } from "next/headers";
import { lineFooterBilling } from "@/lib/billing/footerBilling";
import { createServerContractClient, readSessionCookie, readTrustedClientIp, sessionCookieValue } from "@/lib/serverApi";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { getLocale, isLocale, LOCALE_COOKIE, type LocaleCode } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";
import { inventoryCopy } from "@/lib/legal/pages";
import { loadLegalDocument } from "@/lib/legal/server";
import { summarizeLegalDocument } from "@/lib/legal/summary";
import { publicTurnstileConfig } from "@/lib/turnstile";
import { NONCE_REQUEST_HEADER } from "../content-security-policy.mjs";
import "./design/tokens.css";
import "./design/app.css";
import "./design/base.css";
import "./design/shell.css";
/* each group of screens' own classes, copied from its design module (build/app/screens/*.js) */
import "./design/screens/10-ask.css";
import "./design/screens/12-map.css";
import "./design/screens/15-classic.css";
import "./design/screens/18-public-help.css";
import "./design/screens/20-lists-report.css";
import "./design/screens/22-report.css";
import "./design/screens/25-gates.css";
import "./design/screens/30-auth.css";
import "./design/screens/40-settings.css";
import "./design/screens/45-plans.css";
import "./design/screens/50-legal.css";
import "./design/screens/52-contact.css";
import "./design/screens/53-about.css";
import "./design/screens/60-staff.css";
import "./design/screens/70-consent.css";
import "./design/screens/95-help-widget.css";
import "./design/screens/96-run-dock.css";
import { LiveCards } from "@/components/ui/live";
import { DocumentTitle } from "@/components/DocumentTitle";
import { FocusGuard } from "@/components/FocusGuard";
import { SkipLink } from "@/components/SkipLink";
import { V4AskPlaceNoted } from "@/components/v4/V4AskPlace";
import { V4RunDock } from "@/components/v4/V4RunDock";

/*
 * The redesign's two faces (build/app/app.css): Piazzolla for what is said (page titles, questions, answers) and Fira Sans
 * for the interface. app/design/tokens.css names them --f-head and --f-ui, with the Noto faces after them for the scripts
 * these two do not cover.
 *
 * Neither is fetched ahead of the page (preload: false; phone loading, 6 Dec 2026). Fetched ahead, the ten files (294 kB,
 * Latin and Latin Extended) went out with the page's style sheets and at the same rank, so on a phone connection the
 * first paint waited for them: 1.5 to 2.0 s to the first paint, against 0.8 to 1.1 s without. Now the page paints at
 * once in the device's own face, sized to match (next/font's adjusted fallback, so nothing moves), and each face swaps in
 * when its file arrives; only the files a page uses are fetched (five for an English page), Latin Extended at the same
 * moment as Latin, so Romanian's ă, ș and ț arrive with the letters around them. A browser keeps the files for a year
 * (next.config.mjs), so this is a first visit's half second.
 */
const display = Piazzolla({
  subsets: ["latin", "latin-ext"],
  axes: ["opsz"],
  style: ["normal"],
  variable: "--font-piazzolla",
  preload: false,
  display: "swap"
});

const sans = Fira_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600", "700"],
  style: ["normal"],
  variable: "--font-fira",
  preload: false,
  display: "swap"
});

/** The readable cookie the API sets beside the HttpOnly session cookie, of the same form (lib/contractClient.ts). */
const CSRF_COOKIE = "__Host-debateai-csrf";

/**
 * What the server sees of the session: a session cookie of the right shape, or none. The top bar draws the signed-in or
 * the signed-out bar from it on the first paint (no empty bar that fills in), and its own read confirms it.
 *
 * Both cookies count. Without the readable one the browser's own reads take the session as over (holdsNoSession), and the
 * website removes it when the API says the session has ended (forgetEndedSession), while the HttpOnly one stays. So after
 * a session's end only the page that learns of it is drawn signed in and then corrected; every page after it is drawn
 * signed out from its first paint (with the session cookie alone each of them painted the signed-in bar first).
 */
async function requestSession(): Promise<"IN" | "OUT"> {
  const store = await cookies();
  return readSessionCookie(store) === null || sessionCookieValue(store.get(CSRF_COOKIE)?.value) === null ? "OUT" : "IN";
}

/** How long the page waits for the answer below before it is sent without one. */
const SUPPORT_ANSWER_WAIT_MS = 500;

/**
 * Whether support is offered at the visitor's address, read once per page for what waits for it: the Help button, the
 * footer's Help link, the help page and the contact page's card. Read here, they are in the server's page and in the first
 * paint; read by the browser after the page was shown (components/support/availability.ts), each came in late and moved
 * the page. The same read the browser made, for the same address, in its place: one GET /v1/geo/availability a page
 * load, which is what that route's limit is sized for. It never fails or holds the page: with no answer in time
 * (null) the browser asks, as before.
 */
async function supportOfferedFirst(): Promise<boolean | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const requestHeaders = await headers();
    const read = createServerContractClient(
      fetch, undefined, requestHeaders.get("user-agent") ?? undefined, readTrustedClientIp(requestHeaders)
    ).getGeoAvailability().then((availability) => availability.service, () => null);
    const late = new Promise<null>((done) => { timer = setTimeout(() => done(null), SUPPORT_ANSWER_WAIT_MS); });
    return await Promise.race([read, late]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * UX review finding 24 (design C at the foot of every page): the words the bar for a running debate uses, picked from the v4
 * catalogue (its own "dock" group, the state words, the path steps and the few lines it shares with the debate's page), so the
 * layout does not send the whole catalogue to every page. Only for a signed-in page: the bar is a person's own debate.
 */
const DOCK_KEYS = /^v4\.(?:dock\.|state\.|paths\.step\.|paths\.(?:writingAnswer|writingEndGame|checkingEndGame)$|paths\.carryOn\.ANSWER$|oneCompany\.checking\.|wait\.longer$|ready\.answer$)/u;
async function runDockWords(locale: LocaleCode): Promise<Readonly<Record<string, string>>> {
  const v4 = await loadNamespace(locale, "v4");
  return Object.freeze(Object.fromEntries(Object.entries(v4).filter(([key]) => DOCK_KEYS.test(key))));
}

/**
 * The v4 words of the dialog that asks for an ended sign-in again, which any page may show: picked, so no page gets a whole catalogue for
 * them. Those of the sign-in form in it are in the auth catalogue every page has.
 */
const SIGN_IN_AGAIN_KEYS = /^v4\.(?:signInAgain\.|digCheck\.signIn$|makePublic\.cancel$|dig\.close$|header\.menu\.signOut$|common\.newTab$)/u;

async function requestLocale(): Promise<LocaleCode> {
  const cookieLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  return isLocale(cookieLocale) ? cookieLocale : "en";
}

// V ruling (FIX-VRULINGS 2): the description follows the reader's locale; the
// title stays the brand. Pages exporting their own metadata still override it.
export async function generateMetadata(): Promise<Metadata> {
  const chrome = await loadNamespace(await requestLocale(), "chrome");
  return {
    title: "DebateFirst",
    description: t(chrome, "chrome.metaDescription")
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await requestLocale();
  const session = await requestSession();
  const localeDefinition = getLocale(locale);
  // Started first, so the one-line footer's plans read (at most one a minute) runs beside the catalogue loads.
  const lineBilling = lineFooterBilling();
  const supportFirst = supportOfferedFirst();
  const v4Words = loadNamespace(locale, "v4");
  const dockWords = session === "IN" ? runDockWords(locale) : null;
  const [chrome, debateViews, support, home, consentNamespace, legalNamespace, privacy, terms, auth] = await Promise.all([
    loadNamespace(locale, "chrome"),
    loadNamespace(locale, "debateViews"),
    loadNamespace(locale, "support"),
    loadNamespace(locale, "home"),
    // Served with the render so every consent surface paints in the reader's locale
    // on its first render, with no client chunk load and no English in between.
    loadNamespace(locale, "consent"),
    // The storage card's eight rows read the legal catalogue's inventory strings (D-28).
    loadNamespace(locale, "legal"),
    // Only each document's summary reaches the page (its edition and headings); the text is fetched when a person
    // opens it (components/consent/useLegalDocument.ts).
    loadLegalDocument(locale, "privacy").then(summarizeLegalDocument),
    loadLegalDocument(locale, "terms").then(summarizeLegalDocument),
    loadNamespace(locale, "auth")
  ]);
  // "Loading…" (v4.common.loading), which the legal document dialog and the waiting cards say, is in chrome itself.
  const sharedCatalog = Object.freeze({ ...chrome, ...debateViews, ...support, ...home });
  const signInAgainWords = Object.freeze(Object.fromEntries(Object.entries(await v4Words).filter(([key]) => SIGN_IN_AGAIN_KEYS.test(key))));
  const consent = Object.freeze({ ...consentNamespace, ...inventoryCopy(legalNamespace) });

  // F-08: the per-request nonce the middleware stamped on the request. Reading
  // headers() also makes every route dynamic, so no prerendered HTML can ever
  // carry a stale nonce.
  const nonce = (await headers()).get(NONCE_REQUEST_HEADER) ?? undefined;
  // The key is public; the nonce stays out of the page's data (the dialog reads it where the browser keeps it).
  const { siteKey: botCheckSiteKey } = publicTurnstileConfig(process.env.TURNSTILE_SITE_KEY, nonce, process.env.NODE_ENV === "production");
  return (
    <html
      lang={locale}
      dir={localeDefinition.dir}
      className={`${display.variable} ${sans.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script
          nonce={nonce}
          id="dialectical-document-bootstrap"
          // Browsers blank a nonce attribute once parsed (CSP hiding), so hydration would see
          // nonce="" against the server value; the attribute is still enforced.
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html:
              "try{var m=localStorage.getItem('debateai.mode');" +
              "if(m==='chamber'||m==='terracotta')document.documentElement.dataset.mode=m;}catch(e){}" +
              // A first visit: the cookie notice is on its way, and what it lifts (the one-line footer, the Help button) is
              // not drawn until it stands (app/design/base.css). CookieConsent takes the mark off. Where the page's
              // scripts never run, a timer does, 3 seconds after everything has loaded: on a slow phone the notice itself
              // takes longer than 3 seconds from the start, and the Help button, shown by then, jumped up as it came.
              "try{if(localStorage.getItem('debateai.consent')===null){var d=document.documentElement;" +
              "d.dataset.noticeDue='';var u=function(){delete d.dataset.noticeDue};" +
              "addEventListener('load',function(){setTimeout(u,3000)});setTimeout(u,15000);}}catch(e){}"
          }}
        />
      </head>
      <body suppressHydrationWarning>
        {/* The chosen theme survives a redraw of the document in the browser (components/ModeKept.tsx). */}
        <ModeKept />
        <SupportOfferedFirst answer={await supportFirst}>
        <I18nProvider locale={locale} catalog={sharedCatalog}>
          <ConsentCatalogProvider catalog={consent}>
            <LegalDocumentsProvider locale={locale} privacy={privacy} terms={terms}>
              {/* The design's page root (kit.root): the two faint lights of the ground are drawn on it (app/design/app.css). */}
              <AppShell>
                {/* First in the Tab order: lets a keyboard or screen-reader user pass the bar, and on a page that draws its
                    own header, that header too (components/SkipLink.tsx). */}
                <SkipLink>{t(chrome, "chrome.skipToContent")}</SkipLink>
                {/* In the page's first piece of HTML, with no boundary around it: inside one (with nothing in its place) the
                    bar was sent after the page and moved in by a script, so a load could paint the page without the bar and
                    then push everything down by its height. Every route is rendered per request (the headers read below),
                    so the bar's read of the address needs no boundary. */}
                <TopBar sessionHint={session} pricing={(await lineBilling).billingOn} />
                {/* Side-by-side C13: an old open page learns a newer version is out; one quiet line, never a block. */}
                <NewVersionNote />
                {/* A passkey added to the account from another device after an emailed-code sign-in: read once on a
                    signed-in page, and drawn only when there is one (components/NewPasskeyNotice.tsx). */}
                <NewPasskeyNotice sessionHint={session} />
                {/* In the last days of a sign-in: when it ends, and one press that keeps the person signed in (components/StaySignedIn.tsx). */}
                <AuthCatalogProvider catalog={auth}><StaySignedIn catalog={signInAgainWords} /></AuthCatalogProvider>
                {/* The one main landmark for every page; pages render divs inside it. */}
                <main id="main-content" tabIndex={-1} className="appMain">
                  <AuthCatalogProvider catalog={auth}>{children}</AuthCatalogProvider>
                </main>
                <CookieConsent />
                <SiteFooter variant="line" billing={await lineBilling} />
                <SupportConversationGuard />
                {/* Finding 24: while the person's own debate runs, the bar at the foot of every page (components/v4/V4RunDock.tsx). */}
                {dockWords === null ? null : <V4RunDock catalog={await dockWords} locale={locale} />}
                {/* "Log in" opens the passkey sheet first where the browser can, with no sign-in page in between. */}
                <PasskeyFirstSignIn />
                {/* A request that meets an ended sign-in asks for it over the page, which stays as it is (components/SignInAgainHost.tsx). */}
                <AuthCatalogProvider catalog={auth}>
                  <SignInAgainHost catalog={signInAgainWords} botCheckSiteKey={botCheckSiteKey} />
                  {/* The "You have no recovery codes" card after a sign-in made there (components/auth/CodesCardLater.tsx). */}
                  <CodesCardLater />
                </AuthCatalogProvider>
                <DocumentTitle brand="DebateFirst" />
                {/* Keyboard audit, 12 Nov: a control switched off or removed under focus never drops focus to the page. */}
                <FocusGuard />
                {/* The question behind Back and Forward is still there after a reload in between (components/v4/V4AskPlace.tsx). */}
                <V4AskPlaceNoted />
                {/* Cards learn where the pointer is, so their threads meet there (build/app/gen.js liveJs). */}
                <LiveCards />
                {/* The one polite live region every page shares (see components/Toast.tsx). */}
                <div id="app-announcer" className="srOnly" role="status" aria-live="polite" />
              </AppShell>
            </LegalDocumentsProvider>
          </ConsentCatalogProvider>
        </I18nProvider>
        </SupportOfferedFirst>
      </body>
    </html>
  );
}
