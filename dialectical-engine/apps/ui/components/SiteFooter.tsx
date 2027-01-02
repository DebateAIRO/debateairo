"use client";

import type { LineFooterBilling, SiteFooterBilling } from "@/lib/billing/footerBilling";
import { netopiaLogoOnDark, type PaymentMarks } from "@/lib/billing/paymentMarks";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t } from "@/lib/i18n/translate";
import { ADR_URL, COMPANY } from "@/lib/legal/pages";
import { useSupportOffered } from "@/components/support/availability";
import { ReportProblemLink } from "@/components/BetaNotice";
import { Heart, RomanianFlag } from "@/components/ui/kit";

/**
 * Owner, 2 Dec 2026: cancelling a plan and withdrawing from the contract are not footer links; a buyer does both in
 * Settings, under Subscription (`SubscriptionControls`). The /cancel and /withdraw pages stay, linked from /legal.
 */
const BILLING_LEGAL_LINKS = [{ href: "/terms#legal-section-12", labelKey: "chrome.footer.delivery" }] as const;

/** DB-IP Lite's CC BY 4.0 licence asks for this credit link on the site (spec §1.5, §2.10); A14 keeps it billing-free. */
const DBIP_URL = "https://db-ip.com";

/** Where NETOPIA's hosted logo links, as NETOPIA's own logo component does. */
const NETOPIA_URL = "https://netopia-payments.com/";

/**
 * ANPC's pictogram for alternative dispute resolution (SAL), the consumer-protection link Romanian law asks a shop to show
 * (design 15a/15b/15c). The EU's ODR platform (SOL) closed on 20 July 2025, so it has no badge. The artwork and its words
 * are ANPC's own, in Romanian, so the alt text and the title stay Romanian in every locale, marked `lang="ro"`. The link
 * is `ADR_URL`, the route the Terms name.
 */
const ANPC_SAL_TITLE = "ANPC – Soluționarea alternativă a litigiilor";
const ANPC_SAL_ALT = `${ANPC_SAL_TITLE}. Detalii`;
const ANPC_SAL_SRC = "/consumer-protection/anpc-sal.png";

/**
 * Both footer shapes show it, billing on or off. The design sizes it per shape (app/design/app.css `.ph.anpc`,
 * app/design/shell.css `.anpcSm`): a 250 × 50 box in the full footer at every width, the size ANPC's order sets for the
 * home page; 22px high on the one line.
 */
function AnpcSalBadge({ size = "lg" }: { size?: "sm" | "lg" }) {
  // The design's placeholder box (.ph) holds ANPC's own pictogram: small in the one-line footer, full in the full one.
  return (
    <a className={size === "sm" ? "anpcSm" : "ph anpc anpcLg"} href={ADR_URL} target="_blank" rel="noopener noreferrer" title={ANPC_SAL_TITLE} lang="ro">
      {/* The footer is the last thing on a page: the picture is fetched when the footer comes near the screen, not ahead of
          the page's own text (without this the server asked every page to fetch it first, 35 kB before anything showed). */}
      <img src={ANPC_SAL_SRC} alt={ANPC_SAL_ALT} width={337} height={88} loading="lazy" decoding="async" />
    </a>
  );
}

const MADE_IN_HEART = "{heart}";
const MADE_IN_FLAG = "{flag}";
const MADE_IN_MARKS = /(\{heart\}|\{flag\})/;

/**
 * "Made with ♥ in Romania" plus the flag, in both footer shapes. The sentence is one catalogue value that says where the
 * heart and the flag go, because their place in the sentence differs from language to language. Both are drawn: Windows
 * shows a flag emoji as the letters "RO". A screen reader gets the plain sentence instead of the two pictures.
 */
function MadeInRomania() {
  const { catalog } = useChromeI18n();
  const parts = t(catalog, "chrome.footer.madeIn").split(MADE_IN_MARKS);
  return (
    <span className="madeIn">
      {parts.map((part, index) => {
        if (part === MADE_IN_HEART) return <Heart key={index} />;
        if (part === MADE_IN_FLAG) return <RomanianFlag key={index} />;
        const words = part.trim();
        return words === "" ? null : <span key={index} aria-hidden="true">{words}</span>;
      })}
      <span className="sr">{t(catalog, "chrome.footer.madeInSpoken")}</span>
    </span>
  );
}

const NO_MARKS: PaymentMarks = Object.freeze({ netopia: false, visa: false, mastercard: false });

/** Spec §2.18: NETOPIA's logo first, then the card marks; each brand name stays untranslated in every locale. */
const MARK_IMAGES = [
  { mark: "netopia", src: "/payment-marks/netopia.svg", altKey: "chrome.footer.netopia" },
  { mark: "visa", src: "/payment-marks/visa.svg", altKey: "chrome.footer.visa" },
  { mark: "mastercard", src: "/payment-marks/mastercard.svg", altKey: "chrome.footer.mastercard" }
] as const satisfies ReadonlyArray<Readonly<{ mark: keyof PaymentMarks; src: string; altKey: string }>>;

