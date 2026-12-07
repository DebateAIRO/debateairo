import type { Metadata } from "next";
import { Fragment, type ReactNode } from "react";
import { cookies } from "next/headers";
import { SiteFooter } from "@/components/SiteFooter";
import { WhenSupportOffered } from "@/components/support/WhenSupportOffered";
import { CardGo, Tile, type IconName } from "@/components/ui/kit";
import { siteFooterBilling } from "@/lib/billing/footerBilling";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { ADR_URL, COMPANY, isUnverified } from "@/lib/legal/pages";

const PRODUCT_NAME = "Dialectical Engine";

async function pageCatalogs(): Promise<{ chrome: MessageCatalog; legal: MessageCatalog }> {
  const requested = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requested) ? requested : "en";
  const [chrome, legal] = await Promise.all([loadNamespace(locale, "chrome"), loadNamespace(locale, "legal")]);
  return { chrome, legal };
}

export async function generateMetadata(): Promise<Metadata> {
  const { chrome, legal } = await pageCatalogs();
  return { title: t(legal, "legal.metaTitle", { page: t(chrome, "chrome.footer.contact"), product: PRODUCT_NAME }) };
}

/** A mail address as a link, or as plain text while it still waits for the owner (the brackets /legal shows too). */
const mailHref = (address: string): string | undefined => (isUnverified(address) ? undefined : `mailto:${address}`);
const phoneHref = (phone: string): string | undefined => (isUnverified(phone) ? undefined : `tel:${phone.replace(/\s/g, "")}`);

/**
 * A way to reach us (the design's `way`): the whole card is one link, a new email, a call or the help page. The value
 * it opens is said in full, so nobody has to open it to read the address or the number. A value still waiting for the
 * owner is shown as it is, and its card is not a link.
 */
function Way({ icon, kind, title, value, text, more, href, ltr = true }: {
  icon: IconName; kind: "tell" | "pair"; title: string; value: string; text: string; more: string; href: string | undefined; ltr?: boolean;
}) {
  return (
    <li className="card ct-way">
      <div className="ct-top"><Tile icon={icon} kind={kind} />{href === undefined ? null : <CardGo />}</div>
      <div className="ct-txt">
        <h3 className="h-sec">{href === undefined ? title : <a className="cardLink" href={href}>{title}</a>}</h3>
        <p className="ct-val" dir={ltr ? "ltr" : undefined}>{value}</p>
        <p className="sm t2">{text}</p>
      </div>
      {href === undefined ? null : <span className="cardMore sm b">{more}</span>}
    </li>
  );
}

/** A mailbox for one kind of message (the design's `box`): what it is for, then the address; the row opens a new email. */
function Box({ icon, title, text, address }: { icon: IconName; title: string; text: string; address: string }) {
  const inner: ReactNode = (
    <>
      <Tile icon={icon} size="sm" />
      <span className="ct-txt"><span className="b">{title}</span><span className="sm t2">{text}</span></span>
      <span className="ct-addr" dir="ltr">{address}</span>
    </>
  );
  const href = mailHref(address);
  return <li>{href === undefined ? <div className="rowLink ct-box">{inner}</div> : <a className="rowLink ct-box" href={href}>{inner}</a>}</li>;
}

/** A sentence with {name} places filled by links (the legal notice's own complaints sentence names two addresses). */
function withLinks(sentence: string, links: Readonly<Record<string, ReactNode>>): ReactNode[] {
  return sentence.split(/(\{[a-z]+\})/).map((part, index) => {
    const name = /^\{([a-z]+)\}$/.exec(part)?.[1];
    return name !== undefined && name in links ? <bdi key={index}>{links[name]}</bdi> : part;
  });
}

const mailLink = (address: string): ReactNode => {
  const href = mailHref(address);
  return href === undefined ? address : <a href={href}>{address}</a>;
};

/**
 * /contact (owner, 29 Nov 2026): every way to reach us and the company's details, which the footer held until then;
 * every footer lists this page. The design is build/app/screens/52-contact.js (the canvas's Contact): the lit head, the
 * three ways as living cards (the assistant's only while the help chat is offered), the mailboxes as living rows, the
 * complaints route on the blue tint and the company's details still in a panel. Every fact is COMPANY's, and every
 * label, mailbox line and complaints sentence is the legal notice's own (legal.notice.*), so the legal wording is the
 * same on both pages in every language.
 */