/**
 * The payment marks in one group: the full footer's, and the checkout's under its Continue button. NETOPIA's hosted
 * logo (the NETOPIA_LOGO_ID setting, `netopiaLogoAddress()`), when a server page hands it over, is the whole group: its
 * picture already holds the Visa and Mastercard marks, so the files the `PAYMENT_MARKS_AVAILABLE` setting names
 * (`availablePaymentMarks()`) are not drawn beside it. Nothing at all when neither setting names any.
 *
 * The logo comes in two versions, as NETOPIA's own logo script draws it: blue wordmarks for a light background, white
 * ones for a dark background. Both are in the page and app/design/shell.css shows the one for the theme, so a theme
 * switch needs no script here.
 */
export function PaymentMarksGroup({ marks, netopiaLogo = null }: { marks: PaymentMarks; netopiaLogo?: string | null }) {
  const { catalog } = useChromeI18n();
  if (netopiaLogo !== null) {
    const netopia = t(catalog, "chrome.footer.netopia");
    // The picture shows the three brands, whose names are the same in every locale.
    const alt = [netopia, t(catalog, "chrome.footer.visa"), t(catalog, "chrome.footer.mastercard")].join(", ");
    return (
      <div className="marks" role="group" aria-label={t(catalog, "chrome.footer.paymentMarks")}>
        <a className="ph markNetopia" href={NETOPIA_URL} target="_blank" rel="noopener noreferrer" title={netopia}>
          {/* Lazy: the browser asks NETOPIA's server only when the footer comes near the screen, and the server render
              adds no preload for it; a lazy image that is not displayed is not asked for at all, so only the theme's
              version loads. No referrer: NETOPIA's server is not told which page the visitor is on. No crossOrigin:
              NETOPIA's server allows no cross-origin read, and a plain image needs none. */}
          <img className="siteFooterNetopiaOnLight" src={netopiaLogo} alt={alt} width={418} height={75} loading="lazy" referrerPolicy="no-referrer" />
          <img className="siteFooterNetopiaOnDark" src={netopiaLogoOnDark(netopiaLogo)} alt={alt} width={418} height={75} loading="lazy" referrerPolicy="no-referrer" />
        </a>
      </div>
    );
  }
  const shown = MARK_IMAGES.filter(({ mark }) => marks[mark]);
  if (shown.length === 0) return null;
  return (
    <div className="marks" role="group" aria-label={t(catalog, "chrome.footer.paymentMarks")}>
      {shown.map(({ src, altKey }) => <span className="ph" key={src}><img src={src} alt={t(catalog, altKey)} /></span>)}
    </div>
  );
}

/**
 * The site footer (design 15a/15b/15c), one component in two shapes:
 *
 * - `full` — marketing and legal pages, one small band (owner, 29 Nov 2026): the payment marks (while billing is on) and
 *   ANPC's SAL badge on the left, the PRODUCT and LEGAL links on one line right after them (owner, 2 Dec 2026), then the copyright line
 *   with the made-in sentence. On a phone the badge sits over the links (15c) in CSS.
 * - `line` — every other screen: copyright, the made-in sentence, Contact, Legal and the small SAL badge on one line, so
 *   the canvas keeps its room (15b).
 *
 * Owner, 29 Nov 2026: neither shape holds the company's address, codes, phone or mailboxes any more; they are on the
 * Contact page (/contact), which both shapes list. Owner, 2 Dec 2026: neither holds "Cookies we store" either; it is
 * the last item of the Legal pages' menu (`LegalPageLayout`).
 *
 * While the site is in Beta both shapes hold a "Report a problem" link (it starts a mail to our support address), so a
 * person can report from the page the problem showed on: the `line` shape after its page links; the `full` shape at the
 * end of the PRODUCT column.
 *
 * The `full` shape's PRODUCT column is the design's (kit.fullFoot, build/landing/gen.js), with About us in front of it
 * (owner, 4 Dec 2026; the `line` shape does not hold it, its one line has no room): Help (while support is
 * offered), Contact, Pricing (while billing is on, since the pricing page is "not found" otherwise) and Report a problem. Owner,
 * 28 Nov 2026: neither shape holds the language or the theme switch, which are the sticky top bar's at every width.
 *
 * The root layout renders the `line` footer after every page; a page that renders the `full` footer hides it through
 * `.appShell:has(.foot) > .footl` in `app/design/shell.css` (a page that draws its own chrome, `data-own-chrome`, hides
 * it too), so no page has to know which footer the layout drew. While the Help button shows, both footers keep its
 * corner of the window clear (shell.css).
 *
 * Paid plans extend the `full` shape through the optional `billing` facts a server page hands over
 * (`siteFooterBilling()`, `billingPageFooter()`, the landing's `landingPlans`): the DB-IP credit always, and while billing
 * is on the pricing and delivery links and the payment marks (`PaymentMarksGroup`): NETOPIA's hosted logo when its
 * setting is set, otherwise the files the server's `PAYMENT_MARKS_AVAILABLE` setting names. The `line` shape shows
 * nothing about paying: it never shows a mark or the logo, since its one line has no room for them and it is on every
 * page.
 * Without the prop (local mode alike) nothing about paying shows in either shape.
 */
export function SiteFooter(
  props:
    | Readonly<{
        variant: "full";
        billing?: SiteFooterBilling | null;
      }>
    | Readonly<{ variant: "line"; billing?: LineFooterBilling | null }>
) {
  const { catalog } = useChromeI18n();
  const offered = useSupportOffered();
  const copyright = `© ${new Date().getFullYear()} ${COMPANY.legalName}`;

  if (props.variant === "line") {
    // The one-line footer under every screen that is not a marketing or legal page (kit.footLine): one "Legal" link to
    // the page that lists all seven legal pages.
    return (
      <footer className="footl siteFooterLine" aria-label={t(catalog, "chrome.footer.label")}>
        <div className="footlIn">
          <span>{copyright}</span>
          <MadeInRomania />
          <a href="/contact">{t(catalog, "chrome.footer.contact")}</a>
          <a href="/legal">{t(catalog, "chrome.legalPages")}</a>
          <ReportProblemLink />
          {/* Owner, 28 Nov 2026: the language and the theme are the sticky top bar's; the line ends with ANPC's badge. */}
          <span className="footlEnd">
            <AnpcSalBadge size="sm" />
          </span>
        </div>
      </footer>
    );
  }

  const billing = props.billing ?? null;
  const billingOn = billing?.billingOn === true;
  const marks = billing !== null && billing.billingOn ? billing.marks : NO_MARKS;
  // The same gate as the marks: NETOPIA's logo shows only while billing is on. `?? null` covers billing facts built
  // without the field.
  const netopiaLogo = billing !== null && billing.billingOn ? billing.netopiaLogo ?? null : null;
  const helpShown = offered === "offered";
  // Where the server had no answer to hand down for this page (app/layout.tsx), the browser asks whether support is
  // offered here. Until it knows, the Help item keeps its place, unseen: its words with no link, so nothing can be pressed
  // or reached before the answer. Put in only once the answer came, it pushed Contact, Pricing and Report a problem sideways.
  const helpHeld = offered === "unknown";
  // The marks' part of the band only when PaymentMarksGroup draws something: an empty part would still take the band's
  // gap and push ANPC's badge off the copyright line's edge, and its head would name cards that are not there.
  const marksShown = netopiaLogo !== null || MARK_IMAGES.some(({ mark }) => marks[mark]);
  const paymentMarks = <PaymentMarksGroup marks={marks} netopiaLogo={netopiaLogo} />;

  // The full footer, the landing page's own (kit.fullFoot), under the legal pages and the plans pages.
  return (
    <footer className="foot siteFooterFull" aria-label={t(catalog, "chrome.footer.label")}>
      <div className="footIn">
        {/* Owner, 29 Nov 2026: the company's address, codes, phone and mailboxes are on /contact, which every footer
            lists; the wordmark and the closing line left the footer, and the footer is "very small": one band with the
            marks a shop has to show on the left and the links on the right, the copyright line under it. The marks'
            heads are read out but not drawn (.sr). */}
        <div className="fTop">
          <div className="fTrust">
            {billingOn && marksShown ? (
              <div className="fGroup"><span className="fLbl sr">{t(catalog, "chrome.footer.paymentMarks")}</span>{paymentMarks}</div>
            ) : null}
            <div className="fGroup"><span className="fLbl sr">{t(catalog, "chrome.footer.consumerProtection")}</span><AnpcSalBadge /></div>
          </div>
          <nav className="fNav" aria-label={t(catalog, "chrome.footer.product")}>
            <ul className="fList">
              {/* Owner, 4 Dec 2026: the About page (/about) leads the list: who we are comes before how to reach us. */}
              <li><a href="/about">{t(catalog, "chrome.footer.about")}</a></li>
              {helpShown ? <li><a href="/help">{t(catalog, "chrome.help")}</a></li>
                : helpHeld ? <li className="fHeld" aria-hidden="true"><span className="fLink">{t(catalog, "chrome.help")}</span></li> : null}
              <li><a href="/contact">{t(catalog, "chrome.footer.contact")}</a></li>
              {billingOn ? <li><a href="/pricing">{t(catalog, "chrome.footer.pricing")}</a></li> : null}
              <li><ReportProblemLink /></li>
            </ul>
            <ul className="fList">
              <li><a href="/legal">{t(catalog, "chrome.legalPages")}</a></li>
              {billingOn ? BILLING_LEGAL_LINKS.map(({ href, labelKey }) => <li key={href}><a href={href}>{t(catalog, labelKey)}</a></li>) : null}
            </ul>
          </nav>
        </div>
        <div className="footLine">
          <div className="footMeta">
            <span>{copyright}</span>
            <MadeInRomania />
            <a href={DBIP_URL}>{t(catalog, "chrome.footer.dbipCredit")}</a>
          </div>
        </div>
      </div>
    </footer>
  );
}