export default async function ContactPage() {
  const [{ chrome, legal }, billing] = await Promise.all([pageCatalogs(), siteFooterBilling()]);
  const vat = COMPANY.vat.kind === "registered"
    ? COMPANY.vat.number
    : t(legal, COMPANY.vat.kind === "not-registered" ? "legal.notice.company.vatNone" : "legal.notice.company.vatUnconfirmed");
  const facts: ReadonlyArray<readonly [string, string, boolean]> = [
    ["legal.notice.company.name", COMPANY.legalName, false],
    ["legal.notice.company.tradingNames", COMPANY.tradingNames.join(", "), false],
    ["legal.notice.company.office", COMPANY.registeredOffice, false],
    ["legal.notice.company.register", COMPANY.tradeRegisterNo, true],
    ["legal.notice.company.cui", COMPANY.cui, true],
    ["legal.notice.company.vat", vat, COMPANY.vat.kind === "registered"],
    ["legal.notice.company.capital", COMPANY.shareCapital, false]
  ];
  return (
    <>
      <div className="main">
        <header className="panel lg lit crest ct-head">
          <Tile icon="mail" kind="pair" size="lg" />
          <div>
            <h1 className="h-page">{t(chrome, "chrome.footer.contact")}</h1>
            <p className="lead">{t(legal, "legal.contact.lead")}</p>
          </div>
        </header>

        <section className="ct-sec" aria-labelledby="ct-ways">
          <h2 className="h-sec" id="ct-ways">{t(legal, "legal.contact.ways")}</h2>
          <ul className="cards three rise ct-cards">
            <Way icon="mail" kind="tell" title={t(legal, "legal.contact.email")} value={COMPANY.emails.general}
              text={t(legal, "legal.notice.contact.usersFor")} more={t(legal, "legal.contact.emailMore")} href={mailHref(COMPANY.emails.general)} />
            <Way icon="phone" kind="tell" title={t(legal, "legal.contact.call")} value={COMPANY.phone}
              text={`${t(legal, "legal.contact.callFor")} ${t(legal, "legal.notice.contact.phoneHoursValue")}.`} more={t(legal, "legal.contact.callMore")} href={phoneHref(COMPANY.phone)} />
            <WhenSupportOffered>
              <Way icon="chat" kind="pair" title={t(legal, "legal.contact.assistant")} value={t(legal, "legal.contact.assistantWhere")}
                text={t(legal, "legal.contact.assistantFor")} more={t(legal, "legal.contact.assistantMore")} href="/help" ltr={false} />
            </WhenSupportOffered>
          </ul>
        </section>

        <div className="ct-grid">
          <section className="ct-sec" aria-labelledby="ct-boxes">
            <h2 className="h-sec" id="ct-boxes">{t(legal, "legal.contact.boxes")}</h2>
            <ul className="rows">
              <Box icon="lock" title={t(legal, "legal.notice.contact.privacy")} text={t(legal, "legal.notice.contact.privacyFor")} address={COMPANY.emails.privacy} />
              <Box icon="doc" title={t(legal, "legal.notice.contact.legal")} text={t(legal, "legal.notice.contact.legalFor")} address={COMPANY.emails.legal} />
              <Box icon="warn" title={t(legal, "legal.notice.contact.reports")} text={t(legal, "legal.notice.contact.reportsFor")} address={COMPANY.emails.reports} />
              <Box icon="shield" title={t(legal, "legal.contact.authorities")} text={t(legal, "legal.notice.contact.authoritiesFor")} address={COMPANY.emails.authorities} />
            </ul>
            <div className="say tell ct-sal">
              <p className="b">{t(legal, "legal.notice.s06.title")}</p>
              <p>{withLinks(t(legal, "legal.notice.s06.body"), { reports: mailLink(COMPANY.emails.reports), legal: mailLink(COMPANY.emails.legal) })}</p>
              <p>
                {t(legal, "legal.notice.s06.adr")}{" "}
                {/* A plain link, as the design draws it: an isolating <bdi> (or dir) stops the paragraph's balanced wrap. The host
                    is letters and dots, so it keeps its order on a right-to-left page without one. */}
                <a href={ADR_URL}>{new URL(ADR_URL).host}</a>
              </p>
            </div>
          </section>

          <section className="panel ct-co" aria-labelledby="ct-company">
            <div className="ct-coHead"><Tile icon="users" size="sm" /><h2 className="h-sec" id="ct-company">{t(legal, "legal.contact.company")}</h2></div>
            <dl className="ct-facts">
              {facts.map(([labelKey, value, ltr]) => (
                <Fragment key={labelKey}>
                  <dt>{t(legal, labelKey)}</dt>
                  <dd className={labelKey === "legal.notice.company.name" ? "ct-name" : undefined} dir={ltr ? "ltr" : undefined}><bdi>{value}</bdi></dd>
                </Fragment>
              ))}
            </dl>
            <p className="ct-more">
              <a href="/legal">{t(legal, "legal.contact.legalNotice")}</a>
              <a href="/terms">{t(chrome, "chrome.legal.terms")}</a>
              <a href="/privacy">{t(chrome, "chrome.legal.privacy")}</a>
            </p>
          </section>
        </div>
      </div>
      <SiteFooter variant="full" billing={billing} />
    </>
  );
}
